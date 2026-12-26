package com.kro.console.optimize;

import com.kro.console.cluster.K8s;
import java.util.Locale;
import java.util.Map;

/** Requests and limits of a container: CPU in millicores, memory in MiB. 0 means not set. */
public record Size(double cpu, double memory, double cpuLimit, double memoryLimit) {
    static Size of(Map<String, Object> container) {
        double cpuLimit = K8s.cpu(K8s.at(container, "resources", "limits", "cpu"));
        double memoryLimit = K8s.memory(K8s.at(container, "resources", "limits", "memory"));
        double cpu = K8s.cpu(K8s.at(container, "resources", "requests", "cpu"));
        double memory = K8s.memory(K8s.at(container, "resources", "requests", "memory"));
        return new Size(cpu == 0 ? cpuLimit : cpu, memory == 0 ? memoryLimit : memory, cpuLimit, memoryLimit); // Kubernetes fills a missing request from the limit
    }

    static Size read(Object stored) {
        return new Size(number(stored, "cpu"), number(stored, "memory"), number(stored, "cpuLimit"), number(stored, "memoryLimit"));
    }

    private static double number(Object stored, String key) {
        return K8s.at(stored, key) instanceof Number n ? n.doubleValue() : 0;
    }

    boolean same(Size other) {
        return near(cpu, other.cpu) && near(memory, other.memory) && near(cpuLimit, other.cpuLimit) && near(memoryLimit, other.memoryLimit);
    }

    private static boolean near(double a, double b) {
        return Math.abs(a - b) < .5;
    }

    /** Writes only what differs, so untouched values keep the notation somebody chose. */
    void write(Map<String, Object> container) {
        Size now = of(container);
        Map<String, Object> resources = K8s.child(container, "resources");
        put(K8s.child(resources, "requests"), "cpu", now.cpu, cpu, "m");
        put(K8s.child(resources, "requests"), "memory", now.memory, memory, "Mi");
        put(K8s.child(resources, "limits"), "cpu", now.cpuLimit, cpuLimit, "m");
        put(K8s.child(resources, "limits"), "memory", now.memoryLimit, memoryLimit, "Mi");
        resources.values().removeIf(v -> v instanceof Map<?, ?> m && m.isEmpty());
    }

    private static void put(Map<String, Object> to, String key, double now, double next, String unit) {
        if (next <= 0) {
            to.remove(key);
        } else if (!near(now, next) || !to.containsKey(key)) {
            to.put(key, Math.round(next) + unit);
        }
    }

    String describe() {
        return String.format(Locale.ROOT, "%dm CPU, %d MiB", Math.round(cpu), Math.round(memory));
    }
}
