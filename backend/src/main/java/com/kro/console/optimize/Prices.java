package com.kro.console.optimize;

import java.util.Map;
import java.util.Objects;

/**
 * What resources cost, in currency, which is also the currency of the budgets. cpu and gpu are per core and card and
 * hour, memory per GiB and hour, storage per GiB and month, balancer per load balancer and month. A node costs what
 * pools says for its pool ("cluster/pool", per node and hour). Otherwise it costs what nodes says for its instance
 * type, or an estimate from its size, less a discount in percent: discount for regular nodes, spotDiscount for spot.
 */
public record Prices(double cpu, double memory, double gpu, double storage, double balancer, Map<String, Double> nodes, Map<String, Double> pools, Double discount, Double spotDiscount, String currency) {
    public static final double HOURS = 730; // in a month
    public static final String POOL = "pool";
    public static final String TYPE = "type";
    public static final String SIZE = "size";
    /** The list prices OpenCost starts with. Real bills differ, so people should enter their own. */
    public static final Prices DEFAULT = new Prices(.031611, .004237, .95, .04, 18.25, null, null, null, null, null);

    /** Prices saved by an earlier version lack the later fields. */
    public Prices {
        nodes = Objects.requireNonNullElse(nodes, Map.of());
        pools = Objects.requireNonNullElse(pools, Map.of());
        discount = Objects.requireNonNullElse(discount, 0d);
        spotDiscount = Objects.requireNonNullElse(spotDiscount, 0d);
        currency = Objects.requireNonNullElse(currency, "USD");
    }

    /** Per hour, for millicores and MiB. */
    double of(double millicores, double mebibytes, double cards) {
        return millicores / 1000 * cpu + mebibytes / 1024 * memory + cards * gpu;
    }

    /** Which price a node of this pool and type gets. */
    String source(String cluster, String pool, String type) {
        return pools.containsKey(cluster + "/" + pool) ? POOL : nodes.containsKey(type) ? TYPE : SIZE;
    }

    /** Per hour. size is the estimate from what the node offers. */
    double node(String cluster, String pool, String type, boolean spot, double size) {
        return switch (source(cluster, pool, type)) {
            case POOL -> pools.get(cluster + "/" + pool);
            case TYPE -> nodes.get(type) * left(spot);
            default -> size * left(spot);
        };
    }

    private double left(boolean spot) {
        return 1 - (spot ? spotDiscount : discount) / 100;
    }

    public Prices in(String other, double rate) {
        return new Prices(round(cpu * rate), round(memory * rate), round(gpu * rate), round(storage * rate), round(balancer * rate), times(nodes, rate), times(pools, rate), discount, spotDiscount, other);
    }

    private static Map<String, Double> times(Map<String, Double> prices, double rate) {
        return prices.entrySet().stream().collect(java.util.stream.Collectors.toMap(Map.Entry::getKey, e -> round(e.getValue() * rate)));
    }

    /** Six digits are plenty for a price, and shorter to read. */
    private static double round(double n) {
        return new java.math.BigDecimal(n).round(new java.math.MathContext(6)).doubleValue();
    }
}
