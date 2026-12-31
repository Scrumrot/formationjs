import type { GeneratedFile } from "@formationjs/core";
import { ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID } from "@formationjs/core";

import { javaString } from "../java.js";
import { translatePattern } from "../pattern.js";
import type { KitFile } from "./file.js";
import { LIST_FILES } from "./list.js";
import { RULE_FILES } from "./rules.js";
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
  ...TEST_FILES,
];

/** Every class of the kit a resource's files can see. */
export const KIT_CLASSES: readonly string[] = FILES.filter((file) => file.test !== true).map(
  (file) => file.name,
);

/** One of the validator's own patterns, as the inside of a Java literal. */
const formatText = (pattern: string): string => {
  const translated = translatePattern(pattern);

  // The four are constants, and a test translates each. One this cannot
  // write would leave its name in the file, which no compiler takes.
  return translated.kind === "translated"
    ? javaString(translated.expression).slice(1, -1)
    : translated.because;
};

export const emitKit = (basePackage: string): readonly GeneratedFile[] => {
  const kit = `${basePackage}.${KIT_FOLDER}`;
  const gaps: Readonly<Record<string, string>> = {
    "%KIT%": kit,
    "%EMAIL%": formatText(ZOD_EMAIL),
    "%UUID%": formatText(ZOD_UUID),
    "%DAY%": formatText(ZOD_DATE),
    "%INSTANT%": formatText(ZOD_DATE_TIME),
  };

  return FILES.map((file) => ({
    path: `src/${file.test === true ? "test" : "main"}/java/${kit.replaceAll(".", "/")}/${file.name}.java`,
    content: file.source.replace(/%[A-Z]+%/g, (gap) => gaps[gap] ?? gap),
  }));
};
