package com.example.golden;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.jwk.JWK;
import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

import com.example.golden.TestProvider.Published;
import com.example.golden.kit.NotReady;

/** Where the provider's keys come from, how long they are kept, and which of them fits a token. */
class ProviderKeysTest {
    private static final TestProvider PROVIDER = TestProvider.any();
    private static final TestProvider NEXT = TestProvider.signing(JWSAlgorithm.RS256, "key-2");

    /** What the provider answers with, or null while it is down. */
    private List<JWK> answered = List.of(PROVIDER.key());

    private int asked;
    private long now = 7;

    private final ProviderKeys keys =
            new ProviderKeys(
                    () -> {
                        asked++;
                        if (answered == null) {
                            throw new IOException("The provider is away.");
                        }
                        return answered;
                    },
                    () -> now);

    private static JWSHeader named(String keyId) {
        return new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(keyId).build();
    }

    private int found(String keyId) throws IOException {
        return keys.fitting(named(keyId)).size();
    }

    private void wait(Duration time) {
        now += time.toNanos();
    }

    @Test
    void asksWhenTheFirstTokenArrivesAndKeepsWhatItIsTold() throws IOException {
        assertEquals(0, asked);
        assertEquals(1, found("key-1"));
        wait(Duration.ofSeconds(539));
        assertEquals(1, found("key-1"));
        assertEquals(1, asked);
        // Nine minutes on they are asked for again, and a key the provider has withdrawn is not
        // believed any more.
        answered = List.of(NEXT.key());
        wait(Duration.ofSeconds(1));
        assertEquals(0, found("key-1"));
        assertEquals(2, asked);
    }

    /** In their last minute the keys are still good, with the provider away too. */
    @Test
    void goesOnWithKeysItCouldNotAskForAheadOfTimeUntilTheyAreTenMinutesOld() throws IOException {
        assertEquals(1, found("key-1"));
        answered = null;
        wait(Duration.ofSeconds(540));
        assertEquals(1, found("key-1"));
        assertEquals(2, asked);
        // Not asked for with each request: a failure is waited out as any other is.
        wait(Duration.ofSeconds(4));
        assertEquals(1, found("key-1"));
        assertEquals(2, asked);
        wait(Duration.ofSeconds(55));
        assertEquals(1, found("key-1"));
        wait(Duration.ofSeconds(1));
        assertThrows(IOException.class, () -> found("key-1"));
    }

    /** A provider that does not answer, until it is let go. */
    private static final class Slow implements ProviderKeys.Provider {
        private final CountDownLatch asked = new CountDownLatch(1);
        private final CountDownLatch letGo = new CountDownLatch(1);
        private final AtomicInteger asks = new AtomicInteger();
        private volatile boolean slow;

        @Override
        public List<JWK> keys() {
            asks.incrementAndGet();
            if (slow) {
                asked.countDown();
                try {
                    letGo.await();
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                }
            }
            return List.of(PROVIDER.key());
        }
    }

    /** The request that asks ahead of time is the only one that waits for the answer. */
    @Test
    void asksAheadOfTimeWithOneRequestWhileTheRestGoOn() throws Exception {
        Slow provider = new Slow();
        ProviderKeys slow = new ProviderKeys(provider, () -> now);
        ExecutorService threads = Executors.newFixedThreadPool(2);

        try {
            assertEquals(1, slow.fitting(named("key-1")).size());
            provider.slow = true;
            wait(Duration.ofSeconds(540));

            Future<Integer> first = threads.submit(() -> slow.fitting(named("key-1")).size());

            assertTrue(provider.asked.await(10, TimeUnit.SECONDS));
            // Given ten seconds and no more: one that waited for the first would not come back.
            assertEquals(
                    1,
                    threads.submit(() -> slow.fitting(named("key-1")).size())
                            .get(10, TimeUnit.SECONDS));
            assertEquals(2, provider.asks.get());
            provider.letGo.countDown();
            assertEquals(1, first.get(10, TimeUnit.SECONDS));
        } finally {
            provider.letGo.countDown();
            threads.shutdownNow();
        }
    }

    /**
     * A token that names a key nobody has can be sent by anybody, as often as they like, and each
     * request that waits for the provider holds a thread of the server's.
     */
    @Test
    void letsOnlySoManyRequestsWaitForTheKeys() throws Exception {
        Slow provider = new Slow();
        ProviderKeys slow = new ProviderKeys(provider, () -> now);
        ExecutorService threads = Executors.newFixedThreadPool(ProviderKeys.WAITING_AT_MOST + 1);

        try {
            assertEquals(1, slow.fitting(named("key-1")).size());
            provider.slow = true;
            wait(Duration.ofSeconds(30));

            List<Future<Integer>> waiting =
                    IntStream.range(0, ProviderKeys.WAITING_AT_MOST)
                            .mapToObj(
                                    at ->
                                            threads.submit(
                                                    () ->
                                                            slow.fitting(named("made-up-" + at))
                                                                    .size()))
                            .toList();

            for (int tried = 0; slow.waiting() < ProviderKeys.WAITING_AT_MOST; tried++) {
                assertTrue(tried < 1000, "They never all waited: " + slow.waiting());
                sleep(10);
            }

            // On a thread of its own and given ten seconds: one that waited would not come back.
            Future<Integer> oneMore =
                    threads.submit(() -> slow.fitting(named("one-more")).size());
            ExecutionException refused =
                    assertThrows(
                            ExecutionException.class, () -> oneMore.get(10, TimeUnit.SECONDS));

            assertTrue(refused.getCause() instanceof IOException, "" + refused.getCause());
            assertTrue(refused.getCause().getMessage().contains("than may wait at once (64)"));
            // A token signed with a key that is held waits for nobody.
            assertEquals(1, slow.fitting(named("key-1")).size());
            provider.letGo.countDown();
            for (Future<Integer> each : waiting) {
                assertEquals(0, each.get(10, TimeUnit.SECONDS));
            }
            assertEquals(2, provider.asks.get());
            assertEquals(0, slow.waiting());
        } finally {
            provider.letGo.countDown();
            threads.shutdownNow();
        }
    }

    /** One that failed for no reason of the network is waited out too, and its words not said. */
    @Test
    void keepsAFailureThatIsNoneOfTheNetworks() {
        int[] asks = {0};
        ProviderKeys broken =
                new ProviderKeys(
                        () -> {
                            asks[0]++;
                            throw new IllegalStateException("https://user:s3cret@id.example.com");
                        },
                        () -> now);

        for (int at = 0; at < 3; at++) {
            assertEquals(
                    "The identity provider's keys could not be fetched (IllegalStateException).",
                    assertThrows(IOException.class, () -> broken.fitting(named("key-1")))
                            .getMessage());
        }
        assertEquals(1, asks[0]);
    }

    /** A name that is not among the keys may be a new one, and may be made up. */
    @Test
    void asksAgainForAKeyItDoesNotHoldAndNotForEachOne() throws IOException {
        assertEquals(1, found("key-1"));
        answered = List.of(PROVIDER.key(), NEXT.key());
        IntStream.range(0, 50).forEach(at -> assertDoesNotThrow(() -> found("made-up-" + at)));
        wait(Duration.ofSeconds(29));
        assertEquals(0, found("key-2"));
        assertEquals(1, asked);
        wait(Duration.ofSeconds(1));
        assertEquals(1, found("key-2"));
        assertEquals(2, asked);
    }

    @Test
    void goesOnWithTheKeysItHoldsWhileTheProviderIsAway() throws IOException {
        assertEquals(1, found("key-1"));
        answered = null;
        wait(Duration.ofSeconds(30));
        assertThrows(IOException.class, () -> found("key-2"));
        assertEquals(1, found("key-1"));
        assertEquals(2, asked);
        // Not for ever: past ten minutes nothing says they are still the provider's.
        wait(Duration.ofSeconds(600));
        assertThrows(IOException.class, () -> found("key-1"));
    }

    /** Failing is not the same as finding none: a good token would be told it was refused. */
    @Test
    void failsWhereItCouldNotAskAndSoonAsksAgain() throws IOException {
        answered = null;
        assertEquals(
                "The provider is away.",
                assertThrows(IOException.class, () -> found("key-1")).getMessage());
        wait(Duration.ofSeconds(4));
        assertThrows(IOException.class, () -> found("key-1"));
        assertEquals(1, asked);
        answered = List.of(PROVIDER.key());
        wait(Duration.ofSeconds(1));
        assertEquals(1, found("key-1"));
        assertEquals(2, asked);

        // And with keys in hand, for a token signed with a new one: after the shorter wait.
        answered = null;
        wait(Duration.ofSeconds(30));
        assertThrows(IOException.class, () -> found("key-2"));
        answered = List.of(PROVIDER.key(), NEXT.key());
        wait(Duration.ofSeconds(5));
        assertEquals(1, found("key-2"));
        assertEquals(4, asked);
    }

    @Test
    void asksOnceForRequestsThatArriveTogether() throws Exception {
        CountDownLatch together = new CountDownLatch(1);
        ExecutorService threads = Executors.newFixedThreadPool(20);

        try (Published published =
                Published.answering(
                        exchange -> {
                            sleep(300);
                            Published.saying(200, TestProvider.setOf(PROVIDER.published()))
                                    .handle(exchange);
                        })) {
            ProviderKeys remote = ProviderKeys.at(published.address(), "", "");
            List<Future<Integer>> found = new ArrayList<>();

            for (int at = 0; at < 20; at++) {
                found.add(
                        threads.submit(
                                () -> {
                                    together.await();
                                    return remote.fitting(named("key-1")).size();
                                }));
            }
            together.countDown();
            for (Future<Integer> each : found) {
                assertEquals(1, each.get());
            }
            assertEquals(1, published.asked().get());
        } finally {
            threads.shutdownNow();
        }
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException cause) {
            Thread.currentThread().interrupt();
        }
    }

    // ---- What it is answered ----------------------------------------------------------------

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '`',
            value = {
                "500 | {} | it answered 500",
                "404 | {\"keys\":[]} | it answered 404",
                "200 | <html> | what it answered will not do, it is not a JSON object",
                "200 | [] | what it answered will not do, it is not",
                "200 | {\"key\":[]} | what it answered will not do, it is not a set of keys",
                "200 | {\"keys\":{}} | what it answered will not do, it is not a set of keys"
            })
    void failsWhereWhatItIsAnsweredIsNotKeys(int status, String body, String why) {
        try (Published published = Published.answering(Published.saying(status, body))) {
            String said = failure(ProviderKeys.at(published.address(), "", ""));

            assertTrue(
                    said.startsWith("The identity provider's keys could not be had from")
                            && said.contains(why),
                    said);
        }
    }

    private static String failure(ProviderKeys keys) {
        return assertThrows(IOException.class, () -> keys.fitting(named("key-1"))).getMessage();
    }

    @Test
    void doesNotFollowAnAnswerThatSendsItElsewhere() {
        try (Published elsewhere =
                        Published.holding(TestProvider.setOf(PROVIDER.published()));
                Published published =
                        Published.answering(
                                exchange -> {
                                    exchange.getResponseHeaders()
                                            .add("Location", elsewhere.address());
                                    exchange.sendResponseHeaders(302, -1);
                                })) {
            assertTrue(
                    failure(ProviderKeys.at(published.address(), "", ""))
                            .endsWith("it answered 302"));
            assertEquals(0, elsewhere.asked().get());
        }
    }

    @Test
    void readsNoMoreOfAnAnswerThanASetOfKeysCouldHold() {
        String large = " ".repeat(2 * ProviderKeys.LARGEST);

        try (Published published = Published.holding(large)) {
            assertTrue(
                    failure(ProviderKeys.at(published.address(), "", ""))
                            .contains("more than 1048576 bytes"));
        }
    }

    /** The whole answer has the time, or one that arrives a byte at a time would hold callers. */
    @Test
    void givesUpOnAnAnswerThatDoesNotEnd() {
        try (Published published =
                Published.answering(
                        exchange -> {
                            exchange.sendResponseHeaders(200, 0);
                            while (!Thread.currentThread().isInterrupted()) {
                                exchange.getResponseBody().write(' ');
                                exchange.getResponseBody().flush();
                                sleep(100);
                            }
                        })) {
            long before = System.nanoTime();

            assertTrue(
                    failure(ProviderKeys.at(published.address(), "", ""))
                            .endsWith("it did not answer in 5 seconds"));
            assertTrue(Duration.ofNanos(System.nanoTime() - before).toSeconds() < 15);
        }
    }

    @Test
    void failsWhereNothingAnswers() {
        Published published = Published.holding("");

        published.close();
        assertTrue(
                failure(ProviderKeys.at(published.address(), "", ""))
                        .startsWith("The identity provider's keys could not be had from"));
    }

    /** One that cannot be read is passed over, and is no reason to refuse the rest. */
    @Test
    void readsTheKeysItCan() throws IOException {
        Map<String, Object> usable = PROVIDER.published();

        assertEquals(
                List.of("key-1"),
                ProviderKeys.keysIn(
                                TestProvider.setOf(
                                        "text",
                                        Map.of("kty", "a kind of the future", "kid", "x"),
                                        Map.of("kty", "RSA", "kid", "half"),
                                        Map.of("kty", "EC", "crv", "P-256", "x", "AA", "y", "AA"),
                                        usable))
                        .stream()
                        .map(JWK::getKeyID)
                        .toList());
    }

    static Stream<Map<String, Object>> passesOverAKeyThatIsNotForSigning() {
        return Stream.of(
                Map.of("use", "enc"),
                Map.of("key_ops", List.of("encrypt")),
                Map.of("key_ops", List.of()),
                Map.of("alg", "RSA-OAEP"),
                Map.of("alg", "RS512"),
                // What a key says of itself: no longer good, not yet good, withdrawn.
                Map.of("exp", 1),
                Map.of("nbf", 99_999_999_999L),
                Map.of("revoked", Map.of("revoked_at", 1)));
    }

    @ParameterizedTest
    @MethodSource
    void passesOverAKeyThatIsNotForSigning(Map<String, Object> marks) throws IOException {
        Map<String, Object> marked = PROVIDER.published();

        marked.putAll(marks);
        answered = ProviderKeys.keysIn(TestProvider.setOf(marked));
        assertEquals(1, answered.size());
        assertEquals(0, found("key-1"));
    }

    @Test
    void takesAKeyThatIsMarkedForSigning() throws IOException {
        Map<String, Object> marked = PROVIDER.published();

        marked.putAll(Map.of("use", "sig", "key_ops", List.of("verify"), "alg", "RS256"));
        marked.putAll(Map.of("exp", 99_999_999_999L, "nbf", 1));
        answered = ProviderKeys.keysIn(TestProvider.setOf(marked));
        assertEquals(1, found("key-1"));
    }

    /** A key on one curve checks no signature made on another, nor an RSA key any on a curve. */
    @Test
    void takesAKeyOfTheRightKind() throws IOException {
        TestProvider curved = TestProvider.signing(JWSAlgorithm.ES256, "key-1");

        answered = List.of(curved.key());
        assertEquals(1, keys.fitting(new JWSHeader(JWSAlgorithm.ES256)).size());
        assertEquals(0, keys.fitting(new JWSHeader(JWSAlgorithm.ES384)).size());
        assertEquals(0, found("key-1"));
    }

    // ---- Where they are asked for -----------------------------------------------------------

    @ParameterizedTest
    @ValueSource(
            strings = {
                "https://id.example.com/keys",
                "HTTPS://10.0.0.7:8443/keys",
                "http://localhost:8080/keys",
                "http://LOCALHOST/keys",
                "http://127.0.0.1/keys",
                "http://127.8.9.10:1/keys",
                "http://[::1]:8080/keys"
            })
    void takesKeysOverHttpsAndFromThisMachine(String address) {
        assertDoesNotThrow(() -> ProviderKeys.at(address, "", ""));
        assertTrue(
                refusal(address, "keycloak:8080").startsWith("OIDC_JWKS_UNENCRYPTED is set, and"));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "http://keycloak:8080/keys",
                "http://10.0.0.7/keys",
                "http://localhost./keys",
                "http://app.localhost/keys",
                "http://127.0.0.1.example.com/keys",
                "http://128.0.0.1/keys",
                "http://[::2]/keys"
            })
    void doesNotTakeThemUnencryptedFromAnotherMachine(String address) {
        assertTrue(
                refusal(address, "").startsWith("OIDC_JWKS_URL is an http:// address on another"),
                address);
    }

    /** The host once more, exactly as the address writes it, and never a word such as true. */
    @ParameterizedTest
    @CsvSource({
        "http://keycloak:8080/keys, keycloak:8080, true",
        "HTTP://keycloak:8080?x, keycloak:8080, true",
        "http://keycloak, keycloak, true",
        "http://keycloak:8080/keys, keycloak, false",
        "http://keycloak:8080/keys, KEYCLOAK:8080, false",
        "http://keycloak:8080/keys, true, false",
        "http://keycloak:8080/keys, http://keycloak:8080, false",
        "http://keycloak:8080/keys, elsewhere:8080, false",
        "http://keycloak:8080@elsewhere/keys, keycloak:8080, false",
        "http://keycloak:8080@elsewhere/keys, keycloak:8080@elsewhere, false"
    })
    void takesThemFromAHostThatIsNamedAgain(String address, String host, boolean taken) {
        if (taken) {
            assertDoesNotThrow(() -> ProviderKeys.at(address, host, ""));
        } else {
            assertTrue(
                    refusal(address, host).startsWith("OIDC_JWKS_UNENCRYPTED does not name the"));
        }
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "nowhere",
                "/keys",
                "id.example.com:8443/keys",
                "ftp://id.example.com/keys",
                "https:///keys",
                "http://127.0.0.256/keys",
                "https://id.example.com:99999/keys",
                "https://id example.com/keys"
            })
    void refusesWhatIsNoAddress(String address) {
        assertTrue(refusal(address, "").startsWith("OIDC_JWKS_URL is not an address"), address);
        assertTrue(refusal(address, "x").startsWith("OIDC_JWKS_URL is not an address"), address);
    }

    /** An address may hold what is nobody's to read in a log. */
    @Test
    void doesNotRepeatWhatMayBeAPassword() {
        for (String address :
                List.of(
                        "https://me:s3cret@id.example.com/keys",
                        "http://me:s3cret@id.example.com/keys",
                        "http://id.example.com/keys?key=s3cret",
                        "ftp://me:s3cret@id.example.com/keys")) {
            assertFalse(refusal(address, "").contains("s3cret"), address);
            assertFalse(refusal(address, "me:s3cret@x").contains("s3cret"), address);
        }
        assertTrue(
                refusal("https://me:s3cret@id.example.com/keys", "")
                        .startsWith("OIDC_JWKS_URL holds a user name or a password"));

        try (Published published = Published.answering(Published.saying(500, ""))) {
            String said = failure(ProviderKeys.at(published.address() + "?key=s3cret", "", ""));

            assertTrue(said.endsWith("it answered 500"), said);
            assertFalse(said.contains("s3cret"), said);
        }
    }

    private static String refusal(String address, String unencrypted) {
        return assertThrows(NotReady.class, () -> ProviderKeys.at(address, unencrypted, ""))
                .getMessage();
    }

    // ---- Over HTTPS -------------------------------------------------------------------------

    private static String refusalOf(Path authorities) {
        return assertThrows(
                        NotReady.class,
                        () ->
                                ProviderKeys.at(
                                        "https://id.example.com/keys", "", authorities.toString()))
                .getMessage();
    }

    @Test
    void refusesAuthoritiesItCannotRead(@TempDir Path folder) throws IOException {
        Path file = folder.resolve("ca.pem");

        assertTrue(refusalOf(file).endsWith("which cannot be read."));
        for (String held :
                List.of(
                        "",
                        "s3cret",
                        "-----BEGIN CERTIFICATE-----\ns3cret\n-----END CERTIFICATE-----\n")) {
            Files.writeString(file, held);
            assertEquals(
                    "OIDC_CA_FILE holds no certificate that can be read as PEM.",
                    refusalOf(file));
        }
    }

    /** With a certificate made here, by the tool every Java comes with. */
    @Test
    void believesTheAuthoritiesOfTheFileAndNoOthers(@TempDir Path folder) throws Exception {
        KeyStore mine = certified(folder.resolve("mine.p12"));
        KeyStore another = certified(folder.resolve("another.p12"));
        KeyManagerFactory held =
                KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        SSLContext context = SSLContext.getInstance("TLS");
        HttpsServer server = HttpsServer.create();

        held.init(mine, PASSWORD.toCharArray());
        context.init(held.getKeyManagers(), null, null);
        server.setHttpsConfigurator(new HttpsConfigurator(context));

        try (Published published =
                Published.on(
                        server,
                        Published.saying(200, TestProvider.setOf(PROVIDER.published())))) {
            String address = published.address().replace("http://127.0.0.1", "https://localhost");
            String byNumber = published.address().replace("http:", "https:");
            String both = pem(folder.resolve("both.pem"), another, mine);

            assertEquals(1, ProviderKeys.at(address, "", both).fitting(named("key-1")).size());
            // A certificate from an authority nobody named, by the file and with no file.
            failure(ProviderKeys.at(address, "", pem(folder.resolve("other.pem"), another)));
            failure(ProviderKeys.at(address, "", ""));
            // And one that is believed, for another host than the one that was asked.
            failure(ProviderKeys.at(byNumber, "", both));
            assertEquals(1, published.asked().get());
        }
    }

    private static final String PASSWORD = "for-this-test";

    private static KeyStore certified(Path file) throws Exception {
        Process keytool =
                new ProcessBuilder(
                                Path.of(System.getProperty("java.home"), "bin", "keytool")
                                        .toString(),
                                "-genkeypair",
                                "-alias",
                                "one",
                                "-keyalg",
                                "EC",
                                "-dname",
                                "CN=" + file.getFileName(),
                                "-ext",
                                "san=dns:localhost",
                                "-keystore",
                                file.toString(),
                                "-storetype",
                                "PKCS12",
                                "-storepass",
                                PASSWORD)
                        .redirectErrorStream(true)
                        .start();
        String said = new String(keytool.getInputStream().readAllBytes(), StandardCharsets.UTF_8);

        assertEquals(0, keytool.waitFor(), said);

        KeyStore store = KeyStore.getInstance("PKCS12");

        try (InputStream stored = Files.newInputStream(file)) {
            store.load(stored, PASSWORD.toCharArray());
        }
        return store;
    }

    private static String pem(Path file, KeyStore... stores) throws Exception {
        StringBuilder text = new StringBuilder("The authorities of a test.\n");

        for (KeyStore store : stores) {
            text.append("-----BEGIN CERTIFICATE-----\n")
                    .append(
                            Base64.getMimeEncoder()
                                    .encodeToString(store.getCertificate("one").getEncoded()))
                    .append("\n-----END CERTIFICATE-----\n");
        }
        return Files.writeString(file, text).toString();
    }
}
