package com.example.golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;

import com.example.golden.ByCertificate.Issuers;
import com.example.golden.ByCertificate.Settings;
import com.example.golden.ByCertificate.Verified;
import com.example.golden.kit.Caller;
import com.example.golden.kit.Headers;
import com.example.golden.kit.Json;
import com.example.golden.kit.NotReady;

/**
 * What this service believes about who is calling, given what a proxy in front of it wrote. No
 * proxy and no certificate is here: the checking of a certificate is the proxy's, and what is this
 * service's own is what it makes of the proxy's headers. The people and authorities are made up.
 */
class ByCertificateTest {
    private static final String JANE =
            "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,O=Example Agency,C=US";
    private static final String SAM =
            "CN=ROE.SAM.T.0987654321,OU=STAFF,OU=PKI,O=Example Agency,C=US";

    /** Two authorities that issue to people, and one that issues to something else. */
    private static final String PEOPLE = "CN=TEST ID CA-1,OU=PKI,O=Example Agency,C=US";

    private static final String REISSUED = "CN=TEST ID CA-2,OU=PKI,O=Example Agency,C=US";
    private static final String EMAIL = "CN=TEST EMAIL CA-1,OU=PKI,O=Example Agency,C=US";

    private static final String HELD = "ssl-client-verify: SUCCESS";
    private static final String BY_JANE = "ssl-client-subject-dn: " + JANE;
    private static final Map<String, List<String>> ROLES =
            Map.of(JANE, List.of("maintainer"), SAM, List.of("maintainer", "auditor"));

    private final List<String> said = new ArrayList<>();

    /** Behind an nginx that says whether a certificate held, and holds callers to no issuer. */
    private Caller callerOf(String... headers) {
        return by(null).identify(sent(headers));
    }

    /** Behind the same, by a service told whose certificates count. */
    private Caller issuedTo(String... headers) {
        return by(new Issuers("ssl-client-issuer-dn", List.of(PEOPLE, REISSUED)))
                .identify(sent(headers));
    }

    private ByCertificate by(Issuers issuers) {
        Verified verified = new Verified("ssl-client-verify", "SUCCESS");

        return new ByCertificate(
                new Settings("ssl-client-subject-dn", verified, issuers, ROLES), said::add);
    }

    /** A request with these header lines, each a name and a value. */
    private static Headers sent(String... headers) {
        MockHttpServletRequest request = new MockHttpServletRequest();

        for (String header : headers) {
            String[] parts = header.split(": ?", 2);

            request.addHeader(parts[0], parts[1]);
        }
        return new Headers(request);
    }

    private static Caller jane(String issuer) {
        return new Caller(JANE, List.of("maintainer"), issuer);
    }

    /** A service started with these settings, each a name and a value. */
    private ByCertificate started(String... settings) {
        Map<String, String> given = new HashMap<>();

        for (String setting : settings) {
            given.put(setting.split("=", 2)[0], setting.split("=", 2)[1]);
        }
        return ByCertificate.from(given::get, said::add);
    }

    private String refusal(String... settings) {
        return assertThrows(NotReady.class, () -> started(settings)).getMessage();
    }

    @Test
    void isWhoeverTheProxySaysWithTheRolesWrittenDownForThem() {
        assertEquals(jane(null), callerOf(HELD, BY_JANE));
        assertEquals(jane(null), callerOf("SSL-Client-Verify: SUCCESS", BY_JANE));
        assertEquals(Caller.of("CN=ELSE"), callerOf(HELD, "ssl-client-subject-dn: CN=ELSE"));
    }

    @Test
    void isNobodyWithNoCertificate() {
        assertEquals(Caller.NOBODY, callerOf());
        assertEquals(Caller.NOBODY, callerOf("ssl-client-verify: NONE"));
        assertEquals(Caller.NOBODY, callerOf(HELD));
        assertEquals(Caller.NOBODY, callerOf(HELD, "ssl-client-subject-dn:  \t"));
    }

    /** The subject of a certificate that did not hold is still a subject, and is passed on. */
    @Test
    void isNobodyWhereTheProxyDoesNotSayTheCertificateHeld() {
        assertEquals(Caller.NOBODY, callerOf("ssl-client-verify: FAILED:self signed", BY_JANE));
        assertEquals(Caller.NOBODY, callerOf(BY_JANE));
        assertEquals(
                Caller.NOBODY,
                issuedTo("ssl-client-verify: FAILED", BY_JANE, "ssl-client-issuer-dn: " + PEOPLE));
        // A verdict that is asked for and not given is none, even where the word is an empty one.
        assertEquals(
                Caller.NOBODY,
                new ByCertificate(
                                new Settings(
                                        "ssl-client-subject-dn",
                                        new Verified("ssl-client-verify", ""),
                                        null,
                                        ROLES),
                                said::add)
                        .identify(sent(BY_JANE)));
    }

    /** One of the two is the caller's own, beside which the proxy wrote. Nothing says which. */
    @Test
    void believesNoHeaderThatArrivedTwice() {
        String issued = "ssl-client-issuer-dn: " + PEOPLE;

        assertEquals(jane(PEOPLE), issuedTo(HELD, BY_JANE, issued));
        assertEquals(Caller.NOBODY, issuedTo(HELD, BY_JANE, BY_JANE, issued));
        assertEquals(
                Caller.NOBODY, issuedTo(HELD, BY_JANE, "SSL-Client-Subject-DN: " + SAM, issued));
        assertEquals(Caller.NOBODY, issuedTo(HELD, HELD, BY_JANE, issued));
        assertEquals(Caller.NOBODY, issuedTo(HELD, BY_JANE, issued, issued));
        assertEquals(Caller.NOBODY, issuedTo(HELD, BY_JANE + "\u00e9", issued));
    }

    @Test
    void takesTheSubjectWhole() {
        assertEquals(
                Caller.of(JANE + ",X=1"),
                callerOf(HELD, "ssl-client-subject-dn: " + JANE + ",X=1"));
        assertEquals(
                Caller.of("CN=DOE.JANE.Q.1234567890"),
                callerOf(HELD, "ssl-client-subject-dn: CN=DOE.JANE.Q.1234567890"));
        assertEquals(jane(null), callerOf(HELD, "ssl-client-subject-dn: \t" + JANE + " \t"));
    }

    /** The roles are of the person, whoever signed for them this time. */
    @Test
    void isSomebodyUnderEachIssuerThatIsListed() {
        assertEquals(jane(PEOPLE), issuedTo(HELD, BY_JANE, "ssl-client-issuer-dn: " + PEOPLE));
        assertEquals(
                jane(PEOPLE), issuedTo(HELD, BY_JANE, "ssl-client-issuer-dn: " + PEOPLE + " "));
        assertEquals(jane(REISSUED), issuedTo(HELD, BY_JANE, "ssl-client-issuer-dn: " + REISSUED));
        assertEquals(List.of(), said);
        // Where none are listed the issuer is not read, and none is named.
        assertEquals(jane(null), callerOf(HELD, BY_JANE, "ssl-client-issuer-dn: " + EMAIL));
    }

    /** Jane's subject, on a certificate from an authority the proxy trusts for something else. */
    @Test
    void isNobodyUnderAnyOtherIssuerAndSaysWhich() {
        for (String near :
                List.of(
                        EMAIL,
                        PEOPLE + ",X=1",
                        "CN=TEST ID CA-1",
                        PEOPLE.toLowerCase(Locale.ROOT),
                        PEOPLE + ", " + REISSUED,
                        "")) {
            assertEquals(
                    Caller.NOBODY, issuedTo(HELD, BY_JANE, "ssl-client-issuer-dn: " + near), near);
        }
        assertEquals(6, said.size());
        assertEquals(ByCertificate.turnedAway(EMAIL), said.get(0));
        assertTrue(said.get(0).endsWith("The proxy wrote it as \"" + EMAIL + "\"."), said.get(0));

        assertEquals(Caller.NOBODY, issuedTo(HELD, BY_JANE));
        assertTrue(said.get(6).contains("no issuer could be read"), said.get(6));
        // Nobody was turned away where there was no certificate that held.
        issuedTo("ssl-client-verify: NONE", BY_JANE, "ssl-client-issuer-dn: " + EMAIL);
        issuedTo(HELD, "ssl-client-issuer-dn: " + EMAIL);
        assertEquals(7, said.size());
        // Text off a caller's certificate does not get a line of its own.
        assertFalse(ByCertificate.turnedAway("CN=A\nCN=B").contains("\n"));
    }

    /** Anybody with such a certificate sets the line off, with every request they send. */
    @Test
    void saysTwentyIssuersOnceEachThenThatItWillSayNoMore() {
        ByCertificate by = by(new Issuers("ssl-client-issuer-dn", List.of(PEOPLE)));

        IntStream.range(0, 60)
                .map(at -> at % 30)
                .forEach(
                        at ->
                                by.identify(
                                        sent(
                                                HELD,
                                                BY_JANE,
                                                "ssl-client-issuer-dn: CN=OTHER " + at)));

        assertEquals(
                Stream.concat(
                                IntStream.range(0, 20)
                                        .mapToObj(at -> ByCertificate.turnedAway("CN=OTHER " + at)),
                                Stream.of(ByCertificate.noMoreTurnedAway()))
                        .toList(),
                said);
        assertTrue(said.get(20).startsWith("Certificates from 20 issuers"), said.get(20));
    }

    @Test
    void readsTheIssuersEachAsItIsWritten() {
        assertEquals(
                List.of(PEOPLE, REISSUED),
                ByCertificate.issuersIn(Json.text(List.of(PEOPLE, "  " + REISSUED + " "))));
        assertEquals(List.of("CN=\"A\\B\""), ByCertificate.issuersIn(" [\"CN=\\\"A\\\\B\\\"\"]\n"));
    }

    /**
     * Each of these stops the service, and with the same thing said of it as formation's services
     * in TypeScript and Rust say.
     */
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '`',
            value = {
                "CN=TEST ID CA-1 | is not JSON.",
                "{ | is not JSON.",
                "[\"A\"] [\"B\"] | is not JSON.",
                "[\"\\ud800\"] | is not JSON.",
                "[\"CN=A\", \"CN=\\udc00\"] | is not JSON.",
                "[1e400] | is not JSON.",
                "[\"CN=A\", [-1e999]] | is not JSON.",
                "[1e300] | is not a list of issuers",
                "\"CN=A\" | is not a list of issuers",
                "{\"CN=A\": true} | is not a list of issuers",
                "[\"\\u00e9\", 7] | is not a list of issuers",
                "[\"CN=A\", \"\"] | is not a list of issuers",
                "[\"  \"] | is not a list of issuers",
                "[] | lists no issuer",
                "[\"CN=A\\tB\"] | lists \"CN=A\\tB\", which holds a character",
                "[\"\", \"CN=\\u0000\"] | lists \"CN=\\u0000\", which holds a character",
                "[\"CN=A\\u007f\"] | which holds a character that is not printable ASCII.",
                "[\"CN=\\ud83d\\ude00\"] | which holds a character that is not printable ASCII.",
            })
    void refusesAnythingButAListOfNamesAHeaderCanHold(String text, String why) {
        String refusal =
                assertThrows(NotReady.class, () -> ByCertificate.issuersIn(text)).getMessage();

        assertTrue(refusal.startsWith("CLIENT_CERT_ISSUERS "), refusal);
        assertTrue(refusal.contains(why), refusal);
    }

    @Test
    void takesNoMarkBeforeASettingForPartOfIt() {
        assertEquals("CLIENT_CERT_ISSUERS is not JSON.", refused("\ufeff[\"CN=A\"]"));
        assertEquals(
                "CLIENT_CERT_ISSUERS lists \"CN=JOS\u00c9\", which holds a character that is not"
                        + " printable ASCII.",
                refused("[\"CN=JOS\u00c9\"]"));
    }

    private static String refused(String issuers) {
        return assertThrows(NotReady.class, () -> ByCertificate.issuersIn(issuers)).getMessage();
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '`',
            value = {
                "maintainer | is not JSON.",
                "{\"CN=A\": [1e400]} | is not JSON.",
                "{\"CN=\\udc00\": []} | is not JSON.",
                "null | is not an object of subjects",
                "[\"maintainer\"] | is not an object of subjects",
                "{\"CN=A\": \"maintainer\"} | gives \"CN=A\" something that is not a list",
                "{\"CN=A\": [\"maintainer\", 7]} | gives \"CN=A\" something that is not a list",
            })
    void refusesRolesThatAreNotSubjectsWithLists(String text, String why) {
        String refusal =
                refusal("CLIENT_CERT_SUBJECT_HEADER=x-subject", "CLIENT_CERT_ROLES=" + text);

        assertTrue(refusal.startsWith("CLIENT_CERT_ROLES " + why), refusal);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {"", "CLIENT_CERT_SUBJECT_HEADER=", "CLIENT_CERT_SUBJECT_HEADER= \t\r\n"})
    void stopsWhereItIsNotToldWhichHeaderTheSubjectIsIn(String setting) {
        String refusal =
                setting.isEmpty() ? refusal() : refusal(setting, "CLIENT_CERT_ISSUERS=[\"CN=A\"]");

        assertTrue(refusal.contains("CLIENT_CERT_SUBJECT_HEADER is not set"), refusal);
    }

    /** Half of a check reads, to whoever set it, as one that is on. */
    @Test
    void stopsWhereItIsToldHalfOfACheck() {
        String subject = "CLIENT_CERT_SUBJECT_HEADER=x-subject";
        String issuers = refusal(subject, "CLIENT_CERT_ISSUERS=[\"CN=A\"]");
        String header = refusal(subject, "CLIENT_CERT_ISSUER_HEADER=x-issuer");
        String value = refusal(subject, "CLIENT_CERT_VERIFIED_VALUE=SUCCESS");

        assertTrue(
                issuers.startsWith(
                        "CLIENT_CERT_ISSUERS is set and CLIENT_CERT_ISSUER_HEADER is not"),
                issuers);
        assertTrue(
                header.startsWith(
                        "CLIENT_CERT_ISSUER_HEADER is set and CLIENT_CERT_ISSUERS is not"),
                header);
        assertTrue(
                value.startsWith(
                        "CLIENT_CERT_VERIFIED_VALUE is set and CLIENT_CERT_VERIFIED_HEADER is not"),
                value);
        assertEquals(List.of(), said);
        // Empty is not set.
        started(subject, "CLIENT_CERT_ISSUERS= ", "CLIENT_CERT_VERIFIED_VALUE=\n");
    }

    @Test
    void saysAsItStartsWhereEveryIssuerIsTaken() {
        ByCertificate by = started("CLIENT_CERT_SUBJECT_HEADER= x-subject\r\n");

        assertEquals(List.of(ByCertificate.ANY_ISSUER), said);
        assertEquals(
                Caller.of(JANE), by.identify(sent("x-subject: " + JANE, "x-issuer: " + EMAIL)));
    }

    @Test
    void goesByTheSettingsItIsStartedWith() {
        ByCertificate by =
                started(
                        "CLIENT_CERT_SUBJECT_HEADER=x-subject",
                        "CLIENT_CERT_ISSUER_HEADER=x-issuer",
                        "CLIENT_CERT_ISSUERS=" + Json.text(List.of(PEOPLE)),
                        "CLIENT_CERT_VERIFIED_HEADER=x-verified",
                        // As a file leaves it, with the line's end after it.
                        "CLIENT_CERT_VERIFIED_VALUE= yes\r\n",
                        "CLIENT_CERT_ROLES=" + Json.text(ROLES));
        String subject = "x-subject: " + JANE;
        String issuer = "x-issuer: " + PEOPLE;

        assertEquals(List.of(), said);
        assertEquals(jane(PEOPLE), by.identify(sent(subject, issuer, "x-verified: yes")));
        assertEquals(Caller.NOBODY, by.identify(sent(subject, issuer, "x-verified: SUCCESS")));
        assertEquals(Caller.NOBODY, by.identify(sent(subject, issuer)));
        assertEquals(Caller.NOBODY, by.identify(sent(subject, "x-verified: yes")));
    }

    @Test
    void takesNginxsWordWhereItIsToldNoOther() {
        ByCertificate by =
                started(
                        "CLIENT_CERT_SUBJECT_HEADER=x-subject",
                        "CLIENT_CERT_VERIFIED_HEADER=x-verified",
                        "CLIENT_CERT_VERIFIED_VALUE= ");

        assertEquals(
                Caller.of("CN=A"), by.identify(sent("x-subject: CN=A", "x-verified: SUCCESS")));
        assertEquals(Caller.NOBODY, by.identify(sent("x-subject: CN=A", "x-verified: yes")));
    }
}
