import { chromium } from "playwright";
import dotenv from "dotenv";
import fs from "fs/promises";
import path from "path";
import readline from "readline/promises";
import { stdin as input, stdout as output } from "process";

dotenv.config({ path: new URL("./.env", import.meta.url), quiet: true });

const SALON_LOGIN_URL = "https://salonboard.com/login/";
const SALON_BLOG_URL = "https://salonboard.com/CLP/bt/blog/blog/";
const SALON_NAV_TIMEOUT_MS = Number(process.env.SALON_NAV_TIMEOUT_MS || 60000);
const SALON_SUPPORTED_IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".gif", ".png"]);

function buildTitleFromBody(body) {
  return String(body ?? "").replace(/\s+/g, " ").trim().slice(0, 25) || "サロンブログ";
}

function normalizeSelectableText(value) {
  return String(value ?? "").replace(/\s+/g, "").replace(/\u3000/g, "").toLowerCase();
}

function assertSupportedSalonImage(imagePath) {
  const extension = path.extname(String(imagePath ?? "")).toLowerCase();
  if (SALON_SUPPORTED_IMAGE_EXTENSIONS.has(extension)) {
    return;
  }

  throw new Error(
    "Salon Board は HEIC などの画像形式に対応していません。jpg / jpeg / gif / png の画像を使ってください。",
  );
}

function formatScheduleDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function formatScheduleTimeValue(date) {
  const roundedMinutes = Math.round(date.getMinutes() / 15) * 15;
  const nextDate = new Date(date);
  nextDate.setMinutes(roundedMinutes, 0, 0);

  const hours = String(nextDate.getHours()).padStart(2, "0");
  const minutes = String(nextDate.getMinutes()).padStart(2, "0");
  return `${hours}${minutes}`;
}

async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

async function writeDebugLog(debugDir, fileName, payload) {
  if (!debugDir) {
    return;
  }

  await ensureDir(debugDir);
  const filePath = path.join(debugDir, fileName);
  await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
}

async function writeDebugText(debugDir, fileName, content) {
  if (!debugDir) {
    return;
  }

  await ensureDir(debugDir);
  const filePath = path.join(debugDir, fileName);
  await fs.writeFile(filePath, content, "utf8");
}

function normalizeSalonError(error) {
  const rawMessage = String(error?.message ?? "");

  if (
    /salonboard\.com\/login\//.test(rawMessage) &&
    (rawMessage.includes("ERR_TIMED_OUT") || rawMessage.includes("Timeout"))
  ) {
    return new Error(
      "Salon Board のログインページに接続できませんでした。ブラウザで https://salonboard.com/login/ が開けるか確認してください。",
    );
  }

  if (
    /salonboard\.com/.test(rawMessage) &&
    (rawMessage.includes("ERR_TIMED_OUT") || rawMessage.includes("Timeout"))
  ) {
    return new Error(
      "Salon Board の画面読み込みがタイムアウトしました。通信状況を確認して、もう一度試してください。",
    );
  }

  return error;
}

async function safeCaptureDebugArtifacts(page, debugDir) {
  if (!debugDir) {
    return;
  }

  try {
    await writeDebugText(debugDir, "page.html", await page.content());
  } catch (captureError) {
    await writeDebugLog(debugDir, "page-capture-error.json", {
      message: captureError.message,
      name: captureError.name,
    });
  }

  try {
    await page.screenshot({
      path: path.join(debugDir, "error.png"),
      fullPage: true,
    });
  } catch (captureError) {
    await writeDebugLog(debugDir, "screenshot-capture-error.json", {
      message: captureError.message,
      name: captureError.name,
    });
  }
}

async function gotoSalonPage(page, url) {
  let lastError = null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: SALON_NAV_TIMEOUT_MS,
      });
      return;
    } catch (error) {
      lastError = error;
      if (attempt === 1) {
        await page.waitForTimeout(1500);
      }
    }
  }

  throw normalizeSalonError(lastError);
}

async function fillLoginForm(page, email, password) {
  const idInput = page
    .locator('input[name="userId"], input[name="loginId"], input[type="text"], input[type="email"]')
    .first();
  const passwordInput = page
    .locator('input[name="password"], input[type="password"]')
    .first();

  await idInput.waitFor({ state: "visible", timeout: 30000 });
  await passwordInput.waitFor({ state: "visible", timeout: 30000 });
  await idInput.fill(email);
  await passwordInput.fill(password);
}

async function clickLoginButton(page) {
  const loginButton = page
    .locator('button[type="submit"], input[type="submit"], a, button')
    .filter({ hasText: "ログイン" })
    .first();

  await loginButton.waitFor({ state: "visible", timeout: 30000 });
  await loginButton.click();
}

async function waitForPageReady(page) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForLoadState("load");
}

async function waitForUserToFinish(message) {
  const rl = readline.createInterface({ input, output });

  try {
    await rl.question(`${message}\nEnterを押したらブラウザを閉じます: `);
  } finally {
    rl.close();
  }
}

async function prepareBlogEditor(page, debugDir = null) {
  console.log("[live] Opening blog page");
  await gotoSalonPage(page, SALON_BLOG_URL);

  await page.waitForSelector("#blogTitle");
  await page.waitForSelector("#blogCategoryCd");
  await page.waitForSelector("#upload");
  await page.waitForSelector(".nicEdit-main[contenteditable='true']");

  await page.screenshot({
    path: debugDir ? path.join(debugDir, "02-blog-form.png") : undefined,
    fullPage: true,
  });
}

async function setBlogBody(page, body) {
  const editor = page.locator(".nicEdit-main[contenteditable='true']").first();
  await editor.waitFor({ state: "visible", timeout: 30000 });

  await editor.evaluate((element, value) => {
    element.innerHTML = "";
    element.innerText = value;

    const hiddenBody = document.querySelector("#blogContents");
    if (hiddenBody instanceof HTMLTextAreaElement) {
      hiddenBody.value = value;
    }
  }, body);
}

async function waitForImageUploadModal(page) {
  const modal = page.locator(".jscImageUploaderModal").first();
  const submitButton = page.locator(".jscImageUploaderModalSubmitButton").first();

  await modal.waitFor({ state: "visible", timeout: 30000 });
  await submitButton.waitFor({ state: "visible", timeout: 30000 });
}

async function waitForUploadedImage(page, imageNumber) {
  await page.waitForFunction(
    ({ slot, paddedSlot }) => {
      const errorText = document
        .querySelector(".imageUploaderModalDropAreaErrorText")
        ?.textContent?.trim();
      if (errorText) {
        return true;
      }

      const hiddenField = document.querySelector(`#imagePath${slot}`);
      if (hiddenField instanceof HTMLInputElement && hiddenField.value) {
        return true;
      }

      const imageCounter = document.querySelector("#id_img_counter")?.textContent?.trim() ?? "";
      if (imageCounter.startsWith(`${slot}/`)) {
        return true;
      }

      return Boolean(
        document.querySelector(`#blogImage${paddedSlot}`) ||
          document.querySelector(`#nicCopy #blogImage${paddedSlot}`),
      );
    },
    { slot: imageNumber, paddedSlot: String(imageNumber).padStart(2, "0") },
    { timeout: 30000 },
  );

  return page.evaluate(({ slot, paddedSlot }) => {
    const errorText = document
      .querySelector(".imageUploaderModalDropAreaErrorText")
      ?.textContent?.trim();
    const hiddenField = document.querySelector(`#imagePath${slot}`);
    const imageCounter = document.querySelector("#id_img_counter")?.textContent?.trim() ?? "";
    const hasBlogImage = Boolean(
      document.querySelector(`#blogImage${paddedSlot}`) ||
        document.querySelector(`#nicCopy #blogImage${paddedSlot}`),
    );

    return {
      errorText,
      hiddenValue:
        hiddenField instanceof HTMLInputElement ? hiddenField.value : "",
      imageCounter,
      hasBlogImage,
    };
  }, { slot: imageNumber, paddedSlot: String(imageNumber).padStart(2, "0") });
}

async function readSelectOptions(page, selector) {
  return page.locator(`${selector} option`).evaluateAll((elements) =>
    elements.map((element) => ({
      value: element.getAttribute("value") ?? "",
      label: element.textContent?.trim() ?? "",
    })),
  );
}

async function readSalonStylistOptions(page) {
  return (await readSelectOptions(page, "#stylistId"))
    .filter((option) => option.value && option.label)
    .map((option) => ({
      id: option.value,
      label: option.label,
    }));
}

async function selectSalonStylist(page, stylistId = "", stylistName = "", debugDir = null) {
  const stylistSelect = page.locator("#stylistId").first();
  if (!(await stylistSelect.count())) {
    return null;
  }

  await stylistSelect.waitFor({ state: "visible", timeout: 30000 });
  const options = await readSalonStylistOptions(page);

  await writeDebugLog(debugDir, "stylist-options.json", {
    selectedId: stylistId,
    selectedRequest: stylistName,
    options,
  });

  if (options.length === 0) {
    return null;
  }

  const currentValue = await stylistSelect.inputValue().catch(() => "");
  if (currentValue) {
    return options.find((option) => option.id === currentValue) ?? null;
  }

  const normalizedIdQuery = normalizeSelectableText(stylistId);
  const normalizedQuery = normalizeSelectableText(stylistName);
  let selectedOption = null;

  if (normalizedIdQuery) {
    selectedOption =
      options.find((option) => normalizeSelectableText(option.id) === normalizedIdQuery) ?? null;
    if (!selectedOption) {
      throw new Error(`投稿者ID「${stylistId}」が Salon Board の候補に見つかりませんでした。`);
    }
  } else if (normalizedQuery) {
    selectedOption =
      options.find(
        (option) =>
          normalizeSelectableText(option.id) === normalizedQuery ||
          normalizeSelectableText(option.label) === normalizedQuery,
      ) ??
      options.find((option) => normalizeSelectableText(option.label).includes(normalizedQuery)) ??
      options.find((option) => normalizeSelectableText(option.id).includes(normalizedQuery)) ??
      null;

    if (!selectedOption) {
      throw new Error(`投稿者「${stylistName}」が Salon Board の候補に見つかりませんでした。`);
    }
  } else {
    selectedOption = options[0];
  }

  await page.selectOption("#stylistId", selectedOption.id);
  return selectedOption;
}

async function waitForCouponModal(page) {
  const overlay = page.locator(".jsc_SB_modal_overlay").first();
  await overlay.waitFor({ state: "visible", timeout: 30000 });
  await page.waitForFunction(() => {
    const couponArea = document.querySelector("#couponArea");
    return Boolean(couponArea && couponArea.textContent && couponArea.textContent.trim().length > 0);
  }, undefined, { timeout: 30000 });
}

async function readSalonCouponOptions(page, debugDir = null) {
  console.log("[live] Opening coupon modal");
  await page.locator(".SB_modal_add_coupon_btn").first().click();
  await waitForCouponModal(page);

  await writeDebugText(
    debugDir,
    "coupon-modal.html",
    await page.locator("#couponWrap").first().innerHTML(),
  );

  const options = await page.evaluate(() => {
    const normalizeText = (value) =>
      String(value ?? "")
        .replace(/\s+/g, " ")
        .trim();
    const root = document.querySelector("#couponArea");
    if (!root) {
      return [];
    }

    const results = [];
    const seen = new Set();

    const inputElements = root.querySelectorAll('input[type="checkbox"], input[type="radio"]');
    inputElements.forEach((input, index) => {
      const labelFromFor = input.id
        ? root.querySelector(`label[for="${input.id}"]`)
        : null;
      const labelNode = input.closest("label") || labelFromFor;
      const container = input.closest("tr, li, .couponBox, .couponList, .couponItem, div");
      const text = normalizeText(
        labelNode?.textContent || container?.textContent || input.getAttribute("value"),
      );
      const id =
        input.getAttribute("value") ||
        input.getAttribute("id") ||
        `coupon-${index + 1}`;

      if (!text || /^設定する|閉じる$/.test(text) || seen.has(id)) {
        return;
      }

      seen.add(id);
      results.push({
        id,
        label: text,
      });
    });

    if (results.length > 0) {
      return results;
    }

    const fallbackNodes = root.querySelectorAll("tr, li, .couponBox, .couponList, .couponItem, label, div");
    fallbackNodes.forEach((node, index) => {
      const text = normalizeText(node.textContent);
      if (
        !text ||
        text.length < 2 ||
        /^設定する|閉じる$/.test(text) ||
        seen.has(text)
      ) {
        return;
      }

      seen.add(text);
      results.push({
        id: `coupon-text-${index + 1}`,
        label: text,
      });
    });

    return results;
  });

  const closeButton = page.locator(".jsc_SB_modal_close_btn").first();
  await closeButton.click();
  await page.waitForFunction(() => {
    const overlay = document.querySelector(".jsc_SB_modal_overlay");
    return !overlay || getComputedStyle(overlay).display === "none";
  }, undefined, { timeout: 30000 });

  return options;
}

async function selectCoupon(page, couponId = "", couponTitle = "", debugDir = null) {
  const normalizedIdQuery = String(couponId ?? "").trim();
  const normalizedQuery = String(couponTitle ?? "").trim();
  if (!normalizedIdQuery && !normalizedQuery) {
    return null;
  }

  console.log("[live] Opening coupon modal");
  await page.locator(".SB_modal_add_coupon_btn").first().click();
  await waitForCouponModal(page);

  await writeDebugText(
    debugDir,
    "coupon-modal.html",
    await page.locator("#couponWrap").first().innerHTML(),
  );

  const effectiveQuery = normalizedQuery || normalizedIdQuery;
  const inputLocator = page.locator('#couponArea input[type="checkbox"], #couponArea input[type="radio"]');
  if (normalizedIdQuery) {
    const matchedIndex = await inputLocator.evaluateAll((elements, targetValue) =>
      elements.findIndex((element) => {
        const candidateValue = element.getAttribute("value") || element.getAttribute("id") || "";
        return candidateValue.trim() === targetValue;
      }),
    normalizedIdQuery);

    if (matchedIndex >= 0) {
      const matchedInput = inputLocator.nth(matchedIndex);
      await matchedInput.check({ force: true }).catch(async () => {
        await matchedInput.click({ force: true });
      });

      const settingButton = page.locator(".jsc_SB_modal_setting_btn").first();
      await page.waitForFunction(() => {
        const button = document.querySelector(".jsc_SB_modal_setting_btn");
        return Boolean(button && !button.classList.contains("is_disable"));
      }, undefined, { timeout: 30000 });
      await settingButton.click();

      await page.waitForFunction(() => {
        const overlay = document.querySelector(".jsc_SB_modal_overlay");
        return !overlay || getComputedStyle(overlay).display === "none";
      }, undefined, { timeout: 30000 });

      return normalizedQuery || normalizedIdQuery;
    }
  }

  let matchedLocator = null;
  const containerLocators = [
    page.locator("#couponArea tr"),
    page.locator("#couponArea li"),
    page.locator("#couponArea label"),
    page.locator("#couponArea .couponBox"),
    page.locator("#couponArea .couponList"),
    page.locator("#couponArea .couponItem"),
    page.locator("#couponArea div"),
  ];

  for (const locatorGroup of containerLocators) {
    const exactLocator = locatorGroup.filter({ hasText: effectiveQuery }).first();
    if (await exactLocator.count()) {
      matchedLocator = exactLocator;
      break;
    }
  }

  if (!matchedLocator) {
    throw new Error(`クーポン「${effectiveQuery}」が Salon Board の候補に見つかりませんでした。`);
  }

  const choiceInput = matchedLocator.locator('input[type="checkbox"], input[type="radio"]').first();
  if (await choiceInput.count()) {
    await choiceInput.check({ force: true }).catch(async () => {
      await choiceInput.click({ force: true });
    });
  } else {
    await matchedLocator.click({ force: true });
  }

  const settingButton = page.locator(".jsc_SB_modal_setting_btn").first();
  await page.waitForFunction(() => {
    const button = document.querySelector(".jsc_SB_modal_setting_btn");
    return Boolean(button && !button.classList.contains("is_disable"));
  }, undefined, { timeout: 30000 });
  await settingButton.click();

  await page.waitForFunction(() => {
    const overlay = document.querySelector(".jsc_SB_modal_overlay");
    return !overlay || getComputedStyle(overlay).display === "none";
  }, undefined, { timeout: 30000 });

  return normalizedQuery || normalizedIdQuery;
}

export async function fetchSalonBoardOptions({ headless = true, debugDir = null } = {}) {
  if (!process.env.SALON_EMAIL || !process.env.SALON_PASSWORD) {
    throw new Error("SALON_EMAIL or SALON_PASSWORD is not set. Check server/.env.");
  }

  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(SALON_NAV_TIMEOUT_MS);
  page.setDefaultTimeout(SALON_NAV_TIMEOUT_MS);

  try {
    if (debugDir) {
      await ensureDir(debugDir);
    }

    await gotoSalonPage(page, SALON_LOGIN_URL);
    await fillLoginForm(page, process.env.SALON_EMAIL, process.env.SALON_PASSWORD);
    await clickLoginButton(page);
    await waitForPageReady(page);
    await prepareBlogEditor(page, debugDir);

    const stylists = await readSalonStylistOptions(page);
    const coupons = await readSalonCouponOptions(page, debugDir);

    await writeDebugLog(debugDir, "salon-options.json", {
      stylists,
      coupons,
    });

    return {
      stylists,
      coupons,
      fetchedAt: new Date().toISOString(),
    };
  } catch (error) {
    const normalizedError = normalizeSalonError(error);
    await writeDebugLog(debugDir, "salon-options-error.json", {
      message: normalizedError.message,
      name: normalizedError.name,
      rawMessage: error.message,
      rawName: error.name,
      currentUrl: page.url(),
    });
    await safeCaptureDebugArtifacts(page, debugDir);
    throw normalizedError;
  } finally {
    await browser.close();
  }
}

async function uploadImages(page, imagePaths, debugDir = null) {
  for (const [index, imagePath] of imagePaths.entries()) {
    const imageNumber = index + 1;
    console.log(`[live] Uploading image ${imageNumber}/${imagePaths.length}`);
    assertSupportedSalonImage(imagePath);

    const inputLocator = page.locator("#sendFile");
    if (!(await page.locator(".jscImageUploaderModal").first().isVisible().catch(() => false))) {
      await page.click("#upload");
      await waitForImageUploadModal(page);
    }

    await inputLocator.waitFor({ state: "attached", timeout: 30000 });
    await inputLocator.setInputFiles(imagePath);
    await page.locator(".jscImageUploaderModalSubmitButton").first().click();

    const uploadResult = await waitForUploadedImage(page, imageNumber);
    if (uploadResult.errorText) {
      throw new Error(uploadResult.errorText);
    }

    await page.screenshot({
      path: debugDir ? path.join(debugDir, `image-${imageNumber}.png`) : undefined,
      fullPage: true,
    });
  }
}

async function setSchedulePost(page, publishAt) {
  if (!publishAt) {
    return;
  }

  await page.click('input[name="rsvTokoFlg"][value="1"]');
  await page.waitForFunction(() => {
    const dateSelect = document.querySelector("#rsvTokoDate");
    const timeSelect = document.querySelector("#rsvTokoTime");
    return Boolean(dateSelect && !dateSelect.disabled && timeSelect && !timeSelect.disabled);
  });

  await page.selectOption("#rsvTokoDate", formatScheduleDateValue(publishAt));
  await page.selectOption("#rsvTokoTime", formatScheduleTimeValue(publishAt));
}

async function openImageUploadModal(page, debugDir = null) {
  await page.click("#upload");
  await waitForImageUploadModal(page);
  await page.screenshot({
    path: debugDir ? path.join(debugDir, "03-image-upload.png") : undefined,
    fullPage: true,
  });
}

export async function publishBlogToSalon({
  title,
  body,
  categoryCode = "",
  stylistId = "",
  stylistName = "",
  couponId = "",
  couponTitle = "",
  publishAt = null,
  imagePaths = [],
  dryRun = true,
  headless = false,
  debugDir = null,
  submitMode = "live",
  manualMode = null,
  keepBrowserOpen = false,
} = {}) {
  const normalizedTitle = String(title ?? "").trim() || buildTitleFromBody(body);
  const normalizedBody = String(body ?? "").trim();

  if (!manualMode && !normalizedBody) {
    throw new Error("body is required");
  }

  if (publishAt && (!(publishAt instanceof Date) || Number.isNaN(publishAt.getTime()))) {
    throw new Error("publishAt must be a valid Date");
  }

  if (dryRun) {
    await writeDebugLog(debugDir, "dry-run.json", {
      title: normalizedTitle,
      body: normalizedBody,
      categoryCode,
      imagePaths,
      scheduledAt: publishAt?.toISOString() ?? null,
      mode: "dry-run",
    });

    console.log("[dry-run] Skipped Salon Board post:", {
      title: normalizedTitle,
      categoryCode,
      imageCount: imagePaths.length,
      scheduledAt: publishAt?.toISOString() ?? null,
    });

    return {
      mode: "dry-run",
      submitted: false,
    };
  }

  if (!process.env.SALON_EMAIL || !process.env.SALON_PASSWORD) {
    throw new Error("SALON_EMAIL or SALON_PASSWORD is not set. Check server/.env.");
  }

  for (const imagePath of imagePaths) {
    await fs.access(imagePath);
  }

  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();
  page.setDefaultNavigationTimeout(SALON_NAV_TIMEOUT_MS);
  page.setDefaultTimeout(SALON_NAV_TIMEOUT_MS);

  try {
    if (debugDir) {
      await ensureDir(debugDir);
    }

    console.log("[live] Opening login page");
    await gotoSalonPage(page, SALON_LOGIN_URL);
    await writeDebugText(
      debugDir,
      "inputs.json",
      JSON.stringify(
        await page.locator("input").evaluateAll((elements) =>
          elements.map((element) => ({
            type: element.getAttribute("type"),
            name: element.getAttribute("name"),
            id: element.getAttribute("id"),
            placeholder: element.getAttribute("placeholder"),
          })),
        ),
        null,
        2,
      ),
    );
    await page.screenshot({
      path: debugDir ? path.join(debugDir, "01-login.png") : undefined,
      fullPage: true,
    });

    console.log("[live] Filling login form");
    await fillLoginForm(page, process.env.SALON_EMAIL, process.env.SALON_PASSWORD);
    console.log("[live] Clicking login");
    await clickLoginButton(page);
    await waitForPageReady(page);
    console.log("[live] Login complete", page.url());

    await prepareBlogEditor(page, debugDir);

    if (manualMode === "editor") {
      await writeDebugLog(debugDir, "result.json", {
        mode: "manual-editor",
        success: true,
        currentUrl: page.url(),
      });
      console.log("[manual] Blog editor is ready for manual input");

      if (keepBrowserOpen) {
        await waitForUserToFinish("ブログ編集画面まで開いています。");
      }

      return {
        mode: "manual-editor",
        submitted: false,
        currentUrl: page.url(),
      };
    }

    if (manualMode === "image-upload") {
      console.log("[manual] Opening image upload modal");
      await openImageUploadModal(page, debugDir);
      await writeDebugLog(debugDir, "result.json", {
        mode: "manual-image-upload",
        success: true,
        currentUrl: page.url(),
      });
      console.log("[manual] Image upload modal is ready");

      if (keepBrowserOpen) {
        await waitForUserToFinish(
          "画像アップロード画面まで開いています。写真のアップロードや残りの入力を進めてください。",
        );
      }

      return {
        mode: "manual-image-upload",
        submitted: false,
        currentUrl: page.url(),
      };
    }

    console.log("[live] Filling blog fields");
    const selectedStylist = await selectSalonStylist(page, stylistId, stylistName, debugDir);
    if (selectedStylist) {
      console.log("[live] Selected stylist", selectedStylist.label);
    }

    await page.fill("#blogTitle", normalizedTitle);

    if (categoryCode) {
      await page.selectOption("#blogCategoryCd", categoryCode);
    }

    await setBlogBody(page, normalizedBody);

    if (imagePaths.length > 0) {
      await uploadImages(page, imagePaths, debugDir);
    }

    if (couponId || couponTitle) {
      const selectedCoupon = await selectCoupon(page, couponId, couponTitle, debugDir);
      if (selectedCoupon) {
        console.log("[live] Selected coupon", selectedCoupon);
      }
    }

    await setSchedulePost(page, publishAt);

    await page.screenshot({
      path: debugDir ? path.join(debugDir, "03-before-confirm.png") : undefined,
      fullPage: true,
    });

    console.log("[live] Opening confirmation page");
    await page.click("#confirm");
    await waitForPageReady(page);
    await page.screenshot({
      path: debugDir ? path.join(debugDir, "04-confirm.png") : undefined,
      fullPage: true,
    });

    if (submitMode === "review") {
      await writeDebugLog(debugDir, "result.json", {
        title: normalizedTitle,
        categoryCode,
        scheduledAt: publishAt?.toISOString() ?? null,
        mode: "review",
        success: true,
        submitted: false,
        currentUrl: page.url(),
      });
      console.log("[review] Stopped before final submit");

      return {
        mode: "review",
        submitted: false,
        currentUrl: page.url(),
      };
    }

    console.log("[live] Submitting post");
    await page.getByText("登録反映、投稿", { exact: true }).click();
    await waitForPageReady(page);
    await page.screenshot({
      path: debugDir ? path.join(debugDir, "05-posted.png") : undefined,
      fullPage: true,
    });

    await writeDebugLog(debugDir, "result.json", {
      title: normalizedTitle,
      categoryCode,
      scheduledAt: publishAt?.toISOString() ?? null,
      mode: "live",
      success: true,
      submitted: true,
      currentUrl: page.url(),
    });

    return {
      mode: "live",
      submitted: true,
      currentUrl: page.url(),
    };
  } catch (error) {
    const normalizedError = normalizeSalonError(error);
    await writeDebugLog(debugDir, "error.json", {
      message: normalizedError.message,
      name: normalizedError.name,
      rawMessage: error.message,
      rawName: error.name,
      title: normalizedTitle,
      currentUrl: page.url(),
    });
    await safeCaptureDebugArtifacts(page, debugDir);
    throw normalizedError;
  } finally {
    await browser.close();
  }
}

export async function postToSalon(text, date, options = {}) {
  return publishBlogToSalon({
    title: options.title ?? buildTitleFromBody(text),
    body: options.body ?? text,
    categoryCode: options.categoryCode ?? "",
    stylistId: options.stylistId ?? "",
    stylistName: options.stylistName ?? "",
    couponId: options.couponId ?? "",
    couponTitle: options.couponTitle ?? "",
    publishAt: date ?? null,
    imagePaths: options.imagePaths ?? [],
    dryRun: options.dryRun ?? true,
    headless: options.headless ?? false,
    debugDir: options.debugDir ?? null,
    submitMode: options.submitMode ?? "live",
    manualMode: options.manualMode ?? null,
    keepBrowserOpen: options.keepBrowserOpen ?? false,
  });
}
