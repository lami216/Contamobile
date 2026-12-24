package mr.alkarna.mobile.approved;

/** A one-use ticket is never a query parameter or an arbitrary destination. */
final class UnifiedRoutes {
    private static final String SITE = BuildConfig.ALKARNA_V7_ORIGIN;
    // Production candidate for canonical contract v1. The release workflow
    // verifies the actual signed APK; distribution still requires live acceptance.
    static final boolean CANONICAL_CLOUD_READY = true;
    private static final String CANONICAL_ROOT = "/mobile/android/canonical/";
    private UnifiedRoutes() {}
    static String checkout(String ticket) {
        if (SITE.isEmpty() || ticket == null || !ticket.matches("[a-f0-9]{64}")) return null;
        return SITE + "/v7/pos#ticket=" + ticket;
    }
    static String checkout(String ticket, boolean canonical) {
        if (!canonical || !CANONICAL_CLOUD_READY || SITE.isEmpty() ||
                ticket == null || !ticket.matches("[a-f0-9]{64}")) return null;
        return SITE + CANONICAL_ROOT + "canonical.html#ticket=" + ticket;
    }
    static boolean allows(String url, boolean navigation, boolean canonical, String method) {
        if (!canonical || SITE.isEmpty() || url == null) return false;
        try {
            java.net.URI origin = java.net.URI.create(SITE);
            java.net.URI uri = java.net.URI.create(url);
            String path = uri.getRawPath();
            if (!"https".equals(uri.getScheme()) ||
                !java.util.Objects.equals(origin.getRawAuthority(), uri.getRawAuthority()) ||
                uri.getRawUserInfo() != null || uri.getRawQuery() != null ||
                path == null || !uri.normalize().getRawPath().equals(path) || path.contains("%")) return false;
            if (navigation) return "GET".equals(method) && (CANONICAL_ROOT+"canonical.html").equals(path)
                && (uri.getRawFragment()==null || uri.getRawFragment().matches("ticket=[a-f0-9]{64}"));
            if (uri.getRawFragment()!=null) return false;
            if ("POST".equals(method)) return "/v7/pos/start".equals(path) ||
                "/v7/pos/desktop".equals(path) || "/v7/pos/backups".equals(path) ||
                "/v7/logout".equals(path);
            if (!"GET".equals(method) || !path.startsWith(CANONICAL_ROOT)) return false;
            String relative=path.substring(CANONICAL_ROOT.length());
            return "manifest.webmanifest".equals(relative) || relative.matches("[a-zA-Z0-9_-]+\\.(js|css)") ||
                relative.matches("assets/[a-zA-Z0-9_-]+\\.(js|png|ttf|woff2)");
        } catch (RuntimeException invalid) { return false; }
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
