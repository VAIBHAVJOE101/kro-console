package com.kro.console.optimize;

import java.util.Map;
import java.util.Objects;

/**
 * What resources cost, in the currency of the budgets. cpu and gpu are per core and card and hour, memory per GiB and
 * hour, storage per GiB and month, balancer per load balancer and month. nodes holds the real price per hour of an
 * instance type, which wins over the estimate from its size.
 */
public record Prices(double cpu, double memory, double gpu, double storage, double balancer, Map<String, Double> nodes) {
    static final double HOURS = 730; // in a month
    /** The list prices OpenCost starts with. Real bills differ, so people should enter their own. */
    public static final Prices DEFAULT = new Prices(.031611, .004237, .95, .04, 18.25, Map.of());

    public Prices {
        nodes = Objects.requireNonNullElse(nodes, Map.of());
    }

    /** Per hour, for millicores and MiB. */
    double of(double millicores, double mebibytes, double cards) {
        return millicores / 1000 * cpu + mebibytes / 1024 * memory + cards * gpu;
    }
}
