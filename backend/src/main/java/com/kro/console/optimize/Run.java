package com.kro.console.optimize;

import java.time.Instant;
import java.util.Map;

/** One change. before and after hold a Size per container, or the number of replicas under "replicas". */
public record Run(String id, String cluster, String ns, String key, String kind, String name, String type, Map<String, Object> before, Map<String, Object> after, double saving,
                  String state, boolean automatic, String by, String note, Instant at, Instant checkUntil) {
    public static final String REQUESTS = "requests";
    public static final String IDLE = "idle";
    public static final String SLEEP = "sleep";

    /** Made, and still being watched. */
    public static final String CHECKING = "checking";
    public static final String KEPT = "kept";
    public static final String UNDONE = "undone";
    public static final String FAILED = "failed";
    public static final String ASLEEP = "asleep";
    public static final String AWAKE = "awake";

    boolean about(Workload w) {
        return cluster.equals(w.cluster()) && ns.equals(w.ns()) && key.equals(w.key()) && name.equals(w.name());
    }
}
