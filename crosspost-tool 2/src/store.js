// Dead-simple JSON file store for connected-account tokens.
// Good enough for a single-user, self-hosted tool. For multi-user,
// swap this for a real database.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data");
const DB_FILE = path.join(DATA_DIR, "accounts.json");

function ensure() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, "{}");
}

function readAll() {
  ensure();
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8") || "{}");
  } catch {
    return {};
  }
}

function writeAll(obj) {
  ensure();
  fs.writeFileSync(DB_FILE, JSON.stringify(obj, null, 2));
}

// Save the connection for a platform ("tiktok" | "instagram").
export function saveAccount(platform, data) {
  const all = readAll();
  all[platform] = { ...data, connectedAt: new Date().toISOString() };
  writeAll(all);
}

export function getAccount(platform) {
  return readAll()[platform] || null;
}

export function removeAccount(platform) {
  const all = readAll();
  delete all[platform];
  writeAll(all);
}

// Public-facing summary (never leaks tokens to the browser).
export function listAccountsPublic() {
  const all = readAll();
  const out = {};
  for (const [platform, v] of Object.entries(all)) {
    out[platform] = {
      connected: true,
      username: v.username || v.displayName || null,
      connectedAt: v.connectedAt || null,
    };
  }
  return out;
}
