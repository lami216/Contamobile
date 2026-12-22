package mr.alkarna.mobile.approved;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.json.*;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** Inherits the original v27 preservation suite unchanged. Only candidate
 *  v42 logout observes the durable session transaction rather than a flag
 *  which can disappear when WebView recreates its auth page. */
@RunWith(AndroidJUnit4.class)
public final class Android42LegacyUpgradeTest extends UpgradePersistenceTest {
    @Override protected void action(String name) throws Exception {
        long code=target().getPackageManager().getPackageInfo(target().getPackageName(),0).getLongVersionCode();
        if(!"site:logout".equals(name)||code!=42){super.action(name);return;}
        until("!!document.querySelector('.nav')&&!!sessionStorage.getItem('alkarna-local-session')");
        String token=text("sessionStorage.getItem('alkarna-local-session')");
        assertTrue("Active session token before logout",token.length()>=32);
        byte[] digest=MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex=new StringBuilder();for(byte b:digest)hex.append(String.format("%02x",b&255));
        String id="session:"+hex;
        assertTrue("Active durable session before logout",sessionRow(id).getLong("expiresAt")>System.currentTimeMillis());
        js("act('site:logout');true");
        until("!!document.querySelector('[data-action=\"site:login\"]')&&!document.querySelector('.busy')&&!sessionStorage.getItem('alkarna-local-session')");
        assertEquals("Durable logout revoked exactly the former session",0L,sessionRow(id).getLong("expiresAt"));
    }
    private JSONObject sessionRow(String id) throws Exception {
        JSONArray rows=new JSONObject(databaseSnapshot()).getJSONArray("meta");
        for(int i=0;i<rows.length();i++)if(id.equals(rows.getJSONObject(i).optString("id")))return rows.getJSONObject(i);
        fail("Expected durable session row");return null;
    }
}
