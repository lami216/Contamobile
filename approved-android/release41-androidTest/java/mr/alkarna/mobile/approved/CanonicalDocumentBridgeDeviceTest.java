package mr.alkarna.mobile.approved;

import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.Until;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TestWatcher;
import org.junit.runner.Description;
import org.junit.runner.RunWith;
import java.lang.reflect.Field;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

/** Checks the production Activity wiring, then exercises the production bridge
 * class and real AndroidX WebMessageListener on a dedicated, offline fixture
 * WebView, with no production client, TLS exception or server-session claim. */
@RunWith(AndroidJUnit4.class)
public final class CanonicalDocumentBridgeDeviceTest {
    // Use the same instrumentation status-stream mechanism as the inherited
    // native suites. A marker is emitted by JUnit only after the case succeeds,
    // including every assertion and teardown; stdout is not adb's status stream.
    @Rule public final TestWatcher executed=new TestWatcher(){
        @Override protected void succeeded(Description d){stream("CANONICAL BRIDGE CASE PASS "+d.getMethodName());}
    };
    private static void stream(String message){Bundle b=new Bundle();b.putString("stream","\n"+message+"\n");InstrumentationRegistry.getInstrumentation().sendStatus(0,b);}
    private static final String SITE="https://www.alkarne.online";
    private static final String PAGE=SITE+"/mobile/android/canonical/canonical.html";
    private static final String WRONG=SITE+"/untrusted-fixture.html";
    private static final String CROSS="https://untrusted.example/fixture.html";
    private static final String CHILD=SITE+"/mobile/android/canonical/bridge-fixture-child.html";
    private static final String ID="12345678-1234-1234-1234-123456789012";
    private static final String HTML="<!doctype html><html><body id='fixture'>"+
        "<script>window.answers=[];window.childAnswers=[];"+
        "if(window.ContaCloudDocumentBridge)ContaCloudDocumentBridge.addEventListener('message',e=>answers.push(JSON.parse(e.data)));"+
        "window.send=(action,fields={})=>ContaCloudDocumentBridge.postMessage(JSON.stringify({v:1,id:'"+ID+"',action,...fields}));"+
        "window.addEventListener('message',e=>{if(['child-replied','child-sent','child-no-bridge'].includes(e.data))childAnswers.push(e.data)});</script></body></html>";
    private static final String CHILD_HTML="<!doctype html><html><body id='child-fixture'><script>"+
        "if(window.ContaCloudDocumentBridge){ContaCloudDocumentBridge.addEventListener('message',()=>parent.postMessage('child-replied','*'));"+
        "ContaCloudDocumentBridge.postMessage(JSON.stringify({v:1,id:'"+ID+"',action:'cancel'}));parent.postMessage('child-sent','*')}"+
        "else parent.postMessage('child-no-bridge','*');</script></body></html>";

    private static ActivityScenario<UnifiedCloudActivity> startActivity(){
        Intent intent=new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),UnifiedCloudActivity.class)
            .putExtra("canonical",true).putExtra("ticket","a".repeat(64));
        return ActivityScenario.launch(intent);
    }
    private static Object productionField(UnifiedCloudActivity activity,String name){
        try{Field field=UnifiedCloudActivity.class.getDeclaredField(name);field.setAccessible(true);return field.get(activity);}
        catch(ReflectiveOperationException failure){throw new AssertionError(failure);}
    }
    private static final class Harness implements AutoCloseable {
        final ActivityScenario<UnifiedCloudActivity> scene=startActivity();
        WebView web;
        CanonicalDocumentBridge bridge;
        Harness(){
            scene.onActivity(a->{
                WebView production=(WebView)productionField(a,"view");
                assertNotNull("Production canonical Activity WebView",production);
                assertNotNull("Production Activity attached actual AndroidX document bridge",productionField(a,"documentBridge"));
                assertFalse(production.getSettings().getAllowFileAccess());assertFalse(production.getSettings().getAllowContentAccess());
                assertEquals(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW,production.getSettings().getMixedContentMode());
                assertTrue(production.getSettings().getUserAgentString().contains(CanonicalDocumentBridge.USER_AGENT_MARKER));
                assertEquals(UnifiedCloudActivity.class,production.getWebViewClient().getClass().getEnclosingClass());
                production.stopLoading();
                // The production WebView/client remains intact. Do not intercept its
                // network requests or add TLS exceptions: use a different WebView.
                web=new WebView(a);assertNotSame(production,web);web.getSettings().setAllowFileAccess(false);
                web.getSettings().setAllowContentAccess(false);web.getSettings().setJavaScriptEnabled(true);
                web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
                bridge=CanonicalDocumentBridge.attach(a,web,SITE);assertNotNull("Real AndroidX listener available",bridge);
                web.setWebViewClient(new WebViewClient(){
                    @Override public WebResourceResponse shouldInterceptRequest(WebView sender,WebResourceRequest request){
                        assertSame(web,sender);String u=request.getUrl().toString();
                        String html="GET".equals(request.getMethod())?(u.equals(CHILD)?CHILD_HTML:(u.equals(PAGE)||u.equals(WRONG)||u.equals(CROSS)?HTML:null)):null;
                        if(html==null)return new WebResourceResponse("text/plain","UTF-8",403,"Offline fixture denies request",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
                        return new WebResourceResponse("text/html","UTF-8",new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8)));
                    }
                    @Override public void onPageStarted(WebView sender,String url,android.graphics.Bitmap icon){bridge.pageChanged();super.onPageStarted(sender,url,icon);}
                });
                a.setContentView(web);
            });
            stream("PRODUCTION ACTIVITY bridge attached/config verified; DISTINCT offline in-memory fixture WebView installed");
        }
        @Override public void close(){try{scene.onActivity(a->{if(bridge!=null)bridge.close();if(web!=null){web.stopLoading();a.setContentView(new android.widget.FrameLayout(a));web.destroy();}});}finally{scene.close();}}
    }
    private static String js(Harness h,String action)throws Exception{
        CountDownLatch done=new CountDownLatch(1);AtomicReference<String> result=new AtomicReference<>();
        h.scene.onActivity(a->h.web.evaluateJavascript(action,value->{result.set(value);done.countDown();}));
        assertTrue("Actual WebView JavaScript callback",done.await(15,TimeUnit.SECONDS));return result.get();
    }
    private static void until(Harness scene,String condition)throws Exception{
        long stop=SystemClock.elapsedRealtime()+15000;
        do{if("true".equals(js(scene,"Boolean("+condition+")")))return;SystemClock.sleep(100);}while(SystemClock.elapsedRealtime()<stop);
        AtomicReference<String> url=new AtomicReference<>();scene.scene.onActivity(a->url.set(scene.web.getUrl()));
        fail("WebView condition failed: "+condition+" native URL="+url.get()+" document="+js(scene,"JSON.stringify({href:location.href,base:document.baseURI,body:document.body?.id,ready:document.readyState,bridge:typeof window.ContaCloudDocumentBridge,answers:window.answers})"));
    }
    private static void load(Harness scene,String address)throws Exception{
        scene.scene.onActivity(a->{scene.web.stopLoading();scene.web.loadUrl(address);});
        until(scene,"document.body?.id==='fixture' && location.href==='"+address+"'");
        AtomicReference<String> url=new AtomicReference<>();scene.scene.onActivity(a->url.set(scene.web.getUrl()));
        assertEquals("Android WebView sees exact document URL",address,url.get());
    }
    private static void clear(Harness scene)throws Exception{js(scene,"answers.length=0;true");}
    private static void reply(Harness scene,String action,String expected)throws Exception{
        until(scene,"answers.some(r=>r.v===1&&r.id==='"+ID+"'&&r.action==='"+action+"'&&"+expected+")");
    }

    @Test public void realWebMessageOriginPathAndMainFrame()throws Exception{
        try(Harness scene=new Harness()){
            load(scene,PAGE);until(scene,"typeof window.ContaCloudDocumentBridge?.postMessage==='function'");
            js(scene,"send('cancel');true");reply(scene,"cancel","!r.ok&&r.reason==='inactive'");
            clear(scene);
            js(scene,"send('begin',{name:'../private.pdf',size:10});true");reply(scene,"begin","!r.ok&&r.reason==='invalid'");
            clear(scene);
            js(scene,"{const child=document.createElement('iframe');child.src='"+CHILD+"';child.id='child';document.body.append(child)};true");
            until(scene,"childAnswers.includes('child-sent')");SystemClock.sleep(1200);
            assertEquals("true",js(scene,"childAnswers.length===1&&childAnswers[0]==='child-sent'&&answers.length===0"));
            load(scene,WRONG);
            until(scene,"typeof window.ContaCloudDocumentBridge?.postMessage==='function'");
            js(scene,"send('cancel');true");SystemClock.sleep(750);
            assertEquals("true",js(scene,"answers.length===0"));
            load(scene,CROSS);
            assertEquals("true",js(scene,"typeof window.ContaCloudDocumentBridge==='undefined'"));
        }
    }

    @Test public void realNativeConfirmationAndTransferCancellation()throws Exception{
        UiDevice ui=UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        try(Harness scene=new Harness()){
            load(scene,PAGE);until(scene,"typeof window.ContaCloudDocumentBridge?.postMessage==='function'");
            js(scene,"send('begin',{name:'fixture.pdf',size:5});true");
            assertNotNull("Native save confirmation",ui.wait(Until.findObject(By.res("android","button1")),10000));
            ui.findObject(By.res("android","button1")).click();reply(scene,"begin","r.ok");
            clear(scene);
            js(scene,"send('append',{offset:0,chunk:'JVBERi0='});true");reply(scene,"append","r.ok&&r.offset===5");
            clear(scene);
            js(scene,"send('cancel');true");reply(scene,"cancel","r.ok");
            scene.scene.onActivity(a->{java.io.File dir=new java.io.File(a.getCacheDir(),"canonical-cloud-documents-v1");java.io.File[] files=dir.listFiles((d,n)->n.startsWith("canonical-document-")&&n.endsWith(".tmp"));assertNotNull(files);assertEquals("No abandoned transfer",0,files.length);});
            clear(scene);js(scene,"send('print');true");
            assertNotNull("Native print confirmation",ui.wait(Until.findObject(By.res("android","button2")),10000));
            ui.findObject(By.res("android","button2")).click();reply(scene,"print","!r.ok&&r.reason==='cancelled'");
        }
    }
}
