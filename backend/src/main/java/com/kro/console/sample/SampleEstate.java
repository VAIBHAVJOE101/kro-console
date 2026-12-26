package com.kro.console.sample;

import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.K8s;
import com.kro.console.support.Json;
import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.GZIPInputStream;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

/** The invented company in sample/estate.json.gz, with every date moved so it looks current. */
@Component
@ConditionalOnProperty("kro.sample.enabled")
public class SampleEstate {
    private final Map<String, Object> data;
    private final Map<String, ClusterGateway> gateways = new ConcurrentHashMap<>();

    public SampleEstate() throws IOException {
        try (InputStream in = new GZIPInputStream(new ClassPathResource("sample/estate.json.gz").getInputStream())) {
            Map<String, Object> raw = Json.readMap(new String(in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            Duration shift = Duration.between(Instant.parse(K8s.text(raw, "boot")), Instant.now());
            data = K8s.map(moved(raw, shift));
        }
    }

    private static Object moved(Object value, Duration shift) {
        if (value instanceof Map<?, ?> m) {
            Map<Object, Object> out = new java.util.LinkedHashMap<>();
            m.forEach((k, v) -> out.put(k, moved(v, shift)));
            return out;
        }
        if (value instanceof List<?> l) {
            List<Object> out = new ArrayList<>();
            l.forEach(v -> out.add(moved(v, shift)));
            return out;
        }
        if (value instanceof String s && s.length() >= 20 && s.length() <= 24 && s.matches("\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z")) {
            return Instant.parse(s).plus(shift).truncatedTo(java.time.temporal.ChronoUnit.SECONDS).toString();
        }
        return value;
    }

    public List<Map<String, Object>> section(String name) {
        return K8s.list(data, name);
    }

    /** Clusters that can still be onboarded are part of the estate too. */
    private Map<String, Object> definition(String id) {
        List<Map<String, Object>> all = new ArrayList<>(section("clusters"));
        section("discoverable").forEach(s -> all.addAll(K8s.list(s, "clusters")));
        return all.stream().filter(c -> id.equals(c.get("id"))).findFirst().orElse(null);
    }

    public ClusterGateway gateway(String id) {
        return gateways.computeIfAbsent(id, key -> {
            Map<String, Object> definition = definition(key);
            if (definition == null) {
                throw new IllegalStateException("There is no sample cluster called " + key);
            }
            List<Map<String, Object>> alerts = section("alerts").stream().filter(a -> key.equals(a.get("c"))).toList();
            return new SampleGateway(definition, section("kinds"), K8s.copy(K8s.map(data, "objects", key)), alerts);
        });
    }
}
