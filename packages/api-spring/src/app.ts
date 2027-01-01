import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { Resource } from "@formationjs/resource";
import { closedWhereUnstated, supports } from "@formationjs/resource";
import type { Guard } from "@formationjs/server-kit";
import { CALLER_PATH, HEALTH_PATH } from "@formationjs/server-kit";

import { javaString } from "./java.js";
import { java } from "./kit/file.js";
import { READY_PATH } from "./kit/health.js";
import { KIT_FOLDER } from "./kit/index.js";
import { folderOf, packageRefusal, testFolderOf } from "./packages.js";
import { whoAmIFiles } from "./who-am-i.js";

/**
 * The class the service is started with, and a test that starts it.
 *
 * Nothing in the class names a resource: Spring finds the controllers and the
 * repositories by looking through the package, so it is the same file however
 * many resources there are. It is written with them all the same, and not
 * once by a template, because it is in the project's own package, and because
 * what it looks for is the kit's to know.
 *
 * The test is what holds that. It is told every list there is and asks the
 * running service for each, from memory and from a database, so a controller
 * or a repository Spring did not find fails the project's own build.
 */

/** The class's name, which is also its file's. */
export const APPLICATION = "Application";

export type SpringAppInput = Readonly<{
  basePackage: string;
  /** Every resource of the project. */
  resources: readonly Resource[];
  /** The rules each resource was generated with, by its slug. One that is not here is open. */
  guards?: Readonly<Record<string, Pick<Guard, "access">>>;
  /**
   * Whether the project identifies its callers in a way its config names. It then answers who
   * is calling at a route of its own, and does not start with nothing to find that out.
   */
  identifies?: boolean;
}>;

export type SpringAppOutput = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

const SOURCE = java`package %BASE%;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.ComponentScan.Filter;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.FilterType;
import org.springframework.context.annotation.Profile;

import %KIT%.MemoryRepository;
import %KIT%.PostgresRepository;

/**
 * The service. Spring looks through this package and the ones under it: it finds the routes of
 * every resource, and any {@code @Configuration} of the project's own that is put beside them.
 *
 * <p>Records are kept in the Postgres database {@code DATABASE_URL} names. With none named they are
 * kept in memory, which the service says as it starts.
 */
@SpringBootApplication
public class Application {
    /** The kit's own repositories are left out: its tests have one. */
    private static final String KIT = "%PATTERN%";

    /** Every resource's repository in Postgres. */
    @Configuration(proxyBeanMethods = false)
    @Profile("!memory")
    @ComponentScan(
            useDefaultFilters = false,
            includeFilters =
                    @Filter(type = FilterType.ASSIGNABLE_TYPE, classes = PostgresRepository.class),
            excludeFilters = @Filter(type = FilterType.REGEX, pattern = KIT))
    static class InPostgres {}

    /** Every resource's in memory. */
    @Configuration(proxyBeanMethods = false)
    @Profile("memory")
    @ComponentScan(
            useDefaultFilters = false,
            includeFilters =
                    @Filter(type = FilterType.ASSIGNABLE_TYPE, classes = MemoryRepository.class),
            excludeFilters = @Filter(type = FilterType.REGEX, pattern = KIT))
    static class InMemory {}

    public static void main(String[] args) {
        SpringApplication.run(Application.class, args);
    }
}
`;

const TEST = java`package %BASE%;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.util.List;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.extension.RegisterExtension;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.web.server.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

import %KIT%.MemoryRepository;
import %KIT%.PostgresRepository;
import %KIT%.TestDatabase;

/**
 * The service, started in memory and on a database, and asked by somebody it does not know: for
 * every list it has, and for its health check, which has to answer whoever asks. In memory by the
 * profile's name: that it is what a start with no database comes to is asked of {@code
 * MemoryByDefault}.
 */
class ApplicationTest {
    /** What each is answered with: 200, or 401 where the caller has to say who they are. */
    private static final List<String> ASKED =
            List.of(%LISTS%);

    private static final int RESOURCES = %COUNT%;

    @Test
    void answersFromMemory() throws Exception {
        answers(MemoryRepository.class, "--spring.profiles.active=memory");
    }

    @Nested
    @EnabledIfEnvironmentVariable(named = TestDatabase.NAMED_BY, matches = ".+")
    class InADatabase {
        @RegisterExtension static final TestDatabase DATABASE = new TestDatabase();

        @Test
        void answersFromPostgres() throws Exception {
            answers(PostgresRepository.class, "--DATABASE_URL=" + DATABASE.url());
        }
    }

    /** As arguments, which win over a DATABASE_URL in the shell the tests are run from. */
    private static void answers(Class<?> repositories, String setting) throws Exception {
        HttpClient client = HttpClient.newHttpClient();

        try (ConfigurableApplicationContext app =
                new SpringApplicationBuilder(Application.class)
                        .registerShutdownHook(false)
                        .run("--server.port=0", "--DATABASE_PASSWORD_FILE=", setting)) {
            int port = ((WebServerApplicationContext) app).getWebServer().getPort();

            assertEquals(RESOURCES, app.getBeansOfType(repositories).size());
            for (String each : ASKED) {
                String[] asked = each.split(" ");
                URI address = URI.create("http://127.0.0.1:" + port + asked[1]);
                HttpRequest request = HttpRequest.newBuilder(address).build();

                assertEquals(
                        Integer.parseInt(asked[0]),
                        client.send(request, BodyHandlers.ofString()).statusCode(),
                        each);
            }
        }
    }
}
`;

const listsOf = ({ resources, guards = {} }: SpringAppInput): readonly string[] =>
  resources
    .filter((resource) => supports(resource, "list"))
    .map((resource) => {
      const guard = Object.hasOwn(guards, resource.slug) ? guards[resource.slug] : undefined;
      const grant =
        guard === undefined
          ? undefined
          : closedWhereUnstated(guard.access, resource.operations).list;

      return `${grant === undefined || grant.kind === "anyone" ? 200 : 401} /${resource.slug}`;
    });

export const emitSpringApp = (input: SpringAppInput): SpringAppOutput => {
  const { basePackage, resources } = input;
  const diagnostics = packageRefusal(basePackage);
  const kit = `${basePackage}.${KIT_FOLDER}`;
  // Asked by a stranger, who is told that they are one.
  const lists = [
    ...listsOf(input),
    // The health check asks nobody who they are, in a project that asks everybody else.
    `200 ${HEALTH_PATH}`,
    `200 ${READY_PATH}`,
    ...(input.identifies === true ? [`200 ${CALLER_PATH}`] : []),
  ].map((list) => `\n                    ${javaString(list)}`);
  const gaps: Readonly<Record<string, string>> = {
    "%BASE%": basePackage,
    "%KIT%": kit,
    "%PATTERN%": `${kit.replaceAll(".", String.raw`\\.`)}${String.raw`\\..*`}`,
    "%LISTS%": lists.join(","),
    "%COUNT%": String(resources.length),
  };
  const filled = (source: string): string => source.replace(/%[A-Z]+%/g, (gap) => gaps[gap] ?? gap);

  return {
    files:
      diagnostics.length > 0
        ? []
        : [
            { path: `${folderOf(basePackage)}/${APPLICATION}.java`, content: filled(SOURCE) },
            {
              path: `${testFolderOf(basePackage)}/${APPLICATION}Test.java`,
              content: filled(TEST),
            },
            ...(input.identifies === true ? whoAmIFiles(basePackage) : []),
          ],
    diagnostics,
  };
};
