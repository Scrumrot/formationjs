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
  /** The project's name, which its jar is named by. */
  name: string;
  /** The package everything is under, which is also the project's group. */
  basePackage: string;
  /**
   * The Java release the classes are for. The source is the same for each: it
   * is written in the language of the oldest.
   */
  javaRelease?: number;
}>;

export type SpringBuildOutput = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

/** Text as a Groovy literal that reads nothing into it. */
const groovy = (text: string): string => `'${text.replace(/[\\']/g, (mark) => `\\${mark}`)}'`;

const buildSource = (basePackage: string, release: JavaRelease): string =>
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

    testImplementation 'org.springframework.boot:spring-boot-starter-webmvc-test'
}

tasks.withType(JavaCompile).configureEach {
    // The oldest Java the classes run on, whichever newer JDK compiles them.
    options.release = ${release}
    options.encoding = 'UTF-8'
}

jacoco {
    toolVersion = '${JACOCO_VERSION}'
}

test {
    useJUnitPlatform()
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
`;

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
}: SpringBuildInput): SpringBuildOutput =>
  isJavaRelease(javaRelease)
    ? {
        files: [
          { path: "build.gradle", content: buildSource(basePackage, javaRelease) },
          { path: "settings.gradle", content: settingsSource(name) },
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
