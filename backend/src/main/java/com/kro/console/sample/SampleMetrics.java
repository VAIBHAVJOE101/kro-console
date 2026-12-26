package com.kro.console.sample;

import java.time.Instant;

/** Invented metrics. Every value is a fixed function of time, so all charts agree with each other. */
final class SampleMetrics {
    private static final double MINUTE = 6e4;
    private static final double DAY = 864e5;

    private final String id;
    private final double cpu;
    private final double mem;
    private final double rps;
    private final long incidentStart;
    private volatile long incidentEnd = Long.MAX_VALUE;

    /** incidentStart is null for clusters where nothing is wrong. */
    SampleMetrics(String id, double cpu, double mem, double rps, Instant incidentStart) {
        this.id = id;
        this.cpu = cpu;
        this.mem = mem;
        this.rps = rps;
        this.incidentStart = incidentStart == null ? Long.MAX_VALUE : incidentStart.toEpochMilli();
    }

    boolean incidentOpen() {
        return incidentStart != Long.MAX_VALUE && incidentEnd == Long.MAX_VALUE;
    }

    void endIncident() {
        incidentEnd = System.currentTimeMillis();
    }

    double value(String metric, long t) {
        double incident = incident(t);
        double v = switch (metric) {
            case "cpu" -> cpu + wave(id + "cpu", t, 13) + incident * 6;
            case "mem" -> mem + wave(id + "mem", t, 6);
            case "rps" -> rps * (1 + wave(id + "rps", t, .36)) * (1 - incident * .13);
            case "err" -> .18 + Math.abs(wave(id + "err", t, .22)) + incident * (4.7 + wave("inc", t, 1.1));
            case "p95" -> 120 + hash(id) % 90 + wave(id + "p95", t, 34) + incident * 610;
            case "net" -> rps / 38 * (1 + wave(id + "net", t, .3));
            default -> 0;
        };
        boolean percent = metric.equals("cpu") || metric.equals("mem") || metric.equals("err");
        return Math.max(0, percent ? Math.min(98.5, v) : v);
    }

    private double incident(long t) {
        if (t < incidentStart) {
            return 0;
        }
        return t < incidentEnd ? Math.min(1, (t - incidentStart) / (4 * MINUTE)) : Math.max(0, 1 - (t - incidentEnd) / 3e4);
    }

    static double wave(String key, long t, double amplitude) {
        return amplitude * (.55 * Math.sin(t / DAY * 2 * Math.PI + hash(key) % 6) + .3 * noise(key, t, 11 * MINUTE) + .15 * noise(key + "f", t, 7e4));
    }

    private static double noise(String key, long t, double step) {
        long i = (long) Math.floor(t / step);
        double f = t / step - i;
        double a = hash(key + i) / 4294967296d;
        double b = hash(key + (i + 1)) / 4294967296d;
        return (a + (b - a) * f * f * (3 - 2 * f)) * 2 - 1;
    }

    /** FNV-1a with a final mix, as an unsigned 32-bit value. */
    static long hash(String s) {
        int h = 0x811C9DC5;
        for (int i = 0; i < s.length(); i++) {
            h = (h ^ s.charAt(i)) * 16777619;
        }
        h = (h ^ h >>> 15) * 0x85EBCA6B;
        return Integer.toUnsignedLong(h ^ h >>> 13);
    }
}
