package com.emunyan.monsterduel;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * アプリ内アップデート用プラグイン。
 * - getAppVersion: 現在の versionName / versionCode を返す
 * - downloadAndInstall: APKをキャッシュ領域にダウンロードし、インストール画面を開く
 * - cleanupOldApks: ダウンロード済みAPKをすべて削除する（起動時に呼ばれる）
 *
 * APKはアプリ専用のキャッシュ（cacheDir/updates）に置くため、
 * インストール後に残っても次回起動時の cleanupOldApks で消える。
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private File updatesDir() {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private int deleteApks(File dir, String keepName) {
        int deleted = 0;
        File[] files = dir.listFiles();
        if (files == null) return 0;
        for (File f : files) {
            if (f.isFile() && f.getName().toLowerCase().endsWith(".apk")
                    && (keepName == null || !f.getName().equals(keepName))) {
                if (f.delete()) deleted++;
            }
        }
        return deleted;
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager()
                    .getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName);
            ret.put("versionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode() : info.versionCode);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("バージョン取得に失敗しました", e);
        }
    }

    @PluginMethod
    public void cleanupOldApks(PluginCall call) {
        int deleted = deleteApks(updatesDir(), null);
        JSObject ret = new JSObject();
        ret.put("deleted", deleted);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadAndInstall(final PluginCall call) {
        final String url = call.getString("url");
        String fileName = call.getString("fileName", "monster-duel-update.apk");
        if (url == null || url.isEmpty()) {
            call.reject("ダウンロードURLがありません");
            return;
        }
        // ファイル名はパス区切りを除いて安全化
        final String safeName = new File(fileName).getName();
        if (!safeName.toLowerCase().endsWith(".apk")) {
            call.reject("APKファイルではありません");
            return;
        }
        // 「提供元不明のアプリ」のインストール許可が無い場合は設定画面へ誘導
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(settings);
            } catch (Exception ignored) {
            }
            call.reject("インストールの許可が必要です。設定画面でこのアプリに許可してから、もう一度試してね");
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                File dir = updatesDir();
                // 古いAPKを先に掃除（今回のファイル以外）
                deleteApks(dir, safeName);
                File out = new File(dir, safeName);
                if (out.exists()) out.delete();
                File tmp = new File(dir, safeName + ".part");

                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setInstanceFollowRedirects(true); // GitHub Releases はリダイレクトする
                conn.setConnectTimeout(30000);
                conn.setReadTimeout(60000);
                conn.setRequestProperty("User-Agent", "monster-duel-updater");
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    call.reject("ダウンロードに失敗しました（HTTP " + code + "）");
                    return;
                }
                long total = conn.getContentLengthLong();
                long done = 0;
                int lastPercent = -1;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                        done += n;
                        if (total > 0) {
                            int percent = (int) (done * 100 / total);
                            if (percent != lastPercent) {
                                lastPercent = percent;
                                JSObject ev = new JSObject();
                                ev.put("percent", percent);
                                ev.put("downloaded", done);
                                ev.put("total", total);
                                notifyListeners("downloadProgress", ev);
                            }
                        }
                    }
                }
                if (total > 0 && done < total) {
                    tmp.delete();
                    call.reject("ダウンロードが途中で切れました。もう一度試してね");
                    return;
                }
                if (!tmp.renameTo(out)) {
                    tmp.delete();
                    call.reject("ファイルの保存に失敗しました");
                    return;
                }
                // インストール画面を開く
                Uri uri = FileProvider.getUriForFile(getContext(),
                        getContext().getPackageName() + ".fileprovider", out);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                        | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);

                JSObject ret = new JSObject();
                ret.put("fileName", safeName);
                ret.put("size", done);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("ダウンロードに失敗しました: " + e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }
}
