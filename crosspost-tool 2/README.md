# Crosspost Tool

A free, self-hosted crossposter — upload one video and publish it to **TikTok**
and **Instagram** from a single dashboard. Your own accounts, your own server,
no subscription. (Same idea as ShortSync / Repurpose.io, just yours.)

It's a small Node.js web app: a backend (`server.js`) that talks to each
platform's official API, and a browser dashboard (`public/`) that you open
locally.

---

## How you'll use it

1. Run the app on your computer (or a cheap server).
2. Open the dashboard in your browser (`http://localhost:3000`).
3. Click **Connect** for TikTok and Instagram — log in, approve access.
4. Pick a video, write a caption, tick the platforms, hit **Post**.

That's the whole UI. There's no separate app to install — it's a web page
served by the tool itself.

---

## The one thing that makes this harder than it sounds

The code is the easy part. Each platform requires you to **register a developer
app** and (for full auto-posting) get it **approved**. This is a one-time setup
per platform. Budget an afternoon.

Also important: **Instagram publishes a Reel by downloading the video from a
public URL** — it does not accept a direct upload. So the tool must be reachable
from the public internet. For local testing you run a free tunnel (ngrok); when
deployed it's just your domain. TikTok uploads the file directly, so it doesn't
need this — but Instagram does.

---

## Quick start

### 0. Requirements
- [Node.js](https://nodejs.org) 18 or newer.

### 1. Install
```bash
cd crosspost-tool
npm install
cp .env.example .env
```

### 2. Make the tool publicly reachable (needed for Instagram + OAuth)
Install a tunnel like [ngrok](https://ngrok.com) (free), then:
```bash
ngrok http 3000
```
Copy the `https://xxxx.ngrok-free.app` URL it prints. Put it in `.env` as
`PUBLIC_BASE_URL`. (When you deploy for real, use your domain instead.)

### 3. Register the platform apps (details below), then paste the keys into `.env`.

### 4. Run
```bash
npm start
```
Open your `PUBLIC_BASE_URL` (or `http://localhost:3000`) in a browser.

---

## TikTok setup

1. Go to <https://developers.tiktok.com> → **Manage apps** → create an app.
2. Add the **Login Kit** and **Content Posting API** products.
3. Under **Scopes**, request: `user.info.basic`, `video.publish`.
4. Set the **Redirect URI** to:
   ```
   <PUBLIC_BASE_URL>/auth/tiktok/callback
   ```
   e.g. `https://xxxx.ngrok-free.app/auth/tiktok/callback`
5. Copy the **Client key** and **Client secret** into `.env`:
   ```
   TIKTOK_CLIENT_KEY=...
   TIKTOK_CLIENT_SECRET=...
   ```

**Audit note:** until your app passes TikTok's Content Posting audit, videos are
forced to **private (SELF_ONLY)** — they upload to your account but you flip them
public in the TikTok app. After approval, the tool posts publicly automatically.
For a personal tool, private-then-publish is often fine to start.

---

## Instagram setup

Requirements: an Instagram **Professional account** (Business or Creator — free
to switch in the IG app settings).

1. Go to <https://developers.facebook.com> → **Create App** → choose the type
   that offers **Instagram** (Business).
2. Add the **Instagram** product and enable **Instagram API with Instagram
   Login**.
3. Under **Instagram → API setup with Instagram login**, add these permissions:
   `instagram_business_basic`, `instagram_business_content_publish`.
4. Add the **OAuth redirect URI**:
   ```
   <PUBLIC_BASE_URL>/auth/instagram/callback
   ```
5. Add yourself as an **Instagram Tester** (App roles → Roles) and accept the
   invite from your Instagram account, so you can log in while the app is still
   in development mode.
6. Copy the **Instagram App ID** and **Instagram App Secret** into `.env`:
   ```
   INSTAGRAM_APP_ID=...
   INSTAGRAM_APP_SECRET=...
   ```

**Reels rules:** for the video to land in the Reels tab, use a 9:16 vertical
video, roughly 5–90 seconds. Other sizes still post but as a normal video.

---

## Deploy to Render — get a private link you can open anywhere

This gives you a permanent `https://...onrender.com` link, protected by your
password, that you can open from any device. Free tier.

**A. Put the code on GitHub**
1. Create a free GitHub account if you don't have one.
2. Make a new repository and upload this whole `crosspost-tool` folder to it
   (GitHub's "upload files" button works, or use `git`).

**B. Create the Render service**
1. Sign up at <https://render.com> (free, log in with GitHub).
2. Click **New +** → **Blueprint**.
3. Pick your repo. Render sees `render.yaml` and sets up the service.
4. Click **Apply**. It builds and gives you a URL like
   `https://crosspost-tool-xxxx.onrender.com`.

**C. Fill in your settings** (Render dashboard → your service → **Environment**)
Set these values (SESSION_SECRET is auto-generated for you):
```
APP_PASSWORD         = a strong password only you know
PUBLIC_BASE_URL      = https://crosspost-tool-xxxx.onrender.com   (your real URL)
TIKTOK_CLIENT_KEY    = ...
TIKTOK_CLIENT_SECRET = ...
INSTAGRAM_APP_ID     = ...
INSTAGRAM_APP_SECRET = ...
```
Save — Render restarts automatically.

**D. Point the platforms at the new URL**
In the TikTok and Meta developer dashboards, set the redirect URIs to your
Render domain:
```
https://crosspost-tool-xxxx.onrender.com/auth/tiktok/callback
https://crosspost-tool-xxxx.onrender.com/auth/instagram/callback
```

**Done.** Open your URL, enter your password, connect the accounts once, and post.

### Free-tier notes
- The service **sleeps after ~15 min idle**; the first visit takes ~30 seconds
  to wake up. Normal for free plans.
- Render's free disk is **temporary** — if the service restarts, saved logins
  can be cleared and you may need to hit **Connect** again. Fine for personal
  use. (To make logins permanent, upgrade to a paid plan with a persistent
  disk, or move token storage to a database.)
- Uploaded videos are only needed for a few minutes during posting, so
  temporary storage is not a problem for them.

### Other hosts
Any Node host works (Railway, Fly.io, a VPS). Same idea: deploy the folder, set
the same environment variables, set `PUBLIC_BASE_URL` to the deployed https
domain, and update the redirect URIs.

---

## Adding more platforms later

The code is structured so each platform is one module in `src/` exposing
`buildAuthUrl`, `handleCallback`, and a post function. To add YouTube, Facebook,
or LinkedIn, copy `src/tiktok.js` as a template, implement that platform's OAuth
+ upload, and add a checkbox in `public/index.html`. Ask and I'll wire up the
next one.

---

## Project layout

```
crosspost-tool/
  server.js            Backend: OAuth, uploads, posting, serves the UI
  src/
    store.js           Saves account tokens to data/accounts.json
    tiktok.js          TikTok OAuth + Content Posting API
    instagram.js       Instagram OAuth + Reels publishing
  public/
    index.html         The dashboard
    app.js             Dashboard logic
    style.css          Styling
  uploads/             Videos you upload (served publicly for IG)
  data/                Stored tokens (git-ignored)
  .env.example         Copy to .env and fill in
```

## Notes & limits
- **Tokens** are stored unencrypted in `data/accounts.json`. Fine for a personal
  machine; encrypt or use a DB if you host this somewhere shared.
- **TikTok** allows 6 publish requests per minute per user.
- **Instagram** allows 25 API-published posts per 24 hours.
- This is a personal-use tool. Follow each platform's API terms.
```
