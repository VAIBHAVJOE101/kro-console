package com.kro.console.kubernetes;

import com.kro.console.cluster.K8s;
import com.kro.console.support.KroProperties;
import io.fabric8.kubernetes.client.Config;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

/**
 * The kubeconfig on the machine that runs the backend. Its contexts are the real clusters the console may connect to.
 * Kubeconfigs are never accepted from the browser, because they can name programs to run.
 */
@Component
public class Kubeconfig {
    /** The cluster the backend itself runs in, when it is deployed as a pod. */
    public static final String IN_CLUSTER = "in-cluster";
    private static final Path SERVICE_ACCOUNT = Path.of("/var/run/secrets/kubernetes.io/serviceaccount/token");

    private final Path file;

    public Kubeconfig(KroProperties properties) {
        String configured = properties.kubernetes().kubeconfig();
        String env = System.getenv("KUBECONFIG");
        file = !configured.isBlank() ? Path.of(configured)
                : env != null && !env.isBlank() ? Path.of(env.split(File.pathSeparator)[0])
                : Path.of(System.getProperty("user.home"), ".kube", "config");
    }

    public record Context(String name, String cluster, String server) {}

    public List<Context> contexts() {
        List<Context> own = Files.exists(SERVICE_ACCOUNT) ? List.of(new Context(IN_CLUSTER, "this cluster", "https://kubernetes.default.svc")) : List.of();
        if (!Files.isReadable(file)) {
            return own;
        }
        try (var in = Files.newInputStream(file)) {
            Map<String, Object> config = new Yaml(new SafeConstructor(new LoaderOptions())).load(in);
            List<Map<String, Object>> clusters = K8s.list(config, "clusters");
            return java.util.stream.Stream.concat(own.stream(), K8s.list(config, "contexts").stream().map(c -> {
                String cluster = K8s.text(c, "context", "cluster");
                String server = clusters.stream().filter(x -> cluster.equals(x.get("name"))).map(x -> K8s.text(x, "cluster", "server")).findFirst().orElse("");
                return new Context(K8s.text(c, "name"), cluster, server);
            })).toList();
        } catch (IOException | RuntimeException e) {
            LoggerFactory.getLogger(Kubeconfig.class).warn("Could not read the kubeconfig at {}: {}", file, e.getMessage());
            return own;
        }
    }

    Config config(String context) {
        return IN_CLUSTER.equals(context) ? Config.autoConfigure(null) : Config.fromKubeconfig(context, file.toFile());
    }
}
