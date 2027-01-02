import type { KitFile } from "./file.js";
import { java } from "./file.js";
import {
  SUBGRAPH_CALLERS,
  SUBGRAPH_CALLERS_IMPORTS,
  SUBGRAPH_TEST_FILES,
} from "./subgraph-tests.js";

/**
 * The tests of what answers GraphQL, over the kit's own notes and a schema of
 * theirs. Written into every project that has a graph, so that its coverage is
 * held by what it was given and not by what somebody has yet to write.
 *
 * A subgraph's are the same with cases for what a gateway asks, and with other
 * ones where the two differ: in which names a field may have.
 */
export const graphTestFiles = (isSubgraph: boolean): readonly KitFile[] => [
  {
    name: "GraphCallersTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
${isSubgraph ? SUBGRAPH_CALLERS_IMPORTS : ""}import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import graphql.language.Document;
import graphql.language.OperationDefinition;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import %KIT%.GraphFields.Follow;
import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/**
 * Who is calling, what they may read, and what is put on record of it, where one request asks many
 * handlers. Notes are under a rule, and say with "about" whose they are. Cards are the same notes,
 * for anyone.
 */
class GraphCallersTest {
    private static final String SCHEMA =
            """
            type Query {
              note(id: ID!): Note
              notes(limit: Int, after: String): NotePage
              card(id: ID!): Card
              cards(limit: Int): CardPage
            }

            type Note {
              slug: ID!
              about: String
              parent: ID
              parentRecord: Note
            }

            type NotePage {
              items: [Note!]!
              total: Int!
              next: String
            }

            type Card {
              slug: ID!
              parent: ID
              parentRecord: Note
            }

            type CardPage {
              items: [Card!]!
              total: Int!
              next: String
            }
            """;

    private static final GraphFields FIELDS =
            new GraphFields(
                    Map.of("note", "Note", "card", "Card"),
                    Map.of("notes", "Note", "cards", "Card"),
                    Map.of(),
                    Map.of(),
                    Map.of(
                            "Note", Map.of("parentRecord", new Follow("parent", "Note")),
                            "Card", Map.of("parentRecord", new Follow("parent", "Note")))${
                              isSubgraph
                                ? java`,
                    Map.of("Note", "slug", "Card", "slug")`
                                : ""
                            });

    /** A list and a record under two rules, so that one taken for the other is seen. */
    private static final Access RULES =
            Access.asking("Bearer")
                    .open(Grant.roles("clerk"), Operation.LIST)
                    .open(Grant.roles("auditor"), Operation.READ);

    private static final Keeping THEIRS = new Keeping(new Scope.By("about"), null, null, false);

    private static final Caller ANN = Caller.of("ann", "clerk", "auditor");

    private final List<AuditEntry> entries = new ArrayList<>();

    /** What was asked of storage, in the order it was. */
    private final List<String> asked = new ArrayList<>();

    /** How often it was asked who is calling. */
    private int asks;

    /** What storage fails on, as it is in "asked", or null. */
    private String broken;

    /** Whether it fails with an error, which is no exception. */
    private boolean isOutOfStack;

    /** How many entries there is room for. */
    private int room = Integer.MAX_VALUE;

    /** Who is calling, or null where that cannot be found out. */
    private Caller caller = ANN;

    private Graph graph = under(Keeping.EVERYONES, true);

    private Graph under(Keeping keeping, boolean readsToo) {
        Resource<String, Note, Input> ruled =
                Notes.guarded(new Guard(RULES, keeping, readsToo), null);
        Resource<String, Note, Input> open =
                Resource.<String, Note>keyed(KeyType.TEXT, "slug", Note::slug, true)
                        .named("Card", "cards", Input.class, Notes.RULES, List.of())
                        .guarded(new Guard(Access.OPEN, Keeping.EVERYONES, readsToo));
        Intake intake = new Intake(headers -> whoIsCalling(), this::put);
        Notes.Memory notes = watched(ruled, "note");
        Notes.Memory cards = watched(open, "card");

        for (String body :
                List.of(
                        Asking.body("a", "ann", ""),
                        Asking.body("b", "bob", ",\"parent\":\"a\""),
                        Asking.body("c", "ann", ",\"parent\":\"b\""),
                        Asking.body("d", "ann", ",\"parent\":\"b\""))) {
            make(notes, body);
            make(cards, body);
        }
        asked.clear();
        return new Graph(
                SCHEMA,
${
  isSubgraph
    ? java`                GraphNotes.federation("Note | Card"),
`
    : ""
}                FIELDS,
                List.of(
                        new Handlers<>(ruled, notes, intake),
                        new Handlers<>(open, cards, intake)),
                intake);
    }

    private static void make(Notes.Memory notes, String body) {
        Intake nobody = new Intake(headers -> Caller.NOBODY, entry -> {});

        assertEquals(
                201,
                new Handlers<>(Notes.NOTE, notes, nobody)
                        .create(request(body))
                        .getStatusCode()
                        .value());
    }

    private Notes.Memory watched(Resource<String, Note, Input> resource, String name) {
        return new Notes.Memory(resource) {
            @Override
            public Optional<Note> read(Caller caller, String key) {
                storage(name + " " + key);
                return super.read(caller, key);
            }

            @Override
            public Page<Note> list(Caller caller, ListQuery<Note> query) {
                storage(name + "s");
                return super.list(caller, query);
            }
        };
    }

    private void storage(String what) {
        asked.add(what);
        if (what.equals(broken)) {
            if (isOutOfStack) {
                throw new StackOverflowError();
            }
            throw new IllegalArgumentException("password=hunter2");
        }
    }

    private Caller whoIsCalling() throws IOException {
        asks++;
        if (caller == null) {
            throw new IOException("password=hunter2");
        }
        return caller;
    }

    private void put(AuditEntry entry) throws IOException {
        if (entries.size() == room) {
            throw new IOException("no room");
        }
        entries.add(entry);
    }

    private static MockHttpServletRequest request(String body) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/graphql");

        request.addHeader("Content-Type", Asking.JSON);
        request.setContent(body.getBytes(StandardCharsets.UTF_8));
        return request;
    }

    private static String query(String document) {
        return "{\"query\":" + Json.text(document) + "}";
    }

    private ResponseEntity<byte[]> sent(String body) {
        return graph.answer(request(body));
    }

    private static String said(ResponseEntity<byte[]> answer) {
        return answer.getStatusCode().value()
                + " "
                + new String(answer.getBody(), StandardCharsets.UTF_8);
    }

    private String asked(String document) {
        return said(sent(query(document)));
    }

    /** What went on record: what was asked of which key, for whom, and its status. */
    private List<String> recorded() {
        return entries.stream()
                .map(
                        entry ->
                                entry.resource()
                                        + " "
                                        + entry.operation().word()
                                        + (entry.key() == null ? "" : " " + entry.key())
                                        + (entry.caller() == null
                                                ? ""
                                                : " for " + entry.caller().subject())
                                        + " "
                                        + entry.status())
                .toList();
    }

    @Test
    void asksOnceWhoIsCallingHoweverMuchIsAsked() {
        String said =
                asked(
                        "{ notes { items { slug parentRecord { slug parentRecord { slug } } } }"
                                + " note(id: \"a\") { slug } x: note(id: \"none\") { slug }"
                                + " cards { items { parentRecord { slug } } } }");

        assertTrue(said.startsWith("200 {\"data\":{\"notes\":{\"items\":[{\"slug\":"), said);
        assertEquals(1, asks);
        assertEquals(
                List.of(
                        "notes list for ann 200",
                        "notes read a for ann 200",
                        "notes read b for ann 200",
                        "notes read none for ann 404",
                        "cards list 200"),
                recorded().stream().distinct().toList());
        assertEquals(5, entries.size());
        // And again for the next request, which may be somebody else's.
        asked("{ note(id: \"a\") { slug } }");
        assertEquals(2, asks);
    }

    /** A variable sent, and a fragment that is not spread, ask for nothing. */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "{ card(id: \"b\") { slug parent } cards { total } }",
                "{ __typename }",
                "query A { card(id: \"b\") { slug } } query B { notes { total } }",
                "{ card(id: \"b\") { slug } } fragment F on Query { notes { total } }",
                "{ card(id: \"b\") { nobody } }",
            })
    void asksNobodyWhereNothingItReachesAsks(String document) {
        caller = null;

        String said =
                said(sent("{\"query\":" + Json.text(document) + ",\"operationName\":\"A\"}"));

        if (!document.startsWith("query")) {
            said = asked(document);
        }
        assertTrue(said.matches("(?s)(200|422) .*"), said);
        assertEquals(0, asks);
        assertTrue(entries.stream().allMatch(entry -> entry.caller() == null));
    }

    /** Nobody is asked who sent what was never known to ask for anything, and nothing is kept. */
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "400 | {",
                "422 | []",
                "400 | {\"query\":\"{ notes { total }\"}",
                "422 | {\"query\":\"mutation { notes { total } }\"}",
                "422 | {\"query\":\"query A { notes { total } } query B { cards { total } }\"}",
                "422 | {\"query\":\"{ notes { total } }\",\"variables\":7}"
            })
    void asksNobodyAndKeepsNothingOfWhatIsNoRequest(int status, String body) {
        ResponseEntity<byte[]> answer = sent(body);

        assertEquals(status, answer.getStatusCode().value());
        assertNotNull(answer.getHeaders().getFirst(Arrival.REQUEST_ID));
        assertEquals(0, asks);
        assertEquals(List.of(), entries);
    }

    @Test
    void holdsAListAndARecordEachToItsOwnRule() {
        String both = "{ notes { total } note(id: \"a\") { slug } }";

        caller = Caller.of("cleo", "clerk");
        assertEquals(
                "200 {\"data\":{\"notes\":{\"total\":4},\"note\":null},\"errors\":[{\"message\":"
                        + "\"Not answered: this is not open to whoever is asking.\","
                        + "\"locations\":[{\"line\":1,\"column\":19}],"
                        + "\"path\":[\"note\"],\"extensions\":{\"error\":\"forbidden\"}}]}",
                asked(both));
        caller = Caller.of("ada", "auditor");
        assertEquals(
                "200 {\"data\":{\"notes\":null,\"note\":{\"slug\":\"a\"}},\"errors\":[{\"message\":"
                        + "\"Not answered: this is not open to whoever is asking.\","
                        + "\"locations\":[{\"line\":1,\"column\":3}],"
                        + "\"path\":[\"notes\"],\"extensions\":{\"error\":\"forbidden\"}}]}",
                asked(both));
        assertEquals(
                List.of(
                        "notes list for cleo 200",
                        "notes read a for cleo 403",
                        "notes list for ada 403",
                        "notes read a for ada 200"),
                recorded());
        // Storage is not asked for what is refused.
        assertEquals(List.of("notes", "note a"), asked);
    }

    @Test
    void saysWhatToComeBackWithWhereAFieldCouldNotTellWhoIsCalling() {
        caller = Caller.NOBODY;

        ResponseEntity<byte[]> open = sent(query("{ card(id: \"a\") { slug } }"));
        ResponseEntity<byte[]> ruled =
                sent(query("{ card(id: \"c\") { slug parentRecord { slug } } }"));

        assertNull(open.getHeaders().getFirst(Access.CHALLENGE));
        assertEquals("Bearer", ruled.getHeaders().getFirst(Access.CHALLENGE));
        assertEquals("no-store", ruled.getHeaders().getFirst("Cache-Control"));
        assertTrue(
                said(ruled)
                        .startsWith(
                                "200 {\"data\":{\"card\":{\"slug\":\"c\",\"parentRecord\":null}},"),
                said(ruled));
        assertTrue(said(ruled).contains("{\"error\":\"unauthenticated\"}"), said(ruled));
        caller = Caller.of("sam");
        assertNull(
                sent(query("{ notes { total } }")).getHeaders().getFirst(Access.CHALLENGE));
    }

    /** A record that is not the caller's is as one there is none of, however it is asked for. */
    @Test
    void tellsNobodyOfARecordThatIsNotTheirs() {
        graph = under(THEIRS, true);

        String notTheirs = asked("{ note(id: \"b\") { slug } }");

        assertEquals("200 {\"data\":{\"note\":null}}", notTheirs);
        assertEquals(notTheirs, asked("{ note(id: \"none\") { slug } }"));
        assertEquals(
                "200 {\"data\":{\"card\":{\"parent\":\"b\",\"parentRecord\":null},"
                        + "\"note\":{\"parent\":\"b\",\"parentRecord\":null}}}",
                asked(
                        "{ card(id: \"c\") { parent parentRecord { slug } }"
                                + " note(id: \"c\") { parent parentRecord { slug } } }"));
        assertEquals(
                List.of(
                        "notes read b for ann 404",
                        "notes read none for ann 404",
                        "cards read c 200",
                        "notes read b for ann 404",
                        "notes read c for ann 200"),
                recorded());
    }

    @Test
    void countsNoRecordThatIsNotTheCallersAndPagesPastNone() {
        graph = under(THEIRS, true);

        String first = asked("{ notes(limit: 2) { items { slug } total next } }");
        List<String> slugs = new ArrayList<>();
        String page = first;

        // To the last page, which says there is no other.
        while (page.contains("\"next\":\"")) {
            slugs.addAll(slugsIn(page));

            String next = page.replaceAll("(?s).*\"next\":\"([^\"]+)\".*", "$1");

            page =
                    asked(
                            "{ notes(limit: 2, after: \""
                                    + next
                                    + "\") { items { slug } total next } }");
        }
        slugs.addAll(slugsIn(page));
        assertTrue(first.contains("\"total\":3"), first);
        assertEquals(List.of("a", "c", "d"), slugs.stream().sorted().toList());
        assertEquals(2, entries.size());
        assertEquals(
                List.of(2, 1), entries.stream().map(AuditEntry::returned).toList());
    }

    private static List<String> slugsIn(String page) {
        return java.util.regex.Pattern.compile("\"slug\":\"(\\w+)\"")
                .matcher(page)
                .results()
                .map(found -> found.group(1))
                .toList();
    }

    @Test
    void putsARecordOnRecordOnceHoweverManyPointAtItAndAllUnderOneRequest() {
        ResponseEntity<byte[]> answer =
                sent(
                        query(
                                "{ c: card(id: \"c\") { parentRecord { slug } }"
                                        + " d: card(id: \"d\") { parentRecord { about } }"
                                        + " note(id: \"b\") { slug } }"));

        assertEquals(
                List.of("cards read c 200", "notes read b for ann 200", "cards read d 200"),
                recorded());

        List<String> ids =
                entries.stream().map(entry -> entry.arrival().request()).distinct().toList();

        assertEquals(List.of(answer.getHeaders().getFirst(Arrival.REQUEST_ID)), ids);
        sent(query("{ card(id: \"c\") { slug } }"));
        assertEquals(4, entries.size());
        assertEquals(
                2, entries.stream().map(entry -> entry.arrival().request()).distinct().count());
    }

    /** Once for each handler and in the schema's order, and with a key where there is one alone. */
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "{ cards { nobody } note(id: \"a\") { slug } } |"
                        + " notes read a for ann 422, cards list 422",
                "{ x: note(id: \"a\") { nobody } note(id: \"a\") { slug } } |"
                        + " notes read a for ann 422",
                "{ x: note(id: \"a\") { nobody } note(id: \"b\") { slug } } |"
                        + " notes read for ann 422",
                "{ x: note(id: \"a\") { nobody } note { slug } } | notes read for ann 422",
                "{ note(id: 007) { nobody } } | ",
                "{ note(id: 7) { nobody } } | notes read 7 for ann 422",
                "{ note(id: 7.0) { nobody } } | notes read for ann 422",
                "query ($v: ID!) { note(id: $v) { nobody } } | notes read sent for ann 422",
                "query ($w: ID!) { note(id: $w) { slug } } | notes read for ann 422",
                "{ nothing note { slug } __typename } | notes read for ann 422",
                // In fragments, each looked through once.
                "{ ...F ...F ...G } fragment F on Query { ...F notes { nobody } } |"
                        + " notes list for ann 422",
                "{ ... { ... on Query { notes { nobody } } } } | notes list for ann 422",
                // Over what a request may come to, in what the count got to and past it.
${
  isSubgraph
    ? java`                "{ cards(limit: 200) { items { a: parent b: parent } } notes { total } } |"
`
    : java`                "{ cards(limit: 200) { items { a: slug } } notes { total } } |"
`
}                        + " notes list for ann 422, cards list 422"
            })
    void putsARefusedRequestOnRecordAsWhatItAskedFor(String document, String record) {
        String body = "{\"query\":" + Json.text(document) + ",\"variables\":{\"v\":\"sent\"}}";
        ResponseEntity<byte[]> answer = sent(body);
        int status = answer.getStatusCode().value();

        assertEquals(record == null ? 400 : 422, status);
        assertEquals(record == null ? "" : record, String.join(", ", recorded()));
        // Nothing of it was read, and who sent it was asked once.
        assertEquals(List.of(), asked);
        assertTrue(asks <= 1);
    }

    /** The count stops at a limit, and what was not got to is somebody's all the same. */
    @Test
    void asksWhoIsCallingForWhatTheCountDidNotGetTo() {
        String said =
                asked(
                        "{ cards(limit: 200) { items { "
                                + "slug ".repeat(60)
                                + "} } notes { total } }");

        assertTrue(said.startsWith("422 "), said);
        assertEquals(1, asks);
        assertEquals(List.of("notes list for ann 422", "cards list 422"), recorded());
    }

    @Test
    void looksForWhatARefusedRequestAskedNoDeeperThanAQueryMayGo() {
        for (int depth : List.of(GraphWalk.MAX_DEPTH, GraphWalk.MAX_DEPTH + 1)) {
            asked(
                    "{ card(id: \"a\") { nobody } "
                            + "... { ".repeat(depth)
                            + "cards { total }"
                            + " }".repeat(depth)
                            + " }");
        }
        assertEquals(
                List.of("cards read a 422", "cards list 422", "cards read a 422"), recorded());
    }

    /** No more of a key than a handler is asked by, and as it would be asked. */
    @Test
    void putsNoLongerAKeyOnRecordThanAHandlerIsAskedBy() {
        String sent = "x".repeat(Graph.MAX_KEY + 9);
        String cut = "x".repeat(Graph.MAX_KEY) + "\0";

        for (String field : List.of("slug", "nobody")) {
            sent(
                    "{\"query\":\"query ($v: ID!) { note(id: $v) { "
                            + field
                            + " } }\",\"variables\":{\"v\":\""
                            + sent
                            + "\"}}");
        }
        assertEquals(List.of(cut, cut), entries.stream().map(AuditEntry::key).toList());
        assertEquals(List.of(404, 422), entries.stream().map(AuditEntry::status).toList());
    }

    @Test
    void failsBeforeAnythingIsReadWhereItCannotBeFoundOutWhoIsCalling() {
        caller = null;
        for (String document :
                List.of(
                        "{ card(id: \"a\") { slug } notes { total } }",
                        "{ notes { nobody } }",
                        // Of a card, which is anyone's, whose note is not.
                        "{ card(id: \"c\") { parentRecord { slug } } }")) {
            assertThrows(IllegalStateException.class, () -> asked(document));
        }
        assertEquals(3, asks);
        assertEquals(List.of(), asked);
        assertEquals(
                List.of("notes list 500", "cards read a 500", "notes list 500", "cards read c 500"),
                recorded());

        room = entries.size();

        Throwable failed =
                assertThrows(IllegalStateException.class, () -> asked("{ notes { total } }"));

        assertEquals(1, failed.getSuppressed().length);
    }

    /** A record the records of a list point at is asked for as any other, under the same rule. */
    @Test
    void tellsNobodyOfARecordThatIsNotTheirsWhereAListPointsAtIt() {
        graph = under(THEIRS, true);

        assertEquals(
                "200 {\"data\":{\"cards\":{\"items\":["
                        + "{\"slug\":\"a\",\"parentRecord\":null},"
                        + "{\"slug\":\"b\",\"parentRecord\":{\"slug\":\"a\"}},"
                        + "{\"slug\":\"c\",\"parentRecord\":null},"
                        + "{\"slug\":\"d\",\"parentRecord\":null}]}}}",
                asked("{ cards { items { slug parentRecord { slug } } } }"));
        // One that is not theirs is looked for once, as one that is not there would be.
        assertEquals(List.of("cards", "note a", "note b"), asked);
        assertEquals(
                List.of("cards list 200", "notes read a for ann 200", "notes read b for ann 404"),
                recorded());
    }

    /** Storage that runs out of stack has failed, and an error is no exception. */
    @Test
    void keepsWhatItWasAskedForWhereAHandlerFailsWithAnError() {
        broken = "note b";
        isOutOfStack = true;
        assertThrows(
                StackOverflowError.class,
                () -> asked("{ note(id: \"b\") { slug } card(id: \"a\") { slug } }"));
        assertEquals(List.of("notes read b for ann 500", "cards read a 500"), recorded());
    }

    /** A key may be sixteen thousand characters, and a document has room for a thousand fields. */
    @Test
    void makesTheKeyAVariableHoldsReadyOnceHoweverManyFieldsNameIt() {
        int[] asks = {0};
        Map<String, Object> variables =
                new HashMap<>(Map.of("k", "b")) {
                    @Override
                    public Object get(Object name) {
                        asks[0]++;
                        return super.get(name);
                    }
                };
        GraphText text =
                new GraphText(
                        "query ($k: ID!) { note(id: $k) { slug } x: note(id: $k) { slug }"
                                + " card(id: $k) { slug } }");
        Document document = GraphCheck.parsed(text).document();

        assertEquals(
                List.of(
                        new GraphAsked("Note", Operation.READ, "b"),
                        new GraphAsked("Card", Operation.READ, "b")),
                GraphAsked.of(
                        FIELDS,
                        List.of("note", "notes", "card", "cards"),
                        document.getDefinitionsOfType(OperationDefinition.class).get(0),
                        GraphWalk.fragments(document),
                        variables,
                        text${
                          isSubgraph
                            ? java`,
                        new GraphRepresented(
                                new GraphEntities(FIELDS.entities()), variables, text)`
                            : ""
                        }));
        assertEquals(1, asks[0]);
    }

    /** What storage failed with is thrown on, with all the request had come to on record. */
    @Test
    void asksNothingMoreOnceAHandlerHasFailedAndKeepsWhatItWasAskedFor() {
        String document =
                "{ card(id: \"a\") { slug } note(id: \"b\") { slug } notes { total }"
                        + " c: card(id: \"c\") { parentRecord { slug } }"
                        + " x: note(id: \"b\") { slug } }";

        broken = "note b";

        Throwable failed =
                assertThrows(IllegalArgumentException.class, () -> asked(document));

        assertEquals(0, failed.getSuppressed().length);
        assertEquals(List.of("card a", "note b"), asked);
        // The note is on record once, whoever asks for it again.
        assertEquals(
                List.of(
                        "cards read a 200",
                        "notes read b for ann 500",
                        "notes list for ann 500",
                        "cards read c 500"),
                recorded());
        entries.clear();
        room = 2;
        failed = assertThrows(IllegalArgumentException.class, () -> asked(document));
        // The first that could not be kept is the last that was tried.
        assertEquals(1, failed.getSuppressed().length);
    }

    @Test
    void answersNothingThatIsNotOnRecord() {
        room = 1;
        assertThrows(
                IllegalStateException.class,
                () -> asked("{ a: card(id: \"a\") { slug } b: card(id: \"b\") { slug } }"));
        assertEquals(1, entries.size());
        // Nor that it was refused.
        assertThrows(IllegalStateException.class, () -> asked("{ cards { nobody } }"));
    }

    @Test
    void keepsNothingAndNamesNoRequestWhereReadsAreNotOnRecord() {
        graph = under(THEIRS, false);

        ResponseEntity<byte[]> answer =
                sent(query("{ notes { total } card(id: \"a\") { slug } }"));

        assertEquals(
                "200 {\"data\":{\"notes\":{\"total\":3},\"card\":{\"slug\":\"a\"}}}", said(answer));
        assertNull(answer.getHeaders().getFirst(Arrival.REQUEST_ID));
        asked("{ notes { nobody } }");
        assertEquals(List.of(), entries);
        assertEquals(2, asks);
    }
${isSubgraph ? SUBGRAPH_CALLERS : ""}}
`,
  },
  {
    name: "GraphNotes",
    test: true,
    source: java`package %KIT%;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import %KIT%.GraphFields.Follow;
import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** The kit's notes over GraphQL, under a schema with a field of every kind a schema has. */
final class GraphNotes {
    static final String SCHEMA =
            """
            scalar Date

            scalar DateTime

            type Query {
              note(id: ID!): Note
              notes(
                filter: NoteFilter
                sort: NoteSort
                limit: Int
                offset: Int
                after: String
              ): NotePage
            }

            type Note {
              slug: ID!
              count: Int!
              score: Float
              done: Boolean!
              at: DateTime!
              on: Date!
              site: Boolean!
              colour: NoteColour
              about: String
              tags: [String!]
              parent: ID
              parentRecord: Note
              createdAt: DateTime!
            }

            type NotePage {
              items: [Note!]!
              total: Int!
              next: String
            }

            enum NoteColour {
              red
            }

            input NoteFilter {
              slug: TextFilter
              count: IntFilter
              score: FloatFilter
              done: BooleanFilter
              on: DateFilter
            }

            input TextFilter {
              is: String
              contains: String
            }

            input IntFilter {
              is: Int
              from: Int
              to: Int
            }

            input FloatFilter {
              from: Float
              to: Float
            }

            input BooleanFilter {
              is: Boolean
            }

            input DateFilter {
              from: Date
              to: Date
            }

            input NoteSort {
              by: NoteSortField!
              descending: Boolean! = false
            }

            enum NoteSortField {
              slug
              count
            }
            """;

${
  isSubgraph
    ? java`    /** What the specification of a subgraph defines, as far as these tests ask of it. */
    static String federation(String several) {
        return """
                type _Service {
                  sdl: String!
                }

                extend type Query {
                  _service: _Service!
                  _entities(representations: [_Any!]!): [_Entity]!
                }

                scalar _Any

                union _Entity = """
                + several;
    }

`
    : ""
}    static final GraphFields FIELDS =
            new GraphFields(
                    Map.of("note", "Note"),
                    Map.of("notes", "Note"),
                    Map.of(),
                    Map.of(),
                    Map.of("Note", Map.of("parentRecord", new Follow("parent", "Note")))${
                      isSubgraph
                        ? java`,
                    Map.of("Note", "slug")`
                        : ""
                    });

    /** What was asked of storage, in the order it was. */
    final List<String> asked = new ArrayList<>();

    private final Graph graph;
    private final Handlers<String, Note, Input> open;

    GraphNotes() {
        this(Notes.NOTE);
    }

    GraphNotes(Resource<String, Note, Input> resource) {
        Notes.Memory notes =
                new Notes.Memory(resource) {
                    @Override
                    public Optional<Note> read(Caller caller, String key) {
                        asked.add(key);
                        return super.read(caller, key);
                    }

                    @Override
                    public Page<Note> list(Caller caller, ListQuery<Note> query) {
                        asked.add("list");
                        return super.list(caller, query);
                    }
                };
        Intake intake = new Intake(headers -> Caller.NOBODY, entry -> {});
        Handlers<String, Note, Input> handlers = new Handlers<>(resource, notes, intake);
        open =
                new Handlers<>(
                        Notes.NOTE, notes, new Intake(headers -> Caller.NOBODY, entry -> {}));

        for (String body :
                List.of(
                        Asking.body("a", null, ""),
                        Asking.body("b", "x", ",\"parent\":\"a\"").replace(":3,", ":4,"),
                        Asking.body("c", "x", ",\"parent\":\"b\",\"colour\":\"sky blue\"")
                                .replace(":3,", ":5,"))) {
            make(body);
        }
        asked.clear();
        graph = new Graph(SCHEMA, ${isSubgraph ? java`federation("Note"), ` : ""}FIELDS, List.of(handlers), intake);
    }

    void make(String body) {
        if (open.create(request("/notes", body)).getStatusCode().value() != 201) {
            throw new IllegalStateException("The note was not made: " + body);
        }
    }

    private static MockHttpServletRequest request(String path, String body) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", path);

        request.addHeader("Content-Type", "application/json");
        request.setContent(body.getBytes(StandardCharsets.UTF_8));
        return request;
    }

    /**
     * How often the run of a query asks what its variable v holds, which is false. Nothing else
     * tells how much a run does that is not in its answer.
     */
    int asksOfItsVariable(String query) {
        int[] asks = {0};
        Map<String, Object> variables =
                new HashMap<>(Map.of("v", false)) {
                    @Override
                    public Object get(Object name) {
                        asks[0]++;
                        return super.get(name);
                    }
                };
        GraphText text = new GraphText(query);
        graphql.language.Document document = GraphCheck.parsed(text).document();

        new GraphRun(graph, document, text, variables, new Intake.By(Caller.NOBODY, null))
                .answer(
                        document.getDefinitionsOfType(graphql.language.OperationDefinition.class)
                                .get(0));
        return asks[0];
    }

    /** What a query is answered: the status, and the body after a space. */
    String query(String document) {
        return body("{\"query\":" + Json.text(document) + "}");
    }

    /** One with a variable v, as JSON. */
    String query(String document, String sent) {
        return body("{\"query\":" + Json.text(document) + ",\"variables\":{\"v\":" + sent + "}}");
    }

    String body(String body) {
        return answer(request("/graphql", body));
    }

    String answer(HttpServletRequest request) {
        ResponseEntity<byte[]> answer = graph.answer(request);

        return answer.getStatusCode().value()
                + " "
                + new String(answer.getBody(), StandardCharsets.UTF_8);
    }

    /** Where a document that is refused is wrong, as line:column, after the status. */
    String wrong(String document) {
        String said = query(document);
        StringBuilder places = new StringBuilder(said.substring(0, 3));
        Matcher each =
                Pattern.compile("\\{\"line\":(\\d+),\"column\":(\\d+)}")
                        .matcher(said);

        while (each.find()) {
            places.append(' ').append(each.group(1)).append(':').append(each.group(2));
        }
        return places.toString();
    }
}
`,
  },
  {
    name: "GraphPlacesTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** Where a document that is refused is said to be wrong, and that nothing more is said of it. */
class GraphPlacesTest {
    private final GraphNotes notes = new GraphNotes();

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                // A character that is no GraphQL, or half of something that is.
                "{ a ? } | 1:5",
                "{ a\\b } | 1:4",
                "{ a(b: [01]) } | 1:10",
                "{ a(b: -) } | 1:9",
                "{ a(b: 1.) } | 1:10",
                "{ a(b: 1e) } | 1:10",
                "{ a(b: 1a) } | 1:9",
                "{ a(b: 1.5.) } | 1:11",
                "{ a(b: \"x) } | 1:13",
                "{ a(b: \"\\q\") } | 1:9",
                "{ a(b: \"\\u12\") } | 1:9",
                "{ a(b: \"\\uD83D\") } | 1:9",
                "{ a(b: \"\\uD83D\\u0041\") } | 1:9",
                "{ a(b: \"\\uDC00\") } | 1:9",
                "{ a(b: \"\\u{110000}\") } | 1:9",
                "{ a(b: \"\\u{}\") } | 1:9",
                "{ a(b: \"\\u{12\") } | 1:9",
                "{ a(b: \"\"\"x\"\") } | 1:17",
                // A mark that cannot stand where it does.
                "~~ | 1:1",
                "# nothing | 1:10",
                "{ | 1:2",
                "{} | 1:2",
                "{ a { } } | 1:7",
                "{ a() } | 1:5",
                "{ a(b) } | 1:6",
                "{ a(b: ) } | 1:8",
                "{ a(b: $) } | 1:9",
                "{ a(b: [1, {c: }]) } | 1:16",
                "{ a: } | 1:6",
                "{ ... } | 1:7",
                "{ ... on { a } } | 1:10",
                "{ a @ } | 1:7",
                "{ a } b | 1:7",
                "query A( | 1:9",
                "query A(v: ID) { a } | 1:9",
                "query A($v ID) { a } | 1:12",
                "query A($v: [ID) { a } | 1:16",
                "query A($v: ID = $w) { a } | 1:18",
                "query A { a } fragment on on Note { slug } | 1:24",
                "query A { a } fragment F Note { slug } | 1:26",
                "query A { a } fragment F on { slug } | 1:29",
                "\"said\" { a } | 1:1",
                "\"said\" more | 1:1",
                "\"said\" extend type A { b: C } | 1:1",
                "\"said\" | 1:7"
            })
    void saysWhereADocumentStopsBeingOne(String document, String place) {
        assertEquals("400 " + place, notes.wrong(document));
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "{ nobody } | 1:3",
                "{ note { slug } } | 1:3",
                "{ note(key: \"a\", id: \"a\") { slug } } | 1:8",
                "{ note(key: \"a\") { slug } } | 1:8",
                "{ note(id: null) { slug } } | 1:12",
                "{ note(id: 1.5) { slug } } | 1:12",
                "{ note(id: \"a\", id: \"b\") { slug } } | 1:8 1:17",
                "{ note(id: \"a\") } | 1:3",
                "{ note(id: \"a\") { slug { a } } } | 1:24",
                "{ note(id: 1) { slug } note(id: 1) { done } note(id: 2) { slug } } | 1:3 1:45",
                "{ x: note(id: \"a\") { slug } x: note(id: \"b\") { slug } } | 1:3 1:29",
                "{ notes(filter: { count: { is: \"1\" } }) { total } } | 1:32",
                "{ notes(filter: { count: { was: 1 } }) { total } } | 1:28",
                "{ notes(filter: { count: 1 }) { total } } | 1:26",
                "{ notes(filter: { count: {}, count: {} }) { total } } | 1:19 1:30",
                "{ notes(sort: {}) { total } } | 1:15",
                "{ notes(sort: { by: nobody }) { total } } | 1:21",
                "{ notes(sort: { by: slug, descending: 1 }) { total } } | 1:39",
                "{ notes(limit: 1.0) { total } } | 1:16",
                "{ notes(limit: 2147483648) { total } } | 1:16",
                "{ notes(after: a) { total } } | 1:16",
                "{ notes(filter: { on: { from: 1 } }) { total } } | 1:31",
                "{ notes(filter: { score: { from: \"1\" } }) { total } } | 1:34",
                "{ __typename @skip } | 1:14",
                "{ __typename @skip(unless: true) } | 1:20",
                "{ __typename @skip(if: 1) } | 1:24",
                "{ __typename @skip(if: true) @skip(if: true) } | 1:14 1:30",
                "{ __typename @deprecated } | 1:14",
                "{ __typename @defer } | 1:14",
                "query A @skip(if: true) { __typename } | 1:9",
                "{ ...F } | 1:6",
                "{ __typename } fragment F on Note { slug } | 1:16",
                "{ ...F } fragment F on Nobody { slug } | 1:24",
                "{ ...F } fragment F on ID { slug } | 1:24",
                "{ ... on Nobody { slug } } | 1:10",
                "{ ... on ID { slug } } | 1:10",
                "{ ... on Note { slug } } | 1:3",
                "{ ...F } fragment F on Query { __typename }"
                        + " fragment F on Query { __typename } | 1:19 1:54",
                "{ ...F } fragment F on Query { ...G } fragment G on Query { ...F } | 1:32 1:61",
                "{ note(id: $v) { slug } } | 1:12 1:1",
                "query A($v: Int) { ...F } fragment F on Query { note(id: $v) { done } }"
                        + " | 1:9 1:58",
                "query A { ...F } fragment F on Query { note(id: $v) { slug } } | 1:49 1:1",
                "query A($v: ID) { __typename } | 1:9",
                "query A($v: Note) { __typename } | 1:13",
                "query A($v: [Nobody!]) { __typename } | 1:14",
                "query A($v: ID, $v: ID) { note(id: $v) { slug } } | 1:10 1:18",
                "query A($v: Int = \"1\") { notes(limit: $v) { total } } | 1:19",
                "{ __typename } type A { b: C } | 1:16",
                // What a description is before starts with it.
                "\"said\" query A { nobody } | 1:18",
                "query A(\"said\" $v: ID) { __typename } | 1:9"
            })
    void saysWhereADocumentDoesNotFitTheSchema(String document, String places) {
        assertEquals("422 " + places, notes.wrong(document));
        assertEquals(List.of(), notes.asked);
    }

    /** Nor are the names it does have said back, or anything that is the library's to say. */
    @Test
    void saysNothingElseOfWhatIsWrong() {
        assertEquals(
                "422 {\"errors\":[{\"message\":\"query: Does not fit the schema\",\"locations\":"
                        + "[{\"line\":1,\"column\":19}],\"extensions\":{\"error\":\"invalid\","
                        + "\"issues\":[{\"path\":\"query\",\"message\":\"Does not fit the"
                        + " schema\"}]}}]}",
                notes.query("{ note(id: \"a\") { slag } }"));
        assertEquals(
                "400 {\"errors\":[{\"message\":\"The query is not a GraphQL document.\","
                        + "\"locations\":[{\"line\":1,\"column\":3}],\"extensions\":{\"error\":"
                        + "\"malformed\"}}]}",
                notes.query("{ ? }"));
    }

    /** In an operation that is not the one that is run too, and one run may be another's fault. */
    @Test
    void holdsEveryOperationToTheSchema() {
        for (String beside :
                List.of("nobody", "__schema { __typename }", "__type(name: \"Note\")")) {
            String said =
                    notes.body(
                            "{\"query\":"
                                    + Json.text("query A { __typename } query B { " + beside + " }")
                                    + ",\"operationName\":\"A\"}");

            assertTrue(said.contains("\"locations\":[{\"line\":1,\"column\":34}]"), said);
        }
        assertTrue(
                notes.body(
                                "{\"query\":\"query A { __typename } mutation B { nobody }\","
                                        + "\"operationName\":\"A\"}")
                        .startsWith("200 "));
    }

    @Test
    void countsLinesAndColumnsAsJavaScriptDoes() {
        // Three ways to end a line, a mark of two units, and a comment that holds anything.
        assertEquals("400 4:3", notes.wrong("{\r\na\n#\ud83d\ude00 \"\r  ?"));
        assertEquals("400 1:23", notes.wrong("{ x: note(id: \"\ud83d\ude00\") { } }"));
        assertEquals("422 2:8", notes.wrong("\ufeff{ # \ud83d\ude00\n\t, \t , nobody }"));
        assertEquals(
                "422 3:13", notes.wrong("\"\"\"\n\ud83d\ude00\n\"\"\" query { nobody }"));
    }

    /** What is nested past a stack's end is cut out, and the rest is held to the schema still. */
    @Test
    void readsWhatIsNestedDeepWithoutFollowingIt() {
        for (int depth : new int[] {150, 199, 200, 201, 1_000, 2_500}) {
            String open = "[".repeat(depth);
            String close = "]".repeat(depth);

            assertEquals("422 1:12", notes.wrong("{ note(id: " + open + close + ") { slug } }"));
            assertEquals(
                    "422 1:7",
                    notes.wrong("query($v: " + open + "ID" + close + ") { a: __typename }"));
            assertEquals("400 1:" + (12 + depth), notes.wrong("{ note(id: " + open));
        }
        assertEquals(
                "422 1:16",
                notes.wrong(
                        "{ __typename } fragment F on Query { "
                                + "...{".repeat(1_500)
                                + "__typename"
                                + "}".repeat(1_501)));

        String object = "{c:".repeat(600) + "1" + "}".repeat(600);

        assertEquals("422 1:3", notes.wrong("{ a(b: " + object + ") }"));
    }
}
`,
  },
  {
    name: "GraphRoutesTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** The schema of this project is one that can be served, at one address and by one method. */
class GraphRoutesTest {
    private static final Intake INTAKE = new Intake(headers -> Caller.NOBODY, entry -> {});

    /** Handlers of everything the schema is of, which answer with the kit's notes. */
    private static List<Handlers<?, ?, ?>> handlers() {
        List<Handlers<?, ?, ?>> all = new ArrayList<>();

        GraphServed.FIELDS
                .types()
                .distinct()
                .forEach(type -> all.add(new Handlers<>(named(type), new Notes.Memory(), INTAKE)));
        return all;
    }

    private static Graph graph(List<Handlers<?, ?, ?>> handlers) throws IOException {
${
  isSubgraph
    ? java`        return new Graph(
                GraphRoutes.schema(),
                GraphRoutes.federation(),
                GraphServed.FIELDS,
                handlers,
                INTAKE);
`
    : java`        return new Graph(GraphRoutes.schema(), GraphServed.FIELDS, handlers, INTAKE);
`
}    }

    private static Resource<String, Note, Input> named(String type) {
        return Resource.<String, Note>keyed(KeyType.TEXT, "slug", Note::slug, true)
                .named(type, "notes", Input.class, Notes.RULES, List.of())
                .guarded(Guard.OPEN);
    }

    private static MockHttpServletResponse asked(HttpMethod method, String address)
            throws Exception {
        MockMvc service =
                MockMvcBuilders.standaloneSetup(new GraphRoutes(graph(handlers()))).build();

        return service.perform(
                        MockMvcRequestBuilders.request(method, address)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"query\":\"{ __typename }\"}"))
                .andReturn()
                .getResponse();
    }

    @Test
    void answersAPost() throws Exception {
        MockHttpServletResponse answer = asked(HttpMethod.POST, "/graphql");

        assertEquals(200, answer.getStatus());
        assertEquals("{\"data\":{\"__typename\":\"Query\"}}", answer.getContentAsString());
        assertEquals("application/json", answer.getContentType());
        assertEquals("no-store", answer.getHeader("Cache-Control"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"})
    void answersNothingElse(String method) throws Exception {
        String address = "/graphql?query=%7B__typename%7D";

        assertEquals(404, asked(HttpMethod.valueOf(method), address).getStatus());
    }

    @Test
    void doesNotStartWithoutTheRoutesOfAResource() {
        List<Handlers<?, ?, ?>> all = handlers();

        assertThrows(IllegalStateException.class, () -> graph(all.subList(1, all.size())));
    }

    /**
     * Routes that are not the ones the schema was written from are not asked, whatever they say
     * they are of. Here every resource has routes and none has its own, so the graph is handed
     * nothing and does not start: had it taken them, it would have, as the test above it shows.
     */
    @Test
    void asksNoRoutesButTheOnesItsSchemaWasWrittenFrom() throws IOException {
        List<Routes> others = new ArrayList<>();

        handlers().forEach(each -> others.add(() -> each));
        assertFalse(others.isEmpty());
        graph(handlers());
        assertThrows(IllegalStateException.class, () -> new GraphRoutes(others, INTAKE));
    }
}
`,
  },
  {
    name: "GraphTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.mock.web.MockHttpServletRequest;

/** What a query is answered, what it is refused for, and what storage is asked by then. */
class GraphTest {
    private final GraphNotes notes = new GraphNotes();

    @Test
    void answersARecordWithEveryKindOfField() {
        assertEquals(
                "200 {\"data\":{\"note\":{\"slug\":\"a\",\"count\":3,\"score\":1.5,\"done\":true,"
                        + "\"at\":\"2030-01-21T09:30:00.000Z\",\"on\":\"2030-01-21\","
                        + "\"colour\":\"red\",\"about\":null,\"tags\":null,\"parent\":null,"
                        + "\"parentRecord\":null,\"__typename\":\"Note\"}}}",
                notes.query(
                        "{ note(id: \"a\") { slug count score done at on colour about tags parent"
                                + " parentRecord { slug } __typename } }"));
    }

    @Test
    void readsARecordOnceHoweverManyPointAtIt() {
        assertEquals(
                "200 {\"data\":{\"notes\":{\"items\":["
                        + "{\"slug\":\"a\",\"parentRecord\":null},"
                        + "{\"slug\":\"b\",\"parentRecord\":{\"count\":3}},"
                        + "{\"slug\":\"c\",\"parentRecord\":{\"count\":4}}],\"total\":3},"
                        + "\"x\":{\"slug\":\"a\"},\"note\":null}}",
                notes.query(
                        "{ notes(sort: { by: slug }) { items { slug parentRecord { count } }"
                                + " total } x: note(id: \"a\") { slug }"
                                + " note(id: \"z\") { slug } }"));
        assertEquals(List.of("list", "a", "b", "z"), notes.asked);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "filter: { count: { is: 4 } } | b",
                "filter: { count: { from: 4, to: 5 } } | b c",
                "filter: { slug: { contains: \"a\" } } | a",
                "filter: { score: { from: 1.5 }, slug: { is: \"c\" } } | c",
                "filter: { score: { to: 1 } } | ''",
                "filter: { done: { is: true }, on: { to: \"2030-01-21\" } }, limit: 1 | a",
                "filter: {}, sort: { by: count, descending: true } | c b a",
                "filter: null, sort: { by: count }, offset: 1, limit: 1 | b"
            })
    void narrowsAndOrdersAList(String by, String slugs) {
        String sort = by.contains("sort") ? "" : ", sort: { by: slug }";
        String items =
                slugs.isEmpty()
                        ? ""
                        : "{\"slug\":\"" + slugs.replace(" ", "\"},{\"slug\":\"") + "\"}";

        assertEquals(
                "200 {\"data\":{\"notes\":{\"items\":[" + items + "]}}}",
                notes.query("{ notes(" + by + sort + ") { items { slug } } }"));
    }

    @Test
    void putsTogetherWhatIsAskedOfOneField() {
        assertEquals(
                "200 {\"data\":{\"a\":{\"slug\":\"a\",\"count\":3,\"done\":true}}}",
                notes.query(
                        "query A { ...F ... on Query { a: note(id: \"a\") { count } } ...F"
                                + " a: note(id: \"a\") { ... { done } slug @skip(if: true) } }"
                                + " fragment F on Query { a: note(id: \"a\") { slug ...G }"
                                + " note(id: \"b\") @include(if: false) { slug } }"
                                + " fragment G on Note { slug @include(if: true) }"));
        assertEquals(List.of("a"), notes.asked);
    }

    /** An answer never says more of a value than that it is not what the schema holds it to. */
    @Test
    void refusesAValueTheSchemaHasNotAndAnswersThoseBesideIt() {
        assertEquals(
                "200 {\"data\":{\"note\":{\"slug\":\"c\",\"colour\":null}},\"errors\":["
                        + "{\"message\":\"Not answered: what is held here is not what the schema"
                        + " says this field holds.\",\"locations\":[{\"line\":1,\"column\":24}],"
                        + "\"path\":[\"note\",\"colour\"],\"extensions\":{\"error\":\"unfit\"}}]}",
                notes.query("{ note(id: \"c\") { slug colour } }"));
    }

    /** What holds a field that may not be nothing is nothing itself, and so on up. */
    @Test
    void answersNothingWhereAFieldIsMissingThatMayNotBe() {
        String alone = notes.query("{ x: __typename note(id: \"a\") { slug site } }");
        String listed = notes.query("{ notes { total items { site } } }");

        assertTrue(alone.startsWith("200 {\"data\":{\"x\":\"Query\",\"note\":null},"), alone);
        assertTrue(alone.contains("\"path\":[\"note\",\"site\"]"), alone);
        assertTrue(listed.startsWith("200 {\"data\":{\"notes\":null},"), listed);
        assertTrue(listed.contains("\"path\":[\"notes\",\"items\",0,\"site\"]"), listed);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "after: \"x\" | after",
                "filter: { count: {} } | filter.count",
                "filter: { on: { from: \"x\" } } | on.from"
            })
    void saysInAnErrorWhatTheListRefuses(String by, String path) {
        String said = notes.query("{ notes(" + by + ") { total } }");

        assertTrue(
                said.startsWith(
                        "200 {\"data\":{\"notes\":null},\"errors\":[{\"message\":\"Not answered:"
                                + " what was asked for could not be read.\""),
                said);
        assertTrue(said.contains("{\"path\":\"" + path + "\""), said);
    }

    /** The rules of a resource are its handlers' to keep, whichever way they are asked. */
    @Test
    void asksTheRulesOfTheResource() {
        Access rules =
                Access.asking("Bearer").open(Grant.SIGNED_IN, Operation.READ, Operation.LIST);
        GraphNotes closed =
                new GraphNotes(Notes.guarded(new Guard(rules, Keeping.EVERYONES, false), null));
        String refused =
                "\"errors\":[{\"message\":\"Not answered: the service could not identify who is"
                        + " asking.\"";

        for (String field :
                List.of(
                        "note(id: \"a\") { slug }",
                        "notes { total }",
                        "notes(filter: { count: {} }) { total }")) {
            String said = closed.query("{ " + field + " }");

            assertTrue(said.contains(refused), said);
        }
        assertEquals(List.of(), closed.asked);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "ID! | \"a\" | a",
                "ID! | 1 |",
                "ID = \"a\" | \"b\" | b"
            })
    void takesAVariable(String type, String sent, String slug) {
        assertEquals(
                "200 {\"data\":{\"note\":"
                        + (slug == null ? "null" : "{\"slug\":\"" + slug + "\"}")
                        + "}}",
                notes.query(
                        "query ($v: " + type + ") { note(id: $v) { slug } }", sent));
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "ID! | null",
                "ID! | 1.5",
                "ID! | true",
                "ID! | [\"a\"]",
                "ID! | 1e999",
                "Int | \"1\"",
                "Int | 1.5",
                "Int | 2147483648",
                "Float | \"1\"",
                "Boolean | 1",
                "String | 1",
                "Date | 1",
                "NoteSort | {}",
                "NoteSort | {\"by\":\"nobody\"}",
                "NoteSort | {\"by\":1}",
                "NoteSort | {\"by\":\"slug\",\"more\":1}",
                "NoteSort | {\"by\":\"slug\",\"descending\":null}",
                "NoteSort | 1",
                "NoteFilter | {\"count\":{\"is\":\"1\"}}"
            })
    void refusesAVariableThatIsNotWhatItIsDeclaredAs(String type, String sent) {
        // Used where it may stand, which each of them may under a directive of nothing.
        String uses =
                switch (type) {
                    case "ID!" -> "note(id: $v) { slug }";
                    case "Int" -> "notes(limit: $v) { total }";
                    case "String" -> "notes(after: $v) { total }";
                    case "Float" -> "notes(filter: { score: { from: $v } }) { total }";
                    case "Boolean" -> "notes(filter: { done: { is: $v } }) { total }";
                    case "Date" -> "notes(filter: { on: { from: $v } }) { total }";
                    case "NoteSort" -> "notes(sort: $v) { total }";
                    default -> "notes(filter: $v) { total }";
                };

        assertEquals(
                "422 {\"errors\":[{\"message\":\"variables: Do not fit what the query declares them"
                        + " as\",\"locations\":[{\"line\":1,\"column\":8}],\"extensions\":"
                        + "{\"error\":\"invalid\",\"issues\":[{\"path\":\"variables\","
                        + "\"message\":\"Do not fit what the query declares them as\"}]}}]}",
                notes.query("query ($v: " + type + ") { " + uses + " }", sent));
        assertEquals(List.of(), notes.asked);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "NoteSort | {\"by\":\"count\",\"descending\":true} | notes(sort: $v)",
                "NoteSort | {\"by\":\"count\"} | notes(sort: $v)",
                "NoteSort = { by: slug } | null | notes(sort: $v)",
                "NoteSortField! | \"slug\" | notes(sort: { by: $v })",
                "Boolean! | true | notes(sort: { by: slug, descending: $v })",
                "NoteFilter | {\"count\":{\"is\":3},\"slug\":null} | notes(filter: $v)",
                "Int | -0 | notes(filter: { count: { to: $v } })",
                "Float | 1e21 | notes(filter: { score: { from: $v } })",
                "String | \"\\ud83d &=%\" | notes(filter: { slug: { is: $v } })",
                "Int | 1 | notes(limit: $v)",
                "Int | null | notes(limit: $v)",
                "Int = 2 | 1 | notes(limit: $v)",
                "Boolean! | true | notes @skip(if: $v)"
            })
    void handsAVariableOn(String type, String sent, String field) {
        String said = notes.query("query ($v: " + type + ") { " + field + " { total } }", sent);

        assertTrue(said.startsWith("200 {\"data\":{"), said);
        assertTrue(!said.contains("errors"), said);
    }

    /** Half of a pair of code units is no character. An encoder would write a question mark. */
    @Test
    void looksForNoQuestionMarkWhereHalfACharacterIsSent() {
        notes.make(Asking.body("what?", null, ""));

        String listed =
                "query ($v: String) { notes(filter: { slug: { contains: $v } }) { total } }";

        assertEquals("200 {\"data\":{\"notes\":{\"total\":1}}}", notes.query(listed, "\"?\""));
        assertEquals(
                "200 {\"data\":{\"notes\":{\"total\":0}}}", notes.query(listed, "\"\\ud83d\""));
    }

    /** Found before any field is asked, so that nothing is read for a query that cannot be run. */
    @Test
    void refusesNothingWhereNothingMayNotStandBeforeItAsksForARecord() {
        for (String uses : List.of("b: note(id: $v) { slug }", "...F", "... { ...F }")) {
            String said =
                    notes.query(
                            "query ($v: ID = \"a\") { note(id: \"a\") { slug } "
                                    + uses
                                    + " ...F } fragment F on Query { c: note(id: $v) { slug } }",
                            "null");

            assertTrue(said.contains("variables: Do not fit where the query uses them"), said);
        }
        assertEquals(List.of(), notes.asked);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "[] | : A list of queries: one request is one query",
                "1 | : Must be an object that holds a query",
                "{} | query: Must be text: a GraphQL document",
                "{\"query\":\"{ __typename }\",\"variables\":[]} | variables: Must be an object: a"
                        + " value for each variable, by name",
                "{\"query\":\"{ __typename }\",\"operationName\":1} | operationName: Must be text:"
                        + " the name of an operation of the document",
                "{\"query\":\"{ __typename }\",\"b\":1,\"7\":1} | 7: Not something a request here"
                        + " has; b: Not something a request here has",
                "{\"query\":\"fragment F on Note { slug }\"} | operationName: The document has no"
                        + " operation to run",
                "{\"query\":\"query A { a } query B { a }\"} | operationName: Must name one"
                        + " operation, where the document has several",
                "{\"query\":\"query A { a }\",\"operationName\":\"B\"} | operationName: Must"
                        + " name one operation of the document, and names none or several",
                "{\"query\":\"mutation { a }\"} | query: Only a query is answered here: nothing is"
                        + " changed or followed over GraphQL"
            })
    void refusesWhatIsNoRequest(String body, String message) {
        String said = notes.body(body);
        String due = message.startsWith(": ") ? message.substring(2) : message;

        assertTrue(said.startsWith("422 {\"errors\":[{\"message\":\"" + due + "\","), said);
    }

    @Test
    void namesAFewOfManyNamesARequestHasNot() {
        StringBuilder body = new StringBuilder("{\"query\":\"{ __typename }\"");

        for (int at = 0; at < 10; at++) {
            body.append(",\"x").append(at).append("\":1");
        }

        String said = notes.body(body + "}");

        assertTrue(said.contains("x7: Not something") && !said.contains("x8: "), said);
        assertTrue(said.contains("2 more not named here"), said);
    }

    @Test
    void runsTheOperationThatIsNamed() {
        assertEquals(
                "200 {\"data\":{\"b\":\"Query\"}}",
                notes.body(
                        "{\"query\":\"query A { __typename } query B { b: __typename }\","
                                + "\"operationName\":\"B\",\"extensions\":{}}"));
    }

    @Test
    void refusesABodyAsTheRoutesDo() {
        MockHttpServletRequest form = new MockHttpServletRequest("POST", "/graphql");

        form.addHeader("Content-Type", "text/plain");
        form.setContent("{}".getBytes());

        assertTrue(notes.answer(form).startsWith("415 {\"errors\":[{\"message\":\"The body was"));
        assertTrue(notes.body("{").startsWith("400 {\"errors\":[{\"message\":\"The body is not"));
        assertTrue(
                notes.body(" ".repeat(Bodies.MAX_BYTES + 1))
                        .startsWith("413 {\"errors\":[{\"message\":\"The body is over 102400 "));
    }

    @Test
    void refusesALongDocumentBeforeItReadsIt() {
        assertTrue(notes.query("{".repeat(Graph.MAX_DOCUMENT)).startsWith("400 "));
        assertTrue(
                notes.query("{".repeat(Graph.MAX_DOCUMENT + 1))
                        .startsWith("422 {\"errors\":[{\"message\":\"query: Must be at most"));
    }

    @Test
    void asksForNoOtherRecordByAKeyThatIsTooLong() {
        String key = "k".repeat(Graph.MAX_KEY);

        notes.query("query ($v: ID!) { note(id: $v) { slug } }", "\"" + key + "\"");
        notes.query("query ($v: ID!) { note(id: $v) { slug } }", "\"" + key + "k\"");

        assertEquals(key, notes.asked.get(0));
        // A key with what ends it is no key of a note, and storage is not asked for it.
        assertTrue(notes.asked.stream().skip(1).allMatch(each -> each.equals(key + "\0")));
    }

    /** No key holds one: the driver of a database would look for some other character instead. */
    @Test
    void asksForNoRecordByAKeyWithHalfACharacter() {
        assertEquals(
                "200 {\"data\":{\"note\":null}}",
                notes.query("query ($v: ID!) { note(id: $v) { slug } }", "\"what\\ud83d\""));
        assertEquals(List.of(), notes.asked);
    }

    /**
     * A list in a record holds what was stored, and no limit counts that. So what is asked below
     * a field is found once, and not again for each record the field is asked of.
     */
    @Test
    void findsWhatIsAskedBelowAFieldOnceHoweverManyRecordsThereAre() {
        String document =
                "query ($v: Boolean!) { notes(sort: { by: slug }, limit: %d) {"
                        + " items { slug @skip(if: $v) parentRecord { count @skip(if: $v) } } } }";
        int ofTwo = notes.asksOfItsVariable(document.formatted(2));

        // The first has no parent, so two is the fewest that ask for everything.
        assertTrue(ofTwo > 1);
        assertEquals(ofTwo, notes.asksOfItsVariable(document.formatted(3)));
    }

    /** Fragments that spread one another, as many as a document has room for. */
    @Test
    void followsFragmentsToTheLastOfThem() {
        StringBuilder chain = new StringBuilder("{ ...f0 }");

        for (int at = 0; at < 240; at++) {
            chain.append(" fragment f").append(at).append(" on Query {");
            chain.append(at == 239 ? "__typename" : "...f" + (at + 1)).append("}");
        }
        assertEquals("200 {\"data\":{\"__typename\":\"Query\"}}", notes.query(chain.toString()));
    }

    /**
     * The library has no number for an exponent this long, and says the document is none. It is
     * answered as one that is none, which a caller can do nothing with either.
     */
    @Test
    void refusesANumberTheLibraryHasNone() {
        for (String number : List.of("1e99999999999", "1e-99999999999", "1e2147483649")) {
            String said =
                    notes.query("{ notes(filter: { score: { from: " + number + " } }) { total } }");

            assertTrue(said.startsWith("400 {\"errors\":[{\"message\":\"The query is not"), said);
        }
    }

    @Test
    void doesNotStartWithoutAResourceOfItsSchema() {
        assertThrows(
                IllegalStateException.class,
                () ->
                        new Graph(
                                GraphNotes.SCHEMA,
${
  isSubgraph
    ? java`                                GraphNotes.federation("Note"),
`
    : ""
}                                GraphNotes.FIELDS,
                                List.of(),
                                new Intake(headers -> Caller.NOBODY, entry -> {})));
    }

    /** The second would be asked in place of the first, under whatever rules it has. */
    @Test
    void doesNotStartWithTwoSetsOfHandlersForOneResource() {
        Intake intake = new Intake(headers -> Caller.NOBODY, entry -> {});
        Handlers<?, ?, ?> one = new Handlers<>(Notes.NOTE, new Notes.Memory(), intake);
        Handlers<?, ?, ?> other =
                new Handlers<>(Notes.NOTE.guarded(Guard.OPEN), new Notes.Memory(), intake);

${
  isSubgraph
    ? java`        overNotes(List.of(one), intake);
        assertThrows(
                IllegalStateException.class, () -> overNotes(List.of(one, other), intake));
    }

    private static Graph overNotes(List<Handlers<?, ?, ?>> handlers, Intake intake) {
        return new Graph(
                GraphNotes.SCHEMA,
                GraphNotes.federation("Note"),
                GraphNotes.FIELDS,
                handlers,
                intake);
`
    : java`        new Graph(GraphNotes.SCHEMA, GraphNotes.FIELDS, List.of(one), intake);
        assertThrows(
                IllegalStateException.class,
                () -> new Graph(GraphNotes.SCHEMA, GraphNotes.FIELDS, List.of(one, other), intake));
`
}    }
}
`,
  },
  {
    name: "GraphWalkTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;

/** What a query may ask for and no more, each as much as is let by and one over. */
class GraphWalkTest {
    private final GraphNotes notes = new GraphNotes();

    private static String parents(int many, String inside) {
        return "parentRecord { ".repeat(many) + inside + " }".repeat(many);
    }

    private static String times(int many, String each) {
        return IntStream.range(0, many)
                .mapToObj(at -> each.replace("#", Integer.toString(at)))
                .collect(Collectors.joining(" "));
    }

    private void passes(String document) {
        String said = notes.query(document);

        assertTrue(said.startsWith("200 "), said);
    }

    private void isOver(String document, String why) {
        notes.asked.clear();

        String said = notes.query(document);

        assertTrue(said.startsWith("422 {\"errors\":[{\"message\":\"query: " + why), said);
        // No place: it is the whole that is too much.
        assertTrue(!said.contains("locations"), said);
        assertEquals(List.of(), notes.asked);
    }

    @Test
    void goesSoDeep() {
        passes("{ note(id: \"c\") { " + parents(10, "slug") + " } }");
        isOver(
                "{ note(id: \"c\") { " + parents(11, "slug") + " } }",
                "Goes more than 12 fields deep");
        passes("{ " + "... { ".repeat(12) + "__typename" + " }".repeat(13));
        isOver(
                "{ " + "... { ".repeat(13) + "__typename" + " }".repeat(14),
                "Has more than 12 fragments written inside one another");
    }

    @Test
    void asksSoManyTimes() {
        passes("{ " + times(201, "a#: note(id: 1) { slug }") + " }");
        isOver("{ " + times(202, "a#: note(id: 1) { slug }") + " }", "Asks for more than 201");
        passes("{ notes(limit: 200) { items { parentRecord { slug } } } }");
        isOver(
                "{ notes(limit: 200) { items { parentRecord { slug } } } note(id: 1) { slug } }",
                "Asks for more than 201 reads, counting one for every record that points at");
        passes("{ " + times(10, "a#: notes { total }") + " }");
        isOver("{ " + times(11, "a#: notes { total }") + " }", "Asks for more than 10 lists");
    }

    @Test
    void countsAFieldForEveryRecordOfAPage() {
        // One for the list, 200 for its records, one for the items, and 200 for each field.
        passes("{ notes(limit: 200) { items { " + "slug ".repeat(48) + "} } }");
        isOver(
                "{ notes(limit: 200) { items { " + "slug ".repeat(49) + "} } }",
                "Asks for more than 10000 fields in all, counting each for every record");
        // A page of no size that is said is one of fifty, and one that cannot be read is the most.
        passes("{ notes { items { " + "slug ".repeat(190) + "} } }");
        passes("{ notes(limit: null) { items { " + "slug ".repeat(190) + "} } }");
        isOver("{ notes(limit: \"1\") { items { " + "slug ".repeat(190) + "} } }", "Asks for more");
    }

    @Test
    void readsTheSizeOfAPageFromAVariable() {
        String asks = "notes(limit: $v) { items { " + "slug ".repeat(100) + "} } }";

        assertTrue(notes.query("query ($v: Int) { " + asks, "50").startsWith("200 "));
        assertTrue(notes.query("query ($v: Int) { " + asks, "null").startsWith("200 "));
        assertTrue(notes.query("query ($v: Int) { " + asks, "-1").startsWith("200 "));
        assertTrue(notes.query("query ($v: Int) { " + asks, "200").contains("more than 10000"));
        assertTrue(notes.query("query ($v: Int) { " + asks, "\"1\"").contains("more than 10000"));
        passes("query ($v: Int) { " + asks);
        passes("query ($v: Int = 50) { " + asks);
        isOver("query ($v: Int = 200) { " + asks, "Asks for more than 10000 fields");
    }

    /** One that was walked to its end would be a number of fields of thirty figures. */
    @Test
    void stopsWhereAFragmentUnfoldsPastTheLimit() {
        String twice =
                IntStream.range(0, 99)
                        .mapToObj(
                                at ->
                                        "fragment F%d on Query { ...F%d ...F%2$d }"
                                                .formatted(at, at + 1))
                        .collect(Collectors.joining(" "));

        isOver(
                "{ ...F0 } " + twice + " fragment F99 on Query { __typename }",
                "Asks for more than 10000 fields in all");
    }

    @Test
    void countsWhatFieldsAndFragmentsAreHanded() {
        String on = " fragment F on Query { " + "__typename @skip(if: true) ".repeat(50) + "}";

        // Two for each: the directive, and the value it is given.
        passes("{ " + "...F ".repeat(100) + "}" + on);
        isOver(
                "{ " + "...F ".repeat(101) + "}" + on,
                "Hands its fields and fragments more than 10000 values and directives in all");
        isOver(
                "{ "
                        + "...F ".repeat(20)
                        + "} fragment F on Query { notes(filter: { a: ["
                        + "{} ".repeat(600)
                        + "] }) { total } }",
                "Hands its fields and fragments more than 10000 values");
    }

${
  isSubgraph
    ? java`    @Test
    void takesAnotherNameForAFieldOfQueryAndDoesNotDescribeItself() {
        passes("{ a: note(id: \"a\") { slug } b: __typename }");
        isOver(
`
    : java`    @Test
    void takesAnotherNameForAFieldOfQueryOnly() {
        passes("{ a: note(id: \"a\") { slug } b: __typename }");
        isOver(
                "{ note(id: \"a\") { a: slug } }",
                "Asks for a field below Query under another name, which only a field of Query may");
        isOver("{ notes { a: total } }", "Asks for a field below Query under another name");
        isOver(
`
}                "{ __schema { types { name } } }",
                "Asks the schema about itself, which this service does not answer");
    }

    /** The library holds each to the schema, so each is counted, and what it reads is not. */
    @Test
    void countsTheOperationsThatAreNotRun() {
        String said =
                notes.body(
                        "{\"operationName\":\"A\",\"query\":"
                                + Json.text(
                                        "query A { __typename } query B { notes { a: total } }")
                                + "}");

        assertTrue(
                said.contains(
${
  isSubgraph
    ? java`                        "or its key and __typename under two, counting the operations of the"
                                + " document that are not the one to run"),
`
    : java`                        "only a field of Query may be, counting the operations of the document that"
                                + " are not the one to run"),
`
}                said);

        String lists = times(11, "a#: notes(limit: 1) { total }");

        assertTrue(
                notes.body(
                                "{\"operationName\":\"A\",\"query\":"
                                        + Json.text(
                                                "query A { __typename } query B { " + lists + " }")
                                        + "}")
                        .startsWith("200 "));
    }
}
`,
  },
  {
    name: "GraphWritesTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import %KIT%.GraphFields.Follow;
import %KIT%.GraphFields.Write;
import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/**
 * What a mutation writes, in which order, for whom, and what is put on record of it. Each asks what
 * storage was asked and what it holds afterwards, and not only what was answered. Notes are under a
 * rule, which is another for reading them than for writing. Cards are anyone's.
 */
class GraphWritesTest {
    private static final String SCHEMA =
            """
            scalar Date

            scalar DateTime

            type Query {
              note(id: ID!): Note
            }

            type Mutation {
              createNote(input: NoteInput!): Note
              replaceNote(id: ID!, input: NoteInput!, ifMatch: String): Note
              reviseNote(id: ID!, input: NoteChanges!, ifMatch: String): Note
              deleteNote(id: ID!, ifMatch: String): Boolean
              createCard(input: NoteInput!): Card
            }

            type Note {
              slug: ID!
              count: Int!
              about: String
              tags: [String!]
              parentRecord: Note
              etag: String!
            }

            type Card {
              slug: ID!
            }

            input NoteInput {
              slug: ID!
              count: Int! = 3
              at: DateTime! = "2030-01-21T09:30:00Z"
              on: Date! = "2030-01-21"
              about: String
              tags: [String!]
              parent: ID
            }

            input NoteChanges {
              slug: ID
              count: Int
              about: String
              tags: [String!]
              parent: ID
            }
            """;

    private static final GraphFields FIELDS =
            new GraphFields(
                    Map.of("note", "Note"),
                    Map.of(),
                    Map.of(
                            "createNote", GraphFields.created("Note", Notes.NoteRoutes.class),
                            "replaceNote", GraphFields.replaced("Note", Notes.NoteRoutes.class),
                            "reviseNote", GraphFields.revised("Note", Notes.NoteRoutes.class),
                            "deleteNote", GraphFields.removed("Note", Notes.NoteRoutes.class),
                            "createCard", new Write(Operation.CREATE, "Card")),
                    Map.of("Note", "etag"),
                    Map.of("Note", Map.of("parentRecord", new Follow("parent", "Note")))${
                      isSubgraph
                        ? java`,
                    Map.of("Note", "slug")`
                        : ""
                    });

    private static final Access RULES =
            Access.asking("Bearer")
                    .open(Grant.roles("reader"), Operation.READ)
                    .open(
                            Grant.roles("writer"),
                            Operation.CREATE,
                            Operation.UPDATE,
                            Operation.REMOVE);

    private static final Caller ANN = Caller.of("ann", "reader", "writer");

    private final List<AuditEntry> entries = new ArrayList<>();

    /** What was asked of storage, in the order it was. */
    private final List<String> asked = new ArrayList<>();

    private final Notes.Memory stored = new Notes.Memory();

    /** What storage fails on, as it is in "asked", or null. */
    private String broken;

    /** How many entries there is room for. */
    private int room = Integer.MAX_VALUE;

    /** How often it was asked who is calling. */
    private int asks;

    /** Who is calling, or null where that cannot be found out. */
    private Caller caller = ANN;

    private final Graph graph = made();

    /** Notes that say what they are asked, and fail where they are told to. */
    private final class Watched implements Repository<String, Note, Input> {
        private final Repository<String, Note, Input> notes;

        Watched(Repository<String, Note, Input> notes) {
            this.notes = notes;
        }

        @Override
        public Page<Note> list(Caller caller, ListQuery<Note> query) {
            return notes.list(caller, query);
        }

        @Override
        public Optional<Note> read(Caller caller, String key) {
            storage("read " + key);
            return notes.read(caller, key);
        }

        @Override
        public Optional<Note> create(Caller caller, Input input) {
            storage("create " + input.slug());
            return notes.create(caller, input);
        }

        @Override
        public Optional<Note> revise(Caller caller, String key, Function<Note, Input> change) {
            storage("revise " + key);
            return notes.revise(caller, key, change);
        }

        @Override
        public boolean remove(Caller caller, String key, Consumer<Note> check) {
            storage("remove " + key);
            return notes.remove(caller, key, check);
        }
    }

    private Graph made() {
        Resource<String, Note, Input> ruled =
                Notes.guarded(new Guard(RULES, Keeping.EVERYONES, true), null);
        Resource<String, Note, Input> open =
                Resource.<String, Note>keyed(KeyType.TEXT, "slug", Note::slug, true)
                        .named("Card", "cards", Input.class, Notes.RULES, List.of())
                        .guarded(Guard.OPEN);
        Intake intake = new Intake(headers -> whoIsCalling(), this::put);

        make(Asking.body("a", null, ""));
        make(Asking.body("b", null, ",\"parent\":\"a\""));
        return new Graph(
                SCHEMA,
${
  isSubgraph
    ? java`                GraphNotes.federation("Note | Card"),
`
    : ""
}                FIELDS,
                List.of(
                        new Handlers<>(ruled, new Watched(stored), intake),
                        new Handlers<>(open, new Watched(new Notes.Memory(open)), intake)),
                intake);
    }

    private void make(String body) {
        Intake nobody = new Intake(headers -> Caller.NOBODY, entry -> {});

        assertEquals(
                201,
                new Handlers<>(Notes.NOTE, stored, nobody)
                        .create(request(body))
                        .getStatusCode()
                        .value());
    }

    private void storage(String what) {
        asked.add(what);
        if (what.equals(broken)) {
            throw new IllegalArgumentException("password=hunter2");
        }
    }

    private Caller whoIsCalling() throws IOException {
        asks++;
        if (caller == null) {
            throw new IOException("password=hunter2");
        }
        return caller;
    }

    private void put(AuditEntry entry) throws IOException {
        if (entries.size() == room) {
            throw new IOException("no room");
        }
        entries.add(entry);
    }

    private static MockHttpServletRequest request(String body) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/graphql");

        request.addHeader("Content-Type", Asking.JSON);
        request.setContent(body.getBytes(StandardCharsets.UTF_8));
        return request;
    }

    private String sent(String body) {
        ResponseEntity<byte[]> answer = graph.answer(request(body));

        return answer.getStatusCode().value()
                + " "
                + new String(answer.getBody(), StandardCharsets.UTF_8);
    }

    private String asks(String document) {
        return sent("{\"query\":" + Json.text(document) + "}");
    }

    /** One with a variable v, as JSON. */
    private String asks(String document, String variable) {
        return sent(
                "{\"query\":" + Json.text(document) + ",\"variables\":{\"v\":" + variable + "}}");
    }

    /** A note as it is stored, or null. */
    private Note held(String slug) {
        return stored.read(Caller.NOBODY, slug).orElse(null);
    }

    private String version(String slug) {
        return Versions.of(Json.tree(held(slug)));
    }

    /** What went on record: what was asked of which key, for whom, and its status. */
    private List<String> recorded() {
        return entries.stream()
                .map(
                        entry ->
                                entry.operation().word()
                                        + (entry.key() == null ? "" : " " + entry.key())
                                        + (entry.caller() == null
                                                ? ""
                                                : " for " + entry.caller().subject())
                                        + " "
                                        + entry.status())
                .toList();
    }

    private static String times(int many, String each) {
        return IntStream.range(0, many)
                .mapToObj(at -> each.replace("#", Integer.toString(at)))
                .collect(Collectors.joining(" "));
    }

    @Test
    void makesEveryWriteThereIs() {
        assertEquals(
                "200 {\"data\":{\"createNote\":{\"slug\":\"c\",\"count\":3,\"about\":\"x\"},"
                        + "\"replaceNote\":{\"slug\":\"b\",\"count\":4,\"about\":null},"
                        + "\"reviseNote\":{\"slug\":\"b\",\"count\":4,\"about\":\"y\"},"
                        + "\"deleteNote\":true,\"again\":null}}",
                asks(
                        "mutation { createNote(input: { slug: \"c\", about: \"x\" })"
                                + " { slug count about }"
                                + " replaceNote(id: \"b\", input: { slug: \"b\", count: 4,"
                                + " about: null }) { slug count about }"
                                + " reviseNote(id: \"b\", input: { about: \"y\" })"
                                + " { slug count about }"
                                + " deleteNote(id: \"a\") again: deleteNote(id: \"a\") }"));
        assertEquals("x", held("c").about());
        assertEquals("y", held("b").about());
        assertEquals(null, held("b").parent());
        assertEquals(null, held("a"));
        assertEquals(1, asks);
        assertEquals(
                List.of(
                        "create c for ann 201",
                        "update b for ann 200",
                        "revise b for ann 200",
                        "remove a for ann 204",
                        "remove a for ann 404"),
                recorded());
    }

    /** And what is read after a write is read again, whatever was read before it. */
    @Test
    void readsWhatIsAskedOfOneWriteBeforeTheNextIsMade() {
        String parent = "reviseNote(id: \"b\", input: { count: 4 }) { parentRecord { count } }";

        assertEquals(
                "200 {\"data\":{\"x\":{\"parentRecord\":{\"count\":3}},\"y\":{\"count\":9},"
                        + "\"z\":{\"parentRecord\":{\"count\":9}}}}",
                asks(
                        "mutation { x: "
                                + parent
                                + " y: reviseNote(id: \"a\", input: { count: 9 }) { count } z: "
                                + parent
                                + " }"));
        assertEquals(List.of("revise b", "read a", "revise a", "revise b", "read a"), asked);
        assertEquals(
                List.of(
                        "revise b for ann 200",
                        "read a for ann 200",
                        "revise a for ann 200",
                        "revise b for ann 200",
                        "read a for ann 200"),
                recorded());
    }

    @Test
    void writesSoManyTimesAndNotOnceWhereItIsMore() {
        String each = "a#: reviseNote(id: \"a\", input: { count: 1# }) { count }";

        for (String over :
                List.of(
                        "mutation { " + times(11, each) + " }",
                        "mutation { ...F "
                                + times(5, each)
                                + " } fragment F on Mutation { "
                                + times(6, each.replace("a#", "b#"))
                                + " }")) {
            String said = asks(over);

            assertTrue(
                    said.startsWith(
                            "422 {\"errors\":[{\"message\":\"query: Asks for more than 10 writes,"
                                    + " which are made one after another\""),
                    said);
        }
        assertEquals(List.of(), asked);
        assertEquals(3L, held("a").count());
        // Refused before they were begun, and on record as what was asked for.
        assertEquals(List.of("revise a for ann 422", "revise a for ann 422"), recorded());

        assertTrue(asks("mutation { " + times(10, each) + " }").startsWith("200 "));
        assertEquals(10, asked.size());
        assertEquals(19L, held("a").count());
        // Of the operation that is run.
        assertTrue(
                sent(
                                "{\"operationName\":\"A\",\"query\":"
                                        + Json.text(
                                                "mutation A { deleteNote(id: \"b\") } mutation B { "
                                                        + times(11, each)
                                                        + " }")
                                        + "}")
                        .startsWith("200 {\"data\":{\"deleteNote\":true}}"));
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "nobody | deleteNote(id: \"b\") | 401 | unauthenticated"
                        + " | the service could not identify who is asking.",
                "reader | deleteNote(id: \"b\") | 403 | forbidden"
                        + " | this is not open to whoever is asking.",
                "writer | createNote(input: { slug: \"b\", about: null }) { slug } | 409"
                        + " | conflict | it does not go with what is held now.",
                "writer | deleteNote(id: \"a\") | 409 | referenced"
                        + " | it does not go with what is held now.",
                "writer | deleteNote(id: \"b\", ifMatch: \"no\") | 412 | changed"
                        + " | the record has changed since the version that was named.",
                "writer | reviseNote(id: \"b\", input: { count: 0 }) { slug } | 422 | invalid"
                        + " | what was sent is not what this takes."
            })
    void saysWhyOneIsNotWrittenAndMakesTheOnesBesideIt(
            String role, String write, int status, String error, String why) {
        caller = role.equals("nobody") ? Caller.NOBODY : Caller.of("sam", role);

        String said =
                asks(
                        "mutation { x: createCard(input: { slug: \"x\", about: null }) { slug }"
                                + " w: "
                                + write
                                + " y: createCard(input: { slug: \"y\", about: null }) { slug } }");

        assertTrue(
                said.startsWith(
                        "200 {\"data\":{\"x\":{\"slug\":\"x\"},\"w\":null,\"y\":{\"slug\":\"y\"}},"
                                + "\"errors\":[{\"message\":\"Not written: "
                                + why
                                + "\""),
                said);
        assertTrue(said.contains("\"path\":[\"w\"],\"extensions\":{\"error\":\"" + error), said);
        // Nothing of it was written, and it is on record as it was answered.
        assertEquals(3L, held("b").count());
        assertEquals(3L, held("a").count());
        assertEquals(3, entries.size());
        assertEquals(status, entries.get(1).status());
        assertEquals(
                role.equals("nobody") ? null : "sam",
                role.equals("nobody") ? null : entries.get(1).caller().subject());
        assertEquals(
                status == 401 || status == 403 ? 2 : 3,
                asked.size());
    }

    @Test
    void makesNoWriteOnceOneHasFailedAndKeepsTheOnesBeforeIt() {
        broken = "revise b";
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        asks(
                                "mutation { x: reviseNote(id: \"a\", input: { count: 9 }) { slug }"
                                        + " y: reviseNote(id: \"b\", input: { count: 9 }) { slug }"
                                        + " z: createNote(input: { slug: \"z\", about: null })"
                                        + " { slug } deleteNote(id: \"a\") }"));
        assertEquals(List.of("revise a", "revise b"), asked);
        assertEquals(9L, held("a").count());
        assertEquals(3L, held("b").count());
        assertEquals(null, held("z"));
        // With no key for what was not made.
        assertEquals(
                List.of(
                        "revise a for ann 200",
                        "revise b for ann 500",
                        "create for ann 500",
                        "remove a for ann 500"),
                recorded());
    }

    /** A read of what a write answers is part of the request too: one that fails ends it. */
    @Test
    void makesNoWriteOnceAReadBelowOneHasFailed() {
        broken = "read a";
        assertThrows(
                IllegalArgumentException.class,
                () ->
                        asks(
                                "mutation { x: reviseNote(id: \"b\", input: { count: 4 })"
                                        + " { parentRecord { count } } deleteNote(id: \"b\") }"));
        assertEquals(List.of("revise b", "read a"), asked);
        // The one before the read stands, and the one after it was not made.
        assertEquals(4L, held("b").count());
        assertEquals(
                List.of(
                        "revise b for ann 200", "read a for ann 500", "remove b for ann 500"),
                recorded());
    }

    /** What a caller may not write takes none of the room the writes after it have. */
    @Test
    void takesNoRoomForAWriteItsCallerMayNotMake() {
        caller = Caller.of("sam", "reader");

        String said =
                asks(
                        "mutation ($v: String) { a: reviseNote(id: \"a\", input: { about: $v })"
                                + " { slug } b: createCard(input: { slug: \"x\", about: $v })"
                                + " { slug } }",
                        "\"" + "x".repeat(60_000) + "\"");

        assertTrue(said.startsWith("200 {\"data\":{\"a\":null,\"b\":{\"slug\":\"x\"}},"), said);
        assertTrue(said.contains("\"forbidden\""), said);
        assertEquals(List.of(403, 201), entries.stream().map(AuditEntry::status).toList());
    }

    /** The one that was made and could not be put on record is the last that is made. */
    @Test
    void makesNoWriteOnceOneCouldNotBePutOnRecord() {
        room = 0;
        assertThrows(
                IllegalStateException.class,
                () ->
                        asks(
                                "mutation { x: reviseNote(id: \"a\", input: { count: 9 }) { slug }"
                                        + " deleteNote(id: \"b\") }"));
        assertEquals(List.of("revise a"), asked);
    }

    @Test
    void writesNothingWhereItCannotBeFoundOutWhoIsCalling() {
        caller = null;

        String card = "createCard(input: { slug: \"x\", about: null }) { slug }";

        assertThrows(
                IllegalStateException.class,
                () -> asks("mutation { " + card + " deleteNote(id: \"b\") }"));
        assertEquals(List.of(), asked);
        assertEquals(List.of("remove b 500", "create 500"), recorded());
        assertEquals(1, asks);
        // Of a card nobody is asked.
        assertEquals(
                "200 {\"data\":{\"createCard\":{\"slug\":\"x\"}}}",
                asks("mutation { " + card + " }"));
        assertEquals(1, asks);
    }

    @Test
    void writesOverTheVersionThatIsNamedAndNoOther() {
        String write =
                "mutation ($v: String) { reviseNote(id: \"b\", input: { count: 4 }, ifMatch: $v)";
        String first = version("b");
        String read = asks("{ note(id: \"b\") { etag } }");

        assertEquals("200 {\"data\":{\"note\":{\"etag\":" + Json.text(first) + "}}}", read);

        String said = asks(write + " { etag } }", Json.text(first));
        String second = version("b");

        assertTrue(!first.equals(second));
        assertEquals("200 {\"data\":{\"reviseNote\":{\"etag\":" + Json.text(second) + "}}}", said);
        assertTrue(asks(write + " { etag } }", Json.text(first)).contains("\"changed\""));
        assertEquals(second, version("b"));
        assertEquals(
                List.of(200, 200, 412), entries.stream().map(AuditEntry::status).toList());
    }

    /** Over how long one may be it names none, and not the one it begins with. */
    @Test
    void readsNoMoreOfAVersionThanThereMayBe() {
        String write =
                "mutation ($v: String) { deleteNote(id: \"b\", ifMatch: $v) }";
        String tag = version("b");
        String most = tag + ", \"" + "x".repeat(Graph.MAX_MATCH - tag.length() - 4) + "\"";

        assertEquals(Graph.MAX_MATCH, most.length());
        for (String over :
                List.of(
                        most.replace("x\"", "xx\""),
                        tag + " ".repeat(100_000),
                        " ".repeat(100_000))) {
            long started = System.nanoTime();

            assertTrue(asks(write, Json.text(over)).contains("\"changed\""));
            assertTrue(System.nanoTime() - started < 2_000_000_000L);
        }
        assertTrue(held("b") != null);
        assertEquals("200 {\"data\":{\"deleteNote\":true}}", asks(write, Json.text(most)));
        assertEquals(null, held("b"));
    }

    /** 1e21 is the text "1e+21", which is a key as good as another. It is not what was sent. */
    @Test
    void writesNoRecordThatAKeyWasRoundedOrCutTo() {
        make(Asking.body("1e+21", null, ""));
        make(Asking.body("what\ufffd", null, ""));

        String write = "mutation ($v: ID!) { deleteNote(id: $v) }";

        assertTrue(
                asks(write, "1000000000000000000001")
                        .startsWith(
                                "422 {\"errors\":[{\"message\":\"variables: Do not fit what the"
                                        + " query declares them as\""));
        // And it is not on record that somebody asked for that one.
        assertEquals(List.of("remove for ann 422"), recorded());
        for (String key :
                List.of(
                        "\"what\\ud83d\"",
                        "\"what\\ud83d" + "x".repeat(Graph.MAX_KEY) + "\"",
                        "\"b\\u0000\"")) {
            assertEquals("200 {\"data\":{\"deleteNote\":null}}", asks(write, key));
        }
        assertEquals(
                "200 {\"data\":{\"deleteNote\":null}}",
                asks("mutation { deleteNote(id: 1000000000000000000001) }"));
        assertTrue(asked.stream().noneMatch(each -> each.contains("what")), asked.toString());
        assertTrue(held("1e+21") != null && held("what\ufffd") != null && held("b") != null);
        // One that is read as itself is a key.
        assertEquals("200 {\"data\":{\"deleteNote\":null}}", asks(write, "9007199254740991"));
        assertEquals(
                "remove 9007199254740991 for ann 404", recorded().get(recorded().size() - 1));
    }

    /** What nothing is said of is kept, and what is said to be nothing is blanked. */
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "{} | {} | x [t]",
                "{ about: $v } | {} | x [t]",
                "{ about: $v } | {\"v\":null} | null [t]",
                "{ about: null } | {} | null [t]",
                "{ tags: \"one\" } | {} | x [one]",
                "{ tags: [\"one\", $v] } | {\"v\":\"two\"} | x [one, two]",
                "{ tags: $w } | {\"w\":\"one\"} | x [one]",
                "{ tags: $w } | {\"w\":[\"a\",\"b\"]} | x [a, b]",
                "$n | {\"n\":{\"tags\":[\"c\"]}} | x [c]",
                "$n | {\"n\":{\"about\":null}} | null [t]"
            })
    void handsOnWhatWasSentAndNothingElse(String input, String variables, String due) {
        make(Asking.body("n", "x", ",\"tags\":[\"t\"]"));

        String declared =
                input.equals("$n")
                        ? "($n: NoteChanges!)"
                        : input.contains("$v")
                                ? "($v: String" + (input.contains("[") ? "!" : "") + ")"
                                : input.contains("$w") ? "($w: [String!])" : "";
        String said =
                sent(
                        "{\"query\":"
                                + Json.text(
                                        "mutation "
                                                + declared
                                                + " { reviseNote(id: \"n\", input: "
                                                + input
                                                + ") { slug } }")
                                + ",\"variables\":"
                                + variables
                                + "}");

        assertEquals("200 {\"data\":{\"reviseNote\":{\"slug\":\"n\"}}}", said);
        assertEquals(due, held("n").about() + " " + held("n").tags());
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"tags\":[null]}",
                "{\"tags\":[1]}",
                "{\"tags\":[[\"a\"]]}",
                "{\"tags\":{\"a\":1}}",
                "{\"count\":1.5}",
                "{\"nobody\":1}",
                "null"
            })
    void writesNothingOfAnInputThatIsNotTheSchemas(String input) {
        String said =
                asks(
                        "mutation ($v: NoteChanges!) { deleteNote(id: \"b\")"
                                + " reviseNote(id: \"a\", input: $v) { slug } }",
                        input);

        assertTrue(said.startsWith("422 "), said);
        assertEquals(List.of(), asked);
        assertEquals(List.of("revise a for ann 422", "remove b for ann 422"), sorted(recorded()));
    }

    /** As the schema has its fields, whose order a test's map does not say. */
    private static List<String> sorted(List<String> entries) {
        return entries.stream().sorted((a, b) -> b.compareTo(a)).toList();
    }

    /** One variable may be named in every write, and what it holds is what is sent in each. */
    @Test
    void takesNoMoreInAllTheWritesOfARequestThanOneBodyMayBe() {
        String said =
                asks(
                        "mutation ($v: String) { x: reviseNote(id: \"a\", input: { about: $v })"
                                + " { slug } y: reviseNote(id: \"b\", input: { about: $v })"
                                + " { slug } z: reviseNote(id: \"b\", input: { count: 8 })"
                                + " { slug } }",
                        "\"" + "x".repeat(60_000) + "\"");

        assertTrue(
                said.startsWith(
                        "200 {\"data\":{\"x\":{\"slug\":\"a\"},\"y\":null,\"z\":{\"slug\":\"b\"}},"
                                + "\"errors\":[{\"message\":\"Not written: what was sent is more"
                                + " than this takes.\""),
                said);
        assertEquals(60_000, held("a").about().length());
        assertEquals(null, held("b").about());
        assertEquals(8L, held("b").count());
        assertEquals(
                List.of(200, 413, 200), entries.stream().map(AuditEntry::status).toList());
    }

    /** A caller who may not write is told that, and not that what they sent is too much. */
    @Test
    void readsNoInputOfOneWhoMayNotWrite() {
        caller = Caller.of("sam", "reader");

        String said =
                asks(
                        "mutation ($v: [String!]) { reviseNote(id: \"a\", input: { tags: $v })"
                                + " { slug } }",
                        "[" + "\"x\",".repeat(25_000).replaceAll(",$", "") + "]");

        assertTrue(said.contains("\"forbidden\""), said);
        assertEquals(List.of("revise a for sam 403"), recorded());
    }

    @Test
    void countsAVersionAsAReadOfTheRecord() {
        String said =
                asks(
                        "mutation { deleteNote(id: \"b\") reviseNote(id: \"a\", input: {}) { "
                                + "etag ".repeat(200)
                                + "} }");

        assertTrue(
                said.startsWith(
                        "422 {\"errors\":[{\"message\":\"query: Asks for more than 201 reads,"
                                + " counting one for every record that points at another and one"
${
  isSubgraph
    ? java`                                + " for every etag and one for every representation\""),
`
    : java`                                + " for every etag\""),
`
}                said);
        assertEquals(List.of(), asked);
    }

    @Test
    void saysOfAMutationWhatItMayNotAsk() {
        for (Map.Entry<String, String> each :
                Map.of(
${
  isSubgraph
    ? java`                                "mutation { deleteNote(id: \"b\") reviseNote(id: \"a\", input: {})"
                                        + " { a: about b: about } }",
                                "Gives a field a name it may not have",
`
    : java`                                "mutation { deleteNote(id: \"b\") reviseNote(id: \"a\", input: {})"
                                        + " { s: slug } }",
                                "Asks for a field below Query or Mutation under another name, which"
                                        + " only a field of theirs may be",
`
}                                "subscription { deleteNote(id: \"b\") }",
                                "Only a query or a mutation is answered here: nothing is followed"
                                        + " over GraphQL",
                                "mutation { deleteNote(id: \"b\") __schema { types { name } } }",
                                // No field of Mutation, as it is one of Query.
                                "Does not fit the schema",
                                "mutation { deleteNote(id: \"b\") note(id: \"b\") { slug } }",
                                "Does not fit the schema")
                        .entrySet()) {
            String said = asks(each.getKey());

            assertTrue(
                    said.startsWith("422 {\"errors\":[{\"message\":\"query: " + each.getValue()),
                    said);
        }
        assertEquals(List.of(), asked);
        assertTrue(held("b") != null);
    }
}
`,
  },
  ...(isSubgraph ? SUBGRAPH_TEST_FILES : []),
];
