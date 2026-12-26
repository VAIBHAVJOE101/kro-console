package com.kro.console.notify;

import com.kro.console.access.Person;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.Json;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/** Queues messages in the database and delivers them in the background, so a slow Teams or mail server never slows a page down. */
@Service
public class Notifier {
    public static final String CRITICAL = "critical";
    public static final String WARNING = "warning";
    public static final String REQUESTS = "requests";
    public static final String CHANGES = "changes";
    public static final String SAVINGS = "savings";
    public static final List<String> EVENTS = List.of(CRITICAL, WARNING, REQUESTS, CHANGES, SAVINGS);
    private static final Logger LOG = LoggerFactory.getLogger(Notifier.class);
    private static final int TRIES = 6;
    private static final Duration CLAIM = Duration.ofMinutes(2); // longer than the slowest delivery
    private final JdbcClient db;
    private final SettingsStore settings;
    private final Channels channels;

    public Notifier(JdbcClient db, SettingsStore settings, Channels channels) {
        this.db = db;
        this.settings = settings;
        this.channels = channels;
    }

    private boolean on(String channel) {
        return channel.equals(SettingsStore.TEAMS) ? settings.teams().enabled() : settings.email().enabled();
    }

    public boolean wanted(String event) {
        return settings.notices().events().getOrDefault(event, List.of()).stream().anyMatch(this::on);
    }

    /** Sends to every channel that the settings name for this event. */
    public void send(String event, Message m) {
        settings.notices().events().getOrDefault(event, List.of()).stream().filter(this::on).forEach(c -> queue(c, m, null));
    }

    /** Tells one person by email. The invented sample people have no mailbox. */
    public void tell(Person p, Message m) {
        if (on(SettingsStore.EMAIL) && !p.sample() && p.mail() != null && p.mail().contains("@")) {
            queue(SettingsStore.EMAIL, m, p.mail());
        }
    }

    private void queue(String channel, Message m, String to) {
        Timestamp now = Timestamp.from(Instant.now());
        db.sql("insert into notification (id, channel, title, body, recipient, state, attempts, created_at, next_at) values (?, ?, ?, ?, ?, 'waiting', 0, ?, ?)")
                .param(UUID.randomUUID().toString()).param(channel).param(cut(m.title())).param(Json.write(m)).param(to).param(now).param(now).update();
    }

    private static String cut(String s) {
        return s.length() > 490 ? s.substring(0, 490) + "…" : s;
    }

    /** Sends right away and lets the caller see the failure. */
    public void test(String channel, Message m) throws Channels.Failed {
        deliver(channel, m, null);
    }

    private void deliver(String channel, Message m, String to) throws Channels.Failed {
        if (channel.equals(SettingsStore.TEAMS)) {
            channels.teams(m);
        } else {
            channels.email(m, to);
        }
    }

    private record Due(String id, String channel, String body, String to, int attempts) {}

    @Scheduled(fixedDelay = 3000, initialDelay = 5000)
    void deliverWaiting() {
        Instant now = Instant.now();
        List<Due> due = db.sql("select id, channel, body, recipient, attempts from notification where state = 'waiting' and next_at <= ? order by created_at limit 20").param(Timestamp.from(now))
                .query((r, i) -> new Due(r.getString(1), r.getString(2), r.getString(3), r.getString(4), r.getInt(5))).list();
        for (Due d : due) {
            // Only one backend can move the counter on, and that one sends. If it stops halfway, the message is due again later.
            int claimed = db.sql("update notification set attempts = attempts + 1, next_at = ? where id = ? and attempts = ? and state = 'waiting'")
                    .param(Timestamp.from(Instant.now().plus(CLAIM))).param(d.id).param(d.attempts).update();
            if (claimed == 1) {
                attempt(d);
            }
        }
    }

    private void attempt(Due d) {
        try {
            deliver(d.channel, Json.read(d.body, Message.class), d.to);
            db.sql("update notification set state = 'sent', problem = null where id = ?").param(d.id).update();
        } catch (Channels.Failed | RuntimeException e) {
            String problem = e instanceof Channels.Failed ? e.getMessage() : "Unexpected error. The backend log has the details.";
            boolean last = d.attempts + 1 >= TRIES;
            LOG.warn("Could not deliver a notification to {}{}: {}", d.channel, last ? ", giving up" : "", e.getMessage());
            db.sql("update notification set state = ?, problem = ?, next_at = ? where id = ?").param(last ? "failed" : "waiting").param(cut(problem))
                    .param(Timestamp.from(Instant.now().plusSeconds(20L << (2 * d.attempts)))).param(d.id).update();
        }
    }

    public record Delivery(String id, String channel, String title, String state, String problem, Instant at) {}

    public List<Delivery> recent() {
        return db.sql("select id, channel, title, state, problem, created_at from notification order by created_at desc limit 20")
                .query((r, i) -> new Delivery(r.getString(1), r.getString(2), r.getString(3), r.getString(4), r.getString(5), r.getTimestamp(6).toInstant())).list();
    }

    @Scheduled(fixedDelay = 3_600_000, initialDelay = 60_000)
    void forgetOld() {
        db.sql("delete from notification where state <> 'waiting' and created_at < ?").param(Timestamp.from(Instant.now().minus(Duration.ofDays(14)))).update();
    }
}
