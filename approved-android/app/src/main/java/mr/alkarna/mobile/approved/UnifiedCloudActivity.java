package mr.alkarna.mobile.approved;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.*;
import java.io.ByteArrayInputStream;

/** An online-only origin with no JavascriptInterface or access to app assets. */
public final class UnifiedCloudActivity extends Activity {
    private WebView view;
    @Override public void onCreate(Bundle bundle){
        super.onCreate(bundle);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        String ticket=getIntent().getStringExtra("ticket");
        getIntent().removeExtra("ticket");
        boolean canonical=getIntent().getBooleanExtra("canonical",false);
        getIntent().removeExtra("canonical");
        String checkout=UnifiedRoutes.checkout(ticket,canonical);
        if(checkout==null){finish();return;}
        view=new WebView(this);setContentView(view);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().getDecorView().setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.ime()|WindowInsets.Type.displayCutout());
                v.setPadding(safe.left,safe.top,safe.right,safe.bottom);return insets;
            });
        }
        WebSettings settings=view.getSettings();
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setDomStorageEnabled(canonical);settings.setJavaScriptEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebChromeClient(new WebChromeClient());
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){
                return !UnifiedRoutes.allows(r.getUrl().toString(),true,canonical,r.getMethod());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
                if(UnifiedRoutes.allows(r.getUrl().toString(),r.isForMainFrame(),canonical,r.getMethod()))return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",java.util.Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        view.loadUrl(checkout);
    }
    @Override public void onBackPressed(){if(view!=null&&view.canGoBack())view.goBack();else super.onBackPressed();}
    @Override public void onDestroy(){if(view!=null){view.stopLoading();view.destroy();view=null;}super.onDestroy();}
}
