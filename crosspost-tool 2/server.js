// Crosspost Tool — self-hosted crossposter for TikTok + Instagram.
// Run:  npm install  &&  npm start   then open PUBLIC_BASE_URL in a browser.
import "dotenv/config";
import express from "express";
import cookieSession from "cookie-session";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as tiktok from "./src/tiktok.js";
import * as instagram from "./src/instagram.js";
import { listAccountsPublic, removeAccount } from "./src/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`;
const UPLOAD_DIR = path.join(__dirname, "uploads");

const APP_PASSWORD = process.env.APP_PASSWORD || "";

const app = express();
app.use(
  cookieSession({
    name: "crosspost",
    secret: process.env.SESSION_SECRET || "dev-secret",
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days — so you stay logged in
    sameSite: "lax",
  }),
);

// ---------- password gate (so the link is "only you") ----------
function loginPage(bad) {
  return `<!doctype html><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Crosspost — sign in</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    background:#0f1115;color:#e8eaed;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
  form{background:#171a21;border:1px solid #262b36;border-radius:14px;padding:28px 26px;width:300px;text-align:center}
  h1{font-size:20px;margin:0 0 4px}p{color:#9aa3b2;font-size:13px;margin:0 0 18px}
  input{width:100%;box-sizing:border-box;background:#0e1016;border:1px solid #262b36;color:#e8eaed;
    border-radius:8px;padding:11px;font:inherit;margin-bottom:12px}
  button{width:100%;background:#6c8cff;color:#0b0e14;font-weight:600;border:none;border-radius:8px;padding:12px;cursor:pointer}
  .err{color:#ff6b6b;font-size:13px;margin-bottom:10px}
</style>
<form method="POST" action="/login">
  <h1>Crosspost</h1><p>Enter your password to continue</p>
  ${bad ? '<div class="err">Wrong password. Try again.</div>' : ""}
  <input type="password" name="password" placeholder="Password" autofocus />
  <button type="submit">Sign in</button>
</form>`;
}

app.get("/login", (req, res) => res.send(loginPage(req.query.bad)));
app.post("/login", express.urlencoded({ extended: false }), (req, res) => {
  if (APP_PASSWORD && req.body.password === APP_PASSWORD) {
    req.session.authed = true;
    return res.redirect("/");
  }
  res.redirect("/login?bad=1");
});
app.post("/logout", (req, res) => {
  req.session = null;
  res.redirect("/login");
});

// Everything below requires auth — EXCEPT /login and /uploads
// (/uploads must stay open so Instagram's servers can fetch your video).
app.use((req, res, next) => {
  if (req.path === "/login" || req.path.startsWith("/uploads")) return next();
  if (!APP_PASSWORD) return next(); // no password set (local dev) = open
  if (req.session && req.session.authed) return next();
  if (req.path.startsWith("/api")) return res.status(401).json({ error: "unauthorized" });
  return res.redirect("/login");
});

// Serve uploaded videos publicly so Instagram can fetch them.
app.use("/uploads", express.static(UPLOAD_DIR));
// Serve the dashboard.
app.use(express.static(path.join(__dirname, "public")));

// Store uploads with a random, extension-preserving name.
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || ".mp4";
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
});

// ---------- status ----------
app.get("/api/status", (_req, res) => {
  res.json({
    publicBaseUrl: PUBLIC_BASE_URL,
    configured: {
      tiktok: tiktok.isConfigured(),
      instagram: instagram.isConfigured(),
    },
    accounts: listAccountsPublic(),
  });
});

// ---------- OAuth: connect ----------
app.get("/auth/:platform", (req, res) => {
  const { platform } = req.params;
  const state = crypto.randomBytes(16).toString("hex");
  req.session.oauthState = state;
  try {
    if (platform === "tiktok") return res.redirect(tiktok.buildAuthUrl(state));
    if (platform === "instagram") return res.redirect(instagram.buildAuthUrl(state));
    return res.status(404).send("Unknown platform");
  } catch (e) {
    return res.status(500).send(String(e.message || e));
  }
});

app.get("/auth/:platform/callback", async (req, res) => {
  const { platform } = req.params;
  const { code, state, error } = req.query;
  if (error) return res.redirect(`/?error=${encodeURIComponent(String(error))}`);
  if (!state || state !== req.session.oauthState) {
    return res.redirect("/?error=state_mismatch");
  }
  try {
    if (platform === "tiktok") await tiktok.handleCallback(code);
    else if (platform === "instagram") await instagram.handleCallback(code);
    else return res.status(404).send("Unknown platform");
    res.redirect("/?connected=" + platform);
  } catch (e) {
    res.redirect("/?error=" + encodeURIComponent(String(e.message || e)));
  }
});

// ---------- disconnect ----------
app.post("/api/disconnect/:platform", (req, res) => {
  removeAccount(req.params.platform);
  res.json({ ok: true });
});

// ---------- crosspost ----------
// Accepts a video file + caption + targets[], posts to each selected platform.
app.post("/api/post", upload.single("video"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No video uploaded." });
  const caption = req.body.caption || "";
  const targets = []
    .concat(req.body.targets || [])
    .filter(Boolean);
  const filePath = req.file.path;
  const publicVideoUrl = `${PUBLIC_BASE_URL}/uploads/${req.file.filename}`;

  const results = {};

  // Run platforms independently so one failure doesn't block the other.
  await Promise.all(
    targets.map(async (t) => {
      try {
        if (t === "tiktok") {
          const r = await tiktok.postVideo({ filePath, caption });
          results.tiktok = {
            ok: true,
            publishId: r.publishId,
            note:
              r.privacy === "PUBLIC_TO_EVERYONE"
                ? "Uploading to TikTok (public)."
                : `Posted as ${r.privacy}. App must pass TikTok audit to post publicly.`,
          };
        } else if (t === "instagram") {
          const r = await instagram.postReel({ publicVideoUrl, caption });
          results.instagram = { ok: true, mediaId: r.mediaId, note: "Reel published." };
        } else {
          results[t] = { ok: false, error: "Unknown platform." };
        }
      } catch (e) {
        results[t] = { ok: false, error: String(e.message || e) };
      }
    }),
  );

  res.json({ results, videoUrl: publicVideoUrl });
});

// ---------- optional: check TikTok publish status ----------
app.get("/api/tiktok/status/:publishId", async (req, res) => {
  try {
    const data = await tiktok.checkStatus(req.params.publishId);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.listen(PORT, () => {
  console.log(`\n  Crosspost Tool running`);
  console.log(`  Local:  http://localhost:${PORT}`);
  console.log(`  Public: ${PUBLIC_BASE_URL}`);
  console.log(`\n  Open the Public URL (or localhost) in your browser.\n`);
});
