package com.kro.console;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.is;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kro.console.cluster.ClusterGateway;
import com.kro.console.cluster.ClusterRegistry;
import com.kro.console.cluster.K8s;
import com.kro.console.optimize.Analyzer;
import com.kro.console.optimize.Optimizer;
import com.kro.console.optimize.Policy;
import com.kro.console.optimize.PolicyStore;
import com.kro.console.optimize.Run;
import com.kro.console.optimize.Schedule;
import com.kro.console.optimize.UsageSampler;
import com.kro.console.optimize.Workload;
import com.kro.console.support.Json;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** Costs, recommendations, policies, automatic changes and sleeping. */
@SpringBootTest
@AutoConfigureMockMvc
@DirtiesContext
class OptimizeTest extends DatabaseTest {
    private static final String DEV = "aks-retail-dev";
    private static final String PROD = "aks-retail-prod-cin";
    @Autowired private MockMvc mvc;
    @Autowired private JdbcClient db;
    @Autowired private ClusterRegistry registry;
    @Autowired private UsageSampler sampler;
    @Autowired private Analyzer analyzer;
    @Autowired private Optimizer optimizer;
    @Autowired private PolicyStore store;

    @BeforeEach
    void start() {
        db.sql("delete from optimization_run").update();
        db.sql("delete from optimization_policy").update();
        db.sql("delete from job_lease").update();
        db.sql("insert into job_lease (id, until_at) values ('optimizer', ?)").param(Timestamp.from(Instant.now().plus(Duration.ofDays(1)))).update(); // only the test starts rounds
        analyzer.forget();
        for (String c : List.of(DEV, PROD)) {
            sampler.sample(registry.cluster(c));
        }
    }

    private static MockHttpServletRequestBuilder as(String person, MockHttpServletRequestBuilder request) {
        return request.with(user(person)).with(csrf()).contentType(MediaType.APPLICATION_JSON);
    }

    private Workload workload(String cluster, String name) {
        analyzer.forget();
        return analyzer.of(cluster).workloads().stream().filter(w -> w.name().equals(name)).findFirst().orElseThrow();
    }

    private int replicas(String cluster, String ns, String name) {
        ClusterGateway g = registry.gateway(cluster);
        return K8s.number(g.get(g.builtIn("deployments"), ns, name).orElseThrow(), 1, "spec", "replicas");
    }

    private static String policy(String ns, String name, Policy.Rules rules) {
        return Json.write(Map.of("cluster", DEV, "ns", ns, "kind", name.isEmpty() ? "" : "Deployment", "name", name, "rules", rules));
    }

    private static Policy.Rules rules(String mode, Schedule sleep) {
        return new Policy.Rules(mode, 15, 20, sleep == null, false, sleep, null, 50, 24, false, false);
    }

    private String add(String body) throws Exception {
        return Json.readMap(mvc.perform(as("asha", post("/api/optimize/policies")).content(body)).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").toString();
    }

    @Test
    void showsCostsAndWhatCouldBeSmaller() throws Exception {
        mvc.perform(as("asha", get("/api/optimize").param("cluster", PROD))).andExpect(status().isOk())
                .andExpect(jsonPath("$.clusters[0].bill").isNumber()).andExpect(jsonPath("$.unused[*].name", hasItem("data-search-7"))).andExpect(jsonPath("$.rows[0].workload.advice").isNotEmpty());
        Analyzer.Analysis a = analyzer.of(PROD);
        assertThat(a.used()).isLessThan(a.reserved());
        assertThat(a.reserved()).isLessThan(a.nodes());
        assertThat(a.unused()).extracting(Analyzer.Unused::name).contains("search-reindex-backup").doesNotContain("data-search-0", "envoy-gateway");
        assertThat(a.pools()).allSatisfy(p -> assertThat(p.enoughAfter()).isBetween(1, p.nodes()));
        // It keeps running out of memory, so it needs more and not less.
        Workload killed = workload(PROD, "checkout-api");
        assertThat(killed.advice()).isEqualTo("raise");
        assertThat(killed.parts().getFirst().next().memory()).isGreaterThan(killed.parts().getFirst().now().memoryLimit());
        assertThat(workload(PROD, "ledger").blocked()).contains("Argo CD");
        assertThat(workload(DEV, "cart").advice()).isEqualTo(Run.IDLE);
        Workload web = a.workloads().stream().filter(w -> Run.REQUESTS.equals(w.advice())).findFirst().orElseThrow();
        Workload.Part p = web.parts().getFirst();
        assertThat(p.next().memory()).isGreaterThan(p.memoryPeak()).isLessThan(p.now().memory() + 1);
    }

    @Test
    void appliesAndTakesBackWhenAsked() throws Exception {
        Workload w = analyzer.of(DEV).workloads().stream().filter(x -> Run.REQUESTS.equals(x.advice()) && x.key().equals("deployments") && x.blocked() == null).findFirst().orElseThrow();
        String body = Json.write(Map.of("items", List.of(Map.of("cluster", DEV, "key", w.key(), "ns", w.ns(), "name", w.name()))));
        mvc.perform(as("tomas", post("/api/optimize/apply")).content(body)).andExpect(jsonPath("$.done", is(0))).andExpect(jsonPath("$.failed.length()", is(1)));
        mvc.perform(as("asha", post("/api/optimize/apply")).content(body)).andExpect(status().isOk()).andExpect(jsonPath("$.done", is(1)));
        assertThat(workload(DEV, w.name()).parts().getFirst().now()).isEqualTo(w.parts().getFirst().next());
        assertThat(workload(DEV, w.name()).advice()).isNull();
        Run r = store.runs(Duration.ofHours(1), 5).getFirst();
        assertThat(r.state()).isEqualTo(Run.CHECKING);
        mvc.perform(as("asha", post("/api/optimize/changes/" + r.id() + "/undo"))).andExpect(status().isNoContent());
        assertThat(workload(DEV, w.name()).parts().getFirst().now()).isEqualTo(w.parts().getFirst().now());
        mvc.perform(as("asha", post("/api/optimize/changes/" + r.id() + "/undo"))).andExpect(status().isConflict());
        mvc.perform(as("asha", get("/api/audit").param("text", "Right-sized"))).andExpect(status().isOk()).andExpect(jsonPath("$[*].event.action", hasItem("Right-sized deployment")));
    }

    @Test
    void theClosestPolicyWins() throws Exception {
        add(policy("", "", rules("recommend", null)));
        add(policy("storefront", "", rules("off", null)));
        String web = add(policy("storefront", "web", rules("automatic", null)));
        assertThat(workload(DEV, "web").mode()).isEqualTo("automatic");
        assertThat(workload(DEV, "cart").mode()).isEqualTo("recommend");
        mvc.perform(as("asha", delete("/api/optimize/policies/" + web))).andExpect(status().isNoContent());
        assertThat(workload(DEV, "web").mode()).isEqualTo("off");
        assertThat(workload(DEV, "web").advice()).isNull();
        mvc.perform(as("asha", post("/api/optimize/policies")).content(policy("", "", rules("off", null)))).andExpect(status().isConflict());
        mvc.perform(as("tomas", post("/api/optimize/policies")).content(policy("checkout", "", rules("off", null)))).andExpect(status().isForbidden());
        mvc.perform(as("asha", post("/api/optimize/policies")).content(policy("checkout", "", rules("sometimes", null)))).andExpect(status().isBadRequest());
        mvc.perform(as("asha", post("/api/optimize/policies")).content(policy("checkout", "", rules("automatic", new Schedule(List.of(1), "08:00", "20:00", "Nowhere"))))).andExpect(status().isBadRequest());
    }

    @Test
    void changesOnItsOwnWithinLimitsAndTakesHarmBack() throws Exception {
        add(policy("", "", rules("automatic", null)));
        optimizer.round();
        List<Run> made = store.runs(Duration.ofHours(1), 50);
        assertThat(made).isNotEmpty().hasSizeLessThanOrEqualTo(5).allSatisfy(r -> {
            assertThat(r.automatic()).isTrue();
            assertThat(r.key()).isNotEqualTo("statefulsets");
            assertThat(r.ns()).isNotEqualTo("payments").doesNotStartWith("kube-");
            r.after().forEach((container, size) -> assertThat(K8s.number(size, 0, "cpu")).isGreaterThanOrEqualTo(K8s.number(r.before().get(container), 0, "cpu") / 2 - 1));
        });
        Run bad = made.getFirst();
        optimizer.round();
        assertThat(store.runs(Duration.ofHours(1), 50)).extracting(Run::name).doesNotHaveDuplicates().hasSizeLessThanOrEqualTo(5);
        // One of them does not come up again. After the watch time the change is taken back, and the workload is left alone.
        ClusterGateway g = registry.gateway(DEV);
        g.edit(g.builtIn(bad.key()), bad.ns(), bad.name(), o -> K8s.list(o, "spec", "template", "spec", "containers").getFirst().put("image", "example.com/app:broken"));
        Thread.sleep(3500);
        db.sql("update optimization_run set check_until = ? where id = ?").params(Timestamp.from(Instant.now().minusSeconds(1)), bad.id()).update();
        optimizer.round();
        assertThat(store.run(bad.id()).orElseThrow()).satisfies(r -> {
            assertThat(r.state()).isEqualTo(Run.UNDONE);
            assertThat(r.note()).contains("Taken back");
        });
        assertThat(K8s.number(bad.before().get(bad.name()), 0, "cpu")).isEqualTo((int) workload(DEV, bad.name()).parts().getFirst().now().cpu());
        optimizer.round();
        assertThat(store.runs(Duration.ofHours(1), 50)).filteredOn(r -> r.name().equals(bad.name())).hasSize(1);
        g.edit(g.builtIn(bad.key()), bad.ns(), bad.name(), o -> K8s.list(o, "spec", "template", "spec", "containers").getFirst().put("image", "example.com/app:1.0"));
    }

    @Test
    void sleepsAtNightAndAlwaysWakesUp() throws Exception {
        int before = replicas(DEV, "catalog", "catalog-api");
        int tomorrow = Instant.now().atOffset(ZoneOffset.UTC).plusDays(2).getDayOfWeek().getValue();
        String id = add(policy("catalog", "", rules("automatic", new Schedule(List.of(tomorrow), "08:00", "09:00", "UTC"))));
        optimizer.round();
        assertThat(replicas(DEV, "catalog", "catalog-api")).isZero();
        assertThat(workload(DEV, "catalog-api").asleep()).isTrue();
        assertThat(replicas(DEV, "checkout", "cart")).isPositive();
        assertThat(analyzer.of(DEV).unused()).extracting(Analyzer.Unused::name).doesNotContain("data-search-0");
        // Somebody needs it during the night. It stays up.
        ClusterGateway g = registry.gateway(DEV);
        g.edit(g.builtIn("deployments"), "catalog", "catalog-api", o -> K8s.child(o, "spec").put("replicas", 3));
        optimizer.round();
        assertThat(replicas(DEV, "catalog", "catalog-api")).isEqualTo(3);
        assertThat(replicas(DEV, "catalog", "image-resizer")).isZero();
        mvc.perform(as("asha", delete("/api/optimize/policies/" + id))).andExpect(status().isNoContent());
        optimizer.round();
        assertThat(replicas(DEV, "catalog", "image-resizer")).isPositive();
        assertThat(replicas(DEV, "catalog", "catalog-api")).isEqualTo(3);
        assertThat(store.runs(Duration.ofHours(1), 50)).allSatisfy(r -> assertThat(r.state()).isEqualTo(Run.AWAKE));
        g.edit(g.builtIn("deployments"), "catalog", "catalog-api", o -> K8s.child(o, "spec").put("replicas", before));
    }

    @Test
    void aPolicyStopsWhenItsOwnerLosesAccess() throws Exception {
        String id = add(policy("storefront", "", rules("automatic", null)));
        db.sql("update optimization_policy set owner = 'tomas' where id = ?").param(id).update();
        optimizer.round();
        assertThat(store.runs(Duration.ofHours(1), 5)).isEmpty();
        mvc.perform(as("asha", get("/api/optimize/policies"))).andExpect(jsonPath("$[0].active", is(false)));
    }

    @Test
    void pricesNeedTheSettingsPermission() throws Exception {
        String body = "{\"cpu\":0.05,\"memory\":0.006,\"gpu\":1,\"storage\":0.1,\"balancer\":20,\"nodes\":{\"Standard_D4s_v5\":1.5}}";
        double before = analyzer.of(DEV).nodes();
        mvc.perform(as("tomas", put("/api/optimize/prices")).content(body)).andExpect(status().isForbidden());
        mvc.perform(as("asha", put("/api/optimize/prices")).content(body.replace("0.05", "-1"))).andExpect(status().isBadRequest());
        mvc.perform(as("asha", put("/api/optimize/prices")).content(body)).andExpect(status().isNoContent());
        assertThat(analyzer.of(DEV).nodes()).isGreaterThan(before);
        db.sql("delete from app_setting where id = 'prices'").update();
    }

    @Test
    void poolsHaveTheirOwnPrices() throws Exception {
        String base = "{\"cpu\":0.05,\"memory\":0.006,\"gpu\":1,\"storage\":0.1,\"balancer\":20,\"nodes\":{\"Standard_D8as_v5\":2,\"Standard_D8s_v5\":3},\"pools\":{\"" + PROD + "/general\":1.25},\"discount\":10,\"spotDiscount\":75}";
        try {
            mvc.perform(as("tomas", get("/api/optimize/prices"))).andExpect(status().isForbidden());
            mvc.perform(as("asha", put("/api/optimize/prices")).content(base.replace("75}", "101}"))).andExpect(status().isBadRequest());
            mvc.perform(as("asha", put("/api/optimize/prices")).content(base)).andExpect(status().isNoContent());
            Map<String, Analyzer.Pool> prod = pools(PROD);
            assertThat(prod.get("general").nodeCost()).isCloseTo(1.25 * 730, within(.01)); // its own price, no discount
            assertThat(prod.get("general").priced()).isEqualTo("pool");
            assertThat(prod.get("spot").spot()).isTrue();
            assertThat(prod.get("spot").nodeCost()).isCloseTo(2 * .25 * 730, within(.01));
            assertThat(prod.get("system").priced()).isEqualTo("size");
            assertThat(pools(DEV).get("general").nodeCost()).isCloseTo(3 * .9 * 730, within(.01));
            Analyzer.Analysis a = analyzer.of(PROD);
            assertThat(a.reserved()).isLessThan(a.nodes());
            mvc.perform(as("asha", get("/api/optimize/prices"))).andExpect(status().isOk()).andExpect(jsonPath("$.pools[?(@.priced == 'pool')].name", hasItem("general")));
        } finally {
            db.sql("delete from app_setting where id = 'prices'").update();
            analyzer.forget();
        }
    }

    private Map<String, Analyzer.Pool> pools(String cluster) {
        return analyzer.of(cluster).pools().stream().collect(java.util.stream.Collectors.toMap(Analyzer.Pool::name, p -> p));
    }

    @Test
    void changingTheCurrencyConvertsAmounts() throws Exception {
        double bill = analyzer.of(DEV).nodes();
        double day = db.sql("select sum(nodes) from cost_day where cluster = 'aks-retail-dev' and day_on < current_date").query(Double.class).single();
        int budget = db.sql("select budget from subscription where id = 'retail-prod'").query(Integer.class).single();
        try {
            mvc.perform(as("tomas", put("/api/optimize/currency")).content("{\"currency\":\"INR\",\"rate\":80,\"budgets\":true}")).andExpect(status().isForbidden());
            mvc.perform(as("asha", put("/api/optimize/currency")).content("{\"currency\":\"XYZ\",\"rate\":80,\"budgets\":true}")).andExpect(status().isBadRequest());
            mvc.perform(as("asha", put("/api/optimize/currency")).content("{\"currency\":\"INR\",\"rate\":0,\"budgets\":true}")).andExpect(status().isBadRequest());
            mvc.perform(as("asha", put("/api/optimize/currency")).content("{\"currency\":\"INR\",\"rate\":80,\"budgets\":true}")).andExpect(status().isNoContent());
            assertThat(analyzer.of(DEV).nodes()).isCloseTo(bill * 80, within(bill * .01));
            assertThat(db.sql("select sum(nodes) from cost_day where cluster = 'aks-retail-dev' and day_on < current_date").query(Double.class).single()).isCloseTo(day * 80, within(day * .01));
            assertThat(db.sql("select budget from subscription where id = 'retail-prod'").query(Integer.class).single()).isEqualTo(budget * 80);
            mvc.perform(as("tomas", get("/api/session"))).andExpect(jsonPath("$.currency", is("INR")));
            mvc.perform(as("asha", put("/api/optimize/currency")).content("{\"currency\":\"INR\",\"rate\":80,\"budgets\":true}")).andExpect(status().isConflict()); // not twice
            mvc.perform(as("asha", put("/api/optimize/prices")).content("{\"cpu\":0.05,\"memory\":0.006,\"gpu\":1,\"storage\":0.1,\"balancer\":20,\"currency\":\"USD\"}")).andExpect(status().isConflict());
        } finally {
            mvc.perform(as("asha", put("/api/optimize/currency")).content("{\"currency\":\"USD\",\"rate\":0.0125,\"budgets\":true}"));
            db.sql("delete from app_setting where id = 'prices'").update();
        }
    }

    @Test
    void schedulesRunPastMidnight() {
        Schedule nights = new Schedule(List.of(5), "22:00", "04:00", "UTC"); // from Friday evening
        assertThat(nights.covers(Instant.parse("2026-12-25T23:00:00Z"))).isTrue();
        assertThat(nights.covers(Instant.parse("2026-12-26T03:59:00Z"))).isTrue();
        assertThat(nights.covers(Instant.parse("2026-12-26T04:00:00Z"))).isFalse();
        assertThat(nights.covers(Instant.parse("2026-12-25T03:00:00Z"))).isFalse();
        assertThat(new Schedule(List.of(1, 2, 3, 4, 5), "08:00", "20:00", "Asia/Kolkata").share()).isEqualTo(60 / 168d);
        assertThat(new Schedule(List.of(1), "08:00", "8pm", "UTC").problem()).isNotNull();
        assertThat(new Schedule(List.of(1), "08:00", "20:00", "UTC").problem()).isNull();
    }
}
