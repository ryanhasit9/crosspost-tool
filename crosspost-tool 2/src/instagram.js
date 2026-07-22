// Instagram integration: "Instagram API with Instagram Login" + Content Publishing.
// Docs: https://developers.facebook.com/docs/instagram-platform/content-publishing
//
// IMPORTANT: Instagram publishes Reels by FETCHING the video from a public URL.
// It does not accept a direct file upload. So PUBLIC_BASE_URL must be reachable
// from the public internet and the uploaded file is served at /uploads/<name>.
import { saveAccount, getAccount } from "./store.js";

const GRAPH = "https://graph.instagram.com";
const GRAPH_VER = "v21.0";
const AUTH_BASE = "https://www.instagram.com/oauth/authorize";
const TOKEN_URL = "https://api.instagram.com/oauth/access_token";

// Business scopes required to read the profile and publish content.
const SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
];

function cfg() {
  return {
    appId: process.env.INSTAGRAM_APP_ID,
    appSecret: process.env.INSTAGRAM_APP_SECRET,
    redirectUri: `${process.env.PUBLIC_BASE_URL}/auth/instagram/callback`,
  };
}

export function isConfigured() {
  const c = cfg();
  return Boolean(c.appId && c.appSecret);
}

export function buildAuthUrl(state) {
  const c = cfg();
  const params = new URLSearchParams({
    client_id: c.appId,
    redirect_uri: c.redirectUri,
    response_type: "code",
    scope: SCOPES.join(","),
    state,
  });
  return `${AUTH_BASE}?${params.toString()}`;
}

export async function handleCallback(code) {
  const c = cfg();

  // Step 1: short-lived token.
  const shortRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: c.appId,
      client_secret: c.appSecret,
      grant_type: "authorization_code",
      redirect_uri: c.redirectUri,
      code,
    }),
  });
  const short = await shortRes.json();
  if (!shortRes.ok || short.error_type || !short.access_token) {
    throw new Error(`Instagram token error: ${JSON.stringify(short)}`);
  }

  // Step 2: exchange for a long-lived (60-day) token.
  const longRes = await fetch(
    `${GRAPH}/access_token?` +
      new URLSearchParams({
        grant_type: "ig_exchange_token",
        client_secret: c.appSecret,
        access_token: short.access_token,
      }),
  );
  const long = await longRes.json();
  if (!longRes.ok || !long.access_token) {
    throw new Error(`Instagram long-token error: ${JSON.stringify(long)}`);
  }

  // Step 3: resolve the IG user id + username.
  const me = await fetch(
    `${GRAPH}/me?fields=user_id,username&access_token=${long.access_token}`,
  ).then((r) => r.json());

  saveAccount("instagram", {
    accessToken: long.access_token,
    igUserId: me.user_id || short.user_id,
    username: me.username || null,
    expiresAt: Date.now() + (long.expires_in || 0) * 1000,
  });
  return me.username || null;
}

// Refresh a long-lived token (valid 60 days, refreshable after 24h).
async function freshToken() {
  const acct = getAccount("instagram");
  if (!acct) throw new Error("Instagram is not connected.");
  // Refresh if within ~5 days of expiry.
  if (acct.expiresAt && Date.now() < acct.expiresAt - 5 * 24 * 60 * 60 * 1000) {
    return acct;
  }
  try {
    const r = await fetch(
      `${GRAPH}/refresh_access_token?` +
        new URLSearchParams({
          grant_type: "ig_refresh_token",
          access_token: acct.accessToken,
        }),
    ).then((res) => res.json());
    if (r.access_token) {
      const updated = {
        ...acct,
        accessToken: r.access_token,
        expiresAt: Date.now() + (r.expires_in || 0) * 1000,
      };
      saveAccount("instagram", updated);
      return updated;
    }
  } catch {
    /* fall through and use existing token */
  }
  return acct;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Publish a Reel. `publicVideoUrl` must be internet-reachable.
// Returns { mediaId }.
export async function postReel({ publicVideoUrl, caption }) {
  const acct = await freshToken();
  const igId = acct.igUserId;
  const token = acct.accessToken;

  // Step 1: create the media container.
  const createRes = await fetch(
    `${GRAPH}/${GRAPH_VER}/${igId}/media`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        media_type: "REELS",
        video_url: publicVideoUrl,
        caption: caption || "",
        access_token: token,
      }),
    },
  );
  const created = await createRes.json();
  if (!createRes.ok || !created.id) {
    throw new Error(`Instagram container error: ${JSON.stringify(created)}`);
  }
  const containerId = created.id;

  // Step 2: poll until the container finishes processing.
  // Meta recommends polling ~once per minute, up to ~5 minutes.
  let ready = false;
  for (let i = 0; i < 20; i++) {
    await sleep(i === 0 ? 5000 : 15000);
    const st = await fetch(
      `${GRAPH}/${containerId}?fields=status_code,status&access_token=${token}`,
    ).then((r) => r.json());
    if (st.status_code === "FINISHED") {
      ready = true;
      break;
    }
    if (st.status_code === "ERROR") {
      throw new Error(`Instagram processing failed: ${JSON.stringify(st)}`);
    }
  }
  if (!ready) throw new Error("Instagram container did not finish in time.");

  // Step 3: publish the container.
  const pubRes = await fetch(
    `${GRAPH}/${GRAPH_VER}/${igId}/media_publish`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        creation_id: containerId,
        access_token: token,
      }),
    },
  );
  const published = await pubRes.json();
  if (!pubRes.ok || !published.id) {
    throw new Error(`Instagram publish error: ${JSON.stringify(published)}`);
  }
  return { mediaId: published.id };
}
