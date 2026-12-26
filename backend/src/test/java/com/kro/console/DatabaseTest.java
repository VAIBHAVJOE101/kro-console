package com.kro.console;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.io.UncheckedIOException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** Gives a test its own database, started once for each test process: a real PostgreSQL server, or H2 in the testH2 task. */
abstract class DatabaseTest {
    static final String KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
    static final boolean H2 = "h2".equals(System.getProperty("kro.test.database"));
    private static final EmbeddedPostgres POSTGRES = H2 ? null : start();

    static final FakeCluster GITHUB = gitHub(); // answers like GitHub Enterprise Server

    private static FakeCluster gitHub() {
        try {
            return new FakeCluster();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static EmbeddedPostgres start() {
        try {
            return EmbeddedPostgres.builder().setPGStartupWait(java.time.Duration.ofSeconds(60)).start();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> H2 ? "jdbc:h2:mem:test;DB_CLOSE_DELAY=-1;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH;LOCK_TIMEOUT=10000" : POSTGRES.getJdbcUrl("postgres", "postgres"));
        registry.add("spring.datasource.username", () -> "postgres");
        registry.add("kro.auth.github.url", GITHUB::url);
        registry.add("kro.encryption.key", () -> KEY);
    }
}
