package mr.alkarna.mobile.approved;

import static org.junit.Assert.*;
import org.junit.Test;

public final class UnifiedReleaseTest {
    private static final String SITE = "https://www.alkarne.online";
    @Test public void officialIdentityAndEndpoints() {
        assertFalse(BuildConfig.V7_TRIAL);
        if (!BuildConfig.DEBUG) assertEquals(41, BuildConfig.VERSION_CODE);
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
        assertTrue(UnifiedRoutes.allows(SITE + "/v7/pos/events?revision=12", false));
        assertFalse(UnifiedRoutes.allows(SITE + "/v7/owner", true));
        for (String bad : new String[]{"http://www.alkarne.online/v7/pos", SITE + ".example.org/v7/pos",
                SITE + "@example.org/v7/pos", SITE + "/v7/../owner", SITE + "/v7/%2e%2e/owner",
                SITE + "/v7/%2fowner", SITE + "/owner", "file:///data/app"}) {
            assertFalse(bad, UnifiedRoutes.allows(bad, false));
        }
    }
}
