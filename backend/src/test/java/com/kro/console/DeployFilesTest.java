package com.kro.console;

import static org.assertj.core.api.Assertions.assertThat;

import io.fabric8.kubernetes.api.model.GenericKubernetesResource;
import io.fabric8.kubernetes.api.model.HasMetadata;
import io.fabric8.kubernetes.api.model.apps.Deployment;
import io.fabric8.kubernetes.client.utils.Serialization;
import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Reads the deployment files the way a cluster would, because there may be none at hand to try them on. */
class DeployFilesTest {
    private static final Path FOLDER = Path.of("../deploy/kubernetes");

    private static List<HasMetadata> read(String file) throws Exception {
        List<HasMetadata> all = new ArrayList<>();
        for (String part : Files.readString(FOLDER.resolve(file)).split("(?m)^---\\R")) {
            all.add(Serialization.unmarshal(part));
        }
        return all;
    }

    @Test
    void everyFileHoldsKnownFieldsOnly() throws Exception {
        try (var files = Files.list(FOLDER)) {
            for (Path f : files.filter(p -> !p.endsWith("kustomization.yaml")).toList()) {
                for (HasMetadata o : read(f.getFileName().toString())) {
                    assertThat(o.getMetadata().getName()).as(f.toString()).isNotBlank();
                    if (!(o instanceof GenericKubernetesResource)) {
                        assertThat(unknown(o, o.getKind())).as(f.toString()).isEmpty();
                    }
                }
            }
        }
    }

    /** Names of fields that Kubernetes does not have, which are usually typing mistakes. */
    private static List<String> unknown(Object o, String at) throws IllegalAccessException {
        List<String> out = new ArrayList<>();
        if (o instanceof Collection<?> list) {
            for (Object x : list) {
                out.addAll(unknown(x, at + "[]"));
            }
        } else if (o != null && o.getClass().getName().startsWith("io.fabric8.")) {
            for (Class<?> c = o.getClass(); c != Object.class; c = c.getSuperclass()) {
                for (Field f : c.getDeclaredFields()) {
                    if (java.lang.reflect.Modifier.isStatic(f.getModifiers()) || c.isEnum()) {
                        continue;
                    }
                    f.setAccessible(true);
                    Object value = f.get(o);
                    if (f.getName().equals("additionalProperties")) {
                        ((Map<?, ?>) value).keySet().forEach(k -> out.add(at + "." + k));
                    } else {
                        out.addAll(unknown(value, at + "." + f.getName()));
                    }
                }
            }
        }
        return out;
    }

    @Test
    void theKustomizationListsFilesThatExistAndSetsTheImage() throws Exception {
        Map<?, ?> k = Serialization.unmarshal(Files.readString(FOLDER.resolve("kustomization.yaml")), Map.class);
        for (Object file : (List<?>) k.get("resources")) {
            assertThat(FOLDER.resolve(String.valueOf(file))).exists();
        }
        Deployment d = read("deployment.yaml").stream().filter(Deployment.class::isInstance).map(Deployment.class::cast).findFirst().orElseThrow();
        assertThat(((Map<?, ?>) ((List<?>) k.get("images")).getFirst()).get("name")).isEqualTo(d.getSpec().getTemplate().getSpec().getContainers().getFirst().getImage());
        assertThat(d.getSpec().getTemplate().getSpec().getContainers().getFirst().getEnvFrom().getFirst().getConfigMapRef().getName()).isEqualTo("kro-console");
    }
}
