package com.kro.console.kubernetes;

import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.K8s;
import com.kro.console.support.Json;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** Range queries against one Prometheus server. A server that is down gives empty charts, not errors. */
final class Prometheus {
    private static final Logger LOG = LoggerFactory.getLogger(Prometheus.class);
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final String url;

    Prometheus(String url) {
        this.url = url.replaceAll("/+$", "");
    }

    List<double[]> range(String query, Duration range, int points) {
        Instant end = Instant.now();
        long step = Math.max(15, range.toSeconds() / points);
        String path = "/api/v1/query_range?query=" + URLEncoder.encode(query, StandardCharsets.UTF_8)
                + "&start=" + end.minus(range).getEpochSecond() + "&end=" + end.getEpochSecond() + "&step=" + step;
        List<double[]> out = new ArrayList<>();
        if (K8s.at(fetch(path), "data", "result", 0, "values") instanceof List<?> values) {
            for (Object v : values) {
                double n = Double.parseDouble(K8s.text(v, 1));
                out.add(new double[] {((Number) K8s.at(v, 0)).doubleValue() * 1000, Double.isFinite(n) ? n : 0});
            }
        }
        return out;
    }

    /** Tries one query and passes on what Prometheus says about it. */
    ClusterGateway.Answer ask(String query) {
        try {
            HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(url + "/api/v1/query?query=" + URLEncoder.encode(query, StandardCharsets.UTF_8))).timeout(Duration.ofSeconds(10)).build(), HttpResponse.BodyHandlers.ofString());
            Map<String, Object> body = r.statusCode() == 200 || r.statusCode() == 400 || r.statusCode() == 422 ? Json.readMap(r.body()) : Map.of("error", "Prometheus answered with status " + r.statusCode() + ".");
            if (body.containsKey("error")) {
                return new ClusterGateway.Answer(null, K8s.text(body, "error"));
            }
            // A scalar is one pair, anything else a list of series.
            Object value = "scalar".equals(K8s.at(body, "data", "resultType")) ? K8s.at(body, "data", "result", 1) : K8s.at(body, "data", "result", 0, "value", 1);
            if (value == null) {
                return new ClusterGateway.Answer(null, "No data. This cluster may not have the metric, or it has another name.");
            }
            double n = Double.parseDouble(String.valueOf(value).replace("+Inf", "Infinity").replace("-Inf", "-Infinity"));
            return Double.isFinite(n) ? new ClusterGateway.Answer(n, null) : new ClusterGateway.Answer(null, "The result is not a number, often because there was no traffic.");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new ClusterGateway.Answer(null, "Interrupted.");
        } catch (Exception e) {
            LOG.debug("Prometheus at {} did not answer: {}", url, e.toString());
            return new ClusterGateway.Answer(null, "Prometheus did not answer.");
        }
    }

    /** Alerts Prometheus says are firing. */
    List<Map<String, Object>> alerts() {
        return K8s.list(fetch("/api/v1/alerts"), "data", "alerts").stream().filter(a -> "firing".equals(a.get("state"))).toList();
    }

    private Map<String, Object> fetch(String path) {
        try {
            HttpResponse<String> r = HTTP.send(HttpRequest.newBuilder(URI.create(url + path)).timeout(Duration.ofSeconds(10)).build(), HttpResponse.BodyHandlers.ofString());
            if (r.statusCode() == 200) {
                return Json.readMap(r.body());
            }
            LOG.warn("Prometheus at {} answered {}", url, r.statusCode());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (Exception e) {
            LOG.warn("Prometheus at {} did not answer: {}", url, e.toString());
        }
        return Map.of();
    }
}
