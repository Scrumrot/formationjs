import { CALLER_SUBJECT_MAX } from "@formationjs/resource";
import {
  ADDRESS_AT_LEAST,
  ADDRESS_AT_MOST,
  ADDRESS_MARKS,
  FORWARDED_FOR_HEADER,
  FORWARDED_FOR_KEPT,
  GIVEN_ID_AT_MOST,
  GIVEN_ID_MARKS,
  GIVEN_REQUEST_ID_HEADER,
  GIVEN_TRACE_ID_HEADER,
  HEADER_LINES,
  REQUEST_ID_HEADER,
  TRACE_FIELD_MARKS,
} from "@formationjs/server-kit";

import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * Who is calling, what they may do, which records are theirs, and what is put
 * on record of it.
 *
 * All of it is decided in one place, `Intake`, which every method of
 * `Handlers` goes through. Spring calls such a method because it matched its
 * route, and the method says for itself which operation it is: no rule is
 * looked up by an address, so there is no spelling of an address that finds a
 * route and not its rule.
 *
 * The bounds of what is kept of a request's headers are the ones the other two
 * targets are written with (`emit-arrival.ts` in `@formationjs/server-kit`,
 * which says why each is what it is).
 */

/** Characters as the inside of a class in a Java pattern, in a Java literal. */
const inClass = (marks: string): string => marks.replace(/[\][\\^-]/g, (mark) => `\\\\${mark}`);

export const GUARD_FILES: readonly KitFile[] = [
  {
    name: "Caller",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Who sent a request, as far as the project could find out.
 *
 * @param subject the name their identity provider has for them and for nobody else, or null for
 *     nobody
 * @param roles what they are said to be, in the project's own words
 * @param issuer who vouches for the subject, or null where that is not said
 */
public record Caller(String subject, List<String> roles, String issuer) {
    /** Nobody: a request with no proof of who sent it, or with one that does not hold. */
    public static final Caller NOBODY = new Caller(null, List.of(), null);

    /** As long as a subject is let be, which leaves room for it in the entry of an index. */
    private static final int LONGEST = ${CALLER_SUBJECT_MAX};

    public Caller {
        // A copy, so that nobody is given a role after it was asked which they have.
        roles = List.copyOf(roles);
    }

    public static Caller of(String subject, String... roles) {
        return new Caller(subject, List.of(roles), null);
    }

    boolean isKnown() {
        return subject != null;
    }

    /**
     * Whether a record can be somebody's by this subject. One that is blank, that no column could
     * hold, or that is too long to be looked up is nobody's: compared all the same, it could be
     * the same as another once it was stored.
     */
    boolean isNameable() {
        return subject != null
                && !subject.isEmpty()
                && Texts.length(subject) <= LONGEST
                && !subject.startsWith("\ufeff")
                && !Texts.isUnstorable(subject);
    }

    /** As an entry has it. */
    Map<String, Object> tree() {
        Map<String, Object> tree = new LinkedHashMap<>();

        tree.put("kind", isKnown() ? "identified" : "anonymous");
        if (isKnown()) {
            tree.put("subject", subject);
            tree.put("roles", new ArrayList<Object>(roles));
        }
        if (isKnown() && issuer != null) {
            tree.put("issuer", issuer);
        }
        return tree;
    }
}
`,
  },
  {
    name: "Headers",
    source: java`package %KIT%;

import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;

/**
 * A request's headers, read so that nobody is taken for somebody else by them.
 *
 * @param request the request itself, for a proof that is in no header: a client certificate is an
 *     attribute of it
 */
public record Headers(HttpServletRequest request) {
    /** From this many lines on, what a server hands over may not be all that was sent. */
    private static final int MOST_LINES = ${HEADER_LINES};

    private static final Pattern PLAIN = Pattern.compile("[\\t\\x20-\\x7e]*");

    /**
     * The value of a header that was sent once, or null. Not one that was sent twice, since what
     * stands in front of the service may have checked the other, and not one that holds anything
     * but plain characters, which two readers may read as two things.
     */
    public String once(String name) {
        List<String> lines = lines(name);

        return lines.size() == 1 && PLAIN.matcher(lines.get(0)).matches() ? lines.get(0) : null;
    }

    /** Every line a header was sent on, in order, or none where the request has too many lines. */
    List<String> lines(String name) {
        return Collections.list(request.getHeaderNames()).stream()
                                .mapToInt(each -> Collections.list(request.getHeaders(each)).size())
                                .sum()
                        < MOST_LINES
                ? Collections.list(request.getHeaders(name))
                : List.of();
    }
}
`,
  },
  {
    name: "Identify",
    source: java`package %KIT%;

/**
 * Finds out who sent a request. A project that has rules supplies one of these as a bean. With
 * none, every caller is nobody, and what is not open to anyone answers 401.
 *
 * <p>It is asked once for a request, and before anything else is.
 */
@FunctionalInterface
public interface Identify {
    /**
     * Who sent the request: {@link Caller#NOBODY} where it has no proof of that, and where its
     * proof does not hold. It throws only where it could not find out, because whoever it asks did
     * not answer. That is a fault of the service's and no answer to the caller, who gets a 500 with
     * nothing of the reason in it.
     */
    Caller identify(Headers headers) throws Exception;
}
`,
  },
  {
    name: "Operation",
    source: java`package %KIT%;

import java.util.Locale;

/** What can be done to a resource. Each handler says for itself which of these it is. */
public enum Operation {
    LIST,
    READ,
    CREATE,
    /** A whole record in place of another. */
    UPDATE,
    /** Some fields of one, under the rule of an update. */
    REVISE,
    REMOVE;

    boolean onlyReads() {
        return this == LIST || this == READ;
    }

    /** As an entry has it. */
    String word() {
        return name().toLowerCase(Locale.ROOT);
    }
}
`,
  },
  {
    name: "Grant",
    source: java`package %KIT%;

import java.util.Collections;
import java.util.List;

/**
 * Who an operation is open to.
 *
 * @param to how far it is open
 * @param roles the roles of which any one is enough, where it is open to roles
 */
public record Grant(To to, List<String> roles) {
    enum To {
        ANYONE,
        SIGNED_IN,
        ROLES
    }

    public static final Grant ANYONE = new Grant(To.ANYONE, List.of());
    public static final Grant SIGNED_IN = new Grant(To.SIGNED_IN, List.of());

    /** Open to one of no roles, which is nobody. An operation with no rule stated is this. */
    public static final Grant NO_ONE = new Grant(To.ROLES, List.of());

    public static Grant roles(String... roles) {
        return new Grant(To.ROLES, List.of(roles));
    }

    boolean asks() {
        return to != To.ANYONE;
    }

    /** Whether somebody known may. That they are known is asked before it. */
    boolean admits(Caller caller) {
        return to != To.ROLES || !Collections.disjoint(roles, caller.roles());
    }
}
`,
  },
  {
    name: "Access",
    source: java`package %KIT%;

import java.util.EnumMap;
import java.util.Map;

/**
 * Who may do what to a resource.
 *
 * @param challenge how a caller is to say who they are, which a 401 has to name
 * @param grants for each operation, who it is open to. One that is not here is closed. A revise is
 *     asked for as an update, and is not named.
 */
public record Access(String challenge, Map<Operation, Grant> grants) {
    /** A resource nobody is asked about: every operation is anyone's. */
    public static final Access OPEN =
            asking("")
                    .open(
                            Grant.ANYONE,
                            Operation.LIST,
                            Operation.READ,
                            Operation.CREATE,
                            Operation.UPDATE,
                            Operation.REMOVE);

    /** The header a 401 says how to say who one is in. */
    static final String CHALLENGE = "WWW-Authenticate";

    private static final Answer FORBIDDEN = Answer.refusal(403, "forbidden");

    /** One that is closed to everybody, for {@link #open} to open. */
    public static Access asking(String challenge) {
        return new Access(challenge, Map.of());
    }

    /** The same with some operations open to whom a grant names. */
    public Access open(Grant grant, Operation... operations) {
        Map<Operation, Grant> opened = new EnumMap<>(Operation.class);

        opened.putAll(grants);
        for (Operation operation : operations) {
            opened.put(operation, grant);
        }
        return new Access(challenge, opened);
    }

    /** Whether anything here depends on who is calling, and so whether that is found out at all. */
    boolean asks() {
        return grants.values().stream().anyMatch(Grant::asks);
    }

    /** Why a caller may not, or null where they may. */
    Answer refusal(Operation operation, Caller caller) {
        Grant grant =
                grants.getOrDefault(
                        operation == Operation.REVISE ? Operation.UPDATE : operation, Grant.NO_ONE);

        if (!grant.asks()) {
            return null;
        }
        if (!caller.isKnown()) {
            return new Answer(
                    401,
                    Map.of("error", "unauthenticated"),
                    Map.of(CHALLENGE, challenge));
        }
        return grant.admits(caller) ? null : FORBIDDEN;
    }

    /**
     * Why somebody may not write to a record that is there and is not theirs to change. "You may
     * not" says that it is there. So it is said to whoever may read these records, and anybody
     * else is told what they would be told of a key that is free.
     */
    Answer notTheirs(Caller caller) {
        Operation reading = grants.containsKey(Operation.READ) ? Operation.READ : Operation.LIST;

        return refusal(reading, caller) == null ? FORBIDDEN : Answer.NOT_FOUND;
    }

    /** What is said to a caller whose name no record could be kept under. */
    static Answer unnameable() {
        return FORBIDDEN;
    }
}
`,
  },
  {
    name: "Scope",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Which callers a record is for, by what the record holds.
 *
 * <p>A subject is compared as it is, letter for letter: two that differ at all are two callers.
 */
public sealed interface Scope {
    /** Finds a record of another kind by its key, or null. */
    @FunctionalInterface
    interface Records {
        Map<String, Object> find(String kind, String key);
    }

    /** Whether a record is for the caller with this subject. */
    boolean holds(Map<String, Object> record, String subject, Records others);

    /** A new record, as it is once whoever makes it is among those it is for. */
    default Map<String, Object> including(String subject, Map<String, Object> sent) {
        return sent;
    }

    /** What is wrong with it then. */
    default List<Issue> overfull(Map<String, Object> made) {
        return List.of();
    }

    /** What is wrong with a write that would leave a record its writer could not read. */
    default List<Issue> lost(
            String subject, Map<String, Object> held, Map<String, Object> written) {
        return List.of();
    }

    /** For the one caller a field holds, whom the server wrote there when the record was made. */
    record By(String field) implements Scope {
        @Override
        public boolean holds(Map<String, Object> record, String subject, Records others) {
            return subject != null && subject.equals(record.get(field));
        }
    }

    /**
     * For every caller a list of the record's names.
     *
     * @param most how many the list may hold
     */
    record Among(String field, int most) implements Scope {
        @Override
        public boolean holds(Map<String, Object> record, String subject, Records others) {
            return subject != null
                    && record.get(field) instanceof List<?> named
                    && named.contains(subject);
        }

        @Override
        public Map<String, Object> including(String subject, Map<String, Object> sent) {
            if (holds(sent, subject, null)) {
                return sent;
            }

            Map<String, Object> made = new LinkedHashMap<>(sent);
            List<Object> named = new ArrayList<>();

            if (sent.get(field) instanceof List<?> others) {
                named.addAll(others);
            }
            named.add(subject);
            made.put(field, named);
            return made;
        }

        @Override
        public List<Issue> overfull(Map<String, Object> made) {
            String said = "Holds at most " + most + ", whoever creates it among them";

            return ((List<?>) made.get(field)).size() > most
                    ? List.of(new Issue(field, said))
                    : List.of();
        }

        @Override
        public List<Issue> lost(
                String subject, Map<String, Object> held, Map<String, Object> written) {
            return holds(written, subject, null)
                    ? List.of()
                    : List.of(new Issue(field, "Has to go on naming whoever writes it"));
        }
    }

    /**
     * For whoever is given the record a field points at.
     *
     * @param kind what that record is, by its resource's name
     * @param of whom that one is for
     */
    record Through(String field, String kind, Scope of) implements Scope {
        @Override
        public boolean holds(Map<String, Object> record, String subject, Records others) {
            Object key = record.get(field);
            Map<String, Object> other = key == null ? null : others.find(kind, key.toString());

            return other != null && of.holds(other, subject, others);
        }

        /** Pointed elsewhere, it would be for whoever is given the other one. */
        @Override
        public List<Issue> lost(
                String subject, Map<String, Object> held, Map<String, Object> written) {
            return held.get(field).equals(written.get(field))
                    ? List.of()
                    : List.of(
                            new Issue(
                                    field, "Cannot be changed: it says who this record is for"));
        }
    }
}
`,
  },
  {
    name: "Keeping",
    source: java`package %KIT%;

import java.util.List;
import java.util.Map;

/**
 * Whose a resource's records are. It narrows what {@link Access} opens, and opens nothing.
 *
 * @param read whom a record is for, or null where it is for every caller. To anybody else there is
 *     no such record: not at its address, in no list, and not in a list's total.
 * @param update whose it is to replace or revise, or null where it is whoever sees it
 * @param remove whose it is to delete, likewise
 * @param stamps whether a new record holds who made it
 */
public record Keeping(Scope read, Scope update, Scope remove, boolean stamps) {
    public static final Keeping EVERYONES = new Keeping(null, null, null, false);

    /** Whether an operation needs the name of who is calling, and not only that they may. */
    boolean names(Operation operation, Links links) {
        boolean points = links.to().stream().anyMatch(link -> link.scope() != null);

        return switch (operation) {
            case LIST, READ -> read != null;
            case CREATE -> stamps || points || read instanceof Scope.Among;
            case UPDATE, REVISE -> read != null || update != null || points;
            case REMOVE -> read != null || remove != null;
        };
    }

    /** Whether a record, as it is held, is a caller's to change by one of the two rules above. */
    static boolean allows(Scope scope, Caller caller, Map<String, Object> held) {
        return scope == null || scope.holds(held, caller.subject(), (kind, key) -> null);
    }

    Map<String, Object> including(Caller caller, Map<String, Object> sent) {
        return read == null ? sent : read.including(caller.subject(), sent);
    }

    List<Issue> overfull(Map<String, Object> made) {
        return read == null ? List.of() : read.overfull(made);
    }

    List<Issue> lost(Caller caller, Map<String, Object> held, Map<String, Object> written) {
        return read == null ? List.of() : read.lost(caller.subject(), held, written);
    }
}
`,
  },
  {
    name: "Guard",
    source: java`package %KIT%;

/**
 * What a resource asks of whoever calls it, and what it puts on record.
 *
 * @param access who may do what
 * @param keeping whose each record is
 * @param readsToo whether what only reads is put on record as well as what changes something
 */
public record Guard(Access access, Keeping keeping, boolean readsToo) {
    /** Closed to everybody: what a resource is under until a rule is stated. */
    static final Guard CLOSED = new Guard(Access.asking(""), Keeping.EVERYONES, false);

    /** Open to anyone, with each attempt to change something put on record. */
    public static final Guard OPEN = new Guard(Access.OPEN, Keeping.EVERYONES, false);

    boolean records(Operation operation) {
        return readsToo || !operation.onlyReads();
    }
}
`,
  },
  {
    name: "Stamp",
    source: java`package %KIT%;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;

/**
 * What the server writes into a record by itself.
 *
 * @param now when it is written
 * @param by the subject of whoever writes it, or null where nobody was asked
 */
public record Stamp(Instant now, String by) {
    /** The day it is in UTC, whatever clock the machine shows. */
    public LocalDate today() {
        return LocalDate.ofInstant(now, ZoneOffset.UTC);
    }
}
`,
  },
  {
    name: "Arrival",
    source: java`package %KIT%;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;

/**
 * How a request arrived.
 *
 * <p>What the service knows for itself is apart from what the request said. Nothing is decided by
 * the second: with no proxy in front that writes over it, it is whatever the caller wrote. It is
 * kept only as far as it has the shape it should have, which is also what bounds an entry's length.
 *
 * @param request an id made here for the request, and sent back with the answer
 * @param peer the address at the other end of the connection, or null where the connection has
 *     none to give, as one over a socket of the machine's own has none
 * @param claimed what the headers said of it, by name
 */
public record Arrival(String request, String peer, Map<String, String> claimed) {
    /** The header an answer names its request in. */
    static final String REQUEST_ID = "${REQUEST_ID_HEADER}";

    /** Where the server leaves the address of its connection, whatever a header said of it. */
    static final String PEER = Arrival.class.getName() + ".peer";

    private static final int ADDRESSES = ${FORWARDED_FOR_KEPT};
    private static final int LONGEST_ID = ${GIVEN_ID_AT_MOST};

    private static final Pattern ADDRESS =
            Pattern.compile(" *([0-9A-Fa-f${inClass(ADDRESS_MARKS)}]{${ADDRESS_AT_LEAST},${ADDRESS_AT_MOST}}) *");
    private static final Pattern ID =
            Pattern.compile("[0-9A-Za-z${inClass(GIVEN_ID_MARKS)}]{1," + LONGEST_ID + "}");
    private static final Pattern TRACE_FIELD =
            Pattern.compile("[0-9A-Za-z${inClass(TRACE_FIELD_MARKS)}]+");

    /** The longest run of blanks in an address of IPv6, where there are two of them or more. */
    private static final Pattern BLANKS = Pattern.compile("(?:^|:)0(?::0)+(?=:|$)");

    static Arrival of(HttpServletRequest request) {
        Headers headers = new Headers(request);
        Map<String, String> claimed = new LinkedHashMap<>();
        String given = headers.once("${GIVEN_REQUEST_ID_HEADER}");
        List<String> traced = headers.lines("${GIVEN_TRACE_ID_HEADER}");

        claim(
                claimed,
                "forwardedFor",
                nearest(String.join(",", headers.lines("${FORWARDED_FOR_HEADER}"))));
        claim(claimed, "requestId", given != null && ID.matcher(given).matches() ? given : "");
        claim(claimed, "traceId", traced.size() == 1 ? leading(traced.get(0)) : "");

        Object peer = request.getAttribute(PEER);
        String address = peer == null ? request.getRemoteAddr() : peer.toString();

        return new Arrival(
                UUID.randomUUID().toString(), address == null ? null : written(address), claimed);
    }

    private static void claim(Map<String, String> claimed, String name, String value) {
        if (!value.isEmpty()) {
            claimed.put(name, value);
        }
    }

    /**
     * The addresses an {@code X-Forwarded-For} ends with. Read from its end, which is where a
     * proxy writes: whatever a caller sent is to the left of that, and cannot change what is kept.
     */
    private static String nearest(String value) {
        String[] parts = value.split(",", -1);
        String kept = "";

        for (int at = parts.length - 1; at >= Math.max(0, parts.length - ADDRESSES); at--) {
            Matcher address = ADDRESS.matcher(parts[at]);

            if (!address.matches()) {
                break;
            }
            kept = address.group(1) + (kept.isEmpty() ? "" : ", " + kept);
        }
        return kept;
    }

    /** The fields a trace id begins with, which is where a load balancer writes its own. */
    private static String leading(String value) {
        String kept = "";

        for (String field : value.split(";", -1)) {
            String longer = kept.isEmpty() ? field : kept + ";" + field;

            if (longer.length() > LONGEST_ID || !TRACE_FIELD.matcher(field).matches()) {
                break;
            }
            kept = longer;
        }
        return kept;
    }

    /**
     * An address as everything else writes it. Java writes an IPv6 one with every blank in it
     * ({@code 0:0:0:0:0:0:0:1}), and nobody who looks for {@code ::1} in a log would find it.
     */
    static String written(String address) {
        String bare = address.split("%", 2)[0];
        String longest =
                BLANKS.matcher(bare)
                        .results()
                        .map(found -> found.group())
                        // The first of the longest: a later one is taken only where it is longer.
                        .reduce("", (one, other) -> blanks(other) > blanks(one) ? other : one);

        if (longest.isEmpty()) {
            return bare;
        }

        int at = bare.indexOf(longest);

        return bare.substring(0, at)
                + "::"
                + bare.substring(Math.min(bare.length(), at + longest.length() + 1));
    }

    private static long blanks(String run) {
        return Arrays.stream(run.split(":")).filter("0"::equals).count();
    }

    /** As an entry has it. */
    void into(Map<String, Object> tree) {
        tree.put("request", request);
        // Left out where there is none, and not written as nothing: an entry says what is known.
        if (peer != null) {
            tree.put("peer", peer);
        }
        if (!claimed.isEmpty()) {
            tree.put("claimed", claimed);
        }
    }
}
`,
  },
  {
    name: "AuditEntry",
    source: java`package %KIT%;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * What is put on record of one request: who asked for what, of which record, and what they were
 * answered. Nothing of a body is in it, sent or answered, and no header that proves who somebody
 * is.
 *
 * @param resource where it was asked, as the address has it: {@code orders}
 * @param key the record's key as the address had it, or a new record's own. Null for a list, and
 *     for a create that made nothing.
 * @param caller who asked. Null where nobody was asked who they are, and where that could not be
 *     found out.
 * @param returned how many records a list answered with, or null
 */
public record AuditEntry(
        String resource,
        Operation operation,
        String key,
        Caller caller,
        int status,
        Integer returned,
        Arrival arrival) {
    /** The entry as JSON, in the order it is written in, with what does not apply left out. */
    public Map<String, Object> tree() {
        Map<String, Object> tree = new LinkedHashMap<>();

        tree.put("resource", resource);
        tree.put("operation", operation.word());
        put(tree, "key", key);
        put(tree, "caller", caller == null ? null : caller.tree());
        tree.put("status", status);
        put(tree, "returned", returned);
        arrival.into(tree);
        return tree;
    }

    private static void put(Map<String, Object> tree, String name, Object value) {
        if (value != null) {
            tree.put(name, value);
        }
    }
}
`,
  },
  {
    name: "Audit",
    source: java`package %KIT%;

/**
 * Where entries are put. A project may supply one of these as a bean. With none, each is a line of
 * the service's own output: see {@link ToOutput}.
 */
@FunctionalInterface
public interface Audit {
    /**
     * Keeps an entry, and returns once it is kept. The request is answered after that, so nothing
     * is answered that is not on record. What this throws is a 500 to the caller. A change that
     * was made stays made: the storage was done with it before there was a status to put on record.
     */
    void put(AuditEntry entry) throws Exception;
}
`,
  },
  {
    name: "ToOutput",
    source: java`package %KIT%;

import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Writes each entry as a line of JSON on the standard output, which is where whatever runs the
 * service collects its log from. {@code "log": "audit"} tells it from everything else there.
 *
 * <p>JSON writes a new line inside a text as {@code \n}, and a quote as {@code \"}. So a key or a
 * name that holds either stays inside its own quotes, on its own line.
 */
public final class ToOutput implements Audit {
    private final OutputStream out;
    private final Clock clock;

    /**
     * Not by way of {@code System.out}, which keeps a failure to itself and writes in the
     * machine's own encoding.
     */
    public ToOutput() {
        this(new FileOutputStream(FileDescriptor.out), Clock.systemUTC());
    }

    ToOutput(OutputStream out, Clock clock) {
        this.out = out;
        this.clock = clock;
    }

    @Override
    public void put(AuditEntry entry) throws IOException {
        Map<String, Object> line = new LinkedHashMap<>();

        line.put("log", "audit");
        line.put("at", Moments.text(clock.instant()));
        line.putAll(entry.tree());

        byte[] written = (Json.text(line) + "\n").getBytes(StandardCharsets.UTF_8);

        // One line at a time, whole: two that were mixed would be two that nobody can read.
        synchronized (out) {
            out.write(written);
            out.flush();
        }
    }
}
`,
  },
  {
    name: "Intake",
    source: java`package %KIT%;

import java.util.function.Function;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.http.ResponseEntity;

/**
 * What every request goes through on its way to a handler and back: who is calling is found out,
 * whether they may is decided, and what came of it is put on record.
 *
 * <p>Each handler comes here itself and says which operation it is. So a rule goes with the
 * method Spring matched and not with an address, which can be spelled in more ways than one.
 */
public final class Intake {
    private final Identify identify;
    private final Audit audit;

    public Intake(Identify identify, Audit audit) {
        this.identify = identify;
        this.audit = audit;
    }

    /**
     * Answers a request with what is made of it, where its caller may ask.
     *
     * @param key what its address names, or null where it names no record
     */
    ResponseEntity<byte[]> answered(
            Resource<?, ?, ?> resource,
            Operation operation,
            String key,
            HttpServletRequest request,
            Function<Caller, Answer> made) {
        Arrival arrival = resource.guard().records(operation) ? arrived(request) : null;
        Asked asked = asked(resource, operation, key, arrival);
        Caller caller = resource.guard().access().asks() ? caller(request, asked) : null;

        return made(resource, asked, caller, made)
                .response(arrival == null ? null : arrival.request());
    }

    /**
     * Who sent a request that asks several handlers, and how it arrived. Both are found out once
     * and handed to every handler it asks, so that a query of two hundred records asks an identity
     * provider once, and is on record under one id.
     *
     * @param caller who sent it, or null where that could not be found out
     * @param arrival null where none of what it asks is put on record
     */
    record By(Caller caller, Arrival arrival) {}

    /** The same answer, as data, for a request that is not for this alone. */
    Answer asked(
            Resource<?, ?, ?> resource,
            Operation operation,
            String key,
            By by,
            Function<Caller, Answer> made) {
        return made(
                resource,
                asked(resource, operation, key, by.arrival()),
                known(resource, by),
                made);
    }

    /**
     * Puts on record what a request asked for and no handler was asked, because the request was
     * refused whole or had failed by then: with the status it was answered with.
     */
    void unasked(
            Resource<?, ?, ?> resource, Operation operation, String key, By by, int status) {
        put(
                asked(resource, operation, key, by.arrival()),
                known(resource, by),
                new Answer(status, null, null));
    }

    /** Who is calling, where the resource asks. Where it does not, its entries name nobody. */
    private static Caller known(Resource<?, ?, ?> resource, By by) {
        return resource.guard().access().asks() ? by.caller() : null;
    }

    private static Asked asked(
            Resource<?, ?, ?> resource, Operation operation, String key, Arrival arrival) {
        return new Asked(
                resource.slug(),
                operation,
                key,
                resource.guard().records(operation) ? arrival : null);
    }

    /** How a request arrived, for one that is put on record. */
    static Arrival arrived(HttpServletRequest request) {
        Arrival arrival = Arrival.of(request);

        // For the page a fault is answered with, which names its request too.
        request.setAttribute(Arrival.REQUEST_ID, arrival.request());
        return arrival;
    }

    private Answer made(
            Resource<?, ?, ?> resource,
            Asked asked,
            Caller caller,
            Function<Caller, Answer> made) {
        Answer answer;

        try {
            answer =
                    decided(
                            resource,
                            asked.operation(),
                            caller == null ? Caller.NOBODY : caller,
                            made);
        } catch (RuntimeException | Error failed) {
            putFailure(asked, caller, failed);
            throw failed;
        }
        put(asked, caller, answer);
        return answer;
    }

    /** What is known of a request before it is answered. */
    private record Asked(String resource, Operation operation, String key, Arrival arrival) {}

    /**
     * Who sent a request, for the route that answers it. It is not put on record here, and neither
     * is that it could not be found out.
     */
    Caller whoSent(HttpServletRequest request) {
        return caller(request, new Asked("", Operation.READ, null, null));
    }

    private Caller caller(HttpServletRequest request, Asked asked) {
        try {
            Caller caller = identify.identify(new Headers(request));

            return caller == null ? Caller.NOBODY : caller;
        } catch (Exception | Error failed) {
            putFailure(asked, null, failed);
            throw new IllegalStateException("Who is calling could not be found out.", failed);
        }
    }

    private static Answer decided(
            Resource<?, ?, ?> resource,
            Operation operation,
            Caller caller,
            Function<Caller, Answer> made) {
        Guard guard = resource.guard();
        Answer refusal = guard.access().refusal(operation, caller);

        if (refusal != null) {
            return refusal;
        }
        if (guard.keeping().names(operation, resource.links()) && !caller.isNameable()) {
            return Access.unnameable();
        }
        try {
            return made.apply(caller);
        } catch (Refused refused) {
            return refused.answer();
        }
    }

    /** A failure is what is thrown on, whether or not it can be put on record as well. */
    private void putFailure(Asked asked, Caller caller, Throwable failed) {
        try {
            put(asked, caller, new Answer(500, null, null));
        } catch (RuntimeException unkept) {
            failed.addSuppressed(unkept);
        }
    }

    private void put(Asked asked, Caller caller, Answer answer) {
        if (asked.arrival() == null) {
            return;
        }
        try {
            audit.put(
                    new AuditEntry(
                            asked.resource(),
                            asked.operation(),
                            answer.madeKey() == null ? asked.key() : answer.madeKey(),
                            caller,
                            answer.status(),
                            answer.returned(),
                            asked.arrival()));
        } catch (Exception failed) {
            throw new IllegalStateException("A request could not be put on record.", failed);
        }
    }
}
`,
  },
];
