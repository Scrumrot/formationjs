package com.example.golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

/**
 * The rule that refuses a write from another site, case by case. The cases are one list, held by
 * formation's services in TypeScript and Rust too.
 *
 * <p>A line is a request and what becomes of it: its method, its Sec-Fetch-Site, its Origin, its
 * Host, and whether it passes or is refused. {@code -} is a header that was not sent, {@code ""}
 * one sent with nothing in it, and {@code &} parts two lines of one header.
 */
class CrossSiteTest {
    private static final String CASES =
            """
            GET | cross-site | https://elsewhere.example | app.test | passes
            HEAD | cross-site | https://elsewhere.example | app.test | passes
            OPTIONS | cross-site | https://elsewhere.example | app.test | passes
            GET | same-site | - | app.test | passes
            POST | same-origin | - | app.test | passes
            POST | none | - | app.test | passes
            POST | same-origin | https://app.test | app.test | passes
            POST | same-origin | https://elsewhere.example | app.test | passes
            POST | same-origin | https://app.test | service:3000 | passes
            PUT | same-origin | - | app.test | passes
            PATCH | same-origin | - | app.test | passes
            DELETE | same-origin | - | app.test | passes
            POST | cross-site | - | app.test | refused
            POST | cross-site | https://elsewhere.example | app.test | refused
            POST | cross-site | https://app.test | app.test | refused
            POST | same-site | - | app.test | refused
            POST | same-site | https://other.app.test | app.test | refused
            POST | same-site | https://app.test | app.test | refused
            PUT | cross-site | - | app.test | refused
            PATCH | cross-site | - | app.test | refused
            DELETE | cross-site | - | app.test | refused
            DELETE | same-site | - | app.test | refused
            TRACE | cross-site | - | app.test | refused
            get | cross-site | - | app.test | refused
            POST | Same-Origin | - | app.test | refused
            POST | same-origin, same-origin | - | app.test | refused
            POST | sameorigin | - | app.test | refused
            POST | "" | - | app.test | refused
            POST | "" | https://app.test | app.test | refused
            POST | same-origin & same-origin | - | app.test | refused
            POST | same-origin & cross-site | - | app.test | refused
            POST | cross-site & same-origin | - | app.test | refused
            POST | none & cross-site | https://app.test | app.test | refused
            POST | - | - | app.test | passes
            POST | - | - | - | passes
            PUT | - | - | app.test | passes
            DELETE | - | - | app.test | passes
            POST | - | https://app.test | app.test | passes
            POST | - | http://app.test | app.test | passes
            POST | - | HTTPS://APP.TEST | app.test | passes
            POST | - | https://app.test | APP.Test | passes
            POST | - | https://äpp.test | äpp.test | passes
            POST | - | https://Äpp.test | äpp.test | refused
            POST | - | https://app.test:8443 | app.test:8443 | passes
            POST | - | http://localhost:5173 | localhost:5173 | passes
            POST | - | http://127.0.0.1:3000 | 127.0.0.1:3000 | passes
            POST | - | http://[::1]:3000 | [::1]:3000 | passes
            DELETE | - | https://app.test | app.test | passes
            POST | - | https://elsewhere.example | app.test | refused
            PUT | - | https://elsewhere.example | app.test | refused
            PATCH | - | https://elsewhere.example | app.test | refused
            DELETE | - | https://elsewhere.example | app.test | refused
            POST | - | https://other.app.test | app.test | refused
            POST | - | https://app.test.elsewhere.example | app.test | refused
            POST | - | https://elsewhere.example/app.test | app.test | refused
            POST | - | https://elsewhere.example#app.test | app.test | refused
            POST | - | https://app.test@elsewhere.example | app.test | refused
            POST | - | https://elsewhere.example@app.test | app.test | refused
            POST | - | https://app.test/ | app.test | refused
            POST | - | https://app.test:8443 | app.test | refused
            POST | - | https://app.test | app.test:8443 | refused
            POST | - | https://app.test:443 | app.test | refused
            POST | - | https://app.test | service:3000 | refused
            POST | - | app.test | app.test | refused
            POST | - | //app.test | app.test | refused
            POST | - | ftp://app.test | app.test | refused
            POST | - | null | app.test | refused
            POST | - | null | null | refused
            POST | - | "" | app.test | refused
            POST | - | "" | "" | refused
            POST | - | https:// | "" | refused
            POST | - | https://app.test | - | refused
            POST | - | https://app.test & https://app.test | app.test | refused
            POST | - | https://app.test & https://elsewhere.example | app.test | refused
            POST | - | https://elsewhere.example & https://app.test | app.test | refused
            POST | - | https://app.test | app.test & app.test | refused
            POST | - | https://app.test | elsewhere.example & app.test | refused
            """;

    static Stream<String> tellsAWriteFromAnotherSite() {
        return CASES.lines().map(String::strip);
    }

    @ParameterizedTest
    @MethodSource
    void tellsAWriteFromAnotherSite(String line) {
        String[] cells = Arrays.stream(line.split("\\|")).map(String::strip).toArray(String[]::new);

        assertEquals(5, cells.length, line);

        MockHttpServletRequest request = asked(cells[0]);

        send(request, "Sec-Fetch-Site", cells[1]);
        send(request, "Origin", cells[2]);
        send(request, "Host", cells[3]);
        assertEquals(cells[4], CrossSite.refuses(request) ? "refused" : "passes", line);
    }

    private static MockHttpServletRequest asked(String method) {
        return new MockHttpServletRequest(method, "/anything");
    }

    private static void send(MockHttpServletRequest request, String name, String cell) {
        if (!cell.equals("-")) {
            for (String value : cell.split(" & ")) {
                request.addHeader(name, value.equals("\"\"") ? "" : value);
            }
        }
    }

    /** What is behind it never hears of such a request. */
    @Test
    void answersOneItself() throws Exception {
        MockHttpServletRequest request = asked("POST");
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain behind = new MockFilterChain();

        request.addHeader("Sec-Fetch-Site", "cross-site");
        new CrossSite().doFilter(request, response, behind);

        assertNull(behind.getRequest());
        assertEquals(403, response.getStatus());
        assertEquals("no-store", response.getHeader("Cache-Control"));
        assertEquals("application/json", response.getContentType());
        assertEquals(
                "{\"error\":\"cross_site\",\"message\":\"" + CrossSite.MESSAGE + "\"}",
                response.getContentAsString());
    }

    @Test
    void handsEveryOtherOn() throws Exception {
        MockHttpServletRequest request = asked("POST");
        MockFilterChain behind = new MockFilterChain();

        request.addHeader("Sec-Fetch-Site", "same-origin");
        new CrossSite().doFilter(request, new MockHttpServletResponse(), behind);
        assertNotNull(behind.getRequest());
    }

    /** That the service as it is started has it in front of its routes. */
    @Test
    void isInFrontOfTheService() {
        List<String> arguments =
                List.of(
                        "--server.port=0",
                        "--spring.profiles.active=memory",
                        "--DATABASE_PASSWORD_FILE=");

        try (ConfigurableApplicationContext app =
                new SpringApplicationBuilder(Application.class)
                        .registerShutdownHook(false)
                        .run(arguments.toArray(String[]::new))) {
            assertTrue(app.getBeansOfType(CrossSite.class).size() == 1);
        }
    }
}
