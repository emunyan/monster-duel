"use strict";
/* アプリ内アップデート（GitHub Releases）
   - APK（Capacitor）内でのみ有効。ブラウザでは確認UIを無効化し、壊れない。
   - 起動時に最新リリースを確認し、新しければダウンロード→インストール画面を出す。
   - ダウンロード／インストール／古いAPK削除はネイティブプラグイン AppUpdater が担当。
   テスト用に純粋関数を window.MDUpdate / module.exports で公開する。 */
(function (global) {
  // "v1.1.1" / "1.1.1" / "v1.1" / "v1" -> [1,1,1] / [1,1,0] / [1,0,0]。不正なら null
  function parseVersion(v) {
    if (v == null) return null;
    const m = String(v).trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/i);
    if (!m) return null;
    return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)];
  }
  // a > b なら 1、a < b なら -1、同じなら 0。不正な値は 0 扱い
  function compareVersion(a, b) {
    const pa = parseVersion(a), pb = parseVersion(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
    }
    return 0;
  }
  // versionCode 規則: major*100 + minor*10 + patch（v1.1.1=111, v1.1.2=112）。完成までは v1.1.○ で末尾を増やす
  function versionCodeOf(v) {
    const p = parseVersion(v);
    return p ? p[0] * 100 + p[1] * 10 + p[2] : null;
  }
  // リリースのアセットからAPKを選ぶ。パターン一致を優先し、無ければ .apk 全般
  function pickApkAsset(assets, pattern) {
    if (!Array.isArray(assets)) return null;
    const apks = assets.filter(a => a && /\.apk$/i.test(a.name || ""));
    if (!apks.length) return null;
    if (pattern) {
      try {
        const re = new RegExp(pattern, "i");
        const hit = apks.find(a => re.test(a.name));
        if (hit) return hit;
      } catch (e) { /* パターン不正時はフォールバック */ }
    }
    return apks[0];
  }
  /* GitHub Releases 最新版を確認する。
     戻り値: {status:"update", latest, current, asset, releaseUrl, notes}
             {status:"latest", latest, current}        … 最新（リリース無し含む）
             {status:"error", error}                   … 取得失敗
     fetchFn はテスト用に差し替え可能。 */
  async function checkForUpdate(opts) {
    const o = opts || {};
    const repo = o.repo || (global.UPDATE_CONFIG && global.UPDATE_CONFIG.repo) || "";
    const pattern = o.apkPattern || (global.UPDATE_CONFIG && global.UPDATE_CONFIG.apkPattern);
    const current = o.currentVersion || global.APP_VERSION || "0";
    const fetchFn = o.fetchFn || global.fetch;
    if (!repo || !fetchFn) return { status: "error", error: "設定がありません" };
    let res;
    try {
      res = await fetchFn("https://api.github.com/repos/" + repo + "/releases/latest", {
        headers: { "Accept": "application/vnd.github+json" }
      });
    } catch (e) {
      return { status: "error", error: "通信に失敗しました（電波やWi-Fiを確認してね）" };
    }
    if (res.status === 404) return { status: "latest", latest: null, current }; // リリース未公開
    if (!res.ok) return { status: "error", error: "確認に失敗しました（HTTP " + res.status + "）" };
    let data;
    try { data = await res.json(); } catch (e) { return { status: "error", error: "応答の読み取りに失敗しました" }; }
    const latest = data.tag_name || data.name || null;
    if (!latest || compareVersion(latest, current) <= 0)
      return { status: "latest", latest, current };
    const asset = pickApkAsset(data.assets, pattern);
    if (!asset) return { status: "error", error: "新しいバージョンはありますが、APKが見つかりませんでした" };
    return {
      status: "update", latest, current,
      asset: { name: asset.name, url: asset.browser_download_url, size: asset.size || 0 },
      releaseUrl: data.html_url || "",
      notes: data.body || ""
    };
  }

  const api = { parseVersion, compareVersion, versionCodeOf, pickApkAsset, checkForUpdate };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }
  global.MDUpdate = api;

  /* ---- ここからブラウザ／APK内UI ---- */
  const $ = s => document.querySelector(s);
  const native = () => {
    const C = global.Capacitor;
    if (!C || !(C.isNativePlatform ? C.isNativePlatform() : C.platform !== "web")) return null;
    return (C.Plugins && C.Plugins.AppUpdater) || null;
  };
  let busy = false, lastResult = null;

  function box() { return $("#updateBox"); }
  function show(html) { const b = box(); if (!b) return; b.innerHTML = html; b.classList.remove("hidden"); }
  function hide() { const b = box(); if (b) b.classList.add("hidden"); }
  function esc(s) { return String(s).replace(/[&<>\"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  async function currentVersion() {
    const p = native();
    if (p && p.getAppVersion) {
      try { const r = await p.getAppVersion(); if (r && r.versionName) return r.versionName; } catch (e) {}
    }
    return global.APP_VERSION || "0";
  }

  function renderUpdate(r) {
    lastResult = r;
    show(`<div class="update-title">🆕 新しいバージョン v${esc(String(r.latest).replace(/^v/i, ""))} があります</div>
      <p class="hint">今のバージョン: v${esc(r.current)}　／　${esc(r.asset.name)}${r.asset.size ? "（約" + Math.max(1, Math.round(r.asset.size / 1048576)) + "MB）" : ""}</p>
      ${r.notes ? `<p class="update-notes">${esc(r.notes.slice(0, 300))}</p>` : ""}
      <div id="updateProgress" class="hidden"><div class="update-bar"><div id="updateBarFill"></div></div>
      <p class="hint" id="updateProgressText"></p></div>
      <button id="updateBtn" class="primary big">⬇️ ダウンロードして更新</button>
      <button id="updateLater" class="big">あとで</button>
      <p class="hint">ダウンロード後、インストール画面が出ます。「提供元不明のアプリ」の許可を求められたら許可してね。</p>`);
    $("#updateLater").onclick = hide;
    $("#updateBtn").onclick = () => startDownload(r);
  }

  async function startDownload(r) {
    const p = native();
    if (!p || busy) return;
    busy = true;
    const btn = $("#updateBtn"), prog = $("#updateProgress");
    if (btn) { btn.disabled = true; btn.textContent = "ダウンロード中…"; }
    if (prog) prog.classList.remove("hidden");
    let listener = null;
    try {
      if (p.addListener) {
        listener = await p.addListener("downloadProgress", ev => {
          const pct = ev && ev.percent != null ? Math.round(ev.percent) : null;
          const fill = $("#updateBarFill"), txt = $("#updateProgressText");
          if (fill && pct != null) fill.style.width = pct + "%";
          if (txt) txt.textContent = pct != null ? pct + "%" : "ダウンロード中…";
        });
      }
      await p.downloadAndInstall({ url: r.asset.url, fileName: r.asset.name });
      show(`<div class="update-title">📦 インストール画面を開きました</div>
        <p class="hint">画面の案内に従ってインストールしてね。終わったらアプリを開き直してね。</p>
        <button id="updateClose" class="primary big">閉じる</button>`);
      $("#updateClose").onclick = hide;
    } catch (e) {
      const msg = (e && e.message) || "ダウンロードに失敗しました";
      show(`<div class="update-title">⚠️ アップデートに失敗しました</div>
        <p class="hint">${esc(msg)}</p>
        <p class="hint">電波の良い場所でもう一度試すか、GitHubのReleasesから手動で入れてね。</p>
        <button id="updateRetry" class="primary big">もう一度試す</button>
        <button id="updateClose" class="big">閉じる</button>`);
      $("#updateRetry").onclick = () => renderUpdate(r);
      $("#updateClose").onclick = hide;
    } finally {
      busy = false;
      if (listener && listener.remove) listener.remove().catch(() => {});
    }
  }

  // 手動確認（ボタンから）。ブラウザでは無効メッセージのみ
  api.manualCheck = async function () {
    if (!native()) {
      show(`<div class="update-title">ℹ️ アップデート確認</div>
        <p class="hint">ブラウザ版ではアプリ内アップデートは使えません。APK版で起動すると自動で確認します。</p>
        <button id="updateClose" class="primary big">閉じる</button>`);
      $("#updateClose").onclick = hide;
      return;
    }
    show(`<div class="update-title">🔍 アップデートを確認中…</div>`);
    const r = await checkForUpdate({ currentVersion: await currentVersion() });
    if (r.status === "update") renderUpdate(r);
    else if (r.status === "latest") {
      show(`<div class="update-title">✅ 最新バージョンです</div>
        <p class="hint">今のバージョン: v${esc(r.current)}</p>
        <button id="updateClose" class="primary big">閉じる</button>`);
      $("#updateClose").onclick = hide;
    } else {
      show(`<div class="update-title">⚠️ 確認に失敗しました</div>
        <p class="hint">${esc(r.error || "")}</p>
        <button id="updateRetry" class="primary big">もう一度確認</button>
        <button id="updateClose" class="big">閉じる</button>`);
      $("#updateRetry").onclick = () => api.manualCheck();
      $("#updateClose").onclick = hide;
    }
  };

  // 起動時: 古いAPK掃除＋自動確認（APK内のみ、失敗しても黙る）
  async function onStartup() {
    const p = native();
    if (!p) return;
    if (p.cleanupOldApks) { try { await p.cleanupOldApks(); } catch (e) {} }
    const cfg = global.UPDATE_CONFIG || {};
    if (cfg.autoCheck === false) return;
    const r = await checkForUpdate({ currentVersion: await currentVersion() });
    if (r.status === "update") renderUpdate(r);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", onStartup);
  else onStartup();
})(typeof window !== "undefined" ? window : globalThis);
