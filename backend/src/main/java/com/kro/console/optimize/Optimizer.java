package com.kro.console.optimize;

import com.kro.console.access.AccessPolicy;
import com.kro.console.access.AccessStore;
import com.kro.console.access.Actor;
import com.kro.console.access.Person;
import com.kro.console.access.Target;
import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.K8s;
import com.kro.console.cluster.ResourceKind;
import com.kro.console.cluster.ResourceService;
import com.kro.console.notify.Message;
import com.kro.console.notify.Notifier;
import com.kro.console.support.ApiException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/** Makes the changes: when a person asks, and on its own where a policy says so. Watches each change and takes it back when it does harm. */
@Service
public class Optimizer {
    private static final Logger LOG = LoggerFactory.getLogger(Optimizer.class);
    private static final Duration WATCH = Duration.ofMinutes(15);
    private static final Duration GIVE_UP = Duration.ofDays(7); // how long a workload is left alone after a change was taken back
    private static final int AT_ONCE = 5; // workloads of one cluster that may be changing at the same time
    private static final String JOB = "optimizer";
    private static final Person SELF = new Person("system:optimizer", "KRO optimizer", "", "", "", List.of(), true, false, null);
    private static final Actor SYSTEM = new Actor(SELF, SELF, null, "Automatic policy");
    private final PolicyStore store;
    private final Analyzer analyzer;
    private final ResourceService resources;
    private final ClusterRegistry registry;
    private final AccessStore access;
    private final AccessPolicy policy;
    private final Notifier notifier;

    public Optimizer(PolicyStore store, Analyzer analyzer, ResourceService resources, ClusterRegistry registry, AccessStore access, AccessPolicy policy, Notifier notifier) {
        this.store = store;
        this.analyzer = analyzer;
        this.resources = resources;
        this.registry = registry;
        this.access = access;
        this.policy = policy;
        this.notifier = notifier;
    }

    // ---- the changes themselves ----

    private static Consumer<Map<String, Object>> resize(Map<String, Object> from, Map<String, Object> to) {
        return o -> {
            for (Map<String, Object> c : K8s.list(o, "spec", "template", "spec", "containers")) {
                String name = K8s.text(c, "name");
                if (to.containsKey(name)) {
                    if (!Size.of(c).same(Size.read(from.get(name)))) {
                        throw ApiException.conflict("Someone changed the size of " + K8s.name(o) + " in the meantime. Look at it again first.");
                    }
                    Size.read(to.get(name)).write(c);
                }
            }
        };
    }

    private static Consumer<Map<String, Object>> replicas(int from, int to) {
        return o -> {
            if (K8s.number(o, 1, "spec", "replicas") != from) {
                throw ApiException.conflict("Someone scaled " + K8s.name(o) + " in the meantime. Look at it again first.");
            }
            K8s.child(o, "spec").put("replicas", to);
        };
    }

    private static Map<String, Object> sizes(Workload w, java.util.function.Function<Workload.Part, Size> which) {
        Map<String, Object> out = new LinkedHashMap<>();
        w.parts().stream().filter(p -> !p.next().same(p.now())).forEach(p -> {
            Size s = which.apply(p);
            out.put(p.name(), Map.of("cpu", s.cpu(), "memory", s.memory(), "cpuLimit", s.cpuLimit(), "memoryLimit", s.memoryLimit()));
        });
        return out;
    }

    private Run run(Workload w, String type, Map<String, Object> before, Map<String, Object> after, double saving, String state, boolean automatic, String by, String note) {
        return new Run(UUID.randomUUID().toString(), w.cluster(), w.ns(), w.key(), w.kind(), w.name(), type, before, after, saving, state, automatic, by, note, Instant.now(), state.equals(Run.CHECKING) ? Instant.now().plus(WATCH) : null);
    }

    /** Applies the current recommendation because a person asked for it. */
    public Run apply(Actor a, String cluster, String key, String ns, String name) {
        Workload w = analyzer.of(cluster).workloads().stream().filter(x -> x.key().equals(key) && x.ns().equals(ns) && x.name().equals(name) && x.advice() != null).findFirst()
                .orElseThrow(() -> ApiException.conflict("There is nothing to change on " + name + " any more."));
        Run r;
        if (w.advice().equals(Run.IDLE)) {
            r = run(w, Run.IDLE, PolicyStore.replicas(w.replicas()), PolicyStore.replicas(0), w.saving(), Run.KEPT, false, a.person().name(), null);
            resources.adjust(a, cluster, key, ns, name, "scale", "scale " + w.kind().toLowerCase() + " to zero", "Scaled an unused " + w.kind().toLowerCase() + " to zero", replicas(w.replicas(), 0));
        } else {
            r = run(w, Run.REQUESTS, sizes(w, Workload.Part::now), sizes(w, Workload.Part::next), w.saving(), Run.CHECKING, false, a.person().name(), null);
            resources.adjust(a, cluster, key, ns, name, "edit", "right-size " + w.kind().toLowerCase(), "Right-sized " + w.kind().toLowerCase(), resize(r.before(), r.after()));
        }
        store.add(r);
        analyzer.forget();
        return r;
    }

    /** Puts back what was there before. */
    public void undo(Actor a, Run r) {
        if (!List.of(Run.CHECKING, Run.KEPT).contains(r.state())) {
            throw ApiException.conflict("This change is not in place any more.");
        }
        boolean scale = r.type().equals(Run.IDLE);
        resources.adjust(a, r.cluster(), r.key(), r.ns(), r.name(), scale ? "scale" : "edit", "undo an optimization", "Undid an optimization", back(r));
        store.move(r, Run.UNDONE, "Undone by " + a.person().name());
        analyzer.forget();
    }

    private static Consumer<Map<String, Object>> back(Run r) {
        return r.type().equals(Run.IDLE) ? replicas(K8s.number(r.after(), 0, "replicas"), K8s.number(r.before(), 1, "replicas")) : resize(r.after(), r.before());
    }

    // ---- on its own ----

    @Scheduled(fixedDelay = 60_000, initialDelay = 45_000)
    void work() {
        if (!store.lease(JOB, Duration.ofMinutes(10))) {
            return;
        }
        try {
            round();
        } finally {
            store.release(JOB);
        }
    }

    /** One round over all clusters that have something to do. */
    public void round() {
        List<Policy> policies = store.policies();
        List<Run> open = store.open();
        for (ClusterStore.Cluster c : registry.clusters()) {
            boolean automatic = policies.stream().anyMatch(p -> p.cluster().equals(c.id()) && p.rules().automatic());
            List<Run> here = open.stream().filter(r -> r.cluster().equals(c.id())).toList();
            if (!automatic && here.isEmpty()) {
                continue;
            }
            try {
                List<String> news = new ArrayList<>();
                here.stream().filter(r -> r.state().equals(Run.CHECKING)).forEach(r -> check(r, news));
                sleepAndWake(c, policies, here.stream().filter(r -> r.state().equals(Run.ASLEEP)).toList());
                if (automatic) {
                    improve(c, policies, news);
                }
                if (!news.isEmpty()) {
                    notifier.send(Notifier.SAVINGS, new Message(news.size() + (news.size() == 1 ? " optimization on " : " optimizations on ") + c.id(), String.join("\n", news), Map.of("Cluster", c.id()), "/optimize/changes"));
                }
            } catch (RuntimeException e) {
                LOG.warn("Could not optimize {}: {}", c.id(), e.getMessage());
            }
        }
        store.forgetOld();
    }

    private static String where(String ns, String name) {
        return ns + "/" + name;
    }

    // ---- watching ----

    private void check(Run r, List<String> news) {
        ClusterGateway g = registry.gateway(r.cluster());
        ResourceKind kind = g.builtIn(r.key());
        Map<String, Object> w = g.get(kind, r.ns(), r.name()).orElse(null);
        if (w == null) {
            store.move(r, Run.KEPT, "The workload was deleted since.");
            return;
        }
        String harm = harm(r, g, w);
        if (harm == null && r.checkUntil() != null && Instant.now().isBefore(r.checkUntil())) {
            return;
        }
        if (harm == null) {
            harm = K8s.tone(kind, w) == K8s.Tone.ok || K8s.desired(w) == 0 ? null : "Not all pods were ready after " + WATCH.toMinutes() + " minutes.";
        }
        if (harm == null) {
            store.move(r, Run.KEPT, r.note());
            return;
        }
        if (!r.automatic()) { // a person made this change, so a person decides
            store.move(r, Run.KEPT, "Look at this one. " + harm);
            news.add(where(r.ns(), r.name()) + ": " + harm + " Undo is on the Changes page.");
            return;
        }
        try {
            resources.adjustByPolicy(SYSTEM, r.cluster(), r.key(), r.ns(), r.name(), "Undid an optimization", harm, back(r));
            store.move(r, Run.UNDONE, "Taken back. " + harm);
            news.add(where(r.ns(), r.name()) + ": taken back. " + harm);
        } catch (RuntimeException e) {
            store.move(r, Run.FAILED, harm + " It could not be taken back: " + e.getMessage());
            news.add(where(r.ns(), r.name()) + ": " + harm + " It could not be taken back, so please look at it.");
        }
        analyzer.forget();
    }

    /** Trouble that is clear before the time is over: a pod made by this change crashes or runs out of memory. */
    private static String harm(Run r, ClusterGateway g, Map<String, Object> w) {
        for (Map<String, Object> pod : Analyzer.list(g, "pods")) {
            if (!K8s.namespace(pod).equals(r.ns()) || !Analyzer.owner(pod).equals(r.kind() + "/" + r.name()) || K8s.created(pod).plusSeconds(1).isBefore(r.at().minusSeconds(1))) {
                continue;
            }
            for (Map<String, Object> s : K8s.list(pod, "status", "containerStatuses")) {
                if ("OOMKilled".equals(K8s.text(s, "lastState", "terminated", "reason")) || "OOMKilled".equals(K8s.text(s, "state", "terminated", "reason"))) {
                    return "A pod ran out of memory.";
                }
                if ("CrashLoopBackOff".equals(K8s.text(s, "state", "waiting", "reason"))) {
                    return "A pod keeps crashing.";
                }
            }
        }
        return null;
    }

    // ---- sleeping ----

    private void sleepAndWake(ClusterStore.Cluster c, List<Policy> policies, List<Run> asleep) {
        Instant now = Instant.now();
        List<String> seen = new ArrayList<>();
        ClusterGateway g = registry.gateway(c.id());
        for (String key : List.of("deployments", "statefulsets")) {
            for (Map<String, Object> w : Analyzer.list(g, key)) {
                String ns = K8s.namespace(w);
                String kind = K8s.text(w, "kind");
                String name = K8s.name(w);
                Analyzer.Rules r = Analyzer.rules(policies, c.id(), ns, kind, name);
                boolean night = r.rules().automatic() && r.rules().sleep() != null && !r.rules().sleep().covers(now);
                boolean marked = !K8s.text(w, "metadata", "annotations", Analyzer.AWAKE).isEmpty();
                int replicas = K8s.number(w, 1, "spec", "replicas");
                try {
                    if (night && !marked && replicas > 0) {
                        sleep(c, r, key, w, replicas);
                    } else if (!night && marked) {
                        wake(c.id(), key, w, asleep);
                    }
                } catch (RuntimeException e) {
                    LOG.warn("Could not change {} on {}: {}", where(ns, name), c.id(), e.getMessage());
                }
                seen.add(key + "/" + where(ns, name));
            }
        }
        asleep.stream().filter(r -> !seen.contains(r.key() + "/" + where(r.ns(), r.name()))).forEach(r -> store.move(r, Run.AWAKE, "The workload was deleted while it slept."));
    }

    private void sleep(ClusterStore.Cluster c, Analyzer.Rules r, String key, Map<String, Object> w, int replicas) {
        String ns = K8s.namespace(w);
        Workload known = analyzer.of(c.id()).workloads().stream().filter(x -> x.key().equals(key) && x.ns().equals(ns) && x.name().equals(K8s.name(w))).findFirst().orElse(null);
        if (known == null || known.blocked() != null || !mayAct(c, r.policy(), "scale", known)) {
            return;
        }
        resources.adjustByPolicy(SYSTEM, c.id(), key, ns, K8s.name(w), "Put " + known.kind().toLowerCase() + " to sleep", because(r.policy()), replicas(replicas, 0).andThen(o ->
                K8s.child(K8s.child(o, "metadata"), "annotations").put(Analyzer.AWAKE, String.valueOf(replicas))));
        store.add(run(known, Run.SLEEP, PolicyStore.replicas(replicas), PolicyStore.replicas(0), 0, Run.ASLEEP, true, r.policy().ownerName(), null));
        analyzer.forget();
    }

    /** Never refused: whatever was put to sleep must come back, also when the policy or its owner is gone. */
    private void wake(String cluster, String key, Map<String, Object> w, List<Run> asleep) {
        int before = Analyzer.replicasBefore(w);
        resources.adjustByPolicy(SYSTEM, cluster, key, K8s.namespace(w), K8s.name(w), "Woke " + K8s.text(w, "kind").toLowerCase(), "Back to " + before + " replicas, unless somebody scaled it in between.", o -> {
            if (K8s.number(o, 1, "spec", "replicas") == 0) {
                K8s.child(o, "spec").put("replicas", before);
            }
            K8s.child(K8s.child(o, "metadata"), "annotations").remove(Analyzer.AWAKE);
        });
        asleep.stream().filter(r -> r.key().equals(key) && r.ns().equals(K8s.namespace(w)) && r.name().equals(K8s.name(w))).forEach(r -> store.move(r, Run.AWAKE, null));
        analyzer.forget();
    }

    /** Before a cluster is disconnected, because afterwards nobody would wake it. */
    public void wakeAll(String cluster) {
        List<Run> asleep = store.open().stream().filter(r -> r.cluster().equals(cluster) && r.state().equals(Run.ASLEEP)).toList();
        if (asleep.isEmpty()) {
            return;
        }
        ClusterGateway g = registry.gateway(cluster);
        for (String key : List.of("deployments", "statefulsets")) {
            Analyzer.list(g, key).stream().filter(w -> !K8s.text(w, "metadata", "annotations", Analyzer.AWAKE).isEmpty()).forEach(w -> wake(cluster, key, w, asleep));
        }
    }

    // ---- improving ----

    private static String because(Policy p) {
        return "Policy for " + p.describe() + " by " + p.ownerName();
    }

    /** False when nothing happens any more, because the owner of the policy lost their access. */
    public boolean ownerMay(Policy p) {
        Target t = p.target(registry.cluster(p.cluster()).subscription());
        return access.person(p.owner()).filter(o -> policy.can(o, "edit", "workloads", t) && policy.can(o, "scale", "workloads", t)).isPresent();
    }

    /** A policy never does more than the person who saved it may do now. */
    private boolean mayAct(ClusterStore.Cluster c, Policy p, String verb, Workload w) {
        return access.person(p.owner()).filter(o -> policy.can(o, verb, "workloads", new Target(c.subscription(), c.id(), w.ns(), w.kind(), w.name(), ""))).isPresent();
    }

    private void improve(ClusterStore.Cluster c, List<Policy> policies, List<String> news) {
        List<Run> past = store.runsOf(c.id(), GIVE_UP);
        int room = AT_ONCE - (int) past.stream().filter(r -> r.state().equals(Run.CHECKING)).count();
        for (Workload w : analyzer.of(c.id()).workloads()) {
            if (room <= 0) {
                return;
            }
            Policy p = policies.stream().filter(x -> x.id().equals(w.policy())).findFirst().orElse(null);
            if (p == null || !p.rules().automatic() || w.advice() == null || waiting(w, p.rules(), past) != null) {
                continue;
            }
            boolean idle = w.advice().equals(Run.IDLE);
            if (idle ? !p.rules().idle() : !p.rules().requests()) {
                continue;
            }
            if (!mayAct(c, p, idle ? "scale" : "edit", w)) {
                continue;
            }
            Workload step = idle ? w : step(w, p.rules());
            Run r = idle ? run(w, Run.IDLE, PolicyStore.replicas(w.replicas()), PolicyStore.replicas(0), w.saving(), Run.KEPT, true, p.ownerName(), null)
                    : run(step, Run.REQUESTS, sizes(step, Workload.Part::now), sizes(step, Workload.Part::next), step.saving(), Run.CHECKING, true, p.ownerName(), null);
            if (r.after().isEmpty()) {
                continue;
            }
            try {
                resources.adjustByPolicy(SYSTEM, c.id(), w.key(), w.ns(), w.name(), idle ? "Scaled an unused deployment to zero" : "Right-sized " + w.kind().toLowerCase(), because(p), idle ? replicas(w.replicas(), 0) : resize(r.before(), r.after()));
                store.add(r);
                news.add(where(w.ns(), w.name()) + ": " + (idle ? "unused, scaled to zero" : step.parts().stream().filter(x -> !x.next().same(x.now())).map(x -> x.now().describe() + " to " + x.next().describe()).reduce((x, y) -> x + "; " + y).orElse("")));
                room--;
            } catch (RuntimeException e) {
                LOG.warn("Could not optimize {} on {}: {}", where(w.ns(), w.name()), c.id(), e.getMessage());
                store.add(new Run(r.id(), r.cluster(), r.ns(), r.key(), r.kind(), r.name(), r.type(), r.before(), r.after(), 0, Run.FAILED, true, r.by(), String.valueOf(e.getMessage()).lines().findFirst().map(x -> x.length() > 480 ? x.substring(0, 480) : x).orElse(""), r.at(), null));
            }
            analyzer.forget();
        }
    }

    /** Why an automatic change has to wait, or null when it may happen now. */
    public String waiting(Workload w, Policy.Rules rules, List<Run> past) {
        if (w.blocked() != null) {
            return w.blocked();
        }
        if (w.key().equals("statefulsets") && !rules.stateful()) {
            return "The policy leaves stateful sets alone.";
        }
        if (w.hours() < Analyzer.HOURS_TO_AUTOMATE && w.parts().stream().noneMatch(Workload.Part::killed)) {
            return "Measured for " + w.hours() + " of the " + Analyzer.HOURS_TO_AUTOMATE + " hours an automatic change needs.";
        }
        if (!w.healthy() && w.parts().stream().noneMatch(Workload.Part::killed)) {
            return "Not all of its pods are ready.";
        }
        List<Run> own = past.stream().filter(r -> r.about(w) && !r.type().equals(Run.SLEEP)).toList();
        if (own.stream().anyMatch(r -> r.state().equals(Run.UNDONE) || r.state().equals(Run.FAILED))) {
            return "A change was taken back or failed in the last 7 days.";
        }
        if (own.stream().anyMatch(r -> r.at().isAfter(Instant.now().minus(Duration.ofHours(rules.cooldownHours()))) || r.state().equals(Run.CHECKING))) {
            return "It was changed less than " + rules.cooldownHours() + " hours ago.";
        }
        return rules.window() == null || rules.window().covers(Instant.now()) ? null : "Waiting for the hours in which changes are allowed.";
    }

    /** Goes down in steps, and at most doubles. */
    static Workload step(Workload w, Policy.Rules rules) {
        double least = 1 - rules.maxStep() / 100d;
        List<Workload.Part> parts = w.parts().stream().map(p -> {
            double cpu = bounded(p.now().cpu(), p.next().cpu(), least);
            double memory = bounded(p.now().memory(), p.next().memory(), least);
            Size next = new Size(cpu, memory, p.next().cpuLimit() == 0 ? 0 : Math.max(p.now().cpuLimit(), cpu), p.next().memoryLimit() == 0 ? 0 : Math.max(p.now().memoryLimit(), memory));
            return new Workload.Part(p.name(), p.now(), p.cpuPeak(), p.memoryPeak(), p.killed(), next);
        }).toList();
        double all = w.parts().stream().mapToDouble(p -> Prices.DEFAULT.of(p.now().cpu() - p.next().cpu(), p.now().memory() - p.next().memory(), 0)).sum();
        double some = parts.stream().mapToDouble(p -> Prices.DEFAULT.of(p.now().cpu() - p.next().cpu(), p.now().memory() - p.next().memory(), 0)).sum();
        double saving = Math.abs(all) < 1e-9 ? 0 : w.saving() * some / all;
        return new Workload(w.cluster(), w.key(), w.kind(), w.ns(), w.name(), w.replicas(), w.cost(), w.wasted(), parts, w.hours(), w.advice(), saving, w.notes(), w.blocked(), w.policy(), w.mode(), w.asleep(), w.healthy());
    }

    private static double bounded(double now, double next, double least) {
        return now == 0 ? next : Math.clamp(next, Math.ceil(now * least), now * 2);
    }

    /** Saved by changes that are in place, per month. Only the latest state of each workload counts. */
    public static double saved(List<Run> runs) {
        return runs.stream().filter(r -> List.of(Run.CHECKING, Run.KEPT).contains(r.state()) && Objects.nonNull(r.type()) && !r.type().equals(Run.SLEEP)).mapToDouble(Run::saving).sum();
    }
}
