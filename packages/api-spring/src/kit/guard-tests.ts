import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * The kit's tests of who is calling and of what is put on record, on the notes
 * the rest of the kit is tested on. A project that has no rules has these
 * classes all the same, and its coverage counts them.
 */
export const GUARD_TEST_FILES: readonly KitFile[] = [
  {
    name: "Asking",
    test: true,
    source: java`package %KIT%;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** Notes under some rule, asked for as one caller or another, and what is put on record of it. */
final class Asking {
    static final String JSON = "application/json";

    final List<AuditEntry> entries = new ArrayList<>();
    final Repository<String, Note, Input> notes;
    private final Handlers<String, Note, Input> handlers;
    private Caller caller = Caller.NOBODY;

    Asking(Resource<String, Note, Input> resource, Repository<String, Note, Input> notes) {
        this(resource, notes, null);
    }

    /** With a way of finding out who is calling, where it is not whoever is asking. */
    Asking(
            Resource<String, Note, Input> resource,
            Repository<String, Note, Input> notes,
            Identify identify) {
        this.notes = notes;
        this.handlers =
                new Handlers<>(
                        resource,
                        notes,
                        new Intake(identify == null ? headers -> caller : identify, entries::add));
    }

    /** What a caller is answered: the status, and the body after a space where there is one. */
    String as(Caller asking, String method, String address, String body) {
        caller = asking;

        ResponseEntity<byte[]> answer = answer(method, address, body);
        String said =
                answer.getBody() == null
                        ? ""
                        : " " + new String(answer.getBody(), StandardCharsets.UTF_8);

        return answer.getStatusCode().value() + said;
    }

    ResponseEntity<byte[]> answer(String method, String address, String body) {
        String[] parts = address.split("\\?", 2);
        MockHttpServletRequest request = new MockHttpServletRequest(method, parts[0]);

        request.setQueryString(parts.length == 1 ? null : parts[1]);
        if (body != null) {
            request.addHeader("Content-Type", JSON);
            request.setContent(body.getBytes(StandardCharsets.UTF_8));
        }

        boolean one = parts[0].length() > "/notes".length();

        return switch (method) {
            case "GET" -> one ? handlers.read(request) : handlers.list(request);
            case "POST" -> handlers.create(request);
            case "PUT" -> handlers.replace(request);
            case "PATCH" -> handlers.revise(request);
            default -> handlers.remove(request);
        };
    }

    /** A note's body, with some of its fields said another way or besides. */
    static String body(String slug, String about, String more) {
        return Notes.BODY.replace(
                "\"slug\":\"a\"",
                "\"slug\":" + Json.text(slug) + ",\"about\":" + Json.text(about) + more);
    }
}
`,
  },
  {
    name: "KeepingTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/**
 * Notes that are for whoever their tags name, and are changed only by the one they are about. A
 * note hangs under another only where its writer is given that one.
 */
class KeepingTest {
    static final Scope TAGGED = new Scope.Among("tags", 2);

    static final Resource<String, Note, Input> OURS =
            Notes.guarded(
                    new Guard(
                            new Access(
                                    "Bearer",
                                    Map.of(
                                            Operation.LIST, Grant.SIGNED_IN,
                                            Operation.READ, Grant.SIGNED_IN,
                                            Operation.CREATE, Grant.SIGNED_IN,
                                            Operation.UPDATE, Grant.SIGNED_IN,
                                            Operation.REMOVE, Grant.roles("keeper"))),
                            new Keeping(TAGGED, new Scope.By("about"), null, false),
                            true),
                    TAGGED);

    private static final Caller ANN = Caller.of("ann");
    private static final Caller BOB = Caller.of("bob", "keeper");
    private static final String NO_NOTE =
            "422 {\"error\":\"invalid\",\"issues\":[{\"path\":\"parent\","
                    + "\"message\":\"There is no note with this key\"}]}";

    private final Asking asking = new Asking(OURS, repository());

    /** For the same to be asked of notes stored elsewhere. */
    Repository<String, Note, Input> repository() {
        return new Notes.Memory(OURS);
    }

    @BeforeEach
    void storesOneNoteOfEach() {
        assertStatus(201, as(ANN, "POST", "", Asking.body("a", "ann", "")));
        assertStatus(201, as(BOB, "POST", "", Asking.body("b", "bob", "")));
    }

    private String as(Caller caller, String method, String key, String body) {
        String address = key.isEmpty() || key.startsWith("?") ? "/notes" : "/notes/";

        return asking.as(caller, method, address + key, body);
    }

    private static void assertStatus(int status, String answer) {
        assertTrue(answer.startsWith(status + ""), answer);
    }

    private static void assertEnds(String end, String answer) {
        assertTrue(answer.endsWith(end), answer);
    }

    @Test
    void showsANoteToThoseItNamesAndToNobodyElse() {
        // Whoever makes one is among them, whether or not they said so.
        assertTrue(as(ANN, "GET", "a", null).contains("\"tags\":[\"ann\"]"));
        assertEquals("404 {\"error\":\"not_found\"}", as(BOB, "GET", "a", null));
        assertEquals(as(BOB, "GET", "none", null), as(BOB, "GET", "a", null));
        assertStatus(404, as(BOB, "PUT", "a", Asking.body("a", "bob", "")));
        assertStatus(404, as(BOB, "PATCH", "a", "{}"));
        assertStatus(404, as(BOB, "DELETE", "a", null));
        assertStatus(200, as(ANN, "GET", "a", null));
    }

    @Test
    void listsAndCountsOnlyWhatACallerIsGiven() {
        assertStatus(201, as(ANN, "POST", "", Asking.body("c", "ann", "")));
        assertEnds("\"total\":2}", as(ANN, "GET", "", null));
        assertEnds("\"total\":1}", as(BOB, "GET", "", null));
        // However it is narrowed: neither by the key nor by who it is about.
        assertEquals("200 {\"items\":[],\"total\":0}", as(BOB, "GET", "?slug=a", null));
        assertEquals("200 {\"items\":[],\"total\":0}", as(BOB, "GET", "?about=ann", null));

        // A place in one caller's list is only a place in another's: it opens nothing.
        String page = as(ANN, "GET", "?sort=slug&limit=1", null);
        String next = page.replaceAll(".*\"next\":\"([0-9a-f]+)\".*", "$1");

        assertFalse(next.isEmpty() || next.equals(page));
        assertTrue(as(ANN, "GET", "?sort=slug&after=" + next, null).contains("\"slug\":\"c\""));

        String others = as(BOB, "GET", "?sort=slug&after=" + next, null);

        assertTrue(others.contains("\"slug\":\"b\"") && !others.contains("\"slug\":\"c\""), others);
        assertEnds("\"total\":1}", others);
    }

    @Test
    void leavesANoteToWhoMayChangeIt() {
        assertStatus(200, as(ANN, "PATCH", "a", "{\"tags\":[\"ann\",\"bob\"]}"));
        // It is there and they see it, so they are told that they may not, whatever version they
        // name and before anything is said of the body.
        assertEquals("403 {\"error\":\"forbidden\"}", as(BOB, "PATCH", "a", "{\"count\":-1}"));
        assertStatus(403, as(BOB, "PUT", "a", Asking.body("a", "bob", "")));
        assertTrue(as(ANN, "GET", "a", null).contains("\"count\":3"));
        // To delete it takes a role and no more.
        assertStatus(403, as(ANN, "DELETE", "a", null));
        assertStatus(204, as(BOB, "DELETE", "a", null));
        assertStatus(404, as(ANN, "GET", "a", null));
    }

    @Test
    void neverLeavesANoteItsWriterCannotRead() {
        assertEquals(
                "422 {\"error\":\"invalid\",\"issues\":[{\"path\":\"tags\","
                        + "\"message\":\"Has to go on naming whoever writes it\"}]}",
                as(ANN, "PATCH", "a", "{\"tags\":[\"bob\"]}"));
        assertStatus(422, as(ANN, "PUT", "a", Asking.body("a", "ann", ",\"tags\":[\"bob\"]")));
        assertStatus(200, as(ANN, "GET", "a", null));
        assertEquals(
                "422 {\"error\":\"invalid\",\"issues\":[{\"path\":\"tags\","
                        + "\"message\":\"Holds at most 2, whoever creates it among them\"}]}",
                as(ANN, "POST", "", Asking.body("d", "ann", ",\"tags\":[\"x\",\"y\"]")));
        assertStatus(404, as(ANN, "GET", "d", null));
    }

    @Test
    void namesNoNoteItsWriterIsNotGiven() {
        String under = ",\"parent\":\"b\"";

        assertEquals(NO_NOTE, as(ANN, "POST", "", Asking.body("d", "ann", under)));
        assertEquals(NO_NOTE, as(ANN, "PATCH", "a", "{\"parent\":\"b\"}"));
        assertEquals(NO_NOTE, as(ANN, "PATCH", "a", "{\"parent\":\"none\"}"));
        // A key that is taken is said first, and a note may hang under itself.
        assertStatus(409, as(ANN, "POST", "", Asking.body("a", "ann", under)));
        assertStatus(201, as(ANN, "POST", "", Asking.body("e", "ann", ",\"parent\":\"e\"")));

        assertStatus(200, as(BOB, "PATCH", "b", "{\"tags\":[\"bob\",\"ann\"]}"));
        assertStatus(200, as(ANN, "PATCH", "a", "{\"parent\":\"b\"}"));
        assertStatus(200, as(BOB, "PATCH", "b", "{\"tags\":[\"bob\"]}"));
        // Lost from sight, it does not hold up a change to anything else.
        assertStatus(200, as(ANN, "PATCH", "a", "{\"count\":9}"));
        assertEquals(NO_NOTE, as(ANN, "PATCH", "e", "{\"parent\":\"b\"}"));
    }
}
`,
  },
  {
    name: "IntakeTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.support.DefaultListableBeanFactory;
import org.springframework.beans.factory.support.RootBeanDefinition;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** Who may ask for what, and what is put on record of it, whoever they are. */
class IntakeTest {
    /** An operation of each kind of grant, and one that no rule was stated for. */
    private static final Access RULES =
            new Access(
                    "Bearer",
                    Map.of(
                            Operation.LIST, Grant.ANYONE,
                            Operation.READ, Grant.SIGNED_IN,
                            Operation.CREATE, Grant.roles("writer", "editor"),
                            Operation.UPDATE, Grant.NO_ONE));

    private static final Resource<String, Note, Input> RULED = under(Keeping.EVERYONES, true);

    private static Resource<String, Note, Input> under(Keeping keeping, boolean readsToo) {
        return Notes.guarded(new Guard(RULES, keeping, readsToo), null);
    }

    private final Asking asking = new Asking(RULED, new Notes.Memory(RULED));

    @ParameterizedTest
    @CsvSource({
        "LIST, 200, 200, 200",
        "READ, 401, 404, 404",
        "CREATE, 401, 403, 201",
        "UPDATE, 401, 403, 403",
        "REVISE, 401, 403, 403",
        "REMOVE, 401, 403, 403"
    })
    void letsInWhoTheRuleOfAnOperationLetsIn(
            Operation operation, int nobody, int somebody, int editor) {
        Map<Operation, String> asked =
                Map.of(
                        Operation.LIST, "GET /notes",
                        Operation.READ, "GET /notes/a",
                        Operation.CREATE, "POST /notes",
                        Operation.UPDATE, "PUT /notes/a",
                        Operation.REVISE, "PATCH /notes/a",
                        Operation.REMOVE, "DELETE /notes/a");
        List<Caller> callers =
                List.of(Caller.NOBODY, Caller.of("bob", "reader"), Caller.of("eve", "editor"));
        String[] line = asked.get(operation).split(" ");
        List<Integer> answered = new ArrayList<>();

        for (Caller caller : callers) {
            String body = operation == Operation.CREATE ? Asking.body("a", "x", "") : null;

            answered.add(
                    Integer.parseInt(asking.as(caller, line[0], line[1], body).substring(0, 3)));
        }
        assertEquals(List.of(nobody, somebody, editor), answered);
        // Each is on record, a refusal as much as an answer, with who asked and what they got.
        assertEquals(answered, asking.entries.stream().map(AuditEntry::status).toList());
        assertEquals(callers, asking.entries.stream().map(AuditEntry::caller).toList());
        assertTrue(asking.entries.stream().allMatch(entry -> entry.operation() == operation));
    }

    @Test
    void saysHowToSayWhoOneIs() {
        ResponseEntity<byte[]> answer = asking.answer("GET", "/notes/a", null);

        assertEquals("Bearer", answer.getHeaders().getFirst("WWW-Authenticate"));
        assertEquals(
                "{\"error\":\"unauthenticated\"}",
                new String(answer.getBody(), StandardCharsets.UTF_8));
        assertEquals(
                asking.entries.get(0).arrival().request(),
                answer.getHeaders().getFirst(Arrival.REQUEST_ID));
    }

    /**
     * Who may read a record is told that it is not theirs to change. Who may change some and read
     * none is told what they are told of a key there is no record by, or a 403 would say there is.
     */
    @Test
    void saysThatARecordIsThereOnlyToWhomMayRead() {
        Grant readers = Grant.roles("reader");
        Access changing =
                Access.asking("Bearer")
                        .open(readers, Operation.LIST)
                        .open(
                                Grant.SIGNED_IN,
                                Operation.CREATE,
                                Operation.UPDATE,
                                Operation.REMOVE);
        Scope about = new Scope.By("about");
        Keeping theirs = new Keeping(null, about, about, false);

        // Where a kind of record has no address to read one at, its list is what says so.
        for (Access access : List.of(changing, changing.open(readers, Operation.READ))) {
            Resource<String, Note, Input> ruled =
                    Notes.guarded(new Guard(access, theirs, true), null);
            Asking own = new Asking(ruled, new Notes.Memory(ruled));

            own.as(Caller.of("ann"), "POST", "/notes", Asking.body("a", "ann", ""));
            for (String method : List.of("PATCH", "DELETE")) {
                assertEquals(
                        "403 {\"error\":\"forbidden\"}",
                        own.as(Caller.of("bob", "reader"), method, "/notes/a", "{}"));
                assertEquals(
                        "404 {\"error\":\"not_found\"}",
                        own.as(Caller.of("bob"), method, "/notes/a", "{}"));
                assertEquals(
                        "404 {\"error\":\"not_found\"}",
                        own.as(Caller.of("bob"), method, "/notes/none", "{}"));
            }
        }
    }

    /** With no rule stated nothing is open, whoever asks: a rule left out opens nothing. */
    @Test
    void isClosedUntilARuleIsStated() {
        Resource<String, Note, Input> unruled =
                Resource.keyed(KeyType.TEXT, "slug", Note::slug, true)
                        .named("Note", "notes", Input.class, Notes.RULES, List.of());
        Asking closed = new Asking(unruled, new Notes.Memory(unruled));

        for (String method : List.of("GET", "PUT", "PATCH", "DELETE")) {
            assertEquals(
                    "401 {\"error\":\"unauthenticated\"}",
                    closed.as(Caller.of("ann", "editor"), method, "/notes/a", null));
        }
        for (String method : List.of("GET", "POST")) {
            assertEquals(
                    "401 {\"error\":\"unauthenticated\"}",
                    closed.as(Caller.of("ann", "editor"), method, "/notes", null));
        }
    }

    /** A caller whose name no record could be kept under has none, where that is what is asked. */
    @ParameterizedTest
    @ValueSource(strings = {"", "a\0", "\ufeffa", "a\ud800"})
    void takesNoNameThatCannotBeStored(String subject) {
        Resource<String, Note, Input> stamped = under(new Keeping(null, null, null, true), false);
        Asking stamping = new Asking(stamped, new Notes.Memory(stamped));
        String body = Asking.body("a", "x", "");

        assertEquals(
                "403 {\"error\":\"forbidden\"}",
                stamping.as(Caller.of(subject, "editor"), "POST", "/notes", body));
        assertFalse(Caller.of("x".repeat(513)).isNameable());
        assertTrue(Caller.of("x".repeat(512)).isNameable());
        assertTrue(
                stamping.as(Caller.of("ann", "editor"), "POST", "/notes", body).startsWith("201"));
    }

    @Test
    void asksOnceWhoIsCallingAndSaysNothingOfWhyItCouldNot() {
        List<Headers> asked = new ArrayList<>();
        Asking counting =
                new Asking(
                        RULED,
                        new Notes.Memory(RULED),
                        headers -> {
                            asked.add(headers);
                            if (asked.size() == 2) {
                                throw new IOException("password=hunter2");
                            }
                            return null;
                        });

        // No answer at all is nobody.
        assertEquals(401, counting.answer("GET", "/notes/a", null).getStatusCode().value());
        assertEquals(1, asked.size());
        assertThrows(IllegalStateException.class, () -> counting.answer("GET", "/notes", null));
        assertEquals(2, asked.size());

        AuditEntry failed = counting.entries.get(1);

        assertEquals(500, failed.status());
        assertNull(failed.caller());
        assertFalse(Json.text(failed.tree()).contains("hunter2"));
    }

    @Test
    void putsNothingOnRecordThatOnlyReadsUnlessToldTo() {
        Resource<String, Note, Input> quiet = under(Keeping.EVERYONES, false);
        Asking writes = new Asking(quiet, new Notes.Memory(quiet));

        assertEquals(200, writes.answer("GET", "/notes", null).getStatusCode().value());
        assertNull(writes.answer("GET", "/notes", null).getHeaders().getFirst(Arrival.REQUEST_ID));
        assertEquals(List.of(), writes.entries);
        writes.answer("DELETE", "/notes/a", null);
        assertEquals(1, writes.entries.size());
    }

    @Test
    void saysWhatWasDoneAndToWhich() {
        Caller eve = new Caller("eve", List.of("editor"), "https://issuer.example");

        asking.as(eve, "POST", "/notes", Asking.body("a/b", "x", ""));
        asking.as(Caller.NOBODY, "GET", "/notes?limit=1", null);
        asking.as(Caller.NOBODY, "GET", "/notes/a%2Fb", null);

        List<String> said =
                asking.entries.stream()
                        .map(entry -> Json.text(entry.tree()).replaceAll(",\"request\".*", "}"))
                        .toList();

        assertEquals(
                List.of(
                        "{\"resource\":\"notes\",\"operation\":\"create\",\"key\":\"a/b\","
                                + "\"caller\":{\"kind\":\"identified\",\"subject\":\"eve\","
                                + "\"roles\":[\"editor\"],\"issuer\":\"https://issuer.example\"},"
                                + "\"status\":201}",
                        "{\"resource\":\"notes\",\"operation\":\"list\","
                                + "\"caller\":{\"kind\":\"anonymous\"},\"status\":200,"
                                + "\"returned\":1}",
                        "{\"resource\":\"notes\",\"operation\":\"read\",\"key\":\"a/b\","
                                + "\"caller\":{\"kind\":\"anonymous\"},\"status\":401}"),
                said);
    }

    @Test
    void answersNothingThatIsNotOnRecord() {
        Notes.Memory notes = new Notes.Memory(Notes.NOTE);
        Audit full =
                entry -> {
                    throw new IOException("no room");
                };
        Handlers<String, Note, Input> handlers =
                new Handlers<>(
                        Notes.NOTE, notes, new Intake(headers -> Caller.NOBODY, full));
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/notes");

        request.addHeader("Content-Type", Asking.JSON);
        request.setContent(Asking.body("a", "x", "").getBytes(StandardCharsets.UTF_8));
        assertThrows(IllegalStateException.class, () -> handlers.create(request));
        // The storage was done with it by then.
        assertTrue(notes.read(Caller.NOBODY, "a").isPresent());
    }

    /** What failed first is what is thrown on, with the other beside it. */
    @Test
    void losesNoFaultToOneOfTheRecords() {
        Audit full =
                entry -> {
                    throw new IOException("no room");
                };
        Handlers<String, Note, Input> broken =
                new Handlers<>(RULED, null, new Intake(headers -> Caller.NOBODY, full));
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/notes");
        Throwable failed =
                assertThrows(NullPointerException.class, () -> broken.list(request));

        assertEquals(1, failed.getSuppressed().length);
    }

    /** A fault of the storage's is on record too, and is still a fault. */
    @Test
    void putsAFaultOnRecord() {
        Asking broken = new Asking(RULED, null);

        assertThrows(NullPointerException.class, () -> broken.answer("GET", "/notes", null));
        assertEquals(500, broken.entries.get(0).status());
    }

    @Test
    void writesAnEntryOnOneLineWhateverIsInIt() throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        String forged = "a\"}\n{\"log\":\"audit\",\"status\":200}\r\u0000\u001b";
        Arrival arrival = new Arrival("r", "::1", Map.of());
        AuditEntry entry =
                new AuditEntry(
                        "notes", Operation.READ, forged, Caller.of(forged), 404, null, arrival);

        new ToOutput(out, Clock.fixed(Notes.NOW, ZoneOffset.UTC)).put(entry);

        String line = out.toString(StandardCharsets.UTF_8);
        Map<?, ?> read = (Map<?, ?>) Json.parse(line);

        assertEquals(line.length() - 1, line.indexOf('\n'));
        assertTrue(line.startsWith("{\"log\":\"audit\",\"at\":\"2030-01-21T09:30:00.123Z\","));
        assertTrue(line.chars().allMatch(each -> each == '\n' || each >= ' '), line);
        assertEquals(forged, read.get("key"));
        assertEquals(forged, ((Map<?, ?>) read.get("caller")).get("subject"));
        assertEquals(404.0, ((Number) read.get("status")).doubleValue());

        OutputStream closed =
                new OutputStream() {
                    @Override
                    public void write(int one) throws IOException {
                        throw new IOException("closed");
                    }
                };

        assertThrows(
                IOException.class, () -> new ToOutput(closed, Clock.systemUTC()).put(entry));
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "x-forwarded-for|junk, 203.0.113.9 ,[2001:db8::1]:443"
                        + "|{forwardedFor=203.0.113.9, [2001:db8::1]:443}",
                "x-forwarded-for|1.1.1.1,2.2.2.2,3.3.3.3,4.4.4.4,5.5.5.5,6.6.6.6"
                        + "|{forwardedFor=2.2.2.2, 3.3.3.3, 4.4.4.4, 5.5.5.5, 6.6.6.6}",
                "x-forwarded-for|203.0.113.9,|{}",
                "x-request-id|req-1|{requestId=req-1}",
                "x-request-id|an id|{}",
                "x-amzn-trace-id|Root=1-2;Self=3;no good;Fine=1|{traceId=Root=1-2;Self=3}",
                "x-amzn-trace-id|;Root=1|{}"
            })
    void keepsWhatAHeaderClaimsOnlyWhereItHasItsShape(String name, String said, String kept) {
        MockHttpServletRequest request = new MockHttpServletRequest();

        request.addHeader(name, said);
        assertEquals(kept, Arrival.of(request).claimed().toString());
    }

    /** A connection with no address to give, as one over a socket of the machine's own. */
    @Test
    void recordsAnArrivalWithNoAddressWithoutOne() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        Map<String, Object> tree = new LinkedHashMap<>();

        request.setRemoteAddr(null);
        Arrival.of(request).into(tree);
        assertNull(Arrival.of(request).peer());
        assertEquals(List.of("request"), List.copyOf(tree.keySet()));
    }

    /**
     * Two that say who is calling, one of them marked as the one to prefer and named as the
     * parameter is: Spring would hand that one over and say nothing. Neither is taken. The same
     * of two places for entries, and with one of each or none the kit is made.
     */
    @Test
    void choosesBetweenNoTwoBeansOfAKind() {
        DefaultListableBeanFactory none = new DefaultListableBeanFactory();
        DefaultListableBeanFactory callers = new DefaultListableBeanFactory();
        DefaultListableBeanFactory entries = new DefaultListableBeanFactory();
        RootBeanDefinition identify =
                new RootBeanDefinition(Identify.class, () -> headers -> Caller.NOBODY);
        RootBeanDefinition audit = new RootBeanDefinition(Audit.class, () -> entry -> {});

        identify.setPrimary(true);
        audit.setPrimary(true);
        callers.registerBeanDefinition("identify", identify);
        callers.registerBeanDefinition(
                "other", new RootBeanDefinition(Identify.class, () -> headers -> Caller.NOBODY));
        entries.registerBeanDefinition("audit", audit);
        entries.registerBeanDefinition(
                "other", new RootBeanDefinition(Audit.class, () -> entry -> {}));

        assertTrue(
                assertThrows(IllegalStateException.class, () -> intake(callers, none))
                        .getMessage()
                        .contains("2 beans of Identify"));
        assertTrue(
                assertThrows(IllegalStateException.class, () -> intake(none, entries))
                        .getMessage()
                        .contains("2 beans of Audit"));
        callers.removeBeanDefinition("other");
        entries.removeBeanDefinition("other");
        assertTrue(intake(callers, entries) != null && intake(none, none) != null);
    }

    private static Intake intake(
            DefaultListableBeanFactory callers, DefaultListableBeanFactory entries) {
        return new KitConfiguration()
                .intake(
                        callers.getBeanProvider(Identify.class),
                        entries.getBeanProvider(Audit.class));
    }

    @Test
    void takesAHeaderSentTwiceForNone() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        Headers headers = new Headers(request);

        request.addHeader("Authorization", "a");
        assertEquals("a", headers.once("authorization"));
        request.addHeader("Authorization", "a");
        assertNull(headers.once("authorization"));
        request.addHeader("Cookie", "\u00e9");
        assertNull(headers.once("cookie"));
        request.addHeader("From", "b");
        assertEquals("b", headers.once("from"));
        // With as many lines as a server lets be, one that was sent twice may show once.
        for (int at = 0; at < 100; at++) {
            request.addHeader("X-More", at);
        }
        assertNull(headers.once("from"));
    }

    @ParameterizedTest
    @CsvSource({
        "127.0.0.1, 127.0.0.1",
        "0:0:0:0:0:0:0:1, ::1",
        "0:0:0:0:0:0:0:0, ::",
        "2001:db8:0:0:1:0:0:1, 2001:db8::1:0:0:1",
        "2001:0:0:1:0:0:0:1, 2001:0:0:1::1",
        "fe80:0:0:0:1:2:3:4%eth0, fe80::1:2:3:4",
        "1:2:3:4:5:6:7:0, 1:2:3:4:5:6:7:0",
        "1:2:3:4:5:6:0:0, 1:2:3:4:5:6::"
    })
    void writesAnAddressAsEverythingElseDoes(String java, String written) {
        assertEquals(written, Arrival.written(java));
    }

    @Test
    void readsWhomANoteIsForOffTheOneItHangsUnder() {
        Scope tagged = new Scope.Among("tags", 2);
        Scope through = new Scope.Through("parent", "Note", tagged);
        Resource<String, Note, Input> hanging =
                Notes.guarded(
                        new Guard(Access.OPEN, new Keeping(through, null, null, false), true),
                        null);
        Notes.Memory notes = new Notes.Memory(hanging);
        Caller ann = Caller.of("ann");

        // Under itself, and so for whoever its own tags name.
        assertTrue(
                notes.create(
                                ann,
                                Json.read(
                                        Asking.body(
                                                "a", "x", ",\"parent\":\"a\",\"tags\":[\"ann\"]"),
                                        Input.class))
                        .isPresent());
        assertTrue(notes.read(ann, "a").isPresent());
        assertTrue(notes.read(Caller.of("bob"), "a").isEmpty());
        assertTrue(notes.read(Caller.NOBODY, "a").isEmpty());
        assertEquals(1, notes.list(ann, new Lists<>(hanging).read("")).total());
        assertEquals(0, notes.list(Caller.NOBODY, new Lists<>(hanging).read("")).total());

        Map<String, Object> held = Map.of("parent", "a");

        assertEquals(List.of(), through.lost("ann", held, held));
        assertEquals(
                "Cannot be changed: it says who this record is for",
                through.lost("ann", held, Map.of("parent", "b")).get(0).message());
        assertFalse(through.holds(Map.of(), "ann", (kind, key) -> null));
    }
}
`,
  },
];
