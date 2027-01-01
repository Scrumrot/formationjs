package golden;

import java.io.InputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.Scanner;

import org.springframework.boot.Banner;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * Not generated. Starts the app as often as it is told to, each time with nothing stored.
 *
 * <p>The spec wants an empty service for each case. A JVM for each would take seconds, so one JVM
 * is told in lines: {@code start} answers {@code listening 52011}, a new app on a port the system
 * picked, and {@code stop 52011} takes that one down. With a database's address after it,
 * {@code start} migrates that database and has the app keep its records there. {@code ruled} in
 * place of {@code start} is the same with rules on resources that are otherwise anyone's: see
 * {@code Ruled} in {@code callers}. It ends when nobody is left to tell it anything, so a spec that
 * dies leaves nothing behind.
 *
 * <p>The jar starts {@link Application}. This is the other class in it that can be started, and is
 * asked for by its name: see {@code spec/service.ts}.
 */
final class Services {
    private final InputStream told;
    private final PrintStream said;
    private final Map<Integer, ConfigurableApplicationContext> running = new HashMap<>();

    Services(InputStream told, PrintStream said) {
        this.told = told;
        this.said = said;
    }

    public static void main(String[] args) {
        new Services(System.in, System.out).serve();
    }

    void serve() {
        try (Scanner lines = new Scanner(told, StandardCharsets.UTF_8)) {
            while (lines.hasNextLine()) {
                String[] line = lines.nextLine().strip().split(" ", 2);
                String after = line.length == 1 ? "" : line[1];

                switch (line[0]) {
                    case "start" -> said.println("listening " + start(after));
                    case "ruled" -> said.println("listening " + start(after, "ruled"));
                    case "stop" -> running.remove(Integer.parseInt(after)).close();
                    default -> { }
                }
            }
        }
        running.values().forEach(ConfigurableApplicationContext::close);
    }

    private static SpringApplicationBuilder app(String... profiles) {
        return new SpringApplicationBuilder(Application.class)
                .bannerMode(Banner.Mode.OFF)
                .registerShutdownHook(false)
                .profiles(profiles)
                .properties("server.port=0", "logging.level.root=warn");
    }

    /**
     * The database, as an argument. As a default property it would lose to a DATABASE_URL this
     * process inherited, and the one in a developer's shell is the database they work on: it
     * would have been migrated, and written to by every case of the spec.
     */
    private static String[] named(String url) {
        return url.isEmpty() ? new String[0] : new String[] {"--DATABASE_URL=" + url};
    }

    private int start(String url, String... profiles) {
        if (!url.isEmpty()) {
            app("migrate").run(named(url)).close();
        }

        ConfigurableApplicationContext app =
                app(url.isEmpty() ? "memory" : "default").profiles(profiles).run(named(url));
        int port = ((WebServerApplicationContext) app).getWebServer().getPort();

        running.put(port, app);
        return port;
    }
}
