import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import { planMigration, tableDefinition } from "@formationjs/db-postgres";
import type { Resource } from "@formationjs/resource";
import type { MigrationInput, MigrationOutput } from "@formationjs/server-kit";

import { folderClashes } from "./model.js";

/**
 * A resource's tables as a Liquibase changelog.
 *
 *     db/changelog/db.changelog-master.yaml       everything in the folder beside it, by name
 *     db/changelog/migrations/0001_….sql          one changeset: formation's migration, wrapped
 *     db/changelog/migrations/snapshot.json       what the next migration is worked out from
 *
 * The planner is the one every target uses, and so is the SQL. What is added
 * is the two lines Liquibase reads a file by, and a way of keeping Liquibase
 * from reading anything else.
 *
 * What is designed against is a changed checksum. Liquibase keeps one for each
 * changeset a database has had, and refuses to start on a file that no longer
 * has it. So a migration is written once: this answers with the new one and
 * never with one that exists. The master names a folder and not its files, so
 * it does not change either. And a changeset is known by three things that
 * hold still however the project is laid out or started: the migration's own
 * name, this author, and a path that is only the file's name
 * (`logicalFilePath`), where Liquibase would otherwise take the path the file
 * was found at.
 */

/** What Liquibase reads a database's history from: the changelog, and the folder of migrations. */
export const CHANGELOG_FOLDER = "src/main/resources/db/changelog";

/** Where migrations are, for whoever lists the files there and reads the snapshot. */
export const MIGRATIONS_FOLDER = `${CHANGELOG_FOLDER}/migrations`;

export const CHANGELOG_AUTHOR = "formation";

const MASTER = `# Every migration in the folder, in the order of their names. A new one is a new file there, and
# this file stays as it is. One that a database has had must stay as it was when it ran: Liquibase
# keeps its checksum, and the service does not start where it differs.
databaseChangeLog:
  - includeAll:
      path: migrations/
      relativeToChangelogFile: true
      endsWithFilter: .sql
      errorIfMissingOrEmpty: false
`;

/**
 * The words that make a comment an instruction to Liquibase, at its start and
 * in any case. The names are its parser's (`AbstractFormattedChangeLogParser`
 * in 5.0.5), cut to where the shortest of each family ends.
 */
const INSTRUCTION =
  /^\s*-+\s*(?:liquibase|property|changeset|rollback|precondition|comment|validchecksum|ignore)/i;

/**
 * The one instruction that is not a line of dashes: a line that ends so opens a rollback, and
 * every line after it is taken out of the statement until one ends a block comment. It is
 * looked for at the end of a line and not as the whole of one, which is the wider reading of
 * the parser's pattern.
 */
const BLOCK_INSTRUCTION = /\/\*\s*liquibase\s*rollback\s*$/i;

/** What stands in SQL as itself, a comment to its line's end, or a character of the rest. */
const PIECE = /E'(?:[^'\\]|''|\\[\s\S])*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|[\s\S]/g;

/**
 * A literal with no `${` in it, which Liquibase would read a setting's name
 * after. It is the same text to Postgres, with the brace as its escape.
 * Liquibase has an escape of its own, and it is off unless a project turns it
 * on.
 */
const withoutSetting = (literal: string): string =>
  !literal.includes("${")
    ? literal
    : literal.startsWith("E'")
      ? literal.replaceAll("${", "$\\x7b")
      : `E${literal.replace(/\\/g, "\\\\").replaceAll("${", "$\\x7b")}`;

type Wrapped = Readonly<{
  sql: string;
  /** Each literal that has a line Liquibase would act on. */
  refused: readonly string[];
}>;

const wrappedPiece = (piece: string): Wrapped => {
  if (piece.startsWith("--")) {
    // The planner's own words, and a schema's names among them. None begins
    // so today, and a sentence added there should not have to know of this.
    const said = piece
      .replaceAll("${", "$ {")
      .replace(BLOCK_INSTRUCTION, (opened) => opened.replace("/*", "/ *"));

    return { sql: INSTRUCTION.test(said) ? `-- > ${said.slice(2).trim()}` : said, refused: [] };
  }

  const sql = piece.startsWith('"') ? piece : withoutSetting(piece);

  return {
    sql,
    // Liquibase reads line by line and does not know a literal when it is in
    // one. To change the line would be to change what is stored.
    refused:
      sql
        .split("\n")
        .slice(1)
        .some((line) => INSTRUCTION.test(line)) ||
      // Every line but the last, which ends with the rest of the statement and not here.
      sql
        .split("\n")
        .slice(0, -1)
        .some((line) => BLOCK_INSTRUCTION.test(line)) ||
      (piece.startsWith('"') && piece.includes("${"))
        ? [piece]
        : [],
  };
};

/** SQL with nothing in it that Liquibase reads as its own. */
export const unread = (sql: string): Wrapped => {
  const pieces = (sql.match(PIECE) ?? []).map(wrappedPiece);

  return {
    sql: pieces.map((piece) => piece.sql).join(""),
    refused: pieces.flatMap((piece) => piece.refused),
  };
};

const changeset = (path: string, sql: string): string => {
  const id = path.replace(/\.sql$/, "");

  return [
    "--liquibase formatted sql",
    "",
    // Whole, and as it is: Postgres is sent the text, and told where a
    // statement ends by its own rules and not by Liquibase's.
    `--changeset ${CHANGELOG_AUTHOR}:${id} splitStatements:false stripComments:false logicalFilePath:${path}`,
    sql,
  ].join("\n");
};

export type SpringMigrationsInput = Readonly<{
  /** Every resource with a table, whether or not it changed. */
  resources: readonly Resource[];
}> &
  /** As `MIGRATIONS_FOLDER` holds them. */
  Pick<MigrationInput, "previous" | "existing">;

export type SpringMigrationsOutput = Readonly<{
  /** The new migration where there is one, the snapshot, and the changelog that finds them. */
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

/**
 * What the planner every target uses made of the tables, as Liquibase reads
 * it. For whoever has planned already, as the CLI has: it asks the plan what a
 * rename would lose before anything is written.
 */
export const inLiquibase = (planned: MigrationOutput): SpringMigrationsOutput => {
  const { sql, refused } = unread(planned.migration?.content ?? "");
  const refusals = refused.map((text): Diagnostic => ({
    severity: "error",
    code: "emit/capability-unsupported",
    message: `The spring target cannot write this into a migration, because Liquibase would read a line of it as an instruction: ${JSON.stringify(text)}.`,
  }));
  const { migration, snapshot } = planned;

  return refusals.length > 0 || snapshot === undefined
    ? { files: [], diagnostics: [...planned.diagnostics, ...refusals] }
    : {
        files: [
          { path: `${CHANGELOG_FOLDER}/db.changelog-master.yaml`, content: MASTER },
          ...(migration === undefined
            ? []
            : [
                {
                  path: `${MIGRATIONS_FOLDER}/${migration.path}`,
                  content: changeset(migration.path, sql),
                },
              ]),
          { path: `${MIGRATIONS_FOLDER}/${snapshot.path}`, content: snapshot.content },
        ],
        diagnostics: planned.diagnostics,
      };
};

export const emitSpringMigrations = ({
  resources,
  previous,
  existing,
}: SpringMigrationsInput): SpringMigrationsOutput => {
  const clashes = folderClashes(resources);
  const made = inLiquibase(
    planMigration({ previous, existing, tables: resources.map(tableDefinition) }),
  );

  return clashes.length > 0 ? { files: [], diagnostics: [...made.diagnostics, ...clashes] } : made;
};
