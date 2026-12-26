package com.kro.console;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kro.console.jobs.Jobs;
import com.kro.console.security.OAuthClients;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.Json;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/** Schedules, limits, queries, sessions, Microsoft sign-in, and working without streams. */
@SpringBootTest
@AutoConfigureMockMvc
class SystemTest extends DatabaseTest {
    private static final String TENANT = "72f988bf-86f1-41af-91ab-2d7cd011db47";
    @Autowired private MockMvc mvc;
    @Autowired private JdbcClient db;
    @Autowired private SettingsStore settings;
    @Autowired private Jobs jobs;
    @Autowired private OAuthClients clients;
    @Autowired @Qualifier("requestMappingHandlerMapping") private RequestMappingHandlerMapping mappings;

    @AfterEach
    void forget() {
        db.sql("delete from app_setting").update();
        db.sql("delete from signin_failure").update();
        settings.save(SettingsStore.REQUESTS, new SettingsStore.Requests(true, List.of()), "test"); // also empties the cache
    }

    private static MockHttpServletRequestBuilder as(String person, MockHttpServletRequestBuilder request) {
        return request.with(user(person)).with(csrf()).contentType(MediaType.APPLICATION_JSON);
    }

    private void save(String section, Object body, int expected) throws Exception {
        mvc.perform(as("asha", post("/api/settings/" + section)).content(Json.write(body))).andExpect(status().is(expected));
    }

    private static Map<String, Object> job(String id, boolean on, String when) {
        return Map.of("zone", "Asia/Kolkata", "jobs", Map.of(id, Map.of("on", on, "when", when)));
    }

    private Jobs.View seen(String id) {
        return jobs.view().stream().filter(j -> j.id().equals(id)).findFirst().orElseThrow();
    }

    @Test
    void theBrowserNeedsOnlyGetAndPost() {
        assertThat(mappings.getHandlerMethods().keySet()).filteredOn(m -> m.getPatternValues().stream().anyMatch(p -> p.startsWith("/api")))
                .isNotEmpty().allMatch(m -> List.of(RequestMethod.GET, RequestMethod.POST).containsAll(m.getMethodsCondition().getMethods()));
    }

    @Test
    void schedulesAreCheckedAndApplyAtOnce() throws Exception {
        save("jobs", job("budgets", true, "0 2 * * *"), 204);
        assertThat(seen("budgets").next().atZone(java.time.ZoneId.of("Asia/Kolkata")).getHour()).isEqualTo(2);
        save("jobs", job("budgets", false, "1h"), 204);
        assertThat(seen("budgets").next()).isNull();
        save("jobs", job("budgets", true, "1s"), 400);
        save("jobs", job("budgets", true, "every day"), 400);
        save("jobs", job("budgets", true, "0 0 30 2 *"), 400);
        save("jobs", job("messages", false, "3s"), 400);
        save("jobs", job("nothing", true, "1h"), 404);
        save("jobs", Map.of("zone", "Mars/Base", "jobs", Map.of()), 400);
        mvc.perform(as("tomas", post("/api/settings/jobs")).content(Json.write(job("budgets", true, "1h")))).andExpect(status().isForbidden());
        mvc.perform(as("tomas", get("/api/settings/system"))).andExpect(status().isForbidden());
    }

    @Test
    void aJobRunsOnRequestAndSaysWhen() throws Exception {
        mvc.perform(as("tomas", post("/api/settings/jobs/cleanup/run"))).andExpect(status().isForbidden());
        mvc.perform(as("asha", post("/api/settings/jobs/cleanup/run"))).andExpect(status().isAccepted());
        for (int i = 0; i < 100 && seen("cleanup").last() == null; i++) {
            Thread.sleep(100);
        }
        assertThat(seen("cleanup").last()).isNotNull();
        assertThat(seen("cleanup").problem()).isNull();
    }

    @Test
    void limitsReplaceTheConfiguredOnes() throws Exception {
        Map<String, Object> limits = new java.util.HashMap<>(Json.readMap(Json.write(settings.limits())));
        limits.put("allowedServers", List.of("*.azmk8s.io"));
        save("limits", limits, 204);
        mvc.perform(as("asha", post("/api/onboarding/test")).content("{\"server\":\"https://example.com\",\"token\":\"abc\"}")).andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail", containsString("not allowed to connect")));
        limits.put("automateHours", 30);
        limits.put("suggestHours", 40);
        save("limits", limits, 400);
        limits.put("automateHours", 5000);
        save("limits", limits, 400);
    }

    @Test
    void lockoutFollowsTheSettingsAndTheVisitorsOwnAddress() throws Exception {
        Map<String, Object> sessions = new java.util.HashMap<>(Map.of("hours", 8, "idleMinutes", 20, "failures", 3, "addressFailures", 5, "lockoutMinutes", 15, "addressHeader", "True-Client-IP"));
        save("sessions", sessions, 204);
        for (int i = 0; i < 5; i++) {
            login("nobody" + i + "@example.com", "198.51.100.7").andExpect(status().isUnauthorized());
        }
        login("someone@example.com", "198.51.100.7").andExpect(status().isTooManyRequests());
        login("someone@example.com", "198.51.100.8").andExpect(status().isUnauthorized()); // another visitor behind the same network
        mvc.perform(get("/api/session").cookie(signedIn("asha.raman@example.com"))).andExpect(status().isOk());
        assertThat(db.sql("select count(*) from spring_session where max_inactive_interval = 1200").query(Integer.class).single()).isPositive();
        sessions.put("idleMinutes", 600);
        save("sessions", sessions, 400);
    }

    private Cookie signedIn(String mail) throws Exception {
        return mvc.perform(post("/api/auth/login").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(Json.write(Map.of("mail", mail, "password", "kro-sample")))).andExpect(status().isNoContent()).andReturn().getResponse().getCookie("SESSION");
    }

    private org.springframework.test.web.servlet.ResultActions login(String mail, String address) throws Exception {
        return mvc.perform(post("/api/auth/login").with(csrf()).header("True-Client-IP", address).contentType(MediaType.APPLICATION_JSON).content(Json.write(Map.of("mail", mail, "password", "wrong"))));
    }

    @Test
    void queriesCanBeReplacedAndPutBack() throws Exception {
        String usual = settings.usualQueries().get("rps");
        save("queries", Map.of("rps", "sum(rate(my_requests[5m]))"), 204);
        mvc.perform(as("asha", get("/api/settings/system"))).andExpect(jsonPath("$.queries.rps", is("sum(rate(my_requests[5m]))"))).andExpect(jsonPath("$.usualQueries.rps", is(usual)));
        save("queries", Map.of("rps", " "), 204);
        assertThat(settings.queries().get("rps")).isEqualTo(usual);
        mvc.perform(as("asha", post("/api/settings/queries/try")).content("{\"cluster\":\"aks-retail-prod-cin\",\"query\":\"up\"}")).andExpect(status().isOk()).andExpect(jsonPath("$.problem", notNullValue()));
    }

    @Test
    void microsoftSignInIsSetUpWithoutARestart() throws Exception {
        assertThat(clients.findByRegistrationId("entra")).isNull();
        save("entra", Map.of("enabled", true, "tenantId", "common", "clientId", "app", "clientSecret", "test-secret"), 400);
        save("entra", Map.of("enabled", true, "tenantId", TENANT, "clientId", "app"), 400);
        save("entra", Map.of("enabled", true, "tenantId", TENANT, "clientId", "app", "clientSecret", "test-secret"), 204);
        assertThat(clients.findByRegistrationId("entra").getClientSecret()).isEqualTo("test-secret");
        assertThat(clients.findByRegistrationId("entra").getProviderDetails().getJwkSetUri()).contains(TENANT);
        String view = mvc.perform(as("asha", get("/api/settings/system"))).andExpect(jsonPath("$.entra.hasSecret", is(true))).andReturn().getResponse().getContentAsString();
        assertThat(view).doesNotContain("test-secret");
        save("entra", Map.of("enabled", false), 204);
        assertThat(clients.has("entra")).isFalse();
    }

    // ---- without streams ----

    private String pod(String ns, String start) throws Exception {
        List<?> pods = Json.read(mvc.perform(as("asha", get("/api/clusters/aks-retail-prod-sin/resources/pods"))).andReturn().getResponse().getContentAsString(), List.class);
        return pods.stream().map(p -> (Map<?, ?>) ((Map<?, ?>) p).get("metadata")).filter(m -> ns.equals(m.get("namespace")) && String.valueOf(m.get("name")).startsWith(start)).map(m -> String.valueOf(m.get("name"))).findFirst().orElseThrow();
    }

    @Test
    void logsCanBePolled() throws Exception {
        save("connection", Map.of("live", "poll", "seconds", 2), 204);
        save("connection", Map.of("live", "guess", "seconds", 2), 400);
        mvc.perform(as("mei", get("/api/session"))).andExpect(jsonPath("$.connection.live", is("poll")));
        String path = "/api/clusters/aks-retail-prod-sin/logs/checkout/since?pod=" + pod("checkout", "cart-");
        List<?> first = lines(path + "&tail=50");
        assertThat(first).isNotEmpty();
        String last = text(first.getLast()).split(" ")[0];
        Thread.sleep(3000);
        List<?> next = lines(path + "&after=" + last);
        assertThat(next).isNotEmpty().allMatch(l -> java.time.Instant.parse(text(l).split(" ")[0]).isAfter(java.time.Instant.parse(last)));
    }

    private List<?> lines(String path) throws Exception {
        return (List<?>) Json.readMap(mvc.perform(as("asha", get(path))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("lines");
    }

    private static String text(Object line) {
        return String.valueOf(((Map<?, ?>) line).get("text"));
    }

    @Test
    void aShellWorksInSingleRequests() throws Exception {
        Cookie session = signedIn("asha.raman@example.com");
        String start = Json.write(Map.of("cluster", "aks-retail-prod-sin", "ns", "checkout", "pod", pod("checkout", "cart-"), "container", "cart"));
        mvc.perform(as("mei", post("/api/shell")).content(start)).andExpect(status().isForbidden());
        String id = String.valueOf(Json.readMap(mvc.perform(post("/api/shell").with(csrf()).contentType(MediaType.APPLICATION_JSON).cookie(session).content(start)).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id"));
        mvc.perform(post("/api/shell/" + id + "/input").with(csrf()).contentType(MediaType.APPLICATION_JSON).cookie(session).content(Json.write(Map.of("columns", 80, "rows", 24, "bytes", Base64.getEncoder().encodeToString("echo hello-there\r".getBytes(StandardCharsets.UTF_8)))))).andExpect(status().isNoContent());
        StringBuilder all = new StringBuilder();
        long from = 0;
        for (int i = 0; i < 10 && all.toString().split("hello-there", -1).length < 3; i++) {
            Map<String, Object> out = Json.readMap(mvc.perform(post("/api/shell/" + id + "/output").with(csrf()).contentType(MediaType.APPLICATION_JSON).cookie(session).content("{\"from\":" + from + "}")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
            all.append(new String(Base64.getDecoder().decode(String.valueOf(out.get("bytes"))), StandardCharsets.UTF_8));
            from = ((Number) out.get("next")).longValue();
        }
        assertThat(all.toString().split("hello-there", -1).length).isGreaterThanOrEqualTo(3); // what was typed, and the answer
        mvc.perform(post("/api/shell/" + id + "/input").with(csrf()).contentType(MediaType.APPLICATION_JSON).cookie(signedIn("asha.raman@example.com")).content("{}")).andExpect(status().isNotFound()); // another session
        mvc.perform(post("/api/shell/" + id + "/close").with(csrf()).contentType(MediaType.APPLICATION_JSON).cookie(session)).andExpect(status().isNoContent());
        mvc.perform(post("/api/shell/" + id + "/output").with(csrf()).contentType(MediaType.APPLICATION_JSON).cookie(session).content("{\"from\":0}")).andExpect(status().isNotFound());
        mvc.perform(as("asha", get("/api/audit?limit=20"))).andExpect(content -> assertThat(content.getResponse().getContentAsString()).contains("Closed shell"));
    }

    @Test
    void trafficNamesWhoMeasuredIt() throws Exception {
        String base = "/api/clusters/aks-retail-prod-sin/traffic?ns=%s&workload=%s&pod=%s";
        mvc.perform(as("asha", get(base.formatted("payments", "ledger", pod("payments", "ledger"))))).andExpect(jsonPath("$.source", is("Istio"))).andExpect(jsonPath("$.series.rps", notNullValue()));
        mvc.perform(as("asha", get(base.formatted("checkout", "order-worker", pod("checkout", "order-worker"))))).andExpect(jsonPath("$.source", nullValue())).andExpect(jsonPath("$.series.lag", notNullValue()));
        mvc.perform(as("asha", get("/api/clusters/aks-retail-prod-sin/traffic").param("ns", "x").param("workload", "a\"}").param("pod", "a"))).andExpect(status().isBadRequest());
    }
}
