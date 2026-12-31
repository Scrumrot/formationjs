import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * The kit's own tests, and the one a resource's test is made of.
 *
 * A project holds its coverage to a figure (SonarQube's gate is 80% by
 * default), and code it did not write counts towards it. So the kit comes with
 * tests that hold it up by themselves, on a small resource of their own, and
 * each generated resource comes with one that takes it through its life.
 */
export const TEST_FILES: readonly KitFile[] = [
  {
    name: "RoutesContract",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * What every resource's routes are held to, on the example made from its schema: a record is
 * created, read, listed, replaced, revised and removed, and each time the storage is asked what it
 * holds. A test of one resource is this class with the resource in it.
 */
public abstract class RoutesContract<K, R, I> {
    private static final ListOrder<?> UNSORTED = new ListOrder<>(null, List.of(), false, true);

    private final Resource<K, R, I> resource;
    private final String path;
    private final Repository<K, R, I> repository;
    private final Routes routes;
    private final MockMvc server;
    private final Map<String, Object> example;

    protected <T extends Repository<K, R, I>> RoutesContract(
            Resource<K, R, I> resource,
            String path,
            String example,
            T repository,
            Function<T, Routes> routes) {
        this.resource = resource;
        this.path = path;
        this.repository = repository;
        this.routes = routes.apply(repository);
        this.server = MockMvcBuilders.standaloneSetup(this.routes).build();
        this.example = object(Json.parse(read(example)));
    }

    @Test
    void storesWhatItIsSentAndSaysWhereItIs() throws Exception {
        assumeTrue(routes instanceof Routes.Created);

        MockHttpServletResponse answer = send("POST", path, example.get("create"), null);
        R stored = only();

        assertEquals(201, answer.getStatus());
        assertEquals(address(stored), answer.getHeader("Location"));
        assertEquals(Versions.of(Json.tree(stored)), answer.getHeader("ETag"));
        assertEquals(Json.text(Json.tree(stored)), answer.getContentAsString());
        assertEquals(input(object(example.get("create"))), input(sentOf(stored)));
    }

    @Test
    void storesNothingThatBreaksARule() throws Exception {
        assumeTrue(routes instanceof Routes.Created);

        List<?> cases = (List<?>) example.get("refused");

        assertFalse(cases.isEmpty());
        for (Object each : cases) {
            Map<String, Object> broken = object(each);
            Map<String, Object> body = Json.tree(example.get("create"));
            String field = broken.get("field").toString();

            body.remove(field);
            if (broken.containsKey("value")) {
                body.put(field, broken.get("value"));
            }

            MockHttpServletResponse answer = send("POST", path, body, null);

            assertEquals(422, answer.getStatus(), field + " " + broken.get("that"));
            // Of the field, or of something in it: lines, or lines.0.sku.
            String named = "{\"path\":" + Json.text(field).replaceAll("\"$", "");

            assertTrue(answer.getContentAsString().contains(named), field);
        }
        assertEquals(0, all().total());
    }

    @Test
    void readsAndListsWhatIsStored() throws Exception {
        assertTrue(routes instanceof Routes.Read || routes instanceof Routes.Listed);

        R stored = stored();
        String record = Json.text(Json.tree(stored));

        if (routes instanceof Routes.Read) {
            assertEquals(record, send("GET", address(stored), null, null).getContentAsString());
        }
        if (routes instanceof Routes.Listed) {
            String found = "{\"items\":[" + record + "],\"total\":1}";

            for (String query : queriesFor(stored)) {
                assertEquals(
                        found,
                        send("GET", path + query, null, null).getContentAsString(),
                        query);
            }
        }
    }

    /** Every way of asking for a list that has a record in it, by what the record holds. */
    private List<String> queriesFor(R stored) {
        Map<String, Object> tree = Json.tree(stored);
        List<String> queries = new ArrayList<>(List.of(""));

        for (Column<R> column : resource.columns()) {
            Object held = tree.get(column.name());

            if (column.is(Column.Use.SORT)) {
                queries.add("?sort=" + Texts.encoded(column.name()));
                queries.add("?sort=-" + Texts.encoded(column.name()));
            }
            for (Condition.Test test : Condition.Test.values()) {
                String value = held instanceof String text ? text : Json.text(held);

                // A text longer than a list can be asked for is not asked for.
                if (held != null && column.is(test.use()) && Texts.length(value) <= 200) {
                    queries.add(
                            "?" + Texts.encoded(test.nameFor(column)) + "=" + Texts.encoded(value));
                }
            }
        }
        return queries;
    }

    @Test
    void replacesARecordAndRevisesOne() throws Exception {
        assumeTrue(routes instanceof Routes.Updated);

        R before = stored();
        Map<String, Object> sent = object(example.get("replace"));

        assertEquals(200, send("PUT", address(before), sent, null).getStatus());

        R replaced = only();

        assertEquals(resource.key().apply(before), resource.key().apply(replaced));
        assertEquals(input(sent), input(sentOf(replaced)));

        // Nothing said is nothing changed.
        assertEquals(200, send("PATCH", address(before), Map.of(), null).getStatus());
        assertEquals(input(sent), input(sentOf(only())));
    }

    @Test
    void writesOverNoVersionButTheOneNamed() throws Exception {
        R stored = stored();
        String version = Versions.of(Json.tree(stored));

        if (routes instanceof Routes.Updated) {
            Object sent = example.get("replace");

            assertEquals(412, send("PUT", address(stored), sent, "\"0\"").getStatus());
            assertEquals(412, send("PATCH", address(stored), Map.of(), "\"0\"").getStatus());
            assertEquals(stored, only());
        }
        if (routes instanceof Routes.Deleted) {
            assertEquals(412, send("DELETE", address(stored), null, "\"0\"").getStatus());
            assertEquals(stored, only());
            assertEquals(204, send("DELETE", address(stored), null, version).getStatus());
            assertEquals(0, all().total());
            assertEquals(404, send("DELETE", address(stored), null, null).getStatus());
        }
    }

    private R stored() {
        Map<String, Object> body = input(object(example.get("create")));

        return repository.create(Json.as(body, resource.inputType())).orElseThrow();
    }

    private R only() {
        Page<R> page = all();

        assertEquals(1, page.total());
        return page.items().get(0);
    }

    @SuppressWarnings("unchecked")
    private Page<R> all() {
        return repository.list(
                new ListQuery<>(10, 0, null, List.of(), (ListOrder<R>) UNSORTED));
    }

    /** A body as the rules leave it, which is how two are told to say the same. */
    private Map<String, Object> input(Map<String, Object> body) {
        List<Issue> issues = new ArrayList<>();
        Object read = resource.input().read(body, "", issues);

        assertEquals(List.of(), issues);
        return object(read);
    }

    private Map<String, Object> sentOf(R record) {
        Map<String, Object> tree = Json.tree(record);

        tree.keySet().removeAll(resource.owned());
        return tree;
    }

    private String address(R record) {
        return path + "/" + Texts.encoded(resource.key().apply(record).toString());
    }

    private MockHttpServletResponse send(String method, String address, Object body, String asked)
            throws Exception {
        MockHttpServletRequestBuilder request =
                MockMvcRequestBuilders.request(HttpMethod.valueOf(method), URI.create(address));

        if (body != null) {
            request.header("Content-Type", "application/json");
            request.content(Json.text(body).getBytes(StandardCharsets.UTF_8));
        }
        if (asked != null) {
            request.header("If-Match", asked);
        }

        MockHttpServletResponse answer = server.perform(request).andReturn().getResponse();

        answer.setCharacterEncoding("UTF-8");
        return answer;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }

    private static String read(String name) {
        try (InputStream file = RoutesContract.class.getResourceAsStream(name)) {
            return new String(file.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException unread) {
            throw new UncheckedIOException(unread);
        }
    }
}
`,
  },
  {
    name: "Notes",
    test: true,
    source: java`package %KIT%;

import static %KIT%.Rules.anything;
import static %KIT%.Rules.blank;
import static %KIT%.Rules.blankOrDefaulted;
import static %KIT%.Rules.bool;
import static %KIT%.Rules.dated;
import static %KIT%.Rules.defaulted;
import static %KIT%.Rules.list;
import static %KIT%.Rules.nullable;
import static %KIT%.Rules.number;
import static %KIT%.Rules.object;
import static %KIT%.Rules.oneOf;
import static %KIT%.Rules.optional;
import static %KIT%.Rules.required;
import static %KIT%.Rules.text;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;

import com.fasterxml.jackson.annotation.JsonInclude;

import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import %KIT%.Column.Use;

/** A resource with something of every kind in it, for the kit to be tested on. */
final class Notes {
    static final String PROFILE = "kit-test";

    static final Instant NOW = Instant.parse("2030-01-21T09:30:00.123456Z");

    static final String BODY =
            "{\"slug\":\"a\",\"count\":3,\"score\":1.50,\"done\":true,"
                    + "\"at\":\"2030-01-21T09:30:00Z\","
                    + "\"on\":\"2030-01-21\",\"size\":2,\"site\":\" https://example.com/a \"}";

    enum Colour implements Choice {
        RED("red"),
        SKY_BLUE("sky blue");

        private final String value;

        Colour(String value) {
            this.value = value;
        }

        @Override
        public String value() {
            return value;
        }
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Note(
            String slug,
            Long count,
            Double score,
            boolean done,
            Instant at,
            LocalDate on,
            Long size,
            Colour colour,
            @JsonInclude String about,
            String site,
            Object extra,
            List<String> tags,
            Instant createdAt) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Input(
            String slug,
            Long count,
            Double score,
            boolean done,
            Instant at,
            LocalDate on,
            Long size,
            Colour colour,
            @JsonInclude String about,
            String site,
            Object extra,
            List<String> tags) {}

    static final Rule RULES =
            object(
                    required("slug", text().min(1, "Too short").max(12, "Too long")),
                    required("count", number("Not a number").whole("Not whole").min(1, "Too few")),
                    optional("score", number("Not a number").above(0, "Too low").step(0.1, "Off")),
                    defaulted("done", bool(), false),
                    required("at", dated(Format.INSTANT, "Not a time")),
                    required("on", dated(Format.DAY, "Not a day")),
                    optional("size", oneOf("Not a size", 1L, 2L)),
                    blankOrDefaulted("colour", oneOf("Not a colour", "red", "sky blue"), "red"),
                    nullable(
                            "about",
                            text().pattern(TextPattern.byUnit("^[a-z]+\\z"), "Not small letters")),
                    blank("site", text().format(Format.URL, "Not a URL")),
                    blank("extra", anything()),
                    optional("tags", list(text()).min(1, "None").max(2, "Too many")));

    private static final Column<Note> MADE =
            Column.of("createdAt", Kind.INSTANT, Note::createdAt, Use.RANGE, Use.SORT, Use.CURSOR);

    static final Resource<String, Note, Input> NOTE =
            new Resource<>(
                    KeyType.TEXT,
                    "slug",
                    Note::slug,
                    true,
                    Input.class,
                    RULES,
                    Set.of("createdAt"),
                    Set.of("about"),
                    List.of("at", "on"),
                    List.of(MADE),
                    List.of(
                            Column.of(
                                    "slug",
                                    Kind.TEXT,
                                    Note::slug,
                                    Use.EQUALS,
                                    Use.CONTAINS,
                                    Use.SORT,
                                    Use.CURSOR),
                            Column.of(
                                    "count",
                                    Kind.WHOLE,
                                    Note::count,
                                    Use.EQUALS,
                                    Use.RANGE,
                                    Use.SORT,
                                    Use.CURSOR),
                            Column.of(
                                    "score",
                                    Kind.NUMBER,
                                    Note::score,
                                    Use.RANGE,
                                    Use.SORT,
                                    Use.CURSOR),
                            Column.of(
                                    "done",
                                    Kind.BOOLEAN,
                                    Note::done,
                                    Use.EQUALS,
                                    Use.SORT,
                                    Use.CURSOR),
                            Column.of("on", Kind.DAY, Note::on, Use.RANGE, Use.SORT, Use.CURSOR),
                            Column.of(
                                    "colour",
                                    Kind.TEXT,
                                    Note::colour,
                                    Use.EQUALS,
                                    Use.SORT,
                                    Use.CURSOR),
                            Column.of(
                                    "about",
                                    Kind.TEXT,
                                    Note::about,
                                    Use.EQUALS,
                                    Use.CONTAINS,
                                    Use.SORT),
                            Column.of("at", Kind.INSTANT, Note::at, Use.RANGE),
                            Column.of("site", Kind.TEXT, Note::site, Use.EQUALS, Use.CONTAINS),
                            MADE));

    private Notes() {}

    /** Notes in memory, all of them made at one moment. */
    static final class Memory extends MemoryRepository<String, Note, Input> {
        Memory() {
            super(NOTE, Clock.fixed(NOW, ZoneOffset.UTC));
        }

        @Override
        protected String keyFor(Input input) {
            return input.slug();
        }

        @Override
        protected Note stored(String key, Input input, Note before, Instant now) {
            return new Note(
                    key,
                    input.count(),
                    input.score(),
                    input.done(),
                    input.at(),
                    input.on(),
                    input.size(),
                    input.colour(),
                    input.about(),
                    input.site(),
                    input.extra(),
                    input.tags(),
                    before == null ? now : before.createdAt());
        }
    }

    /** Only where it is asked for by name, so that no app that scans this package serves it. */
    @Profile(PROFILE)
    @RestController
    @RequestMapping("/notes")
    static class NoteRoutes
            implements Routes.Listed, Routes.Read, Routes.Created, Routes.Updated, Routes.Deleted {
        private final Handlers<String, Note, Input> handlers;

        NoteRoutes(Repository<String, Note, Input> repository) {
            this.handlers = new Handlers<>(NOTE, repository);
        }

        @Override
        public Handlers<?, ?, ?> handlers() {
            return handlers;
        }
    }
}
`,
  },
  {
    name: "ValuesTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** Values, read and written as JavaScript reads and writes them. */
class ValuesTest {
    @ParameterizedTest
    @CsvSource({
        "1.0, 1",
        "-0.0, 0",
        "0.1, 0.1",
        "-2.50, -2.5",
        "1e21, 1e+21",
        "123456789012345680000, 123456789012345680000",
        "0.000001, 0.000001",
        "1.5e-7, 1.5e-7",
        "2e-3, 0.002",
        "5e-324, 5e-324",
        "9007199254740993, 9007199254740992",
        "1.7976931348623157e308, 1.7976931348623157e+308"
    })
    void writesANumberInTheFewestDigits(String read, String written) {
        assertEquals("[" + written + "]", Json.text(Json.parse("[" + read + "]")));
    }

    @ParameterizedTest
    @CsvSource({
        "7, 7",
        "' 0x10 ', 16",
        "0b11, 3",
        "0o17, 15",
        "2e1, 20",
        "0b12, 9",
        "1.5, 9",
        "-1, 9",
        "x, 9"
    })
    void countsAsJavaScriptReadsANumber(String raw, long counted) {
        assertEquals(counted, Numbers.counted(raw, 9));
    }

    @Test
    void writesTextWithEveryEscapeJsonHas() {
        String text = "\"\\\\ \\\" \\b\\f\\n\\r\\t \\u0001 \\ud800 \u00e9\"";

        assertEquals(text, Json.text(Json.parse(text)));
        assertEquals(
                "[null,true,{},[],{\"a\":1}]",
                Json.text(Json.parse("[null, true, {}, [], {\"a\": 1.0}]")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "{", "[1,]", "1 2", "NaN", "{\"a\"}", "'a'"})
    void takesNothingElseForJson(String text) {
        assertThrows(IllegalArgumentException.class, () -> Json.parse(text));
    }

    @Test
    void ordersTextByCodePoint() {
        String emoji = "\ud83d\ude00";

        assertTrue(Texts.compare("\uffee", emoji) < 0);
        assertTrue(Texts.compare(emoji, "\uffee") > 0);
        assertTrue(Texts.compare("a", "b") < 0);
        assertTrue(Texts.compare("ab", "a") > 0);
        assertEquals("az\u00c9", Texts.folded("AZ\u00c9"));
        assertEquals("a", Texts.trimmed("\ufeff\u3000 a\u2028"));
        assertEquals("a%zz/", Texts.decoded("a%zz%2F"));
        assertEquals("a%2F%C3%A9'", Texts.encoded("a/\u00e9'"));
    }

    @Test
    void readsAPatternAsJavaScriptDoes() {
        assertTrue(TextPattern.byUnit("^..\\z").found("\ud83d\ude00"));
        assertTrue(TextPattern.byCharacter("^.\\z").found("\ud83d\ude00"));
        assertFalse(TextPattern.byUnit("^(?:a|b)*c\\z").found("ab".repeat(100_000)));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "https://example.com",
                "HTTP:\\\\example.com\\a b",
                "http://user:p@s@example.com:8080/?q=|",
                "http://127.1",
                "http://0x7f.1/",
                "http://[::1]:80/",
                "http://[1:2:3:4:5:6:1.2.3.4]",
                "http://ex%41mple.com",
                "http://xn--bcher-kva.example",
                "http://\u00fcber.example",
                "mailto:a@b",
                "foo://",
                "foo:///a",
                "file:///C:/a",
                "file://C:/a",
                "file://host/a"
            })
    void takesWhatABrowserTakesForAUrl(String url) {
        assertTrue(Format.URL.reads(url), url);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "example.com",
                "http://",
                "http://a b.com",
                "http://a.com:99999",
                "http://a.com:x",
                "http://256.1.1.1",
                "http://1.2.3.4.5",
                "http://1.x.09",
                "http://[1:2]",
                "http://[1::2::3]",
                "http://[::1",
                "http://[::1.2.3.400]",
                "http://a%00b",
                "http://xn--a",
                "foo://a b",
                "foo://:80",
                "file://a b/"
            })
    void refusesWhatABrowserRefusesForAUrl(String url) {
        assertFalse(Format.URL.reads(url), url);
    }

    @Test
    void readsAKeyOrFindsItIsNone() {
        UUID id = UUID.fromString("00000000-0000-4000-8000-00000000000a");

        assertEquals(id, KeyType.ID.reader().apply(id.toString().toUpperCase(Locale.ROOT)));
        assertNull(KeyType.ID.reader().apply("1-1-1-1-1"));
        assertEquals(7L, KeyType.WHOLE.reader().apply("007"));
        assertNull(KeyType.WHOLE.reader().apply("-7"));
        assertNull(KeyType.TEXT.reader().apply("a\0"));
        assertNull(KeyType.WHOLE.placed(1.5));
        assertEquals(1.0, KeyType.WHOLE.placed(1.0));
        assertEquals(id.toString(), Kind.ID.compared(id));
        assertEquals("ab", Kind.ID.compared("AB"));
        assertNull(Kind.ID.read("x"));
    }

    @Test
    void writesACursorAndReadsItBack() {
        List<Object> held = new ArrayList<>(List.of("-a", "k", 1.5, true));

        held.add(null);
        assertEquals(held, Cursors.read(Cursors.text(held)));
        // No hex, hex of no text, of no JSON, and of JSON that is no list a cursor is made of.
        for (String other :
                List.of("", "0", "5B", "ff", "7b7d", "5b5d", "5b315d", "5b6e756c6c2c5b5d5d")) {
            assertNull(Cursors.read(other), other);
        }
    }
}
`,
  },
  {
    name: "RulesTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** What a body is refused for, and in which words. */
class RulesTest {
    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            quoteCharacter = '~',
            value = {
                "slug|7|slug: Invalid input: expected string, received number",
                "slug|\"\"|slug: Too short",
                "slug|\"0123456789abc\"|slug: Too long",
                "count|null|count: Not a number",
                "count|1.5|count: Not whole",
                "count|-9007199254740992|count: Not whole, count: Too few",
                "count|1e999|count: Not a number",
                "score|0|score: Too low",
                "score|0.3|",
                "score|0.35|score: Off",
                "score|null|score: Not a number",
                "done|\"yes\"|done: Invalid input: expected boolean, received string",
                "at|\"2030-02-30T00:00:00Z\"|at: Not a time",
                "on|\"2030-02-30\"|on: Not a day",
                "size|2.0|",
                "size|3|size: Not a size",
                "colour|null|",
                "colour|\"green\"|colour: Not a colour",
                "about|\"A\"|about: Not small letters",
                "about|[]|about: Invalid input: expected string, received array",
                "site|\"nowhere\"|site: Not a URL",
                "site|{}|site: Not a URL",
                "site|null|",
                "extra|{\"any\":[1]}|",
                "tags|{}|tags: Invalid input: expected array, received object",
                "tags|[]|tags: None",
                "tags|[true]|tags.0: Invalid input: expected string, received boolean",
                "tags|[1,2,3]|tags: Too many"
            })
    void saysWhatIsWrongWithAField(String field, String value, String said) {
        Map<String, Object> body = body();

        body.put(field, ((List<?>) Json.parse("[" + value + "]")).get(0));
        assertEquals(said == null ? "" : said, issues(body));
    }

    @Test
    void asksForWhatIsMissingAndFillsWhatHasADefault() {
        Map<String, Object> body = body();
        List<Issue> none = new ArrayList<>();
        Map<?, ?> read = (Map<?, ?>) Notes.RULES.read(body, "", none);

        assertEquals(List.of(), none);
        assertEquals("red", read.get("colour"));
        assertEquals("https://example.com/a", read.get("site"));
        body.remove("about");
        assertEquals("about: Invalid input: expected string, received undefined", issues(body));
        assertEquals(": Invalid input: expected object, received null", issues(null));
        assertEquals(
                "a: Invalid input: expected nonoptional, received undefined",
                issues(Rules.object(Rules.required("a", Rules.anything())), Map.of()));
    }

    @Test
    void refusesWhatNoStorageCouldKeep() {
        Map<String, Object> body = body();

        body.put("on", "0000-01-01");
        body.put("at", "9999-12-31T23:59:59.9999995Z");
        body.put("extra", Json.parse("{\"a\\u0000\":[\"\\ud800\"]}"));
        body.put("deep", Json.parse("[".repeat(64) + "]".repeat(64)));
        assertEquals(
                "extra.a\0: Holds a character that cannot be stored,"
                        + " extra.a\0.0: Holds a character that cannot be stored,"
                        + " deep"
                        + ".0".repeat(63)
                        + ": Nested more than 64 levels deep,"
                        + " at: Must not round up into the year 10000,"
                        + " on: Must not be in the year 0000",
                said(Storable.issues(body, List.of("at", "on"))));
    }

    private static Map<String, Object> body() {
        Map<String, Object> body = Json.tree(Json.parse(Notes.BODY));

        body.put("about", null);
        return body;
    }

    private static String issues(Object body) {
        return issues(Notes.RULES, body);
    }

    private static String issues(Rule rule, Object body) {
        List<Issue> issues = new ArrayList<>();

        rule.read(body, "", issues);
        return said(issues);
    }

    private static String said(List<Issue> issues) {
        return String.join(
                ", ", issues.stream().map(issue -> issue.path() + ": " + issue.message()).toList());
    }
}
`,
  },
  {
    name: "ListsTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** What a list is asked for, and in which order it comes. */
class ListsTest {
    final Lists<String, Note> lists = new Lists<>(Notes.NOTE);
    final Repository<String, Note, Input> notes = repository();

    /** For the same to be asked of notes stored elsewhere. */
    Repository<String, Note, Input> repository() {
        return new Notes.Memory();
    }

    @BeforeEach
    void storesFourNotes() {
        store("a", 3, 1.5, null, "one");
        store("b", 1, null, "red", null);
        store("c", 2, 0.5, "sky blue", "two");
        store("D", 2, -0.0, null, null);
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "''|D,a,b,c|4",
                "limit=2|D,a|4",
                "limit=0|D|4",
                "limit=nonsense&offset=3|c|4",
                "sort=slug|D,a,b,c|4",
                "sort=-slug|c,b,a,D|4",
                "sort=count|b,D,c,a|4",
                "sort=-count|a,D,c,b|4",
                "sort=score|D,c,a,b|4",
                "sort=-score|a,c,D,b|4",
                "sort=about|a,c,D,b|4",
                "count=2|D,c|2",
                "count.from=2&count.to=2|D,c|2",
                "score.from=-0|D,a,c|3",
                "score.to=1e0|D,c|2",
                "slug.contains=d|D|1",
                "slug=d|''|0",
                "colour=sky+blue|c|1",
                "done=true|''|0",
                "done=false&offset=2|b,c|4",
                "on.from=2030-01-22|''|0",
                "createdAt.to=2030-01-21T09:30:00.1235Z|D,a,b,c|4",
                "createdAt.from=9999-12-31T23:59:59.99999999Z|''|0"
            })
    void answersWithTheRecordsAskedFor(String query, String found, long total) {
        Page<Note> page = notes.list(lists.read(query));

        assertEquals(found, String.join(",", page.items().stream().map(Note::slug).toList()));
        assertEquals(total, page.total());
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "nothing=1|nothing: Not something this list can be narrowed by",
                "count=1&count=1|count: Given more than once",
                "slug=%00|slug: Holds a character that cannot be stored",
                "count=x|count: Must be a whole number",
                "score.from=x|score.from: Must be a number",
                "done=x|done: Must be true or false",
                "on.to=x|on.to: Must be a day, as YYYY-MM-DD",
                "createdAt.to=x"
                        + "|createdAt.to: Must be a date and time in UTC, as 2030-01-21T09:30:00Z",
                "sort=x|sort: Not something this list can be sorted by",
                "sort=slug&sort=slug|sort: Given more than once",
                "after=x|after: Not a cursor this list gave",
                "after=x&after=x|after: Given more than once",
                "after=x&offset=1|after: Cannot be given with offset",
                "sort=about&after=|after: Cannot be given in this order, which is read on by offset"
            })
    void saysWhatIsWrongWithAQuery(String query, String said) {
        Refused refused = assertThrows(Refused.class, () -> lists.read(query));
        String[] parts = said.split(": ", 2);

        assertEquals(
                Json.text(Json.tree(new Issue(parts[0], parts[1]))),
                Json.text(((List<?>) ((Map<?, ?>) refused.answer().body()).get("issues")).get(0)));
    }

    @Test
    void refusesTextLongerThanAnybodyLooksFor() {
        String text = "x".repeat(200);

        assertEquals(0, notes.list(lists.read("slug.contains=" + text)).total());
        assertThrows(Refused.class, () -> lists.read("slug.contains=x" + text));
    }

    @Test
    void readsOnFromWhereThePageBeforeEnded() {
        for (String sort :
                List.of("", "sort=slug&", "sort=-count&", "sort=score&", "sort=-colour&")) {
            List<String> whole =
                    notes.list(lists.read(sort)).items().stream().map(Note::slug).toList();
            List<String> read = new ArrayList<>();
            String after = "";

            while (after != null) {
                ListQuery<Note> query = lists.read(sort + "limit=1" + after);
                Map<String, Object> page =
                        lists.answer(query, notes.list(Lists.andOneMore(query)));
                Object next = page.get("next");

                read.add(((Map<?, ?>) ((List<?>) page.get("items")).get(0)).get("slug").toString());
                after = next == null ? null : "&after=" + next;
            }
            assertEquals(whole, read);
        }
    }

    @Test
    void takesNoCursorOfAnotherOrder() {
        String after = "after=" + Cursors.text(List.of("count", "a", 3));

        assertEquals(0, notes.list(lists.read("sort=count&" + after)).items().size());
        assertThrows(Refused.class, () -> lists.read("sort=-count&" + after));
        assertThrows(
                Refused.class,
                () -> lists.read("sort=count&after=" + Cursors.text(List.of("count", "a", "x"))));
    }

    private void store(String slug, long count, Double score, String colour, String about) {
        Notes.Colour chosen =
                colour == null
                        ? null
                        : colour.equals("red") ? Notes.Colour.RED : Notes.Colour.SKY_BLUE;

        notes.create(
                new Input(
                        slug,
                        count,
                        score,
                        false,
                        Notes.NOW,
                        LocalDate.of(2030, 1, 21),
                        null,
                        chosen,
                        about,
                        null,
                        null,
                        null));
    }
}
`,
  },
  {
    name: "ServerTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.OutputStream;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Profile;
import org.springframework.test.context.ActiveProfiles;

/** The kit in the server it runs in, asked over a connection in the very bytes a client sends. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles(%PROFILES%)
class ServerTest {
    private static final String JSON = "Content-Type: application/json\r\n";

    @Autowired private Notes.Memory notes;

    @LocalServerPort private int port;

    @Profile(Notes.PROFILE)
    @Configuration
    @EnableAutoConfiguration
    @Import({KitConfiguration.class, Notes.Memory.class, Notes.NoteRoutes.class})
    static class App {}

    @BeforeEach
    void startsWithNothing() {
        for (Notes.Note note : notes.list(new Lists<>(Notes.NOTE).read("")).items()) {
            notes.remove(note.slug(), unasked -> {});
        }
    }

    @Test
    void takesARecordThroughItsLife() throws IOException {
        String body = body("a/b");
        String created = ask("POST /notes", JSON, body);

        assertTrue(created.contains("\r\nLocation: /notes/a%2Fb\r\n"), created);
        assertStatus(409, ask("POST /notes", JSON, body));
        assertStatus(200, ask("GET /notes/a%2Fb", "", ""));
        assertStatus(200, ask("GET /notes?slug.contains=[|]", "", ""));
        assertStatus(200, ask("PUT /notes/a%2Fb", JSON + "If-Match: *\r\n", body("other")));
        assertStatus(200, ask("PATCH /notes/a%2Fb", JSON, "{\"count\":9,\"score\":null}"));

        Notes.Note stored = notes.read("a/b").orElseThrow();

        assertEquals(9, stored.count());
        assertEquals(null, stored.score());
        assertStatus(204, ask("DELETE /notes/a%2Fb", "", ""));
        assertStatus(404, ask("GET /notes/a%2Fb", "", ""));
        assertEquals(0, notes.list(new Lists<>(Notes.NOTE).read("")).total());
    }

    @Test
    void writesOverNothingItDoesNotKnow() throws IOException {
        notes.create(Json.as(Json.tree(Json.parse(body("a"))), Notes.Input.class));

        String version = Versions.of(Json.tree(notes.read("a").orElseThrow()));

        assertStatus(412, ask("DELETE /notes/a", "If-Match: \"x\", nonsense\r\n", ""));
        assertStatus(412, ask("DELETE /notes/a", "If-Match: \"\u00e9\"\r\n", ""));
        assertStatus(412, ask("PATCH /notes/a", JSON + "If-Match: \"x\"\r\n", "{}"));
        assertTrue(notes.read("a").isPresent());
        assertStatus(204, ask("DELETE /notes/a", "If-Match: \"x\", W/" + version + "\r\n", ""));
    }

    @Test
    void refusesWhatIsNoRecord() throws IOException {
        assertStatus(415, ask("POST /notes", "Content-Type: text/plain\r\n", "{}"));
        assertStatus(415, ask("POST /notes", JSON + JSON, "{}"));
        assertStatus(400, ask("POST /notes", JSON, "{"));
        assertStatus(413, ask("POST /notes", JSON, " ".repeat(102_401)));
        assertStatus(422, ask("POST /notes", JSON, "[]"));
        assertStatus(422, ask("POST /notes", JSON, body("..")));
        assertEquals(0, notes.list(new Lists<>(Notes.NOTE).read("")).total());
    }

    @Test
    void answersInJsonWhereThereIsNoRoute() throws IOException {
        assertTrue(ask("GET /nowhere", "", "").endsWith("{\"error\":\"not_found\"}"));
        assertTrue(ask("GET /notes/%zz", "", "").contains("{\"error\":\"not_found\"}"));
        assertTrue(ask("PUT /notes", JSON, "{}").contains("{\"error\":\"method_not_allowed\"}"));
    }

    private static String body(String slug) {
        return Notes.BODY.replace("\"slug\":\"a\"", "\"about\":\"x\",\"slug\":\"" + slug + "\"");
    }

    private static void assertStatus(int status, String answer) {
        assertTrue(answer.startsWith("HTTP/1.1 " + status), answer);
    }

    /** Sends a request as it is given: a client library would tidy its address and its headers. */
    private String ask(String line, String headers, String body) throws IOException {
        byte[] sent = body.getBytes(StandardCharsets.UTF_8);
        String head =
                line
                        + " HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n"
                        + headers
                        + "Content-Length: "
                        + sent.length
                        + "\r\n\r\n";

        try (Socket socket = new Socket("127.0.0.1", port)) {
            OutputStream out = socket.getOutputStream();

            out.write(head.getBytes(StandardCharsets.ISO_8859_1));
            out.write(sent);
            out.flush();
            return new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
`,
  },
];
