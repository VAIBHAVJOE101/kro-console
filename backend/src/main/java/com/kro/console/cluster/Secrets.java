package com.kro.console.cluster;

import com.kro.console.audit.AuditEvent;
import com.kro.console.support.Json;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;

/** Keeps secret values out of responses and out of the audit log. */
public final class Secrets {
    public static final String MASK = "<hidden>";
    private static final String LAST_APPLIED = "kubectl.kubernetes.io/last-applied-configuration";
    private static final List<String> FIELDS = List.of("data", "stringData");

    private Secrets() {}

    /** K8s.map gives an unchangeable empty map when a field is absent, so nothing is attempted then. */
    private static void rewrite(Map<String, Object> map, BiFunction<String, Object, Object> change) {
        if (!map.isEmpty()) {
            map.replaceAll(change);
        }
    }

    private static void rewriteOne(Map<String, Object> annotations, BiFunction<String, Object, Object> change) {
        if (annotations.containsKey(LAST_APPLIED)) {
            annotations.computeIfPresent(LAST_APPLIED, change);
        }
    }

    /** Works on a copy, because lists are shared between requests. */
    public static Map<String, Object> masked(Map<String, Object> o) {
        if (!"Secret".equals(o.get("kind"))) {
            return o;
        }
        Map<String, Object> copy = K8s.copy(o);
        for (String field : FIELDS) {
            rewrite(K8s.map(copy, field), (k, v) -> MASK);
        }
        rewriteOne(K8s.map(copy, "metadata", "annotations"), (k, v) -> MASK);
        return copy;
    }

    /** Puts back the values the person never saw, so saving an edited manifest does not wipe them. */
    public static void restore(Map<String, Object> edited, Map<String, Object> current) {
        if (!"Secret".equals(current.get("kind"))) {
            return;
        }
        for (String field : FIELDS) {
            rewrite(K8s.map(edited, field), (k, v) -> MASK.equals(v) ? K8s.map(current, field).get(k) : v);
        }
        rewriteOne(K8s.map(edited, "metadata", "annotations"), (k, v) -> MASK.equals(v) ? K8s.text(current, "metadata", "annotations", LAST_APPLIED) : v);
    }

    /** The manifest as text for the audit log. A secret value becomes a note on whether it changed. */
    public static String forAudit(Map<String, Object> o, Map<String, Object> previous) {
        if (o == null) {
            return "";
        }
        Map<String, Object> copy = K8s.copy(o);
        copy.remove("status");
        K8s.map(copy, "metadata").remove("managedFields");
        if ("Secret".equals(copy.get("kind"))) {
            for (String field : FIELDS) {
                rewrite(K8s.map(copy, field), (k, v) -> previous != null && !String.valueOf(v).equals(K8s.text(previous, field, k)) ? "<redacted, changed>" : "<redacted>");
            }
            rewriteOne(K8s.map(copy, "metadata", "annotations"), (k, v) -> null);
        }
        String text = Json.yaml(copy);
        return text.length() > 60_000 ? text.substring(0, 60_000) + "\n# shortened\n" : text;
    }

    static AuditEvent.Builder diff(AuditEvent.Builder e, Map<String, Object> before, Map<String, Object> after) {
        return e.diff(forAudit(before, null), forAudit(after, before));
    }

    static String decode(Object value) {
        byte[] bytes = java.util.Base64.getDecoder().decode(String.valueOf(value));
        return new String(bytes, StandardCharsets.UTF_8);
    }
}
