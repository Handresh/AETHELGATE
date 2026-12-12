package com.aethelgate.game;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + ASSET_HOST + "/index.html";
    private WebView game;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        game = new WebView(this);
        game.setBackgroundColor(Color.rgb(5, 11, 18));
        WebSettings settings = game.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        game.setWebChromeClient(new WebChromeClient());
        game.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isGameOrigin(request.getUrl());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String path = uri.getPath();
                if (!isGameOrigin(uri) || !"GET".equals(request.getMethod())
                        || path == null || path.contains("..") || path.contains("\\")) {
                    return notFound();
                }
                String asset = path.length() > 1 ? path.substring(1) : "index.html";
                String type = mimeType(asset);
                if (type == null) return notFound();
                try {
                    return new WebResourceResponse(type, type.startsWith("image/") ? null : "UTF-8",
                            getAssets().open(asset));
                } catch (IOException ignored) {
                    return notFound();
                }
            }
        });
        setContentView(game);
        enterFullscreen();
        game.loadUrl(START_URL);
    }

    private static boolean isGameOrigin(Uri uri) {
        return "https".equals(uri.getScheme()) && ASSET_HOST.equals(uri.getHost()) && uri.getPort() == -1;
    }

    private static String mimeType(String name) {
        switch (name.substring(name.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "css": return "text/css";
            case "js": return "text/javascript";
            case "png": return "image/png";
            case "jpg":
            case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "svg": return "image/svg+xml";
            case "ico": return "image/x-icon";
            case "webmanifest": return "application/manifest+json";
            default: return null;
        }
    }

    private static WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) enterFullscreen();
    }

    @SuppressWarnings("deprecation")
    private void enterFullscreen() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        game.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        game.onResume();
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        game.destroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        game.evaluateJavascript("(() => {" +
                "const close = document.querySelector('#card-preview:not([hidden]) #card-preview-close');" +
                "if (close) { close.click(); return true; }" +
                "if (document.body?.classList.contains('in-match')) {" +
                "document.getElementById('leave-match').click(); return true; }" +
                "return false; })()", handled -> {
            if (!"true".equals(handled) && !isFinishing()) {
                new AlertDialog.Builder(this)
                        .setMessage("¿Salir del juego?")
                        .setNegativeButton("Cancelar", null)
                        .setPositiveButton("Salir", (dialog, button) -> finish())
                        .show();
            }
        });
    }
}
