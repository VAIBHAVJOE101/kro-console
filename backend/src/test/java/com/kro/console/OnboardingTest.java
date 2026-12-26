package com.kro.console;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasItem;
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
import com.kro.console.support.Json;
import com.kro.console.support.KroProperties;
import com.kro.console.support.SecretBox;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** Connecting a cluster by API server address and service account token. */
@SpringBootTest
@AutoConfigureMockMvc
class OnboardingTest extends DatabaseTest {
    private static final String REVIEW = "POST /apis/authorization.k8s.io/v1/selfsubjectaccessreviews";
    private static final String ID = "real-one";
    @Autowired private MockMvc mvc;
    @Autowired private JdbcClient db;
    @Autowired private AccessStore access;
    private FakeCluster server;

    @BeforeEach
    void start() throws Exception {
        server = new FakeCluster();
        server.token = token("kro-console", Duration.ofDays(5));
        server.on(REVIEW, Map.of("status", Map.of("allowed", true)));
        for (String path : List.of("nodes", "pods", "namespaces", "secrets")) {
            server.on("GET /api/v1/" + path, Map.of("items", List.of()));
        }
    }

    @AfterEach
    void stop() throws Exception {
        mvc.perform(as("asha", delete("/api/clusters/" + ID)));
        server.close();
    }

    private static String token(String account, Duration life) {
        Base64.Encoder e = Base64.getUrlEncoder().withoutPadding();
        String claims = Json.write(Map.of("sub", "system:serviceaccount:kro-system:" + account, "exp", Instant.now().plus(life).getEpochSecond()));
        return e.encodeToString("{\"alg\":\"none\"}".getBytes(StandardCharsets.UTF_8)) + "." + e.encodeToString(claims.getBytes(StandardCharsets.UTF_8)) + ".c2lnbmF0dXJl";
    }

    private static MockHttpServletRequestBuilder as(String person, MockHttpServletRequestBuilder request) {
        return request.with(user(person)).with(csrf()).contentType(MediaType.APPLICATION_JSON);
    }

    private String body(String token) {
        return Json.write(new HashMap<>(Map.of("server", server.url() + "/", "token", token, "id", ID, "environment", "dev", "newSubscription", "Mine", "group", "checkout-developers", "role", "viewer")));
    }

    private void connect() throws Exception {
        mvc.perform(as("asha", post("/api/onboarding/kubernetes")).content(body(server.token))).andExpect(status().isCreated());
    }

    @Test
    void testsTheConnectionAndReportsTheAccount() throws Exception {
        mvc.perform(as("asha", post("/api/onboarding/test")).content(body(server.token))).andExpect(status().isOk())
                .andExpect(jsonPath("$.version", is("1.35.2"))).andExpect(jsonPath("$.account", is("kro-system/kro-console"))).andExpect(jsonPath("$.permissions[0].allowed", is(true)));
    }

    @Test
    void storesTheTokenEncryptedAndNeverShowsIt() throws Exception {
        connect();
        String sealed = db.sql("select token_sealed from cluster where id = ?").param(ID).query(String.class).single();
        assertThat(sealed).startsWith("v1.").doesNotContain(server.token);
        assertThat(db.sql("select body from audit_event").query(String.class).list()).noneMatch(b -> b.contains(server.token));
        mvc.perform(as("asha", get("/api/clusters/" + ID + "/resources/nodes"))).andExpect(status().isOk());
        mvc.perform(as("asha", get("/api/fleet"))).andExpect(content().string(not(containsString(server.token)))).andExpect(jsonPath("$.clusters[*].id", hasItem(ID)));
        mvc.perform(as("asha", get("/api/alerts"))).andExpect(jsonPath("$[*].alert.rule", hasItem("ClusterTokenExpiring")));
    }

    @Test
    void replacesATokenOnlyWhenTheNewOneWorks() throws Exception {
        connect();
        String old = server.token;
        server.token = token("rotated", Duration.ofDays(90)); // the old one is now revoked
        mvc.perform(as("asha", put("/api/clusters/" + ID + "/credentials")).content(Json.write(Map.of("token", old)))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail", containsString("did not accept")));
        mvc.perform(as("asha", put("/api/clusters/" + ID + "/credentials")).content(Json.write(Map.of("token", server.token)))).andExpect(status().isOk()).andExpect(jsonPath("$.account", is("kro-system/rotated")));
        mvc.perform(as("asha", get("/api/clusters/" + ID + "/resources/pods"))).andExpect(status().isOk());
    }

    @Test
    void refusesUnsafeOrUselessInput() throws Exception {
        for (String url : List.of("http://10.0.0.1:6443", "https://169.254.169.254", "https://user:pw@10.0.0.1", "https://10.0.0.1/?x=1", "ftp://10.0.0.1", "nonsense")) {
            mvc.perform(as("asha", post("/api/onboarding/test")).content(Json.write(Map.of("server", url, "token", "abc")))).andExpect(status().isBadRequest());
        }
        mvc.perform(as("asha", post("/api/onboarding/test")).content(body(token("x", Duration.ofDays(-1))))).andExpect(jsonPath("$.detail", containsString("expired")));
        mvc.perform(as("asha", post("/api/onboarding/test")).content(body("not the token".replace(" ", "")))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail", containsString("did not accept")));
        mvc.perform(as("asha", post("/api/onboarding/test")).content(Json.write(Map.of("server", server.url(), "token", server.token, "certificate", "rubbish")))).andExpect(jsonPath("$.detail", containsString("CA certificate")));
        mvc.perform(as("asha", post("/api/onboarding/kubernetes")).content(body(server.token).replace("{", "{\"prometheusUrl\":\"http://169.254.169.254\","))).andExpect(status().isBadRequest());
        server.on(REVIEW, Map.of("status", Map.of("allowed", false)));
        mvc.perform(as("asha", post("/api/onboarding/test")).content(body(server.token))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.detail", containsString("may not list pods, nodes, namespaces")));
        mvc.perform(as("mei", post("/api/onboarding/test")).content(body(server.token))).andExpect(status().isForbidden());
    }

    @Test
    void disconnectingRemovesGrantsOnTheCluster() throws Exception {
        connect();
        assertThat(access.grants()).anyMatch(g -> ID.equals(g.scope().cluster()));
        mvc.perform(as("asha", delete("/api/clusters/" + ID))).andExpect(status().isNoContent());
        assertThat(access.grants()).noneMatch(g -> ID.equals(g.scope().cluster()));
    }

    @Test
    void keysCanBeReplacedAndTokensCannotBeMoved() {
        String second = Base64.getEncoder().encodeToString("another key of exactly 32 bytes!".getBytes(StandardCharsets.UTF_8));
        String sealed = box(KEY, List.of()).seal("secret", "a");
        SecretBox newer = box(second, List.of(KEY));
        assertThat(newer.open(sealed, "a")).isEqualTo("secret");
        assertThat(newer.current(sealed)).isFalse();
        assertThatThrownBy(() -> newer.open(sealed, "b")).hasMessageContaining("altered");
        assertThatThrownBy(() -> box(second, List.of()).open(sealed, "a")).hasMessageContaining("does not have");
        assertThatThrownBy(() -> box("c2hvcnQ=", List.of())).hasMessageContaining("32 random bytes");
    }

    private static SecretBox box(String key, List<String> old) {
        return new SecretBox(new KroProperties(false, null, null, null, new KroProperties.Encryption(key, old), null, null), "jdbc:postgresql://localhost/test");
    }
}
