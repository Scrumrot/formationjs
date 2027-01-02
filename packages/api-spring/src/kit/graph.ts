import type { KitFile } from "./file.js";
import { java } from "./file.js";
import { SUBGRAPH_FILES } from "./subgraph.js";

/**
 * What answers GraphQL, for a project that has it: written by `emitSpringGraph`
 * and not with the rest of the kit, since it needs a library no other project
 * has. None of it is worked out from a schema. What is, is `GraphServed`, and
 * the schema's own text.
 *
 * In the kit's package, because it asks the handlers, and how they are asked
 * without a request of their own is no more than the kit's to know.
 *
 * A subgraph is the same classes with what a gateway asks for written into
 * them, and the classes of `SUBGRAPH_FILES` besides. Written in here and not
 * left for the service to find out as it runs: a graph that is no subgraph has
 * then nothing in it that reads records by a list of keys, and its files are
 * what they were before there were subgraphs.
 */
export const graphFiles = (isSubgraph: boolean): readonly KitFile[] => [
  {
    name: "Graph",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.http.ResponseEntity;

import graphql.language.Document;
import graphql.language.OperationDefinition;
import graphql.schema.GraphQLFieldDefinition;
import graphql.schema.GraphQLObjectType;
import graphql.schema.GraphQLSchema;

/**
 * What {@code POST /graphql} answers. Every field that reads or writes storage asks a resource's
 * handlers, the ones its routes ask: who may do what, which records are a caller's, what a record
 * may hold and which version a write goes over are decided there, once, for both.
 *
 * <p>In order: the body, as the routes read one; the request's shape; the document's length, and
 * then its syntax; which operation; what it would cost; who is calling, where anything it reaches
 * asks; whether it is over what one may cost; whether it fits the schema; whether its variables fit
 * what they are declared as, and where they are used; and then the fields. Storage is asked for
 * nothing before the last, and nothing a request can say is left for the last to find wrong: a
 * mutation that is refused whole wrote nothing.
 *
 * <p>Who is calling is asked before the request is refused for what it asks, because the refusal is
 * put on record as theirs. It is once for a request, whatever is in it: as often as any route asks.
 * A body that never came to ask for anything is refused with nobody asked and nothing on record.
 *
 * <p>It answers a query, and a mutation where the schema has one: where a resource it is of can be
 * written. Nothing is followed. It does not describe itself either, and what it says of a query
 * that does not fit the schema is where, and never which names would have.
${
  isSubgraph
    ? java` *
 * <p>It is a subgraph: a gateway joins its schema to those of other services, and asks here for the
 * records of this one by their keys. Each of those is a read, asked of the handler its route asks,
 * as whoever is calling. What it says of itself is its schema's text, and to anybody: a gateway has
 * to read it, and there is nothing in it but what a client of the service is told.
`
    : ""
} */
final class Graph {
    /** How long a document may be, in the units JavaScript counts text in. */
    static final int MAX_DOCUMENT = 8_000;

    /**
     * The longest key a record is asked for by. One over this names nothing. A key comes in a body
     * here, and one variable may be the key of every field a request names, each of which is put on
     * record with it: this is what keeps one request from putting megabytes there.
     */
    static final int MAX_KEY = 1_024;

    /**
     * How long the version a write is held to may be. A route is handed one in a header, which a
     * server takes only so much of, and here it comes in a body: one of a hundred thousand spaces
     * would be read by a pattern that looks for a version in it. One over this names none, and
     * nothing is written.
     */
    static final int MAX_MATCH = 1_024;

    /**
     * How many names a request does not have are said back to it, and after that only how many more
     * there were: an answer is then little longer than what was sent.
     */
    private static final int NAMED_BACK = 8;

    /**
     * A name JavaScript lists as a number. Made once: a body may hold ten thousand names, and a
     * sort asks this of each of them many times.
     */
    private static final Pattern INDEX = Pattern.compile("0|[1-9][0-9]{0,9}");

    /** What a request may say, and one thing more that clients send and nothing here reads. */
    private static final Set<String> SAID =
            Set.of("query", "variables", "operationName", "extensions");

    private static final String NOT_SAID_JSON =
            "The body was not read: the request's Content-Type does not say it is one this takes."
                    + " Send the query as JSON, with Content-Type: application/json.";

    /** What a query answers changes with who asks and with every write: no cache keeps it. */
    private static final Map<String, String> HEADERS = Map.of("Cache-Control", "no-store");

    private final GraphCheck check;
${
  isSubgraph
    ? java`    private final GraphEntities entities;
    private final String sdl;
`
    : ""
}    private final GraphFields fields;
    private final Intake intake;
    private final Map<String, Handlers<?, ?, ?>> handlers = new HashMap<>();

    /** Whether anything asked here is put on record, and so whether a request has an id. */
    private final boolean records;

    /**
     * Over the handlers of the resources the schema is of. One that is missing stops the service
     * from starting, and is not a failure of the first query that comes to it.
${
  isSubgraph
    ? java`     *
     * @param federation what the specification of a subgraph defines, read after the schema to
     *     build the one that runs, and not sent to a gateway, which has these of its own
`
    : ""
}     */
    Graph(
${
  isSubgraph
    ? java`            String schema,
            String federation,
            GraphFields fields,
            List<Handlers<?, ?, ?>> all,
            Intake intake) {
        this.entities = new GraphEntities(fields.entities());
        this.check = new GraphCheck(schema + "\n" + federation, entities);
        this.sdl = schema;
`
    : java`            String schema, GraphFields fields, List<Handlers<?, ?, ?>> all, Intake intake) {
        this.check = new GraphCheck(schema);
`
}        this.fields = fields;
        this.intake = intake;
        // One set of handlers for a resource. A second would be asked in place of the first, and
        // under its rules, which may be none.
        all.forEach(
                each -> {
                    if (handlers.put(each.name(), each) != null) {
                        throw new IllegalStateException(
                                "The GraphQL schema has "
                                        + each.name()
                                        + ", and more than one set of routes serves it.");
                    }
                });
        fields.types()
                .filter(type -> !handlers.containsKey(type))
                .findFirst()
                .ifPresent(
                        type -> {
                            throw new IllegalStateException(
                                    "The GraphQL schema has " + type + ", and no routes serve it.");
                        });
        // A write is always put on record, and a read where the resource says so.
        this.records =
                !fields.writes().isEmpty()
                        || fields.types()
                                .anyMatch(type -> handlers.get(type).records(Operation.READ));
    }

    GraphQLSchema schema() {
        return check.schema();
    }

    /** The type whose fields an operation asks for. */
    GraphQLObjectType rootOf(OperationDefinition operation) {
        return check.rootOf(operation);
    }

    GraphFields fields() {
        return fields;
    }

    Map<String, Handlers<?, ?, ?>> handlers() {
        return handlers;
    }
${
  isSubgraph
    ? java`
    /** The schema as it was written, and nothing that was read after it. */
    String sdl() {
        return sdl;
    }
`
    : ""
}
    /** One query, the values of its variables, and which operation of the document to run. */
    private record Sent(String query, Map<String, Object> variables, String operation) {}

    /** The answer to send, which names the request where what is asked here is put on record. */
    ResponseEntity<byte[]> answer(HttpServletRequest request) {
        Arrival arrival = records ? Intake.arrived(request) : null;
        Answer answer;

        try {
            answer = answered(request, arrival);
        } catch (Refused refused) {
            answer = refused.answer();
        }
        return answer.response(arrival == null ? null : arrival.request());
    }

    private Answer answered(HttpServletRequest request, Arrival arrival) {
        Sent sent = sent(body(request));
        GraphText text = new GraphText(sent.query());
        GraphCheck.Parsed parsed = GraphCheck.parsed(text);

        if (parsed.brokenAt() >= 0) {
            throw refused(
                    400,
                    "The query is not a GraphQL document.",
                    Answer.MALFORMED.body(),
                    List.of(text.place(parsed.brokenAt())));
        }

        Document document = parsed.document();
        OperationDefinition run = operation(document, sent.operation());
${
  isSubgraph
    ? java`        GraphRepresented represented =
                new GraphRepresented(entities, sent.variables(), text);
        GraphWalk.Found found =
                GraphWalk.of(
                        fields, this::asks, document, run, sent.variables(), represented);
`
    : java`        GraphWalk.Found found =
                GraphWalk.of(fields, this::asks, document, run, sent.variables());
`
}        List<GraphAsked> asked =
                GraphAsked.of(
                        fields,
                        check.rootOf(run).getFieldDefinitions().stream()
                                .map(GraphQLFieldDefinition::getName)
                                .toList(),
                        run,
                        GraphWalk.fragments(document),
                        sent.variables(),
                        text${
                          isSubgraph
                            ? java`,
                        represented`
                            : ""
                        });
        // Of what it names as well: the count stops at a limit, and a request that is refused there
        // is on record as theirs all the same.
        Caller caller =
                found.asks() || asked.stream().anyMatch(each -> asks(each.type()))
                        ? caller(request, arrival, asked)
                        : Caller.NOBODY;
        Intake.By by = new Intake.By(caller, arrival);
        GraphRun ready;

        try {
            if (found.over() != null) {
                throw invalid(List.of(new Issue("query", found.over())), null);
            }
            fits(document, text);
            ready = ready(document, text, run, sent.variables(), by);
        } catch (Refused refused) {
            // On record first, and then answered.
            record(asked, by, refused.answer().status());
            throw refused;
        }

        Map<String, Object> body = ready.answer(run);

        return new Answer(200, body, headers(ready.challenge()));
    }

    private boolean asks(String type) {
        return handlers.get(type).asks();
    }

    /**
     * Who sent the request. Where that could not be found out the request fails, as a route's does,
     * and is on record first: as the 500 it is answered with, by nobody named.
     */
    private Caller caller(
            HttpServletRequest request, Arrival arrival, List<GraphAsked> asked) {
        try {
            return intake.whoSent(request);
        } catch (RuntimeException failed) {
            try {
                record(asked, new Intake.By(null, arrival), 500);
            } catch (RuntimeException unkept) {
                failed.addSuppressed(unkept);
            }
            throw failed;
        }
    }

    /** What a request asked for and no handler was asked, as the handler would have put it. */
    private void record(List<GraphAsked> asked, Intake.By by, int status) {
        asked.forEach(
                each ->
                        handlers.get(each.type())
                                .unasked(each.operation(), each.key(), by, status));
    }

    /** With what to come back with, where a handler could not tell who was asking. */
    private static Map<String, String> headers(String challenge) {
        if (challenge == null) {
            return HEADERS;
        }

        Map<String, String> headers = new LinkedHashMap<>(HEADERS);

        headers.put(Access.CHALLENGE, challenge);
        return headers;
    }

    /** Refuses a document that does not fit the schema, with every place it does not. */
    private void fits(Document document, GraphText text) {
        List<Integer> unfit = check.unfit(document, text);

        if (unfit != null || text.isDeep()) {
            throw invalid(
                    List.of(new Issue("query", "Does not fit the schema")),
                    unfit == null ? null : unfit.stream().map(text::place).toList());
        }
    }

    /** A run with everything it will be handed read, so that none of it is left to find wrong. */
    private GraphRun ready(
            Document document,
            GraphText text,
            OperationDefinition run,
            Map<String, Object> sent,
            Intake.By by) {
        Map<String, Object> variables;

        try {
            variables =
                    new GraphValues(text, true)
                            .variables(schema(), run.getVariableDefinitions(), sent);
        } catch (GraphValues.Unfit unfit) {
            throw unfit("Do not fit what the query declares them as", unfit, text);
        }

        GraphRun ready = new GraphRun(this, document, text, variables, by);

        try {
            ready.read(run);
        } catch (GraphValues.Unfit unfit) {
            throw unfit("Do not fit where the query uses them", unfit, text);
        }
        return ready;
    }

    private static Refused unfit(String message, GraphValues.Unfit unfit, GraphText text) {
        int at = text.offset(unfit.node().getSourceLocation());

        return invalid(List.of(new Issue("variables", message)), List.of(text.place(at)));
    }

    /** The body, read as the routes read one and refused as they refuse one, in a query's words. */
    private static Object body(HttpServletRequest request) {
        try {
            return Bodies.read(request);
        } catch (Refused refused) {
            int status = refused.answer().status();
            Object said = refused.answer().body();

            throw switch (status) {
                case 408 ->
                        refused(
                                status,
                                "The body had not arrived when the request ran out of time.",
                                said,
                                null);
                case 413 ->
                        refused(
                                status,
                                "The body is over " + Bodies.MAX_BYTES + " bytes.",
                                said,
                                null);
                case 415 ->
                        refused(
                                status,
                                NOT_SAID_JSON,
                                Answer.refusal(
                                                status,
                                                "unsupported_media_type",
                                                "message",
                                                NOT_SAID_JSON)
                                        .body(),
                                null);
                default -> refused(status, "The body is not JSON.", said, null);
            };
        }
    }

    /**
     * A body as a request. A list is refused, which is how several queries are sent as one: each
     * would be held to the limits alone, and together they are what the limits are there to stop. A
     * name a request does not have is refused too: {@code variable} for {@code variables} would run
     * the query with none.
     */
    private static Sent sent(Object body) {
        if (!(body instanceof Map<?, ?> said)) {
            String why =
                    body instanceof List<?>
                            ? "A list of queries: one request is one query"
                            : "Must be an object that holds a query";

            throw invalid(List.of(new Issue("", why)), null);
        }

        List<Issue> issues = new ArrayList<>(unknown(said));
        Map<String, Object> variables = new LinkedHashMap<>();

        if (!(said.get("query") instanceof String query)) {
            issues.add(new Issue("query", "Must be text: a GraphQL document"));
        } else if (query.length() > MAX_DOCUMENT) {
            issues.add(new Issue("query", "Must be at most " + MAX_DOCUMENT + " characters"));
        }
        if (said.get("variables") instanceof Map<?, ?> given) {
            given.forEach((name, value) -> variables.put(name.toString(), value));
        } else if (said.get("variables") != null) {
            issues.add(
                    new Issue(
                            "variables", "Must be an object: a value for each variable, by name"));
        }
        if (said.get("operationName") != null && !(said.get("operationName") instanceof String)) {
            issues.add(
                    new Issue(
                            "operationName",
                            "Must be text: the name of an operation of the document"));
        }
        if (!issues.isEmpty()) {
            throw invalid(issues, null);
        }
        return new Sent(
                (String) said.get("query"), variables, (String) said.get("operationName"));
    }

    private static List<Issue> unknown(Map<?, ?> said) {
        List<String> unknown =
                said.keySet().stream()
                        .map(Object::toString)
                        .filter(name -> !SAID.contains(name))
                        .sorted((one, other) -> Long.compare(listed(one), listed(other)))
                        .toList();
        List<Issue> issues = new ArrayList<>();

        unknown.stream()
                .limit(NAMED_BACK)
                .map(name -> new Issue(name, "Not something a request here has"))
                .forEach(issues::add);
        if (unknown.size() > NAMED_BACK) {
            issues.add(
                    new Issue(
                            "",
                            (unknown.size() - NAMED_BACK)
                                    + " more not named here: only the first "
                                    + NAMED_BACK
                                    + " names a request does not have are listed"));
        }
        return issues;
    }

    /**
     * Where a name stands among an object's as JavaScript lists them: one written as a whole number
     * first, by that number, and then the rest as they were sent.
     */
    private static long listed(String name) {
        boolean isIndex = INDEX.matcher(name).matches() && Long.parseLong(name) < 0xffffffffL;

        return isIndex ? Long.parseLong(name) : Long.MAX_VALUE;
    }

    /** The one operation a request runs: the one it names, or the only one the document has. */
    private OperationDefinition operation(Document document, String name) {
        List<OperationDefinition> all = GraphWalk.operations(document);
        List<OperationDefinition> named =
                all.stream().filter(each -> name == null || name.equals(each.getName())).toList();

        if (named.size() != 1) {
            throw invalid(List.of(new Issue("operationName", unnamed(all, name))), null);
        }
        // The schema has no type for an operation that nothing here answers.
        if (check.rootOf(named.get(0)) == null) {
            throw invalid(
                    List.of(
                            new Issue(
                                    "query",
                                    fields.writes().isEmpty()
                                            ? "Only a query is answered here: nothing is changed"
                                                    + " or followed over GraphQL"
                                            : "Only a query or a mutation is answered here:"
                                                    + " nothing is followed over GraphQL")),
                    null);
        }
        return named.get(0);
    }

    private static String unnamed(List<OperationDefinition> all, String name) {
        if (all.isEmpty()) {
            return "The document has no operation to run";
        }
        return name == null
                ? "Must name one operation, where the document has several"
                : "Must name one operation of the document, and names none or several";
    }

    /** A request that could not be read as one this answers: 422 and its issues. */
    private static Refused invalid(List<Issue> issues, List<Map<String, Object>> places) {
        List<String> said =
                issues.stream()
                        .map(
                                issue ->
                                        issue.path().isEmpty()
                                                ? issue.message()
                                                : issue.path() + ": " + issue.message())
                        .toList();

        return refused(422, String.join("; ", said), Answer.invalid(issues).body(), places);
    }

    /** One error, with the words a route answers the same refusal with. */
    private static Refused refused(
            int status, String message, Object extensions, List<Map<String, Object>> places) {
        Map<String, Object> error = new LinkedHashMap<>();

        error.put("message", message);
        if (places != null) {
            error.put("locations", places);
        }
        error.put("extensions", extensions);
        return new Refused(new Answer(status, Map.of("errors", List.of(error)), HEADERS));
    }
}
`,
  },
  {
    name: "GraphText",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import graphql.language.IntValue;
import graphql.language.SourceLocation;

/**
 * The text of a GraphQL document, as the marks it is made of.
 *
 * <p>The library parses a document. This reads it first, for three things the library does not do:
 * it cuts out what is nested deeper than anything here should follow, it finds the character that
 * is wrong where the library says only which mark, and it says a place in the lines and columns
 * every formation service counts in.
 */
final class GraphText {
    /**
     * How many brackets inside one another are handed to the library. It reads a document and
     * checks it some calls deeper for each, and a thread has only so much stack. No query that is
     * run is near it: one goes {@link GraphWalk#MAX_DEPTH} fields deep, each with as many fragments
     * written inside one another around it, which is fewer brackets than this.
     */
    static final int MAX_NESTING = 200;

    /** A mark: its kind, which for a bracket is the bracket, and where it starts and ends. */
    record Mark(char kind, int start, int end) {}

    /** Text that stops being GraphQL at a character. */
    private static final class Broken extends RuntimeException {
        private static final long serialVersionUID = 1L;

        private final int at;

        Broken(int at) {
            super("broken", null, false, false);
            this.at = at;
        }
    }

    static final char NAME = 'a';
    static final char NUMBER = '0';
    static final char TEXT = '"';
    private static final String SIGNS = "!$&():=@[]{|}";

    private final String text;
    private final List<Mark> marks = new ArrayList<>();
    /** Where each line starts for the library, and where each character does, which it counts. */
    private final List<Integer> lines = new ArrayList<>(List.of(0));

    private final int[] characters;
    private final Map<Integer, Integer> described = new HashMap<>();
    private final int brokenAt;
    private final String readable;
    private boolean deep;

    GraphText(String text) {
        this.text = text;

        int broken = marked();
        GraphGrammar grammar = new GraphGrammar(text, marks);

        // The first thing wrong, of a character and of what the marks before it say.
        if (grammar.wrong() >= 0 && grammar.wrong() < marks.size()) {
            this.brokenAt = marks.get(grammar.wrong()).start();
        } else {
            this.brokenAt = broken < 0 && grammar.wrong() >= 0 ? text.length() : broken;
        }
        this.readable = brokenAt < 0 ? cut(grammar.descriptions()) : "";
        this.characters = new int[readable.codePointCount(0, readable.length()) + 1];
        for (int at = 0, many = 0; at < readable.length(); many++) {
            characters[many] = at;
            if (readable.charAt(at) == '\n') {
                lines.add(many + 1);
            }
            at += Character.charCount(readable.codePointAt(at));
        }
        characters[characters.length - 1] = readable.length();
    }

    /** The document for the library: with nothing in it nested too deep, and no description. */
    String readable() {
        return readable;
    }

    /** Whether something was cut out of it. */
    boolean isDeep() {
        return deep;
    }

    /** Where it stops being a document, or -1 where that is the library's to say. */
    int brokenAt() {
        return brokenAt;
    }

    /** A place of the library's, which counts characters and only some line breaks. */
    int offset(SourceLocation place) {
        int line = lines.get(Math.max(0, Math.min(place.getLine(), lines.size()) - 1));
        int ahead = Math.max(0, place.getColumn() - 1);

        return characters[Math.min(line + ahead, characters.length - 1)];
    }

    /** A whole number as it is written. The library has no minus zero, which names no record. */
    String said(IntValue number) {
        boolean signed =
                number.getValue().signum() == 0
                        && number.getSourceLocation() != null
                        && text.startsWith("-", offset(number.getSourceLocation()));

        return (signed ? "-" : "") + number.getValue();
    }

    /** A place as an answer says it: lines and columns from one, a column in UTF-16 units. */
    Map<String, Object> place(int of) {
        // What is described starts with its description.
        int offset = described.getOrDefault(of, of);
        int line = 1;
        int start = 0;
        Map<String, Object> place = new LinkedHashMap<>();

        for (int at = 0; at < offset; at++) {
            char unit = text.charAt(at);

            if (unit == '\n' || unit == '\r') {
                // The two together are one break, told at the second.
                if (unit == '\n' || at + 1 == text.length() || text.charAt(at + 1) != '\n') {
                    line++;
                }
                start = at + 1;
            }
        }
        place.put("line", line);
        place.put("column", offset - start + 1);
        return place;
    }

    /** Where the mark starts that is so many after the one at a place, or before it. */
    int after(int offset, int many) {
        int found =
                Collections.binarySearch(
                        marks,
                        new Mark(' ', offset, offset),
                        Comparator.comparingInt(Mark::start));
        int at = (found < 0 ? -found - 1 : found) + many;

        return at < 0 ? 0 : at < marks.size() ? marks.get(at).start() : text.length();
    }

    /** Where the first name is, from a place on. */
    int named(int offset) {
        return marks.stream()
                .filter(mark -> mark.kind() == NAME && mark.start() >= offset)
                .findFirst()
                .map(Mark::start)
                .orElse(offset);
    }

    /** Reads the marks up to one that is wrong, and says where that is, or -1. */
    private int marked() {
        try {
            for (int at = next(0); at < text.length(); ) {
                Mark mark = mark(at);

                marks.add(mark);
                at = next(mark.end());
            }
            return -1;
        } catch (Broken broken) {
            return broken.at;
        }
    }

    /** Where the next mark starts: past blanks, commas and comments. */
    private int next(int from) {
        int at = from;

        while (at < text.length()) {
            char unit = text.charAt(at);

            if (unit == '#') {
                while (at < text.length() && !isBreak(text.charAt(at)) && width(at) > 0) {
                    at += width(at);
                }
            } else if (isBreak(unit) || " \t,\ufeff".indexOf(unit) >= 0) {
                at++;
            } else {
                return at;
            }
        }
        return at;
    }

    private Mark mark(int at) {
        char first = text.charAt(at);

        if (SIGNS.indexOf(first) >= 0) {
            return new Mark(first, at, at + 1);
        }
        if (text.startsWith("...", at)) {
            return new Mark('.', at, at + 3);
        }
        if (isLetter(first)) {
            int end = at;

            while (isLetter(unit(end)) || isDigit(unit(end))) {
                end++;
            }
            return new Mark(NAME, at, end);
        }
        if (first == '-' || isDigit(first)) {
            return new Mark(NUMBER, at, number(at));
        }
        if (text.startsWith("\"\"\"", at)) {
            return new Mark(TEXT, at, block(at + 3));
        }
        if (first == '"') {
            return new Mark(TEXT, at, line(at + 1));
        }
        throw new Broken(at);
    }

    /** A character, or U+0000 past the end, which no mark has in it. */
    private char unit(int at) {
        return at < text.length() ? text.charAt(at) : '\0';
    }

    private int number(int start) {
        int at = unit(start) == '-' ? start + 1 : start;

        if (unit(at) == '0') {
            at++;
            if (isDigit(unit(at))) {
                throw new Broken(at);
            }
        } else {
            at = digits(at);
        }
        if (unit(at) == '.') {
            at = digits(at + 1);
        }
        if (unit(at) == 'e' || unit(at) == 'E') {
            at++;
            at = digits(unit(at) == '+' || unit(at) == '-' ? at + 1 : at);
        }
        // A number runs into nothing: 1a is no mark, and neither is 1.2.3.
        if (unit(at) == '.' || isLetter(unit(at))) {
            throw new Broken(at);
        }
        return at;
    }

    private int digits(int from) {
        int at = from;

        while (isDigit(unit(at))) {
            at++;
        }
        if (at == from) {
            throw new Broken(at);
        }
        return at;
    }

    /** Text between one pair of quotes, which ends on the line it began on. */
    private int line(int from) {
        int at = from;

        while (at < text.length() && !isBreak(text.charAt(at))) {
            char unit = text.charAt(at);

            if (unit == '"') {
                return at + 1;
            }

            int width = unit == '\\' ? escape(at) : width(at);

            if (width == 0) {
                throw new Broken(at);
            }
            at += width;
        }
        throw new Broken(at);
    }

    private int block(int from) {
        int at = from;

        while (at < text.length()) {
            if (text.startsWith("\"\"\"", at)) {
                return at + 3;
            }

            int width = text.startsWith("\\\"\"\"", at) ? 4 : width(at);

            if (width == 0) {
                throw new Broken(at);
            }
            at += width;
        }
        throw new Broken(at);
    }

    /** How long a backslash and what it escapes is, or 0 where it escapes nothing. */
    private int escape(int at) {
        if (unit(at + 1) != 'u') {
            return "\"\\/bfnrt".indexOf(unit(at + 1)) >= 0 && at + 1 < text.length() ? 2 : 0;
        }
        if (unit(at + 2) == '{') {
            int end = text.indexOf('}', at);
            int point = end < 0 || end - at > 11 ? -1 : hex(at + 3, end);

            return isCharacter(point) ? end + 1 - at : 0;
        }

        int point = hex(at + 2, at + 6);

        if (point >= Character.MIN_HIGH_SURROGATE && point <= Character.MAX_HIGH_SURROGATE) {
            int low = text.startsWith("\\u", at + 6) ? hex(at + 8, at + 12) : -1;

            return low >= Character.MIN_LOW_SURROGATE && low <= Character.MAX_LOW_SURROGATE
                    ? 12
                    : 0;
        }
        return isCharacter(point) ? 6 : 0;
    }

    private int hex(int from, int to) {
        int read = 0;

        for (int at = from; at < to; at++) {
            int digit = unit(at) < 0x80 ? Character.digit(unit(at), 16) : -1;

            if (digit < 0) {
                return -1;
            }
            read = read * 16 + digit;
        }
        return from < to ? read : -1;
    }

    private static boolean isCharacter(int point) {
        return point >= 0 && point <= Character.MAX_CODE_POINT && !Texts.isHalf(point);
    }

    /** How many units the character at a place is, or 0 for half of a pair. */
    private int width(int at) {
        int point = text.codePointAt(at);

        return Texts.isHalf(point) ? 0 : Character.charCount(point);
    }

    private static boolean isBreak(char unit) {
        return unit == '\n' || unit == '\r';
    }

    private static boolean isDigit(char unit) {
        return unit >= '0' && unit <= '9';
    }

    private static boolean isLetter(char unit) {
        return (unit >= 'a' && unit <= 'z') || (unit >= 'A' && unit <= 'Z') || unit == '_';
    }

    /**
     * The text with what is inside more than {@link #MAX_NESTING} brackets taken out, and every
     * other character where it was. What is left is a document where the whole was one: a name
     * stands in a list and in a selection for what went, and an argument in an argument's place.
     * An object of values may have nothing in it.
     * The descriptions go too, which the library does not take.
     */
    private String cut(List<Integer> descriptions) {
        StringBuilder out = new StringBuilder(text);
        int nested = 0;
        int arguments = 0;
        int opened = 0;

        for (int at = 0; at < marks.size(); at++) {
            char kind = marks.get(at).kind();

            if ("([{".indexOf(kind) >= 0) {
                nested++;
                arguments = kind == '(' && arguments == 0 ? nested : arguments;
                opened = nested == MAX_NESTING + 1 ? at : opened;
            } else if (")]}".indexOf(kind) >= 0) {
                if (nested == MAX_NESTING + 1) {
                    boolean isObject = marks.get(opened).kind() == '{' && arguments > 0;

                    blank(out, opened, at, isObject ? "" : left(opened, at));
                }
                arguments = nested == arguments ? 0 : arguments;
                nested = Math.max(0, nested - 1);
            }
        }
        if (nested > MAX_NESTING) {
            // Never closed: what is left is not closed either, and so no document.
            blank(out, opened, marks.size(), "");
        }
        for (int mark : descriptions) {
            Mark said = marks.get(mark);

            described.put(marks.get(mark + 1).start(), said.start());
            out.replace(said.start(), said.end(), " ".repeat(said.end() - said.start()));
        }
        return out.toString();
    }

    /** What stands for what was between two brackets. Of a list of a type, the type. */
    private String left(int opened, int closed) {
        if (marks.get(opened).kind() == '(') {
            return "a:1";
        }
        for (int at = opened + 1; at < closed; at++) {
            if (marks.get(at).kind() == NAME) {
                return text.substring(marks.get(at).start(), marks.get(at).end());
            }
        }
        return "a";
    }

    /** Takes out what is between two marks, where there is anything, and leaves this for it. */
    private void blank(StringBuilder out, int opened, int closed, String left) {
        int from = marks.get(opened).end();
        int to = closed < marks.size() ? marks.get(closed).start() : out.length();

        if (closed - opened > 1 && to - from >= left.length()) {
            deep = true;
            out.replace(from, to, left + " ".repeat(to - from - left.length()));
        }
    }
}
`,
  },
  {
    name: "GraphGrammar",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.List;

/**
 * Which mark of a document is the first that cannot stand where it does.
 *
 * <p>The library says so too, and where it reads a few marks to choose between two rules it says
 * the first of them: three dots, for whatever is wrong after them. This reads an operation and a
 * fragment one mark at a time, as the language's own grammar is written. It also finds the
 * descriptions the language has had before them since 2025, which the library takes for a fault.
 *
 * <p>What it finds nothing wrong with is still the library's to read. Definitions of a schema are
 * left to the library whole: a document that has one is refused whatever is in it.
 */
final class GraphGrammar {
    /** A mark that cannot stand where it does, or -1 for one this does not go on from. */
    private static final class Wrong extends RuntimeException {
        private static final long serialVersionUID = 1L;

        private final int mark;

        Wrong(int mark) {
            super("wrong", null, false, false);
            this.mark = mark;
        }
    }

    private static final List<String> OPERATIONS = List.of("query", "mutation", "subscription");
    private static final List<String> SCHEMA =
            List.of(
                    "schema",
                    "scalar",
                    "type",
                    "interface",
                    "union",
                    "enum",
                    "input",
                    "directive",
                    "extend");

    private final String text;
    private final List<GraphText.Mark> marks;
    private final List<Integer> descriptions = new ArrayList<>();
    private final int wrong;
    private int at;
    private int nested;

    GraphGrammar(String text, List<GraphText.Mark> marks) {
        this.text = text;
        this.marks = marks;
        this.wrong = read();
    }

    /** The mark that is wrong, by its number, one past the last where more is due, or -1. */
    int wrong() {
        return wrong;
    }

    /** The marks that are descriptions, by their numbers. */
    List<Integer> descriptions() {
        return descriptions;
    }

    private int read() {
        try {
            do {
                definition();
            } while (at < marks.size());
            return -1;
        } catch (Wrong found) {
            return found.mark;
        }
    }

    private char kind() {
        return at < marks.size() ? marks.get(at).kind() : ' ';
    }

    private boolean is(String name) {
        return kind() == GraphText.NAME
                && text.substring(marks.get(at).start(), marks.get(at).end()).equals(name);
    }

    private boolean isOneOf(List<String> names) {
        return names.stream().anyMatch(this::is);
    }

    private void due(char kind) {
        if (!passed(kind)) {
            throw new Wrong(at);
        }
    }

    private boolean passed(char kind) {
        boolean is = kind() == kind;

        at += is ? 1 : 0;
        return is;
    }

    private void description() {
        if (kind() == GraphText.TEXT) {
            descriptions.add(at);
            at++;
        }
    }

    private void definition() {
        int start = at;

        if (kind() == '{') {
            selections();
            return;
        }
        description();
        if (isOneOf(SCHEMA)) {
            throw new Wrong(is("extend") && at > start ? start : -1);
        }

        boolean isFragment = is("fragment");

        if (!isFragment && !isOneOf(OPERATIONS)) {
            // Something described that is nothing with a description is wrong from its start.
            throw new Wrong(kind() == GraphText.NAME || kind() == '{' ? start : at);
        }
        at++;
        if (isFragment) {
            if (is("on")) {
                throw new Wrong(at);
            }
            due(GraphText.NAME);
            if (!is("on")) {
                throw new Wrong(at);
            }
            at++;
            due(GraphText.NAME);
        } else {
            passed(GraphText.NAME);
            many('(', ')', this::variable);
        }
        directives(false);
        selections();
    }

    /** One or more of something between two brackets, or nothing at all. */
    private void many(char open, char close, Runnable one) {
        if (!passed(open)) {
            return;
        }
        // Each is a call deeper, and a stack has an end. What is cut out is not read by either.
        if (++nested > GraphText.MAX_NESTING) {
            throw new Wrong(-1);
        }
        do {
            one.run();
        } while (!passed(close));
        nested--;
    }

    private void variable() {
        description();
        due('$');
        due(GraphText.NAME);
        due(':');
        type();
        if (passed('=')) {
            value(true);
        }
        directives(true);
    }

    private void type() {
        int opened = 0;

        while (passed('[')) {
            opened++;
        }
        due(GraphText.NAME);
        passed('!');
        for (; opened > 0; opened--) {
            due(']');
            passed('!');
        }
    }

    private void directives(boolean constant) {
        while (passed('@')) {
            due(GraphText.NAME);
            arguments(constant);
        }
    }

    private void arguments(boolean constant) {
        many('(', ')', () -> named(constant));
    }

    private void named(boolean constant) {
        due(GraphText.NAME);
        due(':');
        value(constant);
    }

    private void value(boolean constant) {
        if (kind() == '[' || kind() == '{') {
            boolean isList = kind() == '[';

            // Either may have nothing in it, which nothing else between brackets may.
            if (at + 1 < marks.size() && marks.get(at + 1).kind() == (isList ? ']' : '}')) {
                at += 2;
            } else if (isList) {
                many('[', ']', () -> value(constant));
            } else {
                many('{', '}', () -> named(constant));
            }
        } else if (!constant && passed('$')) {
            due(GraphText.NAME);
        } else if (!passed(GraphText.TEXT) && !passed(GraphText.NUMBER)) {
            due(GraphText.NAME);
        }
    }

    private void selections() {
        if (kind() != '{') {
            throw new Wrong(at);
        }
        many('{', '}', this::selection);
    }

    private void selection() {
        if (passed('.')) {
            boolean on = is("on");

            if (!on && passed(GraphText.NAME)) {
                directives(false);
                return;
            }
            if (on) {
                at++;
                due(GraphText.NAME);
            }
            directives(false);
            selections();
            return;
        }
        due(GraphText.NAME);
        if (passed(':')) {
            due(GraphText.NAME);
        }
        arguments(false);
        directives(false);
        if (kind() == '{') {
            selections();
        }
    }
}
`,
  },
  {
    name: "GraphFields",
    source: java`package %KIT%;

import java.util.Map;
import java.util.stream.Stream;

/**
 * Which fields of a schema ask a handler, and for what.
 *
 * @param records the fields of Query that answer one record, each with the type it is of
 * @param lists the fields of Query that answer a page, each with the type of the records in it
 * @param writes the fields of Mutation, each with the handler it asks
 * @param versions by type, the field that answers a record's version, where its type has one
 * @param follows by type, the fields that answer the record another field of it points at
${
  isSubgraph
    ? java` * @param entities the types a gateway may ask a record of by its key, each with the field the key
 *     is in
`
    : ""
} */
record GraphFields(
        Map<String, String> records,
        Map<String, String> lists,
        Map<String, Write> writes,
        Map<String, String> versions,
        Map<String, Map<String, Follow>> follows${
          isSubgraph
            ? java`,
        Map<String, String> entities`
            : ""
        }) {
    /** The handler a field of Mutation asks, and the type of the record it writes. */
    record Write(Operation operation, String type) {}

    /** The field beside it that holds the key, and the type of the record it is the key of. */
    record Follow(String by, String type) {}

    Follow follow(String type, String field) {
        return follows.getOrDefault(type, Map.of()).get(field);
    }

    /** Whether a field answers which version of its record this is, which no record holds. */
    boolean isVersion(String type, String field) {
        return field.equals(versions.get(type));
    }

    /** Every type with a field that asks its handlers, some of them more than once. */
    Stream<String> types() {
        return Stream.of(
                        records.values().stream(),
                        lists.values().stream(),
                        writes.values().stream().map(Write::type))
                .flatMap(each -> each);
    }

    // ---- What a field asks, said with the routes that do the same ----------------------------
    //
    // A handler answers whatever it is asked, whether or not there is a route for it. So a field
    // for an operation its resource does not have would be answered, under a rule that nobody
    // wrote for it. Each of these takes the class of the resource's routes, and takes none that
    // lacks the route the field stands for: a schema that says more than the routes do does not
    // compile.

    static String read(String type, Class<? extends Routes.Read> routes) {
        return type;
    }

${
  isSubgraph
    ? java`    /** A record a gateway asks for is read as its own route reads it, so there has to be one. */
    static String entity(String by, Class<? extends Routes.Read> routes) {
        return by;
    }

`
    : ""
}    static String listed(String type, Class<? extends Routes.Listed> routes) {
        return type;
    }

    static Write created(String type, Class<? extends Routes.Created> routes) {
        return new Write(Operation.CREATE, type);
    }

    static Write replaced(String type, Class<? extends Routes.Updated> routes) {
        return new Write(Operation.UPDATE, type);
    }

    static Write revised(String type, Class<? extends Routes.Updated> routes) {
        return new Write(Operation.REVISE, type);
    }

    static Write removed(String type, Class<? extends Routes.Deleted> routes) {
        return new Write(Operation.REMOVE, type);
    }
}
`,
  },
  {
    name: "GraphAsked",
    source: java`package %KIT%;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
${
  isSubgraph
    ? java`import java.util.IdentityHashMap;
`
    : ""
}import java.util.List;
import java.util.Map;
import java.util.Set;

import graphql.language.Argument;
import graphql.language.Field;
import graphql.language.FragmentDefinition;
import graphql.language.FragmentSpread;
import graphql.language.InlineFragment;
import graphql.language.IntValue;
import graphql.language.OperationDefinition;
import graphql.language.Selection;
import graphql.language.SelectionSet;
import graphql.language.StringValue;
import graphql.language.Value;
import graphql.language.VariableReference;

/**
 * What a request asked of Query or Mutation, for the record of one that no handler was asked for.
 *
 * @param type whose records it asked for
 * @param operation the handler it would have asked
 * @param key of which record, where it named one alone, or null
 */
record GraphAsked(String type, Operation operation, String key) {
    /** A selection that is looked through, and inside how many fragments it was written. */
    private record Inside(SelectionSet set, int level) {}

    /**
     * One for each handler, however many times it was asked, in the schema's order. So a request
     * that is refused whole is on record as so many entries as the schema has fields, and never as
     * many as its sender wrote.
${
  isSubgraph
    ? java`     *
     * <p>A record a gateway asks for is a read of it like any other, and is put with the reads of
     * its resource. One of a type this service does not answer for is a read of nothing.
`
    : ""
}     *
     * @param roots the fields of Query or of Mutation, whichever is run, in the schema's order
     */
    static List<GraphAsked> of(
            GraphFields fields,
            List<String> roots,
            OperationDefinition run,
            Map<String, FragmentDefinition> fragments,
            Map<String, Object> variables,
            GraphText text${
              isSubgraph
                ? java`,
            GraphRepresented represented`
                : ""
            }) {
        Map<String, Set<String>> keys = new HashMap<>();
        // The key a variable holds is made ready once. One may be sixteen thousand characters, a
        // document has room for a thousand fields that name the same one, and this is done for
        // any request, before it is known who sent it.
        Map<String, String> held = new HashMap<>();

${
  isSubgraph
    ? java`        Map<GraphRepresented.Listed, Boolean> lists = new IdentityHashMap<>();
        Map<String, Value<?>> defaults = GraphRepresented.defaults(run);

`
    : ""
}        for (Field field : atTheTop(run.getSelectionSet(), fragments)) {
            keys.computeIfAbsent(field.getName(), name -> new HashSet<>())
                    .add(key(field, variables, text, held));
${
  isSubgraph
    ? java`            if (field.getName().equals(GraphEntities.FIELD) && !GraphWalk.isWrite(run)) {
                lists.put(represented.of(field, defaults), true);
            }
`
    : ""
}        }
${
  isSubgraph
    ? java`        // Each list once, however many fields were handed it.
        lists.keySet().forEach(list -> join(list, fields, keys));
`
    : ""
}        return roots.stream()
                .filter(keys::containsKey)
${
  isSubgraph
    ? java`                // The two a gateway asks are of no one resource: what it named is with the reads.
                .filter(name -> !GraphEntities.isAskedByAGateway(name))
`
    : ""
}                .map(name -> named(asks(fields, run, name), keys.get(name)))
                .toList();
    }

${
  isSubgraph
    ? java`    /** Puts what a gateway's list names with the keys of the field of Query that reads the same. */
    private static void join(
            GraphRepresented.Listed list, GraphFields fields, Map<String, Set<String>> keys) {
        Map<String, String> reads = new HashMap<>();

        fields.records().forEach((name, type) -> reads.put(type, name));
        list.named()
                .forEach(
                        each ->
                                keys.computeIfAbsent(
                                                reads.get(each.type()), name -> new HashSet<>())
                                        .add(
                                                each.key() == null
                                                        ? null
                                                        : GraphRun.keyed(each.key())));
    }

`
    : ""
}    /** Two keys that differ are as many as it takes for none to be named. */
    private static GraphAsked named(GraphFields.Write asks, Set<String> keys) {
        boolean isOfOne =
                asks.operation() != Operation.LIST && asks.operation() != Operation.CREATE;

        return new GraphAsked(
                asks.type(),
                asks.operation(),
                isOfOne && keys.size() == 1 ? keys.iterator().next() : null);
    }

    /** The handler a field asks. Query and Mutation may each have a field of one name. */
    private static GraphFields.Write asks(
            GraphFields fields, OperationDefinition run, String name) {
        if (GraphWalk.isWrite(run)) {
            return fields.writes().get(name);
        }
        return fields.lists().containsKey(name)
                ? new GraphFields.Write(Operation.LIST, fields.lists().get(name))
                : new GraphFields.Write(Operation.READ, fields.records().get(name));
    }

    /**
     * Every field an operation asks for itself, and those of the fragments it spreads there, each
     * fragment read once however often it is spread.
     *
     * <p>Fragments written where they stand are gone into as deep as a query that is run may have
     * them, and no deeper. What is asked for inside more of them is not looked for: such a request
     * is refused whole, and is on record as what it asked above there.
     */
    private static List<Field> atTheTop(
            SelectionSet selections, Map<String, FragmentDefinition> fragments) {
        List<Field> found = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        Deque<Inside> open = new ArrayDeque<>();

        open.push(new Inside(selections, 0));
        while (!open.isEmpty()) {
            Inside inside = open.pop();

            for (Selection<?> selection : inside.set().getSelections()) {
                if (selection instanceof Field field) {
                    found.add(field);
                } else if (selection instanceof InlineFragment fragment) {
                    if (inside.level() < GraphWalk.MAX_DEPTH) {
                        open.push(new Inside(fragment.getSelectionSet(), inside.level() + 1));
                    }
                } else if (selection instanceof FragmentSpread spread
                        && seen.add(spread.getName())
                        && fragments.containsKey(spread.getName())) {
                    open.push(new Inside(fragments.get(spread.getName()).getSelectionSet(), 0));
                }
            }
        }
        return found;
    }

    /**
     * The key a field names: its id, where that is a value or a variable that was sent as one. As
     * its handler would be asked by it, so that no more of a key is on record here than there.
     */
    private static String key(
            Field field, Map<String, Object> variables, GraphText text, Map<String, String> held) {
        Value<?> id =
                field.getArguments().stream()
                        .filter(argument -> argument.getName().equals("id"))
                        .findFirst()
                        .<Value<?>>map(Argument::getValue)
                        .orElse(null);

        if (id instanceof StringValue said) {
            return GraphRun.keyed(said.getValue());
        }
        if (id instanceof IntValue number) {
            return GraphRun.keyed(text.said(number));
        }

        if (!(id instanceof VariableReference name)) {
            return null;
        }
        // One that holds no key is looked at again, which is the look and nothing more.
        return held.computeIfAbsent(name.getName(), variable -> keyOf(variables.get(variable)));
    }

    /** What a variable was sent as, as the key a handler would be asked by, or null. */
    private static String keyOf(Object sent) {
        // Refused, and read as another key: nobody asked for that one's record.
        if (sent instanceof Double number && GraphValues.isRounded(number)) {
            return null;
        }
        return sent instanceof String || sent instanceof Double
                ? GraphRun.keyed(GraphRun.said(sent))
                : null;
    }
}
`,
  },
  {
    name: "GraphWalk",
    source: java`package %KIT%;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;

import graphql.language.Argument;
import graphql.language.Directive;
import graphql.language.DirectivesContainer;
import graphql.language.Document;
import graphql.language.Field;
import graphql.language.FragmentDefinition;
import graphql.language.FragmentSpread;
import graphql.language.InlineFragment;
import graphql.language.IntValue;
import graphql.language.NullValue;
import graphql.language.OperationDefinition;
import graphql.language.Selection;
import graphql.language.SelectionSet;
${
  isSubgraph
    ? java`import graphql.language.TypeName;
`
    : ""
}import graphql.language.Value;
${
  isSubgraph
    ? ""
    : java`import graphql.language.VariableDefinition;
`
}import graphql.language.VariableReference;

/**
 * Counts what a document asks for, before the library is asked anything of it and before any
 * handler is.
 *
 * <p>There is one count for the whole walk. Every selection visited adds to it, and none is visited
 * once it is over, so a document is walked for {@link #MAX_COST} visits and one at the most,
 * however far its fragments would unfold. Counted from nothing for each selection inside another, a
 * fragment that unfolds to just under the limit would be walked once for every level it is spread
 * at before any of them added up to a refusal.
 */
final class GraphWalk {
    /**
     * How many fields deep a query goes. A list is two deep before a record's own fields, and each
     * record another points at is one more. A fragment written where it stands is no field: those
     * go this many inside one another and no more.
     */
    static final int MAX_DEPTH = 12;

    /**
     * How many times the handlers are asked. A record a field points at is one call for each record
     * that has the field, so under a list it is one for each record of the page. A record's version
     * counts as one too: it is made of the whole record, as a read is.
${
  isSubgraph
    ? java`     * And one for each representation a gateway sends, whether or not it names a record there is.
`
    : ""
}     */
    static final int MAX_CALLS = 201;

    /**
     * How many of those calls write. Each is a transaction of its own, made once the one before it
     * is, so what bounds them is how long the last of them may be waited for.
     */
    static final int MAX_WRITES = 10;

    /**
     * How many of those calls are for a list. A record is read by its key, which a database answers
     * from an index. A list is a page and a count, and either may be a read of the whole table.
     */
    static final int MAX_LISTS = 10;

    /**
     * How many fields are asked for in all, a fragment's counted wherever it is spread, and each
     * for every record it is asked of. A list counts each record of its page besides, asked for or
     * not, since the page is read either way.
     */
    static final int MAX_COST = 10_000;

    /**
     * How many values and directives the fields and fragments are handed in all: what is in an
     * argument, a list's and an object's own values counted, and each directive, wherever a
     * fragment is spread. The library holds each of them to the schema once for every operation
     * that reaches it. A document that says each thing once holds some four thousand.
     */
    static final int MAX_GIVEN = 10_000;

    /** A page as the routes read {@code limit}: what a list costs is counted before it is read. */
    private static final int DEFAULT_LIMIT = 50;

    private static final int MAX_LIMIT = 200;

    private enum Within {
        QUERY,
        MUTATION,
        PAGE,
        RECORD,
${
  isSubgraph
    ? java`        /** The records a gateway asked for, which are of several types, so many of each. */
        ENTITIES,
        /**
         * A value inside a record. Its fields are the record's own, and may have another name as a
         * record's may. Those of any other value may not.
         */
        PART,
`
    : ""
}        VALUE
    }

    /**
     * Where a walk is: in which part of the schema and of which type, how many records a page there
     * has, how many fields deep, of how many records what it finds is asked, and inside how many
     * fragments written where they stand since the last field.
${
  isSubgraph
    ? java`     * And how many records of each type a gateway asked for there, and what has been asked for so
     * far of the place in the answer it is at.
     */
    private record Spot(
            Within within,
            String of,
            int many,
            Map<String, Integer> counts,
            int level,
            long each,
            int inline,
            GraphNames names) {
        static Spot top(Within within) {
            return new Spot(within, null, 0, Map.of(), 1, 1, 0, new GraphNames());
        }

        Spot below(Within inside, String type, int page, long asked) {
            return new Spot(inside, type, page, Map.of(), level + 1, asked, 0, names);
        }

        /** As it is, in the place of the answer that a field is under. */
        Spot under(Field field) {
            return new Spot(
                    within,
                    of,
                    many,
                    counts,
                    level,
                    each,
                    inline,
                    names.place(field.getResultKey()));
        }

        /**
         * Where a fragment stands, by the type it is on. Among the records a gateway asked for,
         * one on a type is asked of the records of that type and no others. It counts for one
         * where there are none, since a selection that added nothing to the count would be walked
         * for nothing. Each type is a place of its own, since no record is of two. Anywhere else a
         * record is of one type already, and a fragment changes nothing about where it is.
         */
        Spot among(TypeName condition, GraphFields fields) {
            if (within != Within.ENTITIES
                    || condition == null
                    || !fields.entities().containsKey(condition.getName())) {
                return this;
            }

            String type = condition.getName();

            return new Spot(
                    Within.RECORD,
                    type,
                    0,
                    Map.of(),
                    level,
                    counts.getOrDefault(type, 1),
                    inline,
                    names.place(type));
        }
`
    : java`     */
    private record Spot(Within within, String of, int many, int level, long each, int inline) {
        static Spot top(Within within) {
            return new Spot(within, null, 0, 1, 1, 0);
        }

        Spot below(Within inside, String type, int page, long asked) {
            return new Spot(inside, type, page, level + 1, asked, 0);
        }

        boolean isTop() {
            return within == Within.QUERY || within == Within.MUTATION;
        }
`
}    }

    /**
     * What a walk came to.
     *
     * @param over what the operation that is run is over, or the document with it, or null
     * @param asks whether that operation reaches a resource that asks who is calling, as far as
     *     the walk went: one that stopped at a limit has not seen the rest
     */
    record Found(String over, boolean asks) {}

    private final GraphFields fields;
    private final Predicate<String> asking;
    private final Map<String, Object> variables;
    private final Map<String, FragmentDefinition> fragments;
${
  isSubgraph
    ? java`    private final GraphRepresented represented;
`
    : ""
}    private final Map<String, Value<?>> defaults = new HashMap<>();
    private final Set<String> open = new HashSet<>();

    private long cost;
    private long given;
    private long calls;
    private long writes;
    private long lists;
    private boolean deep;
    private boolean nested;
    private boolean renamed;
    private boolean inward;
    private boolean asks;

    private GraphWalk(
            GraphFields fields,
            Predicate<String> asking,
            Document document,
            Map<String, Object> variables${
              isSubgraph
                ? java`,
            GraphRepresented represented`
                : ""
            }) {
        this.fields = fields;
        this.asking = asking;
        this.variables = variables;
        this.fragments = fragments(document);
${
  isSubgraph
    ? java`        this.represented = represented;
`
    : ""
}    }

    /** @param asking whether the resource of a type asks who is calling */
    static Found of(
            GraphFields fields,
            Predicate<String> asking,
            Document document,
            OperationDefinition run,
            Map<String, Object> variables${
              isSubgraph
                ? java`,
            GraphRepresented represented`
                : ""
            }) {
        GraphWalk walk = new GraphWalk(fields, asking, document, variables${isSubgraph ? java`, represented` : ""});

        walk.operation(run);

        // Before the others are walked: nothing of them is read, whoever is calling.
        boolean asks = walk.asks;
        String over = walk.over();

        return new Found(over == null ? walk.overBeside(document, run) : over, asks);
    }

    /** What a document is over with its other operations, where the one that is run is not. */
    private String overBeside(Document document, OperationDefinition run) {
        // The library holds every operation of a document to the schema, whichever is run. So the
        // others are walked too, and held to the limits that bound that work. Not to how many
        // reads, lists or writes: none of them is made.
        forgetTheCalls();
        for (OperationDefinition beside : operations(document)) {
            if (beside != run) {
                operation(beside);
                forgetTheCalls();
                inward = false;
            }
        }

        String over = over();

        return over == null
                ? null
                : over + ", counting the operations of the document that are not the one to run";
    }

    private void forgetTheCalls() {
        calls = 0;
        writes = 0;
        lists = 0;
    }

    static List<OperationDefinition> operations(Document document) {
        return document.getDefinitionsOfType(OperationDefinition.class);
    }

    static boolean isWrite(OperationDefinition operation) {
        return operation.getOperation() == OperationDefinition.Operation.MUTATION;
    }

    static Map<String, FragmentDefinition> fragments(Document document) {
        Map<String, FragmentDefinition> named = new HashMap<>();

        document.getDefinitionsOfType(FragmentDefinition.class)
                .forEach(fragment -> named.put(fragment.getName(), fragment));
        return named;
    }

    private void operation(OperationDefinition operation) {
${
  isSubgraph
    ? java`        defaults.clear();
        defaults.putAll(GraphRepresented.defaults(operation));
`
    : java`        defaults.clear();
        for (VariableDefinition variable : operation.getVariableDefinitions()) {
            if (variable.getDefaultValue() != null) {
                defaults.put(variable.getName(), variable.getDefaultValue());
            }
        }
`
}        // A mutation where nothing can be written is one that is not run, beside one that is.
        selected(
                operation.getSelectionSet(),
                Spot.top(
                        isWrite(operation) && !fields.writes().isEmpty()
                                ? Within.MUTATION
                                : Within.QUERY));
    }

    private String over() {
        if (inward) {
            return "Asks the schema about itself, which this service does not answer";
        }
        if (deep) {
            return "Goes more than " + MAX_DEPTH + " fields deep";
        }
        if (nested) {
            return "Has more than " + MAX_DEPTH + " fragments written inside one another";
        }
        if (renamed) {
${
  isSubgraph
    ? java`            return "Gives a field a name it may not have: _service, what it answers and the fields"
                    + " of a page keep their own, and a field of a record is asked for under one"
                    + " name alone, of at most "
                    + GraphNames.MAX_NAME
                    + " characters, or its key and __typename under two";
`
    : java`            return fields.writes().isEmpty()
                    ? "Asks for a field below Query under another name, which only a field of Query"
                            + " may be"
                    : "Asks for a field below Query or Mutation under another name, which only a"
                            + " field of theirs may be";
`
}        }
        if (cost > MAX_COST) {
            return "Asks for more than "
                    + MAX_COST
                    + " fields in all, counting each for every record it is asked of";
        }
        if (given > MAX_GIVEN) {
            return "Hands its fields and fragments more than "
                    + MAX_GIVEN
                    + " values and directives in all, counting each wherever a fragment is spread";
        }
        if (writes > MAX_WRITES) {
            return "Asks for more than "
                    + MAX_WRITES
                    + " writes, which are made one after another";
        }
        if (lists > MAX_LISTS) {
            return "Asks for more than "
                    + MAX_LISTS
                    + " lists, which are read one after another";
        }
        return calls > MAX_CALLS
                ? "Asks for more than "
                        + MAX_CALLS
                        + " reads, counting one for every record that points at another"
                        + fields.versions().values().stream()
                                .findFirst()
                                .map(name -> " and one for every " + name)
                                .orElse("")
${
  isSubgraph
    ? java`                        + (fields.entities().isEmpty()
                                ? ""
                                : " and one for every representation")
`
    : ""
}                : null;
    }

    private void selected(SelectionSet set, Spot at) {
        if (set == null) {
            return;
        }
        if (at.level() > MAX_DEPTH) {
            deep = true;
            return;
        }
        for (Selection<?> selection : set.getSelections()) {
            if (cost > MAX_COST || given > MAX_GIVEN || deep || nested) {
                return;
            }
            cost += at.each();
            given += handed(selection);
            if (selection instanceof Field field) {
${
  isSubgraph
    ? java`                Spot below = field(field, at);

                if (field.getSelectionSet() != null) {
                    selected(field.getSelectionSet(), below.under(field));
                }
`
    : java`                selected(field.getSelectionSet(), field(field, at));
`
}            } else if (selection instanceof InlineFragment fragment) {
                inline(fragment, at);
            } else if (selection instanceof FragmentSpread spread) {
                spread(spread.getName(), at);
            }
        }
    }

    private void inline(InlineFragment fragment, Spot at) {
        if (at.inline() >= MAX_DEPTH) {
            nested = true;
            return;
        }
${
  isSubgraph
    ? java`
        Spot on = at.among(fragment.getTypeCondition(), fields);

        selected(
                fragment.getSelectionSet(),
                new Spot(
                        on.within(),
                        on.of(),
                        on.many(),
                        on.counts(),
                        on.level(),
                        on.each(),
                        on.inline() + 1,
                        on.names()));
`
    : java`        selected(
                fragment.getSelectionSet(),
                new Spot(
                        at.within(),
                        at.of(),
                        at.many(),
                        at.level(),
                        at.each(),
                        at.inline() + 1));
`
}    }

    /** One that spreads itself is not followed a second time: the schema's rules refuse it. */
    private void spread(String name, Spot at) {
        FragmentDefinition fragment = fragments.get(name);

        if (fragment != null && open.add(name)) {
            selected(fragment.getSelectionSet(), ${isSubgraph ? "at.among(fragment.getTypeCondition(), fields)" : "at"});
            open.remove(name);
        }
    }

    /**
     * What one field adds besides itself, and where what is under it is.
     *
     * <p>Below Query and Mutation no field takes an argument, so the same field under another name
     * can only be the same value again: one large value under a thousand names would be an answer a
     * thousand times its size from one record.
${
  isSubgraph
    ? java`     * So a field has the names {@link #isMisnamed} lets it have, and is counted and refused under
     * any other.
`
    : ""
}     */
    private Spot field(Field field, Spot at) {
        String name = field.getName();
        String of = null;

${
  isSubgraph
    ? java`        renamed |= isMisnamed(field, at);
        if (at.within() == Within.QUERY
                && !fields.entities().isEmpty()
                && name.equals(GraphEntities.FIELD)) {
            return entities(field, at);
        }
`
    : java`        renamed |= !at.isTop() && field.getAlias() != null;
`
}        if (at.within() == Within.QUERY && fields.lists().containsKey(name)) {
            int many = many(field);

            cost += at.each() * many;
            calls += at.each();
            lists += at.each();
            asks |= asking.test(fields.lists().get(name));
            return at.below(Within.PAGE, fields.lists().get(name), many, at.each());
        }
        if (at.within() == Within.PAGE && name.equals("items")) {
            return at.below(Within.RECORD, at.of(), 0, at.each() * at.many());
        }
        if (at.within() == Within.QUERY) {
            of = fields.records().get(name);
            inward |= isInward(name);
        } else if (at.within() == Within.MUTATION && fields.writes().containsKey(name)) {
            of = fields.writes().get(name).type();
            writes += at.each();
        } else if (at.within() == Within.RECORD && fields.isVersion(at.of(), name)) {
            calls += at.each();
        } else if (at.within() == Within.RECORD) {
            GraphFields.Follow follow = fields.follow(at.of(), name);

            of = follow == null ? null : follow.type();
        }
        if (of == null) {
            return at.below(${isSubgraph ? "valueIn(at, name)" : "Within.VALUE"}, null, 0, at.each());
        }
        calls += at.each();
        asks |= asking.test(of);
        return at.below(Within.RECORD, of, 0, at.each());
    }

${
  isSubgraph
    ? java`    /**
     * The records a gateway asks for. One read for each, whether or not it names a record there
     * is. And one of the cost for each, here and not for what is asked of it: reading the list is
     * work whatever is under the field, and under it there may be nothing. What is under it counts
     * for one record at the least, so that fragments unfolding below no record at all are refused
     * and not walked.
     */
    private Spot entities(Field field, Spot at) {
        GraphRepresented.Listed listed = represented.of(field, defaults);

        cost += at.each() * listed.many();
        calls += at.each() * listed.many();
        asks |= listed.counts().keySet().stream().anyMatch(asking);
        return new Spot(
                Within.ENTITIES,
                null,
                0,
                listed.counts(),
                at.level() + 1,
                at.each() * Math.max(listed.many(), 1),
                0,
                at.names());
    }

    /** Which part of the schema a value is, and so what names its own fields may have. */
    private Within valueIn(Spot at, String name) {
        boolean isPart =
                at.within() == Within.PART
                        || (at.within() == Within.RECORD && !fields.isVersion(at.of(), name));

        return isPart ? Within.PART : Within.VALUE;
    }

    /**
     * Whether a field is asked for under a name it may not have. A gateway passes on the names its
     * own caller gave, so a field of a record may have another name ({@link GraphNames}).
     *
     * <p>The fields of a page, of {@code _service}, and of a record whose type is not said yet keep
     * their names, which no gateway has a reason to change. So does {@code _service}, a field of
     * Query that takes no argument: under another name it is the whole schema again, to anybody who
     * asks. One written with its own name for an alias is not renamed.
     */
    private boolean isMisnamed(Field field, Spot at) {
        String name = field.getName();
        boolean isRenamed = field.getAlias() != null && !field.getAlias().equals(name);

        // No default: a new place in the schema has to say what names it takes.
        return switch (at.within()) {
            case QUERY, MUTATION -> isRenamed && name.equals(GraphEntities.SERVICE);
            case RECORD ->
                    at.names().isMisnamed(field, name.equals(fields.entities().get(at.of())));
            case PART -> at.names().isMisnamed(field, false);
            case PAGE, ENTITIES, VALUE -> isRenamed;
        };
    }

`
    : ""
}    /** Whether a field of Query asks the schema about itself. */
    static boolean isInward(String name) {
        return name.equals("__schema") || name.equals("__type");
    }

    /** How many values and directives a selection is handed, not counting what is under it. */
    private static long handed(Selection<?> selection) {
        long many = selection instanceof Field field ? valuesIn(field.getArguments()) : 0;

        for (Directive directive : ((DirectivesContainer<?>) selection).getDirectives()) {
            many += 1 + valuesIn(directive.getArguments());
        }
        return many;
    }

    private static long valuesIn(List<Argument> arguments) {
        return arguments.stream()
                .mapToLong(argument -> GraphValues.count(argument.getValue()))
                .sum();
    }

    /**
     * How many records a list field asks for, from its {@code limit} as the document and the
     * variables give it, before either is checked. Whatever cannot be read as a number counts as
     * the largest page: such a request is refused when it is checked, and until then it is not
     * given the benefit.
     */
    private int many(Field field) {
        Value<?> limit =
                field.getArguments().stream()
                        .filter(argument -> argument.getName().equals("limit"))
                        .findFirst()
                        .<Value<?>>map(Argument::getValue)
                        .orElse(null);

        if (!(limit instanceof VariableReference variable)) {
            return literal(limit);
        }
        if (!variables.containsKey(variable.getName())) {
            return literal(defaults.get(variable.getName()));
        }

        Object sent = variables.get(variable.getName());

        if (sent == null) {
            return DEFAULT_LIMIT;
        }
        return sent instanceof Double number ? paged(number) : MAX_LIMIT;
    }

    private static int literal(Value<?> limit) {
        if (limit == null || limit instanceof NullValue) {
            return DEFAULT_LIMIT;
        }
        return limit instanceof IntValue number
                ? paged(number.getValue().doubleValue())
                : MAX_LIMIT;
    }

    private static int paged(double asked) {
        boolean whole = asked == Math.rint(asked) && asked >= 0 && asked <= Numbers.MAX_SAFE;

        return whole ? (int) Math.min(Math.max(asked, 1), MAX_LIMIT) : DEFAULT_LIMIT;
    }
}
`,
  },
  {
    name: "GraphCheck",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import graphql.GraphQLContext;
import graphql.execution.CoercedVariables;
import graphql.language.Directive;
import graphql.language.DirectivesContainer;
import graphql.language.Document;
import graphql.language.Field;
import graphql.language.FragmentDefinition;
import graphql.language.ListType;
import graphql.language.Node;
import graphql.language.NonNullType;
import graphql.language.OperationDefinition;
import graphql.language.StringValue;
import graphql.language.Type;
import graphql.language.TypeName;
${
  isSubgraph
    ? java`import graphql.language.UnionTypeDefinition;
`
    : ""
}import graphql.language.Value;
import graphql.parser.InvalidSyntaxException;
import graphql.parser.Parser;
import graphql.parser.ParserEnvironment;
import graphql.parser.ParserOptions;
import graphql.schema.Coercing;
import graphql.schema.CoercingParseLiteralException;
import graphql.schema.GraphQLInputType;
import graphql.schema.GraphQLList;
import graphql.schema.GraphQLNonNull;
import graphql.schema.GraphQLObjectType;
import graphql.schema.GraphQLScalarType;
import graphql.schema.GraphQLSchema;
import graphql.schema.idl.RuntimeWiring;
import graphql.schema.idl.ScalarInfo;
import graphql.schema.idl.SchemaGenerator;
import graphql.schema.idl.SchemaParser;
import graphql.schema.idl.TypeDefinitionRegistry;
import graphql.validation.QueryComplexityLimits;
import graphql.validation.ValidationError;
import graphql.validation.ValidationErrorType;
import graphql.validation.Validator;

/**
 * What is asked of the library: to read a document, and to hold it to the schema. The only class
 * here that asks it for more than a node of a document.
 *
 * <p>Nothing it says of a document is passed on. It names the schema's own types and fields, and a
 * schema that does not describe itself would be read out a guess at a time. All that is taken from
 * it is where.
 */
final class GraphCheck {
    /**
     * The library's own limits on a document, each said here so that none is a default of the
     * library's. A document is held to fewer characters before it is read, and a mark is one at the
     * least, so the first three are never what refuses one. A bracket is four rules deep at the
     * most, and no more than {@link GraphText#MAX_NESTING} are open at once.
     */
    private static final ParserOptions OPTIONS =
            ParserOptions.newParserOptions()
                    .maxCharacters(Graph.MAX_DOCUMENT)
                    .maxTokens(Graph.MAX_DOCUMENT + 1)
                    .maxWhitespaceTokens(Graph.MAX_DOCUMENT)
                    .maxNumericLiteralCharacters(Graph.MAX_DOCUMENT)
                    .maxRuleDepth(5 * GraphText.MAX_NESTING)
                    .captureIgnoredChars(false)
                    .captureLineComments(false)
                    .captureSourceLocation(true)
                    .readerTrackData(false)
                    .redactTokenParserErrorMessages(true)
                    .build();

    /** The two directives a query is answered with. The library knows others by itself. */
    private static final Set<String> DIRECTIVES = Set.of("skip", "include");

    /**
     * What the library says that is no fault of a document, or not where one is. An operation the
     * schema has no type for is not the one that is run, and there is nothing to hold it to.
     */
    private static final Set<ValidationErrorType> SILENT =
            Set.of(
                    ValidationErrorType.UnknownOperation,
                    ValidationErrorType.MaxValidationErrorsReached);

    private final GraphQLSchema schema;

    GraphCheck(String text${isSubgraph ? java`, GraphEntities entities` : ""}) {
        TypeDefinitionRegistry types = new SchemaParser().parse(text);
        RuntimeWiring.Builder wiring = RuntimeWiring.newRuntimeWiring();

        // A scalar of the schema's own is text: a day and a point in time, as the routes send them.
        // Whether the text is a date is the handler's to say, as it is of a parameter.
        types.scalars().keySet().stream()
                .filter(name -> !ScalarInfo.isGraphqlSpecifiedScalar(name))
                .forEach(
                        name ->
                                wiring.scalar(
                                        GraphQLScalarType.newScalar()
                                                .name(name)
                                                .coercing(${
                                                  isSubgraph
                                                    ? java`
                                                        name.equals(GraphEntities.SCALAR)
                                                                ? entities
                                                                : new Written()`
                                                    : "new Written()"
                                                })
                                                .build()));
${
  isSubgraph
    ? java`        // The library has to be told how a record of several types is told from another, and is
        // never asked here to tell one: what answers a query is GraphRun.
        types.getTypes(UnionTypeDefinition.class)
                .forEach(
                        union ->
                                wiring.type(
                                        union.getName(), each -> each.typeResolver(asked -> null)));
`
    : ""
}        this.schema = new SchemaGenerator().makeExecutableSchema(types, wiring.build());
    }

    /** What holds a scalar of the schema's own to being text. */
    private static final class Written implements Coercing<String, String> {
        @Override
        public String parseLiteral(
                Value<?> value, CoercedVariables variables, GraphQLContext context, Locale locale) {
            if (value instanceof StringValue text) {
                return text.getValue();
            }
            throw new CoercingParseLiteralException("not text");
        }
    }

    GraphQLSchema schema() {
        return schema;
    }

    /** The type whose fields an operation asks for, or null where the schema has none for it. */
    GraphQLObjectType rootOf(OperationDefinition operation) {
        return switch (operation.getOperation()) {
            case QUERY -> schema.getQueryType();
            case MUTATION -> schema.getMutationType();
            case SUBSCRIPTION -> null;
        };
    }

    /** A document, or where it stops being one. */
    record Parsed(Document document, int brokenAt) {}

    static Parsed parsed(GraphText text) {
        if (text.brokenAt() >= 0) {
            return new Parsed(null, text.brokenAt());
        }
        try {
            Document document =
                    new Parser()
                            .parseDocument(
                                    ParserEnvironment.newParserEnvironment()
                                            .document(text.readable())
                                            .parserOptions(OPTIONS)
                                            .build());

            return new Parsed(document, -1);
        } catch (InvalidSyntaxException refused) {
            return new Parsed(
                    null,
                    refused.getLocation() == null ? 0 : text.offset(refused.getLocation()));
        }
    }

    /**
     * The places of the first thing in a document that does not fit the schema, or null where all
     * of it does.
     */
    List<Integer> unfit(Document document, GraphText text) {
        List<ValidationError> errors =
                new Validator()
                        .validateDocument(
                                schema,
                                document,
                                rule -> true,
                                Locale.ROOT,
                                QueryComplexityLimits.NONE);
        // Where there are as many errors as are looked for, there may be more, and it says so.
        List<ValidationError> telling =
                errors.stream()
                        .filter(error -> !SILENT.contains(error.getValidationErrorType()))
                        .toList();
        Node<?> unasked = unasked(document, text);

        if (telling.isEmpty() && errors.size() < Validator.getMaxValidationErrors()) {
            return unasked == null ? null : List.of(text.offset(unasked.getSourceLocation()));
        }

        // Only errors that say nothing, and as many as are looked for.
        if (telling.isEmpty()) {
            return List.of(0);
        }

        GraphPlaces.Found first = new GraphPlaces(this, document, text).first(telling);
        int asked = unasked == null ? 0 : text.offset(unasked.getSourceLocation());

        return unasked != null && 4L * asked < first.when() ? List.of(asked) : first.places();
    }

    /**
     * The first thing in a document that the library lets by and no query here is answered: a
     * question about the schema itself, in an operation or a fragment that is not the one to run,
     * and a directive only the library knows.
     */
    private Node<?> unasked(Document document, GraphText text) {
        List<Node<?>> found = new ArrayList<>();

        document.getDefinitions().stream()
                .filter(
                        each ->
                                each instanceof OperationDefinition
                                        || each instanceof FragmentDefinition)
                .forEach(each -> unasked(each, found));
        return found.stream()
                .min(
                        (one, other) ->
                                Integer.compare(
                                        text.offset(one.getSourceLocation()),
                                        text.offset(other.getSourceLocation())))
                .orElse(null);
    }

    private static void unasked(Node<?> node, List<Node<?>> found) {
        if (node instanceof Field field && GraphWalk.isInward(field.getName())) {
            found.add(node);
        }
        if (node instanceof DirectivesContainer<?> container) {
            for (Directive directive : container.getDirectives()) {
                if (!DIRECTIVES.contains(directive.getName())) {
                    found.add(directive);
                }
            }
        }
        for (Node<?> child : node.getChildren()) {
            unasked(child, found);
        }
    }

    /** A type as a variable is declared to have it, or null where the schema has none so named. */
    static GraphQLInputType typed(GraphQLSchema schema, Type<?> type) {
        if (type instanceof NonNullType needed) {
            GraphQLInputType held = typed(schema, needed.getType());

            return held == null ? null : GraphQLNonNull.nonNull(held);
        }
        if (type instanceof ListType list) {
            GraphQLInputType held = typed(schema, list.getType());

            return held == null ? null : GraphQLList.list(held);
        }
        return schema.getType(((TypeName) type).getName()) instanceof GraphQLInputType held
                ? held
                : null;
    }
}
`,
  },
  {
    name: "GraphPlaces",
    source: java`package %KIT%;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;

import graphql.Directives;
import graphql.language.Argument;
import graphql.language.AstPrinter;
import graphql.language.Definition;
import graphql.language.Directive;
import graphql.language.DirectivesContainer;
import graphql.language.Document;
import graphql.language.Field;
import graphql.language.FragmentDefinition;
import graphql.language.FragmentSpread;
import graphql.language.InlineFragment;
import graphql.language.Node;
import graphql.language.ObjectField;
import graphql.language.OperationDefinition;
import graphql.language.TypeName;
import graphql.language.VariableDefinition;
import graphql.language.VariableReference;
import graphql.schema.GraphQLArgument;
import graphql.schema.GraphQLFieldDefinition;
import graphql.schema.GraphQLInputType;
import graphql.schema.GraphQLObjectType;
import graphql.schema.GraphQLType;
import graphql.schema.GraphQLTypeUtil;
import graphql.schema.idl.TypeUtil;
import graphql.validation.ValidationError;
import graphql.validation.ValidationErrorType;

/**
 * Where in a document the first thing is that does not fit the schema, as the other formation
 * services say it: the value that is wrong and not the argument it is in, both of two names that
 * clash, and what declares a variable beside where it is used. The library finds the fault, and
 * often says one place where they say two, or where the thing around it starts.
 */
final class GraphPlaces {
    private final GraphCheck check;
    private final Document document;
    private final GraphText text;
    private final GraphValues values;
    private final Map<String, FragmentDefinition> fragments;
    private final List<Node<?>> nodes = new ArrayList<>();

    GraphPlaces(GraphCheck check, Document document, GraphText text) {
        this.check = check;
        this.document = document;
        this.text = text;
        this.values = new GraphValues(text);
        this.fragments = GraphWalk.fragments(document);
        gather(document);
    }

    private void gather(Node<?> node) {
        nodes.add(node);
        for (Node<?> child : node.getChildren()) {
            gather(child);
        }
    }

    /**
     * Something wrong, its places, and how far a reader has come that finds it, one that goes
     * through a document once from its start. In fours, so that what is found where an operation
     * ends can still be one before another.
     */
    record Found(long when, List<Integer> places) {}

    /**
     * Faults whose place is looked for in the whole document, and is its first of them. So it is
     * looked for once, and not again for each of a hundred.
     */
    private static final Set<ValidationErrorType> WHOLE =
            Set.of(
                    ValidationErrorType.WrongType,
                    ValidationErrorType.NullValueForNonNullArgument,
                    ValidationErrorType.BadValueForDefaultArg,
                    ValidationErrorType.DuplicateArgumentNames,
                    ValidationErrorType.DuplicateDirectiveName,
                    ValidationErrorType.DuplicateVariableName,
                    ValidationErrorType.UniqueObjectFieldName,
                    ValidationErrorType.DuplicateOperationName,
                    ValidationErrorType.DuplicateFragmentName,
                    ValidationErrorType.UnknownType);

    /** What of these is found first. */
    Found first(List<ValidationError> errors) {
        Set<Object> looked = new HashSet<>();

        return errors.stream()
                .filter(
                        error ->
                                !WHOLE.contains(error.getValidationErrorType())
                                        || looked.add(error.getValidationErrorType()))
                .map(this::found)
                .min(Comparator.comparingLong(Found::when))
                .orElseThrow();
    }

    private Found found(ValidationError error) {
        int at = placeOf(error);

        return switch ((ValidationErrorType) error.getValidationErrorType()) {
            // What a schema is written with is looked for before a document is gone through.
            case NonExecutableDefinition -> new Found(-1, List.of(at));
            case WrongType, NullValueForNonNullArgument, BadValueForDefaultArg ->
                    at(misfit(), error);
            case MissingFieldArgument -> new Found(4L * end(Field.class, at), List.of(at));
            case LoneAnonymousOperationViolation ->
                    at(
                            GraphWalk.operations(document).stream()
                                    .filter(each -> each.getName() == null)
                                    .map(this::start)
                                    .limit(1)
                                    .toList(),
                            error);
            case MissingDirectiveArgument -> at(unknownArgument(at), error);
            case SubselectionNotAllowed ->
                    new Found(
                            4L * at, one(Field.class, at, field -> start(field.getSelectionSet())));
            case DuplicateArgumentNames -> around(twice(Argument.class, Argument::getName, 0), at);
            case DuplicateDirectiveName ->
                    around(twice(Directive.class, Directive::getName, 0), at);
            case DuplicateVariableName ->
                    around(twice(VariableDefinition.class, VariableDefinition::getName, 1), at);
            case UniqueObjectFieldName ->
                    second(twice(ObjectField.class, ObjectField::getName, 0), error);
            case DuplicateOperationName ->
                    second(
                            twice(OperationDefinition.class, OperationDefinition::getName, 1),
                            error);
            case DuplicateFragmentName ->
                    second(twice(FragmentDefinition.class, FragmentDefinition::getName, 1), error);
            case UndefinedFragment -> new Found(4L * at, List.of(text.after(at, 1)));
            case UnusedFragment -> new Found(Long.MAX_VALUE, List.of(at));
            case UndefinedVariable -> {
                OperationDefinition by = userOf(at, false);

                yield new Found(after(by), List.of(at, start(by)));
            }
            case UnusedVariable -> new Found(after(userOf(at, false)) + 1, List.of(at));
            case VariableTypeMismatch -> {
                OperationDefinition by = userOf(at, true);

                yield new Found(after(by) + 2, List.of(declared(by, at), at));
            }
            case NonInputTypeOnVariable ->
                    at(one(VariableDefinition.class, at, each -> start(each.getType())), error);
            case FragmentTypeConditionInvalid, InlineFragmentTypeConditionInvalid ->
                    at(condition(at), error);
            case UnknownType -> at(unknownType(), error);
            case FragmentCycle -> new Found(4L * at, cycle());
            case FieldsConflict -> around(conflict(error), at);
            default -> new Found(4L * at, List.of(at));
        };
    }

    private Found at(List<Integer> places, ValidationError error) {
        // Where a place could not be worked out, the library's own is one.
        return places.isEmpty()
                ? new Found(4L * placeOf(error), List.of(placeOf(error)))
                : new Found(4L * places.get(0), places);
    }

    private Found second(List<Integer> places, ValidationError error) {
        return places.isEmpty() ? at(places, error) : new Found(4L * places.get(1), places);
    }

    /** Of what is beside another, and found on the way into what holds both. */
    private Found around(List<Integer> places, int at) {
        int first = places.isEmpty() ? at : places.get(0);
        int holder =
                nodes.stream()
                        .filter(node -> node.getSourceLocation() != null)
                        .filter(
                                node ->
                                        node.getChildren().stream()
                                                .anyMatch(child -> start(child) == first))
                        .map(this::start)
                        .filter(start -> start < first)
                        .reduce(0, Math::max);

        return new Found(4L * holder, places.isEmpty() ? List.of(at) : places);
    }

    /**
     * Two fields answered under one name that are not one field: the first and the next that is
     * another, or is handed something else. The library says every field of that name.
     */
    private List<Integer> conflict(ValidationError error) {
        List<Integer> all = error.getLocations().stream().map(text::offset).sorted().toList();

        if (all.size() < 3) {
            return all;
        }

        String first = one(Field.class, all.get(0), this::asked).toString();

        return all.stream()
                .filter(at -> !one(Field.class, at, this::asked).toString().equals(first))
                .findFirst()
                .map(at -> List.of(all.get(0), at))
                .orElse(List.of(all.get(0), all.get(1)));
    }

    /** What a field asks for, and with what: told apart from another by its hash. */
    private int asked(Field field) {
        return Objects.hash(
                field.getName(),
                field.getArguments().stream()
                        .map(AstPrinter::printAstCompact)
                        .sorted()
                        .toList());
    }

    private int placeOf(ValidationError error) {
        return error.getLocations() == null || error.getLocations().isEmpty()
                ? 0
                : text.offset(error.getLocations().get(0));
    }

    /** Where a node starts. The library does not say it of each. */
    private int start(Node<?> node) {
        if (node.getSourceLocation() != null) {
            return text.offset(node.getSourceLocation());
        }
        // A field of an object: its name and a colon come before its value.
        return node instanceof ObjectField field ? text.after(start(field.getValue()), -2) : 0;
    }

    private <T extends Node<?>> List<Integer> one(
            Class<T> kind, int at, Function<T, Integer> place) {
        return nodes.stream()
                .filter(kind::isInstance)
                .map(kind::cast)
                .filter(node -> start(node) == at)
                .findFirst()
                .map(place)
                .map(List::of)
                .orElse(List.of());
    }

    /** The first two beside each other of one name, each from so many marks in. */
    private <T extends Node<?>> List<Integer> twice(
            Class<T> kind, Function<T, String> name, int ahead) {
        for (Node<?> node : nodes) {
            Map<String, T> seen = new HashMap<>();

            for (Node<?> child : node.getChildren()) {
                T named = kind.isInstance(child) ? kind.cast(child) : null;
                T before = named == null ? null : seen.putIfAbsent(name.apply(named), named);

                if (before != null) {
                    return List.of(
                            text.after(start(before), ahead), text.after(start(named), ahead));
                }
            }
        }
        return List.of();
    }

    /** What a directive is handed that it does not take, or itself where it lacks something. */
    private List<Integer> unknownArgument(int at) {
        return one(
                Directive.class,
                at,
                directive ->
                        directive.getArguments().stream()
                                .filter(argument -> !argument.getName().equals("if"))
                                .findFirst()
                                .map(this::start)
                                .orElse(at));
    }

    /** Past the start of the last thing in a node, which is before the next beside it. */
    private <T extends Node<?>> int end(Class<T> kind, int at) {
        return 1 + one(kind, at, this::last).stream().findFirst().orElse(at);
    }

    private int last(Node<?> node) {
        return node.getChildren().stream().map(this::last).reduce(start(node), Math::max);
    }

    /** When what an operation has not said is known: where the next definition starts. */
    private long after(OperationDefinition operation) {
        return 4L
                * document.getDefinitions().stream()
                        .map(this::start)
                        .filter(start -> start > start(operation))
                        .reduce(Integer.MAX_VALUE, Math::min);
    }

    /**
     * The operation a variable at a place is used by: the one it is in, or the first that comes to
     * the fragment it is in, and that declares it or does not, as is asked.
     */
    private OperationDefinition userOf(int at, boolean declares) {
        Definition<?> in =
                document.getDefinitions().stream()
                        .filter(each -> start(each) <= at)
                        .reduce(document.getDefinitions().get(0), (one, next) -> next);

        if (in instanceof OperationDefinition operation) {
            return operation;
        }

        String name = nameAt(at);
        List<OperationDefinition> all = GraphWalk.operations(document);

        return all.stream()
                .filter(each -> reaches(each, in, new HashSet<>()))
                .filter(
                        each ->
                                declares
                                        == each.getVariableDefinitions().stream()
                                                .anyMatch(one -> one.getName().equals(name)))
                .findFirst()
                .orElse(all.get(0));
    }

    private boolean reaches(Node<?> from, Definition<?> to, Set<String> visited) {
        List<FragmentSpread> spreads = new ArrayList<>();

        spreads(from, spreads);
        return spreads.stream()
                .filter(spread -> visited.add(spread.getName()))
                .map(spread -> fragments.get(spread.getName()))
                .filter(Objects::nonNull)
                .anyMatch(fragment -> fragment == to || reaches(fragment, to, visited));
    }

    private String nameAt(int at) {
        return nodes.stream()
                .filter(VariableReference.class::isInstance)
                .filter(node -> start(node) == at)
                .map(node -> ((VariableReference) node).getName())
                .findFirst()
                .orElse("");
    }

    /** Where an operation declares the variable used at a place. */
    private int declared(OperationDefinition operation, int at) {
        String name = nameAt(at);

        return operation.getVariableDefinitions().stream()
                .filter(each -> each.getName().equals(name))
                .findFirst()
                .map(this::start)
                .orElse(start(operation));
    }

    private List<Integer> condition(int at) {
        List<Integer> ofFragment =
                one(FragmentDefinition.class, at, each -> text.after(at, 3));

        return ofFragment.isEmpty()
                ? one(InlineFragment.class, at, each -> text.after(at, 2))
                : ofFragment;
    }

    private List<Integer> unknownType() {
        return nodes.stream()
                .map(
                        node -> {
                            if (node instanceof FragmentDefinition fragment) {
                                return unknown(
                                        fragment.getTypeCondition(), text.after(start(node), 3));
                            }
                            if (node instanceof InlineFragment fragment) {
                                return unknown(
                                        fragment.getTypeCondition(), text.after(start(node), 2));
                            }
                            return node instanceof VariableDefinition variable
                                    ? unknown(
                                            TypeUtil.unwrapAll(variable.getType()),
                                            text.named(text.after(start(node), 2)))
                                    : null;
                        })
                .filter(Objects::nonNull)
                .findFirst()
                .map(List::of)
                .orElse(List.of());
    }

    private Integer unknown(TypeName type, int at) {
        return type != null && check.schema().getType(type.getName()) == null ? at : null;
    }

    /** The spreads that lead from a fragment back to it, of the first that has any. */
    private List<Integer> cycle() {
        Set<String> visited = new HashSet<>();

        return document.getDefinitionsOfType(FragmentDefinition.class).stream()
                .map(
                        each ->
                                cycle(each, visited, new ArrayDeque<>(), new ArrayDeque<>()))
                .filter(found -> !found.isEmpty())
                .findFirst()
                .orElse(List.of());
    }

    private List<Integer> cycle(
            FragmentDefinition fragment,
            Set<String> visited,
            Deque<String> names,
            Deque<Integer> path) {
        List<FragmentSpread> spreads = new ArrayList<>();

        if (!visited.add(fragment.getName())) {
            return List.of();
        }
        names.addLast(fragment.getName());
        spreads(fragment.getSelectionSet(), spreads);
        for (FragmentSpread spread : spreads) {
            FragmentDefinition next = fragments.get(spread.getName());

            path.addLast(start(spread));
            if (names.contains(spread.getName())) {
                int from = List.copyOf(names).indexOf(spread.getName());

                return List.copyOf(path).subList(from, path.size());
            }

            List<Integer> found =
                    next == null ? List.of() : cycle(next, visited, names, path);

            if (!found.isEmpty()) {
                return found;
            }
            path.removeLast();
        }
        names.removeLast();
        return List.of();
    }

    private static void spreads(Node<?> node, List<FragmentSpread> found) {
        for (Node<?> child : node.getChildren()) {
            if (child instanceof FragmentSpread spread) {
                found.add(spread);
            }
            spreads(child, found);
        }
    }

    // ---- The first value that is not one of its type's -----------------------------------------

    private List<Integer> misfit() {
        try {
            document.getDefinitions().forEach(definition -> held(definition, null));
            return List.of();
        } catch (GraphValues.Unfit unfit) {
            return List.of(start(unfit.node()));
        }
    }

    /** Holds what a node and all in it are handed to what they take, in the order it is written. */
    private void held(Node<?> node, GraphQLObjectType within) {
        GraphQLObjectType inside = within;

        if (node instanceof OperationDefinition operation) {
            inside = check.rootOf(operation);
        } else if (node instanceof FragmentDefinition fragment) {
            inside = named(fragment.getTypeCondition());
        } else if (node instanceof InlineFragment fragment && fragment.getTypeCondition() != null) {
            inside = named(fragment.getTypeCondition());
        } else if (node instanceof VariableDefinition variable) {
            GraphQLInputType type = GraphCheck.typed(check.schema(), variable.getType());

            if (type != null && variable.getDefaultValue() != null) {
                values.check(type, variable.getDefaultValue());
            }
        } else if (node instanceof Field field) {
            GraphQLFieldDefinition definition =
                    within == null ? null : within.getFieldDefinition(field.getName());

            inside = null;
            if (definition != null) {
                held(definition.getArguments(), field.getArguments());
                inside = objectOf(GraphQLTypeUtil.unwrapAll(definition.getType()));
            }
        }
        if (node instanceof DirectivesContainer<?> container) {
            for (Directive directive : container.getDirectives()) {
                held(Directives.SkipDirective.getArguments(), directive.getArguments());
            }
        }
        for (Node<?> child : node.getChildren()) {
            held(child, inside);
        }
    }

    private void held(List<GraphQLArgument> taken, List<Argument> given) {
        for (Argument argument : given) {
            taken.stream()
                    .filter(each -> each.getName().equals(argument.getName()))
                    .forEach(each -> values.check(each.getType(), argument.getValue()));
        }
    }

    private GraphQLObjectType named(TypeName name) {
        return objectOf(check.schema().getType(name.getName()));
    }

    private static GraphQLObjectType objectOf(GraphQLType type) {
        return type instanceof GraphQLObjectType object ? object : null;
    }
}
`,
  },
  {
    name: "GraphValues",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Stream;

import graphql.Scalars;
import graphql.language.Argument;
import graphql.language.ArrayValue;
import graphql.language.BooleanValue;
import graphql.language.EnumValue;
import graphql.language.FloatValue;
import graphql.language.IntValue;
import graphql.language.Node;
import graphql.language.NullValue;
import graphql.language.ObjectField;
import graphql.language.ObjectValue;
import graphql.language.StringValue;
import graphql.language.Value;
import graphql.language.VariableDefinition;
import graphql.language.VariableReference;
import graphql.schema.GraphQLArgument;
import graphql.schema.GraphQLEnumType;
import graphql.schema.GraphQLInputObjectField;
import graphql.schema.GraphQLInputObjectType;
import graphql.schema.GraphQLInputType;
import graphql.schema.GraphQLList;
import graphql.schema.GraphQLNonNull;
import graphql.schema.GraphQLSchema;
import graphql.schema.GraphQLType;
import graphql.schema.InputValueWithState;

/**
 * What a document and its variables hand a field, held to the schema and read.
 *
 * <p>Read here and not by the library, which makes of a number what Java has for one. What a filter
 * narrows by is handed to a handler as text, and is the text JavaScript writes of it. What a write
 * is handed is the tree a body of JSON would have been read into.
 */
final class GraphValues {
    /** Something handed on that cannot be read as what it is handed to, and where it is. */
    static final class Unfit extends RuntimeException {
        private static final long serialVersionUID = 1L;

        private final transient Node<?> node;

        Unfit(Node<?> node) {
            super("unfit", null, false, false);
            this.node = node;
        }

        Node<?> node() {
            return node;
        }
    }

    /** What stands for a value that does not fit its type. None of its own is this. */
    private static final Object NONE = new Object();

    /** What stands for a field of an object that nothing was said of: not null, which was said. */
    private static final Object UNSAID = new Object();

    private static final double MAX_INT = Integer.MAX_VALUE;
    private static final double MIN_INT = Integer.MIN_VALUE;

    private final GraphText text;
    private final boolean isExact;

    /** For the values of one document, whose text says how each was written. */
    GraphValues(GraphText text) {
        this(text, false);
    }

    /**
     * @param isExact whether a whole number sent for a key has to be one that is read as itself,
     *     which it has in the variables of a request. Past 2^53 it is read as the nearest there
     *     is, whose digits are another key's: a record nobody named, to be read, changed or removed
     */
    GraphValues(GraphText text, boolean isExact) {
        this.text = text;
        this.isExact = isExact;
    }

    /** How many values one value is, the ones inside a list or an object counted. */
    static long count(Value<?> value) {
        return 1 + inside(value).mapToLong(GraphValues::count).sum();
    }

    private static Stream<Value<?>> inside(Value<?> value) {
        if (value instanceof ArrayValue list) {
            return list.getValues().stream().map(one -> (Value<?>) one);
        }
        return value instanceof ObjectValue object
                ? object.getObjectFields().stream().<Value<?>>map(ObjectField::getValue)
                : Stream.empty();
    }

    /** Whether a whole number may be another than the one that was sent. */
    static boolean isRounded(double number) {
        return Math.abs(number) > Numbers.MAX_SAFE;
    }

    /**
     * How much of a room is left once a value is written into it, in characters and near enough, or
     * less than nothing. Text is counted by its length without being read, so what one variable
     * holds costs nothing to count however often it is named, and nothing more is looked at once
     * the room is gone.
     */
    static long left(Object value, long room) {
        if (room < 0) {
            return room;
        }
        if (value instanceof String said) {
            return room - said.length() - 2;
        }
        if (value instanceof List<?> items) {
            long rest = room - 2;

            for (Object item : items) {
                rest = rest < 0 ? rest : left(item, rest - 1);
            }
            return rest;
        }
        if (value instanceof Map<?, ?> fields) {
            long rest = room - 2;

            for (Map.Entry<?, ?> field : fields.entrySet()) {
                rest = left(field.getValue(), rest - field.getKey().toString().length() - 4);
            }
            return rest;
        }
        return room - 8;
    }

    /** Refuses a value as it is written that its type does not take, and says which part of it. */
    void check(GraphQLInputType type, Value<?> value) {
        GraphQLType held = bare(type);

        if (value instanceof VariableReference) {
            return;
        }
        if (value instanceof NullValue) {
            if (type instanceof GraphQLNonNull) {
                throw new Unfit(value);
            }
        } else if (held instanceof GraphQLList list) {
            // One value where a list is taken is a list of it.
            if (value instanceof ArrayValue items) {
                items.getValues().forEach(item -> check(itemOf(list), item));
            } else {
                check(itemOf(list), value);
            }
        } else if (held instanceof GraphQLInputObjectType object) {
            checkFields(object, value);
        } else if (leaf(held, value) == NONE) {
            throw new Unfit(value);
        }
    }

    private void checkFields(GraphQLInputObjectType type, Value<?> value) {
        if (!(value instanceof ObjectValue object)) {
            throw new Unfit(value);
        }

        Map<String, Value<?>> given = given(object);

        if (type.getFields().stream()
                .anyMatch(field -> isNeeded(field) && !given.containsKey(field.getName()))) {
            throw new Unfit(value);
        }
        for (ObjectField each : object.getObjectFields()) {
            GraphQLInputObjectField field = type.getField(each.getName());

            if (field == null) {
                throw new Unfit(each);
            }
            check(field.getType(), each.getValue());
        }
    }

    private static boolean isNeeded(GraphQLInputObjectField field) {
        return field.getType() instanceof GraphQLNonNull && !field.hasSetDefaultValue();
    }

    private static Map<String, Value<?>> given(ObjectValue object) {
        Map<String, Value<?>> given = new LinkedHashMap<>();

        object.getObjectFields().forEach(field -> given.put(field.getName(), field.getValue()));
        return given;
    }

    /**
     * The variables as they are declared, each with what was sent for it or its default. One with
     * neither is not there. Refuses the first that does not hold what it is declared to, by where
     * it is declared.
     */
    Map<String, Object> variables(
            GraphQLSchema schema, List<VariableDefinition> declared, Map<String, Object> sent) {
        Map<String, Object> read = new LinkedHashMap<>();

        for (VariableDefinition variable : declared) {
            String name = variable.getName();
            GraphQLInputType type = GraphCheck.typed(schema, variable.getType());

            if (sent.containsKey(name)) {
                Object value = sent(type, sent.get(name));

                if (value == NONE) {
                    throw new Unfit(variable);
                }
                read.put(name, value);
            } else if (variable.getDefaultValue() != null) {
                read.put(name, written(type, variable.getDefaultValue(), Map.of()));
            } else if (type instanceof GraphQLNonNull) {
                throw new Unfit(variable);
            }
        }
        return read;
    }

    /**
     * What a field or a directive is handed, by the name of each argument, in the schema's order.
     * One that is not given and has no default is not there.
     */
    Map<String, Object> arguments(
            List<GraphQLArgument> taken,
            List<Argument> given,
            Node<?> asks,
            Map<String, Object> variables) {
        Map<String, Object> read = new LinkedHashMap<>();

        for (GraphQLArgument argument : taken) {
            Value<?> value =
                    given.stream()
                            .filter(each -> each.getName().equals(argument.getName()))
                            .findFirst()
                            .<Value<?>>map(Argument::getValue)
                            .orElse(null);

            if (isLeftOut(value, variables)) {
                // A variable that was not sent leaves a place where nothing may not stand.
                if (argument.getType() instanceof GraphQLNonNull) {
                    throw new Unfit(value == null ? asks : value);
                }
                continue;
            }

            Object held = written(argument.getType(), value, variables);

            if (held == NONE) {
                throw new Unfit(value);
            }
            read.put(argument.getName(), held);
        }
        return read;
    }

    private static boolean isLeftOut(Value<?> value, Map<String, Object> variables) {
        return value == null
                || (value instanceof VariableReference variable
                        && !variables.containsKey(variable.getName()));
    }

    /** A value as it is written, with the variables in it read. */
    private Object written(
            GraphQLInputType type, Value<?> value, Map<String, Object> variables) {
        GraphQLType held = bare(type);
        Object read;

        if (value instanceof VariableReference variable) {
            read = variables.get(variable.getName());
        } else if (value instanceof NullValue) {
            read = null;
        } else if (held instanceof GraphQLList list) {
            List<?> items =
                    value instanceof ArrayValue array ? array.getValues() : List.of(value);

            // A variable that was not sent leaves a field out, and in a list it leaves null.
            return eachOf(items, item -> written(itemOf(list), (Value<?>) item, variables));
        } else if (held instanceof GraphQLInputObjectType object) {
            return writtenFields(object, (ObjectValue) value, variables);
        } else {
            read = leaf(held, value);
        }
        return read == null && type instanceof GraphQLNonNull ? NONE : read;
    }

    private Object writtenFields(
            GraphQLInputObjectType type, ObjectValue object, Map<String, Object> variables) {
        Map<String, Value<?>> given = given(object);
        Map<String, Object> read = new LinkedHashMap<>();

        for (GraphQLInputObjectField field : type.getFields()) {
            Value<?> value = given.get(field.getName());
            Object held =
                    isLeftOut(value, variables)
                            ? unsaid(field)
                            : written(field.getType(), value, variables);

            if (held == NONE) {
                return NONE;
            }
            put(read, field, held);
        }
        return read;
    }

    /**
     * A field nothing was said of is not there. Put there as null, a change that says nothing of a
     * field would blank it.
     */
    private static void put(
            Map<String, Object> read, GraphQLInputObjectField field, Object held) {
        if (held != UNSAID) {
            read.put(field.getName(), held);
        }
    }

    /** Each item of a list, read, or {@link #NONE} where one of them is. */
    private static Object eachOf(List<?> items, Function<Object, Object> one) {
        List<Object> read = new ArrayList<>();

        for (Object item : items) {
            Object held = one.apply(item);

            if (held == NONE) {
                return NONE;
            }
            read.add(held);
        }
        return read;
    }

    /** What a list holds. Of an input, that is always something that can be sent. */
    private static GraphQLInputType itemOf(GraphQLList list) {
        return (GraphQLInputType) list.getWrappedType();
    }

    /** What a field of an object holds that says nothing of it: its default, where it has one. */
    private Object unsaid(GraphQLInputObjectField field) {
        InputValueWithState value = field.getInputFieldDefaultValue();

        if (isNeeded(field)) {
            return NONE;
        }
        return value.isSet()
                ? written(field.getType(), (Value<?>) value.getValue(), Map.of())
                : UNSAID;
    }

    /** A value as it was sent, in JSON, or {@link #NONE} where its type does not take it. */
    private Object sent(GraphQLInputType type, Object value) {
        GraphQLType held = bare(type);

        if (value == null) {
            return type instanceof GraphQLNonNull ? NONE : null;
        }
        if (held instanceof GraphQLList list) {
            List<?> items = value instanceof List<?> all ? all : List.of(value);

            return eachOf(items, item -> sent(itemOf(list), item));
        }
        if (held instanceof GraphQLInputObjectType object) {
            return value instanceof Map<?, ?> map ? sentFields(object, map) : NONE;
        }
        if (held instanceof GraphQLEnumType options) {
            return value instanceof String name && options.getValue(name) != null ? name : NONE;
        }
        if (held == Scalars.GraphQLBoolean) {
            return value instanceof Boolean ? value : NONE;
        }
${
  isSubgraph
    ? java`
        GraphEntities entities = GraphEntities.of(held);

        if (entities != null) {
            return orNone(entities.represented(value));
        }
`
    : ""
}        if (value instanceof Double number) {
            boolean isAnother = isExact && held == Scalars.GraphQLID && isRounded(number);

            return number.isInfinite() || isAnother
                    ? NONE
                    : number(held, number, Numbers.text(number));
        }
        return value instanceof String && !isNumber(held) ? value : NONE;
    }

    private Object sentFields(GraphQLInputObjectType type, Map<?, ?> map) {
        Map<String, Object> read = new LinkedHashMap<>();

        if (!map.keySet().stream().allMatch(name -> type.getField(name.toString()) != null)) {
            return NONE;
        }
        for (GraphQLInputObjectField field : type.getFields()) {
            Object held =
                    map.containsKey(field.getName())
                            ? sent(field.getType(), map.get(field.getName()))
                            : unsaid(field);

            if (held == NONE) {
                return NONE;
            }
            put(read, field, held);
        }
        return read;
    }

    /** A value with nothing inside it, as it is written in a document. */
    private Object leaf(GraphQLType type, Value<?> value) {
        if (type instanceof GraphQLEnumType options) {
            return value instanceof EnumValue option && options.getValue(option.getName()) != null
                    ? option.getName()
                    : NONE;
        }
        if (type == Scalars.GraphQLBoolean) {
            return value instanceof BooleanValue said ? said.isValue() : NONE;
        }
${
  isSubgraph
    ? java`
        GraphEntities entities = GraphEntities.of(type);

        if (entities != null) {
            return orNone(entities.represented(GraphEntities.inDocument(value, text::said)));
        }
`
    : ""
}        if (value instanceof IntValue number) {
            // A key is the digits as they are written, however many there are.
            return number(type, number.getValue().doubleValue(), text.said(number));
        }
        if (value instanceof FloatValue number) {
            return type == Scalars.GraphQLFloat ? number.getValue().doubleValue() : NONE;
        }
        return value instanceof StringValue said && !isNumber(type) ? said.getValue() : NONE;
    }

${
  isSubgraph
    ? java`    /** A representation, or that the value is none. */
    private static Object orNone(GraphEntities.Named named) {
        return named == null ? NONE : named;
    }

`
    : ""
}    private static boolean isNumber(GraphQLType type) {
        return type == Scalars.GraphQLInt || type == Scalars.GraphQLFloat;
    }

    /** A number where one is taken. Text and a moment are none, and a key may be a whole one. */
    private static Object number(GraphQLType type, double number, String digits) {
        boolean whole = number == Math.rint(number);

        if (type == Scalars.GraphQLFloat) {
            return number;
        }
        if (type == Scalars.GraphQLInt) {
            return whole && number >= MIN_INT && number <= MAX_INT ? number : NONE;
        }
        return type == Scalars.GraphQLID && whole ? digits : NONE;
    }

    private static GraphQLType bare(GraphQLType type) {
        return type instanceof GraphQLNonNull needed ? needed.getWrappedType() : type;
    }
}
`,
  },
  {
    name: "GraphRun",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;

import graphql.Directives;
import graphql.Scalars;
import graphql.language.Argument;
import graphql.language.Directive;
import graphql.language.DirectivesContainer;
import graphql.language.Document;
import graphql.language.Field;
import graphql.language.FragmentDefinition;
import graphql.language.FragmentSpread;
import graphql.language.InlineFragment;
import graphql.language.Node;
import graphql.language.OperationDefinition;
import graphql.language.Selection;
import graphql.language.SelectionSet;
${
  isSubgraph
    ? java`import graphql.language.TypeName;
import graphql.schema.GraphQLCompositeType;
`
    : ""
}import graphql.schema.GraphQLEnumType;
import graphql.schema.GraphQLFieldDefinition;
import graphql.schema.GraphQLInputObjectType;
import graphql.schema.GraphQLList;
import graphql.schema.GraphQLNonNull;
import graphql.schema.GraphQLObjectType;
import graphql.schema.GraphQLType;
import graphql.schema.GraphQLTypeUtil;
${
  isSubgraph
    ? java`import graphql.schema.GraphQLUnionType;
`
    : ""
}
/**
 * One query or mutation, run: a field that answers a record or a page, and one that writes, asks
 * the handler its own route asks.
 *
 * <p>One after another, in the order the query has them. So at any moment a query asks a database
 * for what one request to the routes asks, and takes one connection however many lists it has. The
 * library would run a query too, with a fetcher for each field. It would read each number into what
 * Java has for one, choose the order itself, and say what went wrong in words of its own.
 *
 * <p>So it is with writes, where the language asks for that order: each is made, and all that is
 * asked of the record it answers is read, before the next is begun. One that is refused is that
 * field's error, and the ones before it and after it are made.
 *
 * <p>Once a handler has failed the request is a failure, whatever the rest would say, and no other
 * is asked: storage that does not answer would be waited for two hundred times over, and a caller
 * who is told that the request failed is not to find that more of it was written since. What the
 * query still comes to is put on record, with the status the request is answered with.
 */
final class GraphRun {
    /** What a refusal says in an answer, by the status a route answers it with. */
    private static final Map<Integer, String> SENTENCES =
            Map.of(
                    401, "Not answered: the service could not identify who is asking.",
                    403, "Not answered: this is not open to whoever is asking.",
                    422, "Not answered: what was asked for could not be read.");

    /** What a refused write says, likewise. A write is answered no other status but a success. */
    private static final Map<Integer, String> UNWRITTEN =
            Map.of(
                    401, "Not written: the service could not identify who is asking.",
                    403, "Not written: this is not open to whoever is asking.",
                    409, "Not written: it does not go with what is held now.",
                    412, "Not written: the record has changed since the version that was named.",
                    413, "Not written: what was sent is more than this takes.",
                    422, "Not written: what was sent is not what this takes.");

    private static final String UNFIT =
            "Not answered: what is held here is not what the schema says this field holds.";

    /** The ways a filter narrows by a field, and what each adds to its name as a parameter. */
    private static final List<String[]> WAYS =
            List.of(
                    new String[] {"is", ""},
                    new String[] {"from", ".from"},
                    new String[] {"to", ".to"},
                    new String[] {"contains", ".contains"});

    /** Nothing where the schema says there always is something: what holds it is nothing too. */
    private static final class Hollow extends RuntimeException {
        private static final long serialVersionUID = 1L;

        Hollow() {
            super("hollow", null, false, false);
        }
    }

    /** The places a field is asked for at, and where its value goes in the answer. */
    private record Spot(List<Field> fields, List<Object> path) {
        Spot in(Object step) {
            return new Spot(fields, below(path, step));
        }
    }

    private final Graph graph;
    private final GraphFields roots;
    private final Map<String, Handlers<?, ?, ?>> handlers;
    private final GraphText text;
    private final GraphValues values;
    private final Map<String, FragmentDefinition> fragments;
    private final Map<String, Object> variables;
    private final Intake.By by;
    private final List<Map<String, Object>> errors = new ArrayList<>();

    /**
     * One call for a record however many fields point at it, and so one entry on record. For this
     * request and no longer: the next is somebody else's. And no longer than to the next write:
     * what was read before one may be what it changed, or be out of the caller's reach since.
     */
    private final Map<List<String>, Answer> held = new HashMap<>();

    /**
     * What the writes of the request may still be handed, all together: what one body may be. A
     * document names one variable in as many writes as it likes, and as often in each, so what it
     * hands them has no bound in how long it is. Each given a body's worth would be read, checked
     * and answered for apart, ten times what a request to a route may ask for.
     */
    private long room = Bodies.MAX_BYTES;

    /** What the first handler to say so asks a caller to come back with, or null. */
    private String challenge;

    /** What a handler failed with first, or null. */
    private Throwable failed;

    /** Whether something could not be put on record once it had, and no more is tried. */
    private boolean isUnkept;

    /**
     * What the fields at one place ask for below them, found once. A list in a record has an
     * element for each thing that was stored in it, which no limit of a query counts. Found again
     * for each, a selection of hundreds of fields over a list of thousands was tens of millions of
     * steps for one request of a few thousand characters.
${
  isSubgraph
    ? java`     * By the type of the record as well: what a gateway asks for at one place is of several.
     */
    private final Map<List<Field>, Map<GraphQLObjectType, Map<String, List<Field>>>> insides =
            new IdentityHashMap<>();
`
    : java`     */
    private final Map<List<Field>, Map<String, List<Field>>> insides = new IdentityHashMap<>();
`
}
    /**
     * @param variables what each variable of the operation holds, as it is declared
     * @param by who sent the query, which each handler is handed: what they may is its to say
     */
    GraphRun(
            Graph graph,
            Document document,
            GraphText text,
            Map<String, Object> variables,
            Intake.By by) {
        this.graph = graph;
        this.roots = graph.fields();
        this.handlers = graph.handlers();
        this.text = text;
        this.values = new GraphValues(text);
        this.fragments = GraphWalk.fragments(document);
        this.variables = variables;
        this.by = by;
    }

    /** What the answer says to come back with, where a handler could not tell who was asking. */
    String challenge() {
        return challenge;
    }

    private static List<Object> below(List<Object> path, Object step) {
        List<Object> longer = new ArrayList<>(path);

        longer.add(step);
        return longer;
    }

    // ---- What a query hands its fields, read before any is asked ------------------------------

    /**
     * Reads everything the operation hands a field or a directive, and refuses the first that
     * cannot be read.
     *
     * <p>The rules a document is held to cannot say. A variable that may be null, with a default,
     * may stand where null may not, since left out it is its default. Sent as null it is null, and
     * that would be found out at the field, after others have been asked and put on record. It goes
     * where the run will: not into what {@code @skip} and {@code @include} leave out, and into a
     * fragment once.
     */
    void read(OperationDefinition operation) {
        read(operation.getSelectionSet(), graph.rootOf(operation), new HashSet<>());
    }

${
  isSubgraph
    ? java`    private void read(SelectionSet set, GraphQLCompositeType within, Set<String> through) {
`
    : java`    private void read(SelectionSet set, GraphQLObjectType within, Set<String> through) {
`
}        for (Selection<?> selection : selections(set)) {
            if (!isIncluded((DirectivesContainer<?>) selection)) {
                continue;
            }
            if (selection instanceof Field field) {
${
  isSubgraph
    ? java`                GraphQLFieldDefinition definition =
                        within instanceof GraphQLObjectType type
                                ? type.getFieldDefinition(field.getName())
                                : null;
`
    : java`                GraphQLFieldDefinition definition = within.getFieldDefinition(field.getName());
`
}
                // One the type does not have is __typename, which takes nothing.
                if (definition != null) {
                    arguments(definition, field);
                    if (GraphQLTypeUtil.unwrapAll(definition.getType())
                            instanceof ${isSubgraph ? "GraphQLCompositeType" : "GraphQLObjectType"} inside) {
                        read(field.getSelectionSet(), inside, through);
                    }
                }
            } else if (selection instanceof InlineFragment fragment) {
${
  isSubgraph
    ? java`                read(
                        fragment.getSelectionSet(),
                        fragment.getTypeCondition() == null
                                ? within
                                : named(fragment.getTypeCondition()),
                        through);
            } else if (selection instanceof FragmentSpread spread
                    && through.add(spread.getName())) {
                FragmentDefinition fragment = fragments.get(spread.getName());

                read(fragment.getSelectionSet(), named(fragment.getTypeCondition()), through);
            }
        }
    }

    /** The type a fragment is on: an object, or the records a gateway asks for, of several. */
    private GraphQLCompositeType named(TypeName condition) {
        return (GraphQLCompositeType) graph.schema().getType(condition.getName());
    }

    /** Whether a fragment on a type is asked of a record of another, or of the same. */
    private boolean isOn(TypeName condition, GraphQLObjectType type) {
        return condition == null
                || condition.getName().equals(type.getName())
                || (named(condition) instanceof GraphQLUnionType several
                        && graph.schema().isPossibleType(several, type));
    }
`
    : java`                // Of the type it stands in: the schema has no other that could be meant.
                read(fragment.getSelectionSet(), within, through);
            } else if (selection instanceof FragmentSpread spread
                    && through.add(spread.getName())) {
                read(fragments.get(spread.getName()).getSelectionSet(), within, through);
            }
        }
    }
`
}
    private static List<Selection<?>> selections(SelectionSet set) {
        List<Selection<?>> all = new ArrayList<>();

        set.getSelections().forEach(all::add);
        return all;
    }

    private Map<String, Object> arguments(GraphQLFieldDefinition definition, Field field) {
        return values.arguments(
                definition.getArguments(), field.getArguments(), field, variables);
    }

    private boolean isIncluded(DirectivesContainer<?> selection) {
        return !Boolean.TRUE.equals(told("skip", selection))
                && !Boolean.FALSE.equals(told("include", selection));
    }

    private Object told(String name, DirectivesContainer<?> selection) {
        for (Directive directive : selection.getDirectives()) {
            if (directive.getName().equals(name)) {
                List<Argument> given = directive.getArguments();

                return values.arguments(
                                Directives.SkipDirective.getArguments(),
                                given,
                                (Node<?>) directive,
                                variables)
                        .get("if");
            }
        }
        return null;
    }

    // ---- The run ------------------------------------------------------------------------------

    /**
     * What the operation answers: its data, and an error for each field that has none. Throws what
     * a handler failed with: nothing of it is for a caller, and nor is what the others said.
     */
    Map<String, Object> answer(OperationDefinition operation) {
        Map<String, Object> body = new LinkedHashMap<>();

        body.put(
                "data",
                object(
                        graph.rootOf(operation),
                        null,
                        asked(List.of(operation.getSelectionSet())${isSubgraph ? java`, graph.rootOf(operation)` : ""}),
                        List.of()));
        if (failed instanceof Error error) {
            throw error;
        }
        if (failed != null) {
            throw (RuntimeException) failed;
        }
        if (!errors.isEmpty()) {
            body.put("errors", errors);
        }
        return body;
    }

    private Map<String, Object> object(
            GraphQLObjectType type,
            Map<?, ?> record,
            Map<String, List<Field>> asked,
            List<Object> path) {
        Map<String, Object> made = new LinkedHashMap<>();

        asked.forEach(
                (name, fields) ->
                        made.put(name, field(type, record, new Spot(fields, below(path, name)))));
        return made;
    }

    /** What selections that are answered as one ask for, by what each field is answered as. */
${
  isSubgraph
    ? java`    private Map<String, List<Field>> asked(List<SelectionSet> sets, GraphQLObjectType type) {
`
    : java`    private Map<String, List<Field>> asked(List<SelectionSet> sets) {
`
}        Map<String, List<Field>> asked = new LinkedHashMap<>();
        Set<String> through = new HashSet<>();

        sets.forEach(set -> gather(set, ${isSubgraph ? java`type, ` : ""}asked, through));
        return asked;
    }

    /**
     * What the fields at one place ask for below them. The same for every record they are asked
     * of: it is of the document and the variables, and of nothing a record holds.
     */
${
  isSubgraph
    ? java`    private Map<String, List<Field>> inside(List<Field> fields, GraphQLObjectType type) {
        return insides.computeIfAbsent(fields, each -> new IdentityHashMap<>())
                .computeIfAbsent(
                        type,
                        each ->
                                asked(fields.stream().map(Field::getSelectionSet).toList(), each));
    }
`
    : java`    private Map<String, List<Field>> inside(List<Field> fields) {
        Map<String, List<Field>> found = insides.get(fields);

        if (found != null) {
            return found;
        }

        Map<String, List<Field>> asked =
                asked(fields.stream().map(Field::getSelectionSet).toList());

        insides.put(fields, asked);
        return asked;
    }
`
}
    /** The fields a selection asks for, by what each is answered as, in the order they come. */
${
  isSubgraph
    ? java`    private void gather(
            SelectionSet set,
            GraphQLObjectType type,
            Map<String, List<Field>> asked,
            Set<String> through) {
`
    : java`    private void gather(SelectionSet set, Map<String, List<Field>> asked, Set<String> through) {
`
}        for (Selection<?> selection : selections(set)) {
            if (!isIncluded((DirectivesContainer<?>) selection)) {
                continue;
            }
            if (selection instanceof Field field) {
                asked.computeIfAbsent(field.getResultKey(), name -> new ArrayList<>()).add(field);
${
  isSubgraph
    ? java`            } else if (selection instanceof InlineFragment fragment) {
                if (isOn(fragment.getTypeCondition(), type)) {
                    gather(fragment.getSelectionSet(), type, asked, through);
                }
            } else if (selection instanceof FragmentSpread spread
                    && through.add(spread.getName())) {
                FragmentDefinition fragment = fragments.get(spread.getName());

                if (isOn(fragment.getTypeCondition(), type)) {
                    gather(fragment.getSelectionSet(), type, asked, through);
                }
            }
`
    : java`            } else if (selection instanceof InlineFragment fragment) {
                gather(fragment.getSelectionSet(), asked, through);
            } else if (selection instanceof FragmentSpread spread
                    && through.add(spread.getName())) {
                gather(fragments.get(spread.getName()).getSelectionSet(), asked, through);
            }
`
}        }
    }

    private Object field(GraphQLObjectType within, Map<?, ?> record, Spot spot) {
        Field field = spot.fields().get(0);
        String name = field.getName();
        GraphQLFieldDefinition definition = within.getFieldDefinition(name);

        if (definition == null) {
            return within.getName();
        }

        GraphQLType type = definition.getType();

        if (record == null) {
            Map<String, Object> given = arguments(definition, field);
            // Query may have a field of the same name. The type it is asked of says which it is.
            boolean isWrite = within == graph.schema().getMutationType();

            return completed(
                    type,
                    isWrite
                            ? written(roots.writes().get(name), given, spot)
                            : found(name, given, spot),
                    spot);
        }
        if (roots.isVersion(within.getName(), name)) {
            return Versions.of(record);
        }

        GraphFields.Follow follow = roots.follow(within.getName(), name);

        if (follow != null) {
            Object key = record.get(follow.by());

            // A field that points at nothing has no record to ask for.
            return completed(type, key == null ? null : one(follow.type(), said(key), spot), spot);
        }

        Object value = record.get(name);

        return completed(type, fits(type, value) ? value : refused(UNFIT, "unfit", spot), spot);
    }

    /** What a field of Query answers: a record, or a page. */
    private Object found(String name, Map<String, Object> given, Spot spot) {
${
  isSubgraph
    ? java`        if (name.equals(GraphEntities.SERVICE)) {
            return Map.of("sdl", graph.sdl());
        }
        if (name.equals(GraphEntities.FIELD) && !roots.entities().isEmpty()) {
            return entities((List<?>) given.get("representations"), spot);
        }

`
    : ""
}        String record = roots.records().get(name);

        return record == null
                ? page(roots.lists().get(name), given, spot)
                : one(record, (String) given.get("id"), spot);
    }

${
  isSubgraph
    ? java`    /**
     * The records a gateway asked for, in the order it did. Each is a read like any other, by the
     * same handler and as the same caller, and one that is refused or is not there is nothing in
     * its own place.
     */
    private List<Object> entities(List<?> represented, Spot spot) {
        List<Object> found = new ArrayList<>();

        for (Object each : represented) {
            GraphEntities.Named named = (GraphEntities.Named) each;
            Object record = one(named.type(), named.key(), spot.in(found.size()));

            found.add(record == null ? null : new GraphEntities.Held(named.type(), record));
        }
        return found;
    }

`
    : ""
}    /** A value as its field answers it: each object in it with the fields that are asked of it. */
    private Object completed(GraphQLType type, Object value, Spot spot) {
        if (type instanceof GraphQLNonNull needed) {
            Object made = completed(needed.getWrappedType(), value, spot);

            if (made == null) {
                throw new Hollow();
            }
            return made;
        }
        if (value == null) {
            return null;
        }
        try {
            if (type instanceof GraphQLList list) {
                List<Object> made = new ArrayList<>();

                for (Object item : (List<?>) value) {
                    made.add(completed(list.getWrappedType(), item, spot.in(made.size())));
                }
                return made;
            }
${
  isSubgraph
    ? java`            if (value instanceof GraphEntities.Held held) {
                return completed(
                        graph.schema().getObjectType(held.type()), held.record(), spot);
            }
            return type instanceof GraphQLObjectType object
                    ? object(object, (Map<?, ?>) value, inside(spot.fields(), object), spot.path())
                    : leaf(type, value);
`
    : java`            return type instanceof GraphQLObjectType object
                    ? object(object, (Map<?, ?>) value, inside(spot.fields()), spot.path())
                    : leaf(type, value);
`
}        } catch (Hollow hollow) {
            return null;
        }
    }

    /**
     * Whether a value that is held can be answered as what the schema says its field holds. A route
     * hands it over as it is held, having nothing to hold it to, and a query has a schema. A record
     * is looked at no further than that it is one: each of its fields is asked this in its turn.
     */
    private static boolean fits(GraphQLType type, Object value) {
        if (type instanceof GraphQLNonNull needed) {
            return value != null && fits(needed.getWrappedType(), value);
        }
        if (value == null) {
            return true;
        }
        if (type instanceof GraphQLList list) {
            return value instanceof List<?> items
                    && items.stream().allMatch(item -> fits(list.getWrappedType(), item));
        }
        if (type instanceof GraphQLObjectType) {
            return value instanceof Map<?, ?>;
        }
        if (type instanceof GraphQLEnumType options) {
            return options.getValue(value.toString()) != null;
        }
        if (type == Scalars.GraphQLInt) {
            return value instanceof Number number && number.doubleValue() == number.intValue();
        }
        if (type == Scalars.GraphQLFloat) {
            return value instanceof Number;
        }
        return type == Scalars.GraphQLBoolean
                ? value instanceof Boolean
                : value instanceof String || (type == Scalars.GraphQLID && value instanceof Number);
    }

    /** A key is text in an answer, whatever it is where it is held. */
    private static Object leaf(GraphQLType type, Object value) {
        return type == Scalars.GraphQLID ? said(value) : value;
    }

    /** A value as text: a number as JavaScript writes it. */
    static String said(Object value) {
        if (!(value instanceof Double number)) {
            return value.toString();
        }
        // No number a document can hold is written so but one that is past the largest there is.
        return number.isInfinite() ? (number < 0 ? "-Infinity" : "Infinity") : Numbers.text(number);
    }

    // ---- What the handlers are asked ----------------------------------------------------------

    /**
     * A key as a handler is asked by it, and as it is on record. One that is longer than a route
     * could be sent is ended with what no key holds: see {@link #cut}. One with half of a pair of
     * code units in it is handed on as it is. No key holds that either, and {@link KeyType} says
     * so: written as some whole character it would be another key, and might name a record.
     */
    static String keyed(String asked) {
        return cut(asked, Graph.MAX_KEY);
    }

    /**
     * Text no longer than it may be. Cut and left at that, it would be some other text, and name
     * what nobody asked for. So it is ended with U+0000, which is in no key and no version.
     */
    private static String cut(String text, int most) {
        return text.length() > most ? text.substring(0, most) + "\0" : text;
    }

    /**
     * What a write answers: the record as it is stored, true for one it removed, null where there
     * is no such record or it is not the caller's to read, and otherwise nothing and why.
     */
    private Object written(GraphFields.Write write, Map<String, Object> given, Spot spot) {
        Handlers<?, ?, ?> handler = handlers.get(write.type());
        String key = given.get("id") instanceof String id ? keyed(id) : null;
        String version =
                given.get("ifMatch") instanceof String match ? cut(match, Graph.MAX_MATCH) : null;
        Supplier<Object> body = handed(given.get("input"));
        Answer answer =
                answered(
                        write.type(),
                        write.operation(),
                        key,
                        () ->
                                switch (write.operation()) {
                                    case CREATE -> handler.create(by, body);
                                    case UPDATE -> handler.replace(by, key, body, version);
                                    case REVISE -> handler.revise(by, key, body, version);
                                    case REMOVE -> handler.remove(by, key, version);
                                    case READ, LIST ->
                                            throw new IllegalStateException(
                                                    "No field of Mutation only reads.");
                                });

        // Made, or not known to be: whatever is asked for from here on is read again.
        held.clear();
        return switch (answer.status()) {
            case 200, 201 -> answer.body();
            case 204 -> true;
            case 404 -> null;
            default -> unwritten(write, answer, spot);
        };
    }

    private Object unwritten(GraphFields.Write write, Answer answer, Spot spot) {
        String said = UNWRITTEN.get(answer.status());

        if (said == null) {
            failed =
                    new IllegalStateException(
                            "A write of "
                                    + write.type()
                                    + " was answered "
                                    + answer.status()
                                    + ", which none is.");
            return null;
        }
        return refused(answer, said, spot);
    }

    /**
     * An input as the body a handler reads, for it to judge: once it is asked for, which is not
     * before it is known that the caller may send one. It is measured then and not before, so a
     * write its caller may not make takes none of the room from the ones after it. One there is
     * no room left for is refused as a body that is too large is, and leaves the room as it was.
     * A handler asks for its input once.
     */
    private Supplier<Object> handed(Object input) {
        // One that removes takes none, and leaves the room alone.
        if (input == null) {
            return () -> null;
        }
        return () -> {
            long rest = GraphValues.left(input, room);

            if (rest < 0) {
                throw new Refused(Answer.TOO_LARGE);
            }
            room = rest;
            return input;
        };
    }

    /** The record of a key, or null where there is none that is the caller's. */
    private Object one(String type, String asked, Spot spot) {
        String key = keyed(asked);
        Answer answer =
                held.computeIfAbsent(
                        List.of(type, key),
                        name ->
                                answered(
                                        type,
                                        Operation.READ,
                                        key,
                                        () -> handlers.get(type).read(by, key)));

        return answer.status() == 404 ? null : body(answer, spot);
    }

    private Answer list(String type, String query) {
        return answered(
                type, Operation.LIST, null, () -> handlers.get(type).list(by, query));
    }

    /**
     * What a handler answers, or that there is nothing where it fails or one has before it. What is
     * made of that is sent to nobody: see {@link #answer}.
     */
    private Answer answered(
            String type, Operation operation, String key, Supplier<Answer> handler) {
        if (failed == null) {
            try {
                return handler.get();
            } catch (RuntimeException | Error failure) {
                // On record already, by the handler.
                failed = failure;
            }
        } else if (!isUnkept) {
            try {
                handlers.get(type).unasked(operation, key, by, 500);
            } catch (RuntimeException unkept) {
                isUnkept = true;
                failed.addSuppressed(unkept);
            }
        }
        return Answer.NOT_FOUND;
    }

    /**
     * A page, asked for as the routes are asked. A filter may hold what they have no parameter to
     * be told by: a field given with nothing in it, which would narrow nothing and look as if it
     * had. Its handler is then asked with that field named twice, which it refuses whatever is in
     * it. So a caller it does not know is told what they are told of any list, and any other what
     * was wrong with the filter.
     */
    private Object page(String type, Map<String, Object> given, Spot spot) {
        List<Issue> empty = new ArrayList<>();
        List<String> query = new ArrayList<>();
        Map<?, ?> filter = given.get("filter") instanceof Map<?, ?> map ? map : Map.of();

        // In the order the schema has the fields, whatever order they were sent in.
        for (Map.Entry<?, ?> narrowed : filter.entrySet()) {
            if (narrowed.getValue() instanceof Map<?, ?> by) {
                int before = query.size();

                for (String[] way : WAYS) {
                    add(query, narrowed.getKey() + way[1], by.get(way[0]));
                }
                if (query.size() == before) {
                    empty.add(
                            new Issue(
                                    "filter." + narrowed.getKey(),
                                    "Given with nothing in it, which narrows nothing"));
                }
            }
        }
        if (given.get("sort") instanceof Map<?, ?> sort) {
            String direction = Boolean.TRUE.equals(sort.get("descending")) ? "-" : "";

            add(query, "sort", direction + sort.get("by"));
        }
        for (String name : Arrays.asList("limit", "offset", "after")) {
            add(query, name, given.get(name));
        }
        if (empty.isEmpty()) {
            return body(list(type, String.join("&", query)), spot);
        }

        String twice = Texts.encoded(empty.get(0).path().substring("filter.".length())) + "=";
        Answer answer = list(type, twice + "&" + twice);

        return body(
                answer.status() == 401 || answer.status() == 403 ? answer : Answer.invalid(empty),
                spot);
    }

    private static void add(List<String> query, String name, Object value) {
        if (value != null) {
            query.add(Texts.encoded(name) + "=" + Texts.encoded(Texts.wellFormed(said(value))));
        }
    }

    /** What a handler answered, or nothing and the error of the field that asked it. */
    private Object body(Answer answer, Spot spot) {
        return answer.status() == 200
                ? answer.body()
                : refused(
                        answer, SENTENCES.getOrDefault(answer.status(), "Not answered."), spot);
    }

    /** Nothing, and the handler's refusal as the error of the field that asked it. */
    private Object refused(Answer answer, String said, Spot spot) {
        String asked = answer.headers().get(Access.CHALLENGE);

        if (challenge == null && asked != null && !asked.isEmpty()) {
            challenge = asked;
        }
        return refused(said, answer.body(), spot);
    }

    private Object refused(String message, String error, Spot spot) {
        return refused(message, Map.of("error", error), spot);
    }

    /** Keeps an error, with the handler's own body under {@code extensions}, word for word. */
    private Object refused(String message, Object extensions, Spot spot) {
        Map<String, Object> error = new LinkedHashMap<>();

        error.put("message", message);
        error.put(
                "locations",
                spot.fields().stream()
                        .map(field -> text.place(text.offset(field.getSourceLocation())))
                        .toList());
        error.put("path", spot.path());
        error.put("extensions", extensions);
        errors.add(error);
        return null;
    }
}
`,
  },
  {
    name: "GraphRoutes",
    source: java`package %KIT%;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;

/**
 * The address GraphQL is answered at. A POST and nothing else: a GET is not answered, whatever its
 * address holds, and no other method is said to be one that is not allowed.
 *
 * <p>Not under the {@code migrate} profile, where no request is answered and no routes are made.
 */
@RestController
@Profile("!migrate")
@RequestMapping(GraphRoutes.PATH)
public class GraphRoutes {
    public static final String PATH = "/graphql";

    /** The schema, as a file of the jar: it is what a client is given, and what is served. */
    static final String SCHEMA = "/schema.graphqls";
${
  isSubgraph
    ? java`
    /** What the specification of a subgraph defines, which no client and no gateway is sent. */
    static final String FEDERATION = "/federation.graphqls";
`
    : ""
}
    private final Graph graph;

    /**
     * Over the routes the schema was written from ({@link GraphServed}), and no others. A project
     * may have routes of its own for the same records, under rules of their own. Spring hands
     * every one of them here, and the graph is not to ask theirs: a field answered under a rule
     * that is not its resource's is open to whoever that rule lets by.
     */
    @Autowired
    public GraphRoutes(List<Routes> routes, Intake intake) throws IOException {
${
  isSubgraph
    ? java`        this(new Graph(schema(), federation(), GraphServed.FIELDS, served(routes), intake));
`
    : java`        this(new Graph(schema(), GraphServed.FIELDS, served(routes), intake));
`
}    }

    /** Over a graph that is made already: the tests of this class make one of the kit's notes. */
    GraphRoutes(Graph graph) {
        this.graph = graph;
    }

${
  isSubgraph
    ? java`    static String schema() throws IOException {
        return text(SCHEMA);
    }

    static String federation() throws IOException {
        return text(FEDERATION);
    }

    private static String text(String name) throws IOException {
        try (InputStream file = GraphRoutes.class.getResourceAsStream(name)) {
`
    : java`    static String schema() throws IOException {
        try (InputStream file = GraphRoutes.class.getResourceAsStream(SCHEMA)) {
`
}            return new String(file.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    /**
     * By class. One made of those routes counts as them: Spring may hand a class it made around
     * one, and a project may put its own in the place of one. Two that count for one resource
     * stop the service as it starts ({@link Graph}).
     */
    private static List<Handlers<?, ?, ?>> served(List<Routes> routes) {
        List<Handlers<?, ?, ?>> handlers = new ArrayList<>();

        routes.stream()
                .filter(each -> GraphServed.ROUTES.stream().anyMatch(own -> own.isInstance(each)))
                .forEach(each -> handlers.add(each.handlers()));
        return handlers;
    }

    @PostMapping
    ResponseEntity<byte[]> answer(HttpServletRequest request) {
        return graph.answer(request);
    }

    /** Named one by one: an OPTIONS that no route names is answered by Spring, with the methods. */
    @RequestMapping(
            method = {
                RequestMethod.GET,
                RequestMethod.HEAD,
                RequestMethod.PUT,
                RequestMethod.PATCH,
                RequestMethod.DELETE,
                RequestMethod.OPTIONS
            })
    ResponseEntity<byte[]> nothing() {
        return Answer.NOT_FOUND.response(null);
    }
}
`,
  },
  ...(isSubgraph ? SUBGRAPH_FILES : []),
];
