import type { KitFile } from "./file.js";
import { java } from "./file.js";

/** Imports of `GraphCallersTest` that only a subgraph's cases need. */
export const SUBGRAPH_CALLERS_IMPORTS = java`import java.util.Collections;
`;

/**
 * Cases of `GraphCallersTest` for a subgraph: who may read what of the records a
 * gateway asks for, and what goes on record of it. Written into that class, since
 * they are asked of the same notes under the same rules.
 */
export const SUBGRAPH_CALLERS = java`
    // ---- The records a gateway asks for --------------------------------------------------

    private static String note(String key) {
        return "{\"__typename\":\"Note\",\"slug\":" + Json.text(key) + "}";
    }

    private static String card(String key) {
        return note(key).replace("Note", "Card");
    }

    /** As a gateway asks: every record it wants in one variable, and its fields by type. */
    private static String joined(String selection, String... representations) {
        return "{\"query\":"
                + Json.text(
                        "query ($r: [_Any!]!) { _entities(representations: $r) { "
                                + selection
                                + " } }")
                + ",\"variables\":{\"r\":["
                + String.join(",", representations)
                + "]}}";
    }

    /** What a caller is told of a record is what its field tells them, and nothing is read. */
    @Test
    void holdsWhatAGatewayAsksForToTheRuleOfItsResource() {
        caller = Caller.of("cleo", "clerk");

        String byField = asked("{ note(id: \"a\") { slug } }");
        String slugs = "... on Note { slug } ... on Card { slug }";
        String joined = said(sent(joined(slugs, note("a"), card("b"))));

        assertEquals(
                "200 {\"data\":{\"_entities\":[null,{\"slug\":\"b\"}]},"
                        + byField.substring(byField.indexOf("\"errors\""))
                                .replace("\"path\":[\"note\"]", "\"path\":[\"_entities\",0]")
                                .replace("\"column\":3", "\"column\":24"),
                joined);
        assertTrue(joined.contains("{\"error\":\"forbidden\"}"), joined);
        caller = Caller.NOBODY;

        ResponseEntity<byte[]> nobody = sent(joined("... on Note { slug }", note("a")));

        assertEquals("Bearer", nobody.getHeaders().getFirst(Access.CHALLENGE));
        assertTrue(said(nobody).startsWith("200 {\"data\":{\"_entities\":[null]},"), said(nobody));
        assertTrue(said(nobody).contains("{\"error\":\"unauthenticated\"}"), said(nobody));
        assertEquals(
                List.of(
                        "notes read a for cleo 403",
                        "notes read a for cleo 403",
                        "cards read b 200",
                        "notes read a for null 401"),
                recorded());
        // Storage is not asked for what is refused.
        assertEquals(List.of("card b"), asked);
    }

    /** One that is somebody else's is nothing, and nothing is said of it: as of one not there. */
    @Test
    void tellsAGatewayNothingOfARecordThatIsNotTheCallers() {
        graph = under(THEIRS, true);

        assertEquals(
                "200 {\"data\":{\"_entities\":[null,{\"about\":\"ann\"},null]}}",
                said(sent(joined("... on Note { about }", note("b"), note("a"), note("none")))));
        assertEquals(
                List.of(
                        "notes read b for ann 404",
                        "notes read a for ann 200",
                        "notes read none for ann 404"),
                recorded());
    }

    @Test
    void readsARecordOnceHoweverItIsAskedForAndHasItOnRecordOnceUnderTheRequest() {
        String body =
                joined("... on Note { slug } ... on Card { parentRecord { slug } }", "#")
                        .replace("{ _entities(", "{ note(id: \\\"b\\\") { about } _entities(")
                        .replace("#", String.join(",", note("b"), card("c"), note("b"), card("c")));
        ResponseEntity<byte[]> answer = sent(body);

        assertEquals(
                "200 {\"data\":{\"note\":{\"about\":\"bob\"},\"_entities\":["
                        + "{\"slug\":\"b\"},{\"parentRecord\":{\"slug\":\"b\"}},"
                        + "{\"slug\":\"b\"},{\"parentRecord\":{\"slug\":\"b\"}}]}}",
                said(answer));
        assertEquals(List.of("notes read b for ann 200", "cards read c 200"), recorded());
        assertEquals(List.of("note b", "card c"), asked);
        assertEquals(1, asks);
        assertEquals(
                List.of(answer.getHeaders().getFirst(Arrival.REQUEST_ID)),
                entries.stream().map(entry -> entry.arrival().request()).distinct().toList());
    }

    /** A refusal is of the field that asked, where it stands, and of no other. */
    @Test
    void saysARefusalOfTheFieldItIsOf() {
        caller = Caller.of("cleo", "clerk");

        String said =
                said(
                        sent(
                                "{\"query\":\"query ($a: [_Any!]!, $b: [_Any!]!) {"
                                        + "\\n  a: _entities(representations: $a) { __typename }"
                                        + "\\n  b: _entities(representations: $b) { __typename }"
                                        + "\\n}\",\"variables\":{\"a\":["
                                        + card("a")
                                        + "],\"b\":["
                                        + card("b")
                                        + ","
                                        + note("a")
                                        + "]}}"));

        assertTrue(
                said.startsWith(
                        "200 {\"data\":{\"a\":[{\"__typename\":\"Card\"}],"
                                + "\"b\":[{\"__typename\":\"Card\"},null]},\"errors\":[{"),
                said);
        assertTrue(
                said.contains(
                        "\"locations\":[{\"line\":3,\"column\":3}],\"path\":[\"b\",1],"
                                + "\"extensions\":{\"error\":\"forbidden\"}}]}"),
                said);
    }

    /** Counted before anything is read. Nobody is asked where nothing that is named asks. */
    @Test
    void refusesMoreRecordsThanItReadsBeforeItReadsOne() {
        int over = GraphWalk.MAX_CALLS + 1;
        String cards = String.join(",", Collections.nCopies(over, card("a")));
        String notes = String.join(",", Collections.nCopies(over, note("a")));
        String many = "Asks for more than 201 reads";

        assertTrue(said(sent(joined("__typename", cards))).contains(many));
        assertEquals(0, asks);
        assertTrue(said(sent(joined("__typename", notes))).contains(many));
        assertEquals(1, asks);
        assertEquals(List.of(), asked);
        assertEquals(List.of("cards read a 422", "notes read a for ann 422"), recorded());
    }

    /** A read of each type it named, with the key where it named one, and no more of that one. */
    @Test
    void putsARefusedRequestOfAGatewaysOnRecordAsWhatItNamed() {
        String tooLong = "x".repeat(Graph.MAX_KEY + 9);

        for (String[] each :
                List.of(
                        new String[] {note("a"), note("a"), card("a"), card("b")},
                        new String[] {note("a"), "{\"__typename\":\"Note\",\"slug\":null}"},
                        new String[] {note(tooLong)},
                        new String[] {"{\"__typename\":\"Nobody\",\"slug\":\"a\"}", "5"})) {
            assertTrue(said(sent(joined("nobody", each))).startsWith("422 "));
        }
        assertEquals(
                List.of(
                        "notes read a for ann 422",
                        "cards read 422",
                        "notes read for ann 422",
                        "notes read " + "x".repeat(Graph.MAX_KEY) + "\0 for ann 422"),
                recorded());
        assertEquals(List.of(), asked);
    }

    /** One variable may hold a body's worth, and a document can name it hundreds of times. */
    @Test
    void readsAListOnceHoweverManyFieldsAreHandedIt() {
        int[] reads = {0};
        List<Object> sent =
                new ArrayList<>(List.of(Json.parse(note("a")), Json.parse(card("a")))) {
                    @Override
                    public java.util.stream.Stream<Object> stream() {
                        reads[0]++;
                        return super.stream();
                    }
                };
        GraphText text =
                new GraphText(
                        "query ($r: [_Any!]!) { "
                                + "_entities(representations: $r) { __typename } ".repeat(50)
                                + "}");
        Document document = GraphCheck.parsed(text).document();
        OperationDefinition run =
                document.getDefinitionsOfType(OperationDefinition.class).get(0);
        Map<String, Object> variables = Map.of("r", sent);
        GraphRepresented represented =
                new GraphRepresented(new GraphEntities(FIELDS.entities()), variables, text);

        assertEquals(
                new GraphWalk.Found(null, true),
                GraphWalk.of(FIELDS, "Note"::equals, document, run, variables, represented));
        assertEquals(
                List.of(
                        new GraphAsked("Note", Operation.READ, "a"),
                        new GraphAsked("Card", Operation.READ, "a")),
                GraphAsked.of(
                        FIELDS,
                        List.of("note", "card", "_entities"),
                        run,
                        Map.of(),
                        variables,
                        text,
                        represented));
        assertEquals(1, reads[0]);
    }

    /** A document has room to name one variable thousands of times, and for a long default. */
    @Test
    void readsAVariablesDefaultOnceHoweverOftenItIsNamed() {
        GraphText text =
                new GraphText(
                        "query ($a: _Any! = {__typename: \"Card\", slug: 7}) {"
                                + " _entities(representations: [$a, $a]) { __typename } }");
        OperationDefinition run =
                GraphCheck.parsed(text)
                        .document()
                        .getDefinitionsOfType(OperationDefinition.class)
                        .get(0);
        List<GraphEntities.Named> named =
                new GraphRepresented(new GraphEntities(FIELDS.entities()), Map.of(), text)
                        .of(
                                run.getSelectionSet()
                                        .getSelectionsOfType(graphql.language.Field.class)
                                        .get(0),
                                GraphRepresented.defaults(run))
                        .named();

        assertEquals(List.of("Card 7", "Card 7"), named.stream().map(NAMED).toList());
        // The digits of a number are text made where it is read: the same text is one reading.
        org.junit.jupiter.api.Assertions.assertSame(named.get(0).key(), named.get(1).key());
    }

    private static final java.util.function.Function<GraphEntities.Named, String> NAMED =
            each -> each.type() + " " + each.key();

    /** One in a variable's own default is a read as its caller, as one that was sent is. */
    @Test
    void asksWhoIsCallingForARecordInAVariablesDefault() {
        graph = under(THEIRS, true);

        String query =
                "query ($a: _Any! = {__typename: \"Note\", slug: \"a\"}) {"
                        + " _entities(representations: [$a, $a]) { ... on Note { about } } }";

        assertEquals(
                "200 {\"data\":{\"_entities\":[{\"about\":\"ann\"},{\"about\":\"ann\"}]}}",
                said(sent("{\"query\":" + Json.text(query) + "}")));
        assertEquals(List.of("notes read a for ann 200"), recorded());
        assertEquals(1, asks);
    }
`;

/** The tests of the classes only a subgraph has. */
export const SUBGRAPH_TEST_FILES: readonly KitFile[] = [
  {
    name: "GraphEntitiesTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Collections;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** What a gateway asks: the schema, records by their keys, and fields under names of its own. */
class GraphEntitiesTest {
    private static final String A = "{\"__typename\":\"Note\",\"slug\":\"a\"}";

    private final GraphNotes notes = new GraphNotes();

    private String entities(String selection, String representations) {
        return notes.query(
                "query ($v: [_Any!]!) { _entities(representations: $v) { " + selection + " } }",
                representations);
    }

    private static String many(int many, String each) {
        return "[" + String.join(",", Collections.nCopies(many, each)) + "]";
    }

    private void refuses(String said, String why) {
        assertTrue(said.startsWith("422 {\"errors\":[{\"message\":\"" + why), said);
        assertEquals(List.of(), notes.asked);
    }

    @Test
    void answersItsSchemaAsItIsWritten() {
        assertEquals(
                "200 {\"data\":{\"_service\":{\"__typename\":\"_Service\",\"sdl\":"
                        + Json.text(GraphNotes.SCHEMA)
                        + "}}}",
                notes.query("{ _service { __typename sdl } }"));
        assertEquals(List.of(), notes.asked);
    }

    @Test
    void answersRecordsInTheOrderTheyAreAskedForAndReadsEachOnce() {
        assertEquals(
                "200 {\"data\":{\"_entities\":[{\"slug\":\"c\"},null,{\"slug\":\"a\"},"
                        + "{\"slug\":\"c\"},null]}}",
                entities(
                        "... on Note { slug }",
                        "["
                                + A.replace("\"a\"", "\"c\"")
                                + ","
                                + A.replace("\"a\"", "\"none\"")
                                + ","
                                + A
                                + ","
                                + A.replace("\"a\"", "\"c\"")
                                + ","
                                + A.replace("\"a\"", "7.0")
                                + "]"));
        assertEquals(List.of("c", "none", "a", "7"), notes.asked);
        assertEquals("200 {\"data\":{\"_entities\":[]}}", entities("__typename", "[]"));
        // One that is no list is a list of it.
        assertEquals(
                "200 {\"data\":{\"_entities\":[{\"__typename\":\"Note\"}]}}",
                entities("__typename", A));
    }

    /** Refused whole, by where the variable is declared, and with nothing of what was sent. */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "5",
                "null",
                "[]",
                "\"Note\"",
                "{}",
                "{\"slug\":\"sent\"}",
                "{\"__typename\":\"Note\"}",
                "{\"__typename\":5,\"slug\":\"sent\"}",
                "{\"__typename\":\"sent\",\"slug\":\"sent\"}",
                "{\"__typename\":\"NotePage\",\"slug\":\"sent\"}",
                "{\"__typename\":\"Note\",\"id\":\"sent\"}",
                "{\"__typename\":\"Note\",\"slug\":\"sent\",\"more\":1}",
                "{\"__typename\":\"Note\",\"slug\":null}",
                "{\"__typename\":\"Note\",\"slug\":true}",
                "{\"__typename\":\"Note\",\"slug\":7.5}",
                "{\"__typename\":\"Note\",\"slug\":1e400}",
                // Read as the nearest number there is, whose digits are another record's key.
                "{\"__typename\":\"Note\",\"slug\":9007199254740993}",
                "{\"__typename\":\"Note\",\"slug\":[\"sent\"]}"
            })
    void refusesWhatIsNoRepresentationWithNothingOfWhatItWas(String representation) {
        String said = entities("... on Note { slug }", "[" + A + "," + representation + "]");

        refuses(said, "variables: Do not fit what the query declares them as");
        assertTrue(said.contains("\"locations\":[{\"line\":1,\"column\":8}]"), said);
        assertFalse(said.contains("sent"), said);
    }

    /** Written in the document it is held to the same, and the place is its own. */
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "[{__typename:\"Note\",slug:\"a\"}] | 200",
                "{__typename:\"Note\",slug:\"a\"} | 200",
                "[{__typename:\"Note\",slug:7}] | 200",
                "[{__typename:\"Note\",slug:-0}] | 200",
                "[] | 200",
                "[{__typename:\"Note\",slug:7.0}] | 422 1:31",
                "[{__typename:\"Note\",slug:a}] | 422 1:31",
                "[{__typename:\"Note\",slug:null}] | 422 1:31",
                "[{__typename:\"Note\",slug:$v}] | 422 1:31",
                "[{__typename:\"Note\",slug:\"a\"}, 5] | 422 1:61",
                "[{__typename:\"Card\",slug:\"a\"}] | 422 1:31",
                "null | 422 1:30"
            })
    void readsOneThatIsWrittenInTheDocument(String written, String said) {
        String document = "{ _entities(representations: " + written + ") { __typename } }";

        assertEquals(said, notes.wrong(document));
    }

    @Test
    void readsAKeyAsItIsWritten() {
        notes.query(
                "{ _entities(representations: [{__typename:\"Note\",slug:-0},"
                        + "{__typename:\"Note\",slug:9007199254740993},"
                        + "{__typename:\"Note\",slug:\"0\"}]) { __typename } }");
        assertEquals(List.of("-0", "9007199254740993", "0"), notes.asked);
    }

    @Test
    void readsOneInAVariableOfItsOwnAndADefault() {
        assertEquals(
                "200 {\"data\":{\"_entities\":[{\"slug\":\"b\"},{\"slug\":\"a\"}]}}",
                notes.query(
                        "query ($v: _Any!) { _entities(representations:"
                                + " [{__typename:\"Note\",slug:\"b\"}, $v]) {"
                                + " ... on Note { slug } } }",
                        A));
        assertEquals(
                "200 {\"data\":{\"_entities\":[{\"slug\":\"a\"}]}}",
                notes.query(
                        "query ($r: [_Any!]! = [{__typename:\"Note\",slug:\"a\"}]) {"
                                + " _entities(representations: $r) { ... on Note { slug } } }"));
        assertEquals(
                "200 {\"data\":{\"_entities\":[{\"slug\":\"a\"}]}}",
                notes.query(
                        "query ($r: _Any! = {__typename:\"Note\",slug:\"a\"}) {"
                                + " _entities(representations: [$r]) { ... on Note { slug } } }"));
    }

    /** A fragment on the records a gateway asks for is asked of each, wherever it stands. */
    @Test
    void asksAFragmentOfTheRecordsThatAreOfItsType() {
        String on = "fragment E on _Entity { __typename ... on Note { slug } } ";

        assertEquals(
                "200 {\"data\":{\"_entities\":[{\"__typename\":\"Note\",\"slug\":\"a\"}]}}",
                notes.query(
                        on
                                + "query ($v: [_Any!]!) { _entities(representations: $v) {"
                                + " ...E ... { ...E } } }",
                        "[" + A + "]"));
        assertEquals(
                "200 {\"data\":{\"note\":{\"__typename\":\"Note\",\"slug\":\"a\"}}}",
                notes.query(on + "{ note(id: \"a\") { ...E } }"));
    }

    @Test
    void countsEachRecordItIsAskedForAndWhatIsAskedOfIt() {
        assertTrue(entities("__typename", many(201, A)).startsWith("200 "));
        notes.asked.clear();
        refuses(
                entities("__typename", many(202, A)),
                "query: Asks for more than 201 reads, counting one for every record that points at"
                        + " another and one for every representation\"");
        // Whether or not any can be read.
        refuses(entities("__typename", many(202, "5")), "query: Asks for more than 201 reads");
        // And where they are the variable's own default, which nothing was sent for.
        refuses(
                notes.query(
                        "query ($r: [_Any!]! = "
                                + many(202, "{__typename:\"Note\",slug:\"a\"}")
                                + ") { _entities(representations: $r) { __typename } }"),
                "query: Asks for more than 201 reads");
        refuses(
                entities("... on Note { parentRecord { slug } }", many(101, A)),
                "query: Asks for more than 201 reads");
        // One for the field and 200 for its list, 200 for the fragment, and 200 for each field.
        assertTrue(
                entities("... on Note { " + "slug ".repeat(47) + "}", many(200, A))
                        .startsWith("200 "));
        notes.asked.clear();
        refuses(
                entities("... on Note { " + "slug ".repeat(48) + "}", many(200, A)),
                "query: Asks for more than 10000 fields in all");
        // The same of one record that is a variable's own default, named two hundred times.
        String named =
                "query ($a: _Any! = {__typename:\"Note\",slug:\"a\"}) {"
                        + " _entities(representations: ["
                        + "$a ".repeat(200)
                        + "]) { ... on Note { #} } }";

        assertTrue(notes.query(named.replace("#", "slug ".repeat(47))).startsWith("200 "));
        notes.asked.clear();
        refuses(
                notes.query(named.replace("#", "slug ".repeat(48))),
                "query: Asks for more than 10000 fields in all");
    }

    /**
     * Below no record at all there is one to count, or this would be walked to its end: of a type
     * none of them is of, and of whichever they are.
     */
    @ParameterizedTest
    @ValueSource(strings = {"Note", "_Entity"})
    void stopsWhereFragmentsUnfoldBelowNoRecord(String type) {
        // So many that it ends, in seconds, where nothing counts it: a fault is seen, and not
        // waited for.
        String twice =
                IntStream.range(0, 22)
                        .mapToObj(
                                at ->
                                        "fragment F%d on %s { ...F%d ...F%3$d }"
                                                .formatted(at, type, at + 1))
                        .collect(Collectors.joining(" "));

        refuses(
                notes.query(
                        "{ _entities(representations: []) { ...F0 } } "
                                + twice
                                + " fragment F22 on "
                                + type
                                + " { __typename }"),
                "query: Asks for more than 10000 fields in all");
    }

    private static String note(String selection) {
        return "{ note(id: \"a\") { " + selection + " } }";
    }

    /** One other name for a field, and two for the key and the type, each so long. */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "c: count",
                "count: count count",
                "... { c: count } ... on Note { c: count }",
                "a: slug b: slug k: __typename l: __typename",
                "x: slug slug y: __typename __typename x: slug",
                "p: parentRecord { c: count } count",
                "$: slug slug",
                "slug $: slug",
                "$: count"
            })
    void takesAnotherNameForAFieldOfARecord(String selection) {
        String said = notes.query(note(selection.replace("$", "n".repeat(64))));

        assertTrue(said.startsWith("200 "), said);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "a: count b: count",
                "count b: count",
                "b: count count",
                "... { a: count } ... on Note { b: count }",
                "a: slug b: slug c: slug",
                "slug a: slug b: slug",
                "a: __typename b: __typename __typename",
                "parent p: parent",
                "a: parentRecord { slug } b: parentRecord { slug }",
                "parentRecord { a: count } parentRecord { b: count }",
                "nothing { a: part b: part }",
                "$: count",
                "$: slug slug",
                "slug $: slug"
            })
    void refusesOneValueUnderMoreNamesThanItMayHave(String selection) {
        refuses(
                notes.query(note(selection.replace("$", "n".repeat(65)))),
                "query: Gives a field a name it may not have: _service, what it answers and the"
                        + " fields of a page keep their own, and a field of a record is asked for"
                        + " under one name alone, of at most 64 characters, or its key and"
                        + " __typename under two\"");
    }

    /** What is no field of a record keeps its name: the schema, a page, and a type not yet said. */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "{ s: _service { sdl } }",
                "{ _service { s: sdl } }",
                "{ notes { t: total } }",
                "{ notes { i: items { slug } } }",
                "{ _entities(representations: []) { t: __typename } }"
            })
    void refusesAnotherNameForWhatIsNoFieldOfARecord(String document) {
        refuses(notes.query(document), "query: Gives a field a name it may not have");
    }

    @Test
    void takesAFieldsOwnNameForOne() {
        assertTrue(
                notes.query("{ _service: _service { sdl: sdl } notes { total: total } }")
                        .startsWith("200 "));
        // Two questions, each with a name for the same field of the same record.
        assertEquals(
                "200 {\"data\":{\"x\":{\"a\":\"a\",\"c\":3},\"y\":{\"b\":\"a\",\"d\":3}}}",
                notes.query(
                        "{ x: note(id: \"a\") { a: slug c: count }"
                                + " y: note(id: \"a\") { b: slug d: count } }"));
    }
}
`,
  },
];
