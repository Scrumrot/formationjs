import type { GeneratedFile } from "@formationjs/core";
import { ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID } from "@formationjs/core";
import { HEALTH_PATH } from "@formationjs/server-kit";

import { javaString } from "../java.js";
import { translatePattern } from "../pattern.js";
import { DATABASE_FILES } from "./database.js";
import type { KitFile } from "./file.js";
import { graphFiles } from "./graph.js";
import { GUARD_FILES } from "./guard.js";
import { GUARD_TEST_FILES } from "./guard-tests.js";
import { DATABASE_HEALTH_FILES, HEALTH_FILES, READY_PATH } from "./health.js";
import { LIST_FILES } from "./list.js";
import { noteStatements } from "./notes.js";
import { RULE_FILES } from "./rules.js";
import { ordersTest } from "./orders.js";
import { TEST_FILES } from "./tests.js";
import { VALUE_FILES } from "./values.js";
import { WEB_FILES } from "./web.js";

/** The last part of the kit's package. */
export const KIT_FOLDER = "kit";

const FILES: readonly KitFile[] = [
  ...VALUE_FILES,
  ...RULE_FILES,
  ...LIST_FILES,
  ...WEB_FILES,
  ...GUARD_FILES,
  ...HEALTH_FILES,
  ...TEST_FILES,
  ...GUARD_TEST_FILES,
];

/**
 * Every class of the kit a resource's files can see. The database's are among
 * them for a project without one too: it may have one tomorrow, and a
 * resource's name should not stop being allowed on that day. So are those only
 * a subgraph has.
 */
export const KIT_CLASSES: readonly string[] = [
  ...[...FILES, ...DATABASE_FILES, ...DATABASE_HEALTH_FILES, ...graphFiles(true)]
    .filter((file) => file.test !== true)
    .map((file) => file.name),
  // Written with the description of the routes (`openapi.ts`) and for a project that
  // identifies its callers (`who-am-i.ts`), with the schema of its GraphQL
  // (`graph.ts`), and here for the same reason.
  "OpenApi",
  "WhoAmI",
  "GraphServed",
];

/** One of the validator's own patterns, as the inside of a Java literal. */
const formatText = (pattern: string): string => {
  const translated = translatePattern(pattern);

  // The four are constants, and a test translates each. One this cannot
  // write would leave its name in the file, which no compiler takes.
  return translated.kind === "translated"
    ? javaString(translated.expression).slice(1, -1)
    : translated.because;
};

export const emitKit = (
  basePackage: string,
  database: "postgres" | undefined,
): readonly GeneratedFile[] => {
  const kit = `${basePackage}.${KIT_FOLDER}`;
  const gaps: Readonly<Record<string, string>> = {
    "%KIT%": kit,
    // With a database's libraries there, Spring looks for a database: the test
    // of the server says it wants none.
    "%PROFILES%": database === undefined ? "Notes.PROFILE" : '{Notes.PROFILE, "memory"}',
    // The same, for a test that starts a server by itself.
    "%STARTED%": database === undefined ? "Notes.PROFILE" : 'Notes.PROFILE, "memory"',
    "%HEALTH%": javaString(HEALTH_PATH),
    "%READY%": javaString(READY_PATH),
    "%EMAIL%": formatText(ZOD_EMAIL),
    "%UUID%": formatText(ZOD_UUID),
    "%DAY%": formatText(ZOD_DATE),
    "%INSTANT%": formatText(ZOD_DATE_TIME),
  };

  const at = (name: string, source: "main" | "test"): string =>
    `src/${source}/java/${kit.replaceAll(".", "/")}/${name}.java`;
  const files = [
    ...FILES,
    ...(database === undefined ? [] : [...DATABASE_FILES, ...DATABASE_HEALTH_FILES]),
  ].map((file) => ({
    path: at(file.name, file.test === true ? "test" : "main"),
    content: file.source.replace(/%[A-Z]+%/g, (gap) => gaps[gap] ?? gap),
  }));

  return database === undefined
    ? files
    : [
        ...files,
        { path: at("NoteStatements", "test"), content: noteStatements(kit) },
        { path: at("OrdersTest", "test"), content: ordersTest(kit) },
        {
          // Where Spring looks for who explains a failed start, and for who has a say in the
          // settings before a bean is made.
          path: "src/main/resources/META-INF/spring.factories",
          content: `org.springframework.boot.diagnostics.FailureAnalyzer=${kit}.NotReadyAnalyzer\norg.springframework.boot.EnvironmentPostProcessor=${kit}.MemoryByDefault\n`,
        },
      ];
};
