import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * The tests of what answers GraphQL, over the kit's own notes and a schema of
 * theirs. Written into every project that has a graph, so that its coverage is
 * held by what it was given and not by what somebody has yet to write.
 */
export const GRAPH_TEST_FILES: readonly KitFile[] = [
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

    static final GraphFields FIELDS =
            new GraphFields(
                    Map.of("note", "Note"),
                    Map.of("notes", "Note"),
                    Map.of("Note", Map.of("parentRecord", new Follow("parent", "Note"))));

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
        Handlers<String, Note, Input> handlers =
                new Handlers<>(
                        resource, notes, new Intake(headers -> Caller.NOBODY, entry -> {}));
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
        graph = new Graph(SCHEMA, FIELDS, List.of(handlers));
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

        new GraphRun(graph, document, text, variables, request("/graphql", ""))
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
        ResponseEntity<byte[]> answer = graph.answer(request).response(null);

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
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import java.util.stream.Stream;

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
    /** Routes of everything the schema is of, which answer with the kit's notes. */
    private static List<Routes> routes() {
        Intake intake = new Intake(headers -> Caller.NOBODY, entry -> {});

        return Stream.concat(
                        GraphServed.FIELDS.records().values().stream(),
                        GraphServed.FIELDS.lists().values().stream())
                .distinct()
                .<Routes>map(
                        type -> {
                            Handlers<?, ?, ?> handlers =
                                    new Handlers<>(named(type), new Notes.Memory(), intake);

                            return () -> handlers;
                        })
                .toList();
    }

    private static Resource<String, Note, Input> named(String type) {
        return Resource.<String, Note>keyed(KeyType.TEXT, "slug", Note::slug, true)
                .named(type, "notes", Input.class, Notes.RULES, List.of())
                .guarded(Guard.OPEN);
    }

    private static MockHttpServletResponse asked(HttpMethod method, String address)
            throws Exception {
        MockMvc service = MockMvcBuilders.standaloneSetup(new GraphRoutes(routes())).build();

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
        List<Routes> all = routes();

        assertThrows(
                IllegalStateException.class, () -> new GraphRoutes(all.subList(1, all.size())));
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

    /** As a list is: the driver of a database would look for a question mark in its place. */
    @Test
    void asksForNoOtherRecordByAKeyWithHalfACharacter() {
        assertEquals(
                "200 {\"data\":{\"note\":null}}",
                notes.query("query ($v: ID!) { note(id: $v) { slug } }", "\"what\\ud83d\""));
        assertEquals(List.of("what\ufffd"), notes.asked);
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
                () -> new Graph(GraphNotes.SCHEMA, GraphNotes.FIELDS, List.of()));
    }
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

    @Test
    void takesAnotherNameForAFieldOfQueryOnly() {
        passes("{ a: note(id: \"a\") { slug } b: __typename }");
        isOver(
                "{ note(id: \"a\") { a: slug } }",
                "Asks for a field below Query under another name, which only a field of Query may");
        isOver("{ notes { a: total } }", "Asks for a field below Query under another name");
        isOver(
                "{ __schema { types { name } } }",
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
                        "only a field of Query may be, counting the operations of the document that"
                                + " are not the one to run"),
                said);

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
];
