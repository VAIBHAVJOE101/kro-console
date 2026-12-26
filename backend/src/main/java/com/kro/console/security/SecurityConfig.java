package com.kro.console.security;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.security.oauth2.client.oidc.authentication.OidcIdTokenDecoderFactory;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtDecoderFactory;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClient;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizedClientRepository;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;

@Configuration
class SecurityConfig {
    private static final Logger LOG = LoggerFactory.getLogger(SecurityConfig.class);
    private static final String CONTENT_POLICY = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

    /** The provider's token is only needed while signing in, so it is not kept. */
    private static final class ForgetTokens implements OAuth2AuthorizedClientRepository {
        @Override
        public <T extends OAuth2AuthorizedClient> T loadAuthorizedClient(String id, Authentication person, HttpServletRequest request) {
            return null;
        }

        @Override
        public void saveAuthorizedClient(OAuth2AuthorizedClient client, Authentication person, HttpServletRequest request, HttpServletResponse response) {}

        @Override
        public void removeAuthorizedClient(String id, Authentication person, HttpServletRequest request, HttpServletResponse response) {}
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    /** Spring keeps one token check per provider for good. A tenant or client changed on the Settings page needs a new one. */
    @Bean
    JwtDecoderFactory<ClientRegistration> tokenChecks() {
        Map<String, JwtDecoder> known = new ConcurrentHashMap<>();
        return r -> known.computeIfAbsent(r.getClientId() + " " + r.getProviderDetails().getJwkSetUri(), k -> new OidcIdTokenDecoderFactory().createDecoder(r));
    }

    /** Sign-in is handled by SignInService. Without this bean Spring Boot would invent a default user. */
    @Bean
    UserDetailsService noDefaultUser() {
        return name -> {
            throw new UsernameNotFoundException(name);
        };
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http, OAuthClients clients, SignInService signIn, @Value("${management.server.port}") int managementPort) throws Exception {
        http.authorizeHttpRequests(a -> a.dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
                        .requestMatchers("/api/auth/**").permitAll()
                        .requestMatchers("/api/**").authenticated()
                        // Health and metrics are open on their own port, which is not published.
                        .requestMatchers(r -> r.getRequestURI().startsWith("/actuator") && r.getLocalPort() != managementPort).denyAll()
                        .anyRequest().permitAll()) // the built frontend
                .csrf(c -> c.spa())
                .headers(h -> h.contentSecurityPolicy(p -> p.policyDirectives(CONTENT_POLICY))
                        .referrerPolicy(r -> r.policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.SAME_ORIGIN))
                        .permissionsPolicyHeader(p -> p.policy("camera=(), geolocation=(), microphone=(), payment=(), usb=()")))
                .exceptionHandling(e -> e.authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
                .requestCache(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable);
        // Always on, because GitHub can be configured while the backend runs. An unconfigured provider has no registration.
        http.oauth2Login(o -> o.clientRegistrationRepository(clients)
                    .authorizedClientRepository(new ForgetTokens())
                    .loginPage("/")
                    .userInfoEndpoint(u -> u.userService(clients::loadGitHubUser))
                    .successHandler((request, response, authentication) -> {
                        OAuth2AuthenticationToken token = (OAuth2AuthenticationToken) authentication;
                        OAuthClients.SignedIn who = OAuthClients.person(token.getAuthorizedClientRegistrationId(), token.getPrincipal());
                        signIn.withProvider(request, response, who.person(), who.login());
                        response.sendRedirect("/");
                    })
                    .failureHandler((request, response, error) -> {
                        if (error instanceof OAuthClients.NotAMember refused) {
                            signIn.refused(request, refused.person, refused.getMessage());
                            response.sendRedirect("/#/signin-refused");
                        } else {
                            LOG.warn("A sign-in through a provider failed: {}", error.getMessage());
                            response.sendRedirect("/#/signin-failed");
                        }
                    }));
        return http.build();
    }
}
