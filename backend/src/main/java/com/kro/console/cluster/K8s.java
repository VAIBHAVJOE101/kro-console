package com.kro.console.cluster;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Reads Kubernetes objects held as plain maps, whatever their kind. */
public final class K8s {
    public enum Tone { ok, info, warn, bad, idle }

    private K8s() {}

    public static Object at(Object node, Object... path) {
        for (Object step : path) {
            if (node instanceof Map<?, ?> m) {
                node = m.get(step);
            } else if (node instanceof List<?> l && step instanceof Integer i) {
                node = i < l.size() ? l.get(i) : null;
            } else {
                return null;
            }
        }
        return node;
    }

    public static String text(Object node, Object... path) {
        Object v = at(node, path);
        return v == null ? "" : v.toString();
    }

    public static int number(Object node, int fallback, Object... path) {
        return at(node, path) instanceof Number n ? n.intValue() : fallback;
    }

    public static boolean flag(Object node, Object... path) {
        return Boolean.TRUE.equals(at(node, path));
    }

    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> list(Object node, Object... path) {
        return at(node, path) instanceof List<?> l ? (List<Map<String, Object>>) l : List.of();
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> map(Object node, Object... path) {
        return at(node, path) instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.of();
    }

    /** The map under a key, created when missing. */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> child(Map<String, Object> parent, String key) {
        return (Map<String, Object>) parent.compute(key, (k, v) -> v instanceof Map ? v : new LinkedHashMap<String, Object>());
    }

    @SuppressWarnings("unchecked")
    public static <T> T copy(T value) {
        if (value instanceof Map<?, ?> m) {
            Map<Object, Object> out = new LinkedHashMap<>();
            m.forEach((k, v) -> out.put(k, copy(v)));
            return (T) out;
        }
        if (value instanceof List<?> l) {
            List<Object> out = new ArrayList<>(l.size());
            l.forEach(v -> out.add(copy(v)));
            return (T) out;
        }
        return value;
    }

    public static String name(Object o) {
        return text(o, "metadata", "name");
    }

    public static String namespace(Object o) {
        return text(o, "metadata", "namespace");
    }

    public static String uid(Object o) {
        return text(o, "metadata", "uid");
    }

    public static Instant created(Object o) {
        String t = text(o, "metadata", "creationTimestamp");
        return t.isEmpty() ? Instant.EPOCH : Instant.parse(t);
    }

    /** Name of the workload behind a pod, looking through the replica set. */
    public static String ownerName(Object pod) {
        Map<String, Object> ref = map(pod, "metadata", "ownerReferences", 0);
        String name = text(ref, "name");
        return "ReplicaSet".equals(ref.get("kind")) ? name.replaceFirst("-[a-z0-9]{6,10}$", "") : name;
    }

    public static Map<String, Object> condition(Object o, String type) {
        return list(o, "status", "conditions").stream().filter(c -> type.equals(c.get("type"))).findFirst().orElse(Map.of());
    }

    public static boolean ready(Object o) {
        return "True".equals(condition(o, "Ready").get("status"));
    }

    public static int desired(Map<String, Object> workload) {
        return "DaemonSet".equals(workload.get("kind")) ? number(workload, 0, "status", "desiredNumberScheduled") : number(workload, 1, "spec", "replicas");
    }

    public static int readyReplicas(Map<String, Object> workload) {
        return number(workload, 0, "status", "DaemonSet".equals(workload.get("kind")) ? "numberReady" : "readyReplicas");
    }

    public static Tone tone(ResourceKind kind, Map<String, Object> o) {
        return switch (kind.kind()) {
            case "Pod" -> podTone(o);
            case "Deployment", "StatefulSet", "DaemonSet" -> {
                int want = desired(o), have = readyReplicas(o);
                yield want == 0 ? Tone.idle : have >= want ? Tone.ok : have == 0 ? Tone.bad : Tone.warn;
            }
            case "Job" -> number(o, 0, "status", "succeeded") > 0 ? Tone.ok : number(o, 0, "status", "failed") > 0 ? Tone.bad : Tone.info;
            case "CronJob" -> flag(o, "spec", "suspend") ? Tone.idle : Tone.ok;
            case "Node" -> !ready(o) ? Tone.bad : flag(o, "spec", "unschedulable") ? Tone.warn : Tone.ok;
            default -> Tone.ok;
        };
    }

    public static Tone podTone(Object pod) {
        if (at(pod, "metadata", "deletionTimestamp") != null) {
            return Tone.idle;
        }
        String waiting = waitingReason(pod);
        if (!waiting.isEmpty()) {
            return waiting.equals("ContainerCreating") || waiting.equals("PodInitializing") ? Tone.info : Tone.bad;
        }
        return switch (text(pod, "status", "phase")) {
            case "Running" -> Tone.ok;
            case "Pending" -> Tone.warn;
            case "Failed" -> Tone.bad;
            default -> Tone.idle;
        };
    }

    public static String waitingReason(Object pod) {
        return list(pod, "status", "containerStatuses").stream().map(s -> text(s, "state", "waiting", "reason"))
                .filter(r -> !r.isEmpty()).findFirst().orElse("");
    }

    /** CPU quantity in millicores. */
    public static double cpu(Object quantity) {
        String q = quantity == null ? "" : quantity.toString();
        if (q.isEmpty()) {
            return 0;
        }
        double scale = q.endsWith("n") ? 1e-6 : q.endsWith("u") ? 1e-3 : q.endsWith("m") ? 1 : 1000;
        return Double.parseDouble(q.replaceAll("[a-z]+$", "")) * scale;
    }

    /** Memory quantity in MiB. */
    public static double memory(Object quantity) {
        String q = quantity == null ? "" : quantity.toString();
        if (q.isEmpty()) {
            return 0;
        }
        double n = Double.parseDouble(q.replaceAll("[A-Za-z]+$", ""));
        double bytes = switch (q.replaceAll("^[\\d.]+", "")) {
            case "Ki" -> n * 1024;
            case "Mi" -> n * 1024 * 1024;
            case "Gi" -> n * 1024 * 1024 * 1024;
            case "Ti" -> n * 1024 * 1024 * 1024 * 1024;
            case "k" -> n * 1e3;
            case "M" -> n * 1e6;
            case "G" -> n * 1e9;
            case "m" -> n / 1000;
            default -> n;
        };
        return bytes / (1024 * 1024);
    }

    /** Sum of container memory limits in MiB, 0 when any container has none. */
    public static double memoryLimit(Object pod) {
        double sum = 0;
        for (Map<String, Object> c : list(pod, "spec", "containers")) {
            double limit = memory(at(c, "resources", "limits", "memory"));
            if (limit == 0) {
                return 0;
            }
            sum += limit;
        }
        return sum;
    }
}
