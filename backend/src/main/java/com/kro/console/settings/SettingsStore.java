package com.kro.console.settings;

import com.kro.console.access.Person;
import com.kro.console.kubernetes.Queries;
import com.kro.console.optimize.Prices;
import com.kro.console.support.Json;
import com.kro.console.support.KroProperties;
import com.kro.console.support.SecretBox;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** What administrators set on the Settings page. Read often, so kept for a few seconds. */
@Repository
public class SettingsStore {
    public static final String GITHUB = "github";
    public static final String EMAIL = "email";
    public static final String TEAMS = "teams";
    public static final String NOTICES = "notices";
    public static final String REQUESTS = "requests";
    public static final String PRICES = "prices";
    public static final String ENTRA = "entra";
    public static final String JOBS = "jobs";
    public static final String LIMITS = "limits";
    public static final String SESSIONS = "sessions";
    public static final String QUERIES = "queries";
    public static final String CONNECTION = "connection";
    private static final String HOST = "[A-Za-z0-9*.:-]{1,253}";
    private static final long KEEP_MILLIS = 5000;
    private final JdbcClient db;
    private final SecretBox secrets;
    private final KroProperties properties;
    private volatile Snapshot snapshot;

    public SettingsStore(JdbcClient db, SecretBox secrets, KroProperties properties) {
        this.db = db;
        this.secrets = secrets;
        this.properties = properties;
    }

    private record Snapshot(long until, Map<String, String> rows) {}

    /** role is what every member of the organizations gets, on one subscription or, when that is empty, everywhere. secret is encrypted. url is a GitHub Enterprise Server, or empty. */
    public record GitHub(boolean enabled, String clientId, String secret, List<String> organizations, String role, String subscription, String url) {
        public GitHub {
            organizations = Objects.requireNonNullElse(organizations, List.of());
            url = Objects.requireNonNullElse(url, "");
        }
    }

    /** security is starttls, tls or none. password is encrypted. */
    public record Email(boolean enabled, String host, int port, String security, String user, String password, String from, List<String> to) {
        public Email {
            to = Objects.requireNonNullElse(to, List.of());
        }
    }

    /** Whoever knows the webhook address can post to the channel, so it is encrypted. host is the part that may be shown. */
    public record Teams(boolean enabled, String webhook, String host) {}

    /** address is where people open the console. events maps an event to its channels. */
    public record Notices(String address, Map<String, List<String>> events) {
        public Notices {
            events = Objects.requireNonNullElse(events, Map.of());
        }
    }

    /** who holds user:id and group:name. Empty means everyone. */
    public record Requests(boolean enabled, List<String> who) {
        public Requests {
            who = Objects.requireNonNullElse(who, List.of());
        }
    }

    /** Microsoft Entra ID. secret is encrypted. */
    public record Entra(boolean enabled, String tenantId, String clientId, String secret) {}

    /** live is stream, or poll for a proxy without WebSockets and streams. seconds is how often logs are asked for then. */
    public record Connection(@NotNull @Pattern(regexp = "stream|poll") String live, @Min(1) @Max(30) int seconds) {}

    /** when is an interval such as 30s, 2m, 6h or 1d, or five cron fields. */
    public record Schedule(boolean on, String when) {}

    /** zone is for cron fields. Jobs that are not listed keep their usual schedule. */
    public record Schedules(String zone, Map<String, Schedule> jobs) {
        public Schedules {
            zone = Objects.requireNonNullElse(zone, "UTC");
            jobs = Objects.requireNonNullElse(jobs, Map.of());
        }
    }

    /** hours is the longest session. addressHeader holds the visitor's address behind a content delivery network, or is empty. */
    public record Sessions(@Min(value = 1, message = "must be at least 1 hour") @Max(value = 720, message = "must be at most 720 hours") int hours, @Min(5) @Max(1440) int idleMinutes, @Min(3) @Max(50) int failures,
                           @Min(5) @Max(1000) int addressFailures, @Min(1) @Max(1440) int lockoutMinutes, @NotNull @Pattern(regexp = "[A-Za-z0-9-]{0,60}", message = "is not a header name") String addressHeader) {}

    /** Hosts that may be contacted, how long records are kept, and how careful automatic changes are. */
    public record Limits(@NotNull @Size(max = 200) List<@NotNull @Pattern(regexp = HOST, message = "is not a host name") String> allowedServers, @NotNull @Size(max = 200) List<@NotNull @Pattern(regexp = HOST, message = "is not a host name") String> webhookHosts,
                         @Min(1) @Max(365) int messageDays, @Min(90) @Max(3650) int changeDays, @Min(31) @Max(3650) int costDays, @Min(1) @Max(90) int tokenDays,
                         @Min(1) @Max(168) int suggestHours, @Min(24) @Max(168) int automateHours, @Min(5) @Max(240) int watchMinutes, @Min(1) @Max(100) int atOnce, @Min(1) @Max(90) int pauseDays) {}

    private Map<String, String> rows() {
        Snapshot s = snapshot;
        if (s == null || System.currentTimeMillis() > s.until) {
            Map<String, String> found = new HashMap<>();
            db.sql("select id, body from app_setting").query(r -> {
                found.put(r.getString(1), r.getString(2));
            });
            snapshot = s = new Snapshot(System.currentTimeMillis() + KEEP_MILLIS, found);
        }
        return s.rows;
    }

    private <T> T read(String id, Class<T> type, T otherwise) {
        String body = rows().get(id);
        return body == null ? otherwise : Json.read(body, type);
    }

    public void save(String id, Object value, String by) {
        String body = Json.write(value);
        Timestamp now = Timestamp.from(Instant.now());
        db.sql("insert into app_setting (id, body, changed_by, changed_at) values (?, ?, ?, ?) on conflict do nothing").params(id, body, by, now).update();
        db.sql("update app_setting set body = ?, changed_by = ?, changed_at = ? where id = ?").params(body, by, now, id).update();
        snapshot = null;
    }

    /** True while nobody has saved GitHub settings and the environment variables apply. */
    public boolean gitHubFromEnvironment() {
        return !rows().containsKey(GITHUB) && properties.auth().github().configured();
    }

    public GitHub gitHub() {
        KroProperties.GitHub env = properties.auth().github();
        return read(GITHUB, GitHub.class, new GitHub(env.configured(), env.clientId(), null, env.organizations(), env.defaultRole(), "", ""));
    }

    public String gitHubSecret() {
        return gitHubFromEnvironment() ? properties.auth().github().clientSecret() : open(GITHUB, gitHub().secret);
    }

    /** Without a trailing slash. */
    public String gitHubUrl() {
        String own = gitHub().url;
        return (own.isEmpty() ? properties.auth().github().url() : own).replaceAll("/+$", "");
    }

    /** True while nobody has saved Microsoft settings and the environment variables apply. */
    public boolean entraFromEnvironment() {
        return !rows().containsKey(ENTRA) && properties.auth().entra().configured();
    }

    public Entra entra() {
        KroProperties.Client env = properties.auth().entra();
        return read(ENTRA, Entra.class, new Entra(env.configured(), env.tenantId(), env.clientId(), null));
    }

    public String entraSecret() {
        return entraFromEnvironment() ? properties.auth().entra().clientSecret() : open(ENTRA, entra().secret);
    }

    public Connection connection() {
        return read(CONNECTION, Connection.class, new Connection("stream", 2));
    }

    public Schedules schedules() {
        return read(JOBS, Schedules.class, new Schedules(ZoneId.systemDefault().getId(), Map.of()));
    }

    public Sessions sessions() {
        return read(SESSIONS, Sessions.class, new Sessions((int) Math.max(1, properties.auth().sessionMax().toHours()), 30, 5, 30, 15, ""));
    }

    public Limits limits() {
        return read(LIMITS, Limits.class, new Limits(hosts(properties.kubernetes().allowedServers()), hosts(properties.webhookHosts()), 14, 180, 400, 14, 24, 72, 15, 5, 7));
    }

    private static List<String> hosts(List<String> typed) {
        return typed.stream().map(String::trim).filter(h -> !h.isEmpty()).toList();
    }

    /** What each chart asks when nobody has saved another query. */
    public Map<String, String> usualQueries() {
        Map<String, String> out = new LinkedHashMap<>(Queries.DEFAULT);
        out.putAll(properties.prometheus().queries());
        return out;
    }

    public Map<String, String> queries() {
        Map<String, String> out = usualQueries();
        read(QUERIES, Map.class, Map.of()).forEach((id, query) -> out.put(String.valueOf(id), String.valueOf(query)));
        return out;
    }

    public Email email() {
        return read(EMAIL, Email.class, new Email(false, "", 587, "starttls", "", null, "", List.of()));
    }

    public Teams teams() {
        return read(TEAMS, Teams.class, new Teams(false, null, ""));
    }

    public Notices notices() {
        List<String> both = List.of(TEAMS, EMAIL);
        return read(NOTICES, Notices.class, new Notices("", Map.of("critical", both, "requests", both, "changes", List.of(TEAMS), "savings", List.of(TEAMS))));
    }

    public Requests requests() {
        return read(REQUESTS, Requests.class, new Requests(true, List.of()));
    }

    public Prices prices() {
        return read(PRICES, Prices.class, Prices.DEFAULT);
    }

    public boolean mayRequest(Person p) {
        Requests r = requests();
        return r.enabled && !p.service() && (r.who.isEmpty() || r.who.contains("user:" + p.id()) || p.groups().stream().anyMatch(g -> r.who.contains("group:" + g)));
    }

    public String seal(String id, String text) {
        return secrets.seal(text, "settings." + id);
    }

    public String open(String id, String sealed) {
        return sealed == null ? null : secrets.open(sealed, "settings." + id);
    }

    public boolean canStoreSecrets() {
        return secrets.ready();
    }

    /** After a key change the same secrets are encrypted again with the newest key. */
    public void useNewestKey() {
        GitHub g = gitHub();
        if (stale(g.secret)) {
            save(GITHUB, new GitHub(g.enabled, g.clientId, again(GITHUB, g.secret), g.organizations, g.role, g.subscription, g.url), "Key change");
        }
        Entra m = entra();
        if (stale(m.secret)) {
            save(ENTRA, new Entra(m.enabled, m.tenantId, m.clientId, again(ENTRA, m.secret)), "Key change");
        }
        Email e = email();
        if (stale(e.password)) {
            save(EMAIL, new Email(e.enabled, e.host, e.port, e.security, e.user, again(EMAIL, e.password), e.from, e.to), "Key change");
        }
        Teams t = teams();
        if (stale(t.webhook)) {
            save(TEAMS, new Teams(t.enabled, again(TEAMS, t.webhook), t.host), "Key change");
        }
    }

    private boolean stale(String sealed) {
        return sealed != null && !secrets.current(sealed);
    }

    private String again(String id, String sealed) {
        return seal(id, open(id, sealed));
    }
}
