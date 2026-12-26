package com.kro.console.optimize;

import com.kro.console.access.Target;
import java.time.Instant;

/** Applies to a cluster, one of its namespaces, or one workload. The closest policy replaces the wider ones completely. */
public record Policy(String id, String cluster, String ns, String kind, String name, Rules rules, String owner, String ownerName, Instant changedAt) {
    public static final String OFF = "off";
    public static final String RECOMMEND = "recommend";
    public static final String AUTOMATIC = "automatic";

    /**
     * Headroom is what stays free above the measured peak, in percent. requests and idle say what may be changed. sleep holds the hours
     * in which workloads are awake. window, maxStep and cooldownHours hold automatic changes back. stateful and gitops
     * allow automatic changes to stateful sets and to workloads that Argo CD or Flux manage.
     */
    public record Rules(String mode, int cpuHeadroom, int memoryHeadroom, boolean requests, boolean idle, Schedule sleep, Schedule window, int maxStep, int cooldownHours, boolean stateful, boolean gitops) {
        /** What applies where nobody made a policy: recommend, never touch. */
        public static final Rules DEFAULT = new Rules(RECOMMEND, 15, 20, true, false, null, null, 50, 24, false, false);

        public boolean off() {
            return mode.equals(OFF);
        }

        public boolean automatic() {
            return mode.equals(AUTOMATIC);
        }
    }

    public boolean covers(String clusterId, String namespace, String workloadKind, String workload) {
        return cluster.equals(clusterId) && (ns.isEmpty() || ns.equals(namespace)) && (name.isEmpty() || name.equals(workload) && kind.equals(workloadKind));
    }

    int depth() {
        return !name.isEmpty() ? 2 : !ns.isEmpty() ? 1 : 0;
    }

    public Target target(String subscription) {
        return new Target(subscription, cluster, ns, kind, name, "");
    }

    public String describe() {
        return cluster + (ns.isEmpty() ? "" : " / " + ns) + (name.isEmpty() ? "" : " / " + kind + " " + name);
    }
}
