package com.kro.console;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.not;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.kro.console.access.AccessStore;
import com.kro.console.notify.AlertWatch;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.Json;
import jakarta.servlet.http.Cookie;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.util.UriComponentsBuilder;

/** Subscriptions, the Settings page, GitHub organizations, notifications and access requests. */
@SpringBootTest
@AutoConfigureMockMvc
class SettingsTest extends DatabaseTest {
    private static final String SECRET = "a-client-secret-for-tests";
    @Autowired private MockMvc mvc;
    @Autowired private JdbcClient db;
    @Autowired private AccessStore access;
    @Autowired private SettingsStore settings;
    @Autowired private AlertWatch watch;
    private FakeCluster hook;
    private FakeMail mail;

    @BeforeEach
    void start() throws Exception {
        db.sql("delete from app_setting").update();
        db.sql("delete from notification").update();
        db.sql("delete from announced_alert").update();
        db.sql("delete from access_request").update();
        settings.save(SettingsStore.REQUESTS, new SettingsStore.Requests(true, List.of()), "test"); // also empties the cache
        hook = new FakeCluster();
        hook.on("POST /hook", "");
        mail = new FakeMail();
        GITHUB.answers.clear();
        GITHUB.calls.clear();
    }

    @AfterEach
    void stop() throws Exception {
        save("github", Map.of("enabled", false, "organizations", List.of()));
        save("teams", Map.of("enabled", false));
        hook.close();
        mail.close();
    }

    private static MockHttpServletRequestBuilder as(String person, MockHttpServletRequestBuilder request) {
        return request.with(user(person)).with(csrf()).contentType(MediaType.APPLICATION_JSON);
    }

    private void save(String section, Object body) throws Exception {
        mvc.perform(as("asha", put("/api/settings/" + section)).content(Json.write(body))).andExpect(status().isNoContent());
    }

    private static void eventually(BooleanSupplier check) throws InterruptedException {
        for (int i = 0; i < 100 && !check.getAsBoolean(); i++) {
            Thread.sleep(100);
        }
        assertThat(check.getAsBoolean()).isTrue();
    }

    // ---- subscriptions ----

    @Test
    void subscriptionsAreAddedChangedAndRemoved() throws Exception {
        String body = "{\"name\":\"%s\",\"newTenant\":\"Test tenant\",\"owner\":\"Team A\",\"budget\":100}";
        mvc.perform(as("mei", post("/api/subscriptions")).content(body.formatted("Payments"))).andExpect(status().isForbidden());
        String id = Json.readMap(mvc.perform(as("asha", post("/api/subscriptions")).content(body.formatted("Payments"))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").toString();
        mvc.perform(as("asha", post("/api/subscriptions")).content(body.formatted("payments"))).andExpect(status().isConflict());
        mvc.perform(as("asha", get("/api/fleet"))).andExpect(jsonPath("$.subscriptions[*].id", hasItem(id))).andExpect(jsonPath("$.tenants[*].name", hasItem("Test tenant")));
        mvc.perform(as("mei", get("/api/fleet"))).andExpect(jsonPath("$.subscriptions[*].id", not(hasItem(id))));
        mvc.perform(as("asha", put("/api/subscriptions/" + id)).content("{\"name\":\"Payments EU\",\"newTenant\":\"Other tenant\"}")).andExpect(status().isOk()).andExpect(jsonPath("$.name", is("Payments EU")));
        mvc.perform(as("asha", get("/api/fleet"))).andExpect(jsonPath("$.tenants[*].name", not(hasItem("Test tenant"))));

        mvc.perform(as("asha", post("/api/access/grants")).content("{\"who\":\"user:lars\",\"role\":\"viewer\",\"scope\":{\"sub\":\"" + id + "\"}}")).andExpect(status().is2xxSuccessful());
        mvc.perform(as("asha", delete("/api/subscriptions/" + id))).andExpect(status().isNoContent());
        assertThat(access.grants()).noneMatch(g -> g.scope().sub().equals(id));
        String used = db.sql("select subscription from cluster fetch first 1 rows only").query(String.class).single();
        mvc.perform(as("asha", delete("/api/subscriptions/" + used))).andExpect(status().isConflict());
        mvc.perform(as("asha", get("/api/audit").param("object", "Payments EU"))).andExpect(jsonPath("$[0].event.action", is("Removed subscription")));
    }

    // ---- settings ----

    @Test
    void settingsAreForAdministratorsAndNeverShowSecrets() throws Exception {
        for (String person : List.of("mei", "tomas", "farah", "lars")) {
            mvc.perform(as(person, get("/api/settings"))).andExpect(status().isForbidden());
            mvc.perform(as(person, put("/api/settings/teams")).content("{\"enabled\":false}")).andExpect(status().isForbidden());
        }
        gitHub("viewer", "acme");
        save("teams", Map.of("enabled", true, "webhook", hook.url() + "/hook?sig=very-private"));
        mvc.perform(as("asha", get("/api/settings"))).andExpect(status().isOk()).andExpect(jsonPath("$.github.hasSecret", is(true))).andExpect(jsonPath("$.teams.hasWebhook", is(true)))
                .andExpect(content().string(not(containsString(SECRET)))).andExpect(content().string(not(containsString("very-private"))));
        mvc.perform(as("asha", get("/api/audit").param("limit", "20"))).andExpect(content().string(not(containsString(SECRET)))).andExpect(content().string(not(containsString("very-private"))));
        assertThat(db.sql("select body from app_setting").query(String.class).list()).noneMatch(b -> b.contains(SECRET) || b.contains("very-private"));
        gitHub("viewer", "acme"); // without typing the secret again
        assertThat(settings.gitHubSecret()).isEqualTo(SECRET);
    }

    @Test
    void unsafeSettingsAreRefused() throws Exception {
        for (String address : List.of("https://example.com/hook", "http://prod-1.westeurope.logic.azure.com/x", "https://acme.webhook.office.com/x", "https://x@prod-1.westeurope.logic.azure.com.example.com/", "nonsense")) {
            mvc.perform(as("asha", put("/api/settings/teams")).content(Json.write(Map.of("enabled", true, "webhook", address)))).andExpect(status().isBadRequest());
        }
        save("teams", Map.of("enabled", false, "webhook", "https://prod-1.westeurope.logic.azure.com:443/workflows/x"));
        mvc.perform(as("asha", put("/api/settings/github")).content("{\"enabled\":true,\"clientId\":\"a\",\"clientSecret\":\"b\",\"organizations\":[]}")).andExpect(status().isBadRequest());
        mvc.perform(as("asha", put("/api/settings/github")).content("{\"enabled\":true,\"clientId\":\"a\",\"clientSecret\":\"b\",\"organizations\":[\"a/../b\"]}")).andExpect(status().isBadRequest());
        mvc.perform(as("asha", put("/api/settings/github")).content("{\"enabled\":true,\"clientId\":\"a\",\"clientSecret\":\"b\",\"organizations\":[\"acme\"],\"role\":\"admin\"}")).andExpect(status().isBadRequest());
        String email = "{\"enabled\":true,\"host\":\"%s\",\"port\":25,\"security\":\"%s\",\"user\":\"u\",\"password\":\"%s\",\"from\":\"kro@example.com\",\"to\":[\"ops@example.com\"]}";
        mvc.perform(as("asha", put("/api/settings/email")).content(email.formatted("127.0.0.1", "none", "p"))).andExpect(status().isBadRequest());
        mvc.perform(as("asha", put("/api/settings/email")).content(email.formatted("169.254.169.254", "tls", "p"))).andExpect(status().isBadRequest());
        mvc.perform(as("asha", put("/api/settings/email")).content(email.formatted("127.0.0.1", "tls", "p"))).andExpect(status().isNoContent());
        mvc.perform(as("asha", put("/api/settings/email")).content(email.formatted("localhost", "tls", ""))).andExpect(status().isBadRequest()); // the stored password stays with its server
    }

    // ---- GitHub ----

    private void gitHub(String role, String... organizations) throws Exception {
        boolean known = settings.gitHub().secret() != null;
        save("github", Map.of("enabled", true, "clientId", "client-1", "clientSecret", known ? "" : SECRET, "organizations", List.of(organizations), "role", role, "subscription", ""));
    }

    private MockHttpServletResponse signIn(int id, String login) throws Exception {
        GITHUB.on("POST /login/oauth/access_token", Map.of("access_token", "t-" + id, "token_type", "bearer", "scope", "read:org,read:user,user:email"));
        GITHUB.on("GET /api/v3/user", Map.of("id", id, "login", login, "name", "Person " + id));
        GITHUB.on("GET /api/v3/user/emails", List.of(Map.of("email", login + "@example.com", "primary", true, "verified", true)));
        GITHUB.on("GET /api/v3/user/teams", List.of(Map.of("slug", "ops", "organization", Map.of("login", "acme")), Map.of("slug", "ops", "organization", Map.of("login", "elsewhere"))));
        MockHttpServletResponse away = mvc.perform(get("/oauth2/authorization/github")).andExpect(status().is3xxRedirection()).andReturn().getResponse();
        assertThat(away.getRedirectedUrl()).startsWith(GITHUB.url() + "/login/oauth/authorize").contains("client_id=client-1");
        String state = UriComponentsBuilder.fromUriString(away.getRedirectedUrl()).build(true).getQueryParams().getFirst("state");
        return mvc.perform(get("/login/oauth2/code/github").param("code", "c").param("state", java.net.URLDecoder.decode(state, java.nio.charset.StandardCharsets.UTF_8)).cookie(away.getCookie("SESSION"))).andReturn().getResponse();
    }

    private static void member(String organization, String state) {
        GITHUB.on("GET /api/v3/user/memberships/orgs/" + organization, Map.of("state", state));
    }

    @Test
    void membersOfTheOrganizationGetTheDefaultRole() throws Exception {
        mvc.perform(get("/api/auth/options")).andExpect(jsonPath("$.github", is(false)));
        gitHub("viewer", "Acme", "other");
        mvc.perform(get("/api/auth/options")).andExpect(jsonPath("$.github", is(true)));
        member("Acme", "active");
        MockHttpServletResponse in = signIn(501, "octo");
        assertThat(in.getRedirectedUrl()).isEqualTo("/");
        Cookie session = in.getCookie("SESSION");
        mvc.perform(get("/api/session").cookie(session)).andExpect(jsonPath("$.person.id", is("github:501"))).andExpect(jsonPath("$.person.mail", is("octo@example.com")));
        assertThat(access.person("github:501").orElseThrow().groups()).containsExactlyInAnyOrder("github:acme", "github:acme/ops");
        mvc.perform(get("/api/clusters/aks-retail-prod-cin/resources/pods").cookie(session)).andExpect(status().isOk());
        mvc.perform(delete("/api/clusters/aks-retail-prod-cin/resources/deployments/checkout/checkout-api").cookie(session).with(csrf())).andExpect(status().isForbidden());

        String grant = access.grants().stream().filter(g -> g.who().equals("group:github:acme")).findFirst().orElseThrow().id();
        mvc.perform(as("asha", delete("/api/access/grants/" + grant))).andExpect(status().isConflict());
        gitHub("", "Acme"); // no default role
        mvc.perform(get("/api/clusters/aks-retail-prod-cin/resources/pods").cookie(session)).andExpect(status().isForbidden());
    }

    @Test
    void everybodyElseIsTurnedAway() throws Exception {
        gitHub("viewer", "acme");
        assertThat(signIn(502, "stranger").getRedirectedUrl()).isEqualTo("/#/signin-refused");
        member("acme", "pending"); // invited, not accepted
        MockHttpServletResponse out = signIn(502, "stranger");
        assertThat(out.getRedirectedUrl()).isEqualTo("/#/signin-refused");
        if (out.getCookie("SESSION") != null) {
            mvc.perform(get("/api/session").cookie(out.getCookie("SESSION"))).andExpect(status().isUnauthorized());
        }
        assertThat(access.person("github:502")).isEmpty();
        mvc.perform(as("asha", get("/api/audit").param("result", "Denied"))).andExpect(jsonPath("$[0].event.action", is("Tried to sign in")));
        GITHUB.answers.put("GET /api/v3/user/memberships/orgs/acme", new FakeCluster.Answer(500, "{}")); // an outage lets nobody in
        assertThat(signIn(502, "stranger").getRedirectedUrl()).isEqualTo("/#/signin-failed");
        save("github", Map.of("enabled", false, "clientId", "client-1", "organizations", List.of("acme")));
        assertThat(mvc.perform(get("/oauth2/authorization/github")).andReturn().getResponse().getRedirectedUrl()).isNull();
    }

    // ---- notifications ----

    @Test
    void messagesReachTeamsAndEmailAndSurviveAnOutage() throws Exception {
        save("teams", Map.of("enabled", true, "webhook", hook.url() + "/hook"));
        save("email", Map.of("enabled", true, "host", "127.0.0.1", "port", mail.port(), "security", "none", "from", "kro@example.com", "to", List.of("ops@example.com")));
        mvc.perform(as("asha", post("/api/settings/test/teams"))).andExpect(jsonPath("$.sent", is(true)));
        mvc.perform(as("asha", post("/api/settings/test/email"))).andExpect(jsonPath("$.sent", is(true)));
        assertThat(hook.calls.getLast().body()).contains("application/vnd.microsoft.card.adaptive", "Test message");
        assertThat(mail.received.getLast()).contains("RCPT TO:<ops@example.com>", "Test message");

        hook.answers.put("POST /hook", new FakeCluster.Answer(500, ""));
        mvc.perform(as("asha", post("/api/settings/test/teams"))).andExpect(jsonPath("$.sent", is(false))).andExpect(jsonPath("$.problem", containsString("500")));
        db.sql("delete from notification").update();
        save("notices", Map.of("address", "https://kro.example.com/", "events", Map.of("critical", List.of("teams"), "changes", List.of())));
        hook.calls.clear();
        watch.look();
        watch.look(); // announced once
        eventually(() -> db.sql("select count(*) from notification where problem like '%500%'").query(Integer.class).single() == 1);
        hook.on("POST /hook", "");
        db.sql("update notification set next_at = created_at").update();
        eventually(() -> db.sql("select count(*) from notification where state = 'sent'").query(Integer.class).single() == 1);
        assertThat(hook.calls).hasSize(2);
        assertThat(hook.calls.getLast().body()).contains("https://kro.example.com/#/monitoring/alerts");
    }

    // ---- access requests ----

    @Test
    void requestsAreAnsweredBySomeoneElse() throws Exception {
        save("teams", Map.of("enabled", true, "webhook", hook.url() + "/hook"));
        save("email", Map.of("enabled", true, "host", "127.0.0.1", "port", mail.port(), "security", "none", "from", "kro@example.com", "to", List.of("ops@example.com")));
        gitHub("", "acme");
        member("acme", "active");
        Cookie session = signIn(503, "asker").getCookie("SESSION");
        hook.calls.clear();
        String body = "{\"role\":\"operator\",\"scope\":{\"cluster\":\"aks-retail-prod-cin\",\"ns\":\"checkout\"},\"hours\":8,\"wanted\":\"Restart checkout-api\",\"reason\":\"On call tonight\"}";
        String id = Json.readMap(mvc.perform(post("/api/requests").cookie(session).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").toString();
        mvc.perform(post("/api/requests").cookie(session).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isConflict());
        eventually(() -> hook.calls.stream().anyMatch(c -> c.body().contains("Person 503 requests") && c.body().contains("On call tonight")));
        eventually(() -> mail.received.stream().anyMatch(m -> m.contains("ops@example.com") && m.contains("Person 503 requests")));

        mvc.perform(as("mei", get("/api/requests"))).andExpect(jsonPath("$.requests", empty()));
        mvc.perform(as("mei", post("/api/requests/" + id + "/approve")).content("{}")).andExpect(status().isForbidden());
        mvc.perform(as("asha", get("/api/requests"))).andExpect(jsonPath("$.requests", hasSize(1))).andExpect(jsonPath("$.requests[0].mayAnswer", is(true)));
        mvc.perform(as("asha", post("/api/requests/" + id + "/approve")).content("{\"hours\":4,\"answer\":\"Good luck\"}")).andExpect(status().isOk());
        mvc.perform(as("asha", post("/api/requests/" + id + "/deny")).content("{\"answer\":\"Late\"}")).andExpect(status().isConflict());
        assertThat(access.grants()).anyMatch(g -> g.who().equals("user:github:503") && g.role().equals("operator") && g.scope().ns().equals("checkout") && g.expires() != null);
        mvc.perform(post("/api/clusters/aks-retail-prod-cin/resources/deployments/checkout/checkout-api/actions/restart").cookie(session).with(csrf())).andExpect(status().isOk());
        eventually(() -> mail.received.stream().anyMatch(m -> m.contains("asker@example.com") && m.contains("approved") && m.contains("Good luck")));
    }

    @Test
    void onlyChosenPeopleMayAskAndNobodyAnswersThemselves() throws Exception {
        String body = "{\"role\":\"%s\",\"scope\":{},\"reason\":\"Because\"}";
        save("requests", Map.of("enabled", true, "who", List.of("user:lars")));
        mvc.perform(as("mei", get("/api/session"))).andExpect(jsonPath("$.mayRequest", is(false)));
        mvc.perform(as("mei", post("/api/requests")).content(body.formatted("operator"))).andExpect(status().isForbidden());
        mvc.perform(as("lars", get("/api/session"))).andExpect(jsonPath("$.mayRequest", is(true)));
        String id = Json.readMap(mvc.perform(as("lars", post("/api/requests")).content(body.formatted("operator"))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").toString();
        mvc.perform(as("asha", post("/api/requests/" + id + "/deny")).content("{\"answer\":\"\"}")).andExpect(status().isBadRequest());
        mvc.perform(as("asha", post("/api/requests/" + id + "/deny")).content("{\"answer\":\"Not needed\"}")).andExpect(status().isOk());
        mvc.perform(as("lars", get("/api/requests"))).andExpect(jsonPath("$.requests[0].request.answer", is("Not needed")));

        String group = access.person("mei").orElseThrow().groups().getFirst();
        save("requests", Map.of("enabled", true, "who", List.of("group:" + group, "user:asha")));
        mvc.perform(as("mei", get("/api/session"))).andExpect(jsonPath("$.mayRequest", is(true)));
        String own = Json.readMap(mvc.perform(as("asha", post("/api/requests")).content(body.formatted("operator"))).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("id").toString();
        mvc.perform(as("asha", post("/api/requests/" + own + "/approve")).content("{}")).andExpect(status().isForbidden());
        mvc.perform(as("asha", delete("/api/requests/" + own))).andExpect(status().isNoContent());
        save("requests", Map.of("enabled", false, "who", List.of()));
        mvc.perform(as("mei", post("/api/requests")).content(body.formatted("operator"))).andExpect(status().isForbidden());
    }
}
