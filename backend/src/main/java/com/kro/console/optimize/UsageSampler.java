package com.kro.console.optimize;

import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.cluster.K8s;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import com.kro.console.settings.SettingsStore;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Measures every connected cluster all the time, so that recommendations rest on a week of data and not on one moment. */
@Component
public class UsageSampler {
    private final ClusterRegistry registry;
    private final UsageStore store;
    private final Analyzer analyzer;
    private final SettingsStore settings;

    UsageSampler(ClusterRegistry registry, UsageStore store, Analyzer analyzer, SettingsStore settings) {
        this.settings = settings;
        this.registry = registry;
        this.store = store;
        this.analyzer = analyzer;
    }

    public void sampleAll() {
        registry.clusters().parallelStream().forEach(c -> {
            try {
                sample(c);
            } catch (RuntimeException e) {
                LoggerFactory.getLogger(UsageSampler.class).debug("Could not measure {}: {}", c.id(), e.getMessage());
            }
        });
    }

    public void sample(ClusterStore.Cluster c) {
        ClusterGateway g = registry.gateway(c.id());
        if (c.source().equals(ClusterStore.SAMPLE) && store.empty(c.id())) {
            invent(c.id(), g);
        }
        Instant hour = Instant.now().truncatedTo(ChronoUnit.HOURS);
        Map<String, Map<String, ClusterGateway.Usage>> usage = g.containerUsage();
        Map<String, UsageStore.Measured> peaks = new HashMap<>();
        for (Map<String, Object> pod : Analyzer.list(g, "pods")) {
            String owner = Analyzer.owner(pod);
            Map<String, ClusterGateway.Usage> containers = usage.get(K8s.namespace(pod) + "/" + K8s.name(pod));
            if (containers == null || !owner.matches("(Deployment|StatefulSet|DaemonSet)/.*") || !"Running".equals(K8s.text(pod, "status", "phase"))) {
                continue;
            }
            String kind = owner.substring(0, owner.indexOf('/'));
            String name = owner.substring(owner.indexOf('/') + 1);
            containers.forEach((container, u) -> {
                if (u.cpu() > 0 || u.mem() > 0) {
                    peaks.merge(UsageStore.key(K8s.namespace(pod), kind, name, container), new UsageStore.Measured(K8s.namespace(pod), kind, name, container, hour, u.cpu(), u.mem()),
                            (a, b) -> new UsageStore.Measured(a.ns(), a.kind(), a.name(), a.container(), a.hour(), Math.max(a.cpu(), b.cpu()), Math.max(a.memory(), b.memory())));
                }
            });
        }
        store.save(c.id(), peaks.values());
        Analyzer.Analysis now = analyzer.of(c.id());
        if (now.nodes() > 0) {
            store.save(day(c.id(), LocalDate.now(), now, 1));
        }
    }

    private static UsageStore.Day day(String cluster, LocalDate day, Analyzer.Analysis a, double part) {
        double days = Prices.HOURS / 24;
        return new UsageStore.Day(cluster, day, a.nodes() / days * part, a.reserved() / days * part, a.used() / days * part);
    }

    /** Sample clusters come with a past, so nobody has to wait a day to try this. */
    private void invent(String cluster, ClusterGateway g) {
        List<UsageStore.Measured> past = new ArrayList<>();
        Map<String, Map<String, Object>> onePod = new HashMap<>();
        Analyzer.list(g, "pods").forEach(p -> onePod.putIfAbsent(K8s.namespace(p) + "/" + Analyzer.owner(p), p));
        onePod.forEach((key, pod) -> {
            String owner = Analyzer.owner(pod);
            if (!owner.matches("(Deployment|StatefulSet|DaemonSet)/.*") || K8s.podTone(pod) != K8s.Tone.ok) {
                return;
            }
            int hours = 96;
            List<double[]> cpu = g.objectSeries(false, K8s.namespace(pod), List.of(K8s.name(pod)), "cpu", Duration.ofHours(hours), hours + 1);
            List<double[]> memory = g.objectSeries(false, K8s.namespace(pod), List.of(K8s.name(pod)), "mem", Duration.ofHours(hours), hours + 1);
            for (int i = 0; i < hours; i++) {
                past.add(new UsageStore.Measured(K8s.namespace(pod), owner.substring(0, owner.indexOf('/')), owner.substring(owner.indexOf('/') + 1), K8s.text(pod, "spec", "containers", 0, "name"),
                        Instant.ofEpochMilli((long) cpu.get(i)[0]).truncatedTo(ChronoUnit.HOURS), cpu.get(i)[1], memory.get(i)[1]));
            }
        });
        store.save(cluster, past);
        analyzer.forget();
        Analyzer.Analysis now = analyzer.of(cluster);
        for (int i = 1; i < 30; i++) {
            store.save(day(cluster, LocalDate.now().minusDays(i), now, 1 + .06 * Math.sin(i * 1.7 + cluster.length()) - i * .006));
        }
    }

    public void forgetOld() {
        store.forgetOld(settings.limits().costDays());
    }
}
