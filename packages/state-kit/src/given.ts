import type { FieldNode, StateAdapterInput } from "@formationjs/core";
import { isIdentifier, jsonText, tsString } from "@formationjs/core";

import { section, table } from "./emit.js";
import type { StateNames } from "./names.js";
import { givenFromOf, storedObjectType } from "./values.js";

/**
 * The fields a form is given and nobody types: the thread an answer is in,
 * the parent a child is added to. Whoever draws the form knows them, so the
 * form draws no control for them and takes their values as a prop.
 *
 * They are held beside the form's working values and never among them, and
 * that is the decision the rest follows from. Written into the values they
 * would count as an edit (a page asks `edited` before it replaces what
 * somebody typed), a bare `reset()` would blank them with nothing to put them
 * back, and a record opened for editing would bring its own. Held beside,
 * they are put in where the values are checked (`checkedSchema`), which is
 * the one place every adapter's values go through on their way to `onSubmit`.
 *
 * What is wrong with one is shown as the form's own error under the field's
 * label, whether the schema said it or a server did. Each adapter reads its
 * library's errors its own way, so each says for itself where the schema's
 * are found; what is said of them is written here once.
 */

export const givenOf = (input: StateAdapterInput): readonly FieldNode[] => input.given ?? [];

const nameOf = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/** The function a generated module puts the given values into the form's with. */
export const WITH_GIVEN = "withGiven";

/** The function that says an issue about a given field as the form's own. */
export const OF_GIVEN = "ofGiven";

/** The function that finds the first of those among errors held by path. */
export const FIRST_OF_GIVEN = "firstOfGiven";

/** The function that takes the values as they are now. Each adapter writes its own (see `givenHook`). */
export const HOLD_GIVEN = "holdGiven";

/** The given fields' names, as the source of a list. */
export const givenNames = (input: StateAdapterInput): string =>
  `[${givenOf(input)
    .map((field) => jsonText(nameOf(field)))
    .join(", ")}]`;

/**
 * The type of the values, what reads them off a record, where they are held
 * and how an issue about one is said. Empty for a form that is given none.
 *
 * `byPath` is for an adapter whose library holds errors by path, which finds
 * the first about a given field with a function written here. It says how
 * the library spells a row in one: `tags.0`, or `tags[0]`.
 */
export const givenSection = (
  input: StateAdapterInput,
  names: StateNames,
  byPath?: "dotted" | "bracketed",
): string => {
  const given = givenOf(input);

  return given.length === 0
    ? ""
    : `${section("Given")}
/**
 * The values of the fields this form draws no control for, as the schema
 * takes them. Whoever draws the form knows them and hands them to it.
 */
export type ${names.givenType} = Readonly<
  Pick<z.input<typeof ${input.schemaExport}>, ${given.map((field) => tsString(nameOf(field))).join(" | ")}>
>;

/**
 * The same values, read off a record the form is opened on, as the record has
 * them. What it lacks stays missing, and is not blank as it is in
 * \`${names.valuesFrom}\`: no control shows these, so a blank would be written to
 * the record with nobody having chosen it. The schema is still asked: a
 * missing field it states a default for is saved with that default, as one
 * left out of any request is, and a group is read by the fields it names, so
 * a key beyond them is not sent back. The cast is for what is missing and
 * required, which validation reports.
 */
export const ${names.givenFrom} = (stored: ${storedObjectType(given)}): ${names.givenType} =>
  (${givenFromOf(given, "stored")}) as unknown as ${names.givenType};

/**
 * What the form was last given. Held here and not among its values: nobody
 * types them, so they are no edit, and \`reset()\` has nothing to put in their
 * place. One for the module, as the form itself is.
 */
const held: { given: ${names.givenType} | undefined } = { given: undefined };

/** The form's values with the given ones put in: what is checked, and what is sent. */
const ${WITH_GIVEN} = (values: unknown): unknown =>
  typeof values === "object" && values !== null ? { ...values, ...held.given } : values;

/** What each given field is called, for an error that has no control to stand beside. */
const GIVEN_LABELS: Readonly<Record<string, string>> = ${table(
        given.map((field) => {
          const name = nameOf(field);

          return [isIdentifier(name) ? name : tsString(name), tsString(field.label)] as const;
        }),
      )};

/**
 * What is said of an issue at a path in a given field: the message, under
 * the field's label, and under where in the field it is for one that holds
 * more than a value. \`undefined\` for a path in any other field.
 */
const ${OF_GIVEN} = (path: string, message: string): string | undefined => {
  const [name = "", ...rest] = path.split(".");
  const label = Object.hasOwn(GIVEN_LABELS, name) ? GIVEN_LABELS[name] : undefined;

  return label === undefined
    ? undefined
    : \`\${label}\${rest.length === 0 ? "" : \` (\${rest.join(".")})\`}: \${message}\`;
};
${
  byPath === undefined
    ? ""
    : `
/** The first error about a given field, as the form says it, of errors held by path. */
const ${FIRST_OF_GIVEN} = (
  errors: Readonly<Record<string, unknown>> | undefined,
  read: (error: unknown) => string | undefined,
): string | undefined =>
  Object.entries(errors ?? {})
    .map(([path, error]) => {
      const message = read(error);

      return message === undefined ? undefined : ${OF_GIVEN}(${
        byPath === "bracketed" ? 'path.replace(/\\[(\\d+)\\]/g, ".$1")' : "path"
      }, message);
    })
    .find((said) => said !== undefined);
`
}`;
};

/**
 * The form hook's part in it: its parameter, the lines that take the values
 * while the form is on screen, and the line that takes them again as it is
 * submitted. All three are empty for a form that is given none.
 *
 * Taken in an effect so that a rule between a given field and a typed one
 * is asked with the right value while somebody types. Taken again at the
 * submit because the module holds one set and a screen may draw the form
 * twice, one for each parent: what is sent is what the form that was
 * submitted was given, and not what the last one drawn was.
 *
 * The effect asks each value and not the object, which most callers write
 * where they draw the form and is a new one on every render.
 */
export const givenHook = (
  input: StateAdapterInput,
  names: StateNames,
): Readonly<{ parameter: string; effect: string; submit: string }> => {
  const given = givenOf(input);
  const reads = given
    .map(nameOf)
    .map((name) => (isIdentifier(name) ? `given?.${name}` : `given?.[${tsString(name)}]`))
    .join(", ");

  return given.length === 0
    ? { parameter: "", effect: "", submit: "" }
    : {
        parameter: `given?: ${names.givenType}`,
        effect: `
  // The form hands its own; anyone else who takes this handle (a page, to
  // reset it) hands none, and changes nothing.
  useEffect(() => {
    if (given !== undefined) ${HOLD_GIVEN}(given);
  }, [${reads}]);
`,
        submit: `
      // This form's own, where two of it are on one screen.
      if (given !== undefined) ${HOLD_GIVEN}(given);`,
      };
};
