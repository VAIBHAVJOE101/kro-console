package com.kro.console.security;

import com.kro.console.access.Person;
import com.kro.console.cluster.K8s;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.KroProperties;
import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.config.oauth2.client.CommonOAuth2Provider;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.userinfo.DefaultOAuth2UserService;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserRequest;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.oauth2.core.user.DefaultOAuth2User;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

/**
 * GitHub and Microsoft Entra ID. Entra covers Azure DevOps, because Azure DevOps organizations sign in through it.
 * Ids and groups carry the provider's name, so one provider can never hand out another one's grants.
 * Both follow the Settings page, so a change there works without a restart.
 */
@Component
public class OAuthClients implements ClientRegistrationRepository {
    public static final String GITHUB = "github";
    public static final String ENTRA = "entra";
    private static final Logger LOG = LoggerFactory.getLogger(OAuthClients.class);
    private static final ParameterizedTypeReference<List<Map<String, Object>>> LIST = new ParameterizedTypeReference<>() {};
    private final SettingsStore settings;
    private final KroProperties properties;

    public OAuthClients(KroProperties properties, SettingsStore settings) {
        this.settings = settings;
        this.properties = properties;
        KroProperties.Client c = properties.auth().entra();
        if (c.configured() && (c.tenantId().isBlank() || List.of("common", "organizations", "consumers").contains(c.tenantId()))) {
            throw new IllegalStateException("ENTRA_TENANT_ID must be the id of your own tenant, so that accounts from other tenants cannot sign in.");
        }
    }

    private static String api(String gitHub) {
        return gitHub.equals("https://github.com") ? "https://api.github.com" : gitHub + "/api/v3"; // GitHub Enterprise Server
    }

    private ClientRegistration entra() {
        SettingsStore.Entra e = settings.entra();
        if (!e.enabled()) {
            return null;
        }
        String base = "https://login.microsoftonline.com/" + e.tenantId();
        return ClientRegistration.withRegistrationId(ENTRA).clientName("Microsoft Entra ID").clientId(e.clientId()).clientSecret(settings.entraSecret())
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE).redirectUri("{baseUrl}/login/oauth2/code/{registrationId}").scope("openid", "profile", "email")
                .authorizationUri(base + "/oauth2/v2.0/authorize").tokenUri(base + "/oauth2/v2.0/token").jwkSetUri(base + "/discovery/v2.0/keys").issuerUri(base + "/v2.0").userNameAttributeName("sub").build();
    }

    /** Null means that this provider is off. */
    @Override
    public ClientRegistration findByRegistrationId(String id) {
        if (ENTRA.equals(id)) {
            return entra();
        }
        SettingsStore.GitHub g = settings.gitHub();
        if (!GITHUB.equals(id) || !g.enabled()) {
            return null;
        }
        String gitHub = settings.gitHubUrl();
        return CommonOAuth2Provider.GITHUB.getBuilder(GITHUB).clientId(g.clientId()).clientSecret(settings.gitHubSecret()).scope("read:user", "user:email", "read:org")
                .authorizationUri(gitHub + "/login/oauth/authorize").tokenUri(gitHub + "/login/oauth/access_token").userInfoUri(api(gitHub) + "/user").build();
    }

    public boolean has(String id) {
        return ENTRA.equals(id) ? settings.entra().enabled() : settings.gitHub().enabled();
    }

    /** GitHub knows this person, but they are not in an allowed organization. Nothing about them is stored except the audit entry. */
    static final class NotAMember extends OAuth2AuthenticationException {
        final transient Person person;

        NotAMember(Person person, String reason) {
            super(new OAuth2Error("not_a_member"), reason);
            this.person = person;
        }
    }

    /** Reads the GitHub profile, checks the organizations, and turns organizations and teams into groups. */
    OAuth2User loadGitHubUser(OAuth2UserRequest request) {
        OAuth2User user = new DefaultOAuth2UserService().loadUser(request);
        JdkClientHttpRequestFactory http = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
        http.setReadTimeout(Duration.ofSeconds(10));
        RestClient api = RestClient.builder().requestFactory(http).baseUrl(api(settings.gitHubUrl())).defaultHeaders(h -> h.setBearerAuth(request.getAccessToken().getTokenValue())).defaultHeader("Accept", "application/vnd.github+json").build();
        Map<String, Object> attributes = new LinkedHashMap<>(user.getAttributes());
        List<String> groups = new ArrayList<>();
        List<String> allowed = settings.gitHub().organizations();
        String blocked = "";
        for (String organization : allowed) {
            int status = membership(api, organization);
            if (status == 200) {
                groups.add(GitHubAccess.group(organization));
            } else if (status == 403) {
                blocked = " GitHub does not let this OAuth app read " + organization + ". An owner of the organization has to approve the app.";
            }
        }
        attributes.put("teams", groups);
        if (groups.isEmpty() && !listedAdmin(GITHUB + ":" + K8s.text(attributes, "login"))) {
            throw new NotAMember(person(GITHUB, new DefaultOAuth2User(user.getAuthorities(), attributes, "id")).person, "Not an active member of " + (allowed.isEmpty() ? "any allowed organization, because none is set" : String.join(", ", allowed)) + "." + blocked);
        }
        try {
            List<Map<String, Object>> teams = api.get().uri("/user/teams?per_page=100").retrieve().body(LIST);
            for (Map<String, Object> t : teams == null ? List.<Map<String, Object>>of() : teams) {
                String organization = K8s.text(t, "organization", "login");
                if (allowed.stream().anyMatch(organization::equalsIgnoreCase)) {
                    groups.add(GITHUB + ":" + organization + "/" + K8s.text(t, "slug"));
                }
            }
        } catch (RestClientException e) {
            LOG.warn("Could not read GitHub teams, so team grants will not apply: {}", e.getMessage());
        }
        if (K8s.text(attributes, "email").isBlank()) { // most people keep it off their public profile
            try {
                List<Map<String, Object>> mails = api.get().uri("/user/emails").retrieve().body(LIST);
                (mails == null ? List.<Map<String, Object>>of() : mails).stream().filter(m -> Boolean.TRUE.equals(m.get("primary")) && Boolean.TRUE.equals(m.get("verified"))).findFirst().ifPresent(m -> attributes.put("email", m.get("email")));
            } catch (RestClientException e) {
                LOG.debug("Could not read the GitHub email address: {}", e.getMessage());
            }
        }
        return new DefaultOAuth2User(user.getAuthorities(), attributes, "id");
    }

    /** 200 only for a membership the person has accepted. An outage stops the sign-in instead of guessing. */
    private static int membership(RestClient api, String organization) {
        Integer status = api.get().uri("/user/memberships/orgs/{org}", organization).exchange((q, r) -> {
            int code = r.getStatusCode().value();
            if (code != 200) {
                return code;
            }
            Map<String, Object> found = r.bodyTo(new ParameterizedTypeReference<>() {});
            return found != null && "active".equals(found.get("state")) ? 200 : 404;
        });
        if (status == null || status != 200 && status != 403 && status != 404) {
            throw new OAuth2AuthenticationException(new OAuth2Error("github_unavailable"), "GitHub answered " + status + " when asked about " + organization + ".");
        }
        return status;
    }

    /** People named in KRO_ADMINS always get in, so a wrong organization name cannot lock everybody out. */
    boolean listedAdmin(String login) {
        return properties.auth().admins().stream().anyMatch(a -> a.trim().equalsIgnoreCase(login));
    }

    record SignedIn(Person person, String login) {}

    static SignedIn person(String registration, OAuth2User user) {
        if (registration.equals(GITHUB)) {
            Map<String, Object> a = user.getAttributes();
            String login = K8s.text(a, "login");
            String name = K8s.text(a, "name").isBlank() ? login : K8s.text(a, "name");
            // The numeric id never changes, while a login can be renamed and taken by someone else.
            Person p = new Person(GITHUB + ":" + a.get("id"), name, K8s.text(a, "email"), "GitHub", "@" + login, strings(a.get("teams")), false, false, Instant.now());
            return new SignedIn(p, GITHUB + ":" + login);
        }
        OidcUser oidc = (OidcUser) user;
        String login = oidc.getPreferredUsername() == null ? "" : oidc.getPreferredUsername();
        String id = oidc.getClaimAsString("oid") == null ? oidc.getSubject() : oidc.getClaimAsString("oid");
        List<String> groups = strings(oidc.getClaim("groups")).stream().map(g -> ENTRA + ":" + g).toList();
        String mail = oidc.getEmail() == null ? login : oidc.getEmail();
        return new SignedIn(new Person(ENTRA + ":" + id, oidc.getFullName() == null ? login : oidc.getFullName(), mail, "Microsoft Entra ID", "", groups, false, false, Instant.now()), ENTRA + ":" + login);
    }

    private static List<String> strings(Object value) {
        return value instanceof List<?> l ? l.stream().map(String::valueOf).toList() : List.of();
    }
}
