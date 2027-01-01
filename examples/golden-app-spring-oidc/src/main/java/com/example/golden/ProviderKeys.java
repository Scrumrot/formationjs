package com.example.golden;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.ProxySelector;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.text.ParseException;
import java.time.Duration;
import java.util.Collection;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.ECKey;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.KeyOperation;
import com.nimbusds.jose.jwk.KeyUse;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.util.JSONObjectUtils;

import com.example.golden.kit.NotReady;

/**
 * The identity provider's keys: fetched from where it publishes them when the first token arrives,
 * kept, and asked for again when they are ten minutes old or when a token is signed with a key that
 * is not among them, which is how a provider's change of keys reaches a running service.
 *
 * <p>A request waits for the keys on a thread of the server's, so who waits is held down. In the
 * last minute the keys are good for, one request asks for new ones and every other goes on with
 * the ones there are. And only so many wait at once for keys there are none of.
 */
final class ProviderKeys {
    /** How long the provider is given to answer with its keys, from the first byte to the last. */
    static final Duration ASKED_FOR = Duration.ofSeconds(5);

    /** How long keys are kept. One the provider has withdrawn is believed for no longer. */
    static final Duration KEPT_FOR = Duration.ofSeconds(600);

    /**
     * How soon the keys may be asked for again because a token names one that is not among them. A
     * caller can make such a name up: without a wait, every request with an invented key would be a
     * request to the provider.
     */
    static final Duration ASKED_AGAIN_AFTER = Duration.ofSeconds(30);

    /** How long a failure to fetch is answered from, so that each request does not wait for one. */
    static final Duration FAILED_FOR = Duration.ofSeconds(5);

    /**
     * How old keys are when one request goes for new ones while the rest go on with these. Without
     * it every request with a token waits, at the tenth minute, for the one that asks.
     */
    static final Duration ASKED_AHEAD_AFTER = Duration.ofSeconds(540);

    /**
     * How many requests may wait for the keys at once, the one that asks among them. A token that
     * names a key nobody has costs nothing to send, and each request waits on one of the server's
     * threads, of which Tomcat has two hundred unless it is told otherwise. With no limit, a
     * provider that is slow to answer is a service with no thread left for anybody, the routes
     * that ask for no token among them. Past the limit a request fails at once, as it would have
     * if the provider had.
     */
    static final int WAITING_AT_MOST = 64;

    /** The most an answer may hold and still be read. A set of keys is a few thousand bytes. */
    static final int LARGEST = 1024 * 1024;

    /** The addresses of this machine, by number, each part of it written as people write one. */
    private static final Pattern LOOPBACK =
            Pattern.compile("127(\\.(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3}|\\[::1\\]");

    private static final int LARGEST_PORT = 65535;

    /** What asks the provider. */
    @FunctionalInterface
    interface Provider {
        List<JWK> keys() throws IOException;
    }

    /**
     * What is held. The times are the clock's nanoseconds, and null for never.
     *
     * @param at when the keys were fetched
     * @param asked when the provider was last asked, whatever came of it
     * @param failed what the last ask said, if it failed
     */
    private record Fetched(List<JWK> keys, Long at, Long asked, String failed) {}

    private final Provider provider;
    private final LongSupplier clock;

    /**
     * Read with no lock: a request whose key is here is answered at once, whatever another one is
     * waiting for.
     */
    private volatile Fetched held = new Fetched(List.of(), null, null, null);

    /** Whose turn it is to ask, so that a hundred requests arriving together are one fetch. */
    private final ReentrantLock asking = new ReentrantLock();

    /** A place for each request that may wait its turn. */
    private final Semaphore places = new Semaphore(WAITING_AT_MOST);

    /** @param clock nanoseconds that only go forward, whatever is done to the machine's time */
    ProviderKeys(Provider provider, LongSupplier clock) {
        this.provider = provider;
        this.clock = clock;
    }

    /**
     * The keys a token with this header could have been signed with, asking the provider where what
     * is held will not do. It fails where the last ask failed and that leaves the token unable to
     * be checked. A token whose key is held is checked whatever became of the last ask.
     */
    List<JWK> fitting(JWSHeader header) throws IOException {
        Fetched seen = held;

        if (!isWanting(seen, header)) {
            return answer(isDue(seen) ? ahead(seen) : seen, header);
        }
        if (!places.tryAcquire()) {
            throw new IOException(
                    "More requests are waiting for the identity provider's keys than may wait at"
                            + " once ("
                            + WAITING_AT_MOST
                            + ").");
        }
        try {
            asking.lock();
            try {
                // Another request may have asked while this one waited its turn. What that one
                // came back with is as good as anything this one would get.
                if (held == seen) {
                    held = asked(seen);
                }
                return answer(held, header);
            } finally {
                asking.unlock();
            }
        } finally {
            places.release();
        }
    }

    /** How many requests are waiting for the keys now, the one that asks among them. */
    int waiting() {
        return WAITING_AT_MOST - places.availablePermits();
    }

    /**
     * Whether keys that are still good are old enough to be asked for again. After an ask that
     * failed, not before the wait a failure has.
     */
    private boolean isDue(Fetched seen) {
        return seen.at() != null
                && isPast(seen.at(), ASKED_AHEAD_AFTER)
                && !isPast(seen.at(), KEPT_FOR)
                && isPast(seen.asked(), FAILED_FOR);
    }

    /**
     * What is held once this request has asked ahead of time. Where another request is asking
     * already, it is what this one saw: it waits for nothing, since the keys it saw are good.
     */
    private Fetched ahead(Fetched seen) {
        if (!asking.tryLock()) {
            return seen;
        }
        try {
            if (held == seen) {
                held = asked(seen);
            }
            return held;
        } finally {
            asking.unlock();
        }
    }

    private Fetched asked(Fetched before) {
        try {
            List<JWK> keys = provider.keys();
            long now = clock.getAsLong();

            return new Fetched(keys, now, now, null);
        } catch (IOException cause) {
            // What was held is kept: keys that are still good are good with the provider away.
            return new Fetched(before.keys(), before.at(), clock.getAsLong(), cause.getMessage());
        } catch (RuntimeException cause) {
            // On record like any other, or each request after it would be an ask of its own. Its
            // own words are not repeated: nothing here wrote them, so nothing says what is in them.
            return new Fetched(
                    before.keys(),
                    before.at(),
                    clock.getAsLong(),
                    "The identity provider's keys could not be fetched ("
                            + cause.getClass().getSimpleName()
                            + ").");
        }
    }

    /**
     * Whether the provider is to be asked. The waits are counted from the last ask and not the last
     * answer, or neither would hold while the provider is down. An ask that failed is made again
     * after the shorter one, or a provider that was away for a second would leave every token
     * signed with its new key answered as a failure for half a minute.
     */
    private boolean isWanting(Fetched seen, JWSHeader header) {
        boolean stale = isPast(seen.at(), KEPT_FOR);

        if (!stale && !fitting(seen.keys(), header).isEmpty()) {
            return false;
        }
        return isPast(
                seen.asked(), stale || seen.failed() != null ? FAILED_FOR : ASKED_AGAIN_AFTER);
    }

    private boolean isPast(Long since, Duration wait) {
        return since == null || clock.getAsLong() - since >= wait.toNanos();
    }

    private List<JWK> answer(Fetched seen, JWSHeader header) throws IOException {
        List<JWK> found =
                isPast(seen.at(), KEPT_FOR) ? List.of() : fitting(seen.keys(), header);

        if (found.isEmpty() && seen.failed() != null) {
            throw new IOException(seen.failed());
        }
        return found;
    }

    /** The one a token names, if it names one, and any that fit, if it does not. */
    private static List<JWK> fitting(List<JWK> keys, JWSHeader header) {
        return keys.stream()
                .filter(
                        key ->
                                header.getKeyID() == null
                                        || header.getKeyID().equals(key.getKeyID()))
                .filter(key -> signs(key, header.getAlgorithm()))
                .toList();
    }

    /**
     * Whether a key is one a token signed this way could have been signed with: the right kind of
     * key, not marked as being for something else ({@code use}, or {@code key_ops} with no {@code
     * verify} in it), and not marked as being for another signature. The token says which signature
     * it carries, and the token is the caller's. So what the key is decides. And a key that says of
     * itself that it is not good now is not: some providers go on listing one they have withdrawn.
     */
    private static boolean signs(JWK key, JWSAlgorithm algorithm) {
        boolean kind =
                key instanceof RSAKey
                        ? JWSAlgorithm.Family.RSA.contains(algorithm)
                        : key instanceof ECKey curved
                                && JWSAlgorithm.Family.EC.contains(algorithm)
                                && Curve.forJWSAlgorithm(algorithm).contains(curved.getCurve());

        return kind
                && (key.getKeyUse() == null || KeyUse.SIGNATURE.equals(key.getKeyUse()))
                && (key.getKeyOperations() == null
                        || key.getKeyOperations().contains(KeyOperation.VERIFY))
                && (key.getAlgorithm() == null || algorithm.equals(key.getAlgorithm()))
                && isCurrent(key);
    }

    /** Whether a key is good now by its own account: not withdrawn, not too late or too early. */
    private static boolean isCurrent(JWK key) {
        Date now = new Date();

        return key.getKeyRevocation() == null
                && (key.getExpirationTime() == null || now.before(key.getExpirationTime()))
                && (key.getNotBeforeTime() == null || !now.before(key.getNotBeforeTime()));
    }

    /**
     * The keys in what a provider publishes: {@code {"keys": [...]}}. One that cannot be read is
     * passed over, and is no reason to refuse the rest: a provider lists keys this service has no
     * use for beside the ones it has, and may list kinds that did not exist when this was written.
     */
    static List<JWK> keysIn(String text) throws IOException {
        Map<String, Object> read;

        try {
            read = JSONObjectUtils.parse(text);
        } catch (ParseException cause) {
            throw new IOException("it is not a JSON object");
        }
        if (read == null || !(read.get("keys") instanceof List<?> listed)) {
            throw new IOException("it is not a set of keys: there is no list named \"keys\" in it");
        }
        return listed.stream().map(ProviderKeys::keyIn).filter(Objects::nonNull).toList();
    }

    @SuppressWarnings("unchecked")
    private static JWK keyIn(Object listed) {
        try {
            return listed instanceof Map<?, ?> key ? JWK.parse((Map<String, Object>) key) : null;
        } catch (ParseException | RuntimeException unread) {
            return null;
        }
    }

    // ---- Where they are fetched from ---------------------------------------------------------

    /**
     * The keys a provider publishes at an address. Nothing is fetched here.
     *
     * <p>An address that is not HTTPS is refused, unless it is on this machine ({@code localhost},
     * {@code 127.0.0.1}, {@code [::1]}). The keys are the whole of what this service believes:
     * whoever can answer for that address can sign a token as anybody. Over HTTPS the answer is the
     * provider's, or the connection fails. Over plain HTTP it is whoever is on the way, and nothing
     * would show it. A provider one host over, inside a cluster or a private network, is no
     * exception.
     *
     * <p>There is one way round that, for a provider run for development on another host, which has
     * no certificate to offer: {@code OIDC_JWKS_UNENCRYPTED}, which has to hold the host of the
     * address exactly as the address writes it, port included. Not {@code true}: a switch that is
     * on stays on when the address is changed to somewhere that matters. For the same reason the
     * setting is refused where nothing is given up.
     *
     * <p>The address is asked as it is written: an answer that sends the request somewhere else is
     * not followed there. A proxy the JVM is told of ({@code -Dhttps.proxyHost}) is gone through,
     * except for an address on this machine.
     *
     * @param unencrypted what {@code OIDC_JWKS_UNENCRYPTED} holds, or empty
     * @param authorities the file {@code OIDC_CA_FILE} names, or empty for the authorities this
     *     Java trusts
     */
    static ProviderKeys at(String written, String unencrypted, String authorities) {
        // Read before the address is looked at, and used after, as the services in TypeScript and
        // Rust do: a service with two settings wrong is told of the same one by each.
        byte[] pem = authorities.isEmpty() ? null : read(authorities);
        URI address = addressIn(written);
        boolean here = isThisMachine(address);
        boolean safe = here || "https".equalsIgnoreCase(address.getScheme());

        if (safe && !unencrypted.isEmpty()) {
            throw new NotReady(
                    "OIDC_JWKS_UNENCRYPTED is set, and OIDC_JWKS_URL is not an http:// address on"
                            + " another machine: its keys come over https://, or from this machine,"
                            + " and nothing is given up. It is: "
                            + shown(unencrypted),
                    "Remove it. The setting is for a provider run for development and for nothing"
                            + " else, and one left behind is one waiting for the address to"
                            + " change.");
        }
        if (!safe && unencrypted.isEmpty()) {
            throw new NotReady(
                    "OIDC_JWKS_URL is an http:// address on another machine, and keys are not"
                            + " fetched from one: they would come unencrypted, and whoever is on"
                            + " the way could put their own in their place and sign tokens this"
                            + " service believes. It is: "
                            + shown(written),
                    "It has to start with https://. An http:// address is taken only for a provider"
                            + " on this machine (localhost, 127.0.0.1, [::1]), or for one run for"
                            + " development on a host that OIDC_JWKS_UNENCRYPTED names again.");
        }
        if (!safe && !unencrypted.equals(hostAsWritten(written))) {
            throw new NotReady(
                    "OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL. It is "
                            + shown(unencrypted)
                            + ", and the address is: "
                            + shown(written),
                    "It has to be that host exactly as the address writes it, port included: what"
                            + " stands between http:// and the next slash.");
        }
        // It would be left out of the request, and a provider that wanted it would refuse.
        if (address.getRawUserInfo() != null) {
            throw new NotReady(
                    "OIDC_JWKS_URL holds a user name or a password, and none is sent when keys are"
                            + " fetched.",
                    "Take it out: a provider publishes its keys to anyone.");
        }

        HttpClient.Builder client =
                HttpClient.newBuilder()
                        .version(HttpClient.Version.HTTP_1_1)
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .connectTimeout(ASKED_FOR);

        if (here) {
            client.proxy(ProxySelector.of(null));
        }
        if (pem != null) {
            client.sslContext(trusting(pem));
        }

        HttpClient built = client.build();

        return new ProviderKeys(() -> fetch(built, address), System::nanoTime);
    }

    private static URI addressIn(String written) {
        URI address;

        try {
            address = new URI(written);
        } catch (URISyntaxException cause) {
            throw notAnAddress(written);
        }
        // sso.example.com:8443/certs is an address with sso.example.com for its scheme. Left to
        // start, the service would answer every token with a failure.
        if (address.getHost() == null
                || address.getPort() > LARGEST_PORT
                || !("https".equalsIgnoreCase(address.getScheme())
                        || "http".equalsIgnoreCase(address.getScheme()))) {
            throw notAnAddress(written);
        }
        return address;
    }

    private static NotReady notAnAddress(String written) {
        return new NotReady(
                "OIDC_JWKS_URL is not an address keys can be fetched from. It is: "
                        + shown(written),
                "It has to start with https:// and name a host. For Keycloak:"
                        + " https://<host>/realms/<realm>/protocol/openid-connect/certs");
    }

    /** An address as a refusal shows it: not at all, where it may hold a password or a key. */
    private static String shown(String written) {
        return written.contains("@") || written.contains("?")
                ? "(not shown, since it may hold a password)"
                : TokenKind.quoted(written);
    }

    /**
     * Read from the address as written. A name that resolves to this machine is not known to, and a
     * name that only says it does ({@code app.localhost}) is somebody else's to answer for.
     */
    private static boolean isThisMachine(URI address) {
        String host = address.getHost();

        return host.equalsIgnoreCase("localhost") || LOOPBACK.matcher(host).matches();
    }

    /**
     * What stands between {@code http://} and the next {@code /}, {@code ?} or {@code #}. Null
     * where an {@code @} stands there: {@code http://keycloak:8080@elsewhere/} is a request to
     * {@code elsewhere}. Text, because it is compared with what somebody wrote while looking at the
     * address.
     */
    private static String hostAsWritten(String written) {
        String host = written.substring("http://".length()).split("[/?#]", 2)[0];

        return host.contains("@") ? null : host;
    }

    /** What the service says when it starts fetching keys unencrypted on purpose, every time. */
    static String unencryptedWarning(String host) {
        return "OIDC_JWKS_UNENCRYPTED is in use: the identity provider's keys are fetched from "
                + host
                + " over plain http://. Whoever is on the network between this service and "
                + host
                + " can answer with keys of their own and sign tokens this service believes, and"
                + " nothing would show it. This is for a provider run for development, and for"
                + " nothing else.";
    }

    private static byte[] read(String file) {
        try {
            return Files.readAllBytes(Path.of(file));
        } catch (IOException | InvalidPathException cause) {
            throw new NotReady(
                    "OIDC_CA_FILE names " + TokenKind.quoted(file) + ", which cannot be read.",
                    "Name a PEM file the service may read, or remove the setting.");
        }
    }

    /** Trust in the authorities of a PEM file, and in no others. */
    private static SSLContext trusting(byte[] pem) {
        try {
            KeyStore authorities = KeyStore.getInstance(KeyStore.getDefaultType());

            authorities.load(null, null);
            for (Certificate each : certificatesIn(pem)) {
                authorities.setCertificateEntry("authority-" + authorities.size(), each);
            }

            TrustManagerFactory trust =
                    TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            SSLContext context = SSLContext.getInstance("TLS");

            trust.init(authorities);
            context.init(null, trust.getTrustManagers(), null);
            return context;
        } catch (GeneralSecurityException | IOException cause) {
            throw new IllegalStateException(cause);
        }
    }

    private static Collection<? extends Certificate> certificatesIn(byte[] pem) {
        try {
            Collection<? extends Certificate> listed =
                    CertificateFactory.getInstance("X.509")
                            .generateCertificates(new ByteArrayInputStream(pem));

            if (!listed.isEmpty()) {
                return listed;
            }
        } catch (CertificateException unread) {
            // Said below, with nothing of the file in it.
        }
        throw new NotReady(
                "OIDC_CA_FILE holds no certificate that can be read as PEM.",
                "It is one certificate after another, each between BEGIN CERTIFICATE and END"
                        + " CERTIFICATE.");
    }

    // ---- Fetching them -----------------------------------------------------------------------

    /**
     * Asks once. The time is counted here and over the whole of it: the HTTP client's own limit
     * ends when an answer begins, and one that arrives a byte at a time would hold every caller.
     */
    private static List<JWK> fetch(HttpClient client, URI address) throws IOException {
        CompletableFuture<HttpResponse<InputStream>> sent =
                client.sendAsync(
                        HttpRequest.newBuilder(address).build(), BodyHandlers.ofInputStream());

        try {
            return keysIn(
                    sent.thenApply(ProviderKeys::bodyOf)
                            .get(ASKED_FOR.toMillis(), TimeUnit.MILLISECONDS));
        } catch (TimeoutException cause) {
            throw notHad(address, "it did not answer in " + ASKED_FOR.toSeconds() + " seconds");
        } catch (ExecutionException cause) {
            throw notHad(address, said(cause.getCause()));
        } catch (InterruptedException cause) {
            Thread.currentThread().interrupt();
            throw notHad(address, "the service is stopping");
        } catch (IOException cause) {
            throw notHad(address, "what it answered will not do, " + cause.getMessage());
        } finally {
            // Whatever is still on its way is let go of: nothing, where all of it was read.
            sent.cancel(true);
            sent.thenAccept(ProviderKeys::close);
        }
    }

    private static IOException notHad(URI address, String why) {
        return new IOException(
                "The identity provider's keys could not be had from "
                        + shown(address.toString())
                        + ": "
                        + why);
    }

    private static String bodyOf(HttpResponse<InputStream> response) {
        try (InputStream body = response.body()) {
            if (response.statusCode() != 200) {
                throw new IOException("it answered " + response.statusCode());
            }

            // What the answer says of its own length is not gone by.
            byte[] read = body.readNBytes(LARGEST + 1);

            if (read.length > LARGEST) {
                throw new IOException(
                        "it answered with more than "
                                + LARGEST
                                + " bytes, which is no set of keys");
            }
            return new String(read, StandardCharsets.UTF_8);
        } catch (IOException cause) {
            throw new UncheckedIOException(cause);
        }
    }

    private static void close(HttpResponse<InputStream> response) {
        try {
            response.body().close();
        } catch (IOException cause) {
            // It is over either way.
        }
    }

    /** Everything an error has to say, down to what caused it: a client's own message is short. */
    private static String said(Throwable error) {
        return Stream.iterate(error, Objects::nonNull, Throwable::getCause)
                .filter(each -> !(each instanceof UncheckedIOException))
                .map(
                        each ->
                                each.getMessage() == null
                                        ? each.getClass().getSimpleName()
                                        : each.getMessage())
                .distinct()
                .collect(Collectors.joining(": "));
    }
}
