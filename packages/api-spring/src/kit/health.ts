import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * Whether the service is up and whether it may be sent requests, and how it stops: what a
 * container, a cluster or a load balancer goes by.
 *
 * Two addresses, where the TypeScript and the Rust service have the first alone. Each of theirs
 * answers `{"ok":true}` at `/health` and asks no database, and so does this one. The second is
 * this service's own: a cluster asks it before it sends a request here.
 *
 * Spring Boot's Actuator answers both and is not used. It is one more dependency, with more
 * addresses than these two to close.
 */

/** Where the service says whether it may be sent requests. `/health` itself is `HEALTH_PATH`. */
export const READY_PATH = "/health/ready";

export const HEALTH_FILES: readonly KitFile[] = [
  {
    name: "Ready",
    source: java`package %KIT%;

/**
 * Something this service cannot answer requests without. Every bean of this kind is asked each
 * time readiness is ({@link Health}), and the service is ready where all of them are. A project
 * adds one for what else it leans on.
 *
 * <p>It says why in the log and not in the answer, which anybody may read. And it says so soon:
 * whoever asks gives up after a few seconds.
 */
@FunctionalInterface
public interface Ready {
    boolean isReady();
}
`,
  },
  {
    name: "Health",
    source: java`package %KIT%;

import java.util.Map;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The health check, which is two questions.
 *
 * <p>{@code /health} is whether the process is up (liveness). It asks nothing of anything else:
 * whoever gets no answer starts the service again, and that mends no database.
 *
 * <p>{@code /health/ready} is whether to send the service requests (readiness). It is 503 while
 * the database does not answer, and from the moment the service is told to stop.
 *
 * <p>Both are open to anyone, however callers are identified: what asks is a machine with nothing
 * to show. So neither goes through {@link Intake}. Nobody is asked who they are, nothing is put on
 * record, and the answer is yes or no. What is wrong is in the log.
 */
@RestController
public class Health {
    public static final String PATH = %HEALTH%;
    public static final String READY = %READY%;

    private final ObjectProvider<Ready> needed;

    public Health(ObjectProvider<Ready> needed) {
        this.needed = needed;
    }

    @GetMapping(PATH)
    ResponseEntity<byte[]> live() {
        return answer(true);
    }

    @GetMapping(READY)
    ResponseEntity<byte[]> ready() {
        return answer(needed.stream().allMatch(Ready::isReady));
    }

    /** For this moment alone: nothing on the way may keep it for a later one. */
    private static ResponseEntity<byte[]> answer(boolean ok) {
        return new Answer(ok ? 200 : 503, Map.of("ok", ok), Map.of("Cache-Control", "no-store"))
                .response(null);
    }
}
`,
  },
  {
    name: "Leaving",
    source: java`package %KIT%;

import java.time.Duration;

import org.apache.commons.logging.Log;
import org.apache.commons.logging.LogFactory;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ApplicationListener;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.core.Ordered;

/**
 * The first step of a stop (graceful shutdown), which is to go on answering for a while.
 *
 * <p>Whatever sends requests here, a cluster's Service or a load balancer, is told that this
 * service is leaving at the moment the service itself is, and goes on sending until that has got
 * round. {@code DRAIN_SECONDS} is how long the service answers them all before it stops listening.
 * Meanwhile it says it is not ready, and asks each client to close the connection its request came
 * on, so that the next one goes to a service that is staying.
 *
 * <p>The rest is Spring's, in this order: nothing more is listened for, the requests in flight are
 * answered ({@code server.shutdown=graceful}) for as long as {@code
 * spring.lifecycle.timeout-per-shutdown-phase} says, and then the connections to the database are
 * closed.
 */
final class Leaving implements ApplicationListener<ContextClosedEvent>, Ordered, Ready {
    private static final Log LOG = LogFactory.getLog(Leaving.class);

    static final String SETTING = "DRAIN_SECONDS";

    /** An hour. More than that is most often a number of milliseconds. */
    private static final int LONGEST = 3600;

    private final Duration drain;
    private volatile boolean begun;

    private Leaving(Duration drain) {
        this.drain = drain;
    }

    /** As the setting says. One that is there and empty is one nobody set, which is 0. */
    static Leaving after(String setting) {
        String given = setting == null ? "" : setting.strip();

        if (!given.matches("[0-9]{0,9}") || (!given.isEmpty() && seconds(given) > LONGEST)) {
            throw new NotReady(
                    SETTING + " is not a whole number of seconds from 0 to " + LONGEST + ".",
                    "It is how long to go on answering after being told to stop. Unset, it is 0,"
                            + " which is to stop at once.");
        }
        return new Leaving(Duration.ofSeconds(given.isEmpty() ? 0 : seconds(given)));
    }

    private static int seconds(String digits) {
        return Integer.parseInt(digits);
    }

    boolean hasBegun() {
        return begun;
    }

    @Override
    public boolean isReady() {
        return !begun;
    }

    /** Spring waits for this before it stops anything. A migration has nobody to answer. */
    @Override
    public void onApplicationEvent(ContextClosedEvent closed) {
        if (!(closed.getApplicationContext() instanceof WebServerApplicationContext)) {
            return;
        }
        begun = true;
        if (drain.isZero()) {
            return;
        }
        LOG.info("Told to stop. Answering for " + drain.toSeconds() + " more seconds first.");
        try {
            Thread.sleep(drain.toMillis());
        } catch (InterruptedException hurried) {
            Thread.currentThread().interrupt();
        }
    }

    /** Before whatever else hears of the stop, which may be something a request needs. */
    @Override
    public int getOrder() {
        return HIGHEST_PRECEDENCE;
    }

    /** On the thread that stops the service, or nothing would wait for it. */
    @Override
    public boolean supportsAsyncExecution() {
        return false;
    }
}
`,
  },
  {
    name: "HealthTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.ResponseEntity;

/** What the health check answers, by what the service needs and has. */
class HealthTest {
    @Test
    void isReadyWhereNothingIsNeeded() {
        assertEquals("200 {\"ok\":true}", said(needing().ready()));
    }

    @Test
    void isReadyOnlyWhereAllThatIsNeededIs() {
        assertEquals("200 {\"ok\":true}", said(needing(true, true).ready()));
        assertEquals("503 {\"ok\":false}", said(needing(true, false).ready()));
    }

    /** Started again for a database that is away, it would be one more thing that is away. */
    @Test
    void isUpWhateverIsAway() {
        assertEquals("200 {\"ok\":true}", said(needing(false).live()));
    }

    private static Health needing(boolean... there) {
        StaticListableBeanFactory beans = new StaticListableBeanFactory();

        for (int at = 0; at < there.length; at++) {
            boolean ready = there[at];

            beans.addBean("needed" + at, (Ready) () -> ready);
        }
        return new Health(beans.getBeanProvider(Ready.class));
    }

    private static String said(ResponseEntity<byte[]> answer) {
        assertEquals("no-store", answer.getHeaders().getFirst("Cache-Control"));
        return answer.getStatusCode().value()
                + " "
                + new String(answer.getBody(), StandardCharsets.UTF_8);
    }
}
`,
  },
  {
    name: "LeavingTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** How the service stops, with the project's own settings, asked over connections. */
@Timeout(60)
class LeavingTest {
    @Profile(Notes.PROFILE)
    @Configuration
    @EnableAutoConfiguration
    @Import({KitConfiguration.class, Slow.class, Kept.class})
    static class App {}

    /** In place of the connections to a database: what has to be there until the last answer. */
    @Profile(Notes.PROFILE)
    static class Kept implements DisposableBean {
        private volatile boolean closed;

        @Override
        public void destroy() {
            closed = true;
        }
    }

    /** A route that answers when it is let to, and says whether what it needs was still there. */
    @RestController
    @Profile(Notes.PROFILE)
    static class Slow {
        private final Kept kept;
        private final CountDownLatch asked = new CountDownLatch(1);
        private final CountDownLatch let = new CountDownLatch(1);

        Slow(Kept kept) {
            this.kept = kept;
        }

        @GetMapping("/slow")
        String slow() throws InterruptedException {
            asked.countDown();
            let.await();
            return kept.closed ? "too late" : "in time";
        }
    }

    /** One in flight is answered, nothing new is taken, and only then is anything closed. */
    @Test
    void answersWhatIsInFlight() throws Exception {
        ConfigurableApplicationContext app = started("--DRAIN_SECONDS=");
        int port = portOf(app);
        Slow slow = app.getBean(Slow.class);
        CompletableFuture<String> answer = later(() -> ask(port, "/slow"));

        assertTrue(slow.asked.await(20, TimeUnit.SECONDS));

        CompletableFuture<Void> stopped = CompletableFuture.runAsync(app::close);

        until(() -> !listens(port));
        assertFalse(stopped.isDone());
        slow.let.countDown();
        assertTrue(answer.get().startsWith("HTTP/1.1 200"), answer.get());
        assertTrue(answer.get().endsWith("in time"), answer.get());
        stopped.get();
    }

    /** One that never ends does not keep the service from stopping. */
    @Test
    void stopsWithoutWhatNeverEnds() throws Exception {
        ConfigurableApplicationContext app =
                started("--spring.lifecycle.timeout-per-shutdown-phase=200ms");
        int port = portOf(app);
        Slow slow = app.getBean(Slow.class);
        CompletableFuture<String> answer = later(() -> ask(port, "/slow"));

        assertTrue(slow.asked.await(20, TimeUnit.SECONDS));
        CompletableFuture.runAsync(app::close).get(20, TimeUnit.SECONDS);
        assertFalse(app.isActive());
        slow.let.countDown();
        answer.handle((said, lost) -> said).get();
    }

    @Test
    void goesOnAnsweringForAsLongAsItIsToldTo() throws Exception {
        ConfigurableApplicationContext app = started("--DRAIN_SECONDS=2");
        int port = portOf(app);

        assertTrue(ask(port, Health.READY).startsWith("HTTP/1.1 200"));
        assertFalse(closes(ask(port, Health.PATH)));

        long since = System.nanoTime();
        CompletableFuture<Void> stopping = CompletableFuture.runAsync(app::close);

        until(() -> quietly(port, Health.READY).startsWith("HTTP/1.1 503"));

        String live = ask(port, Health.PATH);

        assertTrue(live.startsWith("HTTP/1.1 200"), live);
        assertTrue(closes(live), live);
        assertTrue(closes(ask(port, "/nowhere")));
        stopping.get();
        assertTrue(Duration.ofNanos(System.nanoTime() - since).toMillis() >= 2000);
        assertFalse(listens(port));
    }

    @ParameterizedTest
    @ValueSource(strings = {"soon", "-1", "1.5", "5s", "3601", "5000", "99999999999"})
    void doesNotTakeWhatIsNoNumberOfSeconds(String setting) {
        String said =
                assertThrows(NotReady.class, () -> Leaving.after(setting)).getMessage();

        assertTrue(said.startsWith("DRAIN_SECONDS is not"), said);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "0", " 15 ", "3600"})
    void takesAnyOther(String setting) {
        assertTrue(Leaving.after(setting).isReady());
        assertTrue(Leaving.after(null).isReady());
    }

    private static ConfigurableApplicationContext started(String setting) {
        return new SpringApplicationBuilder(App.class)
                .registerShutdownHook(false)
                .profiles(%STARTED%)
                .run("--server.port=0", setting);
    }

    private static int portOf(ConfigurableApplicationContext app) {
        return ((WebServerApplicationContext) app).getWebServer().getPort();
    }

    private interface Asking {
        String answer() throws IOException;
    }

    private static CompletableFuture<String> later(Asking asking) {
        CompletableFuture<String> answer = new CompletableFuture<>();
        Thread asker =
                new Thread(
                        () -> {
                            try {
                                answer.complete(asking.answer());
                            } catch (IOException lost) {
                                answer.completeExceptionally(lost);
                            }
                        });

        asker.setDaemon(true);
        asker.start();
        return answer;
    }

    private static boolean closes(String answer) {
        return answer.contains("\r\nConnection: close\r\n");
    }

    /** With no more of the head than HTTP asks for: the connection is the client's to keep. */
    private static String ask(int port, String path) throws IOException {
        try (Socket socket = new Socket("127.0.0.1", port)) {
            socket.setSoTimeout(30_000);
            socket.getOutputStream()
                    .write(
                            ("GET " + path + " HTTP/1.1\r\nHost: localhost\r\n\r\n")
                                    .getBytes(StandardCharsets.ISO_8859_1));
            return read(socket);
        }
    }

    /** As far as the body its length names, since the connection may stay open after it. */
    private static String read(Socket socket) throws IOException {
        StringBuilder read = new StringBuilder();

        while (!isWhole(read.toString())) {
            int next = socket.getInputStream().read();

            if (next < 0) {
                throw new IOException("The connection was closed after: " + read);
            }
            read.append((char) next);
        }
        return read.toString();
    }

    private static boolean isWhole(String read) {
        int head = read.indexOf("\r\n\r\n");
        String[] length = read.split("\r\nContent-Length: ", 2);

        return head >= 0
                && length.length == 2
                && read.length() - head - 4
                        >= Integer.parseInt(length[1].substring(0, length[1].indexOf('\r')));
    }

    private static String quietly(int port, String path) {
        try {
            return ask(port, path);
        } catch (IOException refused) {
            return "";
        }
    }

    private static boolean listens(int port) {
        try (Socket socket = new Socket("127.0.0.1", port)) {
            return socket.isConnected();
        } catch (IOException refused) {
            return false;
        }
    }

    private static void until(BooleanSupplier come) throws InterruptedException {
        for (int tries = 0; !come.getAsBoolean(); tries++) {
            assertTrue(tries < 400, "It was waited for, and did not come about.");
            Thread.sleep(25);
        }
    }
}
`,
  },
];

/** What a service with a database has besides. */
export const DATABASE_HEALTH_FILES: readonly KitFile[] = [
  {
    name: "DatabaseReady",
    source: java`package %KIT%;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.LongSupplier;

import com.zaxxer.hikari.HikariDataSource;

import org.apache.commons.logging.Log;
import org.apache.commons.logging.LogFactory;

/**
 * Whether the database answers this service, signed in as it signs in for a request.
 *
 * <p>It is asked over a connection that is kept for this alone. Through the pool the requests
 * share, a service whose ten connections are all at work would be taken for one without a
 * database: it would be sent no more requests, the others would be given its share, and be taken
 * for the same.
 *
 * <p>Anybody may ask, so asking is cheap. One question at a time reaches the database, and its
 * answer is kept for a second. A database that does not answer is given up on after a few seconds,
 * and only the one question waits for that: whoever asks meanwhile is told the last answer at
 * once. Kept waiting behind it, a few hundred who asked together would have held every thread the
 * server answers with, and the question whether it is up ({@code /health}) would have waited
 * behind them.
 *
 * <p>The log says when the database goes away and when it is back, once each and not at every
 * question. This class says why by the code the database gave, never in its words, which can name
 * the user and the host: see {@link Migrations#why}. The pool under it does use them, in a
 * warning of its own about once a minute while the database is away.
 */
final class DatabaseReady implements Ready, AutoCloseable {
    private static final Log LOG = LogFactory.getLog(DatabaseReady.class);

    private static final long KEPT = TimeUnit.SECONDS.toNanos(1);

    private final HikariDataSource source;
    private final LongSupplier clock;

    /** Held by the one who is asking the database. Nobody waits for it. */
    private final ReentrantLock asking = new ReentrantLock();

    /** The last answer. The service does not start without a database. */
    private volatile boolean answered = true;

    /** When that was had. Read and written with {@code asking} held. */
    private Long at;

    DatabaseReady(HikariDataSource source, LongSupplier clock) {
        this.source = source;
        this.clock = clock;
    }

    /** Asks over a pool of one, which is made here and closed with this. */
    static DatabaseReady over(HikariDataSource pool) {
        pool.setPoolName("health");
        pool.setMaximumPoolSize(1);
        // Each of these bounds one way a database has of not answering: nothing is there, what
        // is there says nothing, and what was there has gone without a word.
        pool.setConnectionTimeout(2000);
        pool.setValidationTimeout(1000);
        pool.addDataSourceProperty("connectTimeout", "2");
        pool.addDataSourceProperty("socketTimeout", "2");
        // Whatever the first question finds is its answer, and not a failure to make the pool.
        pool.setInitializationFailTimeout(-1);
        return new DatabaseReady(pool, System::nanoTime);
    }

    @Override
    public boolean isReady() {
        if (asking.tryLock()) {
            try {
                ask();
            } finally {
                asking.unlock();
            }
        }
        return answered;
    }

    /** What it asks over, which is told what the requests' pool is told. */
    HikariDataSource source() {
        return source;
    }

    /** Asks where the last answer is a second old. With {@code asking} held. */
    private void ask() {
        if (at == null || clock.getAsLong() - at >= KEPT) {
            String why = why();

            if (why != null && answered) {
                LOG.warn("The database does not answer, and this service is not ready: " + why);
            }
            if (why == null && !answered) {
                LOG.info("The database answers again, and this service is ready.");
            }
            answered = why == null;
            at = clock.getAsLong();
        }
    }

    /** Why it did not answer, or null where it did. */
    private String why() {
        try (Connection connection = source.getConnection();
                Statement statement = connection.createStatement()) {
            statement.execute("select 1");
            return null;
        } catch (SQLException unanswered) {
            return Migrations.why(unanswered.getSQLState());
        }
    }

    @Override
    public void close() {
        source.close();
    }
}
`,
  },
  {
    name: "DatabaseReadyTest",
    test: true,
    source: java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import com.zaxxer.hikari.HikariDataSource;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.boot.logging.LogLevel;
import org.springframework.boot.logging.LoggingSystem;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** What is said of a database that is there, that is not, and that goes away and comes back. */
@ExtendWith(OutputCaptureExtension.class)
class DatabaseReadyTest {
    private static final String SAID = "this service is not ready";

    /** Where nobody listens. The log says so once, and nothing of where or as whom. */
    @Test
    void isNotReadyWithNoDatabase(CapturedOutput output) {
        DatabaseUrl nowhere = DatabaseUrl.read("postgres://ann:hush-hush@127.0.0.1:1/ledger");

        try (DatabaseReady database = DatabaseReady.over(nowhere.pool())) {
            assertFalse(database.isReady());
        }
        assertTrue(output.getAll().contains(SAID), output.getAll());
        assertTrue(output.getAll().contains("could not be reached"), output.getAll());
        assertFalse(output.getAll().contains("hush-hush"), output.getAll());
        for (String secret : new String[] {"ann", "hush-hush", "127.0.0.1", "ledger"}) {
            assertFalse(saidOfIt(output).contains(secret), saidOfIt(output));
        }
    }

    /** The database is asked once a second at the most, and each change is said once. */
    @Test
    void asksOnceASecondAndSaysEachChangeOnce(CapturedOutput output) {
        AtomicInteger asked = new AtomicInteger();
        AtomicLong now = new AtomicLong();
        AtomicBoolean away = new AtomicBoolean();
        HikariDataSource source =
                new HikariDataSource() {
                    @Override
                    public Connection getConnection() throws SQLException {
                        asked.incrementAndGet();
                        if (away.get()) {
                            throw new SQLException("ann at ledger", "08006");
                        }
                        return answering(Connection.class);
                    }
                };
        DatabaseReady database = new DatabaseReady(source, now::get);

        // That it is back is said as information. A service started before this test may have
        // asked for warnings alone, as a project may, and the log is left as it asked.
        LoggingSystem.get(getClass().getClassLoader())
                .setLogLevel(DatabaseReady.class.getName(), LogLevel.INFO);
        assertTrue(database.isReady());
        away.set(true);
        now.addAndGet(TimeUnit.MILLISECONDS.toNanos(999));
        assertTrue(database.isReady());
        assertEquals(1, asked.get());
        for (int times = 0; times < 3; times++) {
            now.addAndGet(TimeUnit.SECONDS.toNanos(1));
            assertFalse(database.isReady());
        }
        assertEquals(4, asked.get());
        assertEquals(2, output.getAll().split(SAID, -1).length);
        assertFalse(output.getAll().contains("ann at ledger"));

        away.set(false);
        now.addAndGet(TimeUnit.SECONDS.toNanos(1));
        assertTrue(database.isReady());
        assertTrue(output.getAll().contains("The database answers again"));
        database.close();
        assertTrue(source.isClosed());
    }

    /**
     * A database that takes a question and says nothing keeps one waiting, and not everybody.
     * Anybody may ask this, and the server has so many threads to answer with.
     */
    @Test
    void keepsNobodyWaitingBehindAQuestionThatHangs() throws InterruptedException {
        CountDownLatch asked = new CountDownLatch(1);
        CountDownLatch answer = new CountDownLatch(1);
        HikariDataSource source =
                new HikariDataSource() {
                    @Override
                    public Connection getConnection() throws SQLException {
                        asked.countDown();
                        try {
                            answer.await();
                        } catch (InterruptedException hurried) {
                            Thread.currentThread().interrupt();
                        }
                        throw new SQLException("ann at ledger", "08006");
                    }
                };
        DatabaseReady database = new DatabaseReady(source, System::nanoTime);
        Thread first = new Thread(database::isReady);
        AtomicBoolean told = new AtomicBoolean();

        first.start();
        assertTrue(asked.await(5, TimeUnit.SECONDS));
        try {
            assertTimeoutPreemptively(
                    Duration.ofSeconds(2),
                    () -> {
                        told.set(database.isReady());
                    });
        } finally {
            answer.countDown();
            first.join(5000);
        }
        // The last answer there was, while the question hung, and then the question's own.
        assertTrue(told.get());
        assertFalse(database.isReady());
        database.close();
    }

    @Nested
    @EnabledIfEnvironmentVariable(named = TestDatabase.NAMED_BY, matches = ".+")
    class WithADatabase {
        @RegisterExtension static final TestDatabase DATABASE = new TestDatabase();

        @Test
        void isReady() {
            try (DatabaseReady database =
                    DatabaseReady.over(DatabaseUrl.read(DATABASE.url()).pool())) {
                assertTrue(database.isReady());
            }
        }
    }

    /** A connection that takes every statement, or such a statement. */
    private static <T> T answering(Class<T> kind) {
        return kind.cast(
                Proxy.newProxyInstance(
                        kind.getClassLoader(),
                        new Class<?>[] {kind},
                        (made, method, given) -> {
                            if (method.getReturnType() == Statement.class) {
                                return answering(Statement.class);
                            }
                            return method.getReturnType() == boolean.class ? true : null;
                        }));
    }

    /** What this class said, and not what the pool under it did. */
    private static String saidOfIt(CapturedOutput output) {
        return String.join(
                "\n", output.getAll().lines().filter(line -> line.contains(SAID)).toList());
    }
}
`,
  },
];
