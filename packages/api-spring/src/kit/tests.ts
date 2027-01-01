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
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.stream.Stream;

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
 *
 * <p>The records it points at, and those that point at it, are {@link Neighbours}: keys that are
 * said to be there, so that no test has to know another resource's rules.
 *
 * <p>Whoever asks has every role the resource knows of, and each record is one they are given. What
 * anybody else is answered is asked where there is a rule to ask about.
 */
public abstract class RoutesContract<K, R, I> {
    private static final ListOrder<?> UNSORTED = new ListOrder<>(null, List.of(), false, true);

    private final Resource<K, R, I> resource;
    private final String path;
    private final Repository<K, R, I> repository;
    private final Routes routes;
    private final MockMvc server;
    private final Map<String, Object> example;
    private final Neighbours neighbours;
    private final List<AuditEntry> entries = new ArrayList<>();

    /** Whoever may do all there is to do. */
    private final Caller them;

    /** Who sends the next request. */
    private Caller asking;

    /** For records in memory, in one of its own for each test. */
    protected <T extends Repository<K, R, I>> RoutesContract(
            Resource<K, R, I> resource,
            String path,
            String example,
            Function<Memory, T> repository,
            BiFunction<T, Intake, Routes> routes) {
        this(resource, path, example, new Memory(Clock.systemUTC()), repository, routes);
    }

    private <T extends Repository<K, R, I>> RoutesContract(
            Resource<K, R, I> resource,
            String path,
            String example,
            Memory memory,
            Function<Memory, T> repository,
            BiFunction<T, Intake, Routes> routes) {
        this(
                resource,
                path,
                example,
                new Neighbours.InMemory(resource, memory),
                repository.apply(memory),
                routes);
    }

    protected <T extends Repository<K, R, I>> RoutesContract(
            Resource<K, R, I> resource,
            String path,
            String example,
            Neighbours neighbours,
            T repository,
            BiFunction<T, Intake, Routes> routes) {
        this.resource = resource;
        this.path = path;
        this.neighbours = neighbours;
        this.repository = repository;
        this.them =
                new Caller(
                        "whoever-asks",
                        resource.guard().access().grants().values().stream()
                                .flatMap(grant -> grant.roles().stream())
                                .distinct()
                                .toList(),
                        null);
        this.asking = them;
        this.routes = routes.apply(repository, new Intake(headers -> asking, entries::add));
        this.server = MockMvcBuilders.standaloneSetup(this.routes).build();
        this.example = object(Json.parse(read(example)));
    }

    /** One of the example's bodies, with every record it points at there. */
    private Map<String, Object> body(String name) {
        Map<String, Object> body = Json.tree(object(example.get(name)));

        for (Scope scope : scopes()) {
            // One of those it is for, or it would be nobody's to change.
            if (scope instanceof Scope.Among among) {
                body.put(among.field(), List.of(them.subject()));
            }
            // And what it is seen through is not changed.
            if (scope instanceof Scope.Through through) {
                body.put(through.field(), object(example.get("create")).get(through.field()));
            }
        }
        for (Links.To link : resource.links().to()) {
            if (body.get(link.field()) != null) {
                String key = Json.text(body.get(link.field())).replace("\"", "");

                neighbours.pointedAt(link, key, them.subject());
            }
        }
        return body;
    }

    private Keeping keeping() {
        return resource.guard().keeping();
    }

    private List<Scope> scopes() {
        return Stream.of(keeping().read(), keeping().update(), keeping().remove())
                .filter(Objects::nonNull)
                .toList();
    }

    private boolean has(Operation operation) {
        return switch (operation) {
            case LIST -> routes instanceof Routes.Listed;
            case READ -> routes instanceof Routes.Read;
            case CREATE -> routes instanceof Routes.Created;
            case UPDATE, REVISE -> routes instanceof Routes.Updated;
            case REMOVE -> routes instanceof Routes.Deleted;
        };
    }

    /** Whether there is such an operation, and it is not closed to everybody. */
    private boolean can(Operation operation) {
        return has(operation) && resource.guard().access().refusal(operation, them) == null;
    }

    /** Asks for an operation on a record in the way that would do it, if it were let. */
    private MockHttpServletResponse ask(Operation operation, R stored) throws Exception {
        return switch (operation) {
            case LIST -> send("GET", path, null, null);
            case READ -> send("GET", address(stored), null, null);
            case CREATE -> send("POST", path, body("create"), null);
            case UPDATE -> send("PUT", address(stored), body("replace"), null);
            case REVISE -> send("PATCH", address(stored), Map.of(), null);
            case REMOVE -> send("DELETE", address(stored), null, null);
        };
    }

    /** Each operation that is not anyone's, as nobody, and as somebody who has no role. */
    @Test
    void letsInOnlyWhoTheRulesLetIn() throws Exception {
        assumeTrue(resource.guard().access().asks(), "Every operation is anyone's");

        R stored = stored();
        int refused = 0;

        for (Operation operation : Operation.values()) {
            Operation ruled = operation == Operation.REVISE ? Operation.UPDATE : operation;
            Grant grant = resource.guard().access().grants().get(ruled);

            if (has(operation) && grant.asks()) {
                asking = Caller.NOBODY;

                MockHttpServletResponse answer = ask(operation, stored);

                assertEquals(401, answer.getStatus(), operation.word());
                assertEquals("{\"error\":\"unauthenticated\"}", answer.getContentAsString());
                assertFalse(answer.getHeader("WWW-Authenticate").isEmpty());
                refused++;
            }
            if (has(operation) && !grant.equals(Grant.SIGNED_IN) && grant.asks()) {
                asking = Caller.of("somebody-else");
                assertEquals(403, ask(operation, stored).getStatus(), operation.word());
            }
        }
        asking = them;
        assertTrue(refused > 0);
        assertEquals(stored, only());
    }

    /** To anybody a record is not for there is none, whatever roles they have. */
    @Test
    void keepsARecordFromWhomItIsNotFor() throws Exception {
        assumeTrue(!scopes().isEmpty(), "Every record is everybody's");

        R stored = stored();
        int asked = 0;

        asking = new Caller("somebody-else", them.roles(), null);
        for (Operation operation : Operation.values()) {
            Scope scope =
                    switch (operation) {
                        case LIST, READ -> null;
                        case CREATE -> null;
                        case UPDATE, REVISE -> keeping().update();
                        case REMOVE -> keeping().remove();
                    };

            if (!can(operation)
                    || operation == Operation.CREATE
                    || (scope == null && keeping().read() == null)) {
                continue;
            }

            MockHttpServletResponse answer = ask(operation, stored);

            if (operation == Operation.LIST) {
                assertEquals("{\"items\":[],\"total\":0}", answer.getContentAsString());
            } else {
                // One they see and may not change is refused, and says no more than that.
                assertEquals(
                        keeping().read() == null && (can(Operation.READ) || can(Operation.LIST))
                                ? 403
                                : 404,
                        answer.getStatus(),
                        operation.word());
            }
            asked++;
        }
        asking = them;
        assertTrue(asked > 0);
        assertEquals(stored, only());
    }

    @Test
    void storesWhatItIsSentAndSaysWhereItIs() throws Exception {
        assumeTrue(can(Operation.CREATE));

        MockHttpServletResponse answer = send("POST", path, body("create"), null);
        R stored = only();

        assertEquals(201, answer.getStatus());
        assertEquals(address(stored), answer.getHeader("Location"));
        assertEquals(Versions.of(Json.tree(stored)), answer.getHeader("ETag"));
        assertEquals(Json.text(Json.tree(stored)), answer.getContentAsString());
        assertEquals(input(body("create")), input(sentOf(stored)));
    }

    /** Each field that holds another record's key, in turn, where that one record is not there. */
    @Test
    void storesNothingThatPointsAtNoRecord() throws Exception {
        List<?> cases = (List<?>) example.get("astray");

        assumeTrue(cases != null, "No field a client writes holds another record's key");
        assertFalse(cases.isEmpty());
        for (Object each : cases) {
            Map<String, Object> astray = object(each);
            Map<String, Object> body = Json.tree(body("create"));

            body.put(astray.get("field").toString(), astray.get("key"));

            MockHttpServletResponse answer = send("POST", path, body, null);

            assertEquals(422, answer.getStatus(), answer.getContentAsString());
            assertEquals(
                    "{\"error\":\"invalid\",\"issues\":[{\"path\":"
                            + Json.text(astray.get("field"))
                            + ",\"message\":"
                            + Json.text(astray.get("message"))
                            + "}]}",
                    answer.getContentAsString());
        }
        assertEquals(0, all().total());
    }

    /** And each field of another kind of record that holds this one's key. */
    @Test
    void keepsARecordThatAnotherPointsAt() throws Exception {
        List<Links.From> others =
                resource.links().from().stream()
                        .filter(link -> !link.kind().equals(resource.name()))
                        .toList();

        assumeTrue(can(Operation.REMOVE) && !others.isEmpty());

        R stored = stored();
        String key = resource.key().apply(stored).toString();

        for (Links.From link : others) {
            neighbours.pointingAt(link, key);

            MockHttpServletResponse answer = send("DELETE", address(stored), null, null);

            assertEquals(409, answer.getStatus());
            // The first of them to be found, which here is one that was put there.
            assertTrue(answer.getContentAsString().startsWith("{\"error\":\"referenced\",\"by\":"));
            assertEquals(stored, only());
        }
    }

    @Test
    void storesNothingThatBreaksARule() throws Exception {
        assumeTrue(can(Operation.CREATE));

        List<?> cases = (List<?>) example.get("refused");

        assumeTrue(cases != null, "No rule of a body to break");
        assertFalse(cases.isEmpty());
        for (Object each : cases) {
            Map<String, Object> broken = object(each);
            Map<String, Object> body = Json.tree(body("create"));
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
        assumeTrue(can(Operation.READ) || can(Operation.LIST));

        R stored = stored();
        String record = Json.text(Json.tree(stored));

        if (can(Operation.READ)) {
            assertEquals(record, send("GET", address(stored), null, null).getContentAsString());
        }
        if (can(Operation.LIST)) {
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
        assumeTrue(can(Operation.UPDATE));

        R before = stored();
        Map<String, Object> sent = body("replace");

        // Long enough for a time written by the replace to be another than the record's own.
        Thread.sleep(5);
        assertEquals(200, send("PUT", address(before), sent, null).getStatus());

        R replaced = only();

        assertEquals(resource.key().apply(before), resource.key().apply(replaced));
        assertEquals(input(sent), input(sentOf(replaced)));
        assertEquals(made(before), made(replaced));

        // Nothing said is nothing changed.
        assertEquals(200, send("PATCH", address(before), Map.of(), null).getStatus());
        assertEquals(input(sent), input(sentOf(only())));
    }

    /** When a record was made, which is what its list is in order of. Empty where nothing says. */
    private List<Object> made(R stored) {
        Map<String, Object> tree = Json.tree(stored);

        return resource.ownOrder().stream()
                .map(Column::name)
                .filter(resource.owned()::contains)
                .map(tree::get)
                .toList();
    }

    @Test
    void writesOverNoVersionButTheOneNamed() throws Exception {
        R stored = stored();
        String version = Versions.of(Json.tree(stored));

        if (can(Operation.UPDATE)) {
            Object sent = body("replace");

            assertEquals(412, send("PUT", address(stored), sent, "\"0\"").getStatus());
            assertEquals(412, send("PATCH", address(stored), Map.of(), "\"0\"").getStatus());
            assertEquals(stored, only());
        }
        if (can(Operation.REMOVE)) {
            assertEquals(412, send("DELETE", address(stored), null, "\"0\"").getStatus());
            assertEquals(stored, only());
            assertEquals(204, send("DELETE", address(stored), null, version).getStatus());
            assertEquals(0, all().total());
            assertEquals(404, send("DELETE", address(stored), null, null).getStatus());
        }
    }

    private R stored() {
        Map<String, Object> body = input(body("create"));

        return repository.create(them, Json.as(body, resource.inputType())).orElseThrow();
    }

    private R only() {
        Page<R> page = all();

        assertEquals(1, page.total());
        return page.items().get(0);
    }

    @SuppressWarnings("unchecked")
    private Page<R> all() {
        return repository.list(
                them, new ListQuery<>(10, 0, null, List.of(), (ListOrder<R>) UNSORTED));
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

        entries.clear();

        MockHttpServletResponse answer = server.perform(request).andReturn().getResponse();

        answer.setCharacterEncoding("UTF-8");
        // Whatever came of it is on record, once, and by the name the answer gives the request.
        assertEquals(
                resource.guard().readsToo() || !method.equals("GET")
                        ? List.of(answer.getStatus() + " " + answer.getHeader(Arrival.REQUEST_ID))
                        : List.of(),
                entries.stream()
                        .map(entry -> entry.status() + " " + entry.arrival().request())
                        .toList());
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
    name: "Neighbours",
    test: true,
    source: java`package %KIT%;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

/** Records of other kinds beside the one a test is about, as far as a link to or from it goes. */
public interface Neighbours {
    /** Has a record there that a field of the tested one may point at, for one caller. */
    void pointedAt(Links.To link, String key, String subject);

    /** Has a record there that points at the tested one. */
    void pointingAt(Links.From link, String key);

    /** In the memory the tested repository is made with, in place of the other repositories. */
    final class InMemory implements Neighbours {
        private final Map<String, Map<String, Object>> there = new HashMap<>();
        private final Set<String> pointing = new HashSet<>();
        private final String tested;
        private final Memory memory;

        InMemory(Resource<?, ?, ?> resource, Memory memory) {
            this.tested = resource.name();
            this.memory = memory;
            Stream.concat(
                            resource.links().to().stream().map(Links.To::kind),
                            resource.links().from().stream().map(Links.From::kind))
                    .forEach(kind -> memory.keep(kind, new Kind(kind)));
        }

        @Override
        public void pointedAt(Links.To link, String key, String subject) {
            put(link.kind(), key, link.scope(), subject);
        }

        /** With what says whom it is for, and with the record that says it where another does. */
        private void put(String kind, String key, Scope scope, String subject) {
            Map<String, Object> record = new HashMap<>();

            if (scope instanceof Scope.By by) {
                record.put(by.field(), subject);
            } else if (scope instanceof Scope.Among among) {
                record.put(among.field(), List.of(subject));
            } else if (scope instanceof Scope.Through through) {
                record.put(through.field(), key);
                if (!through.kind().equals(tested)) {
                    memory.keep(through.kind(), new Kind(through.kind()));
                }
                put(through.kind(), key, through.of(), subject);
            }
            there.put(kind + " " + key, record);
        }

        @Override
        public void pointingAt(Links.From link, String key) {
            pointing.add(link.kind() + "." + link.field() + " " + key);
        }

        private final class Kind implements Memory.Kind {
            private final String name;

            Kind(String name) {
                this.name = name;
            }

            @Override
            public Map<String, Object> find(String key) {
                return there.get(name + " " + key);
            }

            @Override
            public Stream<String> holding(String field, String key) {
                return pointing.contains(name + "." + field + " " + key)
                        ? Stream.of("another")
                        : Stream.empty();
            }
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
            String parent,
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
            List<String> tags,
            String parent) {}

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
                    optional("tags", list(text()).min(1, "None").max(2, "Too many")),
                    blank("parent", text()));

    /** A note may hang under another, and is then what keeps that one there. */
    private static final Links LINKS =
            new Links(
                    List.of(new Links.To("parent", "Note", "note", "notes_parent_fkey")),
                    List.of(new Links.From("Note", "parent", List.of("notes_parent_fkey"))));

    private static final List<Column<Note>> COLUMNS =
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
                    Column.of(
                        "parent",
                        Kind.TEXT,
                        Note::parent,
                        Use.EQUALS,
                        Use.CONTAINS,
                        Use.SORT),
                    Column.of(
                            "createdAt",
                            Kind.INSTANT,
                            Note::createdAt,
                            Use.RANGE,
                            Use.SORT,
                            Use.CURSOR));

    static final Resource<String, Note, Input> NOTE =
            Resource.keyed(KeyType.TEXT, "slug", Note::slug, true)
                    .named("Note", "notes", Input.class, RULES, COLUMNS)
                    .owning("createdAt")
                    .withNullIn("about")
                    .withDatesIn("at", "on")
                    .inOrderOf("createdAt")
                    .linked(LINKS)
                    .guarded(Guard.OPEN);

    private Notes() {}

    /** The same notes under some rule, and with whom the one that another hangs under is for. */
    static Resource<String, Note, Input> guarded(Guard guard, Scope parent) {
        Links.To to = LINKS.to().get(0);

        return NOTE.linked(
                        new Links(
                                List.of(
                                        new Links.To(
                                                to.field(),
                                                to.kind(),
                                                to.noun(),
                                                to.foreignKey(),
                                                parent)),
                                LINKS.from()))
                .guarded(guard);
    }

    /** Notes in memory, all of them made at one moment. */
    static final class Memory extends MemoryRepository<String, Note, Input> {
        Memory() {
            this(NOTE);
        }

        Memory(Resource<String, Note, Input> resource) {
            super(resource, new %KIT%.Memory(Clock.fixed(NOW, ZoneOffset.UTC)));
        }

        @Override
        protected String keyFor(Input input) {
            return input.slug();
        }

        @Override
        protected Note stored(String key, Input input, Note before, Stamp stamp) {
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
                    input.parent(),
                    before == null ? stamp.now() : before.createdAt());
        }
    }

    /** Only where it is asked for by name, so that no app that scans this package serves it. */
    @Profile(PROFILE)
    @RestController
    @RequestMapping("/notes")
    static class NoteRoutes
            implements Routes.Listed, Routes.Read, Routes.Created, Routes.Updated, Routes.Deleted {
        private final Handlers<String, Note, Input> handlers;

        NoteRoutes(Repository<String, Note, Input> repository, Intake intake) {
            this.handlers = new Handlers<>(NOTE, repository, intake);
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

import com.fasterxml.jackson.annotation.JsonInclude;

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

    /** What a document holds: a value, null, or nothing at all. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Held(Maybe<Double> size, Maybe<Object> any, Maybe<List<Long>> many) {}

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{}",
                "{\"size\":null}",
                "{\"size\":1.5,\"any\":null}",
                "{\"any\":{\"a\":[null]},\"many\":[1,2]}"
            })
    void tellsNullFromNothingInsideADocument(String text) {
        Held held = Json.read(text, Held.class);

        assertEquals(text.contains("size"), held.size() != null);
        assertEquals(text, Json.text(Json.tree(held)));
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
    void keepsNullOnlyWhereItIsSomethingElseThanNothing() {
        Rule rule =
                Rules.object(
                        Rules.maybe("inside", Rules.bool()),
                        Rules.blank("own", Rules.bool()),
                        Rules.optional("open", Rules.anything()),
                        Rules.optional("id", Rules.text().format(Format.UUID, "No").lowered()));
        List<Issue> none = new ArrayList<>();
        Object body =
                Json.parse(
                        "{\"inside\":null,\"own\":null,\"open\":null,"
                                + "\"id\":\"ABCDEF12-1111-4111-8111-00000000000A\"}");

        assertEquals(
                "{\"inside\":null,\"open\":null,\"id\":\"abcdef12-1111-4111-8111-00000000000a\"}",
                Json.text(rule.read(body, "", none)));
        assertEquals("{}", Json.text(rule.read(Map.of(), "", none)));
        assertEquals(List.of(), none);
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
import static org.junit.jupiter.api.Assertions.assertTrue;

import static %KIT%.Caller.NOBODY;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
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
        Page<Note> page = notes.list(NOBODY, lists.read(query));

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
    void holdsANoteToTheOnesThereAre() {
        String astray = "There is no note with this key";

        assertTrue(refusedWith(() -> notes.create(NOBODY, under("e", "none"))).contains(astray));
        assertTrue(
                refusedWith(() -> notes.revise(NOBODY, "a", held -> under("a", "none")))
                        .contains(astray));
        assertEquals(4, notes.list(NOBODY, lists.read("")).total());
        assertTrue(notes.create(NOBODY, under("e", "a")).isPresent());
        assertEquals(1, notes.list(NOBODY, lists.read("parent=a")).total());
        // The key is taken, which is said before what the new one points at.
        assertTrue(notes.create(NOBODY, under("e", "none")).isEmpty());
        assertEquals(
                "{\"error\":\"referenced\",\"by\":{\"resource\":\"Note\",\"field\":\"parent\"}}",
                refusedWith(() -> notes.remove(NOBODY, "a", held -> {})));
        // Under itself, a note holds nothing there but itself.
        assertTrue(notes.revise(NOBODY, "e", held -> under("e", "e")).isPresent());
        assertTrue(notes.remove(NOBODY, "a", held -> {}));
        assertTrue(notes.remove(NOBODY, "e", held -> {}));
        assertTrue(notes.create(NOBODY, under("f", "f")).isPresent());
        assertEquals(4, notes.list(NOBODY, lists.read("")).total());
    }

    static String refusedWith(Executable write) {
        return Json.text(assertThrows(Refused.class, write).answer().body());
    }

    static Input under(String slug, String parent) {
        return Json.read(
                Notes.BODY
                        .replace("\"slug\":\"a\"", "\"slug\":" + Json.text(slug))
                        .replace("\"count\":3", "\"count\":3,\"parent\":" + Json.text(parent)),
                Input.class);
    }

    @Test
    void refusesTextLongerThanAnybodyLooksFor() {
        String text = "x".repeat(200);

        assertEquals(0, notes.list(NOBODY, lists.read("slug.contains=" + text)).total());
        assertThrows(Refused.class, () -> lists.read("slug.contains=x" + text));
    }

    @Test
    void readsOnFromWhereThePageBeforeEnded() {
        for (String sort :
                List.of("", "sort=slug&", "sort=-count&", "sort=score&", "sort=-colour&")) {
            List<String> whole =
                    notes.list(NOBODY, lists.read(sort)).items().stream().map(Note::slug).toList();
            List<String> read = new ArrayList<>();
            String after = "";

            while (after != null) {
                ListQuery<Note> query = lists.read(sort + "limit=1" + after);
                Map<String, Object> page =
                        lists.answer(query, notes.list(NOBODY, Lists.andOneMore(query)));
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

        assertEquals(0, notes.list(NOBODY, lists.read("sort=count&" + after)).items().size());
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
                NOBODY,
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
                        null,
                        null));
    }
}
`,
  },
  {
    name: "HandlersTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;
import java.util.Set;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** A key the client sends is one its record's address can name, or there is no record. */
class HandlersTest {
    /** With no repository: what is refused here is refused before one is asked. */
    private static <K> String created(KeyType<K> type, String name, Rule rule, String key) {
        Resource<K, Note, Input> resource =
                Resource.<K, Note>keyed(type, name, note -> null, true)
                        .named(
                                "Note",
                                "notes",
                                Input.class,
                                Rules.object(Rules.required(name, rule)),
                                List.of())
                        .guarded(Guard.OPEN);
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/notes");

        request.addHeader("Content-Type", "application/json");
        request.setContent(("{\"" + name + "\":" + key + "}").getBytes());

        Intake intake = new Intake(headers -> Caller.NOBODY, entry -> {});
        ResponseEntity<byte[]> answer = new Handlers<>(resource, null, intake).create(request);

        return answer.getStatusCode().value() + " " + new String(answer.getBody());
    }

    @ParameterizedTest
    @CsvSource({
        "count, -1, Must not be negative",
        "count, -9007199254740991, Must not be negative",
        "slug, '\"\"', Cannot be the last part of a URL",
        "slug, '\".\"', Cannot be the last part of a URL",
        "slug, '\"..\"', Cannot be the last part of a URL"
    })
    void refusesAKeyNoAddressNames(String name, String key, String said) {
        String issue = "{\"path\":\"" + name + "\",\"message\":\"" + said + "\"}";

        assertEquals(
                "422 {\"error\":\"invalid\",\"issues\":[" + issue + "]}",
                name.equals("count")
                        ? created(KeyType.WHOLE, name, Rules.number("No").whole("No"), key)
                        : created(KeyType.TEXT, name, Rules.text(), key));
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

import static %KIT%.Caller.NOBODY;

import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Stream;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.filter.FormContentFilter;
import org.springframework.web.multipart.MultipartResolver;

/** The kit in the server it runs in, asked over a connection in the very bytes a client sends. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles(%PROFILES%)
class ServerTest {
    private static final String JSON = "Content-Type: application/json\r\n";

    @Autowired private Notes.Memory notes;

    @Autowired private Environment environment;

    @Autowired private ApplicationContext context;

    @LocalServerPort private int port;

    @Profile(Notes.PROFILE)
    @Configuration
    @EnableAutoConfiguration
    @Import({KitConfiguration.class, Notes.Memory.class, Notes.NoteRoutes.class})
    static class App {
        /** In place of the output, so that what is put on record can be read here. */
        @Bean
        Audit audit() {
            return ENTRIES::add;
        }
    }

    private static final List<AuditEntry> ENTRIES = new CopyOnWriteArrayList<>();

    @BeforeEach
    void startsWithNothing() {
        for (Notes.Note note : notes.list(NOBODY, new Lists<>(Notes.NOTE).read("")).items()) {
            notes.remove(NOBODY, note.slug(), unasked -> {});
        }
        ENTRIES.clear();
    }

    /**
     * A body is read by the handler it is for, up to that handler's limit and after the caller is
     * known. Spring has two things that would read one first, each with a limit of its own or none:
     * what turns a form sent with PUT, PATCH or DELETE into parameters, and what takes a multipart
     * body apart. The service's settings leave both out.
     */
    @Test
    void readsNoBodyBeforeAHandlerDoes() {
        assertTrue(context.getBeansOfType(FormContentFilter.class).isEmpty());
        assertTrue(context.getBeansOfType(MultipartResolver.class).isEmpty());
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

        Notes.Note stored = notes.read(NOBODY, "a/b").orElseThrow();

        assertEquals(9, stored.count());
        assertEquals(null, stored.score());
        assertStatus(204, ask("DELETE /notes/a%2Fb", "", ""));
        assertStatus(404, ask("GET /notes/a%2Fb", "", ""));
        assertEquals(0, notes.list(NOBODY, new Lists<>(Notes.NOTE).read("")).total());
    }

    @Test
    void writesOverNothingItDoesNotKnow() throws IOException {
        notes.create(NOBODY, Json.as(Json.tree(Json.parse(body("a"))), Notes.Input.class));

        String version = Versions.of(Json.tree(notes.read(NOBODY, "a").orElseThrow()));

        assertStatus(412, ask("DELETE /notes/a", "If-Match: \"x\", nonsense\r\n", ""));
        assertStatus(412, ask("DELETE /notes/a", "If-Match: \"\u00e9\"\r\n", ""));
        assertStatus(412, ask("PATCH /notes/a", JSON + "If-Match: \"x\"\r\n", "{}"));
        assertTrue(notes.read(NOBODY, "a").isPresent());
        assertStatus(204, ask("DELETE /notes/a", "If-Match: \"x\", W/" + version + "\r\n", ""));
    }

    /** What reached a route is on record once, and what reached none is not. */
    @Test
    void putsEachWriteOnRecord() throws IOException {
        String proxied = "X-Forwarded-For: junk\r\nX-Forwarded-For: 203.0.113.9\r\n";
        String answer = ask("DELETE /notes/a%0Ab", proxied, "");
        AuditEntry entry = ENTRIES.get(0);

        assertStatus(404, answer);
        assertEquals("a\nb", entry.key());
        assertEquals("127.0.0.1", entry.arrival().peer());
        assertEquals("{forwardedFor=203.0.113.9}", entry.arrival().claimed().toString());
        assertTrue(answer.contains("\r\nX-Request-Id: " + entry.arrival().request() + "\r\n"));
        ask("GET /notes", "", "");
        ask("DELETE /notes", "", "");
        ask("DELETE /notes/a;b", "", "");
        ask("DELETE /%6Eotes/a", "", "");
        // What asks after the service's health asks every few seconds, and changes nothing.
        assertStatus(200, ask("GET " + Health.PATH, "", ""));
        assertStatus(200, ask("GET " + Health.READY, "", ""));
        assertStatus(200, ask("HEAD " + Health.READY, "", ""));
        assertStatus(405, ask("POST " + Health.READY, JSON, "{}"));
        assertEquals(1, ENTRIES.size());
    }

    @Test
    void refusesWhatIsNoRecord() throws IOException {
        assertStatus(415, ask("POST /notes", "Content-Type: text/plain\r\n", "{}"));
        assertStatus(415, ask("POST /notes", JSON + JSON, "{}"));
        assertStatus(400, ask("POST /notes", JSON, "{"));
        assertStatus(413, ask("POST /notes", JSON, " ".repeat(102_401)));
        assertStatus(422, ask("POST /notes", JSON, "[]"));
        assertStatus(422, ask("POST /notes", JSON, body("..")));
        assertEquals(0, notes.list(NOBODY, new Lists<>(Notes.NOTE).read("")).total());
    }

    @Test
    void answersInJsonWhereThereIsNoRoute() throws IOException {
        assertTrue(ask("GET /nowhere", "", "").endsWith("{\"error\":\"not_found\"}"));
        assertTrue(ask("GET /notes/%zz", "", "").contains("{\"error\":\"not_found\"}"));
        assertTrue(ask("PUT /notes", JSON, "{}").contains("{\"error\":\"method_not_allowed\"}"));
        // Whatever is done there: nothing is at it, and so no method is allowed or not.
        for (String method : List.of("POST", "PUT", "DELETE", "OPTIONS")) {
            String answer = ask(method + " /nowhere", "", "");

            assertStatus(404, answer);
            assertTrue(answer.endsWith("{\"error\":\"not_found\"}"), answer);
        }
    }

    /** One left in the jar would be served at its name, with nobody asked who may read it. */
    @Test
    void servesNoFile(@TempDir Path folder) throws IOException {
        Files.writeString(folder.resolve("left.txt"), "left behind");
        try (ConfigurableApplicationContext app =
                started("--spring.web.resources.static-locations=" + folder.toUri())) {
            String answer = ask(portOf(app), "GET /left.txt", "", "");

            assertStatus(404, answer);
            assertTrue(answer.endsWith("{\"error\":\"not_found\"}"), answer);
        }
    }

    /**
     * What follows a semicolon is a parameter to the server, which would look for a route without
     * it. Encoded, it is a character of a key. And a letter written as its code is that letter to
     * the server: a route has one address, in the letters it was given.
     */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "/notes;x=1",
                "/notes;",
                "/;x=1/notes",
                "/notes/a;x=1",
                "/notes/a;",
                "/notes/..;/notes/a",
                "/notes/a;x=1?limit=1",
                "http://localhost/notes;x=1",
                "/notes%3Bx=1",
                "/notes%3bx=1",
                "/%6Eotes",
                "/%6eotes?limit=1",
                "//%6Eotes",
                "/%6Eotes/",
                "/%6Eotes/a",
                "/note%73/a",
                "/notes/%61/x",
                "/%65rror",
                "http://localhost/%6Eotes"
            })
    void findsNothingAtAnAddressThatIsOnlyReadAsARoutes(String address) throws IOException {
        notes.create(NOBODY, Json.as(Json.tree(Json.parse(body("a"))), Notes.Input.class));

        for (String method : List.of("GET", "DELETE", "OPTIONS")) {
            String answer = ask(method + " " + address, "", "");

            assertStatus(404, answer);
            assertTrue(answer.endsWith("{\"error\":\"not_found\"}"), answer);
        }
        assertTrue(notes.read(NOBODY, "a").isPresent());
        assertStatus(404, ask("POST " + address, JSON, body("b")));
        assertTrue(notes.read(NOBODY, "b").isEmpty());
        // A letter of the key itself is the key's, however it is written.
        assertStatus(200, ask("GET /notes/%61", "", ""));
    }

    /** Below an address of its own, the app is held to the same. */
    @Test
    void readsAnAddressFromWhereTheAppStarts() throws IOException {
        try (ConfigurableApplicationContext app = started("--server.servlet.context-path=/shop")) {
            int at = portOf(app);

            assertStatus(200, ask(at, "GET /shop/notes", "", ""));
            assertTrue(ask(at, "GET /shop/notes/%61", "", "").endsWith("\"not_found\"}"));
            assertStatus(201, ask(at, "POST /shop/notes", JSON, body("a")));
            assertStatus(200, ask(at, "GET /shop/notes/%61", "", ""));

            List<String> others =
                    Stream.of(
                                    "/shop/%6Eotes",
                                    "/shop/%6Eotes/a",
                                    "/%73hop/notes",
                                    "/%73hop/notes/a",
                                    "/x/../shop/notes",
                                    "/x/../shop/%6Eotes",
                                    "//shop/notes",
                                    "/shop;x=1/notes",
                                    "/notes")
                            .filter(address -> !none(at, address))
                            .toList();

            assertEquals(List.of(), others);
        }
    }

    private boolean none(int at, String address) {
        try {
            String answer = ask(at, "GET " + address, "", "");

            return answer.startsWith("HTTP/1.1 404")
                    && answer.endsWith("{\"error\":\"not_found\"}");
        } catch (IOException thrown) {
            throw new UncheckedIOException(thrown);
        }
    }

    /** The same app on a port of its own, started with settings a project might give it. */
    private ConfigurableApplicationContext started(String setting) {
        return new SpringApplicationBuilder(App.class)
                .registerShutdownHook(false)
                .profiles(environment.getActiveProfiles())
                .run("--server.port=0", setting);
    }

    private static int portOf(ConfigurableApplicationContext app) {
        return ((WebServerApplicationContext) app).getWebServer().getPort();
    }

    @Test
    void findsARecordByAKeyWithASemicolonInIt() throws IOException {
        assertTrue(ask("POST /notes", JSON, body("a;b")).contains("Location: /notes/a%3Bb\r\n"));
        assertStatus(200, ask("GET /notes/a%3Bb", "", ""));
        assertStatus(200, ask("GET /notes/a%3bb", "", ""));
        assertStatus(404, ask("GET /notes/a%3Bc", "", ""));
        assertStatus(404, ask("GET /notes/a;b", "", ""));
        assertStatus(204, ask("DELETE /notes/a%3bb", "", ""));
    }

    private static String body(String slug) {
        return Notes.BODY.replace("\"slug\":\"a\"", "\"about\":\"x\",\"slug\":\"" + slug + "\"");
    }

    private static void assertStatus(int status, String answer) {
        assertTrue(answer.startsWith("HTTP/1.1 " + status), answer);
    }

    /** Sends a request as it is given: a client library would tidy its address and its headers. */
    private String ask(String line, String headers, String body) throws IOException {
        return ask(port, line, headers, body);
    }

    private static String ask(int port, String line, String headers, String body)
            throws IOException {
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
