package com.example.golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.util.Base64URL;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;

import com.example.golden.ByToken.Settings;
import com.example.golden.kit.Caller;
import com.example.golden.kit.Headers;
import com.example.golden.kit.Json;
import com.example.golden.kit.NotReady;

/**
 * Which tokens this service believes. Each is signed here, with a key made here, so no provider is
 * asked and nothing goes over the network.
 */
class ByTokenTest {
    private static final TestProvider PROVIDER = TestProvider.any();
    private static final Caller ALICE = Caller.of("alice");
    private static final TokenKind ANY = new TokenKind(false, null);
    private static final List<String> HERE =
            List.of("resource_access", TestProvider.AUDIENCE, "roles");

    private final List<String> said = new ArrayList<>();

    private ByToken by(TokenKind kind, List<String> rolesPath, Object... keys) {
        String published = TestProvider.setOf(keys);

        return new ByToken(
                new Settings(TestProvider.ISSUER, TestProvider.AUDIENCE, rolesPath, kind),
                new ProviderKeys(() -> ProviderKeys.keysIn(published), () -> 0),
                said::add);
    }

    private Caller callerOf(String token) throws IOException {
        return by(ANY, HERE, PROVIDER.published()).identify(bearing(token));
    }

    private static Headers bearing(String token) {
        return authorized("Bearer " + token);
    }

    private static Headers authorized(String... lines) {
        MockHttpServletRequest request = new MockHttpServletRequest();

        for (String line : lines) {
            request.addHeader("Authorization", line);
        }
        return new Headers(request);
    }

    private static String saying(String claim, Object value) {
        Map<String, Object> replaced = new HashMap<>();

        replaced.put(claim, value);
        return PROVIDER.token(replaced);
    }

    private static long in(long seconds) {
        return Instant.now().getEpochSecond() + seconds;
    }

    @Test
    void isWhoeverATokenSaysWithTheRolesItLists() throws IOException {
        Map<String, Object> roles =
                Map.of(TestProvider.AUDIENCE, Map.of("roles", List.of("maintainer", "viewer")));

        assertEquals(
                new Caller("alice", List.of("maintainer", "viewer"), null),
                callerOf(saying("resource_access", roles)));
        assertEquals(ALICE, callerOf(PROVIDER.token(Map.of())));
    }

    /** The roles somebody has everywhere, or at another service, are not theirs here. */
    @Test
    void readsNoRolesButTheOnesAtThisService() throws IOException {
        Map<String, Object> elsewhere =
                Map.of(
                        "realm_access", Map.of("roles", List.of("maintainer")),
                        "roles", List.of("maintainer"),
                        "resource_access",
                                Map.of("another", Map.of("roles", List.of("maintainer"))));

        assertEquals(ALICE, callerOf(PROVIDER.token(elsewhere)));
    }

    static Stream<Arguments> readsRoles() {
        return Stream.of(
                Arguments.of(List.of("a", "b"), List.of("a", "b")),
                Arguments.of("a  b ", List.of("a", "b")),
                Arguments.of(List.of("a", 7, Map.of()), List.of("a")),
                Arguments.of(7, List.of()),
                Arguments.of(null, List.of()),
                Arguments.of(Map.of("a", true), List.of()));
    }

    @ParameterizedTest
    @MethodSource
    void readsRoles(Object held, List<String> roles) throws IOException {
        Map<String, Object> scope = new HashMap<>();

        scope.put("scope", held);

        ByToken by = by(ANY, List.of("my", "scope"), PROVIDER.published());

        assertEquals(
                new Caller("alice", roles, null), by.identify(bearing(saying("my", scope))));
        assertEquals(ALICE, by.identify(bearing(saying("my", "text"))));
    }

    @Test
    void isNobodyWithNoBearerToken() throws IOException {
        String token = PROVIDER.token(Map.of());
        ByToken by = by(ANY, HERE, PROVIDER.published());

        for (String line :
                List.of(
                        "",
                        "Bearer",
                        "Bearer ",
                        token,
                        "Basic " + token,
                        "Bearer\t" + token,
                        "Bearer " + token + " " + token,
                        "Bearer " + token + ",",
                        "Bearer not.a.token",
                        "Bearer x")) {
            assertEquals(Caller.NOBODY, by.identify(authorized(line)), line);
        }
        assertEquals(Caller.NOBODY, by.identify(authorized()));
        // The scheme's letters count whatever their case, and more than one space may follow it.
        assertEquals(ALICE, by.identify(authorized("bearer   " + token)));
        assertEquals(ALICE, by.identify(authorized(" BEARER " + token + "\t")));
    }

    /** Which of the two the caller meant is a guess, even where they are the same. */
    @Test
    void isNobodyWhereTheHeaderIsSentTwice() throws IOException {
        String line = "Bearer " + PROVIDER.token(Map.of());

        assertEquals(
                Caller.NOBODY,
                by(ANY, HERE, PROVIDER.published()).identify(authorized(line, line)));
    }

    /** Five seconds are let go either way, for two clocks that disagree. */
    @Test
    void isNobodyWhereTheTokenHasExpiredOrIsNotYetGood() throws IOException {
        // Issued a while ago: one that ends before it was made is no token at all.
        assertEquals(
                Caller.NOBODY, callerOf(PROVIDER.token(Map.of("iat", in(-300), "exp", in(-10)))));
        assertEquals(ALICE, callerOf(PROVIDER.token(Map.of("iat", in(-300), "exp", in(-2)))));
        assertEquals(Caller.NOBODY, callerOf(saying("nbf", in(60))));
        assertEquals(ALICE, callerOf(saying("nbf", in(2))));
    }

    @Test
    void isNobodyWhereTheTokenDoesNotSayWhenItExpires() throws IOException {
        assertEquals(Caller.NOBODY, callerOf(saying("exp", TestProvider.LEFT_OUT)));
        assertEquals(Caller.NOBODY, callerOf(saying("exp", null)));
        assertEquals(Caller.NOBODY, callerOf(saying("exp", "never")));
    }

    @Test
    void isNobodyWhereTheTokenIsForAnotherServiceOrFromAnotherProvider() throws IOException {
        for (Object audience :
                new Object[] {
                    "another", List.of("another"), List.of(), "test", TestProvider.LEFT_OUT, null
                }) {
            assertEquals(Caller.NOBODY, callerOf(saying("aud", audience)), () -> "" + audience);
        }
        for (Object issuer :
                new Object[] {
                    TestProvider.ISSUER + "/",
                    "https://id.example.com/realms/other",
                    // The same address to whatever reads one as an address, and not the same text.
                    "HTTPS://id.example.com/realms/test",
                    "https://id.example.com/realms/x/../test",
                    "https://id.example.com/realms/./test",
                    TestProvider.LEFT_OUT,
                    null
                }) {
            assertEquals(Caller.NOBODY, callerOf(saying("iss", issuer)), () -> "" + issuer);
        }
        assertEquals(ALICE, callerOf(saying("aud", List.of("another", TestProvider.AUDIENCE))));
    }

    /** With the published key's name on it, which is what somebody who forges one writes. */
    @Test
    void isNobodyWhereTheTokenIsSignedWithAKeyTheProviderDoesNotPublish() throws IOException {
        String forged = TestProvider.any().token(Map.of());
        String unknown =
                TestProvider.signing(JWSAlgorithm.RS256, "another").token(Map.of());

        assertEquals(Caller.NOBODY, callerOf(forged));
        assertEquals(Caller.NOBODY, callerOf(unknown));
    }

    @Test
    void isNobodyWhereTheTokenWasChangedAfterItWasSigned() throws IOException {
        String[] parts = PROVIDER.token(Map.of()).split("\\.");
        String other = Base64URL.encode(Json.text(TestProvider.claims(Map.of("sub", "bob"))))
                        .toString();

        assertEquals(Caller.NOBODY, callerOf(parts[0] + "." + other + "." + parts[2]));
        assertEquals(Caller.NOBODY, callerOf(parts[0] + "." + parts[1] + "."));
        assertEquals(Caller.NOBODY, callerOf(parts[0] + "." + parts[1] + ".AAAA"));
        assertEquals(Caller.NOBODY, callerOf(parts[0] + "." + parts[1]));
    }

    @Test
    void isNobodyWhereTheTokenIsSignedWithNothing() throws IOException {
        String claims = Base64URL.encode(Json.text(TestProvider.claims(Map.of()))).toString();

        for (String none : List.of("none", "None", "NONE", "")) {
            String header =
                    Base64URL.encode(Json.text(Map.of("alg", none, "kid", TestProvider.KEY_ID)))
                            .toString();

            assertEquals(Caller.NOBODY, callerOf(header + "." + claims + "."), none);
            assertEquals(Caller.NOBODY, callerOf(header + "." + claims + ".AAAA"), none);
        }
    }

    /** The oldest forgery there is: the public key, which anyone has, used as a shared secret. */
    @Test
    void isNobodyWhereTheTokenIsSignedWithWhatTheProviderPublishes()
            throws IOException, JOSEException {
        RSAKey key = PROVIDER.key().toRSAKey();
        String message =
                Base64URL.encode(Json.text(Map.of("alg", "HS256", "kid", TestProvider.KEY_ID)))
                        + "."
                        + Base64URL.encode(Json.text(TestProvider.claims(Map.of())));

        for (byte[] secret :
                List.of(key.toRSAPublicKey().getEncoded(), key.getModulus().decode())) {
            Base64URL signature =
                    new MACSigner(secret)
                            .sign(new JWSHeader(JWSAlgorithm.HS256), message.getBytes());

            assertEquals(Caller.NOBODY, callerOf(message + "." + signature));
        }
    }

    /** A key that says what it is for is for nothing else, whatever the token says. */
    @Test
    void isNobodyWhereTheTokenClaimsASignatureItsKeyIsNotFor() throws IOException {
        TestProvider other =
                new TestProvider(JWSAlgorithm.PS256, PROVIDER.key());
        Map<String, Object> marked = PROVIDER.published();
        String token = other.token(Map.of());

        assertEquals(ALICE, by(ANY, HERE, marked).identify(bearing(token)));
        marked.put("alg", "RS256");
        assertEquals(Caller.NOBODY, by(ANY, HERE, marked).identify(bearing(token)));
        assertEquals(
                ALICE, by(ANY, HERE, marked).identify(bearing(PROVIDER.token(Map.of()))));
    }

    static Stream<String> believesEachKindOfSignatureItSaysItDoes() {
        return ByToken.ALGORITHMS.stream().map(JWSAlgorithm::getName).sorted();
    }

    @ParameterizedTest
    @MethodSource
    void believesEachKindOfSignatureItSaysItDoes(String name) throws IOException {
        TestProvider provider =
                TestProvider.signing(JWSAlgorithm.parse(name), TestProvider.KEY_ID);
        ByToken by = by(ANY, HERE, provider.published());
        String token = provider.token(Map.of());

        assertEquals(ALICE, by.identify(bearing(token)));
        // And not one cut short, which is nobody's and no fault of the key.
        assertEquals(
                Caller.NOBODY, by.identify(bearing(token.substring(0, token.length() - 20))));
    }

    /** Before the provider is asked for its keys: anybody can write a header. */
    @ParameterizedTest
    @ValueSource(strings = {"none", "HS256", "HS384", "HS512", "ES256K", "EdDSA", "Ed25519"})
    void isNobodyWhereTheTokenClaimsAnyOtherSignature(String algorithm) throws IOException {
        ByToken by =
                new ByToken(
                        new Settings(TestProvider.ISSUER, TestProvider.AUDIENCE, HERE, ANY),
                        new ProviderKeys(
                                () -> {
                                    throw new IOException("asked for " + algorithm);
                                },
                                () -> 0),
                        said::add);
        String header = Json.text(Map.of("alg", algorithm, "kid", TestProvider.KEY_ID));
        String claims = Json.text(TestProvider.claims(Map.of()));

        assertEquals(Caller.NOBODY, by.identify(bearing(PROVIDER.signed(header, claims))));
    }

    @Test
    void goesByTheKeyATokenNamesAndByNoneWhereSeveralFit() throws IOException {
        TestProvider second = TestProvider.signing(JWSAlgorithm.RS256, "key-2");
        String claims = Json.text(TestProvider.claims(Map.of()));
        String unnamed = PROVIDER.signed("{\"alg\":\"RS256\"}", claims);
        ByToken two = by(ANY, HERE, second.published(), PROVIDER.published());

        assertEquals(ALICE, two.identify(bearing(PROVIDER.token(Map.of()))));
        assertEquals(ALICE, two.identify(bearing(second.token(Map.of()))));
        assertEquals(Caller.NOBODY, two.identify(bearing(unnamed)));
        assertEquals(ALICE, callerOf(unnamed));
        // The same key twice is two that fit.
        assertEquals(
                Caller.NOBODY,
                by(ANY, HERE, PROVIDER.published(), PROVIDER.published())
                        .identify(bearing(PROVIDER.token(Map.of()))));
    }

    /** What a token brings with it is not a key to check it with. */
    @Test
    void doesNotGoByAKeyTheTokenCarries() throws IOException {
        TestProvider forger = TestProvider.any();
        String header =
                Json.text(
                        Map.of(
                                "alg", "RS256",
                                "kid", TestProvider.KEY_ID,
                                "jwk", forger.published()));

        assertEquals(
                Caller.NOBODY,
                callerOf(forger.signed(header, Json.text(TestProvider.claims(Map.of())))));
    }

    /** It is the provider's to mend, and a caller with a good token is not told it was refused. */
    @Test
    void failsWhereTheProvidersKeyCannotBeUsed() {
        // 1024 bits: long enough to be read, and short enough to be worked out.
        Map<String, Object> weak =
                Map.of(
                        "kty", "RSA",
                        "kid", TestProvider.KEY_ID,
                        "e", "AQAB",
                        "n", Base64URL.encode(filled(128)).toString());
        IOException failure =
                assertThrows(
                        IOException.class,
                        () ->
                                by(ANY, HERE, weak)
                                        .identify(bearing(PROVIDER.token(Map.of()))));

        assertTrue(failure.getMessage().contains("an RSA key of 1024 bits"), failure.getMessage());
    }

    /** The same key written in as many bytes as a long one is no longer for it. */
    @Test
    void measuresAKeyByItsNumberAndNotByTheBytesItIsWrittenIn() {
        byte[] padded = new byte[256];

        Arrays.fill(padded, 128, 256, (byte) 0xff);

        Map<String, Object> weak =
                Map.of(
                        "kty", "RSA",
                        "kid", TestProvider.KEY_ID,
                        "e", "AQAB",
                        "n", Base64URL.encode(padded).toString());
        IOException failure =
                assertThrows(
                        IOException.class,
                        () ->
                                by(ANY, HERE, weak)
                                        .identify(bearing(PROVIDER.token(Map.of()))));

        assertTrue(failure.getMessage().contains("an RSA key of 1024 bits"), failure.getMessage());
    }

    private static byte[] filled(int length) {
        byte[] bytes = new byte[length];

        Arrays.fill(bytes, (byte) 0xff);
        return bytes;
    }

    @Test
    void isNobodyWhereTheTokenNamesNobody() throws IOException {
        for (Object subject : new Object[] {TestProvider.LEFT_OUT, null, "", 7, List.of("alice")}) {
            assertEquals(Caller.NOBODY, callerOf(saying("sub", subject)), () -> "" + subject);
        }
    }

    @Test
    void isNobodyWhereTheProviderSignedTheTokenForSomethingElse() throws IOException {
        assertEquals(Caller.NOBODY, callerOf(saying("typ", "ID")));
        assertEquals(Caller.NOBODY, callerOf(saying("token_use", "id")));
        assertEquals(Caller.NOBODY, callerOf(saying("at_hash", null)));
        assertEquals(Caller.NOBODY, callerOf(saying("cnf", null)));
        assertEquals(
                Caller.NOBODY,
                callerOf(PROVIDER.token("logout+jwt", TestProvider.claims(Map.of()))));
        assertEquals(5, said.size(), said::toString);
        assertEquals(ALICE, callerOf(saying("typ", "Bearer")));
        assertEquals(ALICE, callerOf(saying("token_use", "access")));
        assertEquals(5, said.size(), said::toString);
    }

    /** One whose header says its type is nothing is one that does not say. */
    @Test
    void isNobodyWhereTheHeadersTypeIsNotText() throws IOException {
        String claims = Json.text(TestProvider.claims(Map.of()));
        String before = "{\"alg\":\"RS256\",\"kid\":\"" + TestProvider.KEY_ID + "\",\"typ\":";

        assertEquals(Caller.NOBODY, callerOf(PROVIDER.signed(before + "7}", claims)));
        assertEquals(Caller.NOBODY, callerOf(PROVIDER.signed(before + "[\"JWT\"]}", claims)));
        assertEquals(ALICE, callerOf(PROVIDER.signed(before + "null}", claims)));
        assertEquals(List.of(), said);
        assertEquals(Caller.NOBODY, callerOf(PROVIDER.signed(before + "\"ID+jwt\"}", claims)));
        // As the header wrote it, and not as it is compared.
        assertTrue(said.get(0).contains("its header says it is \"ID+jwt\""), said.get(0));
    }

    @Test
    void holdsATokenToTheSettingsThatAskForMore() throws IOException {
        ByToken strict =
                by(new TokenKind(true, List.of("cli")), HERE, PROVIDER.published());
        Map<String, Object> issued = TestProvider.claims(Map.of("azp", "cli"));

        assertEquals(ALICE, strict.identify(bearing(PROVIDER.token("at+jwt", issued))));
        assertEquals(Caller.NOBODY, strict.identify(bearing(PROVIDER.token("JWT", issued))));
        assertEquals(
                Caller.NOBODY,
                strict.identify(bearing(PROVIDER.token("at+jwt", TestProvider.claims(Map.of())))));
    }

    /** Whoever holds one signed token can send it for ever, and can hold many. */
    @Test
    void saysWhyATokenWasRefusedOnceForEachReasonAndStopsAfterTwenty() throws IOException {
        ByToken by = by(ANY, HERE, PROVIDER.published());
        List<String> tokens =
                IntStream.range(0, 30).mapToObj(at -> saying("typ", "kind-" + at)).toList();

        for (String token : tokens) {
            by.identify(bearing(token));
            by.identify(bearing(token));
        }
        assertEquals(ByToken.REFUSALS_SHOWN + 1, said.size());
        assertTrue(said.get(0).contains("\"kind-0\""), said.get(0));
        assertTrue(said.get(19).contains("\"kind-19\""), said.get(19));
        assertEquals(ByToken.noMoreRefused(), said.get(20));
    }

    /** Nothing is said of a token nobody signed: anybody can send one of those. */
    @Test
    void saysNothingOfATokenThatDoesNotHoldAndNeverTheTokenOrTheSubject() throws IOException {
        callerOf(TestProvider.any().token(Map.of("typ", "ID")));
        callerOf(PROVIDER.token(Map.of("typ", "ID", "iat", in(-300), "exp", in(-60))));
        assertEquals(List.of(), said);

        String token = PROVIDER.token(Map.of("typ", "ID"));

        callerOf(token);
        assertEquals(1, said.size());
        assertFalse(said.get(0).contains("alice"), said.get(0));
        assertFalse(said.get(0).contains(token.split("\\.")[1]), said.get(0));
    }

    // ---- The settings -----------------------------------------------------------------------

    private static final String[] ENOUGH = {
        "OIDC_ISSUER=" + TestProvider.ISSUER,
        "OIDC_AUDIENCE=" + TestProvider.AUDIENCE,
        "OIDC_JWKS_URL=https://id.example.com/keys"
    };

    /** A service started with these settings, each a name and a value, over the three it needs. */
    private ByToken started(String... settings) {
        Map<String, String> given = new HashMap<>();

        Stream.of(ENOUGH, settings)
                .flatMap(Stream::of)
                .forEach(each -> given.put(each.split("=", 2)[0], each.split("=", 2)[1]));
        return ByToken.from(given::get, said::add);
    }

    private String refusal(String... settings) {
        return assertThrows(NotReady.class, () -> started(settings)).getMessage();
    }

    @Test
    void doesNotStartWithoutTheThreeItNeedsAndNamesEachThatIsMissing() {
        String before = "This service identifies its callers and was not told how: ";

        assertEquals(before + "OIDC_ISSUER is not set.", refusal("OIDC_ISSUER="));
        assertEquals(before + "OIDC_AUDIENCE is not set.", refusal("OIDC_AUDIENCE= \t\r\n"));
        assertEquals(before + "OIDC_JWKS_URL is not set.", refusal("OIDC_JWKS_URL="));
        assertEquals(
                before + "OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URL are not set.",
                assertThrows(NotReady.class, () -> ByToken.from(name -> null, said::add))
                        .getMessage());
    }

    /** What is missing, then the kind of token, the clients, the authorities and the address. */
    @Test
    void saysTheFirstThingThatIsWrong() {
        String type = "OIDC_TOKEN_TYPE=x";
        String parties = "OIDC_AUTHORIZED_PARTIES=,";
        String authorities = "OIDC_CA_FILE=no/such/file";
        String address = "OIDC_JWKS_URL=nowhere";

        assertTrue(refusal("OIDC_ISSUER=", type, parties).contains("was not told how"));
        assertTrue(refusal(type, parties, authorities, address).startsWith("OIDC_TOKEN_TYPE"));
        assertTrue(refusal(parties, authorities, address).startsWith("OIDC_AUTHORIZED_PARTIES"));
        assertTrue(refusal(authorities, address).startsWith("OIDC_CA_FILE names"));
        assertTrue(refusal(address).startsWith("OIDC_JWKS_URL is not an address"));
    }

    @Test
    void warnsEachTimeItStartsFetchingKeysUnencrypted() {
        String[] unencrypted = {
            "OIDC_JWKS_URL=http://keycloak:8080/keys", "OIDC_JWKS_UNENCRYPTED=keycloak:8080"
        };

        started();
        assertEquals(List.of(), said);
        started(unencrypted);
        started(unencrypted);
        assertEquals(
                List.of(
                        ProviderKeys.unencryptedWarning("keycloak:8080"),
                        ProviderKeys.unencryptedWarning("keycloak:8080")),
                said);
    }

    /** From the settings to a caller, with the keys fetched from this machine. */
    @Test
    void goesByTheSettingsItWasStartedWith() throws IOException {
        String dotted = "https://tasks.example.com";
        Map<String, Object> everywhere =
                Map.of(
                        "aud", dotted,
                        "azp", "cli",
                        "realm_access", Map.of("roles", List.of("realm")),
                        "resource_access", Map.of(dotted, Map.of("roles", List.of("here"))));
        String token = PROVIDER.token(everywhere);
        String access = PROVIDER.token("at+jwt", TestProvider.claims(everywhere));

        try (TestProvider.Published published =
                TestProvider.Published.holding(TestProvider.setOf(PROVIDER.published()))) {
            String address = "OIDC_JWKS_URL= " + published.address() + "\n";
            String audience = "OIDC_AUDIENCE=" + dotted;

            assertEquals(
                    List.of("here"),
                    started(address, audience).identify(bearing(token)).roles());
            assertEquals(
                    List.of("realm"),
                    started(address, audience, "OIDC_ROLES_CLAIM=realm_access.roles")
                            .identify(bearing(token))
                            .roles());

            ByToken strict = started(address, audience, "OIDC_TOKEN_TYPE=at+jwt");
            ByToken listed = started(address, audience, "OIDC_AUTHORIZED_PARTIES=web-app");

            assertEquals(List.of("here"), strict.identify(bearing(access)).roles());
            assertEquals(Caller.NOBODY, strict.identify(bearing(token)));
            assertEquals(Caller.NOBODY, listed.identify(bearing(token)));
            assertEquals(
                    Caller.NOBODY,
                    started(address, audience, "OIDC_ISSUER=https://other.example.com")
                            .identify(bearing(token)));
            assertEquals(Caller.NOBODY, started(address).identify(bearing(token)));
        }
    }
}
