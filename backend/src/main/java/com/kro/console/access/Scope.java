package com.kro.console.access;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.Objects;

/** Where a grant applies. Each field narrows it further; all empty means the whole organization. */
@JsonInclude(JsonInclude.Include.NON_EMPTY)
public record Scope(String sub, String cluster, String ns, String kind, String name) {
    public static final Scope EVERYTHING = new Scope("", "", "", "", "");

    public Scope {
        sub = Objects.requireNonNullElse(sub, "");
        cluster = Objects.requireNonNullElse(cluster, "");
        ns = Objects.requireNonNullElse(ns, "");
        kind = Objects.requireNonNullElse(kind, "");
        name = Objects.requireNonNullElse(name, "");
    }

    public String level() {
        return !kind.isEmpty() ? "resource" : !ns.isEmpty() ? "namespace" : !cluster.isEmpty() ? "cluster" : !sub.isEmpty() ? "subscription" : "organization";
    }

    public boolean wholeOrganization() {
        return sub.isEmpty();
    }

    public boolean covers(Target t) {
        if (differs(sub, t.sub()) || differs(cluster, t.cluster()) || differs(ns, t.ns())) {
            return false;
        }
        if (differs(kind, t.kind())) {
            return "Pod".equals(t.kind()) && !name.isEmpty() && name.equals(t.owner()); // a grant on a workload includes its pods
        }
        return !differs(name, t.name());
    }

    private static boolean differs(String wanted, String actual) {
        return !wanted.isEmpty() && !wanted.equals(actual);
    }

    /** True when this grant reaches some part of the cluster. */
    public boolean touches(String subscription, String clusterId) {
        return !differs(sub, subscription) && !differs(cluster, clusterId);
    }

    public String describe() {
        String text = String.join(" / ", java.util.stream.Stream.of(sub, cluster, ns, kind.isEmpty() ? "" : name.isEmpty() ? kind + " (all)" : kind + " " + name).filter(s -> !s.isEmpty()).toList());
        return text.isEmpty() ? "Whole organization" : text;
    }
}
