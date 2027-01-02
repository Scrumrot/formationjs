import type { GeneratedFile } from "@formationjs/core";
import type { Grant, Resource } from "@formationjs/resource";
import { exampleOf, rolesNamed } from "@formationjs/resource";
import type { GraphSchema } from "@formationjs/server-kit";
import { pointingFields } from "@formationjs/server-kit";

import type { SpringGraphServed } from "./graph.js";
import { guardOf } from "./guarded.js";
import { javaString } from "./java.js";
import { java } from "./kit/file.js";
import { KIT_FOLDER } from "./kit/index.js";
import { namesFor } from "./model.js";
import { testFolderOf } from "./packages.js";

/**
 * The test of where GraphQL is mounted: the whole service, started as it is
 * served, asked over GraphQL and over a route for the same thing.
 *
 * The kit's own tests hold what answers a query, and hold none of this. They
 * hand it their own way to find a caller and their own place for entries, so
 * an endpoint that was handed neither by the service passes every one of them.
 * Here the two are the service's, and the same for both ways in.
 *
 * What is expected is what the route answers, and not a second telling of the
 * rules. Who may create a record is told all the same, from the grants the
 * routes were generated with: two ways in that were wrong in one way agree.
 *
 * It is generated, and no file of a template, because what it asks is a
 * project's own resources, and because a project that turns GraphQL on in its
 * config is then held by it as one created with it is.
 *
 * Of a subgraph it asks what a gateway does besides: the schema, as nobody, and
 * each record by its key, beside the route that reads the same one. A graph's has
 * none of that.
 */

const HEAD = java`
/**
 * GraphQL as the service serves it: through its own listener, asked beside the routes that ask the
 * same. Both go through one {@code Intake}, so who is calling, who may do what and what is put on
 * record have to come out the same, whichever way a request came in.
 *
 * <p>Who is calling is what a header says here, and an entry is kept in a list. So no identity
 * provider is needed, and the project's own way to ask one is not what is tested.
 */
class GraphqlTest {
    private static final String GRAPHQL = "/graphql";

    /** Says who sent a request. Only the service this test starts believes it. */
    private static final String AS = "X-Asked-As";

    private static final String NOBODY = "";
    private static final String SOMEBODY = "somebody";
    private static final String EVERYBODY = "somebody-with-every-role";

    /** Every role a rule of the service names. */
    private static final String[] ROLES = {%ROLES%};

    /** A query that needs no record. */
    private static final String TYPE = asking("{ __typename }", Map.of());

    private static final List<AuditEntry> RECORD = new CopyOnWriteArrayList<>();
    private static final HttpClient CLIENT =
            HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();

    private static ConfigurableApplicationContext app;

    @BeforeAll
    static void start() {
        app =
                new SpringApplicationBuilder(Application.class)
                        .registerShutdownHook(false)
                        .initializers(context -> askedHere((GenericApplicationContext) context))
                        .run(
                                "--server.port=0",
                                "--DATABASE_PASSWORD_FILE=",
                                "--spring.profiles.active=memory",
                                // How long a body may take to arrive, for the test that waits.
                                "--server.tomcat.connection-timeout=2s",
                                "--server.tomcat.keep-alive-timeout=60s");
    }

    @AfterAll
    static void stop() {
        app.close();
    }

    /** One intake in place of the service's own, for whatever takes one: the routes and GraphQL. */
    private static void askedHere(GenericApplicationContext context) {
        context.registerBean(
                "askedHere",
                Intake.class,
                () -> new Intake(GraphqlTest::caller, RECORD::add),
                bean -> bean.setPrimary(true));
    }

    private static Caller caller(Headers headers) {
        String as = headers.once(AS);

        if (as == null || as.equals(NOBODY)) {
            return Caller.NOBODY;
        }
        return Caller.of(as, as.equals(EVERYBODY) ? ROLES : new String[0]);
    }

    @Test
    void answersAPost() throws Exception {
        HttpResponse<String> answer = send("POST", GRAPHQL, NOBODY, TYPE);

        assertEquals(200, answer.statusCode());
        assertEquals("{\"data\":{\"__typename\":\"Query\"}}", answer.body());
        assertEquals(List.of(), recorded());
    }

    @ParameterizedTest
    @ValueSource(strings = {"GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS"})
    void answersNoOtherMethod(String method) throws Exception {
        assertEquals(404, send(method, GRAPHQL, EVERYBODY, TYPE).statusCode());
    }

    /** As no route is found at an address written in another way than its own. */
    @ParameterizedTest
    @ValueSource(strings = {"/graphql;x=1", "/%67raphql", "/graphql/", "//graphql"})
    void isAtNoOtherAddress(String address) throws Exception {
        assertEquals(404, send("POST", address, EVERYBODY, TYPE).statusCode());
    }

    @Test
    void readsABodyNoFurtherThanARouteDoes() throws Exception {
        String padded = TYPE + " ".repeat(102_400);

        assertEquals(413, send("POST", GRAPHQL, EVERYBODY, padded).statusCode());
        assertEquals(
                415,
                send("POST", GRAPHQL, EVERYBODY, TYPE, "Content-Type", "text/plain").statusCode());

        // And one that does not say how long it is, which is sent in pieces: nothing is to go
        // by the length a request states.
        byte[] bytes = padded.getBytes(StandardCharsets.UTF_8);
        HttpRequest pieces =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port() + GRAPHQL))
                        .timeout(Duration.ofSeconds(60))
                        .header("Content-Type", "application/json")
                        .header(AS, EVERYBODY)
                        .POST(BodyPublishers.ofInputStream(() -> new ByteArrayInputStream(bytes)))
                        .build();

        assertEquals(413, CLIENT.send(pieces, BodyHandlers.ofString()).statusCode());
    }

    @Test
    void waitsForABodyNoLongerThanARouteDoes() throws Exception {
        try (Socket socket = new Socket("127.0.0.1", port())) {
            socket.setSoTimeout(30_000);
            socket.getOutputStream()
                    .write(
                            ("POST /graphql HTTP/1.1\r\nHost: 127.0.0.1\r\n"
                                            + "Content-Type: application/json\r\n"
                                            + "Content-Length: 1000\r\n\r\n{\"query\":")
                                    .getBytes(StandardCharsets.UTF_8));

            String first =
                    new BufferedReader(
                                    new InputStreamReader(
                                            socket.getInputStream(), StandardCharsets.UTF_8))
                            .readLine();

            assertTrue(first.startsWith("HTTP/1.1 408"), first);
        }
    }

    /**
     * What a browser sends for a page of another site is refused here where the service refuses it
     * anywhere, in the same words: whatever refuses it stands in front of every address.
     */
    @Test
    void isRefusedToAnotherSiteAsAnyAddressIs() throws Exception {
        String[] site = {"Sec-Fetch-Site", "cross-site"};
        HttpResponse<String> anywhere = send("POST", "/nowhere", EVERYBODY, TYPE, site);
        HttpResponse<String> here = send("POST", GRAPHQL, EVERYBODY, TYPE, site);

        if (anywhere.statusCode() == 403) {
            assertEquals(403, here.statusCode());
            assertEquals(anywhere.body(), here.body());
        } else {
            assertEquals(200, here.statusCode());
        }
    }
`;

/** What is asked of the resources, in a project that has one GraphQL can make and count. */
const ASKING = java`
    /**
     * A resource a record can be made of, and how: by the example its own test sends.
     *
     * @param isSeen whether everybody who may list them sees every one
     * @param creates what a create is answered for nobody, for somebody with no role, and for
     *     somebody with every one. 0 is whatever its route answers: the example points at a record
     *     there is none of, or whose it may be is a rule about the record itself%ENTITYTOLD%
     */
    private record Asked(
            String slug,
            String folder,
            String input,
            String create,
            String key,
            String list,
            boolean isSeen,
            List<Integer> creates%ENTITYPART%) {
        @Override
        public String toString() {
            return slug;
        }
    }

    private static List<Asked> asked() {
        return List.of(%ASKED%);
    }

    /** The same create and the same list, for each caller, over GraphQL and then by the route. */
    @ParameterizedTest
    @MethodSource("asked")
    void answersAsTheRoutesDo(Asked asked) throws Exception {
        List<String> callers = List.of(NOBODY, SOMEBODY, EVERYBODY);
        Object record = example(asked);
        String create =
                asking(
                        "mutation ($input: "
                                + asked.input()
                                + "!) { made: "
                                + asked.create()
                                + "(input: $input) { "
                                + asked.key()
                                + " } }",
                        Map.of("input", record));
        boolean isMade = false;

        for (String caller : callers) {
            String who = caller.equals(NOBODY) ? "nobody" : caller;
            int expected = asked.creates().get(callers.indexOf(caller));

            counted(asked, caller);

            Integer before = counted(asked, EVERYBODY);
            HttpResponse<String> made = send("POST", GRAPHQL, caller, create);
            Map<String, Object> entry = only(recorded());
            Integer after = counted(asked, EVERYBODY);
            HttpResponse<String> route =
                    send("POST", "/" + asked.slug(), caller, Json.text(record));
            Map<String, Object> routes = only(recorded());
            Object status = entry.get("status");

            // A second of the same may be refused, where its key is the sender's to choose.
            if (expected != 0 && !(expected == 201 && isMade)) {
                assertEquals(expected, status, who);
            }
            if (status.equals(201)) {
                isMade = true;
                assertNull(refusal(made), who);
                assertNotNull(entry.remove("key"), who);
                if (asked.isSeen() && before != null) {
                    assertEquals(before + 1, after, who);
                }
                assertTrue(List.of(201, 409).contains(route.statusCode()), who);
            } else {
                assertEquals(route.statusCode(), status, who);
                assertEquals(Json.parse(route.body()), refusal(made), who);
                assertEquals(challenge(route), challenge(made), who);
                assertEquals(before, after, who);
            }
            if (status.equals(route.statusCode())) {
                if (status.equals(201)) {
                    routes.remove("key");
                }
                assertEquals(routes, entry, who);
            }
        }
    }

    /**
     * How many records a caller is told there are, by the route and by GraphQL: the same, and put
     * on record alike. Null for one who may not ask, who is refused alike.
     */
    private static Integer counted(Asked asked, String caller) throws Exception {
        recorded();

        HttpResponse<String> route = send("GET", "/" + asked.slug(), caller, null);
        List<Map<String, Object>> routes = recorded();
        HttpResponse<String> found =
                send(
                        "POST",
                        GRAPHQL,
                        caller,
                        asking("{ found: " + asked.list() + " { total } }", Map.of()));

        assertEquals(routes, recorded());
        if (route.statusCode() != 200) {
            assertEquals(Json.parse(route.body()), refusal(found));
            assertEquals(challenge(route), challenge(found));
            return null;
        }

        Number total = (Number) ((Map<?, ?>) Json.parse(route.body())).get("total");
        Map<?, ?> data = (Map<?, ?>) ((Map<?, ?>) Json.parse(found.body())).get("data");

        assertEquals(total, ((Map<?, ?>) data.get("found")).get("total"));
        return total.intValue();
    }

    /** What the one field of a request was refused with, which is its handler's own body. */
    private static Object refusal(HttpResponse<String> answer) {
        List<?> errors = (List<?>) ((Map<?, ?>) Json.parse(answer.body())).get("errors");

        return errors == null ? null : ((Map<?, ?>) errors.get(0)).get("extensions");
    }

    private static String challenge(HttpResponse<String> answer) {
        return answer.headers().firstValue("WWW-Authenticate").orElse(null);
    }

    private static Map<String, Object> only(List<Map<String, Object>> entries) {
        assertEquals(1, entries.size(), entries.toString());
        return entries.get(0);
    }

    private static Object example(Asked asked) throws IOException {
        try (InputStream file =
                GraphqlTest.class.getResourceAsStream("/" + asked.folder() + "/example.json")) {
            String text = new String(file.readAllBytes(), StandardCharsets.UTF_8);

            return ((Map<?, ?>) Json.parse(text)).get("create");
        }
    }
`;

/** What a gateway asks of any subgraph, whatever its resources are. */
const ASKED_BY_A_GATEWAY = java`
    /** Whoever asks: a gateway has to have it before it has a caller. Under its own name alone. */
    @Test
    void answersItsSchemaToAnybody() throws Exception {
        String sdl;

        try (InputStream file = GraphqlTest.class.getResourceAsStream("/schema.graphqls")) {
            sdl = new String(file.readAllBytes(), StandardCharsets.UTF_8);
        }

        HttpResponse<String> answer =
                send("POST", GRAPHQL, NOBODY, asking("{ _service { sdl } }", Map.of()));

        assertEquals(200, answer.statusCode());
        assertEquals(
                Map.of("data", Map.of("_service", Map.of("sdl", sdl))), Json.parse(answer.body()));
        assertEquals(
                422,
                send("POST", GRAPHQL, NOBODY, asking("{ s: _service { sdl } }", Map.of()))
                        .statusCode());
        assertEquals(List.of(), recorded());
    }
`;

/** What it asks of the records, in a project that has one GraphQL can make and read. */
const ENTITIES = java`
    private static List<Asked> entities() {
        return asked().stream().filter(each -> !each.entity().isEmpty()).toList();
    }

    /** The representations of a request, as a gateway sends them. */
    private static String represented(Asked asked, Object key, int times) {
        return asking(
                "query ($r: [_Any!]!) { _entities(representations: $r) { __typename ... on "
                        + asked.entity()
                        + " { "
                        + asked.key()
                        + " } } }",
                Map.of(
                        "r",
                        Collections.nCopies(
                                times, Map.of("__typename", asked.entity(), asked.key(), key))));
    }

    /** One record by its key, for each caller, from a gateway and then by the route. */
    @ParameterizedTest
    @MethodSource("entities")
    void answersAGatewayAsTheRouteDoes(Asked asked) throws Exception {
        Object record = example(asked);
        HttpResponse<String> made =
                send("POST", "/" + asked.slug(), EVERYBODY, Json.text(record));
        // Made here, or there already where its key is the sender's to choose. Where the example
        // cannot be made at all it is one there is none of that is asked for.
        Map<?, ?> there = (Map<?, ?>) (made.statusCode() == 201 ? Json.parse(made.body()) : record);
        Object key = there.containsKey(asked.key()) ? there.get(asked.key()) : "none";
        // A number as it is sent, and not as Java writes one.
        String written = key instanceof String text ? text : Json.text(key);
        String address =
                "/"
                        + asked.slug()
                        + "/"
                        + URLEncoder.encode(written, StandardCharsets.UTF_8).replace("+", "%20");

        for (String caller : List.of(NOBODY, SOMEBODY, EVERYBODY)) {
            String who = caller.equals(NOBODY) ? "nobody" : caller;

            recorded();

            HttpResponse<String> route = send("GET", address, caller, null);
            List<Map<String, Object>> routes = recorded();
            HttpResponse<String> answer =
                    send("POST", GRAPHQL, caller, represented(asked, key, 1));
            Map<?, ?> data = (Map<?, ?>) ((Map<?, ?>) Json.parse(answer.body())).get("data");
            Object found = ((List<?>) data.get("_entities")).get(0);

            assertEquals(routes, recorded(), who);
            assertEquals(challenge(route), challenge(answer), who);
            if (route.statusCode() == 200) {
                assertEquals(
                        Map.of(
                                "__typename",
                                asked.entity(),
                                asked.key(),
                                ((Map<?, ?>) Json.parse(route.body())).get(asked.key())),
                        found,
                        who);
            } else {
                assertNull(found, who);
            }
            // One that is not there and one that is another's are told apart by neither.
            assertEquals(
                    List.of(200, 404).contains(route.statusCode())
                            ? null
                            : Json.parse(route.body()),
                    refusal(answer),
                    who);
        }
    }

    /** Counted before anything is read, whoever asks. */
    @ParameterizedTest
    @MethodSource("entities")
    void readsNoneOfMoreRecordsThanARequestMayName(Asked asked) throws Exception {
        recorded();

        HttpResponse<String> answer =
                send("POST", GRAPHQL, EVERYBODY, represented(asked, "none", 202));

        assertEquals(422, answer.statusCode());
        assertTrue(answer.body().contains("Asks for more than 201 reads"), answer.body());
        recorded().forEach(entry -> assertEquals(422, entry.get("status")));
    }
`;

const FOOT = java`
    private static String asking(String query, Map<String, Object> variables) {
        return Json.text(Map.of("query", query, "variables", variables));
    }

    /** What was put on record since this was last asked, less what each request was named by. */
    private static List<Map<String, Object>> recorded() {
        List<Map<String, Object>> entries = new ArrayList<>();

        RECORD.forEach(
                entry -> {
                    Map<String, Object> tree = entry.tree();

                    tree.remove("request");
                    entries.add(tree);
                });
        RECORD.clear();
        return entries;
    }

    private static int port() {
        return ((WebServerApplicationContext) app).getWebServer().getPort();
    }

    private static HttpResponse<String> send(
            String method, String address, String caller, String body, String... headers)
            throws Exception {
        HttpRequest.Builder request =
                HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port() + address))
                        .timeout(Duration.ofSeconds(60))
                        .header("Content-Type", "application/json")
                        .header(AS, caller)
                        .method(
                                method,
                                body == null
                                        ? BodyPublishers.noBody()
                                        : BodyPublishers.ofString(body));

        for (int at = 0; at < headers.length; at += 2) {
            request.setHeader(headers[at], headers[at + 1]);
        }
        return CLIENT.send(request.build(), BodyHandlers.ofString());
    }
}
`;

/** What the source may use, each imported where it does. */
const STATIC_IMPORTS: readonly string[] = [
  "org.junit.jupiter.api.Assertions.assertEquals",
  "org.junit.jupiter.api.Assertions.assertNotNull",
  "org.junit.jupiter.api.Assertions.assertNull",
  "org.junit.jupiter.api.Assertions.assertTrue",
];

const IMPORTS: readonly (readonly string[])[] = [
  [
    "java.io.BufferedReader",
    "java.io.ByteArrayInputStream",
    "java.io.IOException",
    "java.io.InputStream",
    "java.io.InputStreamReader",
    "java.net.Socket",
    "java.net.URI",
    "java.net.URLEncoder",
    "java.net.http.HttpClient",
    "java.net.http.HttpRequest",
    "java.net.http.HttpRequest.BodyPublishers",
    "java.net.http.HttpResponse",
    "java.net.http.HttpResponse.BodyHandlers",
    "java.nio.charset.StandardCharsets",
    "java.time.Duration",
    "java.util.ArrayList",
    "java.util.Collections",
    "java.util.List",
    "java.util.Map",
    "java.util.concurrent.CopyOnWriteArrayList",
  ],
  [
    "org.junit.jupiter.api.AfterAll",
    "org.junit.jupiter.api.BeforeAll",
    "org.junit.jupiter.api.Test",
    "org.junit.jupiter.params.ParameterizedTest",
    "org.junit.jupiter.params.provider.MethodSource",
    "org.junit.jupiter.params.provider.ValueSource",
    "org.springframework.boot.builder.SpringApplicationBuilder",
    "org.springframework.boot.web.server.context.WebServerApplicationContext",
    "org.springframework.context.ConfigurableApplicationContext",
    "org.springframework.context.support.GenericApplicationContext",
  ],
  ["%KIT%.AuditEntry", "%KIT%.Caller", "%KIT%.Headers", "%KIT%.Intake", "%KIT%.Json"],
];

const used = (names: readonly string[], source: string, word: string): readonly string[] =>
  names
    .filter((name) =>
      new RegExp(String.raw`\b${name.slice(name.lastIndexOf(".") + 1)}\b`).test(source),
    )
    .map((name) => `import ${word}${name};`);

/** What each of the three callers is refused with for who they are, or nothing where they are not. */
const refusedBy = (grant: Grant): readonly (number | undefined)[] => {
  switch (grant.kind) {
    case "anyone":
      return [undefined, undefined, undefined];
    case "signed-in":
      return [401, undefined, undefined];
    case "roles":
      // An operation nobody said a word of is open to a list of no roles.
      return [401, 403, grant.roles.length === 0 ? 403 : undefined];
  }
};

/** What a create of the example is answered, for each caller: 0 where its route alone knows. */
const createsOf = (served: SpringGraphServed): readonly number[] => {
  const grant = guardOf(served)?.access.create ?? { kind: "anyone" };
  const made = served.records !== undefined || pointingFields(served.resource).length > 0 ? 0 : 201;

  return refusedBy(grant).map((status) => status ?? made);
};

const isOf =
  ({ name }: Resource) =>
  (entity: Readonly<{ resource: string }>): boolean =>
    entity.resource === name;

/**
 * The resources a record can be made of over GraphQL and counted, by an
 * example the schema gives. One whose input leaves anything out is not among
 * them: what is sent is the record its route takes, and GraphQL would refuse
 * the field it has no word for. What it was left out for has been said.
 */
const askedOf = (
  { query, mutation, omissions, subgraph }: GraphSchema,
  served: readonly SpringGraphServed[],
): readonly string[] =>
  served.flatMap((one) => {
    const { resource, records } = one;
    const makes = mutation.find(
      (field) => field.resource === resource.name && field.operation === "create",
    );
    const input = makes?.arguments.find(({ name }) => name === "input");
    const lists = query.find(
      (field) => field.resource === resource.name && field.operation === "list",
    );
    const whole = !omissions.some(
      (omitted) =>
        omitted.resource === resource.name &&
        (omitted.kind === "field" || omitted.kind === "input"),
    );

    return makes === undefined ||
      input?.type.kind !== "named" ||
      lists === undefined ||
      !whole ||
      exampleOf(resource).kind !== "made"
      ? []
      : [
          [
            ...[
              resource.slug,
              namesFor(resource).folder,
              input.type.name,
              makes.name,
              resource.key.name,
              lists.name,
            ].map(javaString),
            String(records === undefined),
            `List.of(${createsOf(one).join(", ")})`,
            // The type a gateway asks for one by, where there is a route that reads one.
            ...(subgraph === undefined
              ? []
              : [javaString(subgraph.entities.some(isOf(resource)) ? resource.name : "")]),
          ]
            .map((argument) => `\n                        ${argument}`)
            .join(","),
        ];
  });

/** The test, for the schema the service answers by and the resources it is of. */
export const mountTest = (
  basePackage: string,
  schema: GraphSchema,
  served: readonly SpringGraphServed[],
): GeneratedFile => {
  const asked = askedOf(schema, served);
  const roles = [
    ...new Set(served.flatMap((one) => rolesNamed(guardOf(one)?.access ?? {}))),
  ].sort();
  const isSubgraph = schema.subgraph !== undefined;
  // The type is the last thing said of each, and is nothing where no route reads one.
  const hasEntities = isSubgraph && asked.some((each) => !each.endsWith('""'));
  const gaps: Readonly<Record<string, string>> = {
    "%ENTITYTOLD%": isSubgraph
      ? "\n     * @param entity the type a gateway asks for one by, or nothing where no route reads one"
      : "",
    "%ENTITYPART%": isSubgraph ? ",\n            String entity" : "",
    "%ROLES%":
      roles.map((role) => `\n        ${javaString(role)}`).join(",") +
      (roles.length === 0 ? "" : "\n    "),
    "%ASKED%": asked.map((each) => `\n                new Asked(${each})`).join(","),
  };
  const body = [
    HEAD,
    isSubgraph ? ASKED_BY_A_GATEWAY : "",
    asked.length === 0 ? "" : ASKING,
    hasEntities ? ENTITIES : "",
    FOOT,
  ]
    .join("")
    .replace(/%[A-Z]+%/g, (gap) => gaps[gap] ?? gap);
  const imports = [
    used(STATIC_IMPORTS, body, "static "),
    ...IMPORTS.map((names) => used(names, body, "")),
  ].map((group) => group.join("\n"));

  return {
    path: `${testFolderOf(basePackage)}/GraphqlTest.java`,
    content: `package ${basePackage};\n\n${imports.join("\n\n")}\n${body}`.replaceAll(
      "%KIT%",
      `${basePackage}.${KIT_FOLDER}`,
    ),
  };
};
