package com.example.golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import com.example.golden.kit.NotReady;

/** Which of the tokens a provider signs are for calling this service with. */
class TokenKindTest {
    private static final TokenKind ANY = new TokenKind(false, null);
    private static final TokenKind STRICT = new TokenKind(true, null);
    private static final TokenKind LISTED = new TokenKind(false, List.of("web-app", "cli"));

    private static final String BOUND = "it carries \"cnf\", which binds a token to a key";
    private static final String TO_NOBODY = "it does not say which client it was issued to";

    /** Claims by name and value, in which a value may be null. */
    private static Map<String, Object> saying(Object... pairs) {
        Map<String, Object> said = new HashMap<>();

        for (int at = 0; at < pairs.length; at += 2) {
            said.put(pairs[at].toString(), pairs[at + 1]);
        }
        return said;
    }

    private static void assertRefused(String why, String refusal) {
        assertTrue(
                refusal != null
                        && refusal.startsWith("A token the provider signed was refused: " + why),
                () -> "It said: " + refusal);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(
            strings = {
                "JWT",
                "jwt",
                "Jwt",
                "at+jwt",
                "AT+JWT",
                "application/at+jwt",
                "Application/AT+jwt",
                "application/jwt",
                "APPLICATION/JWT"
            })
    void takesAHeaderThatSaysJwtOrAccessTokenOrNothing(String kind) {
        assertNull(ANY.refusal(kind, Map.of()));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "logout+jwt",
                "dpop+jwt",
                "id_token+jwt",
                "application/logout+jwt",
                "application/application/jwt",
                "application/",
                "appl\u0131cation/jwt",
                "text/jwt",
                "JWS",
                "at+jwt ",
                ""
            })
    void refusesAHeaderThatSaysAnotherKind(String kind) {
        assertRefused(
                "its header says it is " + TokenKind.quoted(kind) + " (\"typ\"), and",
                ANY.refusal(kind, Map.of()));
    }

    static Stream<Arguments> refusedForAClaim() {
        String notText = "something that is not text";
        Stream<Arguments> kinds =
                Stream.of("ID", "Refresh", "Offline", "DPoP", "bearer", "", 7, null)
                        .map(
                                said ->
                                        Arguments.of(
                                                saying("typ", said),
                                                "it says it is "
                                                        + (said instanceof String
                                                                ? "\"" + said + "\""
                                                                : notText)
                                                        + " (the \"typ\" among its claims)"));
        Stream<Arguments> uses =
                Stream.of("id", "Access", "access ", "", 7, List.of("access"), null)
                        .map(
                                said ->
                                        Arguments.of(
                                                saying("token_use", said),
                                                "it says it is for "
                                                        + (said instanceof String
                                                                ? "\"" + said + "\""
                                                                : notText)
                                                        + " (its \"token_use\")"));
        Stream<Arguments> hashes =
                Stream.of("at_hash", "c_hash")
                        .flatMap(
                                claim ->
                                        Stream.of("LDktKdoQak3Pk0cnXxCltA", null)
                                                .map(
                                                        said ->
                                                                Arguments.of(
                                                                        saying(claim, said),
                                                                        "it carries " + claim)));
        Stream<Arguments> bound =
                Stream.of(Map.of("jkt", "0ZcO"), Map.of("x5t#S256", "bwcK"), Map.of(), "any", null)
                        .map(said -> Arguments.of(saying("cnf", said), BOUND));

        return Stream.of(kinds, uses, hashes, bound).flatMap(each -> each);
    }

    @ParameterizedTest
    @MethodSource
    void refusedForAClaim(Map<String, Object> claims, String why) {
        assertRefused(why, ANY.refusal(null, claims));
    }

    @Test
    void takesTheWordsAProviderWritesInATokenForCallingAService() {
        assertNull(ANY.refusal("JWT", saying("typ", "Bearer", "token_use", "access")));
        assertNull(ANY.refusal("JWT", saying("azp", "another")));
    }

    /** The first reason there is, in the order formation's other services look for them. */
    @Test
    void givesTheFirstReasonThereIs() {
        Map<String, Object> said =
                saying("typ", "ID", "token_use", "id", "at_hash", "x", "cnf", Map.of());

        assertRefused("its header says it is \"id+jwt\"", LISTED.refusal("id+jwt", said));
        assertRefused("it says it is \"ID\"", LISTED.refusal("JWT", said));
        said.remove("typ");
        assertRefused("it says it is for \"id\"", LISTED.refusal("JWT", said));
        said.remove("token_use");
        assertRefused("it carries at_hash", LISTED.refusal("JWT", said));
        said.remove("at_hash");
        assertRefused(BOUND, LISTED.refusal("JWT", said));
        said.remove("cnf");
        assertRefused(TO_NOBODY, LISTED.refusal("JWT", said));
    }

    @Test
    void takesOnlyWhatSaysItIsAnAccessTokenWhereToldTo() {
        for (String kind : List.of("at+jwt", "AT+JWT", "application/at+jwt")) {
            assertNull(STRICT.refusal(kind, Map.of()), kind);
        }
        assertRefused(
                "its header says it is \"JWT\" (\"typ\"), and OIDC_TOKEN_TYPE takes only",
                STRICT.refusal("JWT", Map.of()));
        assertRefused(
                "its header does not say what kind of token it is (no \"typ\"), and OIDC_TOKEN",
                STRICT.refusal(null, Map.of()));
        assertRefused("it carries at_hash", STRICT.refusal("at+jwt", saying("at_hash", "x")));
    }

    @Test
    void takesOnlyTokensIssuedToTheClientsItIsToldOf() {
        assertNull(LISTED.refusal(null, saying("azp", "cli")));
        assertNull(LISTED.refusal(null, saying("client_id", "web-app")));
        assertRefused(
                "it was issued to \"another\" (its \"azp\")",
                LISTED.refusal(null, saying("azp", "another")));
        assertRefused(
                "it was issued to \"another\" (its \"client_id\")",
                LISTED.refusal(null, saying("client_id", "another")));
        assertRefused(
                "it was issued to \"Web-App\" (its \"azp\")",
                LISTED.refusal(null, saying("azp", "Web-App")));
        // The azp is the one held to. A client_id beside it does not let it in.
        assertRefused(
                "it was issued to \"another\" (its \"azp\")",
                LISTED.refusal(null, saying("azp", "another", "client_id", "web-app")));
        assertRefused(
                "it was issued to something that is not text (its \"azp\")",
                LISTED.refusal(null, saying("azp", null, "client_id", "web-app")));
        assertRefused(TO_NOBODY, LISTED.refusal(null, Map.of()));
    }

    /** On one line, in the characters a keyboard has, and no more than 64 of them. */
    static Stream<Arguments> shows() {
        String full = "a".repeat(64);
        String face = "\ud83d\ude00";

        return Stream.of(
                Arguments.of("id+jwt", "\"id+jwt\""),
                Arguments.of("a\"b\\c", "\"a\\\"b\\\\c\""),
                Arguments.of(
                        "one\ntwo\rthree\tfour", "\"one\\u000atwo\\u000dthree\\u0009four\""),
                Arguments.of(
                        "\u0085\u2028\u2029\u202e\u007f\u009b\u001b[2J",
                        "\"\\u0085\\u2028\\u2029\\u202e\\u007f\\u009b\\u001b[2J\""),
                Arguments.of("caf\u00e9 " + face, "\"caf\\u00e9 \\ud83d\\ude00\""),
                Arguments.of(full, "\"" + full + "\""),
                Arguments.of(full + "b", "\"" + full + "\" (and 1 more character)"),
                // A character that takes two is one, and is shown or left out whole.
                Arguments.of(
                        "a".repeat(63) + face + "tail",
                        "\"" + "a".repeat(63) + "\\ud83d\\ude00\" (and 4 more characters)"),
                Arguments.of(full + face, "\"" + full + "\" (and 1 more character)"),
                Arguments.of("a".repeat(300), "\"" + full + "\" (and 236 more characters)"));
    }

    @ParameterizedTest
    @MethodSource
    void shows(String said, String shown) {
        assertRefused("its header says it is " + shown + " (", ANY.refusal(said, Map.of()));
    }

    @Test
    void isReadFromItsTwoSettings() {
        assertEquals(ANY, TokenKind.from("", ""));
        assertEquals(STRICT, TokenKind.from("at+jwt", ""));
        assertEquals(LISTED, TokenKind.from("", " web-app\t,\r\ncli "));
    }

    @ParameterizedTest
    @ValueSource(strings = {"JWT", "AT+JWT", "application/at+jwt", "true"})
    void refusesATokenTypeThatIsNotTheOneItCanBe(String type) {
        NotReady refusal = assertThrows(NotReady.class, () -> TokenKind.from(type, ""));

        assertTrue(refusal.getMessage().startsWith("OIDC_TOKEN_TYPE can hold one thing, at+jwt"));
        assertTrue(refusal.getMessage().endsWith("It is: \"" + type + "\""));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {",", "web-app,", "',web-app'", "web-app, ,cli"})
    void refusesAListOfClientsWithAGapInIt(String parties) {
        NotReady refusal = assertThrows(NotReady.class, () -> TokenKind.from("", parties));

        assertTrue(
                refusal.getMessage().startsWith("OIDC_AUTHORIZED_PARTIES is a list of client ids"),
                refusal.getMessage());
        assertTrue(Arrays.asList(parties.split(",", -1)).stream().anyMatch(String::isBlank));
    }
}
