import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * What a request is answered with, and how Spring is told to leave the rest to
 * these classes: the bodies, the versions, the storage's contract, the routes
 * a resource takes on, and the answers to what no route was asked.
 */
export const WEB_FILES: readonly KitFile[] = [
  {
    name: "Answer",
    source: java`package %KIT%;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

/**
 * An answer, as data: its status, its body as a tree of JSON, and its headers.
 *
 * @param body the JSON, or null for an answer that has none
 */
public record Answer(int status, Object body, Map<String, String> headers) {
    static final Answer MALFORMED = refusal(400, "malformed");
    static final Answer NOT_FOUND = refusal(404, "not_found");
    static final Answer TIMED_OUT = refusal(408, "timed_out");
    static final Answer CONFLICT = refusal(409, "conflict");
    static final Answer CHANGED = refusal(412, "changed");
    static final Answer TOO_LARGE = refusal(413, "too_large");

    /** An answer that says in one word why a request was refused. */
    static Answer refusal(int status, String error) {
        return new Answer(status, Map.of("error", error), Map.of());
    }

    /**
     * The same, with more to say. In a map that keeps its order: {@link Map#of} gives its entries
     * in another one each time a JVM starts, and so would the answer.
     */
    static Answer refusal(int status, String error, String name, Object said) {
        Map<String, Object> body = new LinkedHashMap<>();

        body.put("error", error);
        body.put(name, said);
        return new Answer(status, body, Map.of());
    }

    /** An answer that says everything that is wrong with a request. */
    static Answer invalid(List<Issue> issues) {
        return refusal(422, "invalid", "issues", issues.stream().map(Json::tree).toList());
    }

    /** The answer for Spring to send, as bytes: no converter has a say in how it is spelled. */
    ResponseEntity<byte[]> response() {
        HttpHeaders sent = new HttpHeaders();

        headers.forEach(sent::set);
        if (body == null) {
            return ResponseEntity.status(status).headers(sent).build();
        }
        sent.setContentType(MediaType.APPLICATION_JSON);
        return ResponseEntity.status(status)
                .headers(sent)
                .body(Json.text(body).getBytes(StandardCharsets.UTF_8));
    }
}
`,
  },
  {
    name: "Refused",
    source: java`package %KIT%;

/**
 * A request that is refused, with the answer it gets.
 *
 * <p>Thrown wherever the reason is found, inside a repository's revise among other places: a
 * storage with transactions gives up the one it is in, and nothing is written.
 */
public final class Refused extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final transient Answer answer;

    public Refused(Answer answer) {
        // An ordinary answer and no fault: where it was found is nobody's to read.
        super("refused with " + answer.status(), null, false, false);
        this.answer = answer;
    }

    Answer answer() {
        return answer;
    }
}
`,
  },
  {
    name: "Bodies",
    source: java`package %KIT%;

import java.io.IOException;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

import jakarta.servlet.http.HttpServletRequest;

/** Reads a request's body as JSON, or refuses it. */
final class Bodies {
    /** How long a body may be. It is read no further than this, whatever length it said it was. */
    private static final int MAX_BYTES = 102_400;

    private static final Answer NOT_SAID_JSON =
            Answer.refusal(
                    415,
                    "unsupported_media_type",
                    "message",
                    "The body was not read: the request's Content-Type does not say it is one"
                            + " this takes. Send a record as JSON, with Content-Type:"
                            + " application/json.");

    private Bodies() {}

    static Object read(HttpServletRequest request) {
        if (!isSaidJson(Collections.list(request.getHeaders("Content-Type")))) {
            throw new Refused(NOT_SAID_JSON);
        }

        String text = new String(bytes(request), StandardCharsets.UTF_8);

        try {
            // A byte order mark is not part of the text it marks.
            return Json.parse(text.startsWith("\ufeff") ? text.substring(1) : text);
        } catch (IllegalArgumentException unread) {
            throw new Refused(Answer.MALFORMED);
        }
    }

    /**
     * Whether a request calls its body JSON, on the one line that says what it is. Asked before
     * a byte of it is read: a page of another site can have a browser send a body, but not one
     * called JSON. Two lines are no answer, since what stood in front may have gone by the other.
     */
    private static boolean isSaidJson(List<String> lines) {
        return lines.size() == 1
                && lines.get(0)
                        .split(";", 2)[0]
                        .strip()
                        .toLowerCase(Locale.ROOT)
                        .equals("application/json");
    }

    private static byte[] bytes(HttpServletRequest request) {
        try {
            byte[] read = request.getInputStream().readNBytes(MAX_BYTES + 1);

            if (read.length > MAX_BYTES) {
                throw new Refused(Answer.TOO_LARGE);
            }
            return read;
        } catch (IOException unread) {
            // Out of time, or else a body that stopped arriving part way: no JSON was sent.
            throw new Refused(isOutOfTime(unread) ? Answer.TIMED_OUT : Answer.MALFORMED);
        }
    }

    private static boolean isOutOfTime(Throwable cause) {
        return cause instanceof SocketTimeoutException
                || (cause.getCause() != null && isOutOfTime(cause.getCause()));
    }
}
`,
  },
  {
    name: "Storable",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * What a valid body may still not hold, because a database could not keep it: text with a
 * character no column takes, a value nested past any use, and a date no calendar has.
 */
final class Storable {
    static final String UNSTORABLE = "Holds a character that cannot be stored";

    private static final int MAX_DEPTH = 64;

    private record Held(String path, Object value) {}

    private Storable() {}

    /** Everything about a checked body that cannot be stored. */
    static List<Issue> issues(Map<String, Object> body, List<String> dates) {
        List<Issue> issues = new ArrayList<>();
        List<Held> level = List.of(new Held("", body));

        // A level at a time and not by recursion: a body may be nested as deep as it is long.
        for (int depth = 0; depth < MAX_DEPTH; depth++) {
            List<Held> below = new ArrayList<>();

            for (Held held : level) {
                contents(held, below, issues);
            }
            level = below;
        }
        for (Held held : level) {
            issues.add(new Issue(held.path(), "Nested more than " + MAX_DEPTH + " levels deep"));
        }
        for (String name : dates) {
            if (body.get(name) instanceof String text) {
                undatable(name, text, issues);
            }
        }
        return issues;
    }

    private static void contents(Held held, List<Held> below, List<Issue> issues) {
        if (held.value() instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String path = Issue.under(held.path(), entry.getKey());

                check(path, entry.getKey(), below, issues);
                check(path, entry.getValue(), below, issues);
            }
        } else if (held.value() instanceof List<?> list) {
            int at = 0;

            for (Object item : list) {
                check(Issue.under(held.path(), at++), item, below, issues);
            }
        }
    }

    private static void check(String path, Object value, List<Held> below, List<Issue> issues) {
        if (value instanceof String text && Texts.isUnstorable(text)) {
            issues.add(new Issue(path, UNSTORABLE));
        } else if (value instanceof Map<?, ?> || value instanceof List<?>) {
            below.add(new Held(path, value));
        }
    }

    private static void undatable(String path, String text, List<Issue> issues) {
        if (text.startsWith("0000-")) {
            issues.add(new Issue(path, "Must not be in the year 0000"));
        } else if (Moments.roundsPastTheLast(text)) {
            issues.add(new Issue(path, "Must not round up into the year 10000"));
        }
    }
}
`,
  },
  {
    name: "Versions",
    source: java`package %KIT%;

import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;

/**
 * A record's version, sent as its {@code ETag} and taken back as {@code If-Match}: a write that
 * names one goes over that version of the record and no other.
 */
final class Versions {
    private static final long FNV_OFFSET = 0xcbf29ce484222325L;
    private static final long FNV_PRIME = 0x100000001b3L;

    private static final Pattern PRINTABLE = Pattern.compile("[\\t\\x20-\\x7e]*");
    private static final Pattern TAG = Pattern.compile("[ \\t]*(?:W/)?(\"[^\"]*\")[ \\t]*(,|$)");

    private Versions() {}

    /** A record's version: a hash of its JSON, which changes with anything a caller could see. */
    static String of(Map<String, Object> record) {
        long hash = FNV_OFFSET;

        for (byte unit : Json.text(record).getBytes(StandardCharsets.UTF_8)) {
            hash = (hash ^ (unit & 0xff)) * FNV_PRIME;
        }
        return String.format("\"%016x\"", hash);
    }

    /** What a request says of the version it writes over, or null where it says nothing. */
    static String asked(HttpServletRequest request) {
        List<String> lines = Collections.list(request.getHeaders("If-Match"));

        return lines.isEmpty() ? null : String.join(",", lines);
    }

    /** Whether what was asked names a record as it is. Not what is no list of versions. */
    static boolean matches(String asked, Map<String, Object> record) {
        if (!PRINTABLE.matcher(asked).matches()) {
            return false;
        }
        if (asked.strip().equals("*")) {
            return true;
        }

        String version = of(record);
        Matcher tag = TAG.matcher(asked);
        boolean found = false;
        int at = 0;

        // Read tag by tag from the start: a comma or a star inside the quotes is part of a tag.
        while (tag.find(at) && tag.start() == at) {
            found = found || tag.group(1).equals(version);
            if (tag.group(2).isEmpty()) {
                return found;
            }
            at = tag.end();
        }
        return false;
    }
}
`,
  },
  {
    name: "Resource",
    source: java`package %KIT%;

import java.util.List;
import java.util.Set;
import java.util.function.Function;

import %KIT%.Column.Use;

/**
 * Everything the kit has to know of one kind of record.
 *
 * @param name what a record of this kind is called, which is how others name it
 * @param keyName the field a record is addressed by
 * @param key reads it out of a record
 * @param keyIsSent whether a client says a new record's key, and not the server
 * @param inputType what a checked body is made into
 * @param input the rules a body is held to
 * @param owned the fields a client never sends, which a revise does not hold to the rules
 * @param nullable the fields where null is a value, and not the way to blank one
 * @param dates the fields of a body that hold a date or a point in time
 * @param ownOrder what a list is in order of when none is asked for, before the key
 * @param columns the fields a list goes by, the key among them
 * @param links what records of this kind point at, and what points at them
 */
public record Resource<K, R, I>(
        String name,
        KeyType<K> keyType,
        String keyName,
        Function<R, K> key,
        boolean keyIsSent,
        Class<I> inputType,
        Rule input,
        Set<String> owned,
        Set<String> nullable,
        List<String> dates,
        List<Column<R>> ownOrder,
        List<Column<R>> columns,
        Links links) {
    /** Whether a cursor has room for the key, without which no order has a cursor. */
    boolean keyIsPlaced() {
        return columns.stream()
                .anyMatch(column -> column.name().equals(keyName) && column.is(Use.CURSOR));
    }

    /** A record as a place in an order. */
    public ListOrder.Place place(ListOrder<R> order, R record) {
        return order.of(keyType.kind().compared(key.apply(record)), record);
    }
}
`,
  },
  {
    name: "Links",
    source: java`package %KIT%;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

/**
 * What ties records of one kind to others: a write that points at a record there is not is
 * refused, and so is the removal of a record that another points at.
 *
 * <p>A database keeps both with foreign keys, and says which of them refused. {@link Memory}
 * keeps them for records that are in none. The answers are made here for the two of them.
 *
 * @param to the fields a client writes that hold another record's key, in the schema's order
 * @param from the fields that hold a key of this kind's: its own first, and then other kinds'
 */
public record Links(List<To> to, List<From> from) {
    public static final Links NONE = new Links(List.of(), List.of());

    /**
     * A field that holds the key of another record.
     *
     * @param kind what that record is, by its resource's name
     * @param noun the same in words
     * @param foreignKey what the database calls the rule that holds it to that
     */
    public record To(String field, String kind, String noun, String foreignKey) {
        Refused astray() {
            String said = "There is no " + noun + " with this key";

            return new Refused(Answer.invalid(List.of(new Issue(field, said))));
        }
    }

    /**
     * A field of some kind of record that holds a key of this one.
     *
     * @param foreignKeys what the database may call that rule
     */
    public record From(String kind, String field, List<String> foreignKeys) {
        Refused held() {
            Map<String, String> by = new LinkedHashMap<>();

            by.put("resource", kind);
            by.put("field", field);
            return new Refused(Answer.refusal(409, "referenced", "by", by));
        }
    }

    /** Why a write was refused by a foreign key, or nothing where the key is none of these. */
    Stream<Refused> astrayBy(String foreignKey) {
        return to.stream().filter(link -> link.foreignKey().equals(foreignKey)).map(To::astray);
    }

    /** The same of a removal. */
    Stream<Refused> heldBy(String foreignKey) {
        return from.stream()
                .filter(link -> link.foreignKeys().contains(foreignKey))
                .map(From::held);
    }
}
`,
  },
  {
    name: "Repository",
    source: java`package %KIT%;

import java.util.Optional;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * Everything the routes ask of storage. A database's repository implements this, and the routes
 * never learn which one they were given.
 *
 * @param <K> what a record is identified by
 * @param <R> a stored record
 * @param <I> what a client sends to make one
 */
public interface Repository<K, R, I> {
    Page<R> list(ListQuery<R> query);

    Optional<R> read(K key);

    /**
     * Stores a new record. Empty where its key is taken, which is an ordinary answer. Throws
     * {@link Refused}, and stores nothing, where a field of it holds the key of no record.
     */
    Optional<R> create(I input);

    /**
     * Replaces a record with what a function makes of it as it is held. Empty where there is none.
     *
     * <p>Two at the same moment are applied one after the other, each to what the other left.
     * What the function throws is thrown from here, and then nothing was written. So it is where
     * the record would point at one there is not, as a new one is refused.
     */
    Optional<R> revise(K key, Function<R, I> change);

    /**
     * Removes a record, and says whether there was one. The check is shown it first, as it is
     * held: what the check throws is thrown from here, and then the record is still there. So it
     * is where another record points at this one. Its own field pointing at it holds it to nothing.
     */
    boolean remove(K key, Consumer<R> check);
}
`,
  },
  {
    name: "Memory",
    source: java`package %KIT%;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Map;
import java.util.stream.Stream;

/**
 * Where an app's records are while it runs with no database. Every repository of one app is made
 * with the same one of these, which is how each finds the others.
 *
 * <p>It is also the one lock they take. A write asks about records of another kind and then
 * stores its own: nothing may come between the two, and two such writes that each held their own
 * records and waited for the other's would wait for good.
 */
public final class Memory {
    /** Records of one kind, as the others ask about them: by the key's text. */
    interface Kind {
        boolean has(String key);

        /** The keys of the records that hold this key in a field. */
        Stream<String> holding(String field, String key);
    }

    private final Clock clock;
    private final Map<String, Kind> kinds = new HashMap<>();

    public Memory(Clock clock) {
        this.clock = clock;
    }

    /** To the millisecond, which is as fine as a record shows a moment. */
    Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }

    void keep(String name, Kind records) {
        kinds.put(name, records);
    }

    /**
     * What foreign keys ask of a write: that each field which holds a key holds one there is. A
     * blank points at nothing. A record may point at itself, by a key that came with it.
     */
    void checkWritten(Resource<?, ?, ?> resource, String key, Map<String, Object> sent) {
        for (Links.To link : resource.links().to()) {
            Object held = sent.get(link.field());

            if (held != null
                    && !(link.kind().equals(resource.name()) && held.toString().equals(key))
                    && !kind(link.kind()).has(held.toString())) {
                throw link.astray();
            }
        }
    }

    /** What they ask of a removal: that no record holds the key, but the one that goes. */
    void checkRemoved(Resource<?, ?, ?> resource, String key) {
        for (Links.From link : resource.links().from()) {
            boolean own = link.kind().equals(resource.name());

            if (kind(link.kind())
                    .holding(link.field(), key)
                    .anyMatch(holder -> !(own && holder.equals(key)))) {
                throw link.held();
            }
        }
    }

    /** Nothing asked is not the same as nothing found: a database would have refused the write. */
    private Kind kind(String name) {
        Kind records = kinds.get(name);

        if (records == null) {
            throw new IllegalStateException(
                    "No repository of " + name + " records was made with this memory");
        }
        return records;
    }
}
`,
  },
  {
    name: "MemoryRepository",
    source: java`package %KIT%;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Stream;

/**
 * Records held in memory: for tests, and for running the routes before a database is chosen.
 * Nothing here survives a restart.
 *
 * <p>One request at a time is in the {@link Memory} it was made with. A revise reads a record,
 * decides and writes, and holds the others out until it has.
 */
public abstract class MemoryRepository<K, R, I> implements Repository<K, R, I> {
    private final Resource<K, R, I> resource;
    private final Memory memory;
    private final Map<K, R> records = new LinkedHashMap<>();
    private long numbered;

    protected MemoryRepository(Resource<K, R, I> resource, Memory memory) {
        this.resource = resource;
        this.memory = memory;
        memory.keep(resource.name(), new Asked());
    }

    /** These records, as those of another kind ask about them. */
    private final class Asked implements Memory.Kind {
        @Override
        public boolean has(String key) {
            return records.keySet().stream().anyMatch(held -> held.toString().equals(key));
        }

        @Override
        public Stream<String> holding(String field, String key) {
            return records.entrySet().stream()
                    .filter(
                            entry -> {
                                Object held = Json.tree(entry.getValue()).get(field);

                                return held != null && held.toString().equals(key);
                            })
                    .map(entry -> entry.getKey().toString());
        }
    }

    /** The key a new record is stored under: one of the server's own, or the one it came with. */
    protected abstract K keyFor(I input);

    /**
     * The record an input is stored as.
     *
     * @param before the record it goes over, or null for a new one
     */
    protected abstract R stored(K key, I input, R before, Instant now);

    /** The next of a run of whole numbers, none of them ever given twice. */
    protected long nextNumber() {
        numbered++;
        return numbered;
    }

    @Override
    public Page<R> list(ListQuery<R> query) {
        ListOrder<R> order = query.order();
        List<R> all =
                held().stream()
                        .filter(
                                record ->
                                        query.where().stream()
                                                .allMatch(each -> each.holds(record)))
                        .sorted(
                                (left, right) ->
                                        order.compare(place(order, left), place(order, right)))
                        .toList();
        List<R> items =
                all.stream()
                        .filter(record -> follows(query, record))
                        .skip(query.offset())
                        .limit(query.limit())
                        .toList();

        return new Page<>(items, all.size());
    }

    /** What is held now. No record changes, so all that needs the lock is the list of them. */
    private List<R> held() {
        synchronized (memory) {
            return List.copyOf(records.values());
        }
    }

    private ListOrder.Place place(ListOrder<R> order, R record) {
        return resource.place(order, record);
    }

    private boolean follows(ListQuery<R> query, R record) {
        return query.after() == null
                || query.order().compare(query.after(), place(query.order(), record)) < 0;
    }

    @Override
    public Optional<R> read(K key) {
        synchronized (memory) {
            return Optional.ofNullable(records.get(key));
        }
    }

    @Override
    public Optional<R> create(I input) {
        synchronized (memory) {
            K sent = resource.keyIsSent() ? keyFor(input) : null;

            if (sent != null && records.containsKey(sent)) {
                return Optional.empty();
            }
            check(sent, input);
            // Numbered only once it is to be stored: a refused record takes no number.
            return Optional.of(put(sent == null ? keyFor(input) : sent, input, null));
        }
    }

    @Override
    public Optional<R> revise(K key, Function<R, I> change) {
        synchronized (memory) {
            return read(key)
                    .map(
                            current -> {
                                I input = change.apply(current);

                                check(key, input);
                                return put(key, input, current);
                            });
        }
    }

    @Override
    public boolean remove(K key, Consumer<R> check) {
        synchronized (memory) {
            read(key).ifPresent(check);
            memory.checkRemoved(resource, key.toString());
            return records.remove(key) != null;
        }
    }

    private void check(K key, I input) {
        if (!resource.links().to().isEmpty()) {
            memory.checkWritten(resource, key == null ? null : key.toString(), Json.tree(input));
        }
    }

    private R put(K key, I input, R before) {
        R record = stored(key, input, before, memory.now());

        records.put(key, record);
        return record;
    }
}
`,
  },
  {
    name: "Handlers",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.http.ResponseEntity;

/**
 * What each operation on a resource answers.
 *
 * <p>Asked in one order throughout: whether the address names a key at all, then what the body
 * is, then the storage. A body is not read for a record that could not be there.
 */
public final class Handlers<K, R, I> {
    /** What cannot be the last segment of an address: a record so named could never be read. */
    private static final Set<String> UNADDRESSABLE = Set.of("", ".", "..");

    private final Resource<K, R, I> resource;
    private final Repository<K, R, I> repository;
    private final Lists<K, R> lists;

    public Handlers(Resource<K, R, I> resource, Repository<K, R, I> repository) {
        this.resource = resource;
        this.repository = repository;
        this.lists = new Lists<>(resource);
    }

    ResponseEntity<byte[]> list(HttpServletRequest request) {
        return answered(
                () -> {
                    ListQuery<R> query = lists.read(request.getQueryString());
                    boolean cursors = query.order().cursors();
                    Page<R> page = repository.list(cursors ? Lists.andOneMore(query) : query);

                    return new Answer(200, lists.answer(query, page), Map.of());
                });
    }

    ResponseEntity<byte[]> read(HttpServletRequest request) {
        return answered(
                () -> repository.read(key(request)).map(this::found).orElse(Answer.NOT_FOUND));
    }

    ResponseEntity<byte[]> create(HttpServletRequest request) {
        return answered(
                () ->
                        repository
                                .create(input(Bodies.read(request)))
                                .map(record -> created(request, record))
                                .orElse(Answer.CONFLICT));
    }

    ResponseEntity<byte[]> replace(HttpServletRequest request) {
        return answered(
                () -> {
                    K key = key(request);
                    I input = input(keyed(key, Bodies.read(request)));
                    String asked = Versions.asked(request);

                    return repository
                            .revise(
                                    key,
                                    current -> {
                                        check(asked, current);
                                        return input;
                                    })
                            .map(this::found)
                            .orElse(Answer.NOT_FOUND);
                });
    }

    ResponseEntity<byte[]> revise(HttpServletRequest request) {
        return answered(
                () -> {
                    K key = key(request);
                    Object body = Bodies.read(request);
                    String asked = Versions.asked(request);

                    return repository
                            .revise(
                                    key,
                                    current -> {
                                        check(asked, current);
                                        return input(keyed(key, revised(current, body)));
                                    })
                            .map(this::found)
                            .orElse(Answer.NOT_FOUND);
                });
    }

    ResponseEntity<byte[]> remove(HttpServletRequest request) {
        return answered(
                () -> {
                    String asked = Versions.asked(request);
                    boolean removed =
                            repository.remove(key(request), current -> check(asked, current));

                    return removed ? new Answer(204, null, Map.of()) : Answer.NOT_FOUND;
                });
    }

    private static ResponseEntity<byte[]> answered(Supplier<Answer> asked) {
        try {
            return asked.get().response();
        } catch (Refused refused) {
            return refused.answer().response();
        }
    }

    /**
     * The key an address names, which is its last segment. Taken from the address as it was sent,
     * so that an encoded slash is part of the key and not the end of it.
     */
    private K key(HttpServletRequest request) {
        String address = request.getRequestURI();
        String segment = address.substring(address.lastIndexOf('/') + 1);
        K key = resource.keyType().reader().apply(Texts.decoded(segment));

        if (key == null) {
            throw new Refused(Answer.NOT_FOUND);
        }
        return key;
    }

    /** A body as the record's input, or refused with everything that is wrong with it. */
    private I input(Object body) {
        List<Issue> issues = new ArrayList<>();
        Object read = resource.input().read(body, "", issues);

        if (issues.isEmpty()) {
            Map<String, Object> checked = asMap(read);

            issues.addAll(Storable.issues(checked, resource.dates()));
            if (resource.keyIsSent()) {
                unaddressable(checked.get(resource.keyName()))
                        .map(message -> new Issue(resource.keyName(), message))
                        .ifPresent(issues::add);
            }
        }
        if (!issues.isEmpty()) {
            throw new Refused(Answer.invalid(issues));
        }
        return Json.as(asMap(read), resource.inputType());
    }

    /** What is wrong with a key that no address could name, if that is so of this one. */
    private static Optional<String> unaddressable(Object key) {
        // An address names a number in digits and nothing else.
        if (key instanceof Number number && number.longValue() < 0) {
            return Optional.of("Must not be negative");
        }
        return UNADDRESSABLE.contains(key.toString())
                ? Optional.of("Cannot be the last part of a URL")
                : Optional.empty();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object read) {
        return (Map<String, Object>) read;
    }

    /** A body with the key the address named, whatever the body said: a record keeps its key. */
    private Object keyed(K key, Object body) {
        if (!resource.keyIsSent() || !(body instanceof Map<?, ?>)) {
            return body;
        }

        Map<String, Object> keyed = new LinkedHashMap<>(asMap(body));

        keyed.put(resource.keyName(), key instanceof Long number ? number : key.toString());
        return keyed;
    }

    /** A record with the fields a body names put in place of its own, where null blanks one. */
    private Object revised(R current, Object body) {
        if (!(body instanceof Map<?, ?>)) {
            return body;
        }

        Map<String, Object> revised = Json.tree(current);

        revised.keySet().removeAll(resource.owned());
        revised.putAll(asMap(body));
        revised.entrySet()
                .removeIf(
                        entry ->
                                entry.getValue() == null
                                        && !resource.nullable().contains(entry.getKey()));
        return revised;
    }

    private void check(String asked, R current) {
        if (asked != null && !Versions.matches(asked, Json.tree(current))) {
            throw new Refused(Answer.CHANGED);
        }
    }

    private Answer found(R record) {
        Map<String, Object> tree = Json.tree(record);

        return new Answer(200, tree, Map.of("ETag", Versions.of(tree)));
    }

    private Answer created(HttpServletRequest request, R record) {
        Map<String, Object> tree = Json.tree(record);
        String key = Texts.encoded(resource.key().apply(record).toString());

        return new Answer(
                201,
                tree,
                Map.of("ETag", Versions.of(tree), "Location", request.getRequestURI() + "/" + key));
    }
}
`,
  },
  {
    name: "Routes",
    source: java`package %KIT%;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;

/**
 * The routes a resource can have, one interface for each operation. A resource's controller takes
 * on the ones its config says it has, and says at which address.
 *
 * <p>Each is handed the request as it came. What a request means is the handlers' to say, so that
 * it is said once, and in the same words as every other formation service says it.
 */
public interface Routes {
    Handlers<?, ?, ?> handlers();

    /** {@code GET /}: a page of records. */
    interface Listed extends Routes {
        @GetMapping
        default ResponseEntity<byte[]> list(HttpServletRequest request) {
            return handlers().list(request);
        }
    }

    /** {@code GET /:key}: one record, with its version as its ETag. */
    interface Read extends Routes {
        @GetMapping("/{key}")
        default ResponseEntity<byte[]> read(HttpServletRequest request) {
            return handlers().read(request);
        }
    }

    /** {@code POST /}: a new record, and where it lives. */
    interface Created extends Routes {
        @PostMapping
        default ResponseEntity<byte[]> create(HttpServletRequest request) {
            return handlers().create(request);
        }
    }

    /** {@code PUT /:key} for a whole record, and {@code PATCH /:key} for some of its fields. */
    interface Updated extends Routes {
        @PutMapping("/{key}")
        default ResponseEntity<byte[]> replace(HttpServletRequest request) {
            return handlers().replace(request);
        }

        @PatchMapping("/{key}")
        default ResponseEntity<byte[]> revise(HttpServletRequest request) {
            return handlers().revise(request);
        }
    }

    /** {@code DELETE /:key}. */
    interface Deleted extends Routes {
        @DeleteMapping("/{key}")
        default ResponseEntity<byte[]> remove(HttpServletRequest request) {
            return handlers().remove(request);
        }
    }
}
`,
  },
  {
    name: "ErrorAnswers",
    source: java`package %KIT%;

import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;

import org.springframework.boot.webmvc.error.ErrorController;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * What a request is answered with that no route was asked, or that a route failed on: the same
 * kind of JSON as every other answer, and nothing of why. Why is in the log.
 */
@RestController
public class ErrorAnswers implements ErrorController {
    @RequestMapping("${"${"}server.error.path:${"${"}error.path:/error}}")
    ResponseEntity<byte[]> answer(HttpServletRequest request) {
        Object status = request.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);

        // Asked for by its address and not by a failure, this is no route either.
        return answer(status == null ? 404 : (int) status).response();
    }

    private static Answer answer(int status) {
        return switch (status) {
            case 400 -> Answer.MALFORMED;
            case 404 -> Answer.NOT_FOUND;
            case 405 -> Answer.refusal(status, "method_not_allowed");
            default -> Answer.refusal(status, status < 500 ? "refused" : "internal");
        };
    }
}
`,
  },
  {
    name: "KitConfiguration",
    source: java`package %KIT%;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

import jakarta.servlet.ServletException;

import org.apache.catalina.connector.Connector;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ValveBase;
import org.apache.tomcat.util.buf.EncodedSolidusHandling;

import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/**
 * What the kit needs of the server it runs in. An app that scans the kit's package has it, and
 * any other imports it.
 */
@Configuration(proxyBeanMethods = false)
@Import(ErrorAnswers.class)
public class KitConfiguration {
    /** Characters a browser leaves as they are in an address, and Tomcat refuses unless told. */
    private static final String AS_SENT = "\"<>[\\]^${"`"}{|}";

    @Bean
    WebServerFactoryCustomizer<TomcatServletWebServerFactory> addressesAsSent() {
        return factory -> {
            factory.addConnectorCustomizers(KitConfiguration::takeAsSent);
            factory.addEngineValves(new Unreadable());
        };
    }

    /**
     * A key may hold a slash or a backslash, encoded. Tomcat answers such an address itself,
     * where these routes read the key out of the address as it was sent.
     */
    private static void takeAsSent(Connector connector) {
        connector.setProperty("relaxedPathChars", AS_SENT);
        connector.setProperty("relaxedQueryChars", AS_SENT);
        connector.setEncodedSolidusHandling(EncodedSolidusHandling.PASS_THROUGH.getValue());
        connector.setEncodedReverseSolidusHandling(EncodedSolidusHandling.PASS_THROUGH.getValue());
    }

    /**
     * Answers for an address Tomcat cannot read ({@code %zz}, {@code %00}). It gives up on one
     * before it has found an app for it, so no app's error page is asked, and its own is a page of
     * HTML. No record is at an address that spells nothing, and that is all there is to say.
     *
     * <p>And for one that is only read as a route's, and is not written as it: see {@link
     * #isPlain}. Tomcat and Spring would find the route all the same, and a rule in front that goes
     * by the address would have been shown another one. So it is refused here, on the address as it
     * was sent and before anything has read it.
     *
     * <p><b>For whoever adds access rules:</b> decide on the handler Spring matched, and never on a
     * path as text. {@code getRequestURI()} is the address as it was sent, {@code getServletPath()}
     * is Tomcat's reading of it, and neither is what Spring matched: {@code /tags/%2e%2e} has the
     * servlet path {@code /}, and runs the route of {@code /tags/{key}} with the key {@code ..}.
     * This valve does not make up for it. It does not know the routes, so it lets a code through in
     * a last segment that may be a key. A fixed word there ({@code /auth/login}) is also found by
     * {@code /auth/%6Cogin}.
     */
    private static final class Unreadable extends ValveBase {
        private static final byte[] NOT_FOUND =
                Json.text(Answer.NOT_FOUND.body()).getBytes(StandardCharsets.UTF_8);

        Unreadable() {
            super(true);
        }

        @Override
        public void invoke(Request request, Response response)
                throws IOException, ServletException {
            // No app was found for an address that cannot be read. The rest goes by the address
            // as the client wrote it, with nothing decoded and nothing left out.
            if (request.getContext() != null
                    && isPlain(request.getRequestURI(), request.getContext().getPath())) {
                getNext().invoke(request, response);
                return;
            }
            response.setSuspended(false);
            response.setStatus(Answer.NOT_FOUND.status());
            response.setContentType("application/json");
            response.setContentLength(NOT_FOUND.length);
            response.getOutputStream().write(NOT_FOUND);
            response.finishResponse();
        }

        /**
         * Whether an address is written as the route it is read as.
         *
         * <p>It has no semicolon. What follows one is a parameter of the segment, which is left
         * out where a route is looked for: {@code /orders;x=1} would be {@code /orders}. An
         * encoded one ({@code %3B}) is a character like any other, of a key that has a semicolon
         * in it, since the address is split before it is decoded.
         *
         * <p>It has a character written as its code only where a key can be, which is in the last
         * of two segments or more. A route's own words need none, and each segment is decoded
         * before it is compared: {@code /%6Frders} would be {@code /orders}.
         *
         * @param app where the app starts ({@code server.servlet.context-path}), or nothing. An
         *     address has to begin with it as it is set, so one set in characters that have to be
         *     encoded is never found.
         */
        private static boolean isPlain(String address, String app) {
            if (address.indexOf(';') >= 0 || !address.startsWith(app)) {
                return false;
            }

            String path = address.substring(app.length());
            String before = path.substring(0, Math.max(path.lastIndexOf('/'), 0));
            boolean alone = before.chars().allMatch(each -> each == '/');

            return (alone ? path : before).indexOf('%') < 0;
        }
    }
}
`,
  },
];
