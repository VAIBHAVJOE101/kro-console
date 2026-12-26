package com.kro.console.access;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** permissions maps a resource group to verbs. platform holds permissions that are not about Kubernetes objects. */
public record Role(String id, String name, String description, boolean builtIn, Map<String, List<String>> permissions, List<String> platform) {
    public static final String ADMIN = "admin";
    private static final List<String> BASIC = List.of("view", "create", "edit", "delete");
    private static final List<String> ALL = List.of("view", "create", "edit", "delete", "scale", "restart", "logs", "exec");

    /** Which verbs make sense for which resource group. */
    public static final Map<String, List<String>> GROUPS = new LinkedHashMap<>();
    public static final Map<String, String> GROUP_NAMES = new LinkedHashMap<>();
    public static final Set<String> PLATFORM = Set.of("onboard", "iam", "audit", "alerts", "settings");

    static {
        group("workloads", "Workloads", ALL);
        group("config", "Configuration", BASIC);
        group("secrets", "Secrets", BASIC);
        group("network", "Network", BASIC);
        group("storage", "Storage", BASIC);
        group("cluster", "Nodes and namespaces", BASIC);
        group("access", "Kubernetes RBAC", BASIC);
        group("custom", "Custom resources", BASIC);
    }

    private static void group(String id, String name, List<String> verbs) {
        GROUPS.put(id, verbs);
        GROUP_NAMES.put(id, name);
    }

    public boolean allows(String verb, String group) {
        return PLATFORM.contains(verb) ? platform.contains(verb) : permissions.getOrDefault(group, List.of()).contains(verb);
    }

    /** Drops unknown groups and verbs, so a stored role never contains something the console does not understand. */
    public Role cleaned() {
        Map<String, List<String>> clean = new LinkedHashMap<>();
        GROUPS.forEach((g, verbs) -> clean.put(g, verbs.stream().filter(v -> permissions.getOrDefault(g, List.of()).contains(v)).toList()));
        return new Role(id, name, description, builtIn, clean, platform.stream().filter(PLATFORM::contains).distinct().toList());
    }

    static List<Role> builtInRoles() {
        List<Role> roles = new ArrayList<>();
        roles.add(new Role(ADMIN, "Platform admin", "Full control of every resource and platform setting.", true, GROUPS, List.of("onboard", "iam", "audit", "alerts", "settings")));
        Map<String, List<String>> operator = new LinkedHashMap<>(GROUPS);
        operator.put("secrets", List.of());
        operator.put("access", List.of("view"));
        roles.add(new Role("operator", "Cluster operator", "Runs clusters day to day. Cannot change access or read secret values.", true, operator, List.of("audit", "alerts")));
        Map<String, List<String>> developer = readOnly(List.of("view", "create", "edit", "scale", "restart", "logs", "exec"));
        developer.put("config", List.of("view", "create", "edit"));
        developer.put("access", List.of());
        roles.add(new Role("developer", "Namespace developer", "Ships and debugs workloads. Cannot delete.", true, developer, List.of()));
        roles.add(new Role("responder", "On-call responder", "Restarts and scales during incidents. Cannot edit manifests.", true, readOnly(List.of("view", "scale", "restart", "logs", "exec")), List.of("alerts")));
        roles.add(new Role("viewer", "Viewer", "Reads everything except secret values.", true, readOnly(List.of("view", "logs")), List.of()));
        roles.add(new Role("auditor", "Security auditor", "Reads configuration and the full audit log.", true, readOnly(List.of("view")), List.of("audit")));
        return roles;
    }

    private static Map<String, List<String>> readOnly(List<String> workloads) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        GROUPS.keySet().forEach(g -> out.put(g, g.equals("secrets") ? List.of() : List.of("view")));
        out.put("workloads", workloads);
        return out;
    }
}
