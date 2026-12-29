import { camelCase } from "@formationjs/core";

/**
 * The name every generated module knows an authored schema by. It is the
 * module's own export name, except where that name is not there to be had:
 *
 * - A default export has none.
 * - One that begins with the record's name is in the way of what is generated
 *   beside it. `export const User = z.object(...)` beside `type User` is the
 *   idiom of Zod's own documentation, and the record type is `User` too;
 *   `ProfileForm` is the component.
 * - `profileForm` is the form itself, as a form library holds it: the form's
 *   module declares it, and imports the schema.
 * - `userInputSchema` is the resource's own, made from the schema.
 * - `z` is Zod, `checked` the schema as a form asks it, and a word JavaScript
 *   keeps (`export { s as delete }`) names an export and nothing else.
 *
 * Those get the name a schema read from a document gets. Decided here, where
 * the schema module is written, so that no emitter has to know of a clash:
 * they all read `schemaExport`.
 */
export const schemaExportFor = (exportName: string, formName: string): string =>
  exportName === "default" ||
  exportName.startsWith(formName) ||
  exportName === `${camelCase(formName)}Form` ||
  exportName === `${camelCase(formName)}InputSchema` ||
  TAKEN.includes(exportName)
    ? `${camelCase(formName)}Schema`
    : exportName;

/** The line of the schema module that hands an authored schema on, under that name. */
export const reexport = (exportName: string, schemaExport: string, from: string): string =>
  exportName === schemaExport
    ? `export { ${schemaExport} } from ${from};\n`
    : `export { ${exportName} as ${schemaExport} } from ${from};\n`;

const TAKEN: readonly string[] = [
  "z",
  "checked",
  ..."await break case catch class const continue debugger delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(
    " ",
  ),
];
