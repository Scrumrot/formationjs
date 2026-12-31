import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * The rules a body is held to, in Zod's order and Zod's words.
 *
 * A resource states its rules as data (`OrderResource.INPUT`), and the classes
 * here apply them. What each accepts is not a matter of taste: a service
 * generated from the same schema in TypeScript checks it with Zod, and a client
 * must not be able to tell which of the two it is talking to. Every issue is
 * collected, each at its dotted path.
 */
export const RULE_FILES: readonly KitFile[] = [
  {
    name: "Issue",
    source: java`package %KIT%;

/**
 * One thing wrong with a request: a value in its body, at the dotted path a form field is bound
 * by, or a parameter in a list's query, by its name.
 */
public record Issue(String path, String message) {
    /** The path of a property or an item inside the value at a path. */
    static String under(String path, Object key) {
        return path.isEmpty() ? key.toString() : path + "." + key;
    }
}
`,
  },
  {
    name: "Rule",
    source: java`package %KIT%;

import java.util.List;

/** What a value in a request body is held to. */
public interface Rule {
    /** Stands for a property the body does not have, which is not the same as null. */
    Object ABSENT = new Object();

    /**
     * Reads a value found at a path, adding whatever is wrong with it to the issues. What comes
     * back is the value as a record holds it, and means nothing once there is an issue.
     */
    Object read(Object sent, String path, List<Issue> issues);
}
`,
  },
  {
    name: "Rules",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Predicate;

/**
 * The rules a schema is stated in. Each constant of a resource reads as its schema does:
 *
 * <pre>
 * required("sku", text().min(3, "Must be at least 3 characters")),
 * optional("notes", text().max(1000, "Must be at most 1000 characters")),
 * </pre>
 *
 * <p>The messages are the schema's, and are given in full: what a client is told can be found by
 * searching for it.
 */
public final class Rules {
    private Rules() {}

    /** A property of an object: its name, its rule, and what may stand in place of a value. */
    public record Property(
            String name, Rule rule, boolean optional, Null ofNull, Object fallback) {}

    /** What a property makes of null. */
    enum Null {
        /** It is a value like any other, for the rule to refuse or not. */
        IS_READ,
        /** It is the property's own blank, and is kept. */
        IS_KEPT,
        /** It is another way to leave the property out. */
        IS_LEFT_OUT
    }

    /** A property that has to be there, with a value. */
    public static Property required(String name, Rule rule) {
        return new Property(name, rule, false, Null.IS_READ, null);
    }

    /** A property that has to be there and may be null. */
    public static Property nullable(String name, Rule rule) {
        return new Property(name, rule, false, Null.IS_KEPT, null);
    }

    /** A property that may be left out, and may not be null. */
    public static Property optional(String name, Rule rule) {
        return new Property(name, rule, true, Null.IS_READ, null);
    }

    /** A property that may be left out or null. Storage has one blank, so null is left out too. */
    public static Property blank(String name, Rule rule) {
        return new Property(name, rule, true, Null.IS_LEFT_OUT, null);
    }

    /** The same inside a document, which is kept as it was sent: see {@link Maybe}. */
    public static Property maybe(String name, Rule rule) {
        return new Property(name, rule, true, Null.IS_KEPT, null);
    }

    /** A property that may be left out, and is then what the schema says it is. */
    public static Property defaulted(String name, Rule rule, Object fallback) {
        return new Property(name, rule, true, Null.IS_READ, fallback);
    }

    /** The same, of a property that may also be null, which leaves it blank. */
    public static Property blankOrDefaulted(String name, Rule rule, Object fallback) {
        return new Property(name, rule, true, Null.IS_LEFT_OUT, fallback);
    }

    /** An object. A property it does not name is left out, and not refused. */
    public static Rule object(Property... properties) {
        return (sent, path, issues) -> {
            if (!(sent instanceof Map<?, ?> body)) {
                return mistyped("object", sent, path, issues);
            }

            Map<String, Object> read = new LinkedHashMap<>();

            for (Property property : properties) {
                String name = property.name();
                Object value = body.containsKey(name) ? body.get(name) : Rule.ABSENT;

                if (value == Rule.ABSENT && property.optional()) {
                    if (property.fallback() != null) {
                        read.put(name, property.fallback());
                    }
                } else if (value == null && property.ofNull() == Null.IS_KEPT) {
                    read.put(name, null);
                } else if (value != null || property.ofNull() == Null.IS_READ) {
                    read.put(name, property.rule().read(value, Issue.under(path, name), issues));
                }
            }
            return read;
        };
    }

    /** A value the schema gives no type, kept as the JSON it is. All it has to do is be there. */
    public static Rule anything() {
        return (sent, path, issues) ->
                sent == Rule.ABSENT ? mistyped("nonoptional", sent, path, issues) : sent;
    }

    public static Rule bool() {
        return (sent, path, issues) ->
                sent instanceof Boolean ? sent : mistyped("boolean", sent, path, issues);
    }

    /** One of a list of options: text, or a number. */
    public static Rule oneOf(String message, Object... options) {
        return (sent, path, issues) -> {
            for (Object option : options) {
                boolean same =
                        option instanceof Number number && sent instanceof Number other
                                ? number.doubleValue() == other.doubleValue()
                                : option.equals(sent);

                if (same) {
                    return option;
                }
            }
            return refused(message, path, issues);
        };
    }

    /** A calendar day as ISO text, or a point in time as ISO text in UTC. */
    public static Rule dated(Format format, String message) {
        return (sent, path, issues) ->
                sent instanceof String text && format.reads(text)
                        ? text
                        : refused(message, path, issues);
    }

    public static Text text() {
        return new Text(null, null, false, List.of());
    }

    /** A number. The message is what anything that is not one at all is answered with. */
    public static Amount number(String message) {
        return new Amount(message, null, List.of());
    }

    public static Items list(Rule of) {
        return new Items(of, null, null);
    }

    /** One rule of a value already known to be of the right kind. */
    private record Check<T>(Predicate<T> breaks, String message) {
        static <T> List<Check<T>> with(List<Check<T>> before, Predicate<T> breaks, String message) {
            List<Check<T>> all = new ArrayList<>(before);

            all.add(new Check<>(breaks, message));
            return List.copyOf(all);
        }

        static <T> void all(List<Check<T>> checks, T value, String path, List<Issue> issues) {
            for (Check<T> check : checks) {
                if (check.breaks().test(value)) {
                    refused(check.message(), path, issues);
                }
            }
        }
    }

    /** Text, and the rules it is held to in the order they are stated. */
    public static final class Text implements Rule {
        private final Format format;
        private final String message;
        private final boolean lowered;
        private final List<Check<String>> checks;

        private Text(
                Format format, String message, boolean lowered, List<Check<String>> checks) {
            this.format = format;
            this.message = message;
            this.lowered = lowered;
            this.checks = checks;
        }

        /** Text of a format. What is not text at all is told of the format too, as Zod does. */
        public Text format(Format kind, String said) {
            return new Text(kind, said, lowered, checks);
        }

        /**
         * Kept in lower case. For a uuid in a column of its own: a database holds the number it
         * is and hands it back so, however it was sent.
         */
        public Text lowered() {
            return new Text(format, message, true, checks);
        }

        /** At least so many characters, counted as a person counts them: an emoji is one. */
        public Text min(int least, String said) {
            return with(text -> Texts.length(text) < least, said);
        }

        public Text max(int most, String said) {
            return with(text -> Texts.length(text) > most, said);
        }

        public Text pattern(TextPattern pattern, String said) {
            return with(text -> !pattern.found(text), said);
        }

        private Text with(Predicate<String> breaks, String said) {
            return new Text(format, message, lowered, Check.with(checks, breaks, said));
        }

        @Override
        public Object read(Object sent, String path, List<Issue> issues) {
            if (!(sent instanceof String text)) {
                return format == null
                        ? mistyped("string", sent, path, issues)
                        : refused(message, path, issues);
            }

            boolean of = format == null || format.reads(text);
            String read = format != null && of ? format.kept(text) : text;

            if (!of) {
                refused(message, path, issues);
            }
            Check.all(checks, read, path, issues);
            return lowered ? read.toLowerCase(Locale.ROOT) : read;
        }
    }

    /** A number, and the rules it is held to in the order they are stated. */
    public static final class Amount implements Rule {
        private final String message;
        private final String whole;
        private final List<Check<Double>> checks;

        private Amount(String message, String whole, List<Check<Double>> checks) {
            this.message = message;
            this.whole = whole;
            this.checks = checks;
        }

        /** A whole number, and one a double can tell from its neighbours. */
        public Amount whole(String said) {
            return new Amount(message, said, checks);
        }

        public Amount min(double least, String said) {
            return with(number -> number < least, said);
        }

        public Amount above(double bound, String said) {
            return with(number -> number <= bound, said);
        }

        public Amount max(double most, String said) {
            return with(number -> number > most, said);
        }

        public Amount below(double bound, String said) {
            return with(number -> number >= bound, said);
        }

        /** A multiple of a step, give or take what a double cannot hold: 0.3 is three of 0.1. */
        public Amount step(double step, String said) {
            return with(
                    number -> {
                        double ratio = number / step;
                        double off = Math.abs(ratio - Math.rint(ratio));

                        return off >= 4 * Math.ulp(1.0) * Math.max(Math.abs(ratio), 1);
                    },
                    said);
        }

        private Amount with(Predicate<Double> breaks, String said) {
            return new Amount(message, whole, Check.with(checks, breaks, said));
        }

        @Override
        public Object read(Object sent, String path, List<Issue> issues) {
            double number = sent instanceof Number given ? given.doubleValue() : Double.NaN;

            if (Double.isNaN(number) || Double.isInfinite(number)) {
                return refused(message, path, issues);
            }
            // A fraction is told that and no more; a whole number past what a double can tell
            // from the next is told the same, and is held to the rest.
            if (whole != null && number != Math.rint(number)) {
                return refused(whole, path, issues);
            }
            if (whole != null && Math.abs(number) > Numbers.MAX_SAFE) {
                refused(whole, path, issues);
            }
            Check.all(checks, number, path, issues);
            return whole == null ? (Object) number : (Object) (long) number;
        }
    }

    /** A list, and how many items it may hold. */
    public static final class Items implements Rule {
        private final Rule of;
        private final Check<Integer> fewest;
        private final Check<Integer> most;

        private Items(Rule of, Check<Integer> fewest, Check<Integer> most) {
            this.of = of;
            this.fewest = fewest;
            this.most = most;
        }

        public Items min(int least, String message) {
            return new Items(of, new Check<>(size -> size < least, message), most);
        }

        public Items max(int bound, String message) {
            return new Items(of, fewest, new Check<>(size -> size > bound, message));
        }

        @Override
        public Object read(Object sent, String path, List<Issue> issues) {
            if (!(sent instanceof List<?> items)) {
                return mistyped("array", sent, path, issues);
            }
            // Over its limit, a list is told that and nothing about its items.
            if (most != null && most.breaks().test(items.size())) {
                return refused(most.message(), path, issues);
            }

            List<Object> read = new ArrayList<>();

            for (Object item : items) {
                read.add(of.read(item, Issue.under(path, read.size()), issues));
            }
            if (fewest != null && fewest.breaks().test(items.size())) {
                refused(fewest.message(), path, issues);
            }
            return read;
        }
    }

    private static Object refused(String message, String path, List<Issue> issues) {
        issues.add(new Issue(path, message));
        return null;
    }

    private static Object mistyped(String expected, Object sent, String path, List<Issue> issues) {
        return refused(
                "Invalid input: expected " + expected + ", received " + kindOf(sent), path, issues);
    }

    private static String kindOf(Object sent) {
        if (sent == Rule.ABSENT) {
            return "undefined";
        }
        if (sent == null) {
            return "null";
        }
        if (sent instanceof Boolean) {
            return "boolean";
        }
        if (sent instanceof Number) {
            return "number";
        }
        if (sent instanceof String) {
            return "string";
        }
        return sent instanceof List<?> ? "array" : "object";
    }
}
`,
  },
  {
    name: "TextPattern",
    source: java`package %KIT%;

import java.util.regex.Pattern;

/**
 * A schema's pattern, which is JavaScript's, as Java finds it in text.
 *
 * <p>The expression was translated when this project was generated, into one that means the same
 * in both. What an expression cannot say is how text is read: with no flag, JavaScript reads it
 * by UTF-16 unit, so that an emoji is two characters to it, where Java always reads a pair as
 * one. So a pattern that is read by unit is asked of text whose surrogates have each been put
 * for a character of their own, in a plane nobody writes in, and its own surrogates were too.
 */
public final class TextPattern {
    private static final int APART = 0x100000;

    private final Pattern pattern;
    private final boolean byUnit;

    private TextPattern(String expression, boolean byUnit) {
        this.pattern = Pattern.compile(expression);
        this.byUnit = byUnit;
    }

    /** A pattern that reads text a UTF-16 unit at a time, as JavaScript does with no flag. */
    public static TextPattern byUnit(String expression) {
        return new TextPattern(expression, true);
    }

    /** A pattern that reads text by character, as JavaScript does with the {@code u} flag. */
    public static TextPattern byCharacter(String expression) {
        return new TextPattern(expression, false);
    }

    /**
     * Whether the pattern is anywhere in the text.
     *
     * <p>Java looks for a repeated group by recursion, and a long enough text runs it out of
     * stack where JavaScript goes on. Such a text is taken for one the pattern is not in: the
     * request is refused, and the thread that serves it goes on to the next.
     */
    public boolean found(String text) {
        try {
            return pattern.matcher(byUnit ? apart(text) : text).find();
        } catch (StackOverflowError spent) {
            return false;
        }
    }

    private static String apart(String text) {
        if (text.chars().noneMatch(unit -> Character.isSurrogate((char) unit))) {
            return text;
        }

        StringBuilder out = new StringBuilder();

        text.chars()
                .forEach(
                        unit ->
                                out.appendCodePoint(
                                        Character.isSurrogate((char) unit) ? unit + APART : unit));
        return out.toString();
    }
}
`,
  },
  {
    name: "Format",
    source: java`package %KIT%;

/** What a schema says a text is, where that is something to check. */
public enum Format {
    EMAIL("%EMAIL%"),
    UUID("%UUID%"),
    /** A calendar day as ISO text: {@code 2030-01-21}. */
    DAY("%DAY%"),
    /** A point in time as ISO text in UTC: {@code 2030-01-21T09:30:00Z}. */
    INSTANT("%INSTANT%"),
    URL(null);

    private final TextPattern pattern;

    Format(String expression) {
        this.pattern = expression == null ? null : TextPattern.byUnit(expression);
    }

    /** Whether a text is of the format. */
    boolean reads(String text) {
        return pattern == null ? Urls.isUrl(Texts.trimmed(text)) : pattern.found(text);
    }

    /** The text as it is kept: a URL without the space round it, or the line breaks in it. */
    String kept(String text) {
        return pattern == null ? Texts.trimmed(text).replaceAll("[\\t\\n\\r]", "") : text;
    }
}
`,
  },
  {
    name: "Urls",
    source: java`package %KIT%;

import java.math.BigInteger;
import java.net.IDN;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Whether text is an absolute URL, by the WHATWG URL Standard: what a browser and JavaScript's
 * {@code new URL(text)} go by.
 *
 * <p>Not {@link java.net.URI}, which goes by an older standard and refuses what a browser opens
 * (a space in a path, a bar in a query) while taking what it does not ({@code http://}).
 */
final class Urls {
    private static final Pattern SCHEME =
            Pattern.compile("([A-Za-z][A-Za-z0-9+.-]*):(.*)", Pattern.DOTALL);
    private static final Pattern PORT = Pattern.compile("[0-9]*");
    private static final Pattern NUMBER = Pattern.compile("[0-9]+|0[xX][0-9a-fA-F]*");
    private static final Set<String> SPECIAL = Set.of("http", "https", "ws", "wss", "ftp", "file");

    /** What no host may hold, however it is written. */
    private static final String FORBIDDEN = "\0\t\n\r #/:<>?@[\\]^|";

    private Urls() {}

    static boolean isUrl(String sent) {
        Matcher matched = SCHEME.matcher(stripped(sent));

        if (!matched.matches()) {
            return false;
        }

        String scheme = matched.group(1).toLowerCase(Locale.ROOT);
        String rest = matched.group(2);

        if (!SPECIAL.contains(scheme)) {
            // Any other scheme's address is its own business, but for a host where it has one.
            return !rest.startsWith("//") || isAuthority(upTo("/?#", rest.substring(2)), false);
        }
        if (scheme.equals("file")) {
            String slashed = rest.replace('\\', '/');
            String host = slashed.startsWith("//") ? upTo("/?#", slashed.substring(2)) : "";

            // file://C:/x is a drive and no host.
            return host.isEmpty() || host.matches("[A-Za-z][:|]") || isHost(host, true);
        }
        return isAuthority(upTo("/\\?#", rest.replaceFirst("^[/\\\\]+", "")), true);
    }

    /** Text without what the standard takes off before it reads any of it. */
    private static String stripped(String text) {
        int from = 0;
        int to = text.length();

        while (from < to && text.charAt(from) <= ' ') {
            from++;
        }
        while (to > from && text.charAt(to - 1) <= ' ') {
            to--;
        }
        return text.substring(from, to).replaceAll("[\\t\\n\\r]", "");
    }

    private static String upTo(String ends, String text) {
        int at = 0;

        while (at < text.length() && ends.indexOf(text.charAt(at)) < 0) {
            at++;
        }
        return text.substring(0, at);
    }

    /** Somebody's name, a host and a port, of which only the host has to be there. */
    private static boolean isAuthority(String authority, boolean special) {
        String placed = authority.substring(authority.lastIndexOf('@') + 1);
        int colon = placed.indexOf(':', placed.lastIndexOf(']') + 1);
        String host = colon < 0 ? placed : placed.substring(0, colon);
        String port = colon < 0 ? "" : placed.substring(colon + 1);

        // A port is a number of sixteen bits. An empty one is the scheme's own.
        if (!PORT.matcher(port).matches() || new BigInteger("0" + port).bitLength() > 16) {
            return false;
        }
        // A host may be missing only from an address that has nothing beside it.
        return host.isEmpty() ? !special && authority.isEmpty() : isHost(host, special);
    }

    private static boolean isHost(String host, boolean special) {
        if (host.startsWith("[")) {
            return host.endsWith("]") && isIpv6(host.substring(1, host.length() - 1));
        }
        if (!special) {
            return isAllowed(host, false);
        }

        String name = ascii(Texts.decoded(host));

        return name != null && !name.isEmpty() && isAllowed(name, true) && isNameOrIpv4(name);
    }

    private static boolean isAllowed(String host, boolean special) {
        return host.chars()
                .noneMatch(
                        unit ->
                                FORBIDDEN.indexOf(unit) >= 0
                                        || (special
                                                && (unit < ' ' || unit == '%' || unit == 0x7f)));
    }

    /** A name in the letters a name server is asked in, or null where it has none. */
    private static String ascii(String host) {
        if (host.chars().allMatch(unit -> unit < 0x80)) {
            return Stream.of(host.split("\\.")).anyMatch(Urls::isUnreadable) ? null : host;
        }
        try {
            return IDN.toASCII(host, IDN.ALLOW_UNASSIGNED);
        } catch (IllegalArgumentException unnamed) {
            return null;
        }
    }

    /** Whether a part of a name says it stands for letters that are not ASCII, and does not. */
    private static boolean isUnreadable(String part) {
        return part.regionMatches(true, 0, "xn--", 0, 4)
                && IDN.toUnicode(part, IDN.ALLOW_UNASSIGNED).equalsIgnoreCase(part);
    }

    /** A host whose last part is a number is an IPv4 address, and has to be a whole one. */
    private static boolean isNameOrIpv4(String host) {
        String[] all = host.split("\\.", -1);
        int count = all.length > 1 && all[all.length - 1].isEmpty() ? all.length - 1 : all.length;

        if (!NUMBER.matcher(all[count - 1]).matches()) {
            return true;
        }
        if (count > 4) {
            return false;
        }
        for (int at = 0; at < count; at++) {
            // Each part is a byte, but for the last, which fills whatever bytes are left.
            int bits = at == count - 1 ? 8 * (5 - count) : 8;

            if (!NUMBER.matcher(all[at]).matches() || bitsOf(all[at]) > bits) {
                return false;
            }
        }
        return true;
    }

    /** How many bits a part of an IPv4 address takes. One that is no number takes too many. */
    private static int bitsOf(String part) {
        boolean hex = part.startsWith("0x") || part.startsWith("0X");
        int written = part.startsWith("0") && part.length() > 1 ? 8 : 10;
        int base = hex ? 16 : written;
        String digits = hex ? part.substring(2) : part;

        try {
            return digits.isEmpty() ? 0 : new BigInteger(digits, base).bitLength();
        } catch (NumberFormatException none) {
            return Integer.MAX_VALUE;
        }
    }

    /** Eight groups of hex digits: a run of noughts left out once, or IPv4 for the last two. */
    private static boolean isIpv6(String text) {
        int gap = text.indexOf("::");

        if (gap >= 0 && text.indexOf("::", gap + 1) >= 0) {
            return false;
        }

        int before = groups(gap < 0 ? text : text.substring(0, gap), gap < 0);
        int after = gap < 0 ? 0 : groups(text.substring(gap + 2), true);

        return before >= 0
                && after >= 0
                && (gap < 0 ? before == 8 : before + after <= 7);
    }

    /** How many groups a run of them is, or less than none where it is not one. */
    private static int groups(String run, boolean last) {
        if (run.isEmpty()) {
            return 0;
        }

        String[] parts = run.split(":", -1);
        int count = 0;

        for (int at = 0; at < parts.length; at++) {
            if (parts[at].matches("[0-9a-fA-F]{1,4}")) {
                count++;
            } else if (last && at == parts.length - 1 && isDotted(parts[at])) {
                count += 2;
            } else {
                return -100;
            }
        }
        return count;
    }

    private static boolean isDotted(String text) {
        return text.matches("(?:(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\\.(?!$)|$)){4}");
    }
}
`,
  },
];
