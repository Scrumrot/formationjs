package golden;

import java.io.InputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.Scanner;

import org.springframework.boot.Banner;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * Not generated. Starts the app as often as it is told to, each time with nothing stored.
 *
 * <p>The spec wants an empty service for each case. A JVM for each would take seconds, so one JVM
 * is told in lines: {@code start} answers {@code listening 52011}, a new app on a port the system
 * picked, and {@code stop 52011} takes that one down. It ends when nobody is left to tell it
 * anything, so a spec that dies leaves nothing behind.
 */
final class Services {
    private final InputStream told;
    private final PrintStream said;
    private final Map<Integer, ConfigurableApplicationContext> running = new HashMap<>();

    Services(InputStream told, PrintStream said) {
        this.told = told;
        this.said = said;
    }

    void serve() {
        try (Scanner lines = new Scanner(told, StandardCharsets.UTF_8)) {
            while (lines.hasNextLine()) {
                String line = lines.nextLine().strip();

                if (line.equals("start")) {
                    said.println("listening " + start());
                } else if (line.startsWith("stop ")) {
                    running.remove(Integer.parseInt(line.substring("stop ".length()))).close();
                }
            }
        }
        running.values().forEach(ConfigurableApplicationContext::close);
    }

    private int start() {
        ConfigurableApplicationContext app =
                new SpringApplicationBuilder(GoldenApplication.class)
                        .web(WebApplicationType.SERVLET)
                        .bannerMode(Banner.Mode.OFF)
                        .registerShutdownHook(false)
                        .properties("server.port=0", "logging.level.root=warn")
                        .run();
        int port = ((WebServerApplicationContext) app).getWebServer().getPort();

        running.put(port, app);
        return port;
    }
}
