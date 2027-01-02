import type { DatabaseAdapter } from "@formationjs/server-kit";

import {
  POSTGRES_REPOSITORY_MODULE,
  emitPostgresRepository,
  postgresRepositoryExports,
  postgresRepositoryNames,
} from "./emit-repository.js";
import { TABLE_FILE, emitTable, tableDefinition } from "./emit-table.js";

export {
  IMPORT_REFUSALS,
  askedFields,
  POSTGRES_REPOSITORY_MODULE,
  createAllNames,
  createAllSql,
  emitPostgresRepository,
  holdsJsonNull,
  isKey,
  listAfter,
  listOrder,
  sortOrders,
  listWhere,
  listWhereBefore,
  namesOne,
  narrowingParameters,
  placeParameter,
  postgresRepositoryExports,
  recordExpression,
  scopeTerm,
  seenTerm,
  stampExpression,
} from "./emit-repository.js";
export { recordJson, sentValue } from "./json-row.js";
export type { Snapshot } from "./emit-migration.js";
export { planMigration } from "./emit-migration.js";
export type {
  Check,
  Column,
  ColumnDefinition,
  ColumnStorage,
  EmittedTable,
  ForeignKey,
  Index,
  MappedColumn,
  TableDefinition,
  UniqueConstraint,
} from "./emit-table.js";
export {
  TABLE_FILE,
  columnLines,
  columnSql,
  columnsOf,
  // What a foreign key is called, from either end of it: what a repository in
  // another language lays a refused statement at, by the names these tables
  // give their keys.
  constraintsFrom,
  createTableSql,
  emitTable,
  foreignKeyFields,
  foreignKeySql,
  foreignKeysOf,
  ident,
  // What a field puts where two tables can meet: see the project's own checks.
  indexNames,
  indexSql,
  indexesOf,
  mappedColumns,
  pointingColumns,
  snake,
  tableDefinition,
  tableName,
  // What a unique constraint is called and the field it is of, for the same use as
  // `foreignKeyFields`.
  uniqueFieldConstraints,
  uniqueSql,
  uniquesOf,
} from "./emit-table.js";

export const postgresAdapter: DatabaseAdapter = ({ resource, server }) => {
  const table = emitTable(resource);

  return {
    files: [
      { path: TABLE_FILE, content: table.content },
      // The repository is written in terms of the model's types, so it exists
      // only where an API was generated to give it some.
      ...(server === undefined
        ? []
        : [
            {
              path: `${POSTGRES_REPOSITORY_MODULE}.ts`,
              content: emitPostgresRepository(resource, server),
            },
          ]),
    ],
    diagnostics: table.diagnostics,
    table: tableDefinition(resource),
    ...(server === undefined
      ? {}
      : {
          exports: postgresRepositoryExports(resource),
          repository: postgresRepositoryNames(resource),
        }),
  };
};
