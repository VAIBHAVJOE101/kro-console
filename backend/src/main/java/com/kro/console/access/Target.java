package com.kro.console.access;

/** What someone wants to act on. owner is the workload behind a pod. */
public record Target(String sub, String cluster, String ns, String kind, String name, String owner) {
    public static final Target PLATFORM = new Target("", "", "", "", "", "");

    public static Target of(Scope s) {
        return new Target(s.sub(), s.cluster(), s.ns(), s.kind(), s.name(), "");
    }
}
