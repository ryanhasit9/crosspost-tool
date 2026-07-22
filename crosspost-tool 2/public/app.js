// Dashboard logic: load status, wire connect buttons, submit the crosspost.
const $ = (sel) => document.querySelector(sel);

async function loadStatus() {
  const s = await fetch("/api/status").then((r) => r.json());
  $("#baseUrl").textContent = "Serving from: " + s.publicBaseUrl;

  for (const platform of ["tiktok", "instagram"]) {
    const stateEl = $("#state-" + platform);
    const btn = $("#btn-" + platform);
    const configured = s.configured[platform];
    const acct = s.accounts[platform];

    if (!configured) {
      stateEl.textContent = "Not set up — add API keys to .env";
      stateEl.classList.remove("connected");
      btn.disabled = true;
      btn.textContent = "Connect";
      continue;
    }
    btn.disabled = false;
    if (acct && acct.connected) {
      stateEl.textContent = "Connected" + (acct.username ? " · @" + acct.username : "");
      stateEl.classList.add("connected");
      btn.textContent = "Disconnect";
      btn.onclick = async () => {
        await fetch("/api/disconnect/" + platform, { method: "POST" });
        loadStatus();
      };
    } else {
      stateEl.textContent = "Not connected";
      stateEl.classList.remove("connected");
      btn.textContent = "Connect";
      btn.onclick = () => (window.location.href = "/auth/" + platform);
    }
  }

  const anyMissing = !s.configured.tiktok || !s.configured.instagram;
  $("#config-hint").textContent = anyMissing
    ? "Greyed-out platforms need API keys in your .env file — see the README."
    : "";
}

// Show messages from the OAuth redirect (?connected / ?error).
function flashFromQuery() {
  const p = new URLSearchParams(location.search);
  if (p.get("connected")) showResult({ [p.get("connected")]: { ok: true, note: "Account connected." } });
  if (p.get("error")) showResult({ oauth: { ok: false, error: p.get("error") } });
  if (p.toString()) history.replaceState({}, "", "/");
}

function showResult(results) {
  const box = $("#result");
  box.innerHTML = "";
  for (const [platform, r] of Object.entries(results)) {
    const div = document.createElement("div");
    div.className = "line " + (r.ok ? "ok" : "err");
    div.innerHTML = r.ok
      ? `<b>${platform}</b> ✓ ${r.note || "Done."}${r.publishId ? ` <small>(id: ${r.publishId})</small>` : ""}`
      : `<b>${platform}</b> ✗ ${r.error}`;
    box.appendChild(div);
  }
}

$("#postForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const targets = [...form.querySelectorAll("input[name=targets]:checked")].map((c) => c.value);
  if (targets.length === 0) return showResult({ notice: { ok: false, error: "Pick at least one platform." } });

  const btn = $("#postBtn");
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Posting…';
  $("#result").innerHTML = "";

  try {
    const fd = new FormData();
    fd.append("video", form.video.files[0]);
    fd.append("caption", form.caption.value);
    targets.forEach((t) => fd.append("targets", t));
    const res = await fetch("/api/post", { method: "POST", body: fd }).then((r) => r.json());
    if (res.error) showResult({ error: { ok: false, error: res.error } });
    else showResult(res.results);
  } catch (err) {
    showResult({ error: { ok: false, error: String(err) } });
  } finally {
    btn.disabled = false;
    btn.textContent = "Post to selected";
  }
});

loadStatus();
flashFromQuery();
