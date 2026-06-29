const state = {
  categories: [],
  currentRecord: null,
  files: [],
  historyItems: [],
  historyFilter: "all",
  historyPollTimerId: null,
  isBusy: false,
  pendingBackgroundRecordIds: new Set(),
  salonBoardOptions: {
    stylists: [],
    coupons: [],
  },
  staffPreferences: {
    salonOptions: {
      stylistId: "",
      stylistName: "",
      couponId: "",
      couponTitle: "",
    },
    updatedAt: null,
  },
  session: {
    authenticated: false,
    displayName: "",
    salonDefaults: {
      stylistId: "",
      stylistName: "",
      couponId: "",
      couponTitle: "",
    },
    user: "",
  },
  settings: {
    authRequired: true,
    aiMode: "live",
    salonHeadless: false,
    maxImages: 4,
  },
};

const elements = {
  cameraInput: document.querySelector("#cameraInput"),
  imagesInput: document.querySelector("#imagesInput"),
  notesInput: document.querySelector("#notesInput"),
  stylistSelect: document.querySelector("#stylistSelect"),
  couponSelect: document.querySelector("#couponSelect"),
  refreshSalonOptionsButton: document.querySelector("#refreshSalonOptionsButton"),
  salonOptionsStatus: document.querySelector("#salonOptionsStatus"),
  previewGrid: document.querySelector("#previewGrid"),
  clearPhotosButton: document.querySelector("#clearPhotosButton"),
  selectedCountLabel: document.querySelector("#selectedCountLabel"),
  remainingCountLabel: document.querySelector("#remainingCountLabel"),
  draftButton: document.querySelector("#draftButton"),
  reviewPostButton: document.querySelector("#reviewPostButton"),
  autoPostButton: document.querySelector("#autoPostButton"),
  publishDraftButton: document.querySelector("#publishDraftButton"),
  refreshHistoryButton: document.querySelector("#refreshHistoryButton"),
  statusMessage: document.querySelector("#statusMessage"),
  draftEmpty: document.querySelector("#draftEmpty"),
  draftEditor: document.querySelector("#draftEditor"),
  titleInput: document.querySelector("#titleInput"),
  categorySelect: document.querySelector("#categorySelect"),
  bodyInput: document.querySelector("#bodyInput"),
  historyList: document.querySelector("#historyList"),
  historySummary: document.querySelector("#historySummary"),
  historyFilters: document.querySelector("#historyFilters"),
  aiModeBadge: document.querySelector("#aiModeBadge"),
  runtimeModeBadge: document.querySelector("#runtimeModeBadge"),
  staffUserBadge: document.querySelector("#staffUserBadge"),
  heroPhotoCount: document.querySelector("#heroPhotoCount"),
  heroStylistValue: document.querySelector("#heroStylistValue"),
  heroNotificationValue: document.querySelector("#heroNotificationValue"),
  logoutButton: document.querySelector("#logoutButton"),
  suggestedMenuOutput: document.querySelector("#suggestedMenuOutput"),
  serviceSummaryOutput: document.querySelector("#serviceSummaryOutput"),
  inferenceConfidenceOutput: document.querySelector("#inferenceConfidenceOutput"),
  liveStatusCard: document.querySelector("#liveStatusCard"),
  liveStatusEyebrow: document.querySelector("#liveStatusEyebrow"),
  liveStatusChip: document.querySelector("#liveStatusChip"),
  liveStatusTitle: document.querySelector("#liveStatusTitle"),
  liveStatusDescription: document.querySelector("#liveStatusDescription"),
};

const HISTORY_FILTERS = [
  { key: "all", label: "すべて" },
  { key: "posted", label: "投稿済み" },
  { key: "draft_ready", label: "下書き完了" },
  { key: "posting", label: "投稿中" },
  { key: "failed", label: "失敗" },
];
const SALON_COMPATIBLE_EXTENSIONS = [".jpg", ".jpeg", ".gif", ".png"];

function setStatus(message, tone = "neutral") {
  elements.statusMessage.textContent = message;
  elements.statusMessage.dataset.tone = tone;
}

function setSalonOptionsStatus(message, tone = "neutral") {
  elements.salonOptionsStatus.textContent = message;
  elements.salonOptionsStatus.dataset.tone = tone;
}

function setBusy(isBusy) {
  state.isBusy = isBusy;
  renderActionState();
}

function emptySalonOptions() {
  return {
    stylistId: "",
    stylistName: "",
    couponId: "",
    couponTitle: "",
  };
}

function canUseBrowserNotifications() {
  return typeof window !== "undefined" && "Notification" in window;
}

async function ensureNotificationPermission() {
  if (!canUseBrowserNotifications()) {
    return false;
  }

  if (Notification.permission === "granted") {
    return true;
  }

  if (Notification.permission === "denied") {
    return false;
  }

  try {
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, options);

  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("スタッフログインが必要です。");
  }

  return response;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatDate(value) {
  if (!value) {
    return "";
  }

  return new Intl.DateTimeFormat("ja-JP", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function statusLabel(status) {
  const map = {
    generating: "AI生成中",
    draft_ready: "下書き完了",
    posting: "投稿中",
    posted: "投稿完了",
    review_ready: "確認待ち",
    failed: "失敗",
    reviewing: "確認画面へ移動中",
  };

  return map[status] ?? status;
}

function confidenceLabel(level) {
  const map = {
    high: "高め",
    medium: "ほどほど",
    low: "控えめ",
  };

  return map[level] ?? "控えめ";
}

function createFileEntry(file) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    file,
    previewUrl: URL.createObjectURL(file),
  };
}

function isSalonCompatibleImage(file) {
  const lowerName = String(file?.name ?? "").toLowerCase();
  const mimeType = String(file?.type ?? "").toLowerCase();

  if (
    mimeType === "image/jpeg" ||
    mimeType === "image/png" ||
    mimeType === "image/gif"
  ) {
    return true;
  }

  return SALON_COMPATIBLE_EXTENSIONS.some((extension) => lowerName.endsWith(extension));
}

function revokeFileEntries(entries) {
  for (const entry of entries) {
    URL.revokeObjectURL(entry.previewUrl);
  }
}

function renderSelectionMeta() {
  const maxImages = state.settings.maxImages;
  const selectedCount = state.files.length;
  const remainingCount = Math.max(maxImages - selectedCount, 0);

  elements.selectedCountLabel.textContent = `${selectedCount} / ${maxImages} 枚`;
  elements.remainingCountLabel.textContent = String(remainingCount);
  elements.heroPhotoCount.textContent = `${selectedCount} / ${maxImages} 枚`;
}

function renderActionState() {
  const hasPhotos = state.files.length > 0;
  const hasDraft = Boolean(state.currentRecord?.id);
  const uploadLocked = state.isBusy || state.files.length >= state.settings.maxImages;

  elements.draftButton.disabled = state.isBusy || !hasPhotos;
  elements.reviewPostButton.disabled = state.isBusy || !hasPhotos;
  elements.autoPostButton.disabled = state.isBusy || !hasPhotos;
  elements.publishDraftButton.disabled = state.isBusy || !hasDraft;
  elements.refreshHistoryButton.disabled = state.isBusy;
  elements.refreshSalonOptionsButton.disabled = state.isBusy;
  elements.clearPhotosButton.disabled = state.isBusy || !hasPhotos;
  elements.cameraInput.disabled = uploadLocked;
  elements.imagesInput.disabled = uploadLocked;
}

function resetDraftState() {
  state.currentRecord = null;
  elements.draftEditor.classList.add("is-hidden");
  elements.draftEmpty.classList.remove("is-hidden");
  renderActionState();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function currentSalonOptionsPayload() {
  const selectedStylist = state.salonBoardOptions.stylists.find(
    (item) => item.id === elements.stylistSelect.value,
  );
  const selectedCoupon = state.salonBoardOptions.coupons.find(
    (item) => item.id === elements.couponSelect.value,
  );

  return {
    stylistId: selectedStylist?.id ?? "",
    stylistName: selectedStylist?.label ?? "",
    couponId: selectedCoupon?.id ?? "",
    couponTitle: selectedCoupon?.label ?? "",
  };
}

async function currentImagesPayload() {
  if (state.files.length === 0) {
    throw new Error("写真を1枚以上追加してください。");
  }

  return Promise.all(
    state.files.map(async (entry) => ({
      name: entry.file.name,
      type: entry.file.type,
      dataUrl: await readFileAsDataUrl(entry.file),
    })),
  );
}

function renderRuntimeMode() {
  elements.aiModeBadge.textContent =
    state.settings.aiMode === "demo" ? "AI: demo mode" : "AI: live mode";
  elements.aiModeBadge.dataset.mode = state.settings.aiMode;

  elements.runtimeModeBadge.textContent = state.settings.salonHeadless
    ? "投稿モード: headless"
    : "投稿モード: browser visible";
  elements.runtimeModeBadge.dataset.mode = state.settings.salonHeadless
    ? "headless"
    : "visible";
}

function renderStaffSession() {
  const sessionLabel = state.session.displayName || state.session.user;
  elements.staffUserBadge.textContent = sessionLabel
    ? `ログイン中: ${sessionLabel}`
    : "スタッフ未確認";
}

function renderHeroQuickStatus() {
  const selectedStylist = state.salonBoardOptions.stylists.find(
    (item) => item.id === elements.stylistSelect.value,
  );

  elements.heroStylistValue.textContent = selectedStylist?.label || "自動で選択";

  if (state.pendingBackgroundRecordIds.size > 0) {
    elements.heroNotificationValue.textContent = `投稿中 ${state.pendingBackgroundRecordIds.size}件`;
    return;
  }

  if (!canUseBrowserNotifications()) {
    elements.heroNotificationValue.textContent = "履歴で確認";
    return;
  }

  if (Notification.permission === "granted") {
    elements.heroNotificationValue.textContent = "通知オン";
    return;
  }

  if (Notification.permission === "denied") {
    elements.heroNotificationValue.textContent = "通知オフ";
    return;
  }

  elements.heroNotificationValue.textContent = "未設定";
}

function normalizeSelectableText(value) {
  return String(value ?? "").replace(/\s+/g, "").replace(/\u3000/g, "").toLowerCase();
}

function findMatchingSalonOption(options, preferredId = "", preferredLabel = "") {
  const normalizedId = normalizeSelectableText(preferredId);
  const normalizedLabel = normalizeSelectableText(preferredLabel);

  if (normalizedId) {
    const byId =
      options.find((option) => normalizeSelectableText(option.id) === normalizedId) ?? null;
    if (byId) {
      return byId;
    }
  }

  if (normalizedLabel) {
    return (
      options.find((option) => normalizeSelectableText(option.label) === normalizedLabel) ??
      options.find((option) => normalizeSelectableText(option.label).includes(normalizedLabel)) ??
      null
    );
  }

  return null;
}

function resolveStaffLinkedStylist() {
  const linkedStylist = findMatchingSalonOption(
    state.salonBoardOptions.stylists,
    state.session.salonDefaults?.stylistId,
    state.session.salonDefaults?.stylistName,
  );
  if (linkedStylist) {
    return linkedStylist;
  }

  const savedStylist = findMatchingSalonOption(
    state.salonBoardOptions.stylists,
    state.staffPreferences.salonOptions?.stylistId,
    state.staffPreferences.salonOptions?.stylistName,
  );
  if (savedStylist) {
    return savedStylist;
  }

  return (
    findMatchingSalonOption(
      state.salonBoardOptions.stylists,
      "",
      state.session.displayName,
    ) ??
    findMatchingSalonOption(
      state.salonBoardOptions.stylists,
      "",
      state.session.user,
    ) ??
    null
  );
}

function resolveStaffLinkedCoupon() {
  return (
    findMatchingSalonOption(
      state.salonBoardOptions.coupons,
      state.session.salonDefaults?.couponId,
      state.session.salonDefaults?.couponTitle,
    ) ??
    findMatchingSalonOption(
      state.salonBoardOptions.coupons,
      state.staffPreferences.salonOptions?.couponId,
      state.staffPreferences.salonOptions?.couponTitle,
    ) ??
    null
  );
}

function applyStaffSalonDefaults() {
  if (!elements.stylistSelect.value) {
    const preferredStylist = resolveStaffLinkedStylist();
    if (preferredStylist) {
      elements.stylistSelect.value = preferredStylist.id;
    }
  }

  if (!elements.couponSelect.value) {
    const preferredCoupon = resolveStaffLinkedCoupon();
    if (preferredCoupon) {
      elements.couponSelect.value = preferredCoupon.id;
    }
  }
}

function renderPreviews() {
  elements.previewGrid.innerHTML = "";
  renderSelectionMeta();
  renderActionState();

  if (state.files.length === 0) {
    elements.previewGrid.innerHTML = `
      <div class="preview-empty">
        まだ写真が選ばれていません。仕上がり写真や施術途中の写真を追加してください。
      </div>
    `;
    return;
  }

  for (const entry of state.files) {
    const item = document.createElement("article");
    item.className = "preview-card";
    item.innerHTML = `
      <div class="preview-image-wrap">
        <img alt="${escapeHtml(entry.file.name)}" />
        <button
          class="preview-remove"
          type="button"
          data-remove-file-id="${entry.id}"
          aria-label="${escapeHtml(entry.file.name)} を削除"
        >
          削除
        </button>
      </div>
      <div class="preview-meta">
        <strong>${escapeHtml(entry.file.name)}</strong>
        <span>${Math.round(entry.file.size / 1024)} KB</span>
      </div>
    `;

    item.querySelector("img").src = entry.previewUrl;
    elements.previewGrid.append(item);
  }
}

function renderCategories() {
  elements.categorySelect.innerHTML = state.categories
    .map(
      (category) =>
        `<option value="${category.code}">${escapeHtml(category.label)}</option>`,
    )
    .join("");
}

function renderSalonBoardOptions() {
  const currentStylistValue = elements.stylistSelect.value;
  const currentCouponValue = elements.couponSelect.value;
  const stylistOptions = [
    `<option value="">${
      state.salonBoardOptions.stylists.length > 0
        ? "指定しない（先頭候補を使用）"
        : "Salon Board の投稿者候補をまだ取得できていません"
    }</option>`,
    ...state.salonBoardOptions.stylists.map(
      (option) => `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`,
    ),
  ];
  const couponOptions = [
    `<option value="">${
      state.salonBoardOptions.coupons.length > 0
        ? "選択しない"
        : "Salon Board のクーポン候補をまだ取得できていません"
    }</option>`,
    ...state.salonBoardOptions.coupons.map(
      (option) => `<option value="${escapeHtml(option.id)}">${escapeHtml(option.label)}</option>`,
    ),
  ];

  elements.stylistSelect.innerHTML = stylistOptions.join("");
  elements.couponSelect.innerHTML = couponOptions.join("");
  if (state.salonBoardOptions.stylists.some((item) => item.id === currentStylistValue)) {
    elements.stylistSelect.value = currentStylistValue;
  }
  if (state.salonBoardOptions.coupons.some((item) => item.id === currentCouponValue)) {
    elements.couponSelect.value = currentCouponValue;
  }

  applyStaffSalonDefaults();
  renderHeroQuickStatus();
}

function renderInference(record) {
  const draft = record?.draft ?? {};

  elements.suggestedMenuOutput.textContent = draft.suggestedMenu || "無理に推定しない";
  elements.serviceSummaryOutput.textContent =
    draft.serviceSummary || "写真から自然に読み取れる範囲では特定を控えています。";
  elements.inferenceConfidenceOutput.textContent = confidenceLabel(
    draft.inferenceConfidence,
  );
  elements.inferenceConfidenceOutput.dataset.level =
    draft.inferenceConfidence || "low";
}

function showDraftEditor(record) {
  state.currentRecord = record;
  elements.draftEmpty.classList.add("is-hidden");
  elements.draftEditor.classList.remove("is-hidden");

  elements.titleInput.value = record.draft?.title ?? "";
  elements.bodyInput.value = record.draft?.body ?? "";
  elements.categorySelect.value =
    record.draft?.categoryCode ?? state.categories.at(-1)?.code ?? "";
  elements.stylistSelect.value =
    record.salonOptions?.stylistId && state.salonBoardOptions.stylists.some(
      (item) => item.id === record.salonOptions.stylistId,
    )
      ? record.salonOptions.stylistId
      : "";
  elements.couponSelect.value =
    record.salonOptions?.couponId && state.salonBoardOptions.coupons.some(
      (item) => item.id === record.salonOptions.couponId,
    )
      ? record.salonOptions.couponId
      : "";
  applyStaffSalonDefaults();
  renderInference(record);
  renderActionState();
}

function renderHistorySummary(items) {
  const total = items.length;
  const posted = items.filter((item) => item.status === "posted").length;
  const failed = items.filter((item) => item.status === "failed").length;
  const drafting = items.filter((item) =>
    ["generating", "draft_ready", "posting", "reviewing"].includes(item.status),
  ).length;

  elements.historySummary.innerHTML = `
    <article class="summary-card">
      <span class="summary-label">全件</span>
      <strong>${total}</strong>
    </article>
    <article class="summary-card">
      <span class="summary-label">完了</span>
      <strong>${posted}</strong>
    </article>
    <article class="summary-card">
      <span class="summary-label">進行中</span>
      <strong>${drafting}</strong>
    </article>
    <article class="summary-card">
      <span class="summary-label">要確認</span>
      <strong>${failed}</strong>
    </article>
  `;
}

function renderHistoryFilters() {
  elements.historyFilters.innerHTML = HISTORY_FILTERS.map((filter) => {
    const isActive = filter.key === state.historyFilter;
    return `
      <button
        class="filter-chip${isActive ? " is-active" : ""}"
        type="button"
        data-filter="${filter.key}"
      >
        ${escapeHtml(filter.label)}
      </button>
    `;
  }).join("");
}

function filteredHistoryItems() {
  if (state.historyFilter === "all") {
    return state.historyItems;
  }

  return state.historyItems.filter((item) => item.status === state.historyFilter);
}

function renderHistoryList(items) {
  if (items.length === 0) {
    elements.historyList.innerHTML = `
      <div class="history-empty">
        条件に合う履歴がまだありません。
      </div>
    `;
    return;
  }

  elements.historyList.innerHTML = items
    .map((item) => {
      const firstImage = item.images?.[0]?.publicPath;
      const draft = item.draft ?? {};
      const tags = [
        draft.categoryLabel || "カテゴリ未設定",
        item.salonOptions?.stylistName ? `投稿者 ${item.salonOptions.stylistName}` : "",
        item.salonOptions?.couponTitle ? `クーポン ${item.salonOptions.couponTitle}` : "",
        draft.suggestedMenu ? `推定 ${draft.suggestedMenu}` : "",
        item.images?.length ? `画像 ${item.images.length}枚` : "",
      ].filter(Boolean);
      const statusNote =
        item.status === "posted"
          ? "投稿まで完了しています。"
          : item.status === "review_ready"
            ? "確認画面まで進めて止めています。"
            : ["generating", "draft_ready", "posting", "reviewing"].includes(item.status)
              ? "裏で処理中です。履歴を更新すると最新状態に切り替わります。"
              : "";

      return `
        <article class="history-card" data-status="${escapeHtml(item.status)}">
          <div class="history-top">
            <span class="status-chip">${escapeHtml(statusLabel(item.status))}</span>
            <span class="history-date">${escapeHtml(formatDate(item.updatedAt || item.createdAt))}</span>
          </div>
          <div class="history-body">
            ${
              firstImage
                ? `<img class="history-image" src="${escapeHtml(firstImage)}" alt="${escapeHtml(draft.title ?? "uploaded image")}" />`
                : `<div class="history-placeholder">NO IMAGE</div>`
            }
            <div class="history-copy">
              <h3>${escapeHtml(draft.title ?? "AI draft pending")}</h3>
              <div class="history-tag-row">
                ${tags
                  .map((tag) => `<span class="history-tag">${escapeHtml(tag)}</span>`)
                  .join("")}
              </div>
              <p>${escapeHtml(draft.serviceSummary || item.notes || "メモはありません。")}</p>
              ${
                statusNote
                  ? `<p class="history-note">${escapeHtml(statusNote)}</p>`
                  : ""
              }
              ${
                item.postResult?.debugDir
                  ? `<p class="history-debug">debug: ${escapeHtml(item.postResult.debugDir)}</p>`
                  : ""
              }
              ${item.error ? `<p class="history-error">${escapeHtml(item.error)}</p>` : ""}
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function latestLiveRecord() {
  return (
    state.historyItems.find((item) =>
      state.pendingBackgroundRecordIds.has(item.id) ||
      ["generating", "draft_ready", "posting", "reviewing"].includes(item.status),
    ) ??
    state.historyItems[0] ??
    state.currentRecord
  );
}

function renderLiveStatus() {
  const record = latestLiveRecord();
  if (!record) {
    elements.liveStatusCard.classList.add("is-hidden");
    return;
  }

  const draftTitle = record.draft?.title || "最新の投稿";
  const isWorking = ["generating", "draft_ready", "posting", "reviewing"].includes(record.status);
  const description =
    record.status === "failed"
      ? record.error || "投稿結果を履歴で確認してください。"
      : record.status === "posted"
        ? "投稿まで完了しました。必要なら履歴から内容を見返せます。"
        : record.status === "review_ready"
          ? "確認画面まで進めて止めています。必要ならブラウザ側を確認してください。"
          : "この画面を開いたままでなくても処理は続きます。完了すると履歴と通知に反映されます。";

  elements.liveStatusCard.classList.remove("is-hidden");
  elements.liveStatusEyebrow.textContent = isWorking ? "Now Working" : "Latest Result";
  elements.liveStatusChip.textContent = statusLabel(record.status);
  elements.liveStatusChip.dataset.tone =
    record.status === "failed"
      ? "failed"
      : record.status === "posted"
        ? "success"
        : isWorking
          ? "working"
          : "neutral";
  elements.liveStatusTitle.textContent = isWorking
    ? `${draftTitle} を処理しています`
    : draftTitle;
  elements.liveStatusDescription.textContent = description;
}

function renderHistoryArea() {
  renderHistorySummary(state.historyItems);
  renderHistoryFilters();
  renderHistoryList(filteredHistoryItems());
  renderLiveStatus();
  reconcileBackgroundPostStatus();
  renderHeroQuickStatus();
}

async function loadSettings() {
  const response = await apiFetch("/api/settings");
  const data = await response.json();
  state.settings = {
    ...state.settings,
    ...data,
  };
  renderRuntimeMode();
}

async function loadCategories() {
  const response = await apiFetch("/api/categories");
  const data = await response.json();
  state.categories = data.items;
  renderCategories();
}

async function loadSalonBoardOptions(forceRefresh = false) {
  setSalonOptionsStatus("Salon Board の選択肢を読み込んでいます...", "neutral");
  const query = forceRefresh ? "?refresh=1" : "";
  const response = await apiFetch(`/api/salon/options${query}`);
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Salon Board options failed");
  }

  state.salonBoardOptions = {
    stylists: data.stylists ?? [],
    coupons: data.coupons ?? [],
  };
  renderSalonBoardOptions();

  if (data.stale) {
    setSalonOptionsStatus(
      `Salon Board に今は接続できなかったため、前回同期した候補を表示しています。投稿者 ${state.salonBoardOptions.stylists.length}件 / クーポン ${state.salonBoardOptions.coupons.length}件。`,
      "neutral",
    );
    return;
  }

  setSalonOptionsStatus(
    `投稿者 ${state.salonBoardOptions.stylists.length}件 / クーポン ${state.salonBoardOptions.coupons.length}件 を同期しました。`,
    "success",
  );
}

async function loadStaffPreferences() {
  const response = await apiFetch("/api/staff/preferences");
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Staff preference failed");
  }

  state.staffPreferences = {
    salonOptions: {
      ...emptySalonOptions(),
      ...(data.preference?.salonOptions ?? {}),
    },
    updatedAt: data.preference?.updatedAt ?? null,
  };

  renderSalonBoardOptions();
}

async function loadHistory() {
  const response = await apiFetch("/api/history");
  const data = await response.json();
  state.historyItems = data.items ?? [];
  renderHistoryArea();
}

async function loadSession() {
  const response = await apiFetch("/api/auth/session");
  const data = await response.json();
  state.session = {
    authenticated: Boolean(data.authenticated),
    displayName: data.displayName ?? data.user ?? "",
    salonDefaults: {
      ...emptySalonOptions(),
      ...(data.salonDefaults ?? {}),
    },
    user: data.user ?? "",
  };
  renderStaffSession();
  renderSalonBoardOptions();
}

async function saveStaffPreferences() {
  const salonOptions = currentSalonOptionsPayload();
  const response = await apiFetch("/api/staff/preferences", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ salonOptions }),
  });
  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Staff preference save failed");
  }

  state.staffPreferences = {
    salonOptions: {
      ...emptySalonOptions(),
      ...(data.preference?.salonOptions ?? {}),
    },
    updatedAt: data.preference?.updatedAt ?? null,
  };
}

async function createDraft() {
  setBusy(true);
  setStatus("AI が写真を読み取って下書きを作っています...", "neutral");

  try {
    const images = await currentImagesPayload();
    const response = await apiFetch("/api/drafts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        notes: elements.notesInput.value.trim(),
        images,
        salonOptions: currentSalonOptionsPayload(),
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "AI draft failed");
    }

    showDraftEditor(data.record);
    setStatus(
      "AI下書きができました。推定メニューは控えめに出しているので、違和感があればそのまま無視して大丈夫です。",
      "success",
    );
    await loadHistory();
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

async function autoPostDirect() {
  setBusy(true);
  setStatus("バックグラウンド投稿を開始しています...", "neutral");

  try {
    const notificationsEnabled = await ensureNotificationPermission();
    const images = await currentImagesPayload();
    const response = await apiFetch("/api/auto-post", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        background: true,
        notes: elements.notesInput.value.trim(),
        images,
        salonOptions: currentSalonOptionsPayload(),
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Auto-post failed");
    }

    if (data.record?.id) {
      state.pendingBackgroundRecordIds.add(data.record.id);
      startHistoryPolling();
      renderHeroQuickStatus();
    }

    if (data.record?.draft) {
      showDraftEditor(data.record);
    }

    setStatus(
      notificationsEnabled
        ? "バックグラウンド投稿を開始しました。完了したら通知します。"
        : "バックグラウンド投稿を開始しました。履歴が更新されたら結果を反映します。",
      "success",
    );
    await loadHistory();
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

async function reviewPostDirect() {
  setBusy(true);
  setStatus("確認画面までの安全デモを準備しています...", "neutral");

  try {
    const images = await currentImagesPayload();
    const response = await apiFetch("/api/auto-post", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        notes: elements.notesInput.value.trim(),
        images,
        salonOptions: currentSalonOptionsPayload(),
        postingMode: "review",
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Review demo failed");
    }

    showDraftEditor(data.record);
    setStatus("確認画面まで進めて止めました。Salon Board 側の確認画面を見てください。", "success");
    await loadHistory();
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

async function publishEditedDraft() {
  if (!state.currentRecord?.id) {
    setStatus("先に AI 下書きを作成してください。", "error");
    return;
  }

  setBusy(true);
  setStatus("編集内容で Salon Board へ投稿しています...", "neutral");

  try {
    const response = await apiFetch("/api/auto-post", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        draftId: state.currentRecord.id,
        salonOptions: currentSalonOptionsPayload(),
        draft: {
          title: elements.titleInput.value,
          body: elements.bodyInput.value,
          categoryCode: elements.categorySelect.value,
          suggestedMenu: state.currentRecord.draft?.suggestedMenu ?? "",
          serviceSummary: state.currentRecord.draft?.serviceSummary ?? "",
          inferenceConfidence: state.currentRecord.draft?.inferenceConfidence ?? "low",
        },
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Publishing failed");
    }

    showDraftEditor(data.record);
    setStatus("投稿が完了しました。", "success");
    await loadHistory();
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    setBusy(false);
  }
}

function appendFiles(fileList) {
  const imageFiles = Array.from(fileList ?? []).filter((file) =>
    String(file.type ?? "").startsWith("image/"),
  );

  const incomingFiles = imageFiles.filter(isSalonCompatibleImage);
  const rejectedFiles = imageFiles.filter((file) => !isSalonCompatibleImage(file));

  if (incomingFiles.length === 0 && rejectedFiles.length === 0) {
    return;
  }

  if (incomingFiles.length === 0 && rejectedFiles.length > 0) {
    setStatus(
      "Salon Board に投稿できるのは jpg / jpeg / gif / png です。iPhone写真が HEIC の場合は JPEG に変換して追加してください。",
      "error",
    );
    renderActionState();
    return;
  }

  const remainingCount = Math.max(state.settings.maxImages - state.files.length, 0);
  if (remainingCount === 0) {
    setStatus(`写真は最大${state.settings.maxImages}枚までです。`, "error");
    renderActionState();
    return;
  }

  const acceptedFiles = incomingFiles.slice(0, remainingCount).map(createFileEntry);
  const ignoredCount = incomingFiles.length - acceptedFiles.length;

  state.files = [...state.files, ...acceptedFiles];
  resetDraftState();
  renderPreviews();

  if (rejectedFiles.length > 0) {
    setStatus(
      `追加できない画像がありました。Salon Board は jpg / jpeg / gif / png のみ対応です。`,
      "error",
    );
    return;
  }

  if (ignoredCount > 0) {
    setStatus(
      `写真は最大${state.settings.maxImages}枚までです。先頭${acceptedFiles.length}枚だけ追加しました。`,
      "neutral",
    );
    return;
  }

  setStatus(`${acceptedFiles.length}枚の写真を追加しました。`, "success");
}

function handleFilesChange(event) {
  appendFiles(event.target.files);
  event.target.value = "";
}

function handlePreviewGridClick(event) {
  const removeButton = event.target.closest("[data-remove-file-id]");
  if (!removeButton) {
    return;
  }

  const targetId = removeButton.dataset.removeFileId;
  const targetEntry = state.files.find((entry) => entry.id === targetId);
  if (!targetEntry) {
    return;
  }

  URL.revokeObjectURL(targetEntry.previewUrl);
  state.files = state.files.filter((entry) => entry.id !== targetId);
  resetDraftState();
  renderPreviews();
  setStatus("写真を1枚外しました。", "neutral");
}

function clearPhotos() {
  revokeFileEntries(state.files);
  state.files = [];
  resetDraftState();
  renderPreviews();
  setStatus("写真をクリアしました。", "neutral");
}

function handleHistoryFilterClick(event) {
  const button = event.target.closest("[data-filter]");
  if (!button) {
    return;
  }

  state.historyFilter = button.dataset.filter;
  renderHistoryArea();
}

async function logout() {
  elements.logoutButton.disabled = true;
  setStatus("ログアウトしています...", "neutral");

  try {
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
  } finally {
    window.location.assign("/login");
  }
}

async function refreshSalonBoardOptions() {
  if (state.isBusy) {
    return;
  }

  try {
    await loadSalonBoardOptions(true);
  } catch (error) {
    setSalonOptionsStatus(error.message, "error");
  }
}

function isBackgroundPostFinished(record) {
  return ["posted", "review_ready", "failed"].includes(record?.status);
}

function startHistoryPolling() {
  if (state.historyPollTimerId !== null || state.pendingBackgroundRecordIds.size === 0) {
    return;
  }

  state.historyPollTimerId = window.setInterval(() => {
    void loadHistory().catch(() => {});
  }, 8000);
}

function stopHistoryPolling() {
  if (state.historyPollTimerId === null || state.pendingBackgroundRecordIds.size > 0) {
    return;
  }

  window.clearInterval(state.historyPollTimerId);
  state.historyPollTimerId = null;
}

function notifyBackgroundPostFinished(record) {
  const title =
    record.status === "posted"
      ? "ブログ投稿が完了しました"
      : record.status === "review_ready"
        ? "確認画面まで進みました"
        : "ブログ投稿でエラーが出ました";
  const body =
    record.status === "failed"
      ? record.error || "投稿結果を履歴で確認してください。"
      : `${record.draft?.title || "投稿"} の処理が完了しました。`;

  if (canUseBrowserNotifications() && Notification.permission === "granted") {
    const notification = new Notification(title, { body });
    notification.onclick = () => {
      window.focus();
    };
    renderHeroQuickStatus();
    return;
  }

  setStatus(`${title} ${body}`, record.status === "failed" ? "error" : "success");
  renderHeroQuickStatus();
}

function reconcileBackgroundPostStatus() {
  if (state.pendingBackgroundRecordIds.size === 0) {
    stopHistoryPolling();
    renderHeroQuickStatus();
    return;
  }

  for (const recordId of Array.from(state.pendingBackgroundRecordIds)) {
    const record = state.historyItems.find((item) => item.id === recordId);
    if (!record || !isBackgroundPostFinished(record)) {
      continue;
    }

    state.pendingBackgroundRecordIds.delete(recordId);
    notifyBackgroundPostFinished(record);

    if (record.draft) {
      showDraftEditor(record);
    }
  }

  stopHistoryPolling();
  renderHeroQuickStatus();
}

async function handleSalonOptionChange() {
  try {
    await saveStaffPreferences();
    renderHeroQuickStatus();
    setSalonOptionsStatus("このログインの初期値として保存しました。", "success");
  } catch (error) {
    setSalonOptionsStatus(error.message, "error");
  }
}

elements.cameraInput.addEventListener("change", handleFilesChange);
elements.imagesInput.addEventListener("change", handleFilesChange);
elements.previewGrid.addEventListener("click", handlePreviewGridClick);
elements.clearPhotosButton.addEventListener("click", clearPhotos);
elements.draftButton.addEventListener("click", createDraft);
elements.reviewPostButton.addEventListener("click", reviewPostDirect);
elements.autoPostButton.addEventListener("click", autoPostDirect);
elements.publishDraftButton.addEventListener("click", publishEditedDraft);
elements.refreshHistoryButton.addEventListener("click", loadHistory);
elements.refreshSalonOptionsButton.addEventListener("click", refreshSalonBoardOptions);
elements.historyFilters.addEventListener("click", handleHistoryFilterClick);
elements.logoutButton.addEventListener("click", logout);
elements.stylistSelect.addEventListener("change", handleSalonOptionChange);
elements.couponSelect.addEventListener("change", handleSalonOptionChange);

renderPreviews();
renderHeroQuickStatus();

async function init() {
  try {
    await loadSession();
    const results = await Promise.allSettled([
      loadSettings(),
      loadCategories(),
      loadHistory(),
      loadSalonBoardOptions(),
      loadStaffPreferences(),
    ]);

    const failedResult = results.find((result) => result.status === "rejected");
    if (failedResult?.reason && state.categories.length === 0) {
      throw failedResult.reason;
    }

    if (failedResult?.reason && !elements.salonOptionsStatus.textContent) {
      setSalonOptionsStatus(failedResult.reason.message, "error");
    }
  } catch (error) {
    setStatus(error.message, "error");
    setSalonOptionsStatus(error.message, "error");
  }
}

init();
