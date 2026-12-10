import type { PGlite } from "@electric-sql/pglite";
import type { Client, Pool, PoolClient } from "pg";

import type { SqlClient } from "./generated/orders";

// Never run. This file exists to be typechecked: the generated Postgres
// repository claims that a node-postgres `Pool` or `Client` and a PGlite
// instance already have the one method it asks for, and each line below is
// that claim stated to the compiler against the real package's own types.
// If a driver's signature moves, this stops compiling before a user's app does.

export const acceptsPool = (pool: Pool): SqlClient => pool;

export const acceptsClient = (client: Client): SqlClient => client;

/** A client checked out of a pool, which is what a transaction runs on. */
export const acceptsPoolClient = (client: PoolClient): SqlClient => client;

export const acceptsPGlite = (database: PGlite): SqlClient => database;
