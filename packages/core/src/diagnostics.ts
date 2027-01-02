/**
 * Ingest is lossy by nature — JSON Schema drops custom messages, Yup has no
 * schema export at all, OpenAPI has vendor extensions nobody agrees on. The
 * pipeline therefore never throws on "we couldn't represent that"; it returns
 * the loss as data so the CLI can print it and the user can decide.
 *
 * Throwing is reserved for operator error at a process boundary: unreadable
 * config file, output directory that refuses to be written.
 */

/** Codes are a closed union so they stay greppable and can't drift into prose. */
export type DiagnosticCode =
  // Ingest
  | "schema/unreadable"
  | "schema/no-routes"
  | "schema/route-passed-over"
  | "schema/unsupported-node"
  | "schema/message-lost"
  | "schema/ref-unresolved"
  | "schema/dialect-approximated"
  | "schema/blank-allowed"
  // What a schema's text holds that cannot be seen, or reads as something it
  // is not (see `schema-text.ts`). The first two stop a run; the others are
  // said beside what was written. Two names that read as one are refused and
  // two values that do are written, so they are two codes: a code is one
  // severity, and whoever filters a run's output by code relies on that.
  | "schema/hidden-character"
  | "schema/look-alike"
  | "schema/look-alike-values"
  | "schema/not-normalized"
  | "schema/mixed-script"
  | "schema/text-escaped"
  // A keyword of formation's own (`x-formation-…`) that nothing reads, or
  // one that holds what it cannot mean. Both stop a run: a hint that is
  // misspelt and passed over is a rule the author believes is kept.
  | "schema/keyword-unknown"
  | "schema/keyword-unusable"
  // Stack selection
  | "stack/unknown-option"
  | "stack/incompatible"
  // Emit
  | "emit/capability-unsupported"
  | "emit/branch-conflict"
  | "emit/placeholder-required"
  // A choice one of whose options is the empty text, which is also how a
  // control holds nothing chosen: the form is written, and cannot show that
  // option as chosen. See `blankOption` in assemble.ts.
  | "emit/blank-option"
  // A note, beside Rust that was written: see `lintNote` in api-axum.
  | "emit/identifier-lints"
  // The run: what stops a delivery, or qualifies it, that is neither the schema's
  // doing nor the stack's. Another run in the way, a file system that refuses, a
  // formatter that cannot be loaded, and what a run replaced or left behind.
  | "run/in-progress"
  | "run/io"
  | "run/outside"
  | "run/formatter-config"
  | "run/output-unparseable"
  | "run/unexpected"
  | "run/replaced"
  | "run/left-in-place"
  // `--help` or `--version` beside `--json`: nothing was run, and nothing
  // was misspelt either. It had the code of an unknown option, so a caller
  // going by codes could not tell asking for help from a typo.
  | "run/answered-in-text"
  // Resource: a schema read as a stored entity, and the server code for it
  | "resource/no-fields"
  | "resource/key-unusable"
  | "resource/name-reserved"
  | "resource/plural-unusable"
  | "resource/option-unstorable"
  | "resource/default-ignored"
  | "resource/column-name-shared"
  | "resource/read-only-nested"
  | "resource/managed-unfilled"
  | "resource/input-derived"
  | "resource/not-json"
  | "resource/stored-as-document"
  | "resource/constraint-not-enforced"
  | "resource/example-missing"
  | "resource/example-ignored"
  | "resource/reference-unusable"
  // A field said to be filled with who is calling (`x-formation-caller`)
  // that cannot be: it is not a record's own required, read-only, plain
  // text, or nothing in the project knows who is calling.
  | "resource/caller-unusable"
  // A field said to be a record's state (`x-formation-moves`) that cannot
  // be: it is not a closed set of text with a default, it is not a client's
  // to write, or a move names a word the field does not have.
  | "resource/moves-unusable"
  // A field said to hold a value no other record has (`x-formation-unique`)
  // that cannot be held to it: it or a field it names is not one column of
  // the record, or is the key, or the same fields are said twice.
  | "resource/unique-unusable"
  // The text of a unique constraint may be longer than an entry of the index
  // behind it can hold: it states no maximum length, or one too long.
  | "resource/unique-unbounded"
  // A resource with a unique constraint takes no file of records, for now.
  | "resource/import-left-out"
  // The field a record is known by where another points at it, stated and
  // not one that can be shown as a line of text.
  | "resource/label-unusable"
  // A list said to be followed that cannot be: there is none, a new record
  // does not come last in it, or it is not read on from a cursor.
  | "resource/follow-unusable"
  // A warning, on every run: a followed list that keeps records from some of
  // its callers was given a wake because its config asked for one, and what
  // the time of their own next record can then show.
  | "resource/follow-shows-writes"
  // Project: a directory of resources described by one config file
  | "project/config-missing"
  | "project/config-invalid"
  | "project/directory-in-use"
  | "project/name-invalid"
  | "project/cli-range-invalid"
  | "project/resources-unusable"
  // Beside a project that was created: a schema that says no name a resource
  // can have whole, and what its resource is called instead.
  | "project/resource-named"
  | "project/template-invalid"
  | "project/access-started"
  // What `add --like` took from another entry of the config, and beside a
  // refusal, which of the refused lines it was that took them.
  | "project/copied"
  // What `add` of a schema the config has already left as the entry had it,
  // since no flag of the run named it.
  | "project/entry-kept"
  // A list is followed, and the entry point the project was created with does
  // not close its streams when the process stops: the lines that do.
  | "project/follow-unclosed"
  // The pages read through a cache ("data"), and the project's package.json
  // does not list the library they import: the command that adds it.
  | "project/data-uninstalled"
  | "project/schema-passed-over"
  | "project/adopt-refused"
  | "project/adopted"
  | "project/upgrade-refused"
  | "project/upgraded"
  | "project/upgrade-left"
  | "project/resource-unguarded"
  | "project/resource-unrecorded"
  // What a config says under "records", of which records a caller is given,
  // held against the schemas and the access rules and found to be something
  // no generated code could keep. It stops a run, as a rule that is passed
  // over is one its author believes is enforced.
  | "project/records-unusable"
  // What a config says under "moves", of who may make which move of a
  // record's state, held against the schema and found to grant nothing that
  // could be kept. It stops a run for the reason a record rule does.
  | "project/moves-unusable"
  // A note, beside a form that was written: the fields its layout names in no
  // section, which are drawn after the sections and never dropped.
  | "project/layout-unplaced"
  // Beside a theme that was written: a token of it that the project's UI
  // library has no place for, so that it changes nothing.
  | "project/theme-unused"
  // GraphQL: a project's resources as one schema, beside the routes. The
  // first two stop it: two things of one name, and a schema with nothing to
  // ask for. The rest are said beside a schema that was written, and are
  // what it does not say that the routes do: a field, a whole resource, a
  // choice held as plain text or a number, something a list is narrowed or
  // sorted by, the record a field points at, a nested value that can be read
  // and not sent, a write, a record's version, and to a gateway a record's key.
  | "graphql/name-taken"
  | "graphql/nothing-to-ask"
  | "graphql/field-left-out"
  | "graphql/resource-left-out"
  | "graphql/enum-as-text"
  | "graphql/argument-left-out"
  | "graphql/reference-unnamed"
  | "graphql/input-left-out"
  | "graphql/mutation-left-out"
  | "graphql/version-unnamed"
  | "graphql/entity-unkeyed"
  // And one said beside a project that serves its schema: the package the
  // generated modules import (of a service in Rust, a crate they use) is not
  // among the project's dependencies.
  | "graphql/package-missing"
  // Tools for an agent: a project's own MCP endpoint could not be written,
  // because two tools would have one name or a name is one no client takes.
  | "mcp/name-taken"
  | "mcp/name-unusable"
  // Migration: from the tables a database has to the ones the schemas describe
  | "migration/destructive"
  | "migration/not-attempted"
  | "migration/snapshot-invalid"
  // Suggest: the one command that asks a service, and what stops it asking
  | "suggest/no-key"
  | "suggest/unanswered"
  // Dump: schemas read from what `pg_dump --schema-only` printed. The first
  // three stop a run; every other one is said beside the schemas written, and
  // is what the dump did not say or what could not be carried over. Those
  // under `dump/question-` are what a column's type cannot say and its name
  // suggests, each with what to write if the answer is yes.
  | "dump/unreadable"
  | "dump/table-unknown"
  | "dump/schema-exists"
  | "dump/statement-unread"
  | "dump/too-many"
  | "dump/table-left-out"
  | "dump/table-reshaped"
  | "dump/column-left-out"
  | "dump/check-dropped"
  | "dump/pattern-dialect"
  | "dump/default-dropped"
  | "dump/server-filled"
  | "dump/type-changed"
  | "dump/key-named"
  | "dump/resource-named"
  | "dump/plural-named"
  | "dump/name-kept"
  | "dump/name-changed"
  | "dump/reference-dropped"
  | "dump/delete-rule"
  | "dump/unique-nulls"
  | "dump/unique-partial"
  | "dump/unique-expression"
  | "dump/unique-compared"
  | "dump/unique-column"
  | "dump/unique-crowded"
  | "dump/unique-unbounded"
  | "dump/unique-deferred"
  | "dump/not-accepted"
  | "dump/question-email"
  | "dump/question-url"
  | "dump/question-phone"
  | "dump/question-secret"
  | "dump/question-multiline";

export type DiagnosticSeverity = "error" | "warning" | "info";

export type Diagnostic = Readonly<{
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  message: string;
  /** Field path this concerns, when it concerns one field rather than the document. */
  path?: readonly string[];
  /** Source file the diagnostic originated from, for multi-schema (bulk) runs. */
  source?: string;
}>;

/**
 * A pipeline stage's outcome. `ok` still carries diagnostics — the common case
 * is "we generated the form, and here are the four things we approximated",
 * which is a success that the user must still see.
 */
export type Outcome<T> =
  | Readonly<{ kind: "ok"; value: T; diagnostics: readonly Diagnostic[] }>
  | Readonly<{ kind: "failed"; diagnostics: readonly Diagnostic[] }>;

export const ok = <T>(value: T, diagnostics: readonly Diagnostic[] = []): Outcome<T> => ({
  kind: "ok",
  value,
  diagnostics,
});

export const failed = <T>(diagnostics: readonly Diagnostic[]): Outcome<T> => ({
  kind: "failed",
  diagnostics,
});

export const hasErrors = (diagnostics: readonly Diagnostic[]): boolean =>
  diagnostics.some((diagnostic) => diagnostic.severity === "error");
