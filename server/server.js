import express from "express";
import cors from "cors";
import crypto from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { generateBlog, generateBlogDraft } from "./ai.js";
import { BLOG_CATEGORIES, resolveBlogCategory } from "./categories.js";
import { fetchSalonBoardOptions, publishBlogToSalon } from "./poster.js";
import { schedulePosts } from "./scheduler.js";
import {
  SERVER_DIR,
  DATA_DIR,
  UPLOADS_DIR,
  createPostRecord,
  getPostRecord,
  getStaffPreference,
  listPostRecords,
  saveUploadedImages,
  toClientRecord,
  updateStaffPreference,
  updatePostRecord,
} from "./storage.js";

const PUBLIC_DIR = fileURLToPath(new URL("./public", import.meta.url));
const SALON_HEADLESS_DEFAULT = process.env.SALON_HEADLESS === "true";
const AI_DEMO_MODE = process.env.AI_DEMO_MODE === "true";
const PORT = Number(process.env.PORT || 3000);
const HOST = String(process.env.HOST || "0.0.0.0").trim() || "0.0.0.0";
const SESSION_COOKIE_NAME = "salon_staff_session";
const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 12;
const STAFF_SITE_USER = String(process.env.STAFF_SITE_USER || "staff").trim() || "staff";
const STAFF_SITE_PASSWORD = String(
  process.env.STAFF_SITE_PASSWORD || "change-me-staff-password",
);
const STAFF_SITE_DISPLAY_NAME =
  String(process.env.STAFF_SITE_DISPLAY_NAME || "共通スタッフ").trim() || "共通スタッフ";
const STAFF_SESSION_SECRET = String(
  process.env.STAFF_SESSION_SECRET || "change-me-session-secret",
);
const SALON_OPTIONS_CACHE_MS = 1000 * 60 * 15;
const SALON_OPTIONS_CACHE_FILE = path.join(DATA_DIR, "salon-options.json");
const STAFF_USERS_FILE = path.join(DATA_DIR, "staff-users.json");
let salonOptionsCache = {
  fetchedAt: 0,
  data: null,
};

const app = express();
app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

function normalizeDraftInput(draft) {
  const category = resolveBlogCategory(draft.categoryCode || draft.categoryLabel);

  return {
    title: String(draft.title ?? "").trim().slice(0, 25),
    body: String(draft.body ?? "").trim(),
    categoryCode: category.code,
    categoryLabel: category.label,
    suggestedMenu: String(draft.suggestedMenu ?? "").trim().slice(0, 40),
    serviceSummary: String(draft.serviceSummary ?? "").trim().slice(0, 120),
    inferenceConfidence: draft.inferenceConfidence ?? "low",
  };
}

function normalizeSalonOptions(options = {}) {
  return {
    stylistId: String(options.stylistId ?? "").trim().slice(0, 40),
    stylistName: String(options.stylistName ?? "").trim().slice(0, 40),
    couponId: String(options.couponId ?? "").trim().slice(0, 80),
    couponTitle: String(options.couponTitle ?? "").trim().slice(0, 80),
  };
}

function normalizeStaffLoginKey(value = "") {
  return String(value ?? "").replace(/\s+/g, "").replace(/\u3000/g, "").trim().toLowerCase();
}

function normalizeStaffSalonDefaults(account = {}) {
  const source =
    account.salonDefaults ??
    account.defaultSalonOptions ??
    account.salonOptions ??
    {};

  return normalizeSalonOptions({
    stylistId: source.stylistId ?? account.salonStylistId ?? "",
    stylistName: source.stylistName ?? account.salonStylistName ?? "",
    couponId: source.couponId ?? account.salonCouponId ?? "",
    couponTitle: source.couponTitle ?? account.salonCouponTitle ?? "",
  });
}

function createDefaultStaffAccount() {
  return {
    username: STAFF_SITE_USER,
    displayName: STAFF_SITE_DISPLAY_NAME,
    password: STAFF_SITE_PASSWORD,
    salonDefaults: normalizeSalonOptions(),
  };
}

function normalizeStaffAccount(account = {}) {
  const username = String(account.username ?? "").trim();
  const password = String(account.password ?? "");
  const displayName = String(account.displayName ?? username).trim() || username;
  const aliases = Array.isArray(account.aliases)
    ? account.aliases
        .map((item) => String(item ?? "").trim())
        .filter(Boolean)
    : [];

  if (!username || !password) {
    return null;
  }

  return {
    username,
    displayName,
    password,
    aliases,
    salonDefaults: normalizeStaffSalonDefaults(account),
  };
}

async function ensureStaffUsersFile() {
  try {
    await fs.access(STAFF_USERS_FILE);
  } catch {
    await fs.mkdir(path.dirname(STAFF_USERS_FILE), { recursive: true });
    await fs.writeFile(
      STAFF_USERS_FILE,
      `${JSON.stringify([createDefaultStaffAccount()], null, 2)}\n`,
      "utf8",
    );
  }
}

async function loadStaffAccounts() {
  try {
    await ensureStaffUsersFile();
    const raw = await fs.readFile(STAFF_USERS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
    const accounts = items.map(normalizeStaffAccount).filter(Boolean);

    if (accounts.length > 0) {
      return accounts;
    }
  } catch (error) {
    console.error("Failed to load staff users:", error);
  }

  return [createDefaultStaffAccount()];
}

async function buildSalonOptionsFallback() {
  const accounts = await loadStaffAccounts();
  const seenStylists = new Set();
  const stylists = [];

  for (const account of accounts) {
    const stylistId = String(account.salonDefaults?.stylistId ?? "").trim();
    const stylistName = String(account.salonDefaults?.stylistName ?? "").trim();
    const key = `${stylistId}::${stylistName}`;

    if (!stylistId || !stylistName || seenStylists.has(key)) {
      continue;
    }

    seenStylists.add(key);
    stylists.push({
      id: stylistId,
      label: stylistName,
    });
  }

  if (stylists.length === 0) {
    return null;
  }

  return {
    stylists,
    coupons: [],
    fetchedAt: new Date().toISOString(),
    cachedAt: new Date().toISOString(),
    stale: true,
    source: "staff-users-fallback",
  };
}

async function findStaffAccount(username) {
  const normalizedUsername = normalizeStaffLoginKey(username);
  if (!normalizedUsername) {
    return null;
  }

  const accounts = await loadStaffAccounts();
  return accounts.find((account) => {
    const candidates = [account.username, account.displayName, ...(account.aliases ?? [])];
    return candidates.some(
      (candidate) => normalizeStaffLoginKey(candidate) === normalizedUsername,
    );
  }) ?? null;
}

function normalizeStaffPreference(preference = null, username = "") {
  if (!preference) {
    return {
      username,
      salonOptions: normalizeSalonOptions(),
      updatedAt: null,
    };
  }

  return {
    username: String(preference.username ?? username ?? "").trim(),
    salonOptions: normalizeSalonOptions(preference.salonOptions),
    updatedAt: preference.updatedAt ?? null,
  };
}

async function readSalonOptionsFileCache() {
  try {
    const raw = await fs.readFile(SALON_OPTIONS_CACHE_FILE, "utf8");
    const parsed = JSON.parse(raw);

    if (!Array.isArray(parsed?.stylists) || !Array.isArray(parsed?.coupons)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

async function writeSalonOptionsFileCache(options) {
  await fs.mkdir(path.dirname(SALON_OPTIONS_CACHE_FILE), { recursive: true });
  await fs.writeFile(SALON_OPTIONS_CACHE_FILE, JSON.stringify(options, null, 2), "utf8");
}

async function getSalonOptions(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && salonOptionsCache.data && now - salonOptionsCache.fetchedAt < SALON_OPTIONS_CACHE_MS) {
    return salonOptionsCache.data;
  }

  const fileCache = !forceRefresh ? await readSalonOptionsFileCache() : null;
  const staffFallback = await buildSalonOptionsFallback();
  if (
    !forceRefresh &&
    fileCache &&
    Number.isFinite(Date.parse(fileCache.cachedAt)) &&
    now - Date.parse(fileCache.cachedAt) < SALON_OPTIONS_CACHE_MS
  ) {
    salonOptionsCache = {
      fetchedAt: Date.parse(fileCache.cachedAt),
      data: fileCache,
    };
    return salonOptionsCache.data;
  }

  const debugDir = path.join(SERVER_DIR, "debug", `salon-options-${Date.now()}`);
  try {
    const data = await fetchSalonBoardOptions({
      headless: SALON_HEADLESS_DEFAULT,
      debugDir,
    });

    const cachedData = {
      ...data,
      debugDir,
      stale: false,
      cachedAt: new Date().toISOString(),
    };

    salonOptionsCache = {
      fetchedAt: now,
      data: cachedData,
    };
    await writeSalonOptionsFileCache(cachedData);

    return salonOptionsCache.data;
  } catch (error) {
    const fallback = salonOptionsCache.data ?? fileCache ?? staffFallback;
    if (fallback) {
      const staleData = {
        ...fallback,
        stale: true,
        fetchError: errorMessageForClient(error),
      };

      salonOptionsCache = {
        fetchedAt: salonOptionsCache.fetchedAt || now,
        data: staleData,
      };

      return staleData;
    }

    throw error;
  }
}

function createHttpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function safeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left ?? ""), "utf8");
  const rightBuffer = Buffer.from(String(right ?? ""), "utf8");

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function parseCookies(header = "") {
  return header
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean)
    .reduce((cookies, entry) => {
      const separatorIndex = entry.indexOf("=");
      if (separatorIndex < 0) {
        return cookies;
      }

      const key = decodeURIComponent(entry.slice(0, separatorIndex).trim());
      const value = decodeURIComponent(entry.slice(separatorIndex + 1).trim());
      cookies[key] = value;
      return cookies;
    }, {});
}

function createSessionToken(session) {
  const payload = Buffer.from(
    JSON.stringify({
      username: String(session?.username ?? "").trim(),
      displayName: String(session?.displayName ?? session?.username ?? "").trim(),
      expiresAt: Date.now() + SESSION_MAX_AGE_MS,
    }),
    "utf8",
  ).toString("base64url");
  const signature = crypto
    .createHmac("sha256", STAFF_SESSION_SECRET)
    .update(payload)
    .digest("base64url");

  return `${payload}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || !token.includes(".")) {
    return null;
  }

  const [payload, signature] = token.split(".", 2);
  const expectedSignature = crypto
    .createHmac("sha256", STAFF_SESSION_SECRET)
    .update(payload)
    .digest("base64url");

  if (!safeEqual(signature, expectedSignature)) {
    return null;
  }

  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!session?.username || !session?.expiresAt || session.expiresAt < Date.now()) {
      return null;
    }

    return session;
  } catch {
    return null;
  }
}

function sessionFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  return verifySessionToken(cookies[SESSION_COOKIE_NAME]);
}

function setSessionCookie(res, account) {
  const token = createSessionToken(account);
  res.append(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=${token}; Max-Age=${Math.floor(
      SESSION_MAX_AGE_MS / 1000,
    )}; Path=/; HttpOnly; SameSite=Lax`,
  );
}

function clearSessionCookie(res) {
  res.append(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`,
  );
}

function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const ipAddresses = [];

  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (!entry || entry.internal || entry.family !== "IPv4") {
        continue;
      }

      ipAddresses.push(entry.address);
    }
  }

  return [...new Set(ipAddresses)];
}

function requireStaffSession(req, res, next) {
  const session = sessionFromRequest(req);
  if (session) {
    req.staffSession = session;
    return next();
  }

  if (req.path.startsWith("/api/")) {
    return res.status(401).json({ error: "Staff login required." });
  }

  return res.redirect("/login");
}

function validateImages(images) {
  if (!Array.isArray(images) || images.length === 0) {
    throw createHttpError("At least one image is required.", 400);
  }

  if (images.length > 4) {
    throw createHttpError("You can upload up to 4 images.", 400);
  }

  for (const image of images) {
    if (!image?.dataUrl || !image?.name) {
      throw createHttpError(
        "Each image must include a file name and base64 data.",
        400,
      );
    }
  }
}

function statusCodeForError(error) {
  return error?.status ?? 500;
}

function errorMessageForClient(error) {
  if (error?.status === 429) {
    return "OpenAI API quota exceeded. Check your plan and billing.";
  }

  return error?.message || "unexpected error";
}

async function createDraftRecord({ notes = "", images, salonOptions = {} }) {
  validateImages(images);

  const savedImages = await saveUploadedImages(images);
  const pendingRecord = await createPostRecord({
    status: "generating",
    notes,
    images: savedImages,
    salonOptions: normalizeSalonOptions(salonOptions),
    draft: null,
    error: null,
    postResult: null,
  });

  try {
    const draft = await generateBlogDraft({ notes, images });
    return await updatePostRecord(pendingRecord.id, {
      status: "draft_ready",
      draft,
      error: null,
    });
  } catch (error) {
    await updatePostRecord(pendingRecord.id, {
      status: "failed",
      error: errorMessageForClient(error),
    });
    throw error;
  }
}

async function createQueuedPostRecord({ notes = "", images, salonOptions = {} }) {
  validateImages(images);

  const savedImages = await saveUploadedImages(images);
  return createPostRecord({
    status: "generating",
    notes,
    images: savedImages,
    salonOptions: normalizeSalonOptions(salonOptions),
    draft: null,
    error: null,
    postResult: null,
  });
}

async function executePostForRecord({
  record,
  mergedDraft,
  mergedSalonOptions,
  postingMode = "live",
  headless = SALON_HEADLESS_DEFAULT,
} = {}) {
  const debugDir = path.join(
    SERVER_DIR,
    "debug",
    `auto-${record.id}-${Date.now()}`,
  );

  const workingRecord = await updatePostRecord(record.id, {
    status: postingMode === "review" ? "reviewing" : "posting",
    draft: mergedDraft,
    salonOptions: mergedSalonOptions,
    error: null,
    postResult: null,
  });

  const postResult = await publishBlogToSalon({
    title: mergedDraft.title,
    body: mergedDraft.body,
    categoryCode: mergedDraft.categoryCode,
    stylistId: mergedSalonOptions.stylistId,
    stylistName: mergedSalonOptions.stylistName,
    couponId: mergedSalonOptions.couponId,
    couponTitle: mergedSalonOptions.couponTitle,
    imagePaths: (workingRecord.images ?? []).map((image) => image.absolutePath),
    dryRun: false,
    headless,
    debugDir,
    submitMode: postingMode === "review" ? "review" : "live",
  });

  return updatePostRecord(workingRecord.id, {
    status: postingMode === "review" ? "review_ready" : "posted",
    error: null,
    postResult: {
      ...postResult,
      debugDir,
    },
  });
}

async function runBackgroundAutoPost({
  record,
  notes = "",
  images = [],
  overrides = null,
  salonOptions = {},
  postingMode = "live",
} = {}) {
  let workingRecord = record;

  try {
    if (!workingRecord.draft) {
      const draft = await generateBlogDraft({ notes, images });
      workingRecord = await updatePostRecord(workingRecord.id, {
        status: "draft_ready",
        draft,
        error: null,
      });
    }

    const mergedDraft = normalizeDraftInput({
      ...workingRecord.draft,
      ...(overrides ?? {}),
    });
    const mergedSalonOptions = normalizeSalonOptions({
      ...workingRecord.salonOptions,
      ...(salonOptions ?? {}),
    });

    await executePostForRecord({
      record: workingRecord,
      mergedDraft,
      mergedSalonOptions,
      postingMode,
      headless: true,
    });
  } catch (error) {
    console.error("Failed to auto-post in background:", error);

    if (workingRecord?.id) {
      await updatePostRecord(workingRecord.id, {
        status: "failed",
        error: errorMessageForClient(error),
      }).catch(() => {});
    }
  }
}

async function getDraftRecordOrThrow(draftId) {
  const record = await getPostRecord(draftId);
  if (!record) {
    throw createHttpError(`Draft not found: ${draftId}`, 404);
  }

  if (!record.draft) {
    throw createHttpError("This record does not have an AI draft yet.", 400);
  }

  return record;
}

app.get("/login", (req, res) => {
  if (sessionFromRequest(req)) {
    return res.redirect("/");
  }

  return res.sendFile(path.join(PUBLIC_DIR, "login.html"));
});

app.get("/login.js", (req, res) => {
  res.type("application/javascript");
  return res.sendFile(path.join(PUBLIC_DIR, "login.js"));
});

app.get("/styles.css", (req, res) => {
  res.type("text/css");
  return res.sendFile(path.join(PUBLIC_DIR, "styles.css"));
});

app.post("/api/auth/login", async (req, res) => {
  const username = String(req.body?.username ?? "").trim();
  const password = String(req.body?.password ?? "");

  const account = await findStaffAccount(username);
  if (!account || !safeEqual(password, account.password)) {
    clearSessionCookie(res);
    return res.status(401).json({ error: "スタッフIDかパスワードが違います。" });
  }

  setSessionCookie(res, account);
  return res.json({
    authenticated: true,
    user: account.username,
    displayName: account.displayName,
    salonDefaults: account.salonDefaults,
  });
});

app.get("/api/auth/session", async (req, res) => {
  const session = sessionFromRequest(req);
  if (!session) {
    clearSessionCookie(res);
    return res.status(401).json({ error: "Staff login required." });
  }

  const account = await findStaffAccount(session.username);

  return res.json({
    authenticated: true,
    user: session.username,
    displayName: account?.displayName ?? session.displayName ?? session.username,
    salonDefaults: normalizeStaffSalonDefaults(account),
  });
});

app.post("/api/auth/logout", (req, res) => {
  clearSessionCookie(res);
  return res.json({ ok: true });
});

app.use(requireStaffSession);
app.use("/uploads", express.static(UPLOADS_DIR));
app.use(express.static(PUBLIC_DIR));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/settings", (req, res) => {
  res.json({
    authRequired: true,
    aiMode: AI_DEMO_MODE ? "demo" : "live",
    salonHeadless: SALON_HEADLESS_DEFAULT,
    maxImages: 4,
    staffUser: req.staffSession?.username ?? null,
    staffDisplayName: req.staffSession?.displayName ?? req.staffSession?.username ?? null,
  });
});

app.get("/api/staff/preferences", async (req, res) => {
  try {
    const username = req.staffSession?.username ?? "";
    const preference = await getStaffPreference(username);
    return res.json({
      preference: normalizeStaffPreference(preference, username),
    });
  } catch (error) {
    console.error("Failed to load staff preference:", error);
    return res.status(500).json({ error: errorMessageForClient(error) });
  }
});

app.put("/api/staff/preferences", async (req, res) => {
  try {
    const username = req.staffSession?.username ?? "";
    const nextPreference = await updateStaffPreference(username, {
      salonOptions: normalizeSalonOptions(req.body?.salonOptions),
    });

    return res.json({
      preference: normalizeStaffPreference(nextPreference, username),
    });
  } catch (error) {
    console.error("Failed to save staff preference:", error);
    return res
      .status(statusCodeForError(error))
      .json({ error: errorMessageForClient(error) });
  }
});

app.get("/api/categories", (req, res) => {
  res.json({ items: BLOG_CATEGORIES });
});

app.get("/api/salon/options", async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "1";
    const options = await getSalonOptions(forceRefresh);
    return res.json(options);
  } catch (error) {
    console.error("Failed to load Salon Board options:", error);
    return res
      .status(statusCodeForError(error))
      .json({ error: errorMessageForClient(error) });
  }
});

app.get("/api/history", async (req, res) => {
  try {
    const items = await listPostRecords(20);
    return res.json({ items: items.map(toClientRecord) });
  } catch (error) {
    console.error("Failed to load history:", error);
    return res.status(500).json({ error: errorMessageForClient(error) });
  }
});

app.post("/api/drafts", async (req, res) => {
  try {
    const { notes = "", images = [], salonOptions = {} } = req.body ?? {};
    const record = await createDraftRecord({ notes, images, salonOptions });
    return res.status(201).json({ record: toClientRecord(record) });
  } catch (error) {
    console.error("Failed to create draft:", error);
    return res
      .status(statusCodeForError(error))
      .json({ error: errorMessageForClient(error) });
  }
});

app.post("/api/auto-post", async (req, res) => {
  const {
    draftId = null,
    notes = "",
    images = [],
    draft: overrides = null,
    salonOptions = {},
    postingMode = "live",
    background = false,
  } = req.body ?? {};

  let record;

  try {
    if (background) {
      if (draftId) {
        record = await getDraftRecordOrThrow(draftId);
        record = await updatePostRecord(record.id, {
          status: postingMode === "review" ? "reviewing" : "posting",
          error: null,
          postResult: null,
        });
      } else {
        record = await createQueuedPostRecord({ notes, images, salonOptions });
      }

      void runBackgroundAutoPost({
        record,
        notes,
        images,
        overrides,
        salonOptions,
        postingMode,
      });

      return res.status(202).json({
        queued: true,
        background: true,
        record: toClientRecord(record),
      });
    }

    record = draftId
      ? await getDraftRecordOrThrow(draftId)
      : await createDraftRecord({ notes, images, salonOptions });

    const mergedDraft = normalizeDraftInput({
      ...record.draft,
      ...(overrides ?? {}),
    });
    const mergedSalonOptions = normalizeSalonOptions({
      ...record.salonOptions,
      ...(salonOptions ?? {}),
    });

    const updatedRecord = await executePostForRecord({
      record,
      mergedDraft,
      mergedSalonOptions,
      postingMode,
      headless: SALON_HEADLESS_DEFAULT,
    });

    return res.json({ record: toClientRecord(updatedRecord) });
  } catch (error) {
    console.error("Failed to auto-post:", error);

    if (record?.id) {
      record = await updatePostRecord(record.id, {
        status: "failed",
        error: errorMessageForClient(error),
      });
    }

    return res
      .status(statusCodeForError(error))
      .json({
        error: errorMessageForClient(error),
        record: record ? toClientRecord(record) : null,
      });
  }
});

app.post("/generate", async (req, res) => {
  try {
    const { theme } = req.body;
    if (!theme) {
      return res.status(400).json({ error: "theme is required" });
    }

    const blog = await generateBlog(theme);
    return res.json({ blog });
  } catch (error) {
    console.error("Failed to generate blog:", error);
    return res
      .status(statusCodeForError(error))
      .json({ error: errorMessageForClient(error) });
  }
});

app.post("/schedule", async (req, res) => {
  try {
    const {
      count,
      theme,
      dryRun = true,
      headless = SALON_HEADLESS_DEFAULT,
      debugDir = null,
      submitMode = "live",
      manualMode = null,
    } = req.body ?? {};
    const effectiveHeadless = manualMode ? false : headless;

    const scheduledDates = await schedulePosts({
      count,
      theme,
      dryRun,
      headless: effectiveHeadless,
      debugDir,
      submitMode,
      manualMode,
    });

    return res.json({
      status: dryRun
        ? "dry-run scheduled"
        : manualMode === "image-upload"
          ? "manual image-upload ready"
          : manualMode === "editor"
            ? "manual editor ready"
            : submitMode === "review"
              ? "review scheduled"
              : "scheduled",
      count: scheduledDates.length,
      dates: scheduledDates,
      debugDir,
      submitMode,
      manualMode,
    });
  } catch (error) {
    console.error("Failed to schedule posts:", error);
    return res
      .status(statusCodeForError(error))
      .json({ error: errorMessageForClient(error) });
  }
});

app.listen(PORT, HOST, () => {
  const localUrls = [`http://localhost:${PORT}/login`];
  const lanUrls = getLocalIpAddresses().map((address) => `http://${address}:${PORT}/login`);

  console.log(`Server running on ${HOST}:${PORT}`);
  console.log("Local:", localUrls.join(" "));

  if (lanUrls.length > 0) {
    console.log("LAN:", lanUrls.join(" "));
  }
});
