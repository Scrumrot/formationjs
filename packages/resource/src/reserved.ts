/**
 * The names a resource cannot have, because the modules generated for it
 * already mean something else by them.
 *
 * A resource's record type is exported under the resource's bare name
 * (`Order`) and imported under it by the modules beside it. A resource called
 * `Record` therefore puts its own `Record` in scope of a module that writes
 * `Record<string, unknown>`, and the module stops compiling ("Type 'Record' is
 * not generic"). One called `Date` is worse, because it does compile: the
 * client's `T extends Date ? string : ...` then asks about the record and not
 * about a date, and every reply is quietly mistyped.
 *
 * The list is here, in the one package every server generator depends on,
 * because the names come from all of them and a name has to be refused before
 * any of them runs. It is not maintained by memory. The golden project
 * (examples/golden-api/src/names.test.ts) reads every identifier the committed
 * generated modules look up in scope and fails for one that is neither derived
 * from its own resource's name nor refused here, so an emitter that starts
 * using a new global shows up as a failing test and a line to add.
 *
 * Not every name here breaks something today. TypeScript keeps values and
 * types apart, so a record type called `Map` or `COLUMNS` and a module that
 * says `new Map()` or declares a constant `COLUMNS` compile side by side. They
 * are refused all the same. The generated files are the user's to edit, and a
 * module in which `Map<string, number>` means a record is a trap laid for the
 * first edit; and the rule a person can remember is "not a name the modules
 * use", not "not a name they use in a type position".
 *
 * Refusing costs a user one `--name`. The alternative, aliasing the record
 * type in each module that needs the global, has to be repeated in every
 * emitter of every adapter and still cannot help `Readonly` or `Promise`,
 * which break the model module's own declaration of the type.
 */
export const RESERVED_NAMES: readonly string[] = [
  // TypeScript's and the platform's own, which generated modules name in a
  // type or call by name. The last five are not used yet and are the next
  // ones an emitter would reach for; a name a user could have had yesterday
  // and not today is worse than five they never could.
  "Array",
  // Asked whether what a parser left is bytes (`ArrayBuffer.isView`), by the
  // Express routes. `instanceof Uint8Array` asks which set of globals made
  // the bytes, and under a second set (a test under jsdom) the answer is no.
  "ArrayBuffer",
  "BigInt",
  "Blob",
  "Date",
  "JSON",
  "Map",
  "Math",
  "NonNullable",
  "Number",
  "Object",
  "Pick",
  "Promise",
  "Readonly",
  "ReadonlyMap",
  "Record",
  "RegExp",
  "Request",
  "RequestInit",
  "Response",
  "String",
  "Symbol",
  "TextDecoder",
  "TextEncoder",
  "URLSearchParams",
  "Uint8Array",
  "Boolean",
  "Error",
  "Omit",
  "Partial",
  "Set",
  // Imported from a web framework, by the routes and by the module that
  // mounts them. `IncomingMessage` is Node's, and is what Fastify hands a
  // body's parser.
  "Context",
  "Express",
  "FastifyInstance",
  "FastifyPluginAsync",
  "FastifyReply",
  "FastifyRequest",
  "Hono",
  "IncomingMessage",
  "Router",
  // Declared by a generated module itself: the app, the Postgres repository,
  // the handlers, the client. Types (`Row`, `SqlClient`) collide with the
  // record type outright, and so does a constant a module exports
  // (`MALFORMED`); the other constants are here by the rule above.
  "AccessGrant",
  "ApiInfo",
  "Arrived",
  "Audit",
  "AuditEntry",
  "Caller",
  "Described",
  "Identify",
  "Managed",
  "Repositories",
  "ResourceExample",
  "Row",
  "SqlClient",
  "COLUMNS",
  "COUNT",
  "CREATE",
  "LIST",
  "READ",
  "REMOVE",
  "UPDATE",
  "MALFORMED",
  "FORBIDDEN",
  "MAY",
  "UNAUTHENTICATED",
  "UUID",
  "Held",
  "CONTENDED",
  "ATTEMPTS",
  "CHANGED",
  "HELD",
  "OWNED",
  "REVISE",
  "FILTERS",
  "Narrowing",
  "WHOLE",
  "SORTED",
  "SORTS",
  // What a cursor may hold for each field of a place in a list.
  "PLACED",
  "OnTheWire",
  "UNDECODED",
  // What a list answered as CSV is written with.
  "FORMULA",
  "UNQUOTED",
  // What a route hands the handlers in place of a body it did not read,
  // because the request did not call it one this takes.
  "UNSUPPORTED",
  // What a file of records taken in is read with.
  "CsvCell",
  "CsvReading",
  "CsvRow",
  // Which records a caller is given. The app publishes the rules under a type
  // of that name, and takes each repository in memory as what its factory
  // returns, since one is asked by another whether a caller is given a record.
  // The other two are statements a Postgres repository declares only where a
  // record points at one that is not every caller's: why nothing was stored,
  // asked after an insert that stored nothing. No committed example has a
  // rule, so the golden project's test never meets them, and
  // `laws/keeping.test.ts` reads the modules of projects that have rules. It
  // meets `SEEN`. `TAKEN` is written only under a key a client chooses, which
  // the projects it makes do not have.
  "RecordRule",
  "ReturnType",
  "SEEN",
  "TAKEN",
  // What a schema reads a field by where the field has a name every object
  // inherits (`toString`): found by the same reading, and nothing to do with
  // rules. No committed example has such a field either.
  "Reflect",
  // Not used themselves: a name *derived* from them is. A resource called
  // `Sql` would have a client type `SqlClient`, which the Postgres repository
  // module exports from the same folder; one called `OnThe` a wire type
  // `OnTheWire`, which the client module declares for its own use.
  "OnThe",
  "Sql",
];

export const isReservedName = (name: string): boolean => RESERVED_NAMES.includes(name);
