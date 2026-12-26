package com.kro.console.jobs;

import com.kro.console.notify.AlertWatch;
import com.kro.console.notify.Notifier;
import com.kro.console.optimize.BudgetWatch;
import com.kro.console.optimize.Optimizer;
import com.kro.console.optimize.UsageSampler;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.ApiException;
import jakarta.annotation.PreDestroy;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.support.CronExpression;
import org.springframework.stereotype.Component;

/**
 * Everything the backend does on its own, on the schedules of the Settings page. A change applies within seconds.
 * Every backend runs every job. Each job makes sure itself that nothing happens twice.
 */
@Component
public class Jobs {
    private static final Logger LOG = LoggerFactory.getLogger(Jobs.class);
    private static final Pattern INTERVAL = Pattern.compile("(\\d{1,6})([smhd])");
    private static final Duration SHORTEST = Duration.ofSeconds(10);
    private static final Duration LONGEST = Duration.ofDays(31);
    private static final Duration NOTE = Duration.ofSeconds(30); // frequent jobs do not write down every run
    private final SettingsStore settings;
    private final JdbcClient db;
    private final List<Job> jobs;
    private final Map<String, State> states = new HashMap<>();
    private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();
    private final Instant started = Instant.now();
    private volatile boolean closing;
    private boolean failing;

    /** usual is the schedule until somebody saves another one. first is how long after the start an interval begins. */
    private record Job(String id, String usual, Duration shortest, Duration first, boolean canStop, Runnable work) {}

    private static final class State {
        private String schedule = "";
        private Instant since; // when this schedule was first seen
        private Instant began;
        private Instant ended;
        private Instant noted;
        private boolean failed;
        private boolean running;
    }

    /** next is empty while the job is off. The last run may have been in another backend. */
    public record View(String id, boolean on, String when, String usual, boolean canStop, Instant next, Instant last, Long tookMillis, String problem) {}

    public Jobs(SettingsStore settings, JdbcClient db, UsageSampler sampler, Optimizer optimizer, BudgetWatch budgets, AlertWatch alerts, Notifier notifier) {
        this.settings = settings;
        this.db = db;
        jobs = List.of(
                new Job("measure", "2m", SHORTEST, Duration.ofSeconds(8), true, sampler::sampleAll),
                new Job("optimize", "1m", SHORTEST, Duration.ofSeconds(45), true, optimizer::work),
                new Job("alerts", "30s", SHORTEST, Duration.ofSeconds(20), true, alerts::look),
                new Job("budgets", "1h", SHORTEST, Duration.ofMinutes(2), true, budgets::look),
                new Job("messages", "3s", Duration.ofSeconds(1), Duration.ofSeconds(5), false, notifier::deliverWaiting),
                new Job("cleanup", "6h", SHORTEST, Duration.ofSeconds(90), false, () -> {
                    sampler.forgetOld();
                    optimizer.forgetOld();
                    notifier.forgetOld();
                }));
        jobs.forEach(j -> states.put(j.id, new State()));
    }

    private SettingsStore.Schedule schedule(Job j) {
        SettingsStore.Schedule saved = settings.schedules().jobs().get(j.id);
        return saved == null ? new SettingsStore.Schedule(true, j.usual) : new SettingsStore.Schedule(saved.on() || !j.canStop, saved.when());
    }

    private static Duration interval(String when) {
        Matcher m = INTERVAL.matcher(when);
        if (!m.matches()) {
            return null;
        }
        long n = Long.parseLong(m.group(1));
        return switch (m.group(2)) {
            case "s" -> Duration.ofSeconds(n);
            case "m" -> Duration.ofMinutes(n);
            case "h" -> Duration.ofHours(n);
            default -> Duration.ofDays(n);
        };
    }

    private static CronExpression cron(String when) {
        return CronExpression.parse("0 " + when); // Spring wants seconds first, everybody else writes five fields
    }

    /** Null while the job is off. */
    private Instant next(Job j, State s) {
        SettingsStore.Schedule now = schedule(j);
        String zone = settings.schedules().zone();
        String key = now.on() + " " + now.when() + " " + zone;
        if (!key.equals(s.schedule)) {
            s.since = s.schedule.isEmpty() ? started : Instant.now();
            s.schedule = key;
        }
        if (!now.on()) {
            return null;
        }
        Duration every = interval(now.when());
        if (every != null) {
            return s.ended == null ? started.plus(j.first) : s.ended.plus(every);
        }
        Instant from = s.began == null || s.began.isBefore(s.since) ? s.since : s.began;
        ZonedDateTime at = cron(now.when()).next(from.atZone(ZoneId.of(zone)));
        return at == null ? null : at.toInstant();
    }

    @Scheduled(fixedDelay = 1000, initialDelay = 1000)
    void tick() {
        try {
            for (Job j : jobs) {
                State s = states.get(j.id);
                synchronized (s) {
                    Instant next = next(j, s);
                    if (next != null && !next.isAfter(Instant.now())) {
                        begin(j, s);
                    }
                }
            }
            failing = false;
        } catch (RuntimeException e) { // most likely the database is away
            if (!failing) {
                LOG.warn("Schedules cannot be read, trying again: {}", e.getMessage());
            }
            failing = true;
        }
    }

    private boolean begin(Job j, State s) {
        if (s.running || closing) {
            return false;
        }
        s.running = true;
        s.began = Instant.now();
        workers.execute(() -> run(j, s));
        return true;
    }

    private void run(Job j, State s) {
        String problem = null;
        try {
            j.work.run();
        } catch (RuntimeException e) {
            LOG.warn("The job {} failed", j.id, e);
            problem = Objects.requireNonNullElse(e.getMessage(), e.getClass().getSimpleName());
        }
        synchronized (s) {
            s.ended = Instant.now();
            s.running = false;
            if (s.noted == null || s.failed != (problem != null) || s.noted.plus(NOTE).isBefore(s.ended)) {
                s.noted = s.ended;
                s.failed = problem != null;
                note(j.id, s.began, Duration.between(s.began, s.ended).toMillis(), problem);
            }
        }
    }

    private void note(String id, Instant began, long took, String problem) {
        String text = problem != null && problem.length() > 490 ? problem.substring(0, 490) + "…" : problem;
        try {
            db.sql("insert into job_run (id, began_at, took_ms) values (?, ?, 0) on conflict do nothing").params(id, Timestamp.from(began)).update();
            db.sql("update job_run set began_at = ?, took_ms = ?, problem = ? where id = ?").param(Timestamp.from(began)).param(took).param(text).param(id).update();
        } catch (RuntimeException e) {
            LOG.debug("The run of {} was not recorded: {}", id, e.getMessage());
        }
    }

    /** Runs a job now, in this backend, also while it is off. */
    public void runNow(String id) {
        Job j = job(id);
        State s = states.get(id);
        synchronized (s) {
            if (!begin(j, s)) {
                throw ApiException.conflict("This job is running already.");
            }
            s.noted = null; // whoever pressed the button wants to see this run
        }
    }

    private Job job(String id) {
        return jobs.stream().filter(j -> j.id.equals(id)).findFirst().orElseThrow(() -> ApiException.notFound("There is no job called " + id + "."));
    }

    private record Ran(Instant at, long took, String problem) {}

    public List<View> view() {
        Map<String, Ran> ran = new HashMap<>();
        db.sql("select id, began_at, took_ms, problem from job_run").query(r -> {
            ran.put(r.getString(1), new Ran(r.getTimestamp(2).toInstant(), r.getLong(3), r.getString(4)));
        });
        return jobs.stream().map(j -> {
            SettingsStore.Schedule now = schedule(j);
            Ran last = ran.get(j.id);
            State s = states.get(j.id);
            synchronized (s) {
                return new View(j.id, now.on(), now.when(), j.usual, j.canStop, next(j, s), last == null ? null : last.at, last == null ? null : last.took, last == null ? null : last.problem);
            }
        }).toList();
    }

    /** Refuses what could never run or would keep the backend busy. Returns the schedules as they are stored. */
    public SettingsStore.Schedules check(SettingsStore.Schedules typed) {
        ZoneId zone;
        try {
            zone = ZoneId.of(typed.zone());
        } catch (RuntimeException e) {
            throw ApiException.badRequest("There is no time zone called " + typed.zone() + ".");
        }
        Map<String, SettingsStore.Schedule> out = new HashMap<>();
        typed.jobs().forEach((id, s) -> {
            Job j = job(id);
            String when = s == null || s.when() == null ? "" : s.when().trim().replaceAll("\\s+", " ");
            if (!s.on() && !j.canStop) {
                throw ApiException.badRequest("This job cannot be switched off.");
            }
            Duration every = interval(when);
            if (every != null) {
                if (every.compareTo(j.shortest) < 0 || every.compareTo(LONGEST) > 0) {
                    throw ApiException.badRequest("Choose an interval from " + j.shortest.toSeconds() + " seconds to 31 days.");
                }
            } else {
                try {
                    if (when.split(" ").length != 5 || cron(when).next(ZonedDateTime.now(zone)) == null) {
                        throw new IllegalArgumentException();
                    }
                } catch (IllegalArgumentException e) {
                    throw ApiException.badRequest("“" + when + "” is not a schedule. Use five cron fields, such as 0 2 * * * for every night at 2.");
                }
            }
            out.put(id, new SettingsStore.Schedule(s.on(), when));
        });
        return new SettingsStore.Schedules(zone.getId(), out);
    }

    @PreDestroy
    void close() throws InterruptedException {
        closing = true;
        workers.shutdown();
        workers.awaitTermination(20, TimeUnit.SECONDS);
    }
}
