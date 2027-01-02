import type { Diagnostic, GeneratedFile } from "@formationjs/core";

/**
 * The project's build: Gradle, in its Groovy form, with nothing in it that a
 * project of formation's does not use.
 *
 * What is pinned is two versions, Spring Boot's and JaCoCo's. Everything else
 * comes at the version Boot manages, through Gradle's own `platform(...)`: the
 * plugin that used to do it (`io.spring.dependency-management`) is one more
 * thing to keep up to date and is not needed for this.
 *
 * Every version is locked, the ones the plugins bring included. Most of them
 * are Boot's choice and stand in no file of the project's, so without the
 * lock files there is nothing to read them from: not for a person, and not
 * for a check that asks whether one has a known vulnerability. The lock files
 * themselves are Gradle's to write and are not made here. Working one out
 * takes a resolution over the network, and a file made from memory would hold
 * a build to versions nobody resolved. Until they are written the build runs
 * unlocked, which is what lets a new project write its first ones.
 *
 * What Gradle does with a lock is to build with the version it names. So one
 * edited by hand fails the build where this file names another version (Boot's
 * plugin and its list of versions), and is obeyed where only Boot does. The
 * example is therefore locked again by every run of `golden:java`, and CI
 * fails where that changes a file.
 *
 * No toolchain is asked for. Gradle would download a JDK for one, and a
 * machine that may not is a machine that then cannot build. The compiler is
 * told which release to hold to instead, and any JDK from that one up will do.
 * The release is a line of gradle.properties and not of the build script: it
 * is the one thing here a project is expected to change, and the source is the
 * same whichever it is.
 */

/** The Java releases a project may be compiled for: the long-term ones Spring Boot 4 runs on. */
export const JAVA_RELEASES = [17, 21, 25] as const;

export type JavaRelease = (typeof JAVA_RELEASES)[number];

export const DEFAULT_JAVA_RELEASE: JavaRelease = 17;

export const isJavaRelease = (release: unknown): release is JavaRelease =>
  JAVA_RELEASES.some((known) => known === release);

export const SPRING_BOOT_VERSION = "4.2.1";
export const JACOCO_VERSION = "0.8.16";

/**
 * The oldest commons-lang3 the build script may load. Spring Boot's Gradle
 * plugin brings 3.16.0, by way of commons-compress, and that one can be made
 * to recurse until it fails (GHSA-j288-q9x7-2f5v, fixed in 3.18.0). It runs
 * where the project is built and is not in what is shipped, but a scan of the
 * project reads the lock file and names it all the same.
 *
 * To be taken out, with its block below, once the plugin itself brings 3.18.0
 * or newer.
 */
export const COMMONS_LANG_VERSION = "3.18.0";

export type SpringBuildInput = Readonly<{
  /** The project's name, which its jar is named by and the service calls itself. */
  name: string;
  /** The package everything is under, which is also the project's group. */
  basePackage: string;
  /**
   * The Java release the classes are for. The source is the same for each: it
   * is written in the language of the oldest.
   */
  javaRelease?: number;
  /** Adds Postgres, Liquibase and the settings of both. */
  database?: "postgres";
  /**
   * Adds what checks a bearer token's signature, for a project whose callers
   * send one. What reads the token is the template's and is not made here.
   */
  bearerTokens?: boolean;
  /** Adds what reads a GraphQL document, for a project with the files of `emitSpringGraph`. */
  graphql?: boolean;
}>;

export type SpringBuildOutput = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

/** Text as a Groovy literal that reads nothing into it. */
const groovy = (text: string): string => `'${text.replace(/[\\']/g, (mark) => `\\${mark}`)}'`;

/**
 * What a database adds to the dependencies. Boot's Liquibase starter brings
 * `liquibase-core`, and with it the JDBC starter, which is named all the same:
 * the repositories are written against it, and Liquibase could go.
 */
const DATABASE_DEPENDENCIES = `
    // Records are kept in Postgres, through Spring's own JDBC client and the pool it brings.
    implementation 'org.springframework.boot:spring-boot-starter-jdbc'
    // Liquibase 5 is under FSL-1.1-ALv2, which is not an open-source licence: it may be used for
    // anything but a product that competes with Liquibase, and each release becomes Apache 2.0 two
    // years after it came out. Whoever approves this project's licences has to be asked.
    implementation 'org.springframework.boot:spring-boot-starter-liquibase'
    // Compiled against for one thing: which foreign key refused a write is on the driver's own
    // exception, and nowhere in Spring's.
    implementation 'org.postgresql:postgresql'
`;

/**
 * What checks a bearer token: Spring Security's decoder and, with it, the
 * library that does the arithmetic. The decoder alone. The starter
 * (`spring-boot-starter-oauth2-resource-server`) would put a filter in front
 * of every route, with rules of its own about who may pass, beside the ones the
 * handlers are generated with.
 */
const TOKEN_DEPENDENCIES = `
    // Checks a bearer token's signature and its claims: Spring Security's token decoder, and none of
    // its filters. Who may do what is decided by the generated handlers, and by nothing else.
    implementation 'org.springframework.security:spring-security-oauth2-jose'
`;

/** The library that reads GraphQL, as a build asks for it: Spring Boot's list has the version. */
export const GRAPHQL_LIBRARY = "com.graphql-java:graphql-java";

/**
 * What reads a GraphQL document and holds it to a schema. The library alone, at
 * the version Boot manages. Boot's starter for it (Spring for GraphQL) would
 * serve an endpoint of its own beside the kit's, under none of the kit's limits.
 */
export const GRAPHQL_DEPENDENCIES = `
    // Reads a GraphQL document and holds it to the schema. What a request may ask for, and how it is
    // answered, is the kit's (Graph), which uses nothing else of this.
    implementation '${GRAPHQL_LIBRARY}'
`;

/**
 * What that library is in a project's gradle.lockfile, in Gradle's own lines:
 * itself and the two it brings, at the versions Spring Boot
 * `SPRING_BOOT_VERSION` resolves them to.
 *
 * The one part of a lock file that is written here, for the command line to put
 * into the one a new project is made with. They are not made up: Gradle wrote
 * them into the lock file of `examples/golden-java`, a test holds these to that
 * file, and the example is locked again by every run of `golden:java`. So a new
 * Spring Boot that brings another version of one goes red there first.
 */
export const GRAPHQL_LOCKED: readonly string[] = [
  `${GRAPHQL_LIBRARY}:26.2`,
  "com.graphql-java:java-dataloader:6.0.0",
  "org.reactivestreams:reactive-streams:1.0.4",
].map(
  (library) =>
    `${library}=compileClasspath,productionRuntimeClasspath,runtimeClasspath,testCompileClasspath,testRuntimeClasspath`,
);

/**
 * Tests that need a database, and a gate that counts what they cover. Without
 * a database those tests cannot run, and the repositories they are for are
 * then counted as code no test reaches. Leaving the repositories out of the
 * report would make the number and hide the reason, and so would not looking
 * at the number: it is checked all the same, and the build says which tests
 * did not run. On CI that is a mistake in the pipeline, and the build stops
 * before it has tested half of the service.
 */
const DATABASE_TESTS = `
def databaseGiven = !(System.getenv('TEST_DATABASE_URL') ?: '').isBlank()
def onCi = System.getenv('CI') != null

tasks.register('testDatabase') {
    description = 'Stops on CI where no database is named for the tests that need one.'
    doLast {
        if (onCi && !databaseGiven) {
            throw new GradleException('TEST_DATABASE_URL is not set, and CI is: the tests that need a database would be left out. Name a Postgres they may make schemas in.')
        }
    }
}

test {
    dependsOn 'testDatabase'
    // Whether, and not which: a password has no place in what Gradle keeps of a build.
    inputs.property('databaseGiven', databaseGiven)
}

// Coverage is checked either way. Where no database is named, the tests that need one did not
// run and what they reach counts as not reached: a build that falls under the limit for that
// reason says so on the line below.
check {
    doLast {
        if (!databaseGiven) {
            logger.lifecycle('The tests that need a database did not run, because TEST_DATABASE_URL is not set. Coverage was checked without them.')
        }
    }
}
`;

const buildSource = (
  basePackage: string,
  database: "postgres" | undefined,
  bearerTokens: boolean,
  graphql: boolean,
): string =>
  `// What the plugins below bring to the build is locked too. This block comes first: Gradle takes
// only a few kinds of block before the plugins, and has resolved them by the end of theirs.
buildscript {
    configurations.classpath {
        resolutionStrategy.activateDependencyLocking()
    }

    dependencies {
        constraints {
            // Boot's plugin brings 3.16.0, which has GHSA-j288-q9x7-2f5v. This is here only until the
            // plugin brings 3.18.0 or newer itself.
            classpath 'org.apache.commons:commons-lang3:${COMMONS_LANG_VERSION}'
        }
    }
}

plugins {
    id 'java'
    id 'jacoco'
    id 'org.springframework.boot' version '${SPRING_BOOT_VERSION}'
}

group = ${groovy(basePackage)}
version = '0.0.1'

repositories {
    mavenCentral()
}

// Every version is taken from gradle.lockfile and, for the plugins', buildscript-gradle.lockfile. A
// build that asks for what they do not hold fails. After changing a dependency, write them again:
// ./gradlew dependencies --write-locks
dependencyLocking {
    lockAllConfigurations()
}

dependencies {
    // The versions Spring Boot was tested with, for everything below that names none.
    implementation platform(org.springframework.boot.gradle.plugin.SpringBootPlugin.BOM_COORDINATES)
    implementation 'org.springframework.boot:spring-boot-starter-webmvc'
${bearerTokens ? TOKEN_DEPENDENCIES : ""}${graphql ? GRAPHQL_DEPENDENCIES : ""}${database === undefined ? "" : DATABASE_DEPENDENCIES}
    testImplementation 'org.springframework.boot:spring-boot-starter-webmvc-test'
}

// The oldest Java the classes run on, whichever newer JDK compiles them: see gradle.properties.
def javaRelease = providers.gradleProperty('javaRelease').getOrElse('').trim()

if (!(javaRelease in [${JAVA_RELEASES.map((each) => `'${each}'`).join(", ")}])) {
    throw new GradleException("javaRelease in gradle.properties is '${"$"}{javaRelease}', and the service is made for Java ${JAVA_RELEASES.join(", ")}.")
}

tasks.withType(JavaCompile).configureEach {
    options.release = javaRelease as int
    options.encoding = 'UTF-8'
}

jacoco {
    toolVersion = '${JACOCO_VERSION}'
}

test {
    useJUnitPlatform()
}

// Started from here the service is somebody's own machine's, and answers nobody else. The jar is
// not told so: a container has to answer from outside itself. SERVER_ADDRESS says otherwise.
bootRun {
    if ((System.getenv('SERVER_ADDRESS') ?: '').isBlank()) {
        systemProperty 'server.address', '127.0.0.1'
    }
}

// Written where SonarQube's scanner looks for it: build/reports/jacoco/test/jacocoTestReport.xml.
jacocoTestReport {
    dependsOn test
    reports {
        xml.required = true
    }
}

// SonarQube counts lines and branches together. Held to 80% each, they are never under it as one.
jacocoTestCoverageVerification {
    dependsOn test
    violationRules {
        rule {
            limit {
                counter = 'LINE'
                minimum = 0.80
            }
            limit {
                counter = 'BRANCH'
                minimum = 0.80
            }
        }
    }
}

check {
    dependsOn jacocoTestReport, jacocoTestCoverageVerification
}
${database === undefined ? "" : DATABASE_TESTS}`;

const propertiesSource = (release: JavaRelease): string =>
  `# The oldest Java the service runs on: ${JAVA_RELEASES.slice(0, -1).join(", ")} or ${JAVA_RELEASES.at(-1)}. The source is the same for each. The JDK
# that builds it has to be that one or a newer one.
javaRelease=${release}
`;

/** Text as the value of a line in a properties file, which is read as Latin-1 by some tools. */
const property = (text: string): string =>
  text
    .replace(/\\/g, "\\\\")
    .replace(/^ /, "\\ ")
    .replace(/[^\x20-\x7e]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** What every service is told, wherever it keeps its records. */
const settingsOf = (
  name: string,
): string => `# What the service calls itself: in its log, and as the title of its description (openapi.json).
spring.application.name=${property(name)}

# No file is served, whatever lies in the jar. Spring Boot would serve what is under static/ or
# public/ to anyone who asks for its name, and nothing of this service is there to be read.
spring.web.resources.add-mappings=false

# A body is read by the handler it is for, up to the handler's limit, after the caller is known.
# Left on, Spring reads one first: a form sent with PUT, PATCH or DELETE whole and with no limit,
# and a multipart body up to its own. This service takes neither kind.
spring.mvc.formcontent.filter.enabled=false
spring.servlet.multipart.enabled=false

# The service may be put under an address of its own with server.servlet.context-path. Not with
# spring.mvc.servlet.path: the kit refuses an address with a letter of a route written as its code
# (/%6Frders), counted from where the app starts, and that setting moves the routes without moving
# the app.

# How the service stops when it is told to (graceful shutdown). First it goes on answering for
# DRAIN_SECONDS, which is 0 unless the environment says otherwise. Then it takes no new request,
# and answers the ones in flight for as long as the second line here allows. Then it closes its
# connections to the database. Whatever runs the service has to wait longer than all of that before
# it kills it.
server.shutdown=graceful
spring.lifecycle.timeout-per-shutdown-phase=30s
`;

/** The settings of a service with a database, one file for each way it is started. */
const databaseSettings = (name: string): readonly GeneratedFile[] => [
  {
    path: "src/main/resources/application.properties",
    content: `${settingsOf(name)}
# The database is the one DATABASE_URL names. It is not written here, and nor is its password, which
# may be in a file instead that DATABASE_PASSWORD_FILE names. With no DATABASE_URL the service keeps
# its records in memory, says so as it starts, and loses them when it stops.

# Spring Boot's own way to a database is left out. The kit reads DATABASE_URL, and where there is
# none Spring would refuse to start.
spring.autoconfigure.exclude=org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration

# The service does not migrate as it starts, and does not start on a database that is behind. To
# migrate, start the same jar with --spring.profiles.active=migrate (application-migrate.properties).
spring.liquibase.enabled=false
spring.liquibase.change-log=classpath:/db/changelog/db.changelog-master.yaml
# Liquibase sends its maker an account of each run unless it is told not to.
spring.liquibase.analytics-enabled=false

# How many connections one service holds. A Postgres server takes 100 in all until it is told
# otherwise, so ten leaves room for a few of these, for a migration and for a person. The health
# check has one more, of its own.
spring.datasource.hikari.maximum-pool-size=10
# How long a request waits for one of them, in milliseconds, before it is answered with a 500.
# Hikari's own 30 seconds is longer than most of those who ask will wait.
spring.datasource.hikari.connection-timeout=10000
# How long one statement may run, or wait for a row another has locked, is the database's to set
# and is not set here. Ten slow statements hold all ten connections, and everyone else waits the
# ten seconds above. To set it for this service alone, say so in DATABASE_URL:
# ?options=-c%20statement_timeout%3D5000%20-c%20lock_timeout%3D5000
`,
  },
  {
    path: "src/main/resources/application-migrate.properties",
    content: `# Brings the database DATABASE_URL names up to date, and ends:
# java -jar <the jar> --spring.profiles.active=migrate
# Run it before the new version of the service starts, once, as a user who may change tables. The
# service itself can sign in as one who may not.
spring.main.web-application-type=none
spring.liquibase.enabled=true
`,
  },
];

const settingsSource = (name: string): string =>
  `pluginManagement {
    repositories {
        // Spring Boot's plugin is published here too, so one host serves the whole build.
        mavenCentral()
    }
}

rootProject.name = ${groovy(name)}
`;

export const emitSpringBuild = ({
  name,
  basePackage,
  javaRelease = DEFAULT_JAVA_RELEASE,
  database,
  bearerTokens = false,
  graphql = false,
}: SpringBuildInput): SpringBuildOutput =>
  isJavaRelease(javaRelease)
    ? {
        files: [
          {
            path: "build.gradle",
            content: buildSource(basePackage, database, bearerTokens, graphql),
          },
          { path: "settings.gradle", content: settingsSource(name) },
          { path: "gradle.properties", content: propertiesSource(javaRelease) },
          ...(database === undefined
            ? [{ path: "src/main/resources/application.properties", content: settingsOf(name) }]
            : databaseSettings(name)),
        ],
        diagnostics: [],
      }
    : {
        files: [],
        diagnostics: [
          {
            severity: "error",
            code: "emit/capability-unsupported",
            message: `The spring target compiles for Java ${JAVA_RELEASES.join(", ")}, and not for ${String(javaRelease)}. Spring Boot 4 needs 17 at the least, and the others are the releases with long-term support.`,
          },
        ],
      };
