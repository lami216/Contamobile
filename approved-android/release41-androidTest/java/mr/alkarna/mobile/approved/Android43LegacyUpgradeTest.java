package mr.alkarna.mobile.approved;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.*;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Inherits the original preservation suite unchanged. Only candidate
 *  v42 and later logout observes the durable session transaction rather than a flag
 *  which can disappear when WebView recreates its auth page. */
@RunWith(AndroidJUnit4.class)
public class Android43LegacyUpgradeTest extends UpgradePersistenceTest {
    @Override protected void action(String name) throws Exception {
        long code=target().getPackageManager().getPackageInfo(target().getPackageName(),0).getLongVersionCode();
        if(!"site:logout".equals(name)||code<42){super.action(name);return;}
        // Receipt detail and POS drafts deliberately omit the bottom navigation.
        // Prove the actual authenticated actor and durable session without leaving
        // the current document/draft before the original logout action saves it.
        until("!!document.querySelector('.app-head')&&!document.querySelector('.busy')&&!!globalThis.karnaCurrentActor?.()?.id&&!!sessionStorage.getItem('alkarna-local-session')");
        String actorId=text("String(globalThis.karnaCurrentActor().id)");
        String token=text("sessionStorage.getItem('alkarna-local-session')");
        assertTrue("Active session token before logout",token.length()>=32);
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex=new StringBuilder();for(byte b:digest)hex.append(String.format("%02x",b&255));
        String id="session:"+hex;
        JSONObject active=sessionRow(id);
        assertEquals("Durable session belongs to the authenticated actor",actorId,active.getString("user"));
        assertTrue("Active durable session before logout",active.getLong("expiresAt")>System.currentTimeMillis());
        js("act('site:logout');true");
        until("!!document.querySelector('[data-action=\"site:login\"]')&&!document.querySelector('.busy')&&!globalThis.karnaCurrentActor?.()&&!sessionStorage.getItem('alkarna-local-session')");
        assertEquals("Durable logout revoked exactly the former session",0L,sessionRow(id).getLong("expiresAt"));
    }
    private JSONObject sessionRow(String id) throws Exception {
        JSONArray rows=new JSONObject(databaseSnapshot()).getJSONArray("meta");
        for(int i=0;i<rows.length();i++)if(id.equals(rows.getJSONObject(i).optString("id")))return rows.getJSONObject(i);
        fail("Expected durable session row");return null;
    }
}
