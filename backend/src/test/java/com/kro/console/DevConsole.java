package com.kro.console;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Base64;

/**
 * Starts the console together with its own PostgreSQL, for a computer without one: gradlew bootTestRun.
 * The database and the encryption key are kept in backend/data. Not for production.
 */
public class DevConsole {
    private static final int PORT = 5433;
    private static final String URL = "jdbc:postgresql://localhost:" + PORT + "/postgres?user=postgres";

    public static void main(String[] args) throws IOException {
        Path data = Path.of("data").toAbsolutePath();
        Files.createDirectories(data);
        if (!answers()) { // one may still run from a session that was stopped abruptly
            EmbeddedPostgres.builder().setPort(PORT).setDataDirectory(data.resolve("postgres")).setCleanDataDirectory(false).start();
        }
        Path key = data.resolve("encryption.key");
        if (!Files.exists(key)) {
            byte[] bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
            Files.writeString(key, Base64.getEncoder().encodeToString(bytes));
        }
        System.setProperty("KRO_DB_URL", URL);
        System.setProperty("KRO_DB_USER", "postgres");
        if (System.getenv("KRO_ENCRYPTION_KEY") == null) {
            System.setProperty("KRO_ENCRYPTION_KEY", Files.readString(key).trim());
        }
        ConsoleApplication.main(args);
    }

    private static boolean answers() {
        try (var connection = DriverManager.getConnection(URL)) {
            return connection.isValid(2);
        } catch (SQLException e) {
            return false;
        }
    }
}
