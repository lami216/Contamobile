package mr.alkarna.mobile.approved;

/** A one-use ticket is never a query parameter or an arbitrary destination. */
final class UnifiedRoutes {
    private static final String SITE = BuildConfig.ALKARNA_V7_ORIGIN;
    private UnifiedRoutes() {}
    static String checkout(String ticket) {
        if (SITE.isEmpty() || ticket == null || !ticket.matches("[a-f0-9]{64}")) return null;
        return SITE + "/v7/pos#ticket=" + ticket;
    }
    static boolean allows(String url, boolean navigation) {
        if (SITE.isEmpty() || url == null || !url.startsWith(SITE + "/v7/")) return false;
        try {
            java.net.URI uri = java.net.URI.create(url);
            String path = uri.getRawPath();
            if (!"https".equals(uri.getScheme()) || path.contains("%") ||
                    !uri.normalize().getRawPath().equals(path)) return false;
            return !navigation || "/v7/pos".equals(path) || "/v7/reports".equals(path);
        } catch (IllegalArgumentException invalid) { return false; }
    }
}
