import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

export const SERVER_DIR = fileURLToPath(new URL(".", import.meta.url));
export const DATA_DIR = path.join(SERVER_DIR, "data");
export const UPLOADS_DIR = path.join(SERVER_DIR, "uploads");
export const HISTORY_FILE = path.join(DATA_DIR, "posts.json");
export const STAFF_PREFERENCES_FILE = path.join(DATA_DIR, "staff-preferences.json");

const MIME_EXTENSION_MAP = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

function createId(prefix = "item") {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`;
}

function sanitizeBaseName(fileName) {
  return path
    .basename(fileName, path.extname(fileName))
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "image";
}

function extensionFromMime(mimeType, fileName) {
  const mimeExtension = MIME_EXTENSION_MAP[mimeType];
  if (mimeExtension) {
    return mimeExtension;
  }

  const originalExtension = path.extname(fileName).replace(/^\./, "").toLowerCase();
  return originalExtension || "jpg";
}

function decodeDataUrl(dataUrl) {
  const match = /^data:(.+);base64,(.+)$/.exec(dataUrl ?? "");
  if (!match) {
    throw new Error("Invalid image payload. Expected a base64 data URL.");
  }

  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], "base64"),
  };
}

async function ensureDirectory(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

async function ensureHistoryFile() {
  try {
    await fs.access(HISTORY_FILE);
  } catch {
    await fs.writeFile(HISTORY_FILE, "[]\n", "utf8");
  }
}

async function ensureStaffPreferencesFile() {
  try {
    await fs.access(STAFF_PREFERENCES_FILE);
  } catch {
    await fs.writeFile(STAFF_PREFERENCES_FILE, "{}\n", "utf8");
  }
}

export async function ensureAppStorage() {
  await ensureDirectory(DATA_DIR);
  await ensureDirectory(UPLOADS_DIR);
  await ensureHistoryFile();
  await ensureStaffPreferencesFile();
}

export async function saveUploadedImages(images) {
  await ensureAppStorage();

  const batchId = createId("upload");
  const batchDir = path.join(UPLOADS_DIR, batchId);
  await ensureDirectory(batchDir);

  const savedImages = [];

  for (const [index, image] of images.entries()) {
    const { buffer, mimeType } = decodeDataUrl(image.dataUrl);
    const extension = extensionFromMime(mimeType, image.name ?? "");
    const baseName = sanitizeBaseName(image.name ?? `image-${index + 1}`);
    const fileName = `${String(index + 1).padStart(2, "0")}-${baseName}.${extension}`;
    const absolutePath = path.join(batchDir, fileName);

    await fs.writeFile(absolutePath, buffer);

    savedImages.push({
      id: createId("img"),
      fileName,
      mimeType,
      size: buffer.byteLength,
      absolutePath,
      publicPath: `/uploads/${batchId}/${fileName}`,
    });
  }

  return savedImages;
}

async function readHistory() {
  await ensureAppStorage();
  const raw = await fs.readFile(HISTORY_FILE, "utf8");
  return JSON.parse(raw);
}

async function writeHistory(records) {
  await ensureAppStorage();
  await fs.writeFile(HISTORY_FILE, JSON.stringify(records, null, 2), "utf8");
}

async function readStaffPreferences() {
  await ensureAppStorage();
  const raw = await fs.readFile(STAFF_PREFERENCES_FILE, "utf8");
  return JSON.parse(raw);
}

async function writeStaffPreferences(preferences) {
  await ensureAppStorage();
  await fs.writeFile(
    STAFF_PREFERENCES_FILE,
    JSON.stringify(preferences, null, 2),
    "utf8",
  );
}

export async function listPostRecords(limit = 20) {
  const records = await readHistory();
  return records.slice(0, limit);
}

export async function getPostRecord(recordId) {
  const records = await readHistory();
  return records.find((record) => record.id === recordId) ?? null;
}

export async function createPostRecord(payload) {
  const records = await readHistory();
  const timestamp = new Date().toISOString();
  const record = {
    id: createId("post"),
    createdAt: timestamp,
    updatedAt: timestamp,
    ...payload,
  };

  records.unshift(record);
  await writeHistory(records);
  return record;
}

export async function updatePostRecord(recordId, updates) {
  const records = await readHistory();
  const index = records.findIndex((record) => record.id === recordId);

  if (index === -1) {
    throw new Error(`Record not found: ${recordId}`);
  }

  const nextRecord = {
    ...records[index],
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  records[index] = nextRecord;
  await writeHistory(records);
  return nextRecord;
}

export async function getStaffPreference(username) {
  const preferences = await readStaffPreferences();
  return preferences[String(username ?? "").trim()] ?? null;
}

export async function updateStaffPreference(username, updates) {
  const normalizedUsername = String(username ?? "").trim();
  if (!normalizedUsername) {
    throw new Error("username is required");
  }

  const preferences = await readStaffPreferences();
  const nextPreference = {
    username: normalizedUsername,
    updatedAt: new Date().toISOString(),
    ...(preferences[normalizedUsername] ?? {}),
    ...updates,
  };

  preferences[normalizedUsername] = nextPreference;
  await writeStaffPreferences(preferences);
  return nextPreference;
}

export function toClientRecord(record) {
  return {
    ...record,
    images: (record.images ?? []).map((image) => ({
      id: image.id,
      fileName: image.fileName,
      mimeType: image.mimeType,
      size: image.size,
      publicPath: image.publicPath,
    })),
  };
}
