package com.kro.console;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.empty;
import static org.hamcrest.Matchers.everyItem;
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
import com.kro.console.audit.AuditEvent;
import com.kro.console.audit.AuditLog;
import jakarta.servlet.http.Cookie;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;

/** The rules that must hold for every client: who may do what, and that it is written down. */
@SpringBootTest
@AutoConfigureMockMvc
class ApiTest extends DatabaseTest {
    private static final String CLUSTER = "/api/clusters/aks-retail-prod-cin";
    private static final String DEPLOYMENT = CLUSTER + "/resources/deployments/checkout/checkout-api";
    @Autowired private MockMvc mvc;
    @Autowired private AuditLog audit;
    @Autowired private JdbcClient db;
    @Autowired private AccessStore access;
    @Autowired private PlatformTransactionManager transactions;

    private static MockHttpServletRequestBuilder as(String person, MockHttpServletRequestBuilder request) {
        return request.with(user(person)).with(csrf()).contentType(MediaType.APPLICATION_JSON);
    }

    @Test
    void nothingIsReadableWithoutSigningIn() throws Exception {
        for (String path : new String[] {"/api/session", "/api/fleet", "/api/audit", "/api/access", CLUSTER, DEPLOYMENT}) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        }
        mvc.perform(get("/api/fleet").with(user("nobody"))).andExpect(status().isUnauthorized());
    }

    @Test
    void passwordSignInStartsASessionAndLocksAfterFiveFailures() throws Exception {
        String body = "{\"mail\":\"%s\",\"password\":\"%s\"}";
        Cookie session = mvc.perform(post("/api/auth/login").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body.formatted("farah.siddiqui@example.com", "kro-sample")))
                .andExpect(status().isNoContent()).andReturn().getResponse().getCookie("SESSION");
        mvc.perform(get("/api/session").cookie(session)).andExpect(status().isOk()).andExpect(jsonPath("$.person.id", is("farah")));
        assertThat(db.sql("select count(*) from spring_session").query(Integer.class).single()).isPositive(); // so other backends know it too
        db.sql("update spring_session set creation_time = creation_time - 13 * 3600 * 1000").update();
        mvc.perform(get("/api/session").cookie(session)).andExpect(status().isUnauthorized());
        for (int i = 0; i < 5; i++) {
            mvc.perform(post("/api/auth/login").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body.formatted("lars.nyberg@example.com", "wrong"))).andExpect(status().isUnauthorized());
        }
        mvc.perform(post("/api/auth/login").with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body.formatted("lars.nyberg@example.com", "kro-sample"))).andExpect(status().isTooManyRequests());
    }

    @Test
    void changesNeedACsrfToken() throws Exception {
        mvc.perform(post(DEPLOYMENT + "/actions/restart").with(user("asha"))).andExpect(status().isForbidden());
    }

    @Test
    void developersOnlySeeTheirNamespaces() throws Exception {
        mvc.perform(as("mei", get(CLUSTER + "/resources/pods"))).andExpect(status().isOk()).andExpect(jsonPath("$[*].metadata.namespace", everyItem(is("checkout"))));
        mvc.perform(as("mei", get("/api/clusters/aks-shared-prod"))).andExpect(status().isForbidden());
        mvc.perform(as("mei", get(CLUSTER + "/resources/secrets"))).andExpect(jsonPath("$", empty()));
    }

    @Test
    void refusedChangesAreRecorded() throws Exception {
        mvc.perform(as("mei", delete(DEPLOYMENT))).andExpect(status().isForbidden()).andExpect(jsonPath("$.detail", containsString("delete")));
        mvc.perform(as("mei", get("/api/audit").param("result", "Denied").param("object", "checkout-api"))).andExpect(jsonPath("$[0].event.action", is("Tried to delete deployment")));
    }

    @Test
    void secretValuesStayHiddenUntilRevealed() throws Exception {
        String secret = CLUSTER + "/resources/secrets/checkout/checkout-api-credentials";
        mvc.perform(as("asha", get(secret))).andExpect(jsonPath("$.data.DB_PASSWORD", is("<hidden>")));
        mvc.perform(as("asha", post(secret + "/reveal")).content("{\"field\":\"DB_USER\"}")).andExpect(jsonPath("$.value", is("svc_checkout_api")));
        mvc.perform(as("asha", get("/api/audit").param("object", "checkout-api-credentials"))).andExpect(jsonPath("$[0].event.action", is("Revealed secret value DB_USER")))
                .andExpect(content().string(not(containsString("svc_checkout_api"))));
    }

    @Test
    void nobodyGrantsMoreThanTheyManage() throws Exception {
        String admin = "{\"who\":\"user:mei\",\"role\":\"admin\",\"scope\":{}}";
        mvc.perform(as("mei", post("/api/access/grants")).content(admin)).andExpect(status().isForbidden());
        mvc.perform(as("tomas", post("/api/access/grants")).content(admin)).andExpect(status().isForbidden());
        mvc.perform(as("asha", delete("/api/access/grants/sample-b1"))).andExpect(status().isConflict()); // the last admin
        mvc.perform(as("asha", put("/api/access/roles/admin")).content("{\"name\":\"x\",\"permissions\":{},\"platform\":[]}")).andExpect(status().isConflict());
    }

    @Test
    void viewingAsSomeoneBorrowsOnlyTheirRights() throws Exception {
        mvc.perform(as("mei", post("/api/session/view-as")).content("{\"person\":\"asha\"}")).andExpect(status().isForbidden());
        Cookie session = mvc.perform(as("asha", post("/api/session/view-as")).content("{\"person\":\"mei\"}")).andExpect(status().isNoContent()).andReturn().getResponse().getCookie("SESSION");
        mvc.perform(as("asha", delete(DEPLOYMENT).cookie(session))).andExpect(status().isForbidden());
        mvc.perform(as("asha", get("/api/session").cookie(session))).andExpect(jsonPath("$.person.id", is("mei"))).andExpect(jsonPath("$.real.id", is("asha")));
    }

    @Test
    void editsBasedOnOldDataAreRejected() throws Exception {
        String config = CLUSTER + "/resources/deployments/catalog/catalog-api";
        String old = mvc.perform(as("asha", get(config))).andReturn().getResponse().getContentAsString();
        mvc.perform(as("asha", post(config + "/actions/scale")).content("{\"replicas\":6}")).andExpect(status().isOk());
        mvc.perform(as("asha", put(config)).content(old)).andExpect(status().isConflict());
    }

    @Test
    void overlappingRolloutsStillEndWithAllPods() throws Exception {
        for (String action : new String[] {"restart", "restart", "restart"}) {
            mvc.perform(as("asha", post(DEPLOYMENT + "/actions/" + action))).andExpect(status().isOk());
        }
        Thread.sleep(9_000);
        mvc.perform(as("asha", get(DEPLOYMENT))).andExpect(jsonPath("$.status.replicas", is(4)));
    }

    @Test
    void theAuditLogNoticesTampering() {
        assertThat(audit.verify().broken()).isEmpty();
        String body = db.sql("select body from audit_event where seq = 5").query(String.class).single();
        if (!H2) {
            assertThatThrownBy(() -> db.sql("delete from audit_event where seq = 5").update()).hasMessageContaining("append-only");
            db.sql("alter table audit_event disable trigger all").update(); // what someone with the database password could do
        }
        db.sql("update audit_event set body = ? where seq = 5").param(body + " ").update();
        assertThat(audit.verify().broken()).contains(5L);
        db.sql("update audit_event set body = ? where seq = 5").param(body).update();
        if (!H2) {
            db.sql("alter table audit_event enable trigger all").update();
        }
        assertThat(audit.verify().broken()).isEmpty();
    }

    @Test
    void severalBackendsKeepOneAuditChain() {
        List<AuditLog> backends = List.of(audit, new AuditLog(db, transactions), new AuditLog(db, transactions));
        long before = audit.verify().entries();
        IntStream.range(0, 90).parallel().forEach(i -> backends.get(i % 3).append(new AuditEvent.Builder(access.person("asha").orElseThrow(), "127.0.0.1", "Test").read("Entry " + i).build()));
        assertThat(audit.verify().entries()).isGreaterThanOrEqualTo(before + 90);
        assertThat(audit.verify().broken()).isEmpty();
    }
}
