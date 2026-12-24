package mr.alkarna.mobile.approved;

import static org.junit.Assert.*;
import org.junit.Test;

public final class UnifiedReleaseTest {
    private static final String SITE = "https://www.alkarne.online";
    @Test public void officialIdentityAndEndpoints() {
        assertFalse(BuildConfig.V7_TRIAL);
        if (!BuildConfig.DEBUG) assertEquals(44, BuildConfig.VERSION_CODE);
        assertEquals("mr.alkarna.mobile.approved", BuildConfig.APPLICATION_ID);
        assertEquals(SITE, BuildConfig.ALKARNA_V7_ORIGIN);
        assertEquals(SITE, BuildConfig.CONTATOOLS_ORIGIN);
    }
    @Test public void ticketStaysInFragment() {
        String ticket = "ab01".repeat(16);
        String address = UnifiedRoutes.checkout(ticket);
        assertEquals(SITE + "/v7/pos#ticket=" + ticket, address);
        assertTrue(UnifiedRoutes.allows(address, true));
        assertNull(UnifiedRoutes.checkout(null));
        assertNull(UnifiedRoutes.checkout(ticket.substring(1)));
        assertNull(UnifiedRoutes.checkout(ticket + "&redirect=https://example.org"));
    }
    @Test public void onlyCheckoutAndReportsCanNavigate() {
        assertTrue(UnifiedRoutes.allows(SITE + "/v7/reports", true));
        assertTrue(UnifiedRoutes.CANONICAL_CLOUD_READY);
        String canonical=SITE+"/mobile/android/canonical/canonical.html";
        String ticket="a".repeat(64);
        assertEquals(canonical+"#ticket="+ticket,UnifiedRoutes.checkout(ticket,true));
        assertNull(UnifiedRoutes.checkout(ticket,false));
        assertNull(UnifiedRoutes.checkout(ticket+"&redirect=https://example.org",true));
        assertTrue(UnifiedRoutes.allows(canonical+"#ticket="+ticket,true,true,"GET"));
        assertTrue(UnifiedRoutes.allows(canonical,true,true,"GET"));
        for(String suffix:new String[]{"canonical-entry.js","canonical-native-document.js","theme.css","manifest.webmanifest","assets/sql-asm.js","assets/StitchArabic.ttf"})
            assertTrue(UnifiedRoutes.allows(SITE+"/mobile/android/canonical/"+suffix,false,true,"GET"));
        for(String url:new String[]{canonical+"?ticket="+ticket,canonical+"#other",canonical.replace("canonical.html","privacy.html"),canonical.replace("www.alkarne.online","evil.example"),SITE+"/v7/pos"})
            assertFalse(url,UnifiedRoutes.allows(url,true,true,"GET"));
        String backup = SITE + "/v7/pos/backups";
        assertTrue(UnifiedRoutes.allows(backup, false, true, "POST"));
        assertFalse(UnifiedRoutes.allows(backup, true, true, "POST"));
        assertFalse(UnifiedRoutes.allows(backup, false, false, "POST"));
        for(String m : new String[]{"GET","HEAD","PUT","DELETE","OPTIONS"})
            assertFalse(UnifiedRoutes.allows(backup, false, true,m));
        for(String u : new String[]{backup+"?x=1",backup+"#a", backup+"/",
            SITE+"/v7/pos/../pos/backups",SITE+"/v7/pos/%62ackups",
            "https://www.alkarne.online.evil.example/v7/pos/backups",
            "https://other@www.alkarne.online/v7/pos/backups",
            "http://www.alkarne.online/v7/pos/backups",
            SITE+"/v7/owner/backups",SITE+"/v7/device/mirror-backups"})
            assertFalse(u,UnifiedRoutes.allows(u,false,true,"POST"));
        for(String u : new String[]{"/v7/pos/start","/v7/pos/desktop","/v7/logout"})
            assertTrue(UnifiedRoutes.allows(SITE+u,false,true,"POST"));

        assertTrue(UnifiedRoutes.allows(SITE + "/v7/pos/events?revision=12", false));
        assertFalse(UnifiedRoutes.allows(SITE + "/v7/owner", true));
        for (String bad : new String[]{"http://www.alkarne.online/v7/pos", SITE + ".example.org/v7/pos",
                SITE + "@example.org/v7/pos", SITE + "/v7/../owner", SITE + "/v7/%2e%2e/owner",
                SITE + "/v7/%2fowner", SITE + "/owner", "file:///data/app"}) {
            assertFalse(bad, UnifiedRoutes.allows(bad, false));
        }
    }
}
