import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * How a list is asked for and put in order, and the storage it is read from.
 *
 * A query is read into data (`ListQuery`) and not into code, so that a
 * repository on a database can be written from the same values the in-memory
 * one compares by.
 */
export const LIST_FILES: readonly KitFile[] = [
  {
    name: "Kind",
    source: java`package %KIT%;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * What a field holds, as far as a list goes by it: how a query spells a value of it, how a cursor
 * does, and what two of them are compared by.
 *
 * <p>What is compared is text or a number. A point in time is its milliseconds, and false comes
 * before true.
 */
public enum Kind {
    TEXT(null) {
        @Override
        Object read(String raw) {
            return raw;
        }
    },
    ID("Must be a uuid") {
        @Override
        Object read(String raw) {
            return KeyType.isUuid(raw) ? Texts.folded(raw) : null;
        }
    },
    WHOLE("Must be a whole number") {
        @Override
        Object read(String raw) {
            return Numbers.whole(raw);
        }
    },
    NUMBER("Must be a number") {
        @Override
        Object read(String raw) {
            return Numbers.decimal(raw);
        }
    },
    BOOLEAN("Must be true or false") {
        @Override
        Object read(String raw) {
            return raw.equals("true") || raw.equals("false")
                    ? compared(Boolean.valueOf(raw))
                    : null;
        }
    },
    DAY("Must be a day, as YYYY-MM-DD") {
        @Override
        Object read(String raw) {
            return Format.DAY.reads(raw) && !raw.startsWith("0000-") ? raw : null;
        }
    },
    INSTANT("Must be a date and time in UTC, as 2030-01-21T09:30:00Z") {
        @Override
        Object read(String raw) {
            return Format.INSTANT.reads(raw) && !raw.startsWith("0000-")
                    ? compared(Moments.end(raw))
                    : null;
        }
    };

    private final String message;

    Kind(String message) {
        this.message = message;
    }

    /** What a query is told when it spells no value of the kind. */
    String message() {
        return message;
    }

    /** A value as a query spells it, as what it is compared by, or null where it spells none. */
    abstract Object read(String raw);

    /** A value as a cursor holds it, likewise. A client may have written it: it is not trusted. */
    Object placed(Object held) {
        if (this == WHOLE || this == NUMBER || this == BOOLEAN) {
            boolean typed = this == BOOLEAN ? held instanceof Boolean : held instanceof Double;

            return typed ? compared(held) : null;
        }
        return held instanceof String text && text.indexOf('\0') < 0 ? read(text) : null;
    }

    /** What a record holds, as what it is compared by, or null where it holds nothing. */
    Object compared(Object held) {
        if (held instanceof Number number) {
            return number.doubleValue();
        }
        if (held instanceof Boolean said) {
            return said ? 1.0 : 0.0;
        }
        if (held instanceof Instant moment) {
            return (double) moment.toEpochMilli();
        }
        if (held instanceof Choice choice) {
            return choice.value();
        }
        if (held instanceof UUID || held instanceof LocalDate) {
            return held.toString();
        }
        return this == ID && held != null ? Texts.folded(held.toString()) : held;
    }

    /** Two of those, smallest first. 0 and -0 are one number. */
    static int compare(Object left, Object right) {
        return left instanceof String text
                ? Texts.compare(text, (String) right)
                : Double.compare((Double) left + 0.0, (Double) right + 0.0);
    }
}
`,
  },
  {
    name: "KeyType",
    source: java`package %KIT%;

import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * What a record is identified by, and how an address spells it.
 *
 * @param kind what two keys are compared by
 * @param reader the key an address's last segment names, or null where it can name none
 */
public record KeyType<K>(Kind kind, Function<String, K> reader) {
    private static final Pattern IS_UUID =
            Pattern.compile("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    private static final Pattern DIGITS = Pattern.compile("[0-9]+");

    /** A uuid, which is one key in either case. */
    public static final KeyType<UUID> ID =
            new KeyType<>(Kind.ID, raw -> isUuid(raw) ? UUID.fromString(raw) : null);

    /** A whole number. */
    public static final KeyType<Long> WHOLE =
            new KeyType<>(
                    Kind.WHOLE,
                    raw -> {
                        Double read = DIGITS.matcher(raw).matches() ? Numbers.whole(raw) : null;

                        return read == null ? null : read.longValue();
                    });

    /**
     * Text, compared as it is spelled. None with a character that no column keeps: half of a
     * surrogate pair is sent to a database as another character, and would name another record.
     */
    public static final KeyType<String> TEXT =
            new KeyType<>(Kind.TEXT, raw -> Texts.isUnstorable(raw) ? null : raw);

    static boolean isUuid(String text) {
        return IS_UUID.matcher(text).matches();
    }

    /** A key as a cursor holds it, as what it is compared by, or null where it is no key. */
    Object placed(Object held) {
        boolean fraction =
                kind == Kind.WHOLE
                        && held instanceof Double number
                        && (number != Math.rint(number) || Math.abs(number) > Numbers.MAX_SAFE);

        return fraction ? null : kind.placed(held);
    }
}
`,
  },
  {
    name: "Column",
    source: java`package %KIT%;

import java.util.Set;
import java.util.function.Function;

/**
 * A field of a record that a list goes by.
 *
 * @param name the field's name in a record's JSON, and in a query
 * @param held what a record holds in it, or null
 * @param uses what a list can do with it
 */
public record Column<R>(String name, Kind kind, Function<R, Object> held, Set<Use> uses) {
    /** What a list can do with a field. */
    public enum Use {
        /** Be narrowed to the records that hold exactly a value: {@code ?name=value}. */
        EQUALS,
        /** Be narrowed to a range, at either end: {@code ?name.from=} and {@code ?name.to=}. */
        RANGE,
        /** Be narrowed to the records whose text has some text in it: {@code ?name.contains=}. */
        CONTAINS,
        /** Be put in order of it: {@code ?sort=name}, or {@code ?sort=-name}. */
        SORT,
        /** Be read on from a cursor in that order. Not a long text, which a cursor would hold. */
        CURSOR
    }

    public static <R> Column<R> of(String name, Kind kind, Function<R, Object> held, Use... uses) {
        return new Column<>(name, kind, held, Set.of(uses));
    }

    boolean is(Use use) {
        return uses.contains(use);
    }

    /** What a record is compared by here, or null where it holds nothing. */
    Object of(R record) {
        return kind.compared(held.apply(record));
    }
}
`,
  },
  {
    name: "Condition",
    source: java`package %KIT%;

import %KIT%.Column.Use;

/**
 * One thing a list is narrowed by. A record that holds nothing in the field meets none, as in a
 * database, where nothing is equal to a blank.
 *
 * @param value what the field is compared with: text, or a number (see {@link Kind})
 */
public record Condition<R>(Column<R> column, Test test, Object value) {
    /** How a field is compared with the value. */
    public enum Test {
        EQUALS(Use.EQUALS, ""),
        FROM(Use.RANGE, ".from"),
        TO(Use.RANGE, ".to"),
        CONTAINS(Use.CONTAINS, ".contains");

        private final Use use;
        private final String suffix;

        Test(Use use, String suffix) {
            this.use = use;
            this.suffix = suffix;
        }

        /** What a field has to be let do for it to be asked this. */
        Use use() {
            return use;
        }

        /** What a query calls it: the field's name, and this after it. */
        String nameFor(Column<?> column) {
            return column.name() + suffix;
        }
    }

    boolean holds(R record) {
        Object held = column.of(record);

        if (held == null) {
            return false;
        }
        return switch (test) {
            case EQUALS -> Kind.compare(held, value) == 0;
            case FROM -> Kind.compare(held, value) >= 0;
            case TO -> Kind.compare(held, value) <= 0;
            // The letters A to Z in either case, and nothing else folded.
            case CONTAINS -> Texts.folded((String) held).contains(Texts.folded((String) value));
        };
    }
}
`,
  },
  {
    name: "ListOrder",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.List;

/**
 * The order a list is in: by some fields, and then by key, which makes it an order no two records
 * are level in. A list read a page at a time neither repeats a record nor skips one.
 *
 * @param sort what the query asked for, as it spelled it, or null for the list's own order
 * @param by the fields it goes by: none where it goes by the key alone
 * @param descending largest first. Records that are level still come smallest key first, unless
 *     the key is what was asked for
 * @param cursors whether a page in this order says where the next one starts
 */
public record ListOrder<R>(
        String sort, List<Column<R>> by, boolean descending, boolean cursors) {
    /**
     * A place in the order: what it reads of a record. The records that follow a place are the
     * ones the order puts after it, whether or not the record it was cut from is still there.
     *
     * @param key the record's key, as it is compared
     * @param held what it holds in each field, null for nothing
     */
    public record Place(Object key, List<Object> held) {}

    Place of(Object key, R record) {
        List<Object> held = new ArrayList<>();

        for (Column<R> column : by) {
            held.add(column.of(record));
        }
        return new Place(key, held);
    }

    int compare(Place left, Place right) {
        for (int at = 0; at < by.size(); at++) {
            Object a = left.held().get(at);
            Object b = right.held().get(at);
            int found = compare(a, b);

            if (found != 0) {
                return found;
            }
        }

        int found = Kind.compare(left.key(), right.key());

        return descending && by.isEmpty() ? -found : found;
    }

    /** What holds nothing comes after what holds something, whichever way the rest are going. */
    private int compare(Object left, Object right) {
        if (left == null || right == null) {
            return Boolean.compare(left == null, right == null);
        }
        return descending ? Kind.compare(right, left) : Kind.compare(left, right);
    }
}
`,
  },
  {
    name: "ListQuery",
    source: java`package %KIT%;

import java.util.List;

/**
 * Which slice a list returns, of which records and in what order.
 *
 * @param limit how many records, which is one more than a page shows where the routes ask: that
 *     it came back is how they know a page follows
 * @param offset how many to pass over first, counted from {@code after} where there is one
 * @param after the place the slice starts behind, or null for the start of the list
 * @param where everything a record has to meet to be on the list
 */
public record ListQuery<R>(
        long limit,
        long offset,
        ListOrder.Place after,
        List<Condition<R>> where,
        ListOrder<R> order) {}
`,
  },
  {
    name: "Page",
    source: java`package %KIT%;

import java.util.List;

/**
 * One slice of a list, and how many records the list has in all, whatever slice was asked for.
 */
public record Page<R>(List<R> items, long total) {}
`,
  },
  {
    name: "QueryText",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * The parameters of a query, as {@code URLSearchParams} reads them.
 *
 * <p>Read here and not by the servlet container, which mixes them with the fields of a form in
 * the body and answers a query it cannot decode for itself.
 */
final class QueryText {
    private record Parameter(String name, String value) {}

    private final List<Parameter> parameters = new ArrayList<>();

    QueryText(String query) {
        for (String part : (query == null ? "" : query).split("&")) {
            int equals = part.indexOf('=');

            if (!part.isEmpty()) {
                parameters.add(
                        new Parameter(
                                spelled(equals < 0 ? part : part.substring(0, equals)),
                                equals < 0 ? "" : spelled(part.substring(equals + 1))));
            }
        }
    }

    private static String spelled(String text) {
        return Texts.decoded(text.replace('+', ' '));
    }

    /** Each name there is, once, in the order the names first came. */
    Set<String> names() {
        Set<String> names = new LinkedHashSet<>();

        for (Parameter parameter : parameters) {
            names.add(parameter.name());
        }
        return names;
    }

    List<String> all(String name) {
        return parameters.stream()
                .filter(parameter -> parameter.name().equals(name))
                .map(Parameter::value)
                .toList();
    }

    /** The first value given under a name, or null where there is none. */
    String first(String name) {
        List<String> values = all(name);

        return values.isEmpty() ? null : values.get(0);
    }
}
`,
  },
  {
    name: "Lists",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import %KIT%.Column.Use;
import %KIT%.Condition.Test;

/**
 * Reads what a list is asked for out of a query, and writes what it answers.
 *
 * <p>Everything wrong with a query is said at once: first what narrows it, then the order, then
 * the cursor, which is not looked at in an order that is refused.
 */
final class Lists<K, R> {
    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 200;
    private static final int LONGEST_CONTAINED = 200;
    private static final String TWICE = "Given more than once";
    private static final String AFTER = "after";

    /** What a list reads for itself, and is not narrowed by. */
    private static final Set<String> OWN = Set.of("limit", "offset", AFTER, "sort");

    private final Resource<K, R, ?> resource;

    Lists(Resource<K, R, ?> resource) {
        this.resource = resource;
    }

    /** What a query asks for. The limit is the page's own: see {@link #answer}. */
    ListQuery<R> read(String text) {
        QueryText query = new QueryText(text);
        List<Issue> issues = new ArrayList<>();
        List<Condition<R>> where = new ArrayList<>();

        for (String name : query.names()) {
            if (!OWN.contains(name)) {
                Condition<R> read = condition(name, query.all(name), issues);

                if (read != null) {
                    where.add(read);
                }
            }
        }

        ListOrder<R> order = order(query.all("sort"), issues);
        ListOrder.Place after = order == null ? null : after(query, order, issues);

        if (!issues.isEmpty()) {
            throw new Refused(Answer.invalid(issues));
        }

        long asked = Numbers.counted(query.first("limit"), DEFAULT_LIMIT);
        long limit = Math.max(1, Math.min(asked, MAX_LIMIT));

        return new ListQuery<>(
                limit, Numbers.counted(query.first("offset"), 0), after, where, order);
    }

    /** One record more than the page shows is asked for: that it came is how a next is known. */
    static <R> ListQuery<R> andOneMore(ListQuery<R> query) {
        return new ListQuery<>(
                query.limit() + 1, query.offset(), query.after(), query.where(), query.order());
    }

    /** A page's JSON. In an order that has no cursor it says nothing of what follows. */
    Map<String, Object> answer(ListQuery<R> query, Page<R> page) {
        List<R> shown = page.items().stream().limit(query.limit()).toList();
        Map<String, Object> body = new LinkedHashMap<>();

        body.put("items", shown.stream().map(Json::tree).toList());
        body.put("total", page.total());
        if (page.items().size() > shown.size() && query.order().cursors()) {
            body.put("next", cursor(query.order(), shown.get(shown.size() - 1)));
        }
        return body;
    }

    private Condition<R> condition(String name, List<String> values, List<Issue> issues) {
        String raw = values.get(0);

        for (Column<R> column : resource.columns()) {
            for (Test test : Test.values()) {
                if (column.is(test.use()) && name.equals(test.nameFor(column))) {
                    Object value = column.kind().read(raw);
                    String wrong = wrongWith(values, value == null, column.kind(), test);

                    if (wrong != null) {
                        issues.add(new Issue(name, wrong));
                    }
                    return new Condition<>(column, test, value);
                }
            }
        }
        issues.add(new Issue(name, "Not something this list can be narrowed by"));
        return null;
    }

    /** What is wrong with what a filter was given, or null where nothing is. */
    private static String wrongWith(List<String> values, boolean unread, Kind kind, Test test) {
        String raw = values.get(0);

        if (values.size() > 1) {
            return TWICE;
        }
        // No column holds U+0000, so no record holds this value.
        if (raw.indexOf('\0') >= 0) {
            return Storable.UNSTORABLE;
        }
        if (unread) {
            return kind.message();
        }
        return test == Test.CONTAINS && Texts.length(raw) > LONGEST_CONTAINED
                ? "Must be at most " + LONGEST_CONTAINED + " characters"
                : null;
    }

    /** The order asked for, or null where it is refused. */
    private ListOrder<R> order(List<String> values, List<Issue> issues) {
        if (values.isEmpty()) {
            return ordered(null, resource.ownOrder(), false);
        }

        String raw = values.get(0);
        // A field may itself be named with the sign, so the name as it stands is tried first.
        Column<R> upward = sorted(raw);
        Column<R> column =
                upward == null && raw.startsWith("-") ? sorted(raw.substring(1)) : upward;

        if (values.size() > 1) {
            issues.add(new Issue("sort", TWICE));
            return null;
        }
        if (column == null) {
            issues.add(new Issue("sort", "Not something this list can be sorted by"));
            return null;
        }

        List<Column<R>> by =
                column.name().equals(resource.keyName()) ? List.of() : List.of(column);

        return ordered(raw, by, upward == null);
    }

    private ListOrder<R> ordered(String sort, List<Column<R>> by, boolean descending) {
        boolean cursors =
                resource.keyIsPlaced() && by.stream().allMatch(column -> column.is(Use.CURSOR));

        return new ListOrder<>(sort, by, descending, cursors);
    }

    private Column<R> sorted(String name) {
        return resource.columns().stream()
                .filter(column -> column.is(Use.SORT) && column.name().equals(name))
                .findFirst()
                .orElse(null);
    }

    /** Where the page starts, or null for the start of the list. */
    private ListOrder.Place after(QueryText query, ListOrder<R> order, List<Issue> issues) {
        List<String> values = query.all(AFTER);

        if (values.isEmpty()) {
            return null;
        }

        List<Object> read = Cursors.read(values.get(0));
        ListOrder.Place place = read == null ? null : place(order, read);

        if (values.size() > 1) {
            issues.add(new Issue(AFTER, TWICE));
        } else if (query.first("offset") != null) {
            issues.add(new Issue(AFTER, "Cannot be given with offset"));
        } else if (!order.cursors()) {
            issues.add(
                    new Issue(AFTER, "Cannot be given in this order, which is read on by offset"));
        } else if (read != null && !Objects.equals(read.get(0), order.sort())) {
            issues.add(new Issue(AFTER, "Made for another order than the one asked for"));
        } else if (place == null) {
            issues.add(new Issue(AFTER, "Not a cursor this list gave"));
        }
        return place;
    }

    /** What a cursor holds, as a place in the order, or null where it is no place in it. */
    private ListOrder.Place place(ListOrder<R> order, List<Object> read) {
        List<Column<R>> by = order.by();
        Object key = read.size() == by.size() + 2 ? resource.keyType().placed(read.get(1)) : null;

        if (key == null) {
            return null;
        }

        List<Object> held = new ArrayList<>();

        for (int at = 0; at < by.size(); at++) {
            Object sent = read.get(at + 2);
            Object value = sent == null ? null : by.get(at).kind().placed(sent);

            if (sent != null && value == null) {
                return null;
            }
            held.add(value);
        }
        return new ListOrder.Place(key, held);
    }

    /** The place a page ended at: the order it is in, the record's key, and what it holds. */
    private String cursor(ListOrder<R> order, R last) {
        Map<String, Object> record = Json.tree(last);
        List<Object> held = new ArrayList<>();

        held.add(order.sort());
        held.add(record.get(resource.keyName()));
        for (Column<R> column : order.by()) {
            held.add(record.get(column.name()));
        }
        return Cursors.text(held);
    }
}
`,
  },
  {
    name: "Cursors",
    source: java`package %KIT%;

import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.regex.Pattern;

/**
 * A cursor as text: a JSON list, in the hex of its bytes. Hex, because it goes in an address as it
 * is, and a client is not tempted to write one.
 */
final class Cursors {
    private static final Pattern HEX = Pattern.compile("(?:[0-9a-f]{2})+");

    private Cursors() {}

    static String text(List<Object> held) {
        return HexFormat.of().formatHex(Json.text(held).getBytes(StandardCharsets.UTF_8));
    }

    /** The list a cursor spells, or null where it spells none a cursor could be. */
    static List<Object> read(String cursor) {
        if (!HEX.matcher(cursor).matches()) {
            return null;
        }
        try {
            byte[] bytes = HexFormat.of().parseHex(cursor);
            // Strictly: bytes that are not text are no cursor, where a body's are read past.
            String text =
                    StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();

            return Json.parse(text) instanceof List<?> held && isWritten(held)
                    ? new ArrayList<>(held)
                    : null;
        } catch (CharacterCodingException | IllegalArgumentException unread) {
            return null;
        }
    }

    /** Whether a list is one a cursor is made of: an order or null, and then single values. */
    private static boolean isWritten(List<?> held) {
        return !held.isEmpty()
                && (held.get(0) == null || held.get(0) instanceof String)
                && held.stream().allMatch(Cursors::isPlain);
    }

    private static boolean isPlain(Object value) {
        if (value instanceof String text) {
            return text.codePoints().noneMatch(Texts::isHalf);
        }
        return value == null
                || value instanceof Boolean
                || (value instanceof Double number && !number.isInfinite());
    }
}
`,
  },
];
