package com.example.golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.NestedExceptionUtils;

import com.example.golden.kit.WhoAmI;

/** That the service asks who is calling, started as it is where it runs, over a connection. */
class SignInTest {
    /** The ones src/test/resources/config/application.properties tells the service of. */
    private static final String JANE = "CN=DOE.JANE.Q.1234567890,OU=STAFF,O=Example Agency,C=US";

    private static final String ISSUER = "CN=TEST ID CA-1,OU=PKI,O=Example Agency,C=US";

    /** As arguments, which win over whatever the shell the tests are run from has set. */
    private static ConfigurableApplicationContext started(String... settings) {
        String[] arguments = new String[settings.length + 3];

        arguments[0] = "--server.port=0";
        arguments[1] = "--spring.profiles.active=memory";
        arguments[2] = "--DATABASE_PASSWORD_FILE=";
        System.arraycopy(settings, 0, arguments, 3, settings.length);
        return new SpringApplicationBuilder(Application.class)
                .registerShutdownHook(false)
                .run(arguments);
    }

    private static String whoAmI(ConfigurableApplicationContext app, String... headers)
            throws Exception {
        int port = ((WebServerApplicationContext) app).getWebServer().getPort();
        HttpRequest.Builder request =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + WhoAmI.PATH));

        for (int at = 0; at < headers.length; at += 2) {
            request.header(headers[at], headers[at + 1]);
        }
        return HttpClient.newHttpClient()
                .send(request.build(), BodyHandlers.ofString())
                .body();
    }

    @Test
    void saysWhoTheProxySaysIsCalling() throws Exception {
        try (ConfigurableApplicationContext app = started()) {
            assertEquals(
                    "{\"kind\":\"identified\",\"subject\":\""
                            + JANE
                            + "\",\"roles\":[\"maintainer\"],\"issuer\":\""
                            + ISSUER
                            + "\"}",
                    whoAmI(app, "x-client-subject", JANE, "x-client-issuer", ISSUER));
            assertEquals("{\"kind\":\"anonymous\"}", whoAmI(app));
            assertEquals(
                    "{\"kind\":\"anonymous\"}",
                    whoAmI(app, "x-client-subject", JANE, "x-client-issuer", "CN=ELSE"));
            assertEquals(
                    "{\"kind\":\"anonymous\"}",
                    whoAmI(
                            app,
                            "x-client-subject",
                            JANE,
                            "x-client-subject",
                            JANE,
                            "x-client-issuer",
                            ISSUER));
        }
    }

    /**
     * A setting is read as it was given. Spring would put a property in the place of the one that
     * is named in braces, and fail on one it does not know with the whole setting in what it says.
     */
    @Test
    void readsASettingAsItWasGiven() throws Exception {
        String subject = "CN=$" + "{user.name},O=$" + "{nobody}";
        String roles = "--CLIENT_CERT_ROLES={\"" + subject + "\": [\"clerk\"]}";

        try (ConfigurableApplicationContext app = started(roles)) {
            String answer = whoAmI(app, "x-client-subject", subject, "x-client-issuer", ISSUER);

            assertTrue(answer.contains("\"subject\":\"" + subject + "\""), answer);
            assertTrue(answer.contains("[\"clerk\"]"), answer);
        }
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '`',
            value = {
                "--CLIENT_CERT_SUBJECT_HEADER= | CLIENT_CERT_SUBJECT_HEADER is not set",
                "--CLIENT_CERT_ISSUERS= | CLIENT_CERT_ISSUERS is not",
                "--CLIENT_CERT_ISSUERS=[] | lists no issuer",
                "--CLIENT_CERT_ROLES=jane | CLIENT_CERT_ROLES is not JSON",
            })
    void doesNotStartOnASettingThatIsMissingOrWrong(String setting, String why) {
        Exception stopped = assertThrows(Exception.class, () -> started(setting).close());
        String said = NestedExceptionUtils.getMostSpecificCause(stopped).getMessage();

        assertTrue(said.contains(why), said);
    }
}
