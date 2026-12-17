package mr.alkarna.mobile.approved;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.*;
import java.io.ByteArrayInputStream;

/** An online-only origin with no JavascriptInterface or access to app assets. */
public final class UnifiedCloudActivity extends Activity {
    private WebView view;
    private static boolean allowed(Uri uri){
        return uri!=null&&uri.toString().startsWith(BuildConfig.ALKARNA_V7_ORIGIN+"/v7/")&&"https".equals(uri.getScheme());
    }
    @Override public void onCreate(Bundle bundle){
        super.onCreate(bundle);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        String ticket=getIntent().getStringExtra("ticket");
        getIntent().removeExtra("ticket");
        if(BuildConfig.ALKARNA_V7_ORIGIN.isEmpty()||ticket==null||!ticket.matches("[a-f0-9]{64}")){finish();return;}
        view=new WebView(this);setContentView(view);
        WebSettings settings=view.getSettings();
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setDomStorageEnabled(false);settings.setJavaScriptEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebChromeClient(new WebChromeClient());
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){
                return !allowed(r.getUrl())||!("/v7/reports".equals(r.getUrl().getPath())||"/v7/pos".equals(r.getUrl().getPath()));
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest r){
                if(allowed(r.getUrl()))return null;
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",java.util.Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
            }
        });
        view.loadUrl(BuildConfig.ALKARNA_V7_ORIGIN+"/v7/pos#ticket="+ticket);
    }
    @Override public void onBackPressed(){if(view!=null&&view.canGoBack())view.goBack();else super.onBackPressed();}
    @Override public void onDestroy(){if(view!=null){view.stopLoading();view.destroy();view=null;}super.onDestroy();}
}
