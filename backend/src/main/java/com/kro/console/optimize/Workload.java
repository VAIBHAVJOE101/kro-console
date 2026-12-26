package com.kro.console.optimize;

import java.util.List;

/**
 * What the console knows about the cost of one workload. Costs are per month, and cost is the one while awake. saving is what the new requests free, and
 * negative when they need more. advice names what is proposed: requests, raise or idle. blocked says why an automatic
 * policy leaves it alone, or is null.
 */
public record Workload(String cluster, String key, String kind, String ns, String name, int replicas, double cost, double wasted, List<Part> parts, int hours, String advice, double saving,
                       List<String> notes, String blocked, String policy, String mode, boolean asleep, boolean healthy) {
    /** One container: its size now, the measured peaks and the proposed size, which equals the current one when nothing should change. */
    public record Part(String name, Size now, double cpuPeak, double memoryPeak, boolean killed, Size next) {}

    boolean proposesSize() {
        return "requests".equals(advice) || "raise".equals(advice);
    }

    public boolean scalable() {
        return key.equals("deployments") || key.equals("statefulsets");
    }
}
