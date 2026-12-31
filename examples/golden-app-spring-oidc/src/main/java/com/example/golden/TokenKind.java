package com.example.golden;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import com.example.golden.kit.NotReady;

/**
 * Whether a token the provider signed is one to call this service with.
 *
 * <p>A provider signs other tokens with the same keys. When somebody signs in to an application,
 * the application is handed an ID token: the provider's statement to that application of who signed
 * in. It is not permission to call anything, and a service that took one would be called by whoever
 * an application showed it to. A service can only go by what a token says of itself, and no one
 * mark is on every provider's ID token. Each of these refuses a token here, always:
 *
 * <ul>
 *   <li>a header that says it is some other kind of token ({@code typ})
 *   <li>Keycloak's own word for what a token is, among its claims ({@code typ}), where that is not
 *       {@code Bearer}
 *   <li>Amazon Cognito's word for the same ({@code token_use}), where that is not {@code access}
 *   <li>{@code at_hash} or {@code c_hash}, which OpenID Connect defines for an ID token alone
 *   <li>{@code cnf}, which binds a token to a key: it is good only with a proof that its holder has
 *       the key, and this service checks no such proof
 * </ul>
 *
 * <p>A provider may sign an ID token that carries none of those. What refuses that one is {@code
 * OIDC_AUDIENCE}: an ID token names the application it is for, so this service's name at the
 * provider has to be its own. {@code OIDC_TOKEN_TYPE} and {@code OIDC_AUTHORIZED_PARTIES} close
 * what is left, where the provider allows.
 *
 * <p>Nothing here closes the case where the provider knows the application and the service as one
 * thing (one app registration in Entra ID that is both): its ID token names this service, and
 * carries none of the marks. Register the service on its own there.
 *
 * @param accessTokensOnly whether a token's header has to say it is an access token
 * @param parties the clients a token has to have been issued to, or null for any
 */
record TokenKind(boolean accessTokensOnly, List<String> parties) {
    /** What a header says of a token that is for calling a service with (RFC 9068). */
    private static final String ACCESS_TOKEN = "at+jwt";

    /** And what one says that does not tell: every token is a JWT. */
    private static final Set<String> TAKEN = Set.of("jwt", ACCESS_TOKEN);

    /** How much of what a token said a line of the log shows, in characters. */
    private static final int SHOWN_AT_MOST = 64;

    private static final String ASKED_OF_TYPE =
            "OIDC_TOKEN_TYPE takes only one that says at+jwt there (or application/at+jwt), as an"
                    + " access token does where the provider follows RFC 9068.";

    /** From the two settings that narrow whose tokens are taken, each empty where it is not set. */
    static TokenKind from(String tokenType, String authorizedParties) {
        if (!tokenType.isEmpty() && !tokenType.equals(ACCESS_TOKEN)) {
            throw new NotReady(
                    "OIDC_TOKEN_TYPE can hold one thing, at+jwt: with it, a token is taken only"
                            + " when its header says it is an access token (\"typ\" of at+jwt or"
                            + " application/at+jwt, RFC 9068), which the provider has to be set to"
                            + " issue. It is: "
                            + quoted(tokenType),
                    "Set it to at+jwt, or remove it and a token whose header says JWT or says"
                            + " nothing is taken as well.");
        }

        List<String> parties =
                Arrays.stream(authorizedParties.split(",", -1))
                        .map(each -> each.replaceAll("\\A[ \t\r\n]+|[ \t\r\n]+\\z", ""))
                        .toList();

        if (!authorizedParties.isEmpty() && parties.contains("")) {
            throw new NotReady(
                    "OIDC_AUTHORIZED_PARTIES is a list of client ids with commas between them, and"
                            + " it has an entry with nothing in it. With the setting, a token is"
                            + " taken only when it was issued to one of those clients (\"azp\", or"
                            + " \"client_id\" where it has no \"azp\"), and a list with a gap in it"
                            + " is not the list somebody meant. It is: "
                            + quoted(authorizedParties),
                    "Write each client id with one comma between, or remove the setting.");
        }
        return new TokenKind(
                !tokenType.isEmpty(), authorizedParties.isEmpty() ? null : parties);
    }

    /**
     * Why a token is not one to call this service with, or null where it is. Asked only of a token
     * that has already held, so nobody without one the provider really signed can make the service
     * write anything. The header first, then the claims, then the settings that ask for more.
     *
     * <p>A claim that is there and holds nothing ({@code null}) is there: the claim is the mark.
     *
     * @param said the header's {@code typ}, as the header wrote it, or null
     */
    String refusal(String said, Map<String, Object> claims) {
        String why = refusalOfHeader(said);

        why = why == null ? refusalOfClaims(claims) : why;
        why = why == null && parties != null ? refusalOfParty(claims) : why;
        return why == null ? null : "A token the provider signed was refused: " + why;
    }

    private String refusalOfHeader(String said) {
        String kind = said == null ? null : kindOf(said);

        if (kind != null && !TAKEN.contains(kind)) {
            return "its header says it is "
                    + quoted(said)
                    + " (\"typ\"), and this service is called with a token that says JWT or at+jwt"
                    + " there (with application/ before it or without), or says nothing. Any other"
                    + " kind is a token for something else.";
        }
        if (!accessTokensOnly || ACCESS_TOKEN.equals(kind)) {
            return null;
        }
        return (said == null
                        ? "its header does not say what kind of token it is (no \"typ\")"
                        : "its header says it is " + quoted(said) + " (\"typ\")")
                + ", and "
                + ASKED_OF_TYPE;
    }

    /**
     * A header's {@code typ} as it is compared: a media type whose letters count whatever their
     * case, and which may leave {@code application/} off the front (RFC 7515, section 4.1.9). One
     * is taken off and no more.
     */
    private static String kindOf(String said) {
        String lowered = said.toLowerCase(Locale.ROOT);

        return lowered.startsWith("application/")
                ? lowered.substring("application/".length())
                : lowered;
    }

    private static String refusalOfClaims(Map<String, Object> claims) {
        // Exactly the provider's spelling, and not a media type to compare.
        if (claims.containsKey("typ") && !"Bearer".equals(claims.get("typ"))) {
            return "it says it is "
                    + shown(claims.get("typ"))
                    + " (the \"typ\" among its claims), and this service is called with a token"
                    + " that says Bearer there, or says nothing. Keycloak says ID there for an ID"
                    + " token, and DPoP for a token that is good only with a proof this service"
                    + " does not check.";
        }
        if (claims.containsKey("token_use") && !"access".equals(claims.get("token_use"))) {
            return "it says it is for "
                    + shown(claims.get("token_use"))
                    + " (its \"token_use\"), and this service is called with a token that says"
                    + " access there, or says nothing. Amazon Cognito says id there for an ID"
                    + " token, and marks one in no other way.";
        }
        if (claims.containsKey("at_hash") || claims.containsKey("c_hash")) {
            return "it carries "
                    + (claims.containsKey("at_hash") ? "at_hash" : "c_hash")
                    + ", which OpenID Connect puts in an ID token and in nothing else. An ID token"
                    + " tells an application who signed in to it, and is not what a service is"
                    + " called with.";
        }
        if (claims.containsKey("cnf")) {
            return "it carries \"cnf\", which binds a token to a key: it is good only with a proof"
                    + " that whoever sends it has that key (a DPoP proof, or the certificate the"
                    + " connection was made with). This service checks no such proof, and does not"
                    + " take a token that needs one as if it needed none.";
        }
        return null;
    }

    private String refusalOfParty(Map<String, Object> claims) {
        // The first a token has, and that one alone: one that names two clients is not let in by
        // whichever of them happens to be on the list.
        String claim = claims.containsKey("azp") ? "azp" : "client_id";

        if (!claims.containsKey(claim)) {
            return "it does not say which client it was issued to (no \"azp\" and no"
                    + " \"client_id\"), and OIDC_AUTHORIZED_PARTIES takes only a token issued to"
                    + " one of the clients it lists.";
        }
        return claims.get(claim) instanceof String party && parties.contains(party)
                ? null
                : "it was issued to "
                        + shown(claims.get(claim))
                        + " (its \""
                        + claim
                        + "\"), which is not among OIDC_AUTHORIZED_PARTIES.";
    }

    private static String shown(Object said) {
        return said instanceof String text ? quoted(text) : "something that is not text";
    }

    /**
     * Text a token said, as a line of the log shows it: between quotes, on one line, and its first
     * characters at most, with how many more there were. What a token says is whatever somebody put
     * in it. A line end in it would start a second line that reads as the service's own, and a
     * character that turns the writing round would have the line read as something it does not say.
     */
    static String quoted(String said) {
        int[] points = said.codePoints().toArray();
        int more = points.length - SHOWN_AT_MOST;
        String text =
                Arrays.stream(points)
                        .limit(SHOWN_AT_MOST)
                        .mapToObj(TokenKind::written)
                        .collect(Collectors.joining("", "\"", "\""));

        return more <= 0
                ? text
                : text + " (and " + more + " more character" + (more == 1 ? "" : "s") + ")";
    }

    /** The characters a keyboard has as they are, and any other as its number. */
    private static String written(int point) {
        if (point == '"' || point == '\\') {
            return "\\" + (char) point;
        }
        return point >= ' ' && point <= '~'
                ? Character.toString(point)
                : Character.toString(point)
                        .chars()
                        .mapToObj(unit -> String.format("\\u%04x", unit))
                        .collect(Collectors.joining());
    }
}
