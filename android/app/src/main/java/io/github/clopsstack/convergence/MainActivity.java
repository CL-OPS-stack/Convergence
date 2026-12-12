package io.github.clopsstack.convergence;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.content.pm.PackageManager;
import android.provider.MediaStore;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Convergence for Android: the same web app as GitHub Pages, bundled inside the APK so it
 * opens instantly and works offline. Served from https://appassets.androidplatform.net so
 * browser features (IndexedDB, ES modules, fetch) behave as on the web.
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/app/index.html";
    private static final int PICK_FILES = 41;
    private static final int TERMUX_PERMISSION = 42;
    private static final String TERMUX = "com.termux";
    private static final String TERMUX_PERM = "com.termux.permission.RUN_COMMAND";
    /** After this long in the background, the local model is stopped to save battery. */
    private static final long STOP_AFTER_MS = 10 * 60 * 1000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable stopLater = this::stopLocalModel;
    private volatile boolean modelStartedByApp = false;

    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0f1117"));
        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        applySystemBarInsets(root);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        // Allows calling a local model (e.g. Ollama at http://192.168.x.x:11434) from the app.
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/app/", new WebAppPathHandler())
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (HOST.equals(url.getHost())) return false;
                // Links to other sites (arXiv, sources, GitHub) open in the normal browser.
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException ignored) { }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("*/*");
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(Intent.createChooser(pick, "Add books & papers"), PICK_FILES);
                } catch (ActivityNotFoundException e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });

        webView.addJavascriptInterface(new Bridge(), "ConvergenceAndroid");

        if (savedInstanceState != null) webView.restoreState(savedInstanceState);
        else webView.loadUrl(START_URL);
    }

    /** Keeps the app clear of the status and navigation bars (edge-to-edge on Android 15+). */
    private void applySystemBarInsets(View root) {
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int l, t, r, b;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                l = i.left; t = i.top; r = i.right; b = i.bottom;
            } else {
                l = insets.getSystemWindowInsetLeft(); t = insets.getSystemWindowInsetTop();
                r = insets.getSystemWindowInsetRight(); b = insets.getSystemWindowInsetBottom();
            }
            v.setPadding(l, t, r, b);
            return insets;
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != PICK_FILES || filePathCallback == null) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int n = data.getClipData().getItemCount();
                result = new Uri[n];
                for (int i = 0; i < n; i++) result[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                result = new Uri[] { data.getData() };
            }
        }
        filePathCallback.onReceiveValue(result);
        filePathCallback = null;
    }

    // ---------- local model in Termux: runs only while Convergence is in use ----------

    @Override
    protected void onStart() {
        super.onStart();
        handler.removeCallbacks(stopLater);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (!modelStartedByApp) return;
        if (isFinishing()) stopLocalModel();
        else handler.postDelayed(stopLater, STOP_AFTER_MS);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(stopLater);
        if (modelStartedByApp) stopLocalModel();
        super.onDestroy();
    }

    private boolean termuxInstalled() {
        try { getPackageManager().getPackageInfo(TERMUX, 0); return true; }
        catch (PackageManager.NameNotFoundException e) { return false; }
    }

    private boolean termuxPermitted() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || checkSelfPermission(TERMUX_PERM) == PackageManager.PERMISSION_GRANTED;
    }

    /** Runs a shell command in Termux's background service (needs allow-external-apps=true in Termux).
     *  Returns "ok" or a short reason it could not be started. */
    private String runInTermux(String command) {
        if (!termuxInstalled()) return "Termux is not installed";
        if (!termuxPermitted()) return "Permission 'Run commands in Termux environment' not granted";
        Intent i = new Intent("com.termux.RUN_COMMAND");
        i.setClassName(TERMUX, "com.termux.app.RunCommandService");
        i.putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/bash");
        i.putExtra("com.termux.RUN_COMMAND_ARGUMENTS", new String[] { "-lc", command });
        i.putExtra("com.termux.RUN_COMMAND_WORKDIR", "/data/data/com.termux/files/home");
        i.putExtra("com.termux.RUN_COMMAND_BACKGROUND", true);
        try {
            android.content.ComponentName c = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? startForegroundService(i) : startService(i);
            return c == null ? "Termux's command service was not found (update Termux from F-Droid)" : "ok";
        } catch (SecurityException e) {
            return "Blocked by the system: " + e.getMessage();
        } catch (Exception e) {
            return e.getClass().getSimpleName() + ": " + e.getMessage();
        }
    }

    private void stopLocalModel() {
        runInTermux("pkill -f llama-server; termux-wake-unlock");
        modelStartedByApp = false;
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    /** Serves the bundled web app from assets/www with the right content types (ES modules need them). */
    private class WebAppPathHandler implements WebViewAssetLoader.PathHandler {
        @Override
        public WebResourceResponse handle(String path) {
            if (path.isEmpty() || path.endsWith("/")) path = path + "index.html";
            if (path.contains("..")) return null;
            try {
                InputStream in = getAssets().open("www/" + path);
                return new WebResourceResponse(mimeFor(path), mimeFor(path).startsWith("text") || path.endsWith(".js") || path.endsWith(".mjs") ? "utf-8" : null, in);
            } catch (IOException e) {
                // Not bundled (e.g. the server-only /api/ routes): the app then runs in serverless mode.
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
            }
        }
    }

    private static String mimeFor(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    /** Small bridge for things a WebView can't do by itself (saving an exported session). */
    private class Bridge {
        @JavascriptInterface
        public boolean isApp() { return true; }

        /** "missing" (Termux not installed), "no-permission", or "ok". */
        @JavascriptInterface
        public String termuxStatus() {
            if (!termuxInstalled()) return "missing";
            return termuxPermitted() ? "ok" : "no-permission";
        }

        @JavascriptInterface
        public void requestTermuxPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) runOnUiThread(() -> requestPermissions(new String[] { TERMUX_PERM }, TERMUX_PERMISSION));
        }

        /** Starts llama-server in Termux unless it is already running. */
        @JavascriptInterface
        public String startLocalModel(String modelFile, int port, int context, int threads) {
            String file = modelFile.replaceAll("[^\\w.\\-/]", "").replace("..", "");
            String cmd = "pgrep -f llama-server >/dev/null || { termux-wake-lock; nohup llama-server -m \"$HOME/" + file + "\" -c " + context
                    + " -t " + threads + " --host 127.0.0.1 --port " + port + " > \"$HOME/convergence-model.log\" 2>&1 & }";
            String r = runInTermux(cmd);
            if ("ok".equals(r)) modelStartedByApp = true;
            return r;
        }

        @JavascriptInterface
        public boolean stopLocalModel() {
            if (!termuxInstalled() || !termuxPermitted()) return false;
            MainActivity.this.stopLocalModel();
            return true;
        }

        @JavascriptInterface
        public void saveFile(String name, String mime, String text) {
            String safe = name.replaceAll("[^\\w .\\-]", "").trim();
            if (safe.isEmpty()) safe = "convergence-session.md";
            byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            try {
                String where;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime == null || mime.isEmpty() ? "text/plain" : mime);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) throw new IOException("Could not create file");
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) { out.write(bytes); }
                    where = "Downloads";
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    File f = new File(dir, safe);
                    try (OutputStream out = new FileOutputStream(f)) { out.write(bytes); }
                    where = f.getParent();
                }
                final String msg = "Saved " + safe + " to " + where;
                runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
            } catch (IOException e) {
                final String msg = "Could not save: " + e.getMessage();
                runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
            }
        }
    }
}
