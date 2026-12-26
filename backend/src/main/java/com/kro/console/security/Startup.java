package com.kro.console.security;

import com.kro.console.access.AccessStore;
import com.kro.console.access.Person;
import com.kro.console.cluster.ClusterStore;
import com.kro.console.sample.SampleSeeder;
import com.kro.console.settings.SettingsStore;
import com.kro.console.support.KroProperties;
import com.kro.console.support.SecretBox;
import java.net.InetAddress;
import java.time.Instant;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

/** Prepares roles, sample data and the first admin before the server accepts requests, and refuses unsafe settings. */
@Component
class Startup implements SmartLifecycle {
    static final String DEFAULT_SAMPLE_PASSWORD = "kro-sample";
    private static final Logger LOG = LoggerFactory.getLogger(Startup.class);
    private final AccessStore store;
    private final SignInService signIn;
    private final PasswordEncoder encoder;
    private final KroProperties properties;
    private final ObjectProvider<SampleSeeder> sample;
    private final InetAddress address;
    private final ClusterStore clusters;
    private final SecretBox secrets;
    private final boolean h2;
    private final SettingsStore settings;
    private final GitHubAccess gitHub;
    private boolean running;

    Startup(AccessStore store, SignInService signIn, PasswordEncoder encoder, KroProperties properties, ObjectProvider<SampleSeeder> sample, @Value("${server.address:0.0.0.0}") InetAddress address, ClusterStore clusters, SecretBox secrets, @Value("${spring.datasource.url}") String database, SettingsStore settings, GitHubAccess gitHub) {
        this.settings = settings;
        this.gitHub = gitHub;
        this.h2 = database.startsWith("jdbc:h2:");
        this.clusters = clusters;
        this.secrets = secrets;
        this.store = store;
        this.signIn = signIn;
        this.encoder = encoder;
        this.properties = properties;
        this.sample = sample;
        this.address = address;
    }

    /** Before the web server, which starts in one of the last phases. */
    @Override
    public int getPhase() {
        return 0;
    }

    @Override
    public void start() {
        running = true;
        boolean samples = properties.sample().enabled();
        if (properties.production() && samples) {
            throw new IllegalStateException("Sample data must stay off in production. Remove KRO_SAMPLE.");
        }
        if (properties.production() && h2) {
            throw new IllegalStateException("Production needs PostgreSQL. Set KRO_DB_URL to jdbc:postgresql://host/kro");
        }
        if (properties.production() && !secrets.ready()) {
            throw new IllegalStateException("KRO_ENCRYPTION_KEY is required in production. Create one with: openssl rand -base64 32");
        }
        if (samples && !address.isLoopbackAddress() && properties.sample().password().equals(DEFAULT_SAMPLE_PASSWORD)) {
            throw new IllegalStateException("Sample accounts would be reachable from other computers with a published password. Set KRO_SAMPLE=false, or choose your own KRO_SAMPLE_PASSWORD.");
        }
        store.saveBuiltInRoles();
        sample.ifAvailable(s -> s.seed(encoder.encode(properties.sample().password())));
        KroProperties.Bootstrap first = properties.auth().bootstrap();
        if (!first.email().isBlank()) {
            if (first.password().length() < 12) {
                throw new IllegalStateException("KRO_ADMIN_PASSWORD must have at least 12 characters.");
            }
            String mail = first.email().trim().toLowerCase();
            Person person = new Person("password:" + mail, mail.split("@")[0], mail, "Password", "Administrator", List.of(), false, false, Instant.now());
            store.save(person);
            store.setPassword(person.id(), encoder.encode(first.password()));
            signIn.makeAdmin(person);
        }
        if (!samples && first.email().isBlank() && properties.auth().admins().isEmpty() && store.grants().isEmpty()) {
            LOG.warn("Nobody can manage this console yet. Set KRO_ADMINS, or KRO_ADMIN_EMAIL and KRO_ADMIN_PASSWORD.");
        }
        gitHub.apply();
        if (settings.gitHub().enabled() && settings.gitHub().organizations().isEmpty()) {
            LOG.warn("GitHub sign-in is on, but no organization is allowed. Only people in KRO_ADMINS can use it. Set KRO_GITHUB_ORGS or use the Settings page.");
        }
        useNewestKey();
        LOG.info("The database is {}.", h2 ? "H2, for local use. Set KRO_DB_URL to use PostgreSQL" : "PostgreSQL");
        LOG.info("Sample data is {}.", samples ? "on. Set KRO_SAMPLE=false to use only real clusters" : "off");
    }

    /** After a key change, tokens are encrypted again, so the old key can be thrown away. */
    private void useNewestKey() {
        try {
            settings.useNewestKey();
        } catch (RuntimeException e) {
            LOG.error("Some settings cannot be read. Enter their secrets again: {}", e.getMessage());
        }
        for (ClusterStore.Cluster c : clusters.clusters()) {
            String sealed = c.apiServer() == null ? null : clusters.credentials(c.id()).tokenSealed();
            if (sealed == null || secrets.current(sealed)) {
                continue;
            }
            try {
                clusters.reseal(c.id(), secrets.seal(secrets.open(sealed, c.id()), c.id()));
                LOG.info("The token of {} is now encrypted with the newest key.", c.id());
            } catch (RuntimeException e) {
                LOG.error("Cluster {} cannot be reached: {}", c.id(), e.getMessage());
            }
        }
    }

    @Override
    public void stop() {
        running = false;
    }

    @Override
    public boolean isRunning() {
        return running;
    }
}
