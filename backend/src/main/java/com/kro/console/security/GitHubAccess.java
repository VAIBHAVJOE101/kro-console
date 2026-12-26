package com.kro.console.security;

import com.kro.console.access.AccessStore;
import com.kro.console.access.Grant;
import com.kro.console.access.Scope;
import com.kro.console.settings.SettingsStore;
import java.time.Instant;
import java.util.List;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * The role every member of an allowed GitHub organization has. It is an ordinary grant to a group named after the
 * organization, so it shows on the Access page and changing it applies to everyone at once.
 */
@Component
public class GitHubAccess {
    private static final String PREFIX = "default-github-";
    private final SettingsStore settings;
    private final AccessStore store;

    public GitHubAccess(SettingsStore settings, AccessStore store) {
        this.settings = settings;
        this.store = store;
    }

    public static String group(String organization) {
        return OAuthClients.GITHUB + ":" + organization.toLowerCase();
    }

    public static boolean manages(Grant g) {
        return g.id().startsWith(PREFIX);
    }

    /** Makes the grants match the settings. */
    public void apply() {
        SettingsStore.GitHub g = settings.gitHub();
        List<Grant> old = store.grants().stream().filter(GitHubAccess::manages).toList();
        boolean on = g.enabled() && g.role() != null && !g.role().isBlank();
        if (on && store.role(g.role()).isEmpty()) {
            LoggerFactory.getLogger(GitHubAccess.class).warn("The default role {} does not exist, so GitHub members get no role.", g.role());
            on = false;
        }
        Scope scope = new Scope(g.subscription(), "", "", "", "");
        List<Grant> wanted = !on ? List.of() : g.organizations().stream().map(o -> new Grant(PREFIX + o.toLowerCase(), "group:" + group(o), g.role(), scope, "Settings", Instant.now(), null)).toList();
        old.stream().filter(x -> wanted.stream().noneMatch(w -> same(x, w))).forEach(x -> store.deleteGrant(x.id()));
        wanted.stream().filter(w -> old.stream().noneMatch(x -> same(x, w))).forEach(store::add);
    }

    private static boolean same(Grant a, Grant b) {
        return a.id().equals(b.id()) && a.role().equals(b.role()) && a.scope().equals(b.scope());
    }
}
