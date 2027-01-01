package com.example.golden;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.factories.DefaultJWSSignerFactory;
import com.nimbusds.jose.jwk.Curve;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.gen.ECKeyGenerator;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.util.Base64URL;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import com.example.golden.kit.Json;

/**
 * An identity provider, as far as this service ever meets one: a key it signs tokens with, and an
 * address on this machine it publishes the public half at. The key is made here each time, so no
 * private key is kept beside the tests, and nothing goes over the network.
 */
record TestProvider(JWSAlgorithm algorithm, JWK key) {
    static final String ISSUER = "https://id.example.com/realms/test";
    static final String AUDIENCE = "test-service";
    static final String KEY_ID = "key-1";

    /** In the place of a claim that is to be left out, where null is one that holds nothing. */
    static final Object LEFT_OUT = new Object();

    /** A provider that signs the way most do. */
    static TestProvider any() {
        return signing(JWSAlgorithm.RS256, KEY_ID);
    }

    /** One with a new key, of the kind this signature takes. */
    static TestProvider signing(JWSAlgorithm algorithm, String keyId) {
        try {
            return new TestProvider(
                    algorithm,
                    JWSAlgorithm.Family.RSA.contains(algorithm)
                            ? new RSAKeyGenerator(2048).keyID(keyId).generate()
                            : new ECKeyGenerator(
                                            Curve.forJWSAlgorithm(algorithm).iterator().next())
                                    .keyID(keyId)
                                    .generate());
        } catch (JOSEException cause) {
            throw new IllegalStateException(cause);
        }
    }

    /** What a token says when nothing is wrong with it, with some of it replaced. */
    static Map<String, Object> claims(Map<String, Object> replaced) {
        long now = Instant.now().getEpochSecond();
        Map<String, Object> said = new HashMap<>();

        said.put("iss", ISSUER);
        said.put("aud", AUDIENCE);
        said.put("sub", "alice");
        said.put("iat", now);
        said.put("exp", now + 300);
        said.putAll(replaced);
        said.values().removeIf(value -> value == LEFT_OUT);
        return said;
    }

    /** A token as this provider signs one, with some of what it says replaced. */
    String token(Map<String, Object> replaced) {
        return token("JWT", claims(replaced));
    }

    /** One whose header says it is this kind of token, or says nothing of it for null. */
    String token(String kind, Map<String, Object> claims) {
        Map<String, Object> header = new HashMap<>();

        header.put("alg", algorithm.getName());
        header.put("kid", key.getKeyID());
        if (kind != null) {
            header.put("typ", kind);
        }
        return signed(Json.text(header), Json.text(claims));
    }

    /** A token with its header and claims written out by hand, whatever they say. */
    String signed(String header, String claims) {
        String message = Base64URL.encode(header) + "." + Base64URL.encode(claims);

        try {
            return message
                    + "."
                    + new DefaultJWSSignerFactory()
                            .createJWSSigner(key, algorithm)
                            .sign(
                                    new JWSHeader(algorithm),
                                    message.getBytes(StandardCharsets.US_ASCII));
        } catch (JOSEException cause) {
            throw new IllegalStateException(cause);
        }
    }

    /** The public half of the key, as this provider publishes it. */
    Map<String, Object> published() {
        return new HashMap<>(key.toPublicJWK().toJSONObject());
    }

    /** What is at the address the keys are published at. */
    static String setOf(Object... keys) {
        return Json.text(Map.of("keys", List.of(keys)));
    }

    /** An address on this machine that answers, until it is closed, and how often it was asked. */
    record Published(HttpServer server, ExecutorService threads, AtomicInteger asked)
            implements AutoCloseable {
        static Published answering(HttpHandler handler) {
            try {
                return on(HttpServer.create(), handler);
            } catch (IOException cause) {
                throw new UncheckedIOException(cause);
            }
        }

        static Published on(HttpServer server, HttpHandler handler) throws IOException {
            AtomicInteger asked = new AtomicInteger();
            ExecutorService threads = Executors.newCachedThreadPool();

            server.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.setExecutor(threads);
            server.createContext(
                    "/keys",
                    exchange -> {
                        asked.incrementAndGet();
                        try (exchange) {
                            handler.handle(exchange);
                        }
                    });
            server.start();
            return new Published(server, threads, asked);
        }

        static Published holding(String text) {
            return answering(saying(200, text));
        }

        static HttpHandler saying(int status, String text) {
            return exchange -> {
                byte[] body = text.getBytes(StandardCharsets.UTF_8);

                exchange.sendResponseHeaders(status, body.length);
                exchange.getResponseBody().write(body);
            };
        }

        String address() {
            return "http://127.0.0.1:" + server.getAddress().getPort() + "/keys";
        }

        @Override
        public void close() {
            server.stop(0);
            threads.shutdownNow();
        }
    }
}
