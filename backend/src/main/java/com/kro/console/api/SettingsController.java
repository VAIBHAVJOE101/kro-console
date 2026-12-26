package com.kro.console.api;

import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Guard;
import com.kro.console.access.Person;
import com.kro.console.access.Role;
import com.kro.console.access.Target;
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.kubernetes.ApiServer;
import com.kro.console.notify.Channels;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import com.kro.console.security.GitHubAccess;
import com.kro.console.security.OAuthClients;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import com.kro.console.support.Json;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** The Settings page. Stored secrets are never sent back; the page only learns that there is one. */
@RestController
@RequestMapping("/api/settings")
class SettingsController {
    private static final String ORGANIZATION = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})";
    private final SettingsStore settings;
    private final Guard guard;
    private final AuditLog audit;
    private final AccessStore access;
    private final ClusterStore clusters;
    private final Notifier notifier;
    private final Channels channels;
    private final GitHubAccess gitHubAccess;
    private final OAuthClients clients;

    SettingsController(SettingsStore settings, Guard guard, AuditLog audit, AccessStore access, ClusterStore clusters, Notifier notifier, Channels channels, GitHubAccess gitHubAccess, OAuthClients clients) {
        this.settings = settings;
        this.guard = guard;
        this.audit = audit;
        this.access = access;
        this.clusters = clusters;
        this.notifier = notifier;
        this.channels = channels;
        this.gitHubAccess = gitHubAccess;
        this.clients = clients;
    }

    record GitHubView(boolean enabled, String clientId, boolean hasSecret, List<String> organizations, String role, String subscription, String url, boolean fromEnvironment) {}

    record EmailView(boolean enabled, String host, int port, String security, String user, boolean hasPassword, String from, List<String> to) {}

    record TeamsView(boolean enabled, boolean hasWebhook, String host) {}

    record Name(String id, String name) {}

    record View(GitHubView github, boolean entra, EmailView email, TeamsView teams, SettingsStore.Notices notices, SettingsStore.Requests requests, List<Name> roles, List<Name> subscriptions,
                List<Name> people, List<String> groups, List<Notifier.Delivery> deliveries, boolean canStoreSecrets) {}

    @GetMapping
    View view(Actor a) {
        allowed(a, "open the settings", false);
        SettingsStore.GitHub g = settings.gitHub();
        SettingsStore.Email e = settings.email();
        SettingsStore.Teams t = settings.teams();
        List<Person> people = access.people();
        List<String> groups = Stream.concat(people.stream().flatMap(p -> p.groups().stream()), access.grants().stream().filter(x -> x.who().startsWith("group:")).map(x -> x.who().substring(6))).distinct().sorted().toList();
        return new View(new GitHubView(g.enabled(), g.clientId(), g.secret() != null || settings.gitHubFromEnvironment(), g.organizations(), g.role(), g.subscription(), settings.gitHubUrl(), settings.gitHubFromEnvironment()), clients.has(OAuthClients.ENTRA),
                new EmailView(e.enabled(), e.host(), e.port(), e.security(), e.user(), e.password() != null, e.from(), e.to()), new TeamsView(t.enabled(), t.webhook() != null, t.host()), settings.notices(), settings.requests(),
                access.roles().stream().filter(SettingsController::harmless).map(r -> new Name(r.id(), r.name())).toList(), clusters.subscriptions().stream().map(s -> new Name(s.id(), s.name())).toList(),
                people.stream().filter(p -> !p.service()).map(p -> new Name(p.id(), p.name())).toList(), groups, notifier.recent(), settings.canStoreSecrets());
    }

    private static String text(String s) {
        return s == null ? "" : s.trim();
    }

    /** A role for everybody must not let them hand out access or change these settings. */
    private static boolean harmless(Role r) {
        return !r.platform().contains("iam") && !r.platform().contains("settings");
    }

    /** Settings that decide who gets in or what they may do also need the right to manage access. */
    private void allowed(Actor a, String attempt, boolean aboutAccess) {
        guard.platform(a, "settings", Target.PLATFORM, attempt);
        if (aboutAccess) {
            guard.platform(a, "iam", Target.PLATFORM, attempt);
        }
    }

    record GitHubBody(boolean enabled, @Size(max = 200) String clientId, @Size(max = 500) String clientSecret, @NotNull @Size(max = 20) List<@Pattern(regexp = ORGANIZATION, message = "is not a GitHub organization name") String> organizations,
                      String role, String subscription, @Size(max = 300) String url) {
        @Override
        public String toString() { // request bodies end up in debug logs
            return "GitHubBody";
        }
    }

    @PostMapping("/github")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void gitHub(Actor a, @Valid @RequestBody GitHubBody body) {
        allowed(a, "change GitHub sign-in", true);
        SettingsStore.GitHub old = settings.gitHub();
        String id = text(body.clientId);
        String secret = body.clientSecret == null || body.clientSecret.isBlank() ? settings.gitHubFromEnvironment() ? settings.seal(SettingsStore.GITHUB, settings.gitHubSecret()) : old.secret()
                : settings.seal(SettingsStore.GITHUB, body.clientSecret.trim());
        boolean fresh = body.clientSecret != null && !body.clientSecret.isBlank();
        String url = text(body.url).replaceAll("/+$", "");
        if (!url.isEmpty() && !url.equals(settings.gitHubUrl())) {
            if (!address(url) || !url.startsWith("https://")) {
                throw ApiException.badRequest("Enter the address of GitHub as https://github.example.com.");
            }
            ApiServer.reachable(URI.create(url).getHost());
            if (!fresh && secret != null) {
                throw ApiException.badRequest("Enter the client secret again for the new address."); // so it cannot be sent to a server of someone's choice
            }
        }
        if (body.enabled && (id.isEmpty() || secret == null)) {
            throw ApiException.badRequest("Enter the client ID and the client secret of your GitHub OAuth app.");
        }
        if (body.enabled && body.organizations.isEmpty()) {
            throw ApiException.badRequest("Name at least one organization. Otherwise nobody could sign in.");
        }
        String role = text(body.role);
        if (!role.isEmpty() && !harmless(access.role(role).orElseThrow(() -> ApiException.badRequest("There is no such role.")))) {
            throw ApiException.badRequest("The default role must not include managing access or changing settings.");
        }
        String subscription = text(body.subscription);
        if (!subscription.isEmpty() && clusters.subscriptions().stream().noneMatch(s -> s.id().equals(subscription))) {
            throw ApiException.badRequest("There is no such subscription.");
        }
        List<String> organizations = body.organizations.stream().distinct().toList();
        SettingsStore.GitHub now = new SettingsStore.GitHub(body.enabled, id, secret, organizations, role, subscription, url.equals(settings.gitHubUrl()) ? old.url() : url);
        settings.save(SettingsStore.GITHUB, now, a.person().name());
        gitHubAccess.apply();
        changed(a, "GitHub sign-in", describe(old), describe(now), fresh);
    }

    private static Map<String, Object> describe(SettingsStore.GitHub g) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("enabled", g.enabled());
        out.put("address", g.url());
        out.put("client id", g.clientId());
        out.put("organizations", String.join(", ", g.organizations()));
        out.put("default role", g.role());
        out.put("on subscription", g.subscription() == null || g.subscription().isEmpty() ? "all" : g.subscription());
        return out;
    }

    record EmailBody(boolean enabled, @Size(max = 253) @Pattern(regexp = "[A-Za-z0-9.:_-]*", message = "is not a host name") String host, @Min(1) @Max(65535) int port, @NotNull @Pattern(regexp = "starttls|tls|none") String security,
                     @Size(max = 300) String user, @Size(max = 500) String password, @Email @Size(max = 300) String from, @NotNull @Size(max = 50) List<@NotNull @Email String> to) {
        @Override
        public String toString() {
            return "EmailBody";
        }
    }

    @PostMapping("/email")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void email(Actor a, @Valid @RequestBody EmailBody body) {
        allowed(a, "change email settings", false);
        SettingsStore.Email old = settings.email();
        String host = text(body.host);
        String user = text(body.user);
        boolean fresh = body.password != null && !body.password.isBlank();
        if (!fresh && old.password() != null && !host.equals(old.host())) {
            throw ApiException.badRequest("Enter the password again for the new mail server."); // so it cannot be sent to a server of someone's choice
        }
        String password = user.isEmpty() ? null : fresh ? settings.seal(SettingsStore.EMAIL, body.password) : old.password();
        if (body.enabled && (host.isEmpty() || text(body.from).isEmpty() || body.to.isEmpty())) {
            throw ApiException.badRequest("Enter the mail server, the sender and at least one receiver.");
        }
        if (body.enabled && !user.isEmpty() && password == null) {
            throw ApiException.badRequest("Enter the password of the mail account.");
        }
        if (!user.isEmpty() && body.security.equals("none")) {
            throw ApiException.badRequest("A password needs an encrypted connection. Choose STARTTLS or TLS.");
        }
        if (!host.isEmpty()) {
            ApiServer.reachable(host);
        }
        SettingsStore.Email now = new SettingsStore.Email(body.enabled, host, body.port, body.security, user, password, text(body.from), body.to);
        settings.save(SettingsStore.EMAIL, now, a.person().name());
        changed(a, "email", describe(old), describe(now), fresh);
    }

    private static Map<String, Object> describe(SettingsStore.Email e) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("enabled", e.enabled());
        out.put("server", e.host() + ":" + e.port());
        out.put("security", e.security());
        out.put("account", e.user());
        out.put("from", e.from());
        out.put("to", String.join(", ", e.to()));
        return out;
    }

    record TeamsBody(boolean enabled, @Size(max = 2000) String webhook) {
        @Override
        public String toString() {
            return "TeamsBody";
        }
    }

    @PostMapping("/teams")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    synchronized void teams(Actor a, @Valid @RequestBody TeamsBody body) {
        allowed(a, "change Teams settings", false);
        SettingsStore.Teams old = settings.teams();
        boolean fresh = body.webhook != null && !body.webhook.isBlank();
        if (body.enabled && !fresh && old.webhook() == null) {
            throw ApiException.badRequest("Paste the webhook address from Teams.");
        }
        String host = fresh ? channels.webhookHost(body.webhook) : old.host();
        SettingsStore.Teams now = new SettingsStore.Teams(body.enabled, fresh ? settings.seal(SettingsStore.TEAMS, body.webhook.trim()) : old.webhook(), host);
        settings.save(SettingsStore.TEAMS, now, a.person().name());
        changed(a, "Teams", Map.of("enabled", old.enabled(), "host", old.host()), Map.of("enabled", now.enabled(), "host", now.host()), fresh);
    }

    @PostMapping("/notices")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void notices(Actor a, @RequestBody SettingsStore.Notices body) {
        allowed(a, "change notifications", false);
        String address = text(body.address()).replaceAll("/+$", "");
        if (!address.isEmpty() && !address(address)) {
            throw ApiException.badRequest("Enter the console address as https://console.example.com.");
        }
        Map<String, List<String>> events = new LinkedHashMap<>();
        Notifier.EVENTS.forEach(e -> events.put(e, Stream.of(SettingsStore.TEAMS, SettingsStore.EMAIL).filter(c -> body.events().getOrDefault(e, List.of()).contains(c)).toList()));
        SettingsStore.Notices old = settings.notices();
        SettingsStore.Notices now = new SettingsStore.Notices(address, events);
        settings.save(SettingsStore.NOTICES, now, a.person().name());
        changed(a, "notifications", describe(old), describe(now), false);
    }

    private static boolean address(String s) {
        try {
            URI u = URI.create(s);
            return u.getHost() != null && List.of("http", "https").contains(u.getScheme()) && u.getRawUserInfo() == null && u.getRawQuery() == null && u.getRawFragment() == null;
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static Map<String, Object> describe(SettingsStore.Notices n) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("console address", n.address());
        Notifier.EVENTS.forEach(e -> out.put(e, String.join(", ", n.events().getOrDefault(e, List.of()))));
        return out;
    }

    @PostMapping("/requests")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void requests(Actor a, @RequestBody SettingsStore.Requests body) {
        allowed(a, "change who may request access", true);
        if (body.who().size() > 500 || body.who().stream().anyMatch(w -> w == null || !w.matches("(user|group):.{1,290}"))) {
            throw ApiException.badRequest("Choose people and groups.");
        }
        SettingsStore.Requests old = settings.requests();
        settings.save(SettingsStore.REQUESTS, body, a.person().name());
        changed(a, "access requests", describe(old), describe(body), false);
    }

    private static Map<String, Object> describe(SettingsStore.Requests r) {
        return new LinkedHashMap<>(Map.of("enabled", r.enabled(), "who", r.who().isEmpty() ? "everyone" : String.join(", ", r.who())));
    }

    /** The audit log shows what changed, and that a secret was replaced, but never the secret. */
    private void changed(Actor a, String what, Map<String, Object> before, Map<String, Object> after, boolean newSecret) {
        audit.append(AuditEvent.by(a).access("Changed " + what + " settings").note(newSecret ? "The stored secret was replaced." : "").diff(Json.yaml(before), Json.yaml(after)).build());
        notifier.send(Notifier.CHANGES, new Message("Changed " + what + " settings", "", Map.of("By", a.real().name()), "/settings"));
    }

    record Result(boolean sent, String problem) {}

    /** Uses the saved settings, also while the channel is still off. */
    @PostMapping("/test/{channel}")
    Result test(Actor a, @PathVariable @Pattern(regexp = "teams|email") String channel) {
        allowed(a, "send a test message", false);
        audit.append(AuditEvent.by(a).access("Sent a test message").note(channel).build());
        try {
            notifier.test(channel, new Message("Test message", "Notifications from the KRO Console reach this place.", Map.of("Sent by", a.real().name()), "/settings/notifications"));
            return new Result(true, null);
        } catch (Channels.Failed e) {
            return new Result(false, e.getMessage());
        }
    }
}
