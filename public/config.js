// Capacitorで包む場合はここにRenderのURLを入れる（例: "https://monster-duel.onrender.com"）。
// 空文字ならページと同じオリジンを使う。APKビルド前にRenderのURLを設定すること（画面上の設定UIは無い）。
window.SERVER_URL = "";

// 現在のアプリバージョン。ルートの version.json（versionName）と必ず合わせること。
// APK内ではネイティブ側（PackageInfo）の versionName が優先される。
window.APP_VERSION = "1.1.2";

// アプリ内アップデート設定（GitHub Releases）
window.UPDATE_CONFIG = {
  // 配布リポジトリ（owner/repo）
  repo: "emunyan/monster-duel",
  // APKアセットのファイル名パターン（正規表現文字列）。一致が無ければ .apk 全般を探す
  apkPattern: "^monster-duel-v[0-9]+(\\.[0-9]+){0,2}\\.apk$",
  // 起動時に自動で確認するか（APK内のみ。ブラウザでは常に無効）
  autoCheck: true
};
