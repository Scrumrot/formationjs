import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * Storage in Postgres: which database, whether it is ready to be used, and
 * the statements every resource's repository runs.
 *
 * Written only for a project that keeps its records in one. The classes name
 * Liquibase, Hikari and Spring's JDBC, which no other project has.
 */
export const DATABASE_FILES: readonly KitFile[] = [
  {
    name: "Statements",
    source: java`package %KIT%;

import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.stream.Stream;

/**
 * What a resource's repository says to Postgres. Every word of it is in the source: a request
 * picks an order from the ones listed here, and all else it says is bound as a value.
 *
 * <p>A row is read as one JSON document, built in SQL with the name each property has on the
 * wire, and what is written is taken out of the input bound as JSON. So what a column holds
 * becomes what a record says, and back, in one place: these statements. Each part of several lines
 * ends in a new line.
 *
 * @param record a row as that document
 * @param table the table, quoted
 * @param where what narrows a list, or nothing: each parameter is null where it was not asked for
 * @param orders every order it can be asked for, and its own, which has no name
 * @param create the step that stores a new row, and names it {@code "row"}
 * @param update the step that writes over one, or null where there is nothing to write
 * @param key the test for the row a key names
 * @param mine the test for a row that is for the caller, or null where every row is everybody's. It
 *     stands in every statement that finds a row, so that none leaves it to one that ran before.
 *     The steps that write have it in them already.
 * @param wanting asks which fields of the input name a record there is not, or one the caller is
 *     not given, as a list of their names. Null where every record pointed at is everybody's: then
 *     the foreign keys say it.
 */
public record Statements(
        String record,
        String table,
        String where,
        List<Ordered> orders,
        String create,
        String update,
        String key,
        String mine,
        String wanting) {
    /** What the subject of the caller is bound as: a name that no field is let have in a list. */
    static final String CALLER = "formation.caller";

    /** For rows that are everybody's, and point at rows that are. */
    public Statements(
            String record,
            String table,
            String where,
            List<Ordered> orders,
            String create,
            String update,
            String key) {
        this(record, table, where, orders, create, update, key, null, null);
    }

    /** What a list is put in order by. */
    public sealed interface Order {}

    /**
     * One order, and what follows a place in it.
     *
     * @param name the field it goes by, or null for the list's own
     * @param by what follows {@code order by}
     * @param after the test for the rows that follow a place, or every row where there is none
     */
    public record Ordered(String name, boolean descending, String by, String after)
            implements Order {}

    /**
     * A field, for both the orders by it.
     *
     * @param column its column, quoted
     * @param own whether it is what the list goes by unasked, and for that alone
     */
    private record Field(String name, Kind kind, String column, boolean own) implements Order {
        /** A value of the column's, as it is compared: a moment by its milliseconds. */
        private String compared(String value) {
            return switch (kind) {
                case TEXT -> value + " collate \"C\"";
                case INSTANT -> "date_trunc('milliseconds', " + value + ")";
                case DAY -> value + "::date";
                case ID, WHOLE, NUMBER, BOOLEAN -> value;
            };
        }

        /** The field in a place, as the column's own type. */
        private String held() {
            String type =
                    switch (kind) {
                        case TEXT -> "text";
                        case ID -> "uuid";
                        case WHOLE -> "bigint";
                        case NUMBER -> "double precision";
                        case BOOLEAN -> "boolean";
                        case DAY -> "date";
                        case INSTANT -> "timestamptz";
                    };

            return compared("(:after::jsonb->>'" + name.replace("'", "''") + "')::" + type);
        }

        private Ordered ordered(boolean descending, Field key) {
            String compared = compared(column);
            String past = compared + (descending ? " < " : " > ") + held();
            String down = descending ? " desc" : "";
            String called = own ? null : name;

            // No two rows share the key, which so needs nothing after it.
            if (name.equals(key.name)) {
                return new Ordered(
                        called,
                        descending,
                        compared + down + "\n",
                        "(:after::jsonb is null or " + past + ")\n");
            }

            String last = key.compared(key.column);
            String same = compared + " = " + held() + " and " + last + " > " + key.held();

            return new Ordered(
                    called,
                    descending,
                    compared + down + ", " + last + "\n",
                    "(:after::jsonb is null or (" + past + " or (" + same + ")))\n");
        }
    }

    public static Order field(String name, Kind kind, String column) {
        return new Field(name, kind, column, false);
    }

    /** The field a list goes by when it is asked for no order. With none, it goes by the key. */
    public static Order own(String name, Kind kind, String column) {
        return new Field(name, kind, column, true);
    }

    /** Every order there is, from the fields they are by: the key first, and then the others. */
    public static List<Ordered> orders(Order key, Order... others) {
        Field last = (Field) key;
        Stream<Ordered> unasked =
                Stream.of(new Field(last.name, last.kind, last.column, true).ordered(false, last));
        Stream<Ordered> asked =
                Stream.concat(Stream.of(key), Stream.of(others))
                        .flatMap(
                                order ->
                                        order instanceof Field field
                                                ? field.own
                                                        ? Stream.of(field.ordered(false, last))
                                                        : Stream.of(
                                                                field.ordered(false, last),
                                                                field.ordered(true, last))
                                                : Stream.of((Ordered) order));

        // The key's own last: it is there for a list that has no other.
        return Stream.concat(asked, unasked).toList();
    }

    String list(ListOrder<?> order, String keyName) {
        Ordered asked = ordered(order, keyName);

        return "select "
                + record
                + "from "
                + table
                + "\nwhere "
                + narrowed().map(test -> test + "  and ").orElse("")
                + asked.after()
                + "order by "
                + asked.by()
                + "limit :limit offset :offset";
    }

    String count() {
        return "select count(*) from "
                + table
                + narrowed().map(test -> "\nwhere " + test).orElse("");
    }

    /** What every row of a list passes, wherever the page starts. */
    private Optional<String> narrowed() {
        return Stream.of(mine == null ? "" : mine, where)
                .filter(test -> !test.isEmpty())
                .reduce((one, other) -> one + "  and " + other);
    }

    /** The row a key names, where it is for the caller. */
    private String named() {
        return "\nwhere " + key + (mine == null ? "" : "\n  and " + mine);
    }

    String read() {
        return "select " + record + "from " + table + named();
    }

    /** Whether there is a row by a key at all, whoever it is for. */
    String taken() {
        return "select 1 from " + table + "\nwhere " + key;
    }

    String remove() {
        return "delete from " + table + named() + "\nreturning 1";
    }

    /** A step that writes a row, and the row it wrote. */
    String written(String step) {
        return step + "select " + record + "from \"row\"";
    }

    private Ordered ordered(ListOrder<?> order, String keyName) {
        String field = order.by().isEmpty() ? keyName : order.by().get(0).name();
        String name = order.sort() == null ? null : field;

        return orders.stream()
                .filter(each -> Objects.equals(each.name(), name))
                .filter(each -> each.descending() == order.descending())
                .findFirst()
                .orElseThrow();
    }
}
`,
  },
  {
    name: "ForeignKeys",
    source: java`package %KIT%;

import org.postgresql.util.PSQLException;
import org.postgresql.util.ServerErrorMessage;
import org.springframework.core.NestedExceptionUtils;

/** Which foreign key refused a statement, read off what the driver threw. */
final class ForeignKeys {
    private ForeignKeys() {}

    /**
     * The name of the key, or null where something else refused. By its name as the database sends
     * it, apart from the message: the message is in whatever language the server speaks.
     */
    static String refusing(Throwable thrown) {
        Throwable cause = NestedExceptionUtils.getMostSpecificCause(thrown);

        if (!(cause instanceof PSQLException said)) {
            return null;
        }

        // 23503 is a key that no row has. A row that is still pointed at is 23001 from Postgres 18
        // on, and 23503 before it.
        boolean refused = "23503".equals(said.getSQLState()) || "23001".equals(said.getSQLState());
        ServerErrorMessage message = said.getServerErrorMessage();

        return refused && message != null ? message.getConstraint() : null;
    }
}
`,
  },
  {
    name: "PostgresRepository",
    source: java`package %KIT%;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.stream.Stream;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.core.simple.JdbcClient.StatementSpec;
import org.springframework.transaction.support.TransactionOperations;

import %KIT%.Condition.Test;

/**
 * Records in Postgres, in the table the migrations make.
 *
 * <p>It keeps nothing itself: a record is whatever the table says it is. An error of the
 * database's is passed on as it came, and is a 500 with nothing of it in the answer. The one that
 * is read is a foreign key's: whether a record points at one there is is asked by the statement
 * that writes it, so nothing can go between the asking and the writing.
 *
 * <p>Whom a record is for is asked the same way, by each statement that finds or writes one.
 * Another record may say it, which no lock here holds: so a write asks again as it writes, and a
 * caller who lost a record between the two writes nothing.
 */
public abstract class PostgresRepository<K, R, I> implements Repository<K, R, I> {
    /** How often a write the database ended is run again before its fault is passed on. */
    private static final int AGAIN = 2;

    private final Resource<K, R, I> resource;
    private final Class<R> type;
    private final Statements statements;
    private final JdbcClient client;
    private final TransactionOperations transactions;

    protected PostgresRepository(
            Resource<K, R, I> resource,
            Class<R> type,
            Statements statements,
            JdbcClient client,
            TransactionOperations transactions) {
        this.resource = resource;
        this.type = type;
        this.statements = statements;
        this.client = client;
        this.transactions = transactions;
    }

    @Override
    public Page<R> list(Caller caller, ListQuery<R> query) {
        List<R> items =
                narrowed(caller, statements.list(query.order(), resource.keyName()), query)
                        .param("limit", query.limit(), Types.BIGINT)
                        .param("offset", query.offset(), Types.BIGINT)
                        .param("after", after(query), Types.VARCHAR)
                        .query(this::record)
                        .list();
        // Of every record the list has for this caller, wherever the page starts.
        long total = narrowed(caller, statements.count(), query).query(Long.class).single();

        return new Page<>(items, total);
    }

    @Override
    public Optional<R> read(Caller caller, K key) {
        return keyed(caller, statements.read(), key).query(this::record).optional();
    }

    @Override
    public Optional<R> create(Caller caller, I input) {
        // One statement, and still in a transaction: a pool that a project has told not to
        // commit by itself (spring.datasource.hikari.auto-commit=false) would answer that
        // the record was made and then take it back as the connection is returned.
        return linked(
                () -> {
                    Optional<R> made =
                            sent(called(caller, statements.written(statements.create())), input);

                    if (made.isEmpty() && statements.wanting() != null && !isTaken(caller, input)) {
                        throw astray(caller, input, Map.of()).orElseGet(this::firstHidden);
                    }
                    return made;
                },
                resource.links()::astrayBy);
    }

    /** Whether nothing was stored because the key is taken, which is said before anything else. */
    private boolean isTaken(Caller caller, I input) {
        if (!resource.keyIsSent()) {
            return false;
        }

        String key = Json.tree(input).get(resource.keyName()).toString();

        return keyed(caller, statements.taken(), resource.keyType().reader().apply(key))
                .query(Integer.class)
                .optional()
                .isPresent();
    }

    /**
     * Why a write stored nothing: the first field that names a record there is not, or one its
     * caller is not given. A field that is left as it was is not among them, since its writer was
     * shown that key by the record itself.
     */
    private Optional<Refused> astray(Caller caller, I input, Map<String, Object> before) {
        Map<String, Object> written = Json.tree(input);
        String wanting =
                called(caller, statements.wanting())
                        .param("sent", Json.stored(input), Types.VARCHAR)
                        .query(String.class)
                        .single();
        List<?> fields = (List<?>) Json.parse(wanting);

        return resource.links().to().stream()
                .filter(link -> fields.contains(link.field()))
                .filter(link -> !written.get(link.field()).equals(before.get(link.field())))
                .map(Links.To::astray)
                .findFirst();
    }

    /** What is said where the record was given to the caller after all, a moment too late. */
    private Refused firstHidden() {
        return resource.links().to().stream()
                .filter(link -> link.scope() != null)
                .map(Links.To::astray)
                .findFirst()
                .orElseThrow();
    }

    /**
     * One transaction, and the row locked in it from the read to the write: what the function is
     * shown is what is written over. A revise of the same record that arrives meanwhile waits
     * here, and is shown what this one wrote.
     *
     * <p>Locked for all but its key, which a revise does not change. So another record may be
     * pointed at this one meanwhile: with the whole row locked, two revises that point at each
     * other's records would each wait for the other, and the database would end one of them.
     */
    @Override
    public Optional<R> revise(Caller caller, K key, Function<R, I> change) {
        return linked(
                () ->
                        held(caller, key, "for no key update")
                                .flatMap(
                                        current ->
                                                write(caller, key, change.apply(current), current)),
                resource.links()::astrayBy);
    }

    /**
     * The same, from the read to the delete, with the key locked too: it is about to go.
     *
     * <p>Only a row that was held is deleted. The delete is a statement of its own and sees what
     * is stored as it starts, which can be a row the read did not: one stored in between, or one
     * the caller was given in between. Nothing was asked of such a row, neither its version nor
     * who may remove it, and a read that finds no row locks nothing to keep it out.
     */
    @Override
    public boolean remove(Caller caller, K key, Consumer<R> check) {
        return linked(
                () ->
                        held(caller, key, "for update")
                                .map(
                                        current -> {
                                            check.accept(current);
                                            return keyed(caller, statements.remove(), key)
                                                    .query(Integer.class)
                                                    .optional()
                                                    .isPresent();
                                        })
                                .orElse(false),
                resource.links()::heldBy);
    }

    /**
     * Runs a write in a transaction, and answers for the foreign key that refused it.
     *
     * <p>Two writes can each hold a row the other waits for: two removes of records that point at
     * each other do, each asking whether anything points at its own. The database ends one of
     * them (a deadlock, SQLSTATE 40P01) and keeps nothing of it. That one is run again from its
     * read, so it is answered as if it had come second, and not with a fault for having come at
     * the same moment.
     */
    private <T> T linked(Supplier<T> write, Function<String, Stream<Refused>> why) {
        return tried(write, why, AGAIN);
    }

    private <T> T tried(Supplier<T> write, Function<String, Stream<Refused>> why, int again) {
        try {
            return transactions.execute(status -> write.get());
        } catch (PessimisticLockingFailureException ended) {
            if (again == 0) {
                throw ended;
            }
            return tried(write, why, again - 1);
        } catch (DataIntegrityViolationException thrown) {
            // The transaction is given up by now, and nothing of it was kept.
            throw Stream.ofNullable(ForeignKeys.refusing(thrown))
                    .flatMap(why)
                    .map(RuntimeException.class::cast)
                    .findFirst()
                    .orElse(thrown);
        }
    }

    private Optional<R> held(Caller caller, K key, String lock) {
        return keyed(caller, statements.read() + "\n" + lock, key).query(this::record).optional();
    }

    private Optional<R> write(Caller caller, K key, I input, R current) {
        if (statements.update() == null) {
            return Optional.of(current);
        }

        Optional<R> written =
                sent(keyed(caller, statements.written(statements.update()), key), input);

        if (written.isEmpty() && statements.wanting() != null) {
            astray(caller, input, Json.tree(current))
                    .ifPresent(
                            refused -> {
                                throw refused;
                            });
        }
        // Nothing written, and nothing wrong with what was sent: the row, which is locked, is no
        // longer for this caller, by a record that is not. To them there is none.
        return written;
    }

    /** A value a statement does not name is not sent: not every one reads the input. */
    private Optional<R> sent(StatementSpec statement, I input) {
        return statement
                .param("sent", Json.stored(input), Types.VARCHAR)
                .query(this::record)
                .optional();
    }

    /** A statement with who is calling bound in it. Nobody is null, which no row is for. */
    private StatementSpec called(Caller caller, String sql) {
        return client.sql(sql).param(Statements.CALLER, caller.subject(), Types.VARCHAR);
    }

    private StatementSpec keyed(Caller caller, String sql, K key) {
        return called(caller, sql)
                .param(
                        "key",
                        key instanceof Long ? key : key.toString(),
                        key instanceof Long ? Types.BIGINT : Types.VARCHAR);
    }

    /** Every parameter that narrows the list, null where the query does not ask for it. */
    private StatementSpec narrowed(Caller caller, String sql, ListQuery<R> query) {
        StatementSpec statement = called(caller, sql);

        for (Column<R> column : resource.columns()) {
            for (Test test : Test.values()) {
                if (column.is(test.use())) {
                    Object value = asked(query, column, test);

                    statement =
                            statement.param(
                                    test.nameFor(column),
                                    value == null ? null : bound(column.kind(), value),
                                    sqlType(column.kind()));
                }
            }
        }
        return statement;
    }

    private static <R> Object asked(ListQuery<R> query, Column<R> column, Test test) {
        return query.where().stream()
                .filter(each -> each.column().equals(column) && each.test() == test)
                .map(Condition::value)
                .findFirst()
                .orElse(null);
    }

    /** Where the list is read on from, as JSON: the key, and what the place holds, by name. */
    private String after(ListQuery<R> query) {
        if (query.after() == null) {
            return null;
        }

        Map<String, Object> place = new LinkedHashMap<>();
        List<Column<R>> by = query.order().by();

        place.put(resource.keyName(), query.after().key());
        for (int at = 0; at < by.size(); at++) {
            Object held = query.after().held().get(at);

            place.put(by.get(at).name(), held == null ? null : spelled(by.get(at).kind(), held));
        }
        return Json.text(place);
    }

    private R record(ResultSet row, int number) throws SQLException {
        return Json.read(row.getString(1), type);
    }

    private static int sqlType(Kind kind) {
        return switch (kind) {
            case WHOLE -> Types.BIGINT;
            case NUMBER -> Types.DOUBLE;
            case BOOLEAN -> Types.BOOLEAN;
            // The statement casts these from the text they are sent as.
            case TEXT, ID, DAY, INSTANT -> Types.VARCHAR;
        };
    }

    private static Object bound(Kind kind, Object compared) {
        return kind == Kind.WHOLE ? ((Double) compared).longValue() : spelled(kind, compared);
    }

    /** What a field is compared by, as Postgres reads one: see {@link Kind#compared}. */
    private static Object spelled(Kind kind, Object compared) {
        return switch (kind) {
            case BOOLEAN -> (Double) compared != 0;
            case INSTANT -> Moments.text(Instant.ofEpochMilli(((Double) compared).longValue()));
            case TEXT, ID, WHOLE, NUMBER, DAY -> compared;
        };
    }
}
`,
  },
  {
    name: "GivenSettings",
    source: java`package %KIT%;

import java.util.Objects;

import org.springframework.core.env.ConfigurableEnvironment;

/** Settings as they were given, for one that may hold anything: a password, or a list as JSON. */
public final class GivenSettings {
    private GivenSettings() {}

    /**
     * A setting as it was given, or null where it was not. Not what the environment says its
     * property is: Spring fills in whatever stands between a dollar sign with an opening brace
     * and a closing brace, and a password may hold those. A name it knows changes the password,
     * and one it does not is a failure that repeats the whole value in a log.
     */
    public static String given(ConfigurableEnvironment environment, String name) {
        return environment.getPropertySources().stream()
                .map(source -> source.getProperty(name))
                .filter(Objects::nonNull)
                .map(Object::toString)
                .findFirst()
                .orElse(null);
    }
}
`,
  },
  {
    name: "DatabaseUrl",
    source: java`package %KIT%;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.util.Credentials;

/**
 * The database {@code DATABASE_URL} names, in the form every other program takes it:
 * {@code postgres://user:password@host:5432/name?sslmode=verify-full}.
 *
 * <p>The driver has a form of its own ({@code jdbc:postgresql:}) with the user and the password
 * apart from it. Nothing said here of a URL that cannot be read repeats any of it: a password is
 * in it, and what is said goes to a log.
 *
 * @param jdbcUrl the server and the database, and nothing else
 * @param user null where the URL names none
 * @param password null likewise
 * @param settings the driver's own settings
 */
record DatabaseUrl(String jdbcUrl, String user, String password, Map<String, String> settings) {
    private static final String LOOKS_LIKE =
            "It looks like postgres://user:password@host:5432/name. A character with a meaning in"
                    + " a URL is written as its code in the user, the password and the name: @ is"
                    + " %40, / is %2F, # is %23, % is %25.";

    private static final Pattern PARTS =
            Pattern.compile(
                    "postgres(?:ql)?://(?:(?<user>[^:/?#]*)(?::(?<password>[^/?#]*))?@)?"
                            + "(?<host>\\[[0-9A-Fa-f:.]+]|[^:/?#@\\[\\]]+)(?::(?<port>[0-9]{1,5}))?"
                            + "(?:/(?<name>[^/?#]*))?(?:\\?(?<query>[^#]*))?");

    /** What a URL may set, by the name Postgres's own tools have for it, and the driver's name. */
    private static final Map<String, String> SETTINGS =
            Map.of(
                    "sslmode", "sslmode",
                    "sslrootcert", "sslrootcert",
                    "sslcert", "sslcert",
                    "sslkey", "sslkey",
                    "options", "options",
                    "application_name", "ApplicationName",
                    "connect_timeout", "connectTimeout");

    static DatabaseUrl read(String url) {
        if (url == null) {
            throw new NotReady(
                    "DATABASE_URL is not set, and it says which database the records are in.",
                    LOOKS_LIKE
                            + " Only a migration needs one: started without the migrate profile and"
                            + " with no DATABASE_URL, the service keeps its records in memory.");
        }
        if (url.isBlank()) {
            throw new NotReady(
                    "DATABASE_URL is set and empty. Most often that is a secret nobody found.",
                    LOOKS_LIKE);
        }

        Matcher parts = PARTS.matcher(url.strip());

        if (!parts.matches()) {
            throw new NotReady(
                    "DATABASE_URL is not the address of a Postgres database.", LOOKS_LIKE);
        }

        String user = decoded(parts.group("user"));
        // With no name it is the user's own database, as Postgres's own tools have it.
        String name = blank(parts.group("name")) ? user : decoded(parts.group("name"));

        if (blank(name)) {
            throw new NotReady("DATABASE_URL names no database.", LOOKS_LIKE);
        }

        String port = parts.group("port") == null ? "5432" : parts.group("port");

        // The driver refuses it too, in words of its own and from where a pool is made.
        if (Integer.parseInt(port) > 65_535) {
            throw new NotReady("DATABASE_URL names a port over 65535.", LOOKS_LIKE);
        }
        String encoded = URLEncoder.encode(name, StandardCharsets.UTF_8).replace("+", "%20");

        return new DatabaseUrl(
                "jdbc:postgresql://" + parts.group("host") + ":" + port + "/" + encoded,
                blank(user) ? null : user,
                decoded(parts.group("password")),
                settings(parts.group("query")));
    }

    /** A pool on it. How many connections, and how long one is waited for, is configuration. */
    HikariDataSource pool() {
        HikariDataSource pool = new HikariDataSource();

        pool.setJdbcUrl(jdbcUrl);
        pool.setUsername(user);
        pool.setPassword(password);
        // Handed to the driver as they are. In the URL each would have to be encoded again.
        settings.forEach(pool::addDataSourceProperty);
        return pool;
    }

    /** The same, signing in with the password a file holds as each connection is opened. */
    HikariDataSource pool(String passwordFile) {
        if (!blank(password)) {
            throw new NotReady(
                    "DATABASE_PASSWORD_FILE is set, and DATABASE_URL has a password in it as well."
                            + " The database's password is given one way, so that there is one"
                            + " place to change it.",
                    "Take it out of DATABASE_URL (postgres://user@host/database), or unset"
                            + " DATABASE_PASSWORD_FILE.");
        }
        // The pool hands a password over only together with a user, and says nothing where it
        // has left one out.
        if (user == null) {
            throw new NotReady(
                    "DATABASE_PASSWORD_FILE is set, and DATABASE_URL names no user to sign in as.",
                    "Name the user in DATABASE_URL: postgres://user@host/database.");
        }
        // Read once now, so that a file that is not there stops the start and not a request.
        DatabasePassword.read(passwordFile);

        HikariDataSource pool = pool();

        pool.setCredentialsProvider(
                () -> Credentials.of(user, DatabasePassword.read(passwordFile)));
        return pool;
    }

    /** Without the password, which a record's own text would have in it. */
    @Override
    public String toString() {
        return jdbcUrl;
    }

    private static Map<String, String> settings(String query) {
        Map<String, String> settings = new LinkedHashMap<>();

        for (String each : blank(query) ? new String[0] : query.split("&")) {
            String[] parts = each.split("=", 2);
            String name = SETTINGS.get(parts[0]);

            // Left out without a word, a setting that asks for a safer connection would be one
            // nobody has.
            if (name == null || parts.length < 2) {
                throw new NotReady(
                        "DATABASE_URL sets something this service does not know how to set.",
                        "What it may set, after a ?, is one of: "
                                + String.join(", ", SETTINGS.keySet().stream().sorted().toList())
                                + ".");
            }
            settings.put(name, decoded(parts[1]));
        }

        // The driver checks a certificate against the root only in these two modes. In any
        // other it takes whatever the server shows, and the file named here is never opened.
        String mode = settings.get("sslmode");

        if (settings.containsKey("sslrootcert")
                && !"verify-ca".equals(mode)
                && !"verify-full".equals(mode)) {
            throw new NotReady(
                    "DATABASE_URL names a root certificate that would not be looked at.",
                    "Set sslmode=verify-full with it, or sslmode=verify-ca where the server's"
                            + " name is not in its certificate.");
        }
        return settings;
    }

    private static boolean blank(String text) {
        return text == null || text.isEmpty();
    }

    private static String decoded(String text) {
        return text == null ? null : Texts.decoded(text);
    }
}
`,
  },
  {
    name: "DatabasePassword",
    source: java`package %KIT%;

import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AccessDeniedException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;

import org.springframework.core.env.ConfigurableEnvironment;

/**
 * The database's password from a file, which {@code DATABASE_PASSWORD_FILE} names. A password in
 * {@code DATABASE_URL} is the password for as long as the service runs. A file is read each time a
 * connection is opened, so one that is changed where it is kept needs no restart.
 *
 * <p>What the file holds is the password as it is, with only the line's end taken off that a text
 * editor puts there. Nothing said of a file that cannot be used repeats what is in it. And the
 * file's name is repeated only where it is a whole path: the password itself has been given for
 * it before now, and what is said goes to a log.
 */
final class DatabasePassword {
    private static final String NAMED_BY = "DATABASE_PASSWORD_FILE";
    private static final String HOLDS = "It holds the database's password and nothing else.";

    /** More than any password is. A file past it is not the one that was meant. */
    private static final int LONGEST = 65_536;

    private DatabasePassword() {}

    /** The file, or null where none is named. A name that is set and empty is one nobody set. */
    static String file(ConfigurableEnvironment environment) {
        String given = GivenSettings.given(environment, NAMED_BY);
        String named = given == null ? "" : given.strip();

        return named.isEmpty() ? null : named;
    }

    /** The password as the file holds it at this moment. */
    static String read(String file) {
        String at = NAMED_BY + " (" + (whole(file) ? file : "a path that is not a whole one") + ")";
        String password = text(file, at).replaceAll("[\\r\\n]+\\z", "");

        if (password.isEmpty()) {
            throw new NotReady(
                    at + " is empty. " + HOLDS,
                    "Empty is most often a secret that has not arrived. Look at what writes the"
                            + " file.");
        }
        return password;
    }

    /** Whether the name is a path from the root, which is what a file's name is given as. */
    private static boolean whole(String file) {
        try {
            return Path.of(file).isAbsolute();
        } catch (InvalidPathException unread) {
            return false;
        }
    }

    private static String text(String file, String at) {
        try (InputStream opened = Files.newInputStream(Path.of(file))) {
            byte[] held = opened.readNBytes(LONGEST + 1);

            if (held.length > LONGEST) {
                throw new NotReady(
                        at + " holds more than " + LONGEST + " bytes. " + HOLDS,
                        "Name the file that holds the password.");
            }
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(held)).toString();
        } catch (CharacterCodingException notText) {
            throw new NotReady(
                    at + " is not text: what it holds is not valid UTF-8.",
                    HOLDS + " Name a file that does.");
        } catch (IOException | InvalidPathException unread) {
            throw new NotReady(
                    "The database's password could not be read from " + at + ": " + why(unread),
                    HOLDS + " Name one this service can read, or unset " + NAMED_BY + ".");
        }
    }

    private static String why(Exception unread) {
        if (unread instanceof NoSuchFileException) {
            return "there is no such file.";
        }
        return unread instanceof AccessDeniedException
                ? "this service may not read it."
                : unread.getMessage() + ".";
    }
}
`,
  },
  {
    name: "MemoryByDefault",
    source: java`package %KIT%;

import org.springframework.boot.EnvironmentPostProcessor;
import org.springframework.boot.SpringApplication;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.Profiles;

/**
 * Starts a service that is told of no database with the {@code memory} profile, in which it keeps
 * its records in memory and says so. Spring finds this class by its name in {@code
 * META-INF/spring.factories}, and asks it once every setting has been read.
 *
 * <p>A {@code DATABASE_URL} that is set and empty is not one nobody set. It is most often a secret
 * that was not found, and the service refuses to start on it: see {@link DatabaseUrl}. And nothing
 * is chosen for a migration, which has nothing to do without a database: asked for in memory, it is
 * refused.
 */
public class MemoryByDefault implements EnvironmentPostProcessor {
    static final String PROFILE = "memory";

    @Override
    public void postProcessEnvironment(
            ConfigurableEnvironment environment, SpringApplication application) {
        boolean memory = environment.acceptsProfiles(Profiles.of(PROFILE));
        boolean migrating = environment.acceptsProfiles(Profiles.of("migrate"));

        if (memory && migrating) {
            throw new NotReady(
                    "The profiles memory and migrate are both set. A migration is of a database,"
                            + " and in memory there is none: nothing would be brought up to date,"
                            + " and the run would end as if it had been.",
                    "Start the migration without the memory profile, and with DATABASE_URL set.");
        }
        if (memory || migrating || GivenSettings.given(environment, "DATABASE_URL") != null) {
            return;
        }
        if (DatabasePassword.file(environment) != null) {
            throw new NotReady(
                    "DATABASE_PASSWORD_FILE is set and DATABASE_URL is not. A password is for a"
                            + " database, and with no DATABASE_URL this service keeps its records"
                            + " in memory: most often the URL is a setting that did not arrive.",
                    "Set DATABASE_URL, or unset DATABASE_PASSWORD_FILE.");
        }
        environment.addActiveProfile(PROFILE);
    }
}
`,
  },
  {
    name: "MemoryConfiguration",
    source: java`package %KIT%;

import java.time.Clock;

import org.apache.commons.logging.Log;
import org.apache.commons.logging.LogFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.ConfigurableEnvironment;

/** Where the records are while the service runs with no database: see {@link MemoryByDefault}. */
@Configuration(proxyBeanMethods = false)
@Profile(MemoryByDefault.PROFILE)
public class MemoryConfiguration {
    private static final Log LOG = LogFactory.getLog(MemoryConfiguration.class);

    /** Made as the service starts, however lazily it is started: it is what says so. */
    @Bean
    @Lazy(false)
    Memory memory(ConfigurableEnvironment environment) {
        LOG.warn(said(GivenSettings.given(environment, "DATABASE_URL") != null));
        return new Memory(Clock.systemUTC());
    }

    /** What a start in memory says, and more where a database was named and is not the one used. */
    static String said(boolean named) {
        String kept =
                "This service keeps its records in memory, and loses them when it stops. To keep"
                        + " them in Postgres, start it with DATABASE_URL set and without the memory"
                        + " profile.";

        return named
                ? kept + " DATABASE_URL is set and is not used: the memory profile is set as well."
                : kept;
    }
}
`,
  },
  {
    name: "NotReadyAnalyzer",
    source: java`package %KIT%;

import org.springframework.boot.diagnostics.AbstractFailureAnalyzer;
import org.springframework.boot.diagnostics.FailureAnalysis;

/**
 * Has Spring print the two sentences of a {@link NotReady} in place of a stack trace. Spring
 * finds this class by its name in {@code META-INF/spring.factories}.
 */
class NotReadyAnalyzer extends AbstractFailureAnalyzer<NotReady> {
    @Override
    protected FailureAnalysis analyze(Throwable failure, NotReady cause) {
        return new FailureAnalysis(cause.getMessage(), cause.remedy(), cause);
    }
}
`,
  },
  {
    name: "Migrations",
    source: java`package %KIT%;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.Map;

import javax.sql.DataSource;

import liquibase.Contexts;
import liquibase.LabelExpression;
import liquibase.Liquibase;
import liquibase.Scope;
import liquibase.analytics.configuration.AnalyticsArgs;
import liquibase.changelog.ChangeSet;
import liquibase.database.Database;
import liquibase.database.DatabaseFactory;
import liquibase.database.jvm.JdbcConnection;
import liquibase.exception.ValidationFailedException;
import liquibase.integration.spring.SpringResourceAccessor;

import org.springframework.core.io.ResourceLoader;

/**
 * Whether a database has had every migration this service was built with.
 *
 * <p>It reads and changes nothing, not even to make Liquibase's own tables, so the service can
 * sign in as somebody who may not change the database's shape.
 */
final class Migrations {
    private static final String MIGRATE =
            "java -jar <this service's jar> --spring.profiles.active=migrate";

    private Migrations() {}

    /** Throws where the database is behind, or was migrated with a file that has changed since. */
    static void check(DataSource source, ResourceLoader files, String changelog) {
        List<String> pending = pending(source, files, changelog);

        if (!pending.isEmpty()) {
            throw new NotReady(
                    "The database is behind: it has not had "
                            + String.join(", ", pending)
                            + ".",
                    "Read what is pending, run it with the same DATABASE_URL, and start the service"
                            + " again: "
                            + MIGRATE);
        }
    }

    /** The migrations it has not had, in the order they would run. */
    static List<String> pending(DataSource source, ResourceLoader files, String changelog) {
        try (Connection connection = source.getConnection()) {
            // So that whatever Liquibase does with it, the answer is that nothing was changed.
            connection.setReadOnly(true);

            boolean migrated = isMigrated(connection);
            Database database =
                    DatabaseFactory.getInstance()
                            .findCorrectDatabaseImplementation(new JdbcConnection(connection));
            Liquibase liquibase =
                    new Liquibase(changelog, new SpringResourceAccessor(files), database);

            return Scope.child(
                            Map.of(AnalyticsArgs.ENABLED.getKey(), false),
                            () ->
                                    migrated
                                            ? liquibase.listUnrunChangeSets(
                                                    new Contexts(), new LabelExpression(), false)
                                            : liquibase.getDatabaseChangeLog().getChangeSets())
                    .stream()
                    .map(ChangeSet::getId)
                    .toList();
        } catch (ValidationFailedException changed) {
            throw new NotReady(
                    "A migration this database has had is not the one in this service: "
                            + changed.getMessage().strip(),
                    "Put the file back as it was when it ran. What it should have said goes in a"
                            + " migration of its own.");
        } catch (SQLException unanswered) {
            throw new NotReady(
                    "The database did not let this service in: " + why(unanswered.getSQLState()),
                    "Look at what DATABASE_URL names, and whether it is up and can be reached from"
                            + " here.");
        } catch (Exception unread) {
            throw new IllegalStateException("The migrations could not be read.", unread);
        }
    }

    /**
     * Why, by the class of the code the answer came with and not in the database's own words.
     * Those name the user, and at times the host and the database, and a log is read by more
     * people than may be told them.
     */
    static String why(String state) {
        String code = state == null ? "" : state;

        if (code.startsWith("28")) {
            return "it did not take the user or the password (SQLSTATE " + code + ").";
        }
        if (code.startsWith("08")) {
            return "it could not be reached (SQLSTATE " + code + ").";
        }
        if (code.equals("3D000")) {
            return "it has no database of that name (SQLSTATE 3D000).";
        }
        return code.isEmpty() ? "it gave no code to say why." : "SQLSTATE " + code + ".";
    }

    /**
     * Whether what is sent to the database and back is encrypted, by the database's own account
     * of this connection. A URL that asks for no {@code sslmode}, or for one that only prefers it,
     * is a connection that may be in the clear, and nothing else says which it turned out to be.
     */
    static boolean encrypted(DataSource source) {
        try (Connection connection = source.getConnection();
                Statement statement = connection.createStatement();
                ResultSet found =
                        statement.executeQuery(
                                "select ssl from pg_stat_ssl where pid = pg_backend_pid()")) {
            return found.next() && found.getBoolean(1);
        } catch (SQLException unanswered) {
            // Not known is not the same as encrypted, and is said as loudly.
            return false;
        }
    }

    /** Whether Liquibase has ever run there. Asked what has not, it makes its table first. */
    private static boolean isMigrated(Connection connection) throws SQLException {
        try (Statement statement = connection.createStatement();
                ResultSet found =
                        statement.executeQuery(
                                """
                                select 1 from pg_tables
                                where schemaname = current_schema()
                                  and tablename = 'databasechangelog'
                                """)) {
            return found.next();
        }
    }
}
`,
  },
  {
    name: "DatabaseConfiguration",
    source: java`package %KIT%;

import javax.sql.DataSource;

import com.zaxxer.hikari.HikariDataSource;

import liquibase.integration.spring.SpringLiquibase;

import org.apache.commons.logging.Log;
import org.apache.commons.logging.LogFactory;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.LazyInitializationExcludeFilter;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.io.ResourceLoader;

/**
 * The database the records are in, by three profiles.
 *
 * <p>With none of them the service serves, and refuses to start on a database that is behind.
 * With {@code migrate} it brings the database up to date and ends, and serves nothing: that is
 * {@code application-migrate.properties}. With {@code memory} there is no database, and that is
 * how it starts where it is told of none: see {@link MemoryByDefault}.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties
@Profile("!memory")
public class DatabaseConfiguration {
    private static final Log LOG = LogFactory.getLog(DatabaseConfiguration.class);

    @Bean
    @ConfigurationProperties("spring.datasource.hikari")
    HikariDataSource dataSource(ConfigurableEnvironment environment) {
        return pool(environment);
    }

    /**
     * What the health check asks the database with, over a connection of its own.
     *
     * <p>It is told what the requests' pool is told ({@code spring.datasource.hikari.*}), and then
     * what is its own. A project can hand the driver a setting that way, and one of them is
     * whether the server's certificate is checked: left out here, the requests would check whom
     * they sign in to and this connection would sign in to whoever answered.
     */
    @Bean
    @Profile("!migrate")
    DatabaseReady databaseReady(ConfigurableEnvironment environment) {
        HikariDataSource pool = pool(environment);

        Binder.get(environment).bind("spring.datasource.hikari", Bindable.ofInstance(pool));
        return DatabaseReady.over(pool);
    }

    private static HikariDataSource pool(ConfigurableEnvironment environment) {
        DatabaseUrl url = DatabaseUrl.read(GivenSettings.given(environment, "DATABASE_URL"));
        String passwordFile = DatabasePassword.file(environment);

        return passwordFile == null ? url.pool() : url.pool(passwordFile);
    }

    /**
     * Liquibase runs as its bean is made, and nothing asks for that bean. In a project started
     * with {@code spring.main.lazy-initialization} the migrate profile would have made no bean,
     * migrated nothing and ended as if it had.
     */
    @Bean
    static LazyInitializationExcludeFilter migratesHoweverItIsStarted() {
        return LazyInitializationExcludeFilter.forBeanTypes(SpringLiquibase.class);
    }

    /**
     * Asked as the beans are made, which is before the server takes a request. Nothing asks for
     * this bean, so a project started with {@code spring.main.lazy-initialization} would never
     * have made it: it is not lazy whatever the project says.
     */
    @Bean
    @Lazy(false)
    @Profile("!migrate")
    InitializingBean migrated(
            DataSource source,
            ResourceLoader files,
            @Value("${"$"}{spring.liquibase.change-log}") String changelog) {
        return () -> {
            Migrations.check(source, files, changelog);
            if (!Migrations.encrypted(source)) {
                LOG.warn(
                        "The connection to the database is NOT encrypted in transit. Ask for it"
                                + " in DATABASE_URL: ?sslmode=verify-full&sslrootcert=<file>.");
            }
        };
    }
}
`,
  },
  {
    name: "TestDatabase",
    test: true,
    source: java`package %KIT%;

import java.util.Map;
import java.util.UUID;

import com.zaxxer.hikari.HikariDataSource;

import liquibase.integration.spring.SpringLiquibase;

import org.junit.jupiter.api.extension.AfterAllCallback;
import org.junit.jupiter.api.extension.BeforeAllCallback;
import org.junit.jupiter.api.extension.BeforeEachCallback;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.core.io.ResourceLoader;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A schema of a test's own in the database {@code TEST_DATABASE_URL} names, with every migration
 * applied: emptied before each test, and dropped after the last. Nothing else there is touched.
 */
public final class TestDatabase
        implements Neighbours, BeforeAllCallback, BeforeEachCallback, AfterAllCallback {
    public static final String NAMED_BY = "TEST_DATABASE_URL";

    static final String CHANGELOG = "classpath:/db/changelog/db.changelog-master.yaml";

    /** Finds a foreign key by its name, among those of the schema. */
    private static final String LINK =
            "conname = :link and connamespace = :schema::regnamespace";

    /** Finds a column by the property it holds, which is the same but for case and underscores. */
    private static final String NAMED =
            "replace(attname, '_', '') = lower(regexp_replace(:field, '[^A-Za-z0-9]', '', 'g'))";

    /** A key that a record made here is given, where nothing asks for another. */
    private static final String ANOTHER = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

    private final String schema = "test_" + UUID.randomUUID().toString().replace("-", "");
    private HikariDataSource source;

    @Override
    public void beforeAll(ExtensionContext context) throws Exception {
        source = DatabaseUrl.read(System.getenv(NAMED_BY)).pool();
        source.setSchema(schema);
        source.setMaximumPoolSize(4);
        client().sql("create schema " + schema).update();
        migrate(new DefaultResourceLoader(), CHANGELOG);
    }

    @Override
    public void beforeEach(ExtensionContext context) {
        // All in one statement: a table that another points at is not emptied without it.
        run(
                """
                select 'truncate ' || string_agg(format('%I.%I', schemaname, tablename), ', ')
                from pg_tables
                where schemaname = :schema and tablename not like 'databasechangelog%'
                having count(*) > 0
                """,
                Map.of("schema", schema));
    }

    /** Runs each statement another one writes: the names in them are quoted by the database. */
    private void run(String writing, Map<String, ?> named) {
        client()
                .sql(writing)
                .params(named)
                .query(String.class)
                .list()
                .forEach(written -> client().sql(written).update());
    }

    /**
     * Puts a record in the table a foreign key leads to, with its key and nothing else, so that a
     * test of what points at it has something there. What else the table asks for it is told not
     * to: that table is some other test's subject.
     */
    @Override
    public void pointedAt(Links.To link, String key, String subject) {
        allowBlanks("confrelid", link.foreignKey());
        run(
                "select format('insert into %s (%I) overriding system value values (%L)"
                        + " on conflict do nothing', confrelid::regclass, attname, :key)"
                        + " from pg_constraint join pg_attribute"
                        + " on attrelid = confrelid and attnum = confkey[1] where "
                        + LINK,
                Map.of("link", link.foreignKey(), "schema", schema, "key", key));
        give(link, key, subject);
    }

    /** Has that record be for a caller, in the field that says so, or in another record's. */
    private void give(Links.To link, String key, String subject) {
        if (link.scope() instanceof Scope.By by) {
            set(link, key, by.field(), "%L", subject);
        } else if (link.scope() instanceof Scope.Among among) {
            set(link, key, among.field(), "array[%L]", subject);
        } else if (link.scope() instanceof Scope.Through through) {
            String[] next =
                    client().sql(
                                    "select next.conname || ' ' || case atttypid"
                                            + " when 'uuid'::regtype then '"
                                            + ANOTHER
                                            + "' else '1' end"
                                            + " from pg_constraint link join pg_constraint next"
                                            + " on next.conrelid = link.confrelid"
                                            + " and next.contype = 'f' join pg_attribute"
                                            + " on attrelid = next.conrelid"
                                            + " and attnum = next.conkey[1] where link."
                                            + LINK.replace("connamespace", "link.connamespace")
                                            + " and "
                                            + NAMED)
                            .params(
                                    Map.of(
                                            "link",
                                            link.foreignKey(),
                                            "schema",
                                            schema,
                                            "field",
                                            through.field()))
                            .query(String.class)
                            .single()
                            .split(" ");

            pointedAt(
                    new Links.To(through.field(), through.kind(), "", next[0], through.of()),
                    next[1],
                    subject);
            set(link, key, through.field(), "%L", next[1]);
        }
    }

    private void set(Links.To link, String key, String field, String as, String value) {
        run(
                "select format('update %s set %I = "
                        + as
                        + " where %I = %L', confrelid::regclass, pg_attribute.attname, :value,"
                        + " own.attname, :key) from pg_constraint"
                        + " join pg_attribute own on own.attrelid = confrelid"
                        + " and own.attnum = confkey[1]"
                        + " join pg_attribute on pg_attribute.attrelid = confrelid"
                        + " and pg_attribute.attnum > 0 where "
                        + LINK
                        + " and "
                        + NAMED.replace("attname", "pg_attribute.attname"),
                Map.of(
                        "link",
                        link.foreignKey(),
                        "schema",
                        schema,
                        "field",
                        field,
                        "value",
                        value,
                        "key",
                        key));
    }

    /** Puts a record in the table a foreign key is on, which points at a key and says no more. */
    @Override
    public void pointingAt(Links.From link, String key) {
        // One of the names is the key's, and the others are nobody's.
        link.foreignKeys().forEach(each -> pointingAt(each, key));
    }

    private void pointingAt(String foreignKey, String key) {
        allowBlanks("conrelid", foreignKey);
        run(
                "select format('insert into %s (%I, %I) overriding system value values (%L, %L)',"
                        + " conrelid::regclass, own.attname, field.attname,"
                        + " case own.atttypid when 'uuid'::regtype"
                        + " then '"
                        + ANOTHER
                        + "' else '1' end, :key)"
                        + " from pg_constraint link"
                        + " join pg_index on indrelid = conrelid and indisprimary"
                        + " join pg_attribute own on own.attrelid = conrelid"
                        + " and own.attnum = indkey[0]"
                        + " join pg_attribute field on field.attrelid = conrelid"
                        + " and field.attnum = conkey[1] where "
                        + LINK,
                Map.of("link", foreignKey, "schema", schema, "key", key));
    }

    private void allowBlanks(String table, String foreignKey) {
        run(
                "select format('alter table %s alter column %I drop not null', attrelid::regclass,"
                        + " attname) from pg_constraint join pg_attribute on attrelid = "
                        + table
                        + " left join pg_index on indrelid = attrelid and indisprimary"
                        + " where attnum > 0 and attnotnull and not attisdropped"
                        + " and attnum <> all (coalesce(indkey, '')::int2[]) and "
                        + LINK,
                Map.of("link", foreignKey, "schema", schema));
    }

    @Override
    public void afterAll(ExtensionContext context) {
        client().sql("drop schema " + schema + " cascade").update();
        source.close();
    }

    public JdbcClient client() {
        return JdbcClient.create(source);
    }

    public TransactionOperations transactions() {
        return new TransactionTemplate(new JdbcTransactionManager(source));
    }

    HikariDataSource source() {
        return source;
    }

    /** Takes everything out of the schema, what the migrations made included. */
    void clear() {
        client().sql("drop schema " + schema + " cascade").update();
        client().sql("create schema " + schema).update();
    }

    /** The database and the schema in it, as a service is told them. */
    public String url() {
        String named = System.getenv(NAMED_BY).strip();

        return named
                + (named.contains("?") ? "&" : "?")
                + "options="
                + Texts.encoded("-c search_path=" + schema);
    }

    void migrate(ResourceLoader files, String changelog) throws Exception {
        SpringLiquibase liquibase = new SpringLiquibase();

        liquibase.setDataSource(source);
        liquibase.setChangeLog(changelog);
        liquibase.setResourceLoader(files);
        liquibase.setAnalyticsEnabled(false);
        liquibase.afterPropertiesSet();
    }
}
`,
  },
  {
    name: "PostgresRepositoryTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import static %KIT%.Caller.NOBODY;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.locks.LockSupport;
import java.util.stream.IntStream;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.dao.DataIntegrityViolationException;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** Everything a list in memory is asked, asked of Postgres, and what only a database can answer. */
@EnabledIfEnvironmentVariable(named = TestDatabase.NAMED_BY, matches = ".+")
class PostgresRepositoryTest extends ListsTest {
    @RegisterExtension static final TestDatabase DATABASE = new TestDatabase();

    @Override
    Repository<String, Note, Input> repository() {
        return new Stored();
    }

    static final class Stored extends PostgresRepository<String, Note, Input> {
        Stored() {
            this(Notes.NOTE, NoteStatements.STATEMENTS, DATABASE);
        }

        Stored(
                Resource<String, Note, Input> resource,
                Statements statements,
                TestDatabase database) {
            super(
                    resource,
                    Note.class,
                    statements,
                    database.client(),
                    database.transactions());
        }
    }

    @BeforeAll
    static void makesTheTable() {
        makeTheTable(DATABASE);
    }

    /** In place of the project's own, where it keeps notes too: the schema is this test's alone. */
    static void makeTheTable(TestDatabase database) {
        database.client().sql("drop table if exists notes cascade").update();
        database.client().sql(NoteStatements.TABLE).update();
    }

    /** The database stamps a note with its own clock, and the cases go by one moment for all. */
    @Override
    @BeforeEach
    void storesFourNotes() {
        super.storesFourNotes();
        DATABASE.client()
                .sql("update notes set created_at = :now::timestamptz")
                .param("now", Moments.stored(Notes.NOW))
                .update();
    }

    @Test
    void keepsARecordOfEveryKindAsItWasSent() {
        String body =
                """
                {"slug": "q'\\" \\u00e9 \\ud83d\\ude00", "count": 9007199254740991, "score": 0.1,
                 "done": true, "at": "2030-01-21T09:30:00.123456Z", "on": "0001-02-03", "size": 2,
                 "colour": "sky blue", "about": null, "site": "https://example.com/a",
                 "extra": {"b": [1e21, null], "a": ""}, "tags": ["z", "", "a,b"]}
                """;
        Input input = Json.read(body, Input.class);
        Note stored = notes.create(NOBODY, input).orElseThrow();
        Map<String, Object> read = Json.tree(notes.read(NOBODY, input.slug()).orElseThrow());

        assertEquals(read, Json.tree(stored));
        read.remove("createdAt");
        assertEquals(Json.tree(input), read);
        // And in the table, every digit of the moment.
        assertEquals(
                "123456",
                DATABASE.client()
                        .sql("select to_char(at, 'US') from notes where slug = :slug")
                        .param("slug", input.slug())
                        .query(String.class)
                        .single());
    }

    @Test
    void storesNothingOverAKeyThatIsTaken() {
        Note held = notes.read(NOBODY, "a").orElseThrow();

        assertTrue(notes.create(NOBODY, input("a", 99)).isEmpty());
        assertEquals(held, notes.read(NOBODY, "a").orElseThrow());
    }

    @Test
    void revisesOneRecordAndKeepsWhenItWasMade() {
        Instant made = notes.read(NOBODY, "a").orElseThrow().createdAt();

        assertTrue(notes.revise(NOBODY, "none", current -> input("none", 1)).isEmpty());
        assertEquals(
                99, notes.revise(NOBODY, "a", current -> input("a", 99)).orElseThrow().count());
        assertEquals(made, notes.read(NOBODY, "a").orElseThrow().createdAt());
        assertEquals(1, notes.read(NOBODY, "b").orElseThrow().count());
    }

    @Test
    void writesNothingWhereItIsToldNotTo() {
        assertThrows(
                IllegalStateException.class,
                () -> notes.revise(NOBODY, "a", held -> refused()));
        assertThrows(
                IllegalStateException.class,
                () -> notes.remove(NOBODY, "a", held -> refused()));
        assertEquals(3, notes.read(NOBODY, "a").orElseThrow().count());
        assertFalse(notes.remove(NOBODY, "none", held -> refused()));
        assertTrue(notes.remove(NOBODY, "a", held -> assertEquals(3, held.count())));
        assertTrue(notes.read(NOBODY, "a").isEmpty());
    }

    /** A write that breaks another rule of the table's is a fault, and no link's. */
    @Test
    void readsNoOtherFaultAsALink() {
        DATABASE.client().sql("alter table notes add constraint few check (count < 50)").update();
        try {
            assertThrows(
                    DataIntegrityViolationException.class,
                    () -> notes.create(NOBODY, input("e", 99)));
            assertNull(ForeignKeys.refusing(new IllegalStateException()));
            // And a key of a table that no schema here knows of.
            DATABASE.client().sql("create table pins (slug text references notes (slug))").update();
            DATABASE.client().sql("insert into pins values ('a')").update();
            assertThrows(
                    DataIntegrityViolationException.class,
                    () -> notes.remove(NOBODY, "a", held -> {}));
        } finally {
            DATABASE.client().sql("alter table notes drop constraint few").update();
            DATABASE.client().sql("drop table if exists pins").update();
        }
    }

    @Test
    void losesNoneOfTheRevisesThatArriveTogether() {
        List<CompletableFuture<Void>> each =
                IntStream.range(0, 40)
                        .mapToObj(
                                at ->
                                        CompletableFuture.runAsync(
                                                () ->
                                                        notes.revise(
                                                                NOBODY,
                                                                "a",
                                                                held ->
                                                                        input(
                                                                                "a",
                                                                                held.count()
                                                                                        + 1))))
                        .toList();

        each.forEach(CompletableFuture::join);
        assertEquals(43, notes.read(NOBODY, "a").orElseThrow().count());
    }

    /**
     * Each holds its own note when it is told to point at the other's. A lock that kept a note
     * from being pointed at would have each wait for the other, until the database gave one up.
     */
    @Test
    void letsTwoNotesBePointedAtEachOtherAtOnce() {
        CyclicBarrier bothHeld = new CyclicBarrier(2);
        List<CompletableFuture<Boolean>> each =
                List.of(List.of("a", "b"), List.of("b", "a")).stream()
                        .map(
                                pair ->
                                        CompletableFuture.supplyAsync(
                                                () -> pointed(pair.get(0), pair.get(1), bothHeld)))
                        .toList();

        each.forEach(done -> assertTrue(done.join()));
        assertEquals("b", notes.read(NOBODY, "a").orElseThrow().parent());
        assertEquals("a", notes.read(NOBODY, "b").orElseThrow().parent());
    }

    private boolean pointed(String slug, String parent, CyclicBarrier bothHeld) {
        return notes.revise(
                        NOBODY,
                        slug,
                        held -> {
                            try {
                                bothHeld.await(20, TimeUnit.SECONDS);
                            } catch (Exception thrown) {
                                throw new IllegalStateException(thrown);
                            }
                            return under(slug, parent);
                        })
                .isPresent();
    }

    /**
     * Each holds its own note when it asks whether anything points at it, and what points at it
     * is the note the other holds. The database ends one of the two, and that one is asked again:
     * both are told that a note points at theirs, neither is told of a fault, and both notes stay.
     */
    @Test
    void tellsTwoRemovesOfNotesThatPointAtEachOtherTheSame() {
        assertTrue(notes.revise(NOBODY, "a", held -> under("a", "b")).isPresent());
        assertTrue(notes.revise(NOBODY, "b", held -> under("b", "a")).isPresent());
        CountDownLatch bothHeld = new CountDownLatch(2);
        List<CompletableFuture<String>> each =
                List.of("a", "b").stream()
                        .map(
                                slug ->
                                        CompletableFuture.supplyAsync(
                                                () -> refusedWith(() -> removed(slug, bothHeld))))
                        .toList();

        each.forEach(told -> assertTrue(told.join().contains("\"referenced\"")));
        assertEquals("b", notes.read(NOBODY, "a").orElseThrow().parent());
        assertEquals("a", notes.read(NOBODY, "b").orElseThrow().parent());
    }

    /** Waits the first time for the other to hold its note too, and not when it is asked again. */
    private boolean removed(String slug, CountDownLatch bothHeld) {
        return notes.remove(
                NOBODY,
                slug,
                held -> {
                    bothHeld.countDown();
                    try {
                        assertTrue(bothHeld.await(20, TimeUnit.SECONDS));
                    } catch (InterruptedException thrown) {
                        throw new IllegalStateException(thrown);
                    }
                });
    }

    /**
     * A note that is not there when a remove looks for it, and is by the time it would delete: each
     * of a remove's statements sees what is stored as that statement starts. Nothing was held, and
     * nothing was asked of the note (its version, who may remove it), so nothing goes.
     *
     * <p>The other transaction holds the table against a delete and not against a read. A remove
     * that deletes what it did not hold waits there, and goes on once the note is stored.
     */
    @Test
    void removesNothingItDidNotHold() throws Exception {
        AtomicBoolean asked = new AtomicBoolean();
        CompletableFuture<Boolean> removed =
                DATABASE.transactions()
                        .execute(
                                status -> {
                                    DATABASE.client()
                                            .sql("lock table notes in share mode")
                                            .update();
                                    CompletableFuture<Boolean> going =
                                            CompletableFuture.supplyAsync(
                                                    () ->
                                                            notes.remove(
                                                                    NOBODY,
                                                                    "late",
                                                                    held -> asked.set(true)));
                                    settled(going);
                                    assertTrue(notes.create(NOBODY, input("late", 1)).isPresent());
                                    return going;
                                });

        assertFalse(removed.get(20, TimeUnit.SECONDS));
        assertFalse(asked.get());
        assertTrue(notes.read(NOBODY, "late").isPresent());
    }

    /** Until a remove has answered or waits for the table, and twenty seconds at most. */
    private static void settled(CompletableFuture<Boolean> going) {
        IntStream.range(0, 400)
                .takeWhile(turn -> !going.isDone() && waiting() == 0)
                .forEach(turn -> LockSupport.parkNanos(50_000_000L));
    }

    /** How many are waiting for the table of notes. */
    private static long waiting() {
        return DATABASE.client()
                .sql(
                        "select count(*) from pg_locks"
                                + " where relation = 'notes'::regclass and not granted")
                .query(Long.class)
                .single();
    }

    /** Each would end the text it stands in, if a statement were put together from it. */
    @ParameterizedTest
    @ValueSource(
            strings = {
                "'; drop table notes; --",
                "' or '1'='1",
                "\" or true --",
                "a' union select null; delete from notes; --",
                ":slug",
                "?",
                "$1",
                "%",
                "_"
            })
    void readsNoneOfWhatItIsAskedAsSql(String text) {
        String asked = Texts.encoded(text);
        String cursor = Cursors.text(List.of("slug", text));

        assertEquals(0, notes.list(NOBODY, lists.read("slug=" + asked)).total());
        assertEquals(0, notes.list(NOBODY, lists.read("colour=" + asked)).total());
        assertEquals(0, notes.list(NOBODY, lists.read("slug.contains=" + asked)).total());
        assertThrows(Refused.class, () -> lists.read("sort=" + asked));
        assertEquals(4, notes.list(NOBODY, lists.read("sort=slug&after=" + cursor)).total());
        assertTrue(notes.read(NOBODY, text).isEmpty());
        assertFalse(notes.remove(NOBODY, text, held -> {}));
        assertTrue(notes.revise(NOBODY, text, held -> input("a", 9)).isEmpty());
        // And as the key of the note it hangs under, which is looked up and is not there.
        assertTrue(
                refusedWith(() -> notes.create(NOBODY, under("e", text)))
                        .contains("There is no note"));
        assertEquals(0, notes.list(NOBODY, lists.read("parent=" + asked)).total());
        assertEquals(text, notes.create(NOBODY, input(text, 7)).orElseThrow().slug());
        assertEquals(
                List.of("a3", "b1", "c2", "D2"),
                DATABASE.client()
                        .sql(
                                """
                                select slug || count from notes
                                where slug <> :text order by lower(slug)
                                """)
                        .param("text", text)
                        .query(String.class)
                        .list());
    }

    private static Input input(String slug, long count) {
        return Json.read(
                Notes.BODY
                        .replace("\"slug\":\"a\"", "\"slug\":" + Json.text(slug))
                        .replace("\"count\":3", "\"count\":" + count),
                Input.class);
    }

    private static <T> T refused() {
        throw new IllegalStateException("not this one");
    }
}
`,
  },
  {
    name: "KeepingInPostgresTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.RegisterExtension;

import %KIT%.Notes.Input;
import %KIT%.Notes.Note;

/** The rules about whose a note is, kept by the statements. */
@EnabledIfEnvironmentVariable(named = TestDatabase.NAMED_BY, matches = ".+")
class KeepingInPostgresTest extends KeepingTest {
    @RegisterExtension static final TestDatabase DATABASE = new TestDatabase();

    private final Repository<String, Note, Input> stored = repository();

    @Override
    Repository<String, Note, Input> repository() {
        return new PostgresRepositoryTest.Stored(OURS, NoteStatements.GUARDED, DATABASE);
    }

    @BeforeAll
    static void makesTheTable() {
        PostgresRepositoryTest.makeTheTable(DATABASE);
    }

    /**
     * Asked of the repository alone, with a caller nobody let in: no rule before it is what keeps
     * the notes, and nobody is a caller no note is for.
     */
    @Test
    void givesNothingToWhomNoNoteIsFor() {
        Lists<String, Note> lists = new Lists<>(OURS);

        for (Caller caller : new Caller[] {Caller.NOBODY, Caller.of("eve"), Caller.of("")}) {
            assertEquals(0, stored.list(caller, lists.read("")).total());
            assertEquals(0, stored.list(caller, lists.read("")).items().size());
            assertTrue(stored.read(caller, "a").isEmpty());
            assertTrue(stored.revise(caller, "a", held -> written()).isEmpty());
            assertTrue(!stored.remove(caller, "a", held -> {}));
        }
        assertEquals(1, stored.list(Caller.of("ann"), lists.read("")).total());
    }

    /**
     * A note is taken from its caller between the read and the write, by the change itself: the
     * statement that writes asks again, and writes nothing.
     */
    @Test
    void asksAgainAsItWrites() {
        Caller ann = Caller.of("ann");

        // Inside the change, and so inside the transaction that holds the row.
        assertTrue(
                stored.revise(
                                ann,
                                "a",
                                held -> {
                                    DATABASE.client()
                                            .sql("update notes set tags = '{bob}'")
                                            .update();
                                    return written();
                                })
                        .isEmpty());
        assertTrue(stored.read(Caller.of("bob"), "a").isPresent());
    }

    private static Input written() {
        return Json.read(Asking.body("a", "ann", ""), Input.class);
    }
}
`,
  },
  {
    name: "MigrationsTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.List;

import com.zaxxer.hikari.HikariDataSource;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.core.io.ResourceLoader;

/** What a database has had is held to, over a changelog laid out as the project's own is. */
@EnabledIfEnvironmentVariable(named = TestDatabase.NAMED_BY, matches = ".+")
class MigrationsTest {
    @RegisterExtension static final TestDatabase DATABASE = new TestDatabase();

    private static final String MASTER = "db.changelog-master.yaml";
    private static final String CHANGELOG = "classpath:/changing/" + MASTER;
    private static final String FIRST = "create table \"first\" (\"a\" text);";

    @TempDir private Path root;
    private Path folder;
    private ResourceLoader files;

    @BeforeEach
    void startsWithOneMigration() throws IOException {
        DATABASE.clear();
        // Read as the project's own is: off the classpath, where this folder is put for the test.
        files =
                new DefaultResourceLoader(
                        new URLClassLoader(
                                new URL[] {root.toUri().toURL()}, getClass().getClassLoader()));
        folder = Files.createDirectories(root.resolve("changing"));
        // The project's own, which is what finds them there too.
        try (InputStream own = getClass().getResourceAsStream("/db/changelog/" + MASTER)) {
            Files.copy(own, folder.resolve(MASTER));
        }
        Files.createDirectory(folder.resolve("migrations"));
        write("0001_first", FIRST);
    }

    @Test
    void saysWhatToRunOnADatabaseThatHasHadNone() {
        NotReady behind = assertThrows(NotReady.class, this::check);

        assertTrue(behind.getMessage().contains("0001_first"), behind.getMessage());
        assertTrue(behind.remedy().contains("--spring.profiles.active=migrate"));
        // Asked, and not begun: the service may be nobody who can make a table.
        assertEquals(
                0,
                DATABASE.client()
                        .sql(
                                """
                                select count(*) from pg_tables
                                where schemaname = current_schema()
                                  and tablename = 'databasechangelog'
                                """)
                        .query(Integer.class)
                        .single());
    }

    @Test
    void runsAMigrationThatIsAddedAndLeavesTheOneBeforeIt() throws Exception {
        DATABASE.migrate(files, CHANGELOG);
        check();

        List<String> before = applied();

        write("0002_second", "create table \"second\" (\"b\" text);");
        assertEquals(List.of("0002_second"), pending());
        assertThrows(NotReady.class, this::check);

        DATABASE.migrate(files, CHANGELOG);
        check();
        assertEquals(2, applied().size());
        assertEquals(before.get(0), applied().get(0));
        assertEquals(0, DATABASE.client().sql("select 1 from second").query().listOfRows().size());
    }

    @Test
    void refusesADatabaseMigratedWithAFileThatHasChanged() throws Exception {
        DATABASE.migrate(files, CHANGELOG);
        write("0001_first", FIRST.replace("text", "integer"));

        NotReady changed = assertThrows(NotReady.class, this::check);

        assertTrue(changed.getMessage().contains("0001_first"), changed.getMessage());
        assertNotEquals("", changed.remedy());
    }

    @Test
    void saysSoWhereTheDatabaseDoesNotAnswer() {
        try (HikariDataSource nowhere =
                DatabaseUrl.read("postgres://ann:secret@127.0.0.1:1/shop").pool()) {
            NotReady unanswered =
                    assertThrows(
                            NotReady.class,
                            () -> Migrations.check(nowhere, files, CHANGELOG));

            assertTrue(unanswered.remedy().contains("DATABASE_URL"));
            assertTrue(!unanswered.getMessage().contains("secret"), unanswered.getMessage());
            // Nor who, nor where: the database's own words have both in them.
            assertTrue(!unanswered.getMessage().contains("ann"), unanswered.getMessage());
            assertTrue(!unanswered.getMessage().contains("127.0.0.1"), unanswered.getMessage());
            assertTrue(unanswered.getMessage().contains("SQLSTATE 08"), unanswered.getMessage());
            // Not known is not encrypted.
            assertFalse(Migrations.encrypted(nowhere));
        }
    }

    @Test
    void saysWhyByTheCodeAndNotInTheDatabasesWords() {
        assertEquals(
                "it did not take the user or the password (SQLSTATE 28P01).",
                Migrations.why("28P01"));
        assertEquals("it could not be reached (SQLSTATE 08001).", Migrations.why("08001"));
        assertEquals("it has no database of that name (SQLSTATE 3D000).", Migrations.why("3D000"));
        assertEquals("SQLSTATE 53300.", Migrations.why("53300"));
        assertEquals("it gave no code to say why.", Migrations.why(null));
        assertEquals("it gave no code to say why.", Migrations.why(""));
    }

    @Test
    void saysWhetherTheConnectionIsEncryptedAsTheDatabaseHasIt() throws Exception {
        try (Connection connection = DATABASE.source().getConnection();
                Statement statement = connection.createStatement();
                ResultSet found =
                        statement.executeQuery(
                                "select ssl from pg_stat_ssl where pid = pg_backend_pid()")) {
            assertTrue(found.next());
            assertEquals(found.getBoolean(1), Migrations.encrypted(DATABASE.source()));
        }
    }

    private void check() {
        Migrations.check(DATABASE.source(), files, CHANGELOG);
    }

    private List<String> pending() {
        return Migrations.pending(DATABASE.source(), files, CHANGELOG);
    }

    /** Each it has had, by name, with its checksum and when it ran. */
    private List<String> applied() {
        return DATABASE.client()
                .sql(
                        """
                        select id || ' ' || filename || ' ' || md5sum || ' ' || dateexecuted
                        from databasechangelog order by orderexecuted
                        """)
                .query(String.class)
                .list();
    }

    private void write(String name, String sql) throws IOException {
        Files.writeString(
                folder.resolve("migrations").resolve(name + ".sql"),
                "--liquibase formatted sql\n\n--changeset formation:"
                        + name
                        + " splitStatements:false stripComments:false logicalFilePath:"
                        + name
                        + ".sql\n"
                        + sql
                        + "\n");
    }
}
`,
  },
  {
    name: "DatabaseConfigurationTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import com.zaxxer.hikari.HikariDataSource;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Profile;
import org.springframework.core.NestedExceptionUtils;

/** How the service is started on a database, with the project's own settings and migrations. */
@EnabledIfEnvironmentVariable(named = TestDatabase.NAMED_BY, matches = ".+")
class DatabaseConfigurationTest {
    @RegisterExtension static final TestDatabase DATABASE = new TestDatabase();

    @Profile(Notes.PROFILE)
    @Configuration
    @EnableAutoConfiguration
    @Import(DatabaseConfiguration.class)
    static class App {}

    @Test
    void migratesTheDatabaseItIsHandedAndNotOneNamedAroundIt() {
        String before = System.getProperty("DATABASE_URL");

        DATABASE.clear();
        // Where nothing is and nobody listens: a start that read this one would not come up.
        System.setProperty("DATABASE_URL", "postgres://elsewhere@127.0.0.1:1/elsewhere");
        try {
            start("migrate").close();
            start().close();
        } finally {
            if (before == null) {
                System.clearProperty("DATABASE_URL");
            } else {
                System.setProperty("DATABASE_URL", before);
            }
        }
    }

    @Test
    void servesOnlyOnADatabaseThatHasBeenMigrated() {
        DATABASE.clear();

        Exception refused = assertThrows(Exception.class, () -> start());
        Throwable cause = NestedExceptionUtils.getMostSpecificCause(refused);

        assertTrue(cause instanceof NotReady, cause.toString());
        assertTrue(cause.getMessage().startsWith("The database is behind"), cause.getMessage());

        start("migrate").close();
        try (ConfigurableApplicationContext app = start()) {
            HikariDataSource pool = app.getBean(HikariDataSource.class);

            assertEquals(10, pool.getMaximumPoolSize());
            assertEquals(10_000, pool.getConnectionTimeout());
        }
    }

    /** One that is busy has a database. Taken for one that has none, it would be sent nothing. */
    @Test
    void isReadyWithEveryConnectionAtWork() throws SQLException {
        DATABASE.clear();
        start("migrate").close();
        try (ConfigurableApplicationContext app = start()) {
            HikariDataSource pool = app.getBean(HikariDataSource.class);
            List<Connection> held = new ArrayList<>();

            for (int taken = 0; taken < pool.getMaximumPoolSize(); taken++) {
                held.add(pool.getConnection());
            }
            assertEquals(10, pool.getHikariPoolMXBean().getActiveConnections());
            assertTrue(app.getBean(DatabaseReady.class).isReady());
            for (Connection each : held) {
                each.close();
            }
        }
    }

    /** What a project tells the pool in Spring's way, the health check's connection is told. */
    @Test
    void asksTheDatabaseAsTheRequestsDoWhateverThePoolIsTold() {
        String told = "spring.datasource.hikari.data-source-properties.ApplicationName";

        DATABASE.clear();
        start("migrate").close();
        System.setProperty(told, "as-the-requests");
        try (ConfigurableApplicationContext app = start()) {
            DatabaseReady ready = app.getBean(DatabaseReady.class);
            HikariDataSource asked = ready.source();

            assertEquals(
                    "as-the-requests",
                    app.getBean(HikariDataSource.class)
                            .getDataSourceProperties()
                            .get("ApplicationName"));
            assertEquals("as-the-requests", asked.getDataSourceProperties().get("ApplicationName"));
            // And what is its own is still its own: the requests' pool is told ten and ten
            // seconds (application.properties).
            assertEquals(1, asked.getMaximumPoolSize());
            assertEquals(2000, asked.getConnectionTimeout());
            assertTrue(ready.isReady());
        } finally {
            System.clearProperty(told);
        }
    }

    /** The password out of the URL and in a file, which has to do as well. */
    @Test
    void signsInWithThePasswordAFileHolds(@TempDir Path folder) throws IOException {
        String url = DATABASE.url();
        String password = DatabaseUrl.read(url).password();

        assumeTrue(password != null, "TEST_DATABASE_URL has no password to put in a file");

        Path file = Files.writeString(folder.resolve("password"), password + "\n");
        String without = url.replaceFirst("://([^:/?#]*):[^/?#]*@", "://$1@");

        assertNull(DatabaseUrl.read(without).password());
        DATABASE.clear();
        run(without, "--DATABASE_PASSWORD_FILE=" + file, "migrate").close();
        run(without, "--DATABASE_PASSWORD_FILE=" + file, "default").close();
    }

    private static ConfigurableApplicationContext start(String... profiles) {
        return run(DATABASE.url(), "--DATABASE_PASSWORD_FILE=", profiles);
    }

    private static ConfigurableApplicationContext run(
            String url, String passwordFile, String... profiles) {
        return new SpringApplicationBuilder(App.class)
                .web(WebApplicationType.NONE)
                .registerShutdownHook(false)
                .profiles(Stream.concat(Stream.of(Notes.PROFILE), Stream.of(profiles))
                        .toArray(String[]::new))
                // As arguments, which Spring reads before anything the process inherits. Given
                // as a default, the address would lose to a DATABASE_URL in the shell, and the
                // shell's is most often the database a developer runs the service on: this test
                // would have migrated that one. And as lazily as a project may ask to be
                // started, since the check is not a thing that may wait to be asked for.
                .run(
                        "--DATABASE_URL=" + url,
                        passwordFile,
                        "--spring.main.lazy-initialization=true");
    }
}
`,
  },
  {
    name: "DatabasePasswordTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

import com.zaxxer.hikari.HikariCredentialsProvider;
import com.zaxxer.hikari.HikariDataSource;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;

/** A password from a file, and what the service does with no database to give it to. */
class DatabasePasswordTest {
    private static final String URL = "postgres://ann@db/shop";

    @TempDir private Path folder;

    private String holding(String password) throws IOException {
        return Files.writeString(folder.resolve("password"), password).toString();
    }

    private static MockEnvironment told(String... settings) {
        MockEnvironment environment = new MockEnvironment();

        for (int at = 0; at < settings.length; at += 2) {
            environment.setProperty(settings[at], settings[at + 1]);
        }
        return environment;
    }

    private static MockEnvironment settled(MockEnvironment environment) {
        new MemoryByDefault().postProcessEnvironment(environment, null);
        return environment;
    }

    @Test
    void isWhatTheFileHoldsButForTheEndOfItsLine() throws IOException {
        assertEquals(" p@ss/w#rd ", DatabasePassword.read(holding(" p@ss/w#rd \r\n")));
        assertEquals("a\nb", DatabasePassword.read(holding("a\nb\n\n")));
    }

    @Test
    void isReadAgainForEachConnection() throws IOException {
        try (HikariDataSource pool = DatabaseUrl.read(URL).pool(holding("first"))) {
            HikariCredentialsProvider asked = pool.getCredentialsProvider();

            holding("second");
            assertEquals("ann", asked.getCredentials().getUsername());
            assertEquals("second", asked.getCredentials().getPassword());
            holding("");
            assertThrows(NotReady.class, asked::getCredentials);
        }
    }

    @Test
    void isGivenOneWay() throws IOException {
        String file = holding("hunter");
        DatabaseUrl twice = DatabaseUrl.read("postgres://ann:hunter@db/shop");
        NotReady refused = assertThrows(NotReady.class, () -> twice.pool(file));

        assertTrue(refused.getMessage().contains("DATABASE_URL has a password in it as well"));
        assertFalse((refused.getMessage() + refused.remedy()).contains("hunter"));
        // The pool signs in with a password only as somebody, and would have left it out.
        assertThrows(NotReady.class, () -> DatabaseUrl.read("postgres://db/shop").pool(file));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "\n", "\r\n\n"})
    void isNotNothing(String held) throws IOException {
        String file = holding(held);
        NotReady refused = assertThrows(NotReady.class, () -> DatabasePassword.read(file));

        assertTrue(refused.getMessage().contains(" is empty."), refused.getMessage());
    }

    @Test
    void isRefusedAtTheStartWhereItCannotBeRead() throws IOException {
        Path file = Files.write(folder.resolve("bytes"), new byte[] {(byte) 0xc3, 0x28});
        DatabaseUrl url = DatabaseUrl.read(URL);

        for (String unread : new String[] {file.toString(), folder.resolve("none").toString()}) {
            String said =
                    assertThrows(NotReady.class, () -> url.pool(unread), unread).getMessage();

            assertTrue(said.contains("DATABASE_PASSWORD_FILE (" + unread + ")"), said);
        }
        for (String unread : new String[] {"\0", "."}) {
            String said =
                    assertThrows(NotReady.class, () -> url.pool(unread), unread).getMessage();

            assertTrue(said.contains("DATABASE_PASSWORD_FILE (a path that"), said);
        }
    }

    /** Given where the file's name was meant, a password is not a path to repeat. */
    @Test
    void isNotRepeatedWhereItWasGivenForTheFilesName() {
        NotReady refused = assertThrows(NotReady.class, () -> DatabasePassword.read("hunter2"));
        String said = refused.getMessage() + refused.remedy();

        assertTrue(said.contains("DATABASE_PASSWORD_FILE"), said);
        assertFalse(said.contains("hunter2"), said);
    }

    @Test
    void isNotReadPastWhatAPasswordCouldBe() throws IOException {
        Path file = folder.resolve("long");
        String longest = Files.writeString(file, "a".repeat(65_536)).toString();

        assertEquals(65_536, DatabasePassword.read(longest).length());
        Files.writeString(file, "a".repeat(65_537));

        NotReady refused = assertThrows(NotReady.class, () -> DatabasePassword.read(longest));

        assertTrue(refused.getMessage().contains("more than 65536 bytes"), refused.getMessage());
    }

    /** A password may hold a dollar sign and a brace, which Spring's own reading fills in. */
    @Test
    void isReadAsItWasGivenWhateverItHolds() {
        String url = "postgres://ann:pa$" + "{x}word@db/shop";
        String file = "/run/$" + "{y}";

        assertEquals(url, GivenSettings.given(told("DATABASE_URL", url), "DATABASE_URL"));
        assertNull(GivenSettings.given(told("DATABASE_URL", url), "DATABASE_URI"));
        assertEquals(file, DatabasePassword.file(told("DATABASE_PASSWORD_FILE", file)));
        // With a database named nothing is chosen, and nothing is said of the name.
        assertEquals("", String.join(" ", settled(told("DATABASE_URL", url)).getActiveProfiles()));
    }

    /** A migration is of a database. In memory it would end as if it had been made. */
    @Test
    void migratesNothingInMemory() {
        MockEnvironment both = told();

        both.setActiveProfiles("memory", "migrate");

        NotReady refused = assertThrows(NotReady.class, () -> settled(both));

        assertTrue(refused.getMessage().contains("memory and migrate"), refused.getMessage());
    }

    @Test
    void isInNoFileWhereTheNameIsEmpty() {
        assertNull(DatabasePassword.file(told()));
        assertNull(DatabasePassword.file(told("DATABASE_PASSWORD_FILE", " \n")));
        assertEquals("/a", DatabasePassword.file(told("DATABASE_PASSWORD_FILE", "/a\n")));
    }

    @Test
    void isRefusedWhereThereIsNoDatabase() {
        MockEnvironment environment = told("DATABASE_PASSWORD_FILE", "/a");

        assertThrows(NotReady.class, () -> settled(environment));
    }

    /** In memory where no database is named, and nowhere else: not where the name is empty. */
    @Test
    void leavesTheRecordsInMemoryOnlyWhereNoDatabaseIsNamed() {
        MockEnvironment migrating = told();

        migrating.setActiveProfiles("migrate");
        assertEquals("memory", String.join(" ", settled(told()).getActiveProfiles()));
        assertEquals("", String.join(" ", settled(told("DATABASE_URL", "")).getActiveProfiles()));
        assertEquals("", String.join(" ", settled(told("DATABASE_URL", URL)).getActiveProfiles()));
        assertEquals("migrate", String.join(" ", settled(migrating).getActiveProfiles()));
    }

    @Test
    void makesTheOneMemoryEveryRepositoryIsIn() {
        assertEquals(0, new MemoryConfiguration().memory(told()).now().getNano() % 1_000_000);
    }

    /** With the memory profile set by hand, a database that is named is not the one used. */
    @Test
    void saysSoWhereADatabaseIsNamedAndNotUsed() {
        String unused = "DATABASE_URL is set and is not used";

        assertFalse(MemoryConfiguration.said(false).contains(unused));
        assertTrue(MemoryConfiguration.said(true).contains(unused));
        assertFalse(MemoryConfiguration.said(true).contains(URL));
        new MemoryConfiguration().memory(told("DATABASE_URL", URL));
    }
}
`,
  },
  {
    name: "DatabaseUrlTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;

import com.zaxxer.hikari.HikariDataSource;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.diagnostics.FailureAnalysis;

/** Which database a URL names, to the driver. */
class DatabaseUrlTest {
    @ParameterizedTest
    @CsvSource(
            delimiter = ' ',
            nullValues = "-",
            value = {
                "postgres://ann:x@db:6000/shop db:6000/shop ann x",
                "postgres://ann:x@db:65535/shop db:65535/shop ann x",
                "postgresql://ann:x@db/shop db:5432/shop ann x",
                "postgres://db/shop db:5432/shop - -",
                "postgres://ann@db/shop db:5432/shop ann -",
                "postgres://ann:x@db db:5432/ann ann x",
                "postgres://ann:x@[::1]:5433/shop [::1]:5433/shop ann x",
                // The characters that end a part of a URL, written as their codes.
                "postgres://a%40b:p%40s%2Fs%3Aw%23d%25%3F@db/shop db:5432/shop a@b p@s/s:w#d%?",
                // And a plus, which is a plus. A form's encoding would read a space.
                "postgres://ann:a+b%2Bc@db/shop db:5432/shop ann a+b+c",
                // The last @ is the one before the host.
                "postgres://ann:p@ss:w@db/shop db:5432/shop ann p@ss:w",
                "postgres://ann:caf%C3%A9@db/my%20shop%3F db:5432/my%20shop%3F ann caf\u00e9"
            })
    void namesTheServerAndWhoSignsIn(String url, String at, String user, String password) {
        DatabaseUrl read = DatabaseUrl.read(url);

        assertEquals("jdbc:postgresql://" + at, read.jdbcUrl());
        assertEquals(user, read.user());
        assertEquals(password, read.password());
        assertEquals(Map.of(), read.settings());
    }

    @Test
    void setsWhatTheUrlSets() {
        DatabaseUrl read =
                DatabaseUrl.read(
                        "postgres://ann:x@db/shop?sslmode=verify-full&sslrootcert=%2Fetc%2Fca.pem"
                                + "&application_name=a%26b&connect_timeout=3");

        assertEquals(
                Map.of(
                        "sslmode", "verify-full",
                        "sslrootcert", "/etc/ca.pem",
                        "ApplicationName", "a&b",
                        "connectTimeout", "3"),
                read.settings());

        try (HikariDataSource pool = read.pool()) {
            assertEquals("verify-full", pool.getDataSourceProperties().get("sslmode"));
            assertEquals("x", pool.getPassword());
        }
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "",
                " ",
                "hunter",
                "mysql://ann:hunter@db/shop",
                "jdbc:postgresql://db/hunter",
                "postgres://ann:hun#ter@db/shop",
                "postgres://ann:hun/ter@db/shop",
                "postgres://ann:hunter@/shop",
                "postgres://:hunter@db",
                "postgres://ann:hunter@db:x/shop",
                "postgres://ann:hunter@db:65536/shop",
                // A root certificate the driver would not look at, in a mode that takes any.
                "postgres://ann:hunter@db/shop?sslrootcert=%2Fetc%2Fca.pem",
                "postgres://ann:hunter@db/shop?sslmode=require&sslrootcert=%2Fetc%2Fca.pem",
                "postgres://ann:hunter@db/shop?sslmod=require",
                "postgres://ann:hunter@db/shop?sslmode"
            })
    void refusesWhatItCannotReadAndRepeatsNoneOfIt(String url) {
        NotReady refused = assertThrows(NotReady.class, () -> DatabaseUrl.read(url));
        FailureAnalysis said = new NotReadyAnalyzer().analyze(refused);

        assertNotNull(said);
        assertTrue(said.getDescription().startsWith("DATABASE_URL "), said.getDescription());
        assertFalse((said.getDescription() + said.getAction()).contains("hun"));
    }

    @Test
    void saysWhatToDoWhereNoneIsNamed() {
        NotReady refused = assertThrows(NotReady.class, () -> DatabaseUrl.read(null));

        assertTrue(refused.remedy().contains("without the migrate profile"));
    }

    @Test
    void keepsThePasswordOutOfItsText() {
        assertEquals(
                "jdbc:postgresql://db:5432/shop",
                DatabaseUrl.read("postgres://ann:hunter@db/shop").toString());
    }
}
`,
  },
];
