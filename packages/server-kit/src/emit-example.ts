import type { ExampleBodies, Refused } from "@formationjs/resource";

import type { ServerKitInput } from "./adapters.js";
import type { ServerNames } from "./names.js";
import { MODEL_MODULE, nounOf } from "./names.js";
import { jsonText, article, tsString } from "@formationjs/core";

/**
 * The example module: two request bodies the resource's own validator accepts.
 *
 * What the bodies are is decided in `@formationjs/resource` (`exampleOf`), from
 * the schema. This only writes them down, typed as what a client sends. The
 * type is the point of writing them in TypeScript and not in a JSON file: an
 * example the validator's own input type refuses does not compile, so the
 * project's typecheck is the first thing to say an example has gone stale,
 * before any test runs.
 *
 * A separate module from the model on purpose. Nothing that serves a request
 * imports it, so a bundle of the server carries no test data.
 *
 * The type is written out twice and not given a name. A name declared in a
 * generated module is a name no resource can have (see `RESERVED_NAMES`), and
 * a second mention is cheaper than refusing someone a resource called `Body`.
 */

export const emitExample = (
  input: ServerKitInput,
  names: ServerNames,
  bodies: ExampleBodies,
  refused: readonly Refused[],
): string => {
  const noun = nounOf(input.resource);
  const spare = Object.keys(bodies.spare ?? {});

  return [
    `import type { z } from "zod";`,
    "",
    `import type { ${names.inputSchema} } from "./${MODEL_MODULE}";`,
    "",
    "/**",
    ` * An example ${noun}, as two request bodies \`${names.inputSchema}\` accepts: one to`,
    ` * create ${article(noun)} ${noun}, and one to replace it with, which differs wherever the`,
    " * schema allows two values. They are made from the schema: from the examples",
    " * it states, and from its rules where it states none.",
    " *",
    " * Each is typed as what a client sends: the validator's input side, before it",
    " * fills anything in.",
    " *",
    " * For tests, for seeding, for trying the API by hand. It is regenerated with",
    " * the schema, so it goes on being accepted as the schema changes. To choose",
    " * the values yourself, state them in the schema as its examples.",
    " */",
    `export const ${names.example}: Readonly<{`,
    `  create: z.input<typeof ${names.inputSchema}>;`,
    `  replace: z.input<typeof ${names.inputSchema}>;`,
    ...(bodies.spare === undefined
      ? []
      : [
          "  /** Other values of each field no two records may share: a second record takes one. */",
          "  spare: Readonly<{",
          ...spare.map(
            (name) =>
              `    ${tsString(name)}: readonly z.input<typeof ${names.inputSchema}>[${tsString(name)}][];`,
          ),
          "  }>;",
        ]),
    `}> = ${jsonText(bodies, 2)};`,
    "",
    "/**",
    ` * What is wrong with ${article(noun)} ${noun}, a rule at a time: the body that creates the`,
    " * example with one field changed, and the answer has to name that field. A",
    " * case with no `value` leaves the field out. Made from the rules the schema",
    " * states of its own fields, and regenerated with them. What only the schema's",
    " * code says (a refinement) or what is inside a nested value has no case here.",
    " */",
    `export const ${names.refused}: readonly Readonly<{ field: string; that: string; value?: unknown }>[] = ${jsonText(refused, 2)};`,
    "",
  ].join("\n");
};
