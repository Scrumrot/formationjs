package com.example.golden;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;

import com.example.golden.kit.Caller;
import com.example.golden.kit.Headers;
import com.example.golden.kit.Identify;
import com.example.golden.kit.Json;
import com.example.golden.kit.NotReady;

/**
 * Finds out who is calling by the certificate the caller's connection was made with (a smart
 * card's, for one), as the proxy in front of this service reports it.
 *
 * <p>This service never sees the certificate. A proxy does: a gateway, an Ingress controller, a
 * cloud's load balancer. It ends the TLS connection, asks the client for a certificate (mutual
 * TLS), checks that an authority it trusts signed it and that it has not expired or been revoked,
 * and passes the request on with headers that say whose certificate it was and who issued it. All
 * this class does is read those headers.
 *
 * <p><b>So this service believes headers, and whoever can send it one is whoever they say they
 * are.</b> Two things have to be true where it runs, and neither can be checked from in here:
 *
 * <ul>
 *   <li>Nothing but that proxy reaches this service.
 *   <li>The proxy writes these headers itself on every request, over whatever a client sent under
 *       the same names. Not every proxy says that it does, so find out, for each header named in
 *       the settings. Send a request through the proxy with the subject's header already set to
 *       somebody else, and ask {@code /whoami} who it took you for. Then send one with the
 *       issuer's header set to an issuer on your list, from a certificate that issuer did not
 *       sign: a proxy that writes the subject and no issuer leaves the issuer for the caller to
 *       choose, and the list checks nothing. The same for the verdict's header, where one is read.
 *       A proxy that passes a client's header through unchanged lets a client name itself. One
 *       that adds its own beside the client's is caught: a header that arrives twice is read as
 *       one that did not arrive ({@link Headers#once}), and the caller is nobody.
 * </ul>
 *
 * <p>A header's value is read only where it arrived once, in a request of fewer than a hundred
 * header lines, and holds nothing but printable ASCII, spaces and tabs. The spaces and tabs at its
 * ends are let go here, and nothing else is: what is left is compared whole.
 *
 * <p>The settings, read once, as the service starts:
 *
 * <ul>
 *   <li>{@code CLIENT_CERT_SUBJECT_HEADER}, required. The header the proxy puts the certificate's
 *       subject in. For an AWS Application Load Balancer that verifies: {@code
 *       X-Amzn-Mtls-Clientcert-Subject}. For nginx as an Ingress controller: {@code
 *       ssl-client-subject-dn}.
 *   <li>{@code CLIENT_CERT_ISSUER_HEADER}, with the next or not at all. The header the proxy puts
 *       the certificate's issuer in. For the same load balancer: {@code
 *       X-Amzn-Mtls-Clientcert-Issuer}. For nginx: {@code ssl-client-issuer-dn}.
 *   <li>{@code CLIENT_CERT_ISSUERS}, with the one before or not at all. The issuers whose
 *       certificates sign people in, as a JSON list of names: see {@link #issuersIn}.
 *   <li>{@code CLIENT_CERT_VERIFIED_HEADER}, optional. The header in which the proxy says whether
 *       the certificate held, for one that can pass a request on either way. For nginx: {@code
 *       ssl-client-verify}.
 *   <li>{@code CLIENT_CERT_VERIFIED_VALUE}, optional. What that header says of a certificate that
 *       held. {@code SUCCESS} where it is left out, which is nginx's word for it.
 *   <li>{@code CLIENT_CERT_ROLES}, optional. Who has which roles, as JSON: see {@link #rolesIn}.
 * </ul>
 *
 * <p>The subject is taken whole, exactly as the proxy wrote it, and is who the caller is from then
 * on: in the record of who changed what, and in the roles. It is not taken apart to find a name or
 * a number in it. How a subject is written out differs from one proxy to the next, and a reader
 * that gets one of them wrong takes one person for another. So the roles are written for one
 * proxy: change the proxy, and look at what {@code /whoami} says before trusting that they match.
 *
 * <p><b>Who issued it.</b> A subject is only a name, and it is the issuer that makes it somebody's.
 * A proxy lets through every certificate signed by any authority in its trust bundle, and any of
 * those can write any subject. So in a bundle of more than one authority, a certificate from the
 * wrong one that carries Jane's subject is Jane, with Jane's roles. {@code CLIENT_CERT_ISSUERS} is
 * what tells them apart: with it set, a caller is somebody only where the issuer the proxy names is
 * one of those listed, compared whole and exactly. The issuer is then part of who they are, in what
 * {@code /whoami} answers and on record. The roles stay written against the subject alone: a person
 * keeps them when their card is issued again by another of the listed authorities.
 *
 * <p>To find an issuer's name as this proxy writes it: list what you expect, sign in with a real
 * certificate, and ask {@code /whoami}. An answer of nobody means the name as listed is not the
 * name as written, and the service has said so in its log, with the name to copy.
 *
 * <p>With neither of the two set the issuer is not read. That is right for one arrangement: a proxy
 * whose trust bundle holds one authority, which signs for nothing but the people meant to sign in.
 * Nothing here can check that, so the service says in its log each time it starts that it is
 * assuming it.
 *
 * <p>What this does not read: Envoy's {@code x-forwarded-client-cert}, which holds several things
 * in one header. Behind Envoy, either have it set headers of the subject and the issuer alone, or
 * take that header apart here.
 */
final class ByCertificate implements Identify {
    /** What a service with no issuers listed says as it starts: what it is then doing. */
    static final String ANY_ISSUER =
            "CLIENT_CERT_ISSUERS is not set: every certificate the proxy vouches for signs its"
                    + " holder in, whichever authority issued it. That is right only behind a proxy"
                    + " that trusts one authority, which issues to nobody but the people meant to"
                    + " sign in. To name the authorities whose certificates count, set"
                    + " CLIENT_CERT_ISSUER_HEADER and CLIENT_CERT_ISSUERS.";

    /** How many issuers the service says it turned a certificate away for, in one run. */
    static final int TURNED_AWAY_SHOWN = 20;

    /** What a proxy says of a certificate that held, where nobody says otherwise: nginx's word. */
    private static final String VERIFIED = "SUCCESS";

    /** A header that is read, and what it has to say. */
    record Verified(String header, String value) {}

    /** The header a certificate's issuer is in, and the issuers taken, as the proxy writes them. */
    record Issuers(String header, List<String> listed) {}

    /**
     * @param verified where the proxy gives its verdict, or null where it passes on nothing that
     *     did not hold
     * @param issuers whose certificates count, or null where the issuer is not read at all
     * @param roles who has which roles, by subject. Nobody who is not listed has any.
     */
    record Settings(
            String subjectHeader,
            Verified verified,
            Issuers issuers,
            Map<String, List<String>> roles) {}

    private final Settings settings;
    private final Consumer<String> log;

    /**
     * The issuers a certificate was already said to be turned away for. Anybody with a certificate
     * from an authority in the proxy's bundle that is not on the list has the line written, with
     * every request they care to send. So each issuer is said once, and after so many of them one
     * line says that the rest will not be. It holds that many names and one more, whatever is sent.
     */
    private final List<String> turnedAway = new ArrayList<>();

    /** @param log where this says what whoever runs the service has to know */
    ByCertificate(Settings settings, Consumer<String> log) {
        this.settings = settings;
        this.log = log;
    }

    /** Nobody, for a request with no certificate, one that did not hold, or one from elsewhere. */
    @Override
    public Caller identify(Headers headers) {
        Verified verified = settings.verified();
        // A proxy that is asked for its verdict and gives none has not said yes.
        boolean held =
                verified == null || verified.value().equals(read(headers, verified.header()));
        String subject = read(headers, settings.subjectHeader());

        if (!held || subject == null || subject.isEmpty()) {
            return Caller.NOBODY;
        }

        // By the subject alone, whoever issued the certificate.
        List<String> roles = settings.roles().getOrDefault(subject, List.of());

        if (settings.issuers() == null) {
            return new Caller(subject, roles, null);
        }

        String issuer = read(headers, settings.issuers().header());

        // Compared whole. A name that is part of a listed one, or holds one, is another's.
        if (issuer == null || !settings.issuers().listed().contains(issuer)) {
            sayTurnedAway(issuer == null ? "" : issuer);
            return Caller.NOBODY;
        }
        return new Caller(subject, roles, issuer);
    }

    private static String read(Headers headers, String name) {
        String value = headers.once(name);

        return value == null ? null : trimmed(value, " \t");
    }

    /**
     * Text with some characters let go at its ends. Not {@link String#strip} or {@link
     * String#trim}: each takes off more than a proxy pads a value with, and what counts as a space
     * differs from one language to the next. A service rewritten from one to the other has to take
     * a request for the same person.
     */
    private static String trimmed(String text, String of) {
        int from = 0;
        int to = text.length();

        while (from < to && of.indexOf(text.charAt(from)) >= 0) {
            from++;
        }
        while (to > from && of.indexOf(text.charAt(to - 1)) >= 0) {
            to--;
        }
        return text.substring(from, to);
    }

    private void sayTurnedAway(String issuer) {
        // One request at a time: two at once could both be the last that is said.
        synchronized (turnedAway) {
            if (turnedAway.size() > TURNED_AWAY_SHOWN || turnedAway.contains(issuer)) {
                return;
            }
            turnedAway.add(issuer);
            log.accept(
                    turnedAway.size() > TURNED_AWAY_SHOWN
                            ? noMoreTurnedAway()
                            : turnedAway(issuer));
        }
    }

    /**
     * What is said of a certificate that was turned away for its issuer. The issuer is written as
     * JSON: it is text a caller's certificate carried, and quoted it stays on one line. Where there
     * is none to show, every way that comes about is said, because from here they are one.
     */
    static String turnedAway(String issuer) {
        return issuer.isEmpty()
                ? "A certificate the proxy vouched for was turned away: no issuer could be read for"
                        + " it from CLIENT_CERT_ISSUER_HEADER. The proxy named none, named one"
                        + " twice, or wrote one with a character that is not printable ASCII, which"
                        + " this service does not read."
                : "A certificate the proxy vouched for was turned away: its issuer is not one of"
                        + " CLIENT_CERT_ISSUERS. The proxy wrote it as "
                        + Json.text(issuer)
                        + ".";
    }

    static String noMoreTurnedAway() {
        return "Certificates from "
                + TURNED_AWAY_SHOWN
                + " issuers that are not among CLIENT_CERT_ISSUERS have been turned away since this"
                + " service started, and each was said once. Others are still turned away, and are"
                + " no longer shown.";
    }

    /**
     * How to find out who sent a request, from the settings the service was started with.
     *
     * <p>It refuses where it is not told which header the subject is in, since a service that
     * cannot tell who is calling must not start as if it could. And where it is told half of a
     * check: an issuer's header with no issuers, issuers with no header, or a verdict with no
     * header to find it in. Each reads, to whoever set it, as a check that is on, and would check
     * nothing.
     *
     * <p>A setting that is there and empty is one nobody set: a ConfigMap or a compose file hands
     * on a name with nothing in it. What is let go around one is what a file leaves there: spaces,
     * tabs and line ends.
     *
     * @param setting reads one by name, or null where it was not given
     */
    static ByCertificate from(UnaryOperator<String> setting, Consumer<String> log) {
        String subjectHeader = given(setting, "CLIENT_CERT_SUBJECT_HEADER");
        String issuerHeader = given(setting, "CLIENT_CERT_ISSUER_HEADER");
        String issuers = given(setting, "CLIENT_CERT_ISSUERS");
        String verifiedHeader = given(setting, "CLIENT_CERT_VERIFIED_HEADER");
        String verifiedValue = given(setting, "CLIENT_CERT_VERIFIED_VALUE");
        String roles = given(setting, "CLIENT_CERT_ROLES");

        if (subjectHeader.isEmpty()) {
            throw new NotReady(
                    "This service identifies its callers and was not told how:"
                            + " CLIENT_CERT_SUBJECT_HEADER is not set.",
                    "Set it to the header the proxy in front of this service writes a client"
                            + " certificate's subject in. ByCertificate.java lists every setting.");
        }
        if (issuerHeader.isEmpty() != issuers.isEmpty()) {
            boolean header = issuers.isEmpty();

            throw new NotReady(
                    (header ? "CLIENT_CERT_ISSUER_HEADER" : "CLIENT_CERT_ISSUERS")
                            + " is set and "
                            + (header ? "CLIENT_CERT_ISSUERS" : "CLIENT_CERT_ISSUER_HEADER")
                            + " is not. The two go together: CLIENT_CERT_ISSUER_HEADER says where"
                            + " the proxy names a certificate's issuer, and CLIENT_CERT_ISSUERS"
                            + " which issuers sign people in.",
                    "Set both, or neither.");
        }
        if (!verifiedValue.isEmpty() && verifiedHeader.isEmpty()) {
            throw new NotReady(
                    "CLIENT_CERT_VERIFIED_VALUE is set and CLIENT_CERT_VERIFIED_HEADER is not. The"
                            + " two go together: CLIENT_CERT_VERIFIED_HEADER says where the proxy"
                            + " writes whether a certificate held, and CLIENT_CERT_VERIFIED_VALUE"
                            + " what it writes when one did. With no header named nothing is asked"
                            + " of a request, and whoever a subject is named for is let in as if"
                            + " the proxy had checked.",
                    "Set CLIENT_CERT_VERIFIED_HEADER, or take CLIENT_CERT_VERIFIED_VALUE out.");
        }

        Settings settings =
                new Settings(
                        subjectHeader,
                        verifiedHeader.isEmpty()
                                ? null
                                : new Verified(
                                        verifiedHeader,
                                        verifiedValue.isEmpty() ? VERIFIED : verifiedValue),
                        issuers.isEmpty() ? null : new Issuers(issuerHeader, issuersIn(issuers)),
                        roles.isEmpty() ? Map.of() : rolesIn(roles));

        if (settings.issuers() == null) {
            log.accept(ANY_ISSUER);
        }
        return new ByCertificate(settings, log);
    }

    private static String given(UnaryOperator<String> setting, String name) {
        String value = setting.apply(name);

        return value == null ? "" : trimmed(value, " \t\r\n");
    }

    /**
     * The issuers whose certificates sign people in, out of the JSON {@code CLIENT_CERT_ISSUERS}
     * holds: a list of names, each an issuer exactly as the proxy writes it.
     *
     * <pre>
     * ["CN=EXAMPLE ID CA-59,OU=PKI,O=Example Agency,C=US", "CN=EXAMPLE ID CA-63,OU=PKI,..."]
     * </pre>
     *
     * <p>Anything else is refused, and so is a list with nothing in it. A list that could not be
     * read must not be taken for no list, which would let every issuer in, and an empty one would
     * let in nobody. And so is a name with a character that is not printable ASCII: an issuer is
     * read from a header in those characters alone, so it would never match, and the people it was
     * written for would be turned away with no word of why.
     */
    static List<String> issuersIn(String text) {
        NotReady notNames =
                new NotReady(
                        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes.",
                        "It looks like [\"CN=EXAMPLE ID CA-59,O=Example Agency,C=US\"].");

        if (!(json("CLIENT_CERT_ISSUERS", text) instanceof List<?> written)
                || !written.stream().allMatch(String.class::isInstance)) {
            throw notNames;
        }
        for (Object issuer : written) {
            if (!issuer.toString().chars().allMatch(unit -> unit >= ' ' && unit <= '~')) {
                throw new NotReady(
                        "CLIENT_CERT_ISSUERS lists "
                                + Json.text(issuer)
                                + ", which holds a character that is not printable ASCII.",
                        "An issuer is read from the proxy's header in those characters alone, so"
                                + " this name would never match and nobody it was written for could"
                                + " sign in. Write it as the proxy does.");
            }
        }

        List<String> names = written.stream().map(name -> trimmed(name.toString(), " ")).toList();

        if (names.contains("")) {
            throw notNames;
        }
        if (names.isEmpty()) {
            throw new NotReady(
                    "CLIENT_CERT_ISSUERS lists no issuer, and a certificate from none of them is"
                            + " nobody's: no one could sign in.",
                    "List the issuers whose certificates count.");
        }
        return names;
    }

    /**
     * Who has which roles, out of the JSON {@code CLIENT_CERT_ROLES} holds. A certificate says who
     * somebody is and nothing about what they may do here, so that is written down where the
     * service is deployed, by whoever runs it:
     *
     * <pre>
     * {"CN=DOE.JANE.Q.1234567890,OU=STAFF,O=Example Agency,C=US": ["maintainer", "auditor"]}
     * </pre>
     *
     * <p>Each name is a subject exactly as the proxy writes it: copy it from what {@code /whoami}
     * answers. Somebody who is not listed is still signed in, with no roles. It is read once, so a
     * change reaches the service when it is started again. That suits a few people and a prototype:
     * past that, this is the method to replace, with a table or a directory.
     *
     * <p>Anything that is not this shape is refused: a service that guessed at who may do what
     * would be guessing in somebody's favour.
     */
    static Map<String, List<String>> rolesIn(String text) {
        String looksLike =
                "It looks like {\"CN=DOE.JANE,O=Example Agency,C=US\": [\"maintainer\"]}.";

        if (!(json("CLIENT_CERT_ROLES", text) instanceof Map<?, ?> subjects)) {
            throw new NotReady(
                    "CLIENT_CERT_ROLES is not an object of subjects, each with a list of roles.",
                    looksLike);
        }
        return subjects.entrySet().stream()
                .collect(
                        Collectors.toUnmodifiableMap(
                                entry -> entry.getKey().toString(),
                                entry -> {
                                    if (entry.getValue() instanceof List<?> roles
                                            && roles.stream().allMatch(String.class::isInstance)) {
                                        return roles.stream().map(Object::toString).toList();
                                    }
                                    throw new NotReady(
                                            "CLIENT_CERT_ROLES gives "
                                                    + Json.text(entry.getKey())
                                                    + " something that is not a list of role"
                                                    + " names.",
                                            looksLike);
                                }));
    }

    /** A setting's JSON. What it holds is not repeated where it is none. */
    private static Object json(String name, String text) {
        try {
            Object read = Json.parse(text);

            if (isWhole(read)) {
                return read;
            }
        } catch (IllegalArgumentException unread) {
            // Said below, with nothing of the text in it.
        }
        throw new NotReady(
                name + " is not JSON.",
                "Look at how it is quoted where it is set: a shell and a YAML file each take quotes"
                        + " of their own away.");
    }

    /**
     * Whether JSON holds no number too large to be one, and no half of a pair of characters that
     * stand for one. The readers of other languages differ at these two, and a setting that one of
     * them starts on is not one that another refuses.
     */
    private static boolean isWhole(Object value) {
        if (value instanceof Map<?, ?> map) {
            return map.entrySet().stream()
                    .allMatch(entry -> isWhole(entry.getKey()) && isWhole(entry.getValue()));
        }
        if (value instanceof List<?> list) {
            return list.stream().allMatch(ByCertificate::isWhole);
        }
        if (value instanceof String text) {
            return text.codePoints()
                    .noneMatch(
                            point ->
                                    point >= Character.MIN_SURROGATE
                                            && point <= Character.MAX_SURROGATE);
        }
        return !(value instanceof Double number) || !number.isInfinite();
    }
}
