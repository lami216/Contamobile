package mr.alkarna.mobile.approved;

import static org.junit.Assert.*;
import org.junit.Test;

public final class UnifiedTrialTest {
    private static final String SITE = "https://www.alkarne.online";
    @Test public void sandboxIsSeparate() {
        assertTrue(BuildConfig.DEBUG && BuildConfig.V7_TRIAL);
        assertEquals("mr.alkarna.mobile.approved.v12trial", BuildConfig.APPLICATION_ID);
        assertEquals(SITE, BuildConfig.ALKARNA_V7_ORIGIN);
        assertEquals("", BuildConfig.CONTATOOLS_ORIGIN);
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
        assertTrue(UnifiedRoutes.allows(SITE + "/v7/pos/events?revision=12", false));
        assertFalse(UnifiedRoutes.allows(SITE + "/v7/owner", true));
        for (String bad : new String[]{"http://www.alkarne.online/v7/pos", SITE + ".example.org/v7/pos",
                SITE + "@example.org/v7/pos", SITE + "/v7/../owner", SITE + "/v7/%2e%2e/owner",
                SITE + "/v7/%2fowner", SITE + "/owner", "file:///data/app"}) {
            assertFalse(bad, UnifiedRoutes.allows(bad, false));
        }
    }
}
