import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * What a value is: JSON as JavaScript reads and writes it, numbers and text as
 * JavaScript compares them, and moments as the storage keeps them.
 *
 * A generated service answers as the TypeScript one does, and the two runtimes
 * differ in small things that a client can see. Java writes `1.0` where
 * JavaScript writes `1`, orders text by UTF-16 unit, and has no `Number(text)`.
 * Each of those is settled in one class here.
 */
export const VALUE_FILES: readonly KitFile[] = [
  {
    name: "Json",
    source: java`package %KIT%;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

import tools.jackson.core.JacksonException;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.core.ObjectReadContext;
import tools.jackson.core.StreamReadConstraints;
import tools.jackson.core.json.JsonFactory;
import tools.jackson.databind.MapperFeature;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.module.SimpleModule;

/**
 * JSON as a tree of plain values: a map, a list, text, a number, a boolean or null.
 *
 * <p>A body is read into such a tree, checked as one, and only then made into a record. Every
 * number is read as a double and written as JavaScript writes one, so that {@code 1.0} is sent
 * back as {@code 1}.
 */
public final class Json {
    /** The digits of an escape. One is written for each character of a text that needs it. */
    private static final String HEX = "0123456789abcdef";

    /**
     * The reader's own limits are lifted: a body is already held to a number of bytes before it
     * is read, and past these limits the reader would call a body malformed that is only too deep.
     */
    private static final JsonFactory FACTORY =
            JsonFactory.builder()
                    .streamReadConstraints(
                            StreamReadConstraints.builder()
                                    .maxNestingDepth(Integer.MAX_VALUE)
                                    .maxNumberLength(Integer.MAX_VALUE)
                                    .maxNameLength(Integer.MAX_VALUE)
                                    .build())
                    .build();

    /** For what a client is sent, and for what a database is. They spell a moment differently. */
    private static final JsonMapper MAPPER = mapper(Moments::text);

    private static final JsonMapper STORED = mapper(Moments::stored);

    private Json() {}

    private static JsonMapper mapper(Function<Instant, String> moments) {
        return JsonMapper.builder()
                .disable(MapperFeature.SORT_PROPERTIES_ALPHABETICALLY)
                .addModule(
                        new SimpleModule()
                                .addSerializer(new Moments.Writer(moments))
                                .addDeserializer(Instant.class, new Moments.Reader()))
                .build();
    }

    /**
     * The value a JSON text spells. Read with a stack of its own and not by recursion: a body may
     * open a hundred thousand lists, one in another.
     *
     * @throws IllegalArgumentException when the text is not JSON
     */
    public static Object parse(String text) {
        List<Object> root = new ArrayList<>();
        Deque<Object> open = new ArrayDeque<>();
        String name = null;

        open.push(root);
        try (JsonParser parser = FACTORY.createParser(ObjectReadContext.empty(), text)) {
            for (JsonToken token = parser.nextToken(); token != null; token = parser.nextToken()) {
                switch (token) {
                    case PROPERTY_NAME -> name = parser.currentName();
                    case END_OBJECT, END_ARRAY -> open.pop();
                    case START_OBJECT -> open.push(put(open.peek(), name, new LinkedHashMap<>()));
                    case START_ARRAY -> open.push(put(open.peek(), name, new ArrayList<>()));
                    case VALUE_NULL -> put(open.peek(), name, null);
                    case VALUE_TRUE, VALUE_FALSE ->
                            put(open.peek(), name, token == JsonToken.VALUE_TRUE);
                    case VALUE_STRING -> put(open.peek(), name, parser.getString());
                    default -> put(open.peek(), name, Double.valueOf(parser.getString()));
                }
            }
        } catch (JacksonException cause) {
            throw new IllegalArgumentException("not JSON", cause);
        }
        // One value and nothing after it: two values with a space between are not a text of JSON.
        if (root.size() != 1) {
            throw new IllegalArgumentException("not one JSON value");
        }
        return root.get(0);
    }

    @SuppressWarnings("unchecked")
    private static <T> T put(Object container, String name, T value) {
        if (container instanceof Map<?, ?>) {
            ((Map<String, Object>) container).put(name, value);
        } else {
            ((List<Object>) container).add(value);
        }
        return value;
    }

    /** A record as the tree its JSON is. */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> tree(Object held) {
        return MAPPER.convertValue(held, LinkedHashMap.class);
    }

    /** A tree the rules have passed, as the type it was checked for. */
    public static <T> T as(Map<String, Object> tree, Class<T> type) {
        return MAPPER.convertValue(tree, type);
    }

    /** A record a database spelled as JSON. */
    static <T> T read(String text, Class<T> type) {
        return MAPPER.convertValue(parse(text), type);
    }

    /** What a client sent, as JSON for a database to read. */
    static String stored(Object input) {
        return text(STORED.convertValue(input, LinkedHashMap.class));
    }

    /** A tree as JSON text, spelled as JavaScript's own {@code JSON.stringify} spells it. */
    public static String text(Object value) {
        StringBuilder out = new StringBuilder();

        write(value, out);
        return out.toString();
    }

    private static void write(Object value, StringBuilder out) {
        if (value instanceof Map<?, ?> map) {
            String before = "{";

            for (Map.Entry<?, ?> entry : map.entrySet()) {
                quote(entry.getKey().toString(), out.append(before));
                write(entry.getValue(), out.append(':'));
                before = ",";
            }
            out.append(map.isEmpty() ? "{}" : "}");
        } else if (value instanceof List<?> list) {
            String before = "[";

            for (Object item : list) {
                write(item, out.append(before));
                before = ",";
            }
            out.append(list.isEmpty() ? "[]" : "]");
        } else if (value instanceof Double number) {
            out.append(Numbers.text(number));
        } else if (value instanceof String text) {
            quote(text, out);
        } else {
            // A whole number, a boolean, or null.
            out.append(value);
        }
    }

    private static void quote(String text, StringBuilder out) {
        out.append('"');
        text.codePoints()
                .forEach(
                        point -> {
                            switch (point) {
                                case '"' -> out.append("\\\"");
                                case '\\' -> out.append("\\\\");
                                case '\b' -> out.append("\\b");
                                case '\f' -> out.append("\\f");
                                case '\n' -> out.append("\\n");
                                case '\r' -> out.append("\\r");
                                case '\t' -> out.append("\\t");
                                default -> {
                                    // Half of a surrogate pair has no bytes of its own, so it is
                                    // sent as the escape JSON has for it.
                                    if (point < ' ' || Texts.isHalf(point)) {
                                        out.append("\\u")
                                                .append(HEX.charAt(point >> 12 & 15))
                                                .append(HEX.charAt(point >> 8 & 15))
                                                .append(HEX.charAt(point >> 4 & 15))
                                                .append(HEX.charAt(point & 15));
                                    } else {
                                        out.appendCodePoint(point);
                                    }
                                }
                            }
                        });
        out.append('"');
    }
}
`,
  },
  {
    name: "Numbers",
    source: java`package %KIT%;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Numbers as JavaScript reads them out of text, and writes them into it. */
public final class Numbers {
    /** The largest whole number a double tells from its neighbours. */
    public static final double MAX_SAFE = 9_007_199_254_740_991.0;

    private static final Pattern DECIMAL =
            Pattern.compile("-?[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
    private static final Pattern WHOLE = Pattern.compile("-?[0-9]+");
    private static final Pattern LITERAL =
            Pattern.compile("[+-]?(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?");
    private static final Pattern IN_ANOTHER_BASE =
            Pattern.compile("0([xXoObB])([0-9a-fA-F]+)");

    private Numbers() {}

    /**
     * A number as JavaScript's {@code String(number)} writes it: the fewest digits that read back
     * as the same number, with an exponent only from 1e21 up and below 1e-6.
     *
     * <p>Not made from {@link Double#toString(double)}, which before JDK 19 gives more digits than
     * are needed for some numbers: what a service sends would then depend on the JDK it runs on.
     */
    public static String text(double number) {
        if (number == 0) {
            return "0";
        }

        BigDecimal shortest = shortest(new BigDecimal(Math.abs(number)), Math.abs(number));
        String digits = shortest.unscaledValue().toString();
        int count = digits.length();
        // Where the decimal point stands, counted from before the first digit.
        int point = count - shortest.scale();
        String sign = number < 0 ? "-" : "";

        if (point > 21 || point < -5) {
            String rest = count == 1 ? "" : "." + digits.substring(1);

            String direction = point > 0 ? "+" : "-";

            return sign + digits.charAt(0) + rest + "e" + direction + Math.abs(point - 1);
        }
        if (point <= 0) {
            return sign + "0." + "0".repeat(-point) + digits;
        }
        return point >= count
                ? sign + digits + "0".repeat(point - count)
                : sign + digits.substring(0, point) + "." + digits.substring(point);
    }

    private static double inBase(String letter, String digits) {
        int base =
                switch (letter) {
                    case "x", "X" -> 16;
                    case "o", "O" -> 8;
                    default -> 2;
                };

        try {
            return new BigInteger(digits, base).doubleValue();
        } catch (NumberFormatException none) {
            return Double.NaN;
        }
    }

    private static BigDecimal shortest(BigDecimal exact, double number) {
        for (int digits = 1; digits < 17; digits++) {
            BigDecimal below = exact.round(new MathContext(digits, RoundingMode.DOWN));
            BigDecimal above = exact.round(new MathContext(digits, RoundingMode.UP));
            boolean lower = exact.subtract(below).compareTo(above.subtract(exact)) <= 0;
            BigDecimal near = lower ? below : above;
            BigDecimal far = lower ? above : below;

            if (near.doubleValue() == number) {
                return near.stripTrailingZeros();
            }
            // Beside a power of two the nearer spelling can read back as the next number down
            // while the farther one reads back as this one.
            if (far.doubleValue() == number) {
                return far.stripTrailingZeros();
            }
        }
        return exact.round(new MathContext(17, RoundingMode.HALF_EVEN)).stripTrailingZeros();
    }

    /** A decimal number as a query spells one, or null where the text is not one. */
    static Double decimal(String raw) {
        Double read = DECIMAL.matcher(raw).matches() ? Double.valueOf(raw) : null;

        return read == null || read.isInfinite() ? null : read;
    }

    /** A whole number as a query spells one, or null where it is not one a double can tell. */
    static Double whole(String raw) {
        Double read = WHOLE.matcher(raw).matches() ? Double.valueOf(raw) : null;

        return read == null || Math.abs(read) > MAX_SAFE ? null : read;
    }

    /**
     * What a page is asked for with: a whole number from nothing up, in any spelling JavaScript's
     * {@code Number(text)} reads ({@code 2e0}, {@code 0x2}), or the fallback for anything else.
     */
    static long counted(String raw, long fallback) {
        String text = raw == null ? "" : Texts.trimmed(raw);
        Matcher based = IN_ANOTHER_BASE.matcher(text);
        double read = Double.NaN;

        if (LITERAL.matcher(text).matches()) {
            read = Double.parseDouble(text);
        } else if (based.matches()) {
            read = inBase(based.group(1), based.group(2));
        }
        return read >= 0 && read <= MAX_SAFE && read == Math.rint(read) ? (long) read : fallback;
    }
}
`,
  },
  {
    name: "Texts",
    source: java`package %KIT%;

import java.nio.charset.StandardCharsets;

/** Text as a database under the {@code C} collation and JavaScript's {@code trim} have it. */
final class Texts {
    private static final String HEX = "0123456789ABCDEF";

    private Texts() {}

    /** Whether a code point is half of a surrogate pair, standing without its other half. */
    static boolean isHalf(int point) {
        return point >= Character.MIN_SURROGATE && point <= Character.MAX_SURROGATE;
    }

    /** Whether no database column keeps the text: it holds U+0000, or half of a surrogate pair. */
    static boolean isUnstorable(String text) {
        return text.codePoints().anyMatch(point -> point == 0 || isHalf(point));
    }

    /** How long a text is, in characters and not in the units Java holds it in. */
    static int length(String text) {
        return text.codePointCount(0, text.length());
    }

    /**
     * Text by code point. {@link String#compareTo} goes by UTF-16 unit, which puts an emoji before
     * some characters it comes after.
     */
    static int compare(String left, String right) {
        int at = 0;

        while (at < left.length() && at < right.length() && left.charAt(at) == right.charAt(at)) {
            at++;
        }
        if (at == left.length() || at == right.length()) {
            return Integer.compare(left.length(), right.length());
        }

        char a = left.charAt(at);
        char b = right.charAt(at);

        // Two units differ. A surrogate stands for a character past every other unit's.
        return Character.isSurrogate(a) == Character.isSurrogate(b)
                ? Character.compare(a, b)
                : Boolean.compare(Character.isSurrogate(a), Character.isSurrogate(b));
    }

    /** The letters A to Z in lower case, and nothing else changed. */
    static String folded(String text) {
        StringBuilder out = new StringBuilder(text);

        for (int at = 0; at < out.length(); at++) {
            char letter = out.charAt(at);

            if (letter >= 'A' && letter <= 'Z') {
                out.setCharAt(at, (char) (letter + ('a' - 'A')));
            }
        }
        return out.toString();
    }

    /** Text without what JavaScript's {@code trim} takes off its ends, which is not Java's set. */
    static String trimmed(String text) {
        int from = 0;
        int to = text.length();

        while (from < to && isSpace(text.charAt(from))) {
            from++;
        }
        while (to > from && isSpace(text.charAt(to - 1))) {
            to--;
        }
        return text.substring(from, to);
    }

    private static boolean isSpace(char unit) {
        return (unit >= 0x09 && unit <= 0x0d)
                || unit == 0x20
                || unit == 0xa0
                || unit == 0x1680
                || (unit >= 0x2000 && unit <= 0x200a)
                || unit == 0x2028
                || unit == 0x2029
                || unit == 0x202f
                || unit == 0x205f
                || unit == 0x3000
                || unit == 0xfeff;
    }

    /** Text that was percent-encoded. A {@code %} that starts no byte stands for itself. */
    static String decoded(String text) {
        byte[] raw = text.getBytes(StandardCharsets.UTF_8);
        byte[] out = new byte[raw.length];
        int length = 0;

        for (int at = 0; at < raw.length; at++) {
            int high = at + 2 < raw.length ? Character.digit(raw[at + 1], 16) : -1;
            int low = at + 2 < raw.length ? Character.digit(raw[at + 2], 16) : -1;

            if (raw[at] == '%' && high >= 0 && low >= 0) {
                out[length++] = (byte) (high * 16 + low);
                at += 2;
            } else {
                out[length++] = raw[at];
            }
        }
        return new String(out, 0, length, StandardCharsets.UTF_8);
    }

    /** Text with U+FFFD for each half of a surrogate pair that stands alone: what has bytes. */
    static String wellFormed(String text) {
        int[] points = text.codePoints().map(point -> isHalf(point) ? 0xfffd : point).toArray();

        return new String(points, 0, points.length);
    }

    /** Text as one segment of an address, encoded as {@code encodeURIComponent} does. */
    static String encoded(String text) {
        StringBuilder out = new StringBuilder();

        for (byte unit : text.getBytes(StandardCharsets.UTF_8)) {
            boolean plain =
                    (unit >= '0' && unit <= '9')
                            || (unit >= 'A' && unit <= 'Z')
                            || (unit >= 'a' && unit <= 'z')
                            || "-_.!~*'()".indexOf(unit) >= 0;

            if (plain) {
                out.append((char) unit);
            } else {
                out.append('%').append(HEX.charAt((unit >> 4) & 15)).append(HEX.charAt(unit & 15));
            }
        }
        return out.toString();
    }
}
`,
  },
  {
    name: "Moments",
    source: java`package %KIT%;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.function.Function;

import tools.jackson.core.JsonGenerator;
import tools.jackson.core.JsonParser;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.SerializationContext;
import tools.jackson.databind.deser.std.StdDeserializer;
import tools.jackson.databind.ser.std.StdSerializer;

/**
 * A point in time as a record holds it: in UTC, to the microsecond.
 *
 * <p>Postgres keeps microseconds and rounds to them through a double, and a record's JSON shows
 * the first three digits of what was kept. The same is done here, so that a record reads the same
 * whatever it is stored in, and a database is sent what the client said.
 */
final class Moments {
    /** How long {@code 2030-01-21T09:30:00} is: what stands before the fraction. */
    private static final int TO_THE_SECOND = 19;

    private static final String LAST_SECOND = "9999-12-31T23:59:59";
    private static final Instant LAST = Instant.parse(LAST_SECOND + ".999Z");
    private static final DateTimeFormatter TEXT =
            DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);
    private static final DateTimeFormatter STORED =
            DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSSSSS'Z'")
                    .withZone(ZoneOffset.UTC);

    private Moments() {}

    /** The moment a checked text spells: {@code 2030-01-21T09:30:00.123456Z}. */
    static Instant read(String text) {
        Instant second = Instant.parse(text.substring(0, TO_THE_SECOND) + "Z");

        return second.plusNanos(micros(text) * 1000);
    }

    /** The same as an end of a range, which is never past the last moment that can be spelled. */
    static Instant end(String text) {
        Instant read = read(text);

        return read.isAfter(LAST) ? LAST : read;
    }

    /** Whether a text spells a moment that is kept as the first of the year 10000. */
    static boolean roundsPastTheLast(String text) {
        return text.startsWith(LAST_SECOND) && micros(text) >= 1_000_000;
    }

    static String text(Instant moment) {
        return TEXT.format(moment);
    }

    /** With every digit that is kept, for the database to keep. */
    static String stored(Instant moment) {
        return STORED.format(moment);
    }

    private static long micros(String text) {
        String fraction = text.substring(TO_THE_SECOND, text.length() - 1);

        return (long) Math.rint(Double.parseDouble("0" + fraction) * 1_000_000);
    }

    /** Writes a moment into a record's JSON, in one of the two ways above. */
    static final class Writer extends StdSerializer<Instant> {
        private final transient Function<Instant, String> spelling;

        Writer(Function<Instant, String> spelling) {
            super(Instant.class);
            this.spelling = spelling;
        }

        @Override
        public void serialize(Instant moment, JsonGenerator out, SerializationContext context) {
            out.writeString(spelling.apply(moment));
        }
    }

    /** Reads one out of a tree the rules have passed. */
    static final class Reader extends StdDeserializer<Instant> {
        Reader() {
            super(Instant.class);
        }

        @Override
        public Instant deserialize(JsonParser in, DeserializationContext context) {
            return Moments.read(in.getString());
        }
    }
}
`,
  },
  {
    name: "Maybe",
    source: java`package %KIT%;

import com.fasterxml.jackson.annotation.JsonValue;

import tools.jackson.core.JsonParser;
import tools.jackson.databind.BeanProperty;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.JavaType;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;
import tools.jackson.databind.deser.std.StdDeserializer;

/**
 * A value inside a document that may be left out and may also be null, which are told apart
 * there: a document is kept as it was sent. The component that holds one is null where nothing
 * was said, and holds one with a null in it where null was.
 *
 * <p>A record's own fields have no use for it. A column has one blank.
 */
@JsonDeserialize(using = Maybe.Reader.class)
public record Maybe<T>(@JsonValue T value) {
    /** Reads one, of whatever type the component that holds it names. */
    static final class Reader extends StdDeserializer<Maybe<?>> {
        private final transient JavaType held;

        Reader() {
            this(null);
        }

        private Reader(JavaType held) {
            super(Maybe.class);
            this.held = held;
        }

        @Override
        public ValueDeserializer<?> createContextual(
                DeserializationContext context, BeanProperty property) {
            return new Reader(context.getContextualType().containedType(0));
        }

        @Override
        public Maybe<?> deserialize(JsonParser in, DeserializationContext context) {
            return new Maybe<>(context.readValue(in, held));
        }

        @Override
        public Object getNullValue(DeserializationContext context) {
            return new Maybe<>(null);
        }

        @Override
        public Object getAbsentValue(DeserializationContext context) {
            return null;
        }
    }
}
`,
  },
  {
    name: "Choice",
    source: java`package %KIT%;

import com.fasterxml.jackson.annotation.JsonValue;

/** One of a schema's options for a field, held as an enum. */
public interface Choice {
    /** The option as the schema spells it, which is how it is sent and stored. */
    @JsonValue
    String value();
}
`,
  },
];
