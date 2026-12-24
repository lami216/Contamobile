package mr.alkarna.mobile.approved;

import android.content.Intent;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.Until;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import static org.junit.Assert.*;

/** Exercises the production Activity and its real AndroidX WebMessageListener in
 * a network-isolated emulator. The document is a synthetic in-memory fixture,
 * not a TLS/server transport substitute or an accepted live data session. */
@RunWith(AndroidJUnit4.class)
public final class CanonicalDocumentBridgeDeviceTest {
    private static final String SITE="https://www.alkarne.online";
    private static final String PAGE=SITE+"/mobile/android/canonical/canonical.html";
    private static final String ID="12345678-1234-1234-1234-123456789012";
    private static final String HTML="<!doctype html><html><body id='fixture'>"+
        "<script>window.answers=[];window.childAnswers=[];"+
        "if(window.ContaCloudDocumentBridge)ContaCloudDocumentBridge.addEventListener('message',e=>answers.push(JSON.parse(e.data)));"+
        "window.send=(action,fields={})=>ContaCloudDocumentBridge.postMessage(JSON.stringify({v:1,id:'"+ID+"',action,...fields}));"+
        "window.addEventListener('message',e=>{if(e.data==='child-replied')childAnswers.push(e.data)});</script></body></html>";

    private static ActivityScenario<UnifiedCloudActivity> start(){
        Intent intent=new Intent(InstrumentationRegistry.getInstrumentation().getTargetContext(),UnifiedCloudActivity.class)
            .putExtra("canonical",true).putExtra("ticket","a".repeat(64));
        return ActivityScenario.launch(intent);
    }
    private static WebView view(UnifiedCloudActivity activity){
        try{Field field=UnifiedCloudActivity.class.getDeclaredField("view");field.setAccessible(true);return (WebView)field.get(activity);}
        catch(ReflectiveOperationException failure){throw new AssertionError(failure);}
    }
    private static String js(ActivityScenario<UnifiedCloudActivity> scene,String action)throws Exception{
        CountDownLatch done=new CountDownLatch(1);AtomicReference<String> result=new AtomicReference<>();
        scene.onActivity(a->view(a).evaluateJavascript(action,value->{result.set(value);done.countDown();}));
        assertTrue("Actual WebView JavaScript callback",done.await(15,TimeUnit.SECONDS));return result.get();
    }
    private static void until(ActivityScenario<UnifiedCloudActivity> scene,String condition)throws Exception{
        long stop=SystemClock.elapsedRealtime()+15000;
        do{if("true".equals(js(scene,"Boolean("+condition+")")))return;SystemClock.sleep(100);}while(SystemClock.elapsedRealtime()<stop);
        fail("WebView condition failed: "+condition);
    }
    private static void load(ActivityScenario<UnifiedCloudActivity> scene,String address)throws Exception{
        scene.onActivity(a->{
            WebView web=view(a);assertNotNull("Production canonical Activity must retain its WebView",web);
            assertFalse(web.getSettings().getAllowFileAccess());assertFalse(web.getSettings().getAllowContentAccess());
            assertEquals(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW,web.getSettings().getMixedContentMode());
            assertTrue(web.getSettings().getUserAgentString().contains(CanonicalDocumentBridge.USER_AGENT_MARKER));
            // No network, certificate exception, custom production origin, or mock client.
            web.loadDataWithBaseURL(address,HTML,"text/html","UTF-8",address);
        });
        until(scene,"document.body?.id==='fixture' && location.href==='"+address+"'");
    }
    private static void clear(ActivityScenario<UnifiedCloudActivity> scene)throws Exception{js(scene,"answers.length=0;true");}
    private static void reply(ActivityScenario<UnifiedCloudActivity> scene,String action,String expected)throws Exception{
        until(scene,"answers.some(r=>r.v===1&&r.id==='"+ID+"'&&r.action==='"+action+"'&&"+expected+")");
    }

    @Test public void realWebMessageOriginPathAndMainFrame()throws Exception{
        try(ActivityScenario<UnifiedCloudActivity> scene=start()){
            load(scene,PAGE);until(scene,"typeof window.ContaCloudDocumentBridge?.postMessage==='function'");
            js(scene,"send('cancel');true");reply(scene,"cancel","!r.ok&&r.reason==='inactive'");
            clear(scene);
            js(scene,"send('begin',{name:'../private.pdf',size:10});true");reply(scene,"begin","!r.ok&&r.reason==='invalid'");
            clear(scene);
            js(scene,"{const child=document.createElement('iframe');child.srcdoc=\"<script>if(window.ContaCloudDocumentBridge){ContaCloudDocumentBridge.addEventListener('message',()=>parent.postMessage('child-replied','*'));ContaCloudDocumentBridge.postMessage(JSON.stringify({v:1,id:'"+ID+"',action:'cancel'}))}</script>\";child.id='child';document.body.append(child)};true");
            until(scene,"document.getElementById('child')!==null");SystemClock.sleep(1200);
            assertEquals("true",js(scene,"childAnswers.length===0&&answers.length===0"));
            load(scene,SITE+"/untrusted-fixture.html");
            js(scene,"if(window.ContaCloudDocumentBridge)send('cancel');true");SystemClock.sleep(750);
            assertEquals("true",js(scene,"answers.length===0"));
            load(scene,"https://untrusted.example/fixture.html");
            assertEquals("true",js(scene,"typeof window.ContaCloudDocumentBridge==='undefined'"));
        }
        System.out.println("CANONICAL BRIDGE CASE PASS realWebMessageOriginPathAndMainFrame");
    }

    @Test public void realNativeConfirmationAndTransferCancellation()throws Exception{
        UiDevice ui=UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        try(ActivityScenario<UnifiedCloudActivity> scene=start()){
            load(scene,PAGE);until(scene,"typeof window.ContaCloudDocumentBridge?.postMessage==='function'");
            js(scene,"send('begin',{name:'fixture.pdf',size:5});true");
            assertNotNull("Native save confirmation",ui.wait(Until.findObject(By.res("android","button1")),10000));
            ui.findObject(By.res("android","button1")).click();reply(scene,"begin","r.ok");
            clear(scene);
            js(scene,"send('append',{offset:0,chunk:'JVBERi0='});true");reply(scene,"append","r.ok&&r.offset===5");
            clear(scene);
            js(scene,"send('cancel');true");reply(scene,"cancel","r.ok");
            scene.onActivity(a->{java.io.File dir=new java.io.File(a.getCacheDir(),"canonical-cloud-documents-v1");java.io.File[] files=dir.listFiles((d,n)->n.startsWith("canonical-document-")&&n.endsWith(".tmp"));assertNotNull(files);assertEquals("No abandoned transfer",0,files.length);});
            clear(scene);js(scene,"send('print');true");
            assertNotNull("Native print confirmation",ui.wait(Until.findObject(By.res("android","button2")),10000));
            ui.findObject(By.res("android","button2")).click();reply(scene,"print","!r.ok&&r.reason==='cancelled'");
        }
        System.out.println("CANONICAL BRIDGE CASE PASS realNativeConfirmationAndTransferCancellation");
    }
}
