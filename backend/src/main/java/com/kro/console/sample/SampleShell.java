package com.kro.console.sample;

import com.kro.console.cluster.ClusterGateway.Shell;
import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;

/** A tiny shell that echoes like a terminal and answers a handful of commands. */
final class SampleShell implements Shell {
    private static final String PROMPT = "/app $ ";
    private final String pod;
    private final Consumer<byte[]> output;
    private final Runnable closed;
    private final StringBuilder line = new StringBuilder();
    private boolean open = true;

    SampleShell(String pod, Consumer<byte[]> output, Runnable closed) {
        this.pod = pod;
        this.output = output;
        this.closed = closed;
        print("Sample pod. Type help for the commands it knows.\r\n" + PROMPT);
    }

    @Override
    public synchronized void write(byte[] input) {
        for (char c : new String(input, StandardCharsets.UTF_8).toCharArray()) {
            if (!open) {
                return;
            }
            if (c == '\r' || c == '\n') {
                print("\r\n");
                String command = line.toString().trim();
                line.setLength(0);
                run(command);
            } else if (c == 127 || c == '\b') {
                if (!line.isEmpty()) {
                    line.setLength(line.length() - 1);
                    print("\b \b");
                }
            } else if (c == 3) {
                line.setLength(0);
                print("^C\r\n" + PROMPT);
            } else if (c == 4 && line.isEmpty()) {
                close();
            } else if (c >= ' ') {
                line.append(c);
                print(String.valueOf(c));
            }
        }
    }

    private void run(String command) {
        if (command.equals("exit")) {
            close();
            return;
        }
        String[] words = command.split("\\s+");
        String answer = switch (words[0]) {
            case "" -> "";
            case "help" -> "ls  pwd  env  ps  df  cat  curl localhost  echo  hostname  whoami  date  clear  exit";
            case "ls" -> "bin  config  server";
            case "pwd" -> "/app";
            case "whoami" -> "app";
            case "hostname" -> pod;
            case "date" -> java.time.ZonedDateTime.now(java.time.ZoneOffset.UTC).format(java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME);
            case "env" -> "HOSTNAME=" + pod + "\nPATH=/usr/local/bin:/usr/bin:/bin\nLOG_LEVEL=info\nKUBERNETES_SERVICE_HOST=10.0.0.1\nKUBERNETES_SERVICE_PORT=443";
            case "ps" -> "PID   USER   TIME  COMMAND\n    1 app    0:42  /app/server\n   37 app    0:00  sh\n   44 app    0:00  ps";
            case "df" -> "Filesystem   Size  Used  Avail  Use%  Mounted on\noverlay      124G   48G    76G   39%  /";
            case "echo" -> command.substring(4).trim();
            case "clear" -> "\u001b[2J\u001b[H";
            case "cat" -> words.length > 1 && words[1].equals("/etc/os-release") ? "NAME=\"Alpine Linux\"\nVERSION_ID=3.22.0"
                    : "cat: " + (words.length > 1 ? words[1] : "") + ": No such file or directory";
            case "curl", "wget" -> command.contains("localhost") ? "{\"status\":\"ok\"}" : words[0] + ": (28) Connection timed out. Egress is limited by a network policy.";
            default -> "sh: " + words[0] + ": not found";
        };
        print((answer.isEmpty() ? "" : answer.replace("\n", "\r\n") + (words[0].equals("clear") ? "" : "\r\n")) + PROMPT);
    }

    private void print(String text) {
        output.accept(text.getBytes(StandardCharsets.UTF_8));
    }

    @Override
    public void resize(int columns, int rows) {
        // Nothing here wraps to a width.
    }

    @Override
    public void close() {
        if (open) {
            open = false;
            closed.run();
        }
    }
}
