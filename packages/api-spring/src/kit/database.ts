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
 * @param own the list's own order, which it is in when none is asked for
 * @param sorts every order it can be asked for
 * @param create the step that stores a new row, and names it {@code "row"}
 * @param update the step that writes over one, or null where there is nothing to write
 * @param key the test for the row a key names
 */
public record Statements(
        String record,
        String table,
        String where,
        Ordered own,
        List<Ordered> sorts,
        String create,
        String update,
        String key) {
    /**
     * An order, and what follows a place in it.
     *
     * @param name the field it goes by, or null for the list's own
     * @param by what follows {@code order by}
     * @param after the test for the rows that follow a place, or every row where there is none
     */
    public record Ordered(String name, boolean descending, String by, String after) {
        /**
         * The order of the key, which no two rows share and which so needs nothing after it.
         *
         * @param column the key's column, quoted
         * @param held the key in a place, as the column's own type
         */
        public static Ordered ofKey(String name, boolean descending, String column, String held) {
            return new Ordered(
                    name,
                    descending,
                    column + (descending ? " desc\n" : "\n"),
                    "(:after::jsonb is null or "
                            + column
                            + (descending ? " < " : " > ")
                            + held
                            + ")\n");
        }
    }

    String list(ListOrder<?> order, String keyName) {
        Ordered asked = ordered(order, keyName);

        return "select "
                + record
                + "from "
                + table
                + (where.isEmpty() ? "\nwhere " : "\nwhere " + where + "  and ")
                + asked.after()
                + "order by "
                + asked.by()
                + "limit :limit offset :offset";
    }

    String count() {
        return "select count(*) from " + table + (where.isEmpty() ? "" : "\nwhere " + where);
    }

    String read() {
        return "select " + record + "from " + table + "\nwhere " + key;
    }

    String remove() {
        return "delete from " + table + " where " + key + " returning 1";
    }

    /** A step that writes a row, and the row it wrote. */
    String written(String step) {
        return step + "select " + record + "from \"row\"";
    }

    private Ordered ordered(ListOrder<?> order, String keyName) {
        if (order.sort() == null) {
            return own;
        }

        String name = order.by().isEmpty() ? keyName : order.by().get(0).name();

        return sorts.stream()
                .filter(each -> each.name().equals(name) && each.descending() == order.descending())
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
    public Page<R> list(ListQuery<R> query) {
        List<R> items =
                narrowed(statements.list(query.order(), resource.keyName()), query)
                        .param("limit", query.limit(), Types.BIGINT)
                        .param("offset", query.offset(), Types.BIGINT)
                        .param("after", after(query), Types.VARCHAR)
                        .query(this::record)
                        .list();
        // Of every record the list has, wherever the page starts.
        long total = narrowed(statements.count(), query).query(Long.class).single();

        return new Page<>(items, total);
    }

    @Override
    public Optional<R> read(K key) {
        return keyed(statements.read(), key).query(this::record).optional();
    }

    @Override
    public Optional<R> create(I input) {
        // One statement, and still in a transaction: a pool that a project has told not to
        // commit by itself (spring.datasource.hikari.auto-commit=false) would answer that
        // the record was made and then take it back as the connection is returned.
        return linked(
                () -> sent(client.sql(statements.written(statements.create())), input),
                resource.links()::astrayBy);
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
    public Optional<R> revise(K key, Function<R, I> change) {
        return linked(
                () ->
                        held(key, "for no key update")
                                .flatMap(current -> write(key, change.apply(current), current)),
                resource.links()::astrayBy);
    }

    /** The same, from the read to the delete, with the key locked too: it is about to go. */
    @Override
    public boolean remove(K key, Consumer<R> check) {
        return linked(
                () -> {
                    held(key, "for update").ifPresent(check);
                    return keyed(statements.remove(), key)
                            .query(Integer.class)
                            .optional()
                            .isPresent();
                },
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

    private Optional<R> held(K key, String lock) {
        return keyed(statements.read() + "\n" + lock, key).query(this::record).optional();
    }

    private Optional<R> write(K key, I input, R current) {
        return statements.update() == null
                ? Optional.of(current)
                : sent(keyed(statements.written(statements.update()), key), input);
    }

    /** A value a statement does not name is not sent: not every one reads the input. */
    private Optional<R> sent(StatementSpec statement, I input) {
        return statement
                .param("sent", Json.stored(input), Types.VARCHAR)
                .query(this::record)
                .optional();
    }

    private StatementSpec keyed(String sql, K key) {
        return client.sql(sql)
                .param(
                        "key",
                        key instanceof Long ? key : key.toString(),
                        key instanceof Long ? Types.BIGINT : Types.VARCHAR);
    }

    /** Every parameter that narrows the list, null where the query does not ask for it. */
    private StatementSpec narrowed(String sql, ListQuery<R> query) {
        StatementSpec statement = client.sql(sql);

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
    name: "DatabaseUrl",
    source: java`package %KIT%;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.zaxxer.hikari.HikariDataSource;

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
                    LOOKS_LIKE + " To try the service with no database, and lose every record when"
                            + " it stops, start it with --spring.profiles.active=memory.");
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
    name: "NotReady",
    source: java`package %KIT%;

/** Why the service cannot start, and what to do about it: each a sentence for whoever starts it. */
final class NotReady extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final String remedy;

    NotReady(String message, String remedy) {
        super(message);
        this.remedy = remedy;
    }

    String remedy() {
        return remedy;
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
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ResourceLoader;

/**
 * The database the records are in, by three profiles.
 *
 * <p>With none of them the service serves, and refuses to start on a database that is behind.
 * With {@code migrate} it brings the database up to date and ends, and serves nothing: that is
 * {@code application-migrate.properties}. With {@code memory} there is no database.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties
@Profile("!memory")
public class DatabaseConfiguration {
    private static final Log LOG = LogFactory.getLog(DatabaseConfiguration.class);

    @Bean
    @ConfigurationProperties("spring.datasource.hikari")
    HikariDataSource dataSource(Environment environment) {
        return DatabaseUrl.read(environment.getProperty("DATABASE_URL")).pool();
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
    public void pointedAt(Links.To link, String key) {
        allowBlanks("confrelid", link.foreignKey());
        run(
                "select format('insert into %s (%I) overriding system value values (%L)"
                        + " on conflict do nothing', confrelid::regclass, attname, :key)"
                        + " from pg_constraint join pg_attribute"
                        + " on attrelid = confrelid and attnum = confkey[1] where "
                        + LINK,
                Map.of("link", link.foreignKey(), "schema", schema, "key", key));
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
                        + " then '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b' else '1' end, :key)"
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
    String url() {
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

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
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

    private static final class Stored extends PostgresRepository<String, Note, Input> {
        Stored() {
            super(
                    Notes.NOTE,
                    Note.class,
                    NoteStatements.STATEMENTS,
                    DATABASE.client(),
                    DATABASE.transactions());
        }
    }

    @BeforeAll
    static void makesTheTable() {
        DATABASE.client().sql(NoteStatements.TABLE).update();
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
        Note stored = notes.create(input).orElseThrow();
        Map<String, Object> read = Json.tree(notes.read(input.slug()).orElseThrow());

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
        Note held = notes.read("a").orElseThrow();

        assertTrue(notes.create(input("a", 99)).isEmpty());
        assertEquals(held, notes.read("a").orElseThrow());
    }

    @Test
    void revisesOneRecordAndKeepsWhenItWasMade() {
        Instant made = notes.read("a").orElseThrow().createdAt();

        assertTrue(notes.revise("none", current -> input("none", 1)).isEmpty());
        assertEquals(99, notes.revise("a", current -> input("a", 99)).orElseThrow().count());
        assertEquals(made, notes.read("a").orElseThrow().createdAt());
        assertEquals(1, notes.read("b").orElseThrow().count());
    }

    @Test
    void writesNothingWhereItIsToldNotTo() {
        assertThrows(IllegalStateException.class, () -> notes.revise("a", held -> refused()));
        assertThrows(IllegalStateException.class, () -> notes.remove("a", held -> refused()));
        assertEquals(3, notes.read("a").orElseThrow().count());
        assertFalse(notes.remove("none", held -> refused()));
        assertTrue(notes.remove("a", held -> assertEquals(3, held.count())));
        assertTrue(notes.read("a").isEmpty());
    }

    /** A write that breaks another rule of the table's is a fault, and no link's. */
    @Test
    void readsNoOtherFaultAsALink() {
        DATABASE.client().sql("alter table notes add constraint few check (count < 50)").update();
        try {
            assertThrows(
                    DataIntegrityViolationException.class, () -> notes.create(input("e", 99)));
            assertNull(ForeignKeys.refusing(new IllegalStateException()));
            // And a key of a table that no schema here knows of.
            DATABASE.client().sql("create table pins (slug text references notes (slug))").update();
            DATABASE.client().sql("insert into pins values ('a')").update();
            assertThrows(
                    DataIntegrityViolationException.class, () -> notes.remove("a", held -> {}));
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
                                                                "a",
                                                                held ->
                                                                        input(
                                                                                "a",
                                                                                held.count()
                                                                                        + 1))))
                        .toList();

        each.forEach(CompletableFuture::join);
        assertEquals(43, notes.read("a").orElseThrow().count());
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
        assertEquals("b", notes.read("a").orElseThrow().parent());
        assertEquals("a", notes.read("b").orElseThrow().parent());
    }

    private boolean pointed(String slug, String parent, CyclicBarrier bothHeld) {
        return notes.revise(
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
        assertTrue(notes.revise("a", held -> under("a", "b")).isPresent());
        assertTrue(notes.revise("b", held -> under("b", "a")).isPresent());
        CountDownLatch bothHeld = new CountDownLatch(2);
        List<CompletableFuture<String>> each =
                List.of("a", "b").stream()
                        .map(
                                slug ->
                                        CompletableFuture.supplyAsync(
                                                () -> refusedWith(() -> removed(slug, bothHeld))))
                        .toList();

        each.forEach(told -> assertTrue(told.join().contains("\"referenced\"")));
        assertEquals("b", notes.read("a").orElseThrow().parent());
        assertEquals("a", notes.read("b").orElseThrow().parent());
    }

    /** Waits the first time for the other to hold its note too, and not when it is asked again. */
    private boolean removed(String slug, CountDownLatch bothHeld) {
        return notes.remove(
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

        assertEquals(0, notes.list(lists.read("slug=" + asked)).total());
        assertEquals(0, notes.list(lists.read("colour=" + asked)).total());
        assertEquals(0, notes.list(lists.read("slug.contains=" + asked)).total());
        assertThrows(Refused.class, () -> lists.read("sort=" + asked));
        assertEquals(4, notes.list(lists.read("sort=slug&after=" + cursor)).total());
        assertTrue(notes.read(text).isEmpty());
        assertFalse(notes.remove(text, held -> {}));
        assertTrue(notes.revise(text, held -> input("a", 9)).isEmpty());
        // And as the key of the note it hangs under, which is looked up and is not there.
        assertTrue(refusedWith(() -> notes.create(under("e", text))).contains("There is no note"));
        assertEquals(0, notes.list(lists.read("parent=" + asked)).total());
        assertEquals(text, notes.create(input(text, 7)).orElseThrow().slug());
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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.zaxxer.hikari.HikariDataSource;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.RegisterExtension;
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
            start(Notes.PROFILE, "migrate").close();
            start(Notes.PROFILE).close();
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

        Exception refused = assertThrows(Exception.class, () -> start(Notes.PROFILE));
        Throwable cause = NestedExceptionUtils.getMostSpecificCause(refused);

        assertTrue(cause instanceof NotReady, cause.toString());
        assertTrue(cause.getMessage().startsWith("The database is behind"), cause.getMessage());

        start(Notes.PROFILE, "migrate").close();
        try (ConfigurableApplicationContext app = start(Notes.PROFILE)) {
            HikariDataSource pool = app.getBean(HikariDataSource.class);

            assertEquals(10, pool.getMaximumPoolSize());
            assertEquals(10_000, pool.getConnectionTimeout());
        }
    }

    private static ConfigurableApplicationContext start(String... profiles) {
        return new SpringApplicationBuilder(App.class)
                .web(WebApplicationType.NONE)
                .registerShutdownHook(false)
                .profiles(profiles)
                // As arguments, which Spring reads before anything the process inherits. Given
                // as a default, the address would lose to a DATABASE_URL in the shell, and the
                // shell's is most often the database a developer runs the service on: this test
                // would have migrated that one. And as lazily as a project may ask to be
                // started, since the check is not a thing that may wait to be asked for.
                .run(
                        "--DATABASE_URL=" + DATABASE.url(),
                        "--spring.main.lazy-initialization=true");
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

        assertTrue(refused.remedy().contains("--spring.profiles.active=memory"));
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
