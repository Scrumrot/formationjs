package com.example.golden;

import java.io.IOException;
import java.security.Key;
import java.security.interfaces.RSAPublicKey;
import java.text.ParseException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.UnaryOperator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.AsymmetricJWK;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.SignedJWT;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;

import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.JwtAudienceValidator;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

import com.example.golden.kit.Caller;
import com.example.golden.kit.Headers;
import com.example.golden.kit.Identify;
import com.example.golden.kit.NotReady;

/**
 * Finds out who is calling by a bearer token: every request carries one, signed by an identity
 * provider (OpenID Connect), and this class checks it.
 *
 * <p>The service never sees a password, a session or a smart card. Signing in is the provider's
 * business, whatever it takes there. What reaches this service is the provider's signed statement
 * of who that was, and all that is decided here is whether to believe it:
 *
 * <ul>
 *   <li>it was signed by one of the provider's own keys ({@code OIDC_JWKS_URL})
 *   <li>the provider is the one this service trusts ({@code OIDC_ISSUER})
 *   <li>it was issued for this service and not for another ({@code OIDC_AUDIENCE})
 *   <li>it has not expired, and is good already
 *   <li>it is a token for calling a service with, as far as a token says what it is: see {@link
 *       TokenKind}
 * </ul>
 *
 * <p>The signature and the claims are checked by Spring Security's token decoder, and nothing else
 * of Spring Security is here: no filter stands in front of the routes. Who may do what once a
 * caller is known is in {@code formation.config.json}, as each resource's {@code "access"}, and is
 * enforced by the generated handlers.
 *
 * <p>The settings, read from the environment when the service starts. It does not start with one
 * that is missing or that cannot mean what it says:
 *
 * <ul>
 *   <li>{@code OIDC_ISSUER}, required. The provider, exactly as its tokens name it in {@code iss}.
 *       For Keycloak: {@code https://<host>/realms/<realm>}.
 *   <li>{@code OIDC_AUDIENCE}, required. Who a token must be meant for ({@code aud}): the name this
 *       service goes by at the provider. A name of its own, and never the client id an application
 *       signs people in with: an ID token carries that id as its {@code aud}.
 *   <li>{@code OIDC_JWKS_URL}, required. Where the provider publishes its signing keys, which is an
 *       {@code https://} address: see {@link ProviderKeys#at}. For Keycloak: {@code
 *       <issuer>/protocol/openid-connect/certs}.
 *   <li>{@code OIDC_JWKS_UNENCRYPTED}, optional, and for development only. The host of an {@code
 *       http://} address of keys on another machine, exactly as that address writes it, port
 *       included, to say that they are fetched from there unencrypted on purpose.
 *   <li>{@code OIDC_CA_FILE}, optional. A PEM file of the authorities whose word is taken for the
 *       provider's certificate. Those and no others. Left out, it is the ones this Java trusts.
 *   <li>{@code OIDC_ROLES_CLAIM}, optional. Where in a token the caller's roles are, as a dotted
 *       path. Left out, it is {@code roles} under the name {@code OIDC_AUDIENCE} holds under {@code
 *       resource_access}, which is where Keycloak puts the roles somebody has at one service. That
 *       name is taken whole, dots included. A realm's roles ({@code realm_access.roles}) are every
 *       service's at once, and are not read unless this says so. A dotted path cannot name a claim
 *       whose own name has a dot in it.
 *   <li>{@code OIDC_TOKEN_TYPE}, optional: {@code at+jwt}, and nothing else. With it, a token is
 *       taken only when its header says it is an access token (RFC 9068).
 *   <li>{@code OIDC_AUTHORIZED_PARTIES}, optional. The client ids whose tokens are taken, with
 *       commas between: a token's {@code azp}, or its {@code client_id} where it has no {@code
 *       azp}.
 * </ul>
 *
 * <p>The keys' address is asked for, and not looked up in the issuer's own discovery document.
 * Whose keys this service believes is the whole of what it trusts, so it is written down where the
 * service is deployed and can be read there.
 */
final class ByToken implements Identify {
    /**
     * The signatures taken: the ones made with a private key the provider keeps to itself. The
     * family that signs and checks with one shared secret (HS256) is left out on purpose. A
     * service that took it could be handed a token signed with something it publishes. So is
     * {@code none}, which is no signature.
     *
     * <p>EdDSA is not here because the library that checks signatures asks for another one to do
     * it, which this service does not have. A token signed that way is refused like any other.
     */
    static final Set<JWSAlgorithm> ALGORITHMS =
            Set.of(
                    JWSAlgorithm.RS256,
                    JWSAlgorithm.RS384,
                    JWSAlgorithm.RS512,
                    JWSAlgorithm.PS256,
                    JWSAlgorithm.PS384,
                    JWSAlgorithm.PS512,
                    JWSAlgorithm.ES256,
                    JWSAlgorithm.ES384,
                    JWSAlgorithm.ES512);

    /** How many reasons the service says it refused a signed token for, in one run. */
    static final int REFUSALS_SHOWN = 20;

    /** How far this machine's clock and the provider's may disagree before it matters. */
    private static final Duration CLOCK_TOLERANCE = Duration.ofSeconds(5);

    /** The shortest RSA key a signature is believed by. A shorter one can be worked out. */
    private static final int LEAST_RSA_BITS = 2048;

    /** One token after the scheme, in the characters a signed token is written in. */
    private static final Pattern BEARER =
            Pattern.compile("[ \t]*Bearer +([A-Za-z0-9._-]+)[ \t]*", Pattern.CASE_INSENSITIVE);

    /**
     * @param rolesPath where in a token the roles are, as the names to go down by
     * @param kind what a token has to say of itself
     */
    record Settings(String issuer, String audience, List<String> rolesPath, TokenKind kind) {}

    private final Settings settings;
    private final ProviderKeys keys;
    private final Consumer<String> log;

    /**
     * The reasons a signed token was already said to be refused for. Whoever holds one such token
     * has the line written with every request they care to send. So each reason is said once, and
     * after so many of them one line says that the rest will not be.
     */
    private final List<String> refused = new ArrayList<>();

    /** @param log where this says what whoever runs the service has to know */
    ByToken(Settings settings, ProviderKeys keys, Consumer<String> log) {
        this.settings = settings;
        this.keys = keys;
        this.log = log;
    }

    /**
     * Nobody, for a request with no token and for one whose token does not hold: expired, signed by
     * a key the provider does not publish, meant for somebody else, not a token at all, or not one
     * to call a service with. The caller is told nothing of which. Why a token the provider really
     * signed was refused goes to the log, and the token never does.
     *
     * <p>It fails where the fault is not the token's: the provider's keys could not be fetched, or
     * the one it signed with cannot be used. A caller with a good token must not be told it was
     * refused because this service could not check.
     */
    @Override
    public Caller identify(Headers headers) throws IOException {
        String authorization = headers.once("Authorization");
        Matcher bearer = BEARER.matcher(authorization == null ? "" : authorization);

        if (!bearer.matches()) {
            return Caller.NOBODY;
        }

        SignedJWT token;

        // Read before anything is checked, to find which key to check with. Nothing in it is
        // believed. A token with no signature is not read as one here, and ends as nobody.
        try {
            token = SignedJWT.parse(bearer.group(1));
        } catch (ParseException unread) {
            return Caller.NOBODY;
        }
        if (!ALGORITHMS.contains(token.getHeader().getAlgorithm())) {
            return Caller.NOBODY;
        }

        List<JWK> fitting = keys.fitting(token.getHeader());

        // One key, or the token is checked against nothing: with several that fit, which one the
        // provider meant is a guess.
        if (fitting.size() != 1 || !holds(token, usable(fitting.get(0)))) {
            return Caller.NOBODY;
        }

        // As the token writes them. The decoder's own account of the claims turns a number into
        // text, and a subject that is a number names nobody.
        Map<String, Object> claims = token.getPayload().toJSONObject();

        // The issuer again, letter for letter. The decoder reads one as an address before it
        // compares, and an address is the same to it with HTTPS:// before it or /x/../ inside.
        if (!settings.issuer().equals(claims.get("iss"))) {
            return Caller.NOBODY;
        }

        String kind =
                token.getHeader().getType() == null ? null : token.getHeader().getType().getType();
        String why = settings.kind().refusal(kind, claims);

        if (why != null) {
            sayRefused(why);
            return Caller.NOBODY;
        }
        // The provider that signed it is the one checked above, so there is no issuer to tell one
        // caller from another by, as there is for a certificate.
        return claims.get("sub") instanceof String subject && !subject.isEmpty()
                ? new Caller(subject, rolesIn(claims, settings.rolesPath()), null)
                : Caller.NOBODY;
    }

    /** The key a token's signature is checked with, or a failure: a caller cannot mend one. */
    private static Key usable(JWK key) throws IOException {
        Key made;

        try {
            made = ((AsymmetricJWK) key).toPublicKey();
        } catch (JOSEException cause) {
            throw new IOException(
                    "A key the identity provider publishes cannot be used.", cause);
        }
        // Counted in the number itself. The bytes it is written in say nothing: a short key with
        // zeros in front of it is as many bytes as a long one.
        if (made instanceof RSAPublicKey rsa && rsa.getModulus().bitLength() < LEAST_RSA_BITS) {
            throw new IOException(
                    "A key the identity provider publishes cannot be used: it is an RSA key of "
                            + rsa.getModulus().bitLength()
                            + " bits, and one of fewer than "
                            + LEAST_RSA_BITS
                            + " is not believed.");
        }
        return made;
    }

    /** Whether the key signed the token, and the token is for this service and for now. */
    private boolean holds(SignedJWT token, Key key) throws IOException {
        DefaultJWTProcessor<SecurityContext> processor = new DefaultJWTProcessor<>();

        processor.setJWSKeySelector((header, context) -> List.of(key));
        // What kind of token it says it is, and its claims, are asked about apart from this.
        processor.setJWSTypeVerifier((type, context) -> {});
        processor.setJWTClaimsSetVerifier((claims, context) -> {});

        JwtTimestampValidator time = new JwtTimestampValidator(CLOCK_TOLERANCE);

        // One that does not say when it stops being good is good for ever to whoever has a copy.
        time.setAllowEmptyExpiryClaim(false);

        NimbusJwtDecoder decoder = new NimbusJwtDecoder(processor);

        decoder.setJwtValidator(
                new DelegatingOAuth2TokenValidator<>(
                        time,
                        new JwtIssuerValidator(settings.issuer()),
                        new JwtAudienceValidator(settings.audience())));
        try {
            decoder.decode(token.serialize());
            return true;
        } catch (BadJwtException wrong) {
            return false;
        } catch (JwtException cause) {
            // Not the token: what was to check it could not.
            throw new IOException("A bearer token could not be checked.", cause);
        }
    }

    /**
     * The roles a token says its holder has. A list of names is read as it is, and a single text as
     * names with spaces between, which is how a token spells its {@code scope}. Anything else is no
     * roles: a caller is never given a role this could not read.
     */
    private static List<String> rolesIn(Map<String, Object> claims, List<String> path) {
        Object held = claims;

        for (String name : path) {
            held = held instanceof Map<?, ?> map ? map.get(name) : null;
        }
        if (held instanceof List<?> listed) {
            return listed.stream()
                    .filter(String.class::isInstance)
                    .map(Object::toString)
                    .toList();
        }
        return held instanceof String names
                ? Arrays.stream(names.split(" ")).filter(role -> !role.isEmpty()).toList()
                : List.of();
    }

    private void sayRefused(String why) {
        // One request at a time: two at once could both be the last that is said.
        synchronized (refused) {
            if (refused.size() > REFUSALS_SHOWN || refused.contains(why)) {
                return;
            }
            refused.add(why);
            log.accept(refused.size() > REFUSALS_SHOWN ? noMoreRefused() : why);
        }
    }

    static String noMoreRefused() {
        return "Tokens the provider signed have been refused for "
                + REFUSALS_SHOWN
                + " different reasons since this service started, and each was said once. Others"
                + " are still refused, and are no longer shown.";
    }

    /**
     * How to find out who sent a request, from the settings the service was started with. It
     * refuses where one is missing, and names every one that is: a service that cannot tell who is
     * calling must not start as if it could. It refuses, too, a setting that cannot mean what it
     * says: one that narrows whose tokens are taken, misread, is a service that takes more than
     * whoever set it believes.
     *
     * <p>A setting that is there and empty is one nobody set: a ConfigMap or a compose file hands
     * on a name with nothing in it. What is let go around one is what a file leaves there: spaces,
     * tabs and line ends.
     *
     * <p>Nothing is fetched here. The provider is asked for its keys when the first token arrives.
     *
     * @param setting reads one by name, or null where it was not given
     */
    static ByToken from(UnaryOperator<String> setting, Consumer<String> log) {
        List<String> missing =
                Stream.of("OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL")
                        .filter(name -> given(setting, name).isEmpty())
                        .toList();

        if (!missing.isEmpty()) {
            throw new NotReady(
                    "This service identifies its callers and was not told how: "
                            + String.join(", ", missing)
                            + (missing.size() == 1 ? " is" : " are")
                            + " not set.",
                    "ByToken.java says what each setting is, and README.md has an example.");
        }

        TokenKind kind =
                TokenKind.from(
                        given(setting, "OIDC_TOKEN_TYPE"),
                        given(setting, "OIDC_AUTHORIZED_PARTIES"));
        String audience = given(setting, "OIDC_AUDIENCE");
        String rolesClaim = given(setting, "OIDC_ROLES_CLAIM");
        String unencrypted = given(setting, "OIDC_JWKS_UNENCRYPTED");
        ProviderKeys keys =
                ProviderKeys.at(
                        given(setting, "OIDC_JWKS_URL"),
                        unencrypted,
                        given(setting, "OIDC_CA_FILE"));

        // An address taken with the setting set is taken because of it: it is refused wherever it
        // gives nothing up.
        if (!unencrypted.isEmpty()) {
            log.accept(ProviderKeys.unencryptedWarning(unencrypted));
        }
        return new ByToken(
                new Settings(
                        given(setting, "OIDC_ISSUER"),
                        audience,
                        // The audience is one name to go down by, whatever is in it.
                        rolesClaim.isEmpty()
                                ? List.of("resource_access", audience, "roles")
                                : List.of(rolesClaim.split("\\.", -1)),
                        kind),
                keys,
                log);
    }

    private static String given(UnaryOperator<String> setting, String name) {
        String value = setting.apply(name);

        // Not strip() or trim(): each takes off more than these four, and what counts as a space
        // differs from one language to the next.
        return value == null
                ? ""
                : value.replaceAll("\\A[ \t\r\n]+", "").replaceAll("[ \t\r\n]+\\z", "");
    }
}
