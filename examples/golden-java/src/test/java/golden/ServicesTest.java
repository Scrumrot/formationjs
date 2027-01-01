package golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.io.PrintStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.Test;

import golden.kit.Json;

/** The app as it is served, each one empty, whatever was put in the one before. */
class ServicesTest {
    private static final String LISTENING = "listening ";

    private final HttpClient client = HttpClient.newHttpClient();

    @Test
    void handsOutAnEmptyServiceEachTime() throws Exception {
        try (PipedOutputStream tell = new PipedOutputStream();
                PipedInputStream told = new PipedInputStream(tell);
                PipedInputStream heard = new PipedInputStream();
                PrintStream said = new PrintStream(new PipedOutputStream(heard), true);
                BufferedReader lines = new BufferedReader(new InputStreamReader(heard))) {
            Thread serving = new Thread(() -> new Services(told, said).serve());

            serving.start();
            tell.write("start\n".getBytes());
            tell.flush();

            String first = address(lines.readLine());

            assertEquals(201, create(first));
            assertTrue(list(first).endsWith("\"total\":1}"));

            tell.write("start\n".getBytes());
            tell.flush();

            String second = address(lines.readLine());

            assertEquals("{\"items\":[],\"total\":0}", list(second));
            assertTrue(list(first).endsWith("\"total\":1}"));

            tell.write(("stop " + second.replaceAll(".*:(\\d+)/.*", "$1") + "\n").getBytes());
            tell.close();
            serving.join();
            assertThrows(IOException.class, () -> list(first));
            assertThrows(IOException.class, () -> list(second));
        }
    }

    /** The rules are of the service that is asked for with them, and of no other. */
    @Test
    void handsOutOneWithRulesOnWhatIsOtherwiseAnyones() throws Exception {
        ByteArrayOutputStream said = new ByteArrayOutputStream();
        PipedOutputStream tell = new PipedOutputStream();
        Thread serving =
                new Thread(new Services(new PipedInputStream(tell), new PrintStream(said))::serve);

        serving.start();
        tell.write("ruled\nstart\n".getBytes());
        tell.flush();
        while (said.toString().lines().filter(line -> line.startsWith(LISTENING)).count() < 2) {
            assertTrue(serving.isAlive());
            Thread.sleep(20);
        }

        List<String> teams =
                said.toString()
                        .lines()
                        .filter(line -> line.startsWith(LISTENING))
                        .map(line -> address(line).replace("/orders", "/teams"))
                        .toList();

        assertEquals("{\"error\":\"unauthenticated\"}", list(teams.get(0)));
        assertEquals("{\"items\":[],\"total\":0}", list(teams.get(0), "cleo", "clerk"));
        assertEquals("{\"error\":\"forbidden\"}", list(teams.get(0), "ada", "auditor"));
        assertEquals("{\"items\":[],\"total\":0}", list(teams.get(1)));
        tell.close();
        serving.join();
    }

    private static String address(String line) {
        assertTrue(line.startsWith(LISTENING), line);
        return "http://127.0.0.1:" + line.substring(LISTENING.length()) + "/orders";
    }

    private int create(String address) throws Exception {
        String example = Files.readString(Path.of("src/test/resources/orders/example.json"));
        Object body = Json.tree(Json.parse(example)).get("create");
        HttpRequest request =
                HttpRequest.newBuilder(URI.create(address))
                        .header("Content-Type", "application/json")
                        .POST(BodyPublishers.ofString(Json.text(body)))
                        .build();

        return client.send(request, BodyHandlers.discarding()).statusCode();
    }

    private String list(String address) throws IOException, InterruptedException {
        return list(HttpRequest.newBuilder(URI.create(address)));
    }

    private String list(String address, String caller, String role)
            throws IOException, InterruptedException {
        return list(
                HttpRequest.newBuilder(URI.create(address))
                        .header("x-golden-caller", caller)
                        .header("x-golden-roles", role));
    }

    private String list(HttpRequest.Builder request) throws IOException, InterruptedException {
        return client.send(request.build(), BodyHandlers.ofString()).body();
    }
}
