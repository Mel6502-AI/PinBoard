package com.melvynkui.pinboard;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String BASE = ORIGIN + "/pinboard-mobile/";
    private static final int CAMERA_REQUEST = 7;
    private WebView view;
    private PermissionRequest pending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout frame = new FrameLayout(this);
        int paper = Color.rgb(252, 251, 248);
        frame.setBackgroundColor(paper);
        getWindow().setStatusBarColor(paper);
        getWindow().setNavigationBarColor(paper);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((target, insets) -> {
                android.graphics.Insets edges = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                target.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        view = new WebView(this);
        frame.addView(view, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        view.setBackgroundColor(paper);
        WebSettings settings = view.getSettings();
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        // The WebView gets only our packaged assets. A student invite opens
        // separately in the user's browser, with its own origin and storage.
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView web, WebResourceRequest req) {
                String url = req.getUrl().toString();
                if (url.startsWith(BASE) && req.getMethod().equals("GET")) {
                    String file = url.substring(BASE.length());
                    if (file.isEmpty()) file = "index.html";
                    if (file.matches("[a-z0-9-]+\\.[a-z0-9]+")) {
                        try {
                            InputStream stream = getAssets().open(file);
                            return new WebResourceResponse(mime(file), null, stream);
                        } catch (IOException ignored) { }
                    }
                }
                WebResourceResponse denied = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
                denied.setStatusCodeAndReasonPhrase(404, "Not Found");
                return denied;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest req) {
                Uri target = req.getUrl();
                if (target.toString().equals(BASE)) return false;
                if (req.isForMainFrame() && validInvite(target)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, target).addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (ActivityNotFoundException e) {
                        Toast.makeText(MainActivity.this, "Install a browser to open a class link.", Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest req) {
                if (pending != null || !(ORIGIN + "/").equals(req.getOrigin().toString()) ||
                    req.getResources().length != 1 || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(req.getResources()[0])) {
                    req.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    pending = req;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_REQUEST);
                }
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest req) {
                if (pending == req) pending = null;
            }
        });
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        }
        view.loadUrl(BASE);
    }

    private static String mime(String file) {
        if (file.endsWith(".css")) return "text/css";
        if (file.endsWith(".js")) return "application/javascript";
        if (file.endsWith(".svg")) return "image/svg+xml";
        if (file.endsWith(".png")) return "image/png";
        if (file.endsWith(".woff2")) return "font/woff2";
        if (file.endsWith(".webmanifest")) return "application/manifest+json";
        return "text/html";
    }

    private static final Pattern LINK = Pattern.compile(
        "(?:https://melvynkui\\.com/sharedboard/live/[A-Za-z0-9_-]{24}|https://[a-z0-9-]+\\.trycloudflare\\.com|" +
        "http://(?:10\\.\\d{1,3}|192\\.168|172\\.(?:1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}:\\d{4,5})/join/[A-Za-z0-9_-]{32}");
    private static boolean validInvite(Uri uri) {
        return LINK.matcher(uri.toString()).matches() && (!"http".equals(uri.getScheme()) ||
            (uri.getPort() >= 1024 && uri.getPort() <= 65535));
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code != CAMERA_REQUEST || pending == null) return;
        PermissionRequest req = pending;
        pending = null;
        if (results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED) {
            req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else req.deny();
    }

    private void back() {
        view.evaluateJavascript("(() => {const b = document.querySelector('.scanner .circle, .round .row button');" +
            "if (!b) return false; b.click(); return true;})()", handled -> {
              if (!"true".equals(handled)) moveTaskToBack(true);
            });
    }

    @Override public void onBackPressed() { back(); }
    // A permission sheet pauses the activity while the scanner is still
    // visible. Suspend the WebView only when the activity leaves the screen.
    @Override protected void onStop() { view.onPause(); super.onStop(); }
    @Override protected void onStart() { super.onStart(); view.onResume(); }
    @Override protected void onDestroy() {
        if (pending != null) pending.deny();
        pending = null;
        view.destroy();
        super.onDestroy();
    }
}
