package com.kro.console.cluster;

import java.util.List;
import java.util.Map;
import java.util.Set;

/** One kind the cluster serves. The key is the plural name, plus the group for custom resources. */
public record ResourceKind(String kind, String plural, String group, String version, boolean namespaced, String category,
                           String shortName, String permissionGroup, String key, List<String> verbs) {

    public static final String CUSTOM = "Custom resources";
    private static final Map<String, Set<String>> CATEGORIES = Map.of(
            "Workloads", Set.of("Pod", "Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "ReplicationController", "Job", "CronJob"),
            "Configuration", Set.of("ConfigMap", "Secret", "HorizontalPodAutoscaler", "PodDisruptionBudget", "ResourceQuota", "LimitRange",
                    "PriorityClass", "Lease", "MutatingWebhookConfiguration", "ValidatingWebhookConfiguration", "RuntimeClass"),
            "Network", Set.of("Service", "EndpointSlice", "Endpoints", "Ingress", "IngressClass", "NetworkPolicy"),
            "Storage", Set.of("PersistentVolumeClaim", "PersistentVolume", "StorageClass", "VolumeAttachment", "CSIDriver", "CSINode"),
            "Access control", Set.of("ServiceAccount", "Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding"));

    /** Describes a kind found through API discovery. */
    public static ResourceKind discovered(String kind, String plural, String group, String version, boolean namespaced,
                                          String shortName, List<String> verbs) {
        boolean builtIn = !group.contains(".") || group.endsWith(".k8s.io") && !group.startsWith("gateway.networking") && !group.contains(".x-k8s");
        String category = kind.equals("CustomResourceDefinition") ? "Definitions" : !builtIn ? CUSTOM
                : CATEGORIES.entrySet().stream().filter(e -> e.getValue().contains(kind)).map(Map.Entry::getKey).findFirst().orElse("Cluster");
        return new ResourceKind(kind, plural, group, version, namespaced, category, shortName == null ? "" : shortName,
                permissionGroup(kind, category), builtIn ? plural : plural + "." + group, verbs);
    }

    private static String permissionGroup(String kind, String category) {
        if (kind.equals("Secret")) {
            return "secrets";
        }
        if (kind.equals("Event")) {
            return "workloads";
        }
        return switch (category) {
            case "Workloads" -> "workloads";
            case "Configuration" -> "config";
            case "Network" -> "network";
            case "Storage" -> "storage";
            case "Access control" -> "access";
            case "Cluster" -> "cluster";
            default -> "custom";
        };
    }

    public String apiVersion() {
        return group.isEmpty() ? version : group + "/" + version;
    }

    public boolean is(String name) {
        return kind.equals(name);
    }

    public boolean workload() {
        return is("Deployment") || is("StatefulSet") || is("DaemonSet");
    }

    /** API server path of the collection, or of one object when name is given. */
    public String path(String namespace, String name) {
        return (group.isEmpty() ? "/api/" : "/apis/" + group + "/") + version
                + (namespaced && namespace != null && !namespace.isEmpty() ? "/namespaces/" + namespace : "")
                + "/" + plural + (name == null ? "" : "/" + name);
    }
}
