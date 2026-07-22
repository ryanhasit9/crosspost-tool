// TikTok integration: OAuth v2 + Content Posting API (direct post via FILE_UPLOAD).
// Docs: https://developers.tiktok.com/doc/content-posting-api-get-started
import fs from "node:fs";
import { saveAccount, getAccount } from "./store.js";

const AUTH_BASE = "https://www.tiktok.com/v2/auth/authorize/";
const API = "https://open.tiktokapis.com/v2";

// Scopes: user.info.basic to read the profile, video.publish to auto-post.
// NOTE: video.publish only auto-publishes once your app passes TikTok's
// audit. Before that, posts are forced to "SELF_ONLY" (private) — see README.
const SCOPES = ["user.info.basic", "video.publish"];

function cfg() {
  return {
    clientKey: process.env.TIKTOK_CLIENT_KEY,
    clientSecret: process.env.TIKTOK_CLIENT_SECRET,
    redirectUri: `${process.env.PUBLIC_BASE_URL}/auth/tiktok/callback`,
  };
}

export function isConfigured() {
  const c = cfg();
  return Boolean(c.clientKey && c.clientSecret);
}

// Step 1 — where we send the user to grant access.
export function buildAuthUrl(state) {
  const c = cfg();
  const params = new URLSearchParams({
    client_key: c.clientKey,
    scope: SCOPES.join(","),
    response_type: "code",
    redirect_uri: c.redirectUri,
    state,
  });
  return `${AUTH_BASE}?${params.toString()}`;
}

// Step 2 — exchange the ?code for tokens and store them.
export async function handleCallback(code) {
  const c = cfg();
  const res = await fetch(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: c.clientKey,
      client_secret: c.clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: c.redirectUri,
    }),
  });
  const tok = await res.json();
  if (!res.ok || tok.error) {
    throw new Error(`TikTok token error: ${JSON.stringify(tok)}`);
  }

  // Grab a display name for the dashboard (best-effort).
  let username = null;
  try {
    const who = await fetch(
      `${API}/user/info/?fields=display_name,username`,
      { headers: { Authorization: `Bearer ${tok.access_token}` } }
    ).then((r) => r.json());
    username = who?.data?.user?.display_name || who?.data?.user?.username || null;
  } catch {
    /* non-fatal */
  }

  saveAccount("tiktok", {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    openId: tok.open_id,
    scope: tok.scope,
    expiresAt: Date.now() + (tok.expires_in || 0) * 1000,
    username,
  });
  return username;
}

// Refresh the access token if it has expired.
async function freshToken() {
  const acct = getAccount("tiktok");
  if (!acct) throw new Error("TikTok is not connected.");
  if (acct.expiresAt && Date.now() < acct.expiresAt - 60_000) {
    return acct.accessToken;
  }
  const c = cfg();
  const res = await fetch(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: c.clientKey,
      client_secret: c.clientSecret,
      grant_type: "refresh_token",
      refresh_token: acct.refreshToken,
    }),
  });
  const tok = await res.json();
  if (!res.ok || tok.error) throw new Error(`TikTok refresh error: ${JSON.stringify(tok)}`);
  saveAccount("tiktok", {
    ...acct,
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token || acct.refreshToken,
    expiresAt: Date.now() + (tok.expires_in || 0) * 1000,
  });
  return tok.access_token;
}

// Ask TikTok which privacy levels this creator/app may use.
async function creatorInfo(token) {
  const res = await fetch(`${API}/post/publish/creator_info/query/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
  });
  const j = await res.json();
  if (!res.ok || j.error?.code !== "ok") {
    throw new Error(`TikTok creator_info error: ${JSON.stringify(j)}`);
  }
  return j.data;
}

// Main entry: publish a local video file to TikTok.
// Returns { publishId, privacy }.
export async function postVideo({ filePath, caption }) {
  const token = await freshToken();
  const info = await creatorInfo(token);

  // Unaudited apps only allow SELF_ONLY. Prefer public when available.
  const options = info.privacy_level_options || [];
  const privacy = options.includes("PUBLIC_TO_EVERYONE")
    ? "PUBLIC_TO_EVERYONE"
    : options[0] || "SELF_ONLY";

  const size = fs.statSync(filePath).size;
  // <=64MB -> single chunk. Otherwise chunk into ~10MB pieces.
  const SINGLE_MAX = 64 * 1024 * 1024;
  let chunkSize = size;
  let totalChunks = 1;
  if (size > SINGLE_MAX) {
    chunkSize = 10 * 1024 * 1024;
    totalChunks = Math.floor(size / chunkSize); // last chunk absorbs remainder
  }

  // Step 1: init the publish request.
  const initRes = await fetch(`${API}/post/publish/video/init/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({
      post_info: {
        title: caption || "",
        privacy_level: privacy,
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false,
      },
      source_info: {
        source: "FILE_UPLOAD",
        video_size: size,
        chunk_size: chunkSize,
        total_chunk_count: totalChunks,
      },
    }),
  });
  const init = await initRes.json();
  if (!initRes.ok || init.error?.code !== "ok") {
    throw new Error(`TikTok init error: ${JSON.stringify(init)}`);
  }
  const { publish_id: publishId, upload_url: uploadUrl } = init.data;

  // Step 2: upload the raw bytes to the returned upload_url.
  const fd = fs.openSync(filePath, "r");
  try {
    for (let i = 0; i < totalChunks; i++) {
      const start = i * chunkSize;
      const isLast = i === totalChunks - 1;
      const end = isLast ? size - 1 : start + chunkSize - 1;
      const len = end - start + 1;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, start);
      const put = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": String(len),
          "Content-Range": `bytes ${start}-${end}/${size}`,
        },
        body: buf,
      });
      if (!put.ok && put.status !== 201 && put.status !== 206) {
        const t = await put.text();
        throw new Error(`TikTok chunk upload failed (${put.status}): ${t}`);
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  return { publishId, privacy };
}

// Poll the publish status. Returns TikTok's status object.
export async function checkStatus(publishId) {
  const token = await freshToken();
  const res = await fetch(`${API}/post/publish/status/fetch/`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify({ publish_id: publishId }),
  });
  const j = await res.json();
  if (!res.ok || j.error?.code !== "ok") {
    throw new Error(`TikTok status error: ${JSON.stringify(j)}`);
  }
  return j.data; // { status, ... }
}
