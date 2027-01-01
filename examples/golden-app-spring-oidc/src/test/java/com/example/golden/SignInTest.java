package com.example.golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.util.List;
import java.util.Map;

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
    void saysWhoTheProviderSaysIsCalling() throws Exception {
        TestProvider provider = TestProvider.any();
        String token =
                provider.token(
                        Map.of(
                                "resource_access",
                                Map.of(
                                        TestProvider.AUDIENCE,
                                        Map.of("roles", List.of("maintainer")))));

        try (TestProvider.Published published =
                        TestProvider.Published.holding(TestProvider.setOf(provider.published()));
                ConfigurableApplicationContext app =
                        started("--OIDC_JWKS_URL=" + published.address())) {
            assertEquals(
                    "{\"kind\":\"identified\",\"subject\":\"alice\",\"roles\":[\"maintainer\"]}",
                    whoAmI(app, "Authorization", "Bearer " + token));
            assertEquals("{\"kind\":\"anonymous\"}", whoAmI(app));
            assertEquals(
                    "{\"kind\":\"anonymous\"}",
                    whoAmI(app, "Authorization", "Bearer " + TestProvider.any().token(Map.of())));
            assertEquals(1, published.asked().get());
        }
    }

    /** That it could not check is not the caller's fault, and not something to tell them of. */
    @Test
    void answersAFailureWhereTheProvidersKeysCannotBeHad() throws Exception {
        try (ConfigurableApplicationContext app = started()) {
            assertEquals(
                    "{\"error\":\"internal\"}",
                    whoAmI(app, "Authorization", "Bearer " + TestProvider.any().token(Map.of())));
        }
    }

    /**
     * A setting is read as it was given. Spring would put a property in the place of the one that
     * is named in braces, and fail on one it does not know with the whole setting in what it says.
     */
    @Test
    void readsASettingAsItWasGiven() {
        started("--OIDC_AUDIENCE=$" + "{nobody}").close();
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '`',
            value = {
                "--OIDC_ISSUER= | OIDC_ISSUER is not set",
                "--OIDC_AUDIENCE= | OIDC_AUDIENCE is not set",
                "--OIDC_JWKS_URL= | OIDC_JWKS_URL is not set",
                "--OIDC_JWKS_URL=http://keycloak/keys | is an http:// address on another machine",
                "--OIDC_TOKEN_TYPE=JWT | OIDC_TOKEN_TYPE can hold one thing",
            })
    void doesNotStartOnASettingThatIsMissingOrWrong(String setting, String why) {
        Exception stopped = assertThrows(Exception.class, () -> started(setting).close());
        String said = NestedExceptionUtils.getMostSpecificCause(stopped).getMessage();

        assertTrue(said.contains(why), said);
    }
}
