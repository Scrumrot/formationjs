/**
 * The routes of an API formation did not write, as far as a client has to know
 * them to call them: what a document's `paths` say of one kind of record.
 *
 * Data, and here, because what reads it out of a document and what writes a
 * client from it are two packages that know nothing of each other.
 */

/** How a list is asked for one slice of itself. */
export type RemotePaging =
  /** It is not: every record comes in the one answer. */
  | Readonly<{ kind: "whole" }>
  | Readonly<{ kind: "offset"; limit: string; offset: string; most?: number }>
  /**
   * By number, the first being `first`. `most`, here and above, is the most
   * records the document lets one page be asked for.
   */
  | Readonly<{ kind: "page"; page: string; size: string; first: 0 | 1; most?: number }>;

/**
 * Where in an answer something is: the member that holds it, or nothing where
 * the answer is the thing itself.
 */
export type Held = string | undefined;

export type RemoteList = Readonly<{
  statuses: readonly number[];
  items: Held;
  /** The member that counts every record there is. Absent, the answer does not say. */
  total?: string;
  paging: RemotePaging;
  /** The query parameters that are not about paging, by name. */
  parameters: readonly string[];
}>;

/** An operation that answers with one record. */
export type RemoteRecord = Readonly<{ statuses: readonly number[]; record: Held }>;

export type RemoteRoutes = Readonly<{
  /** The collection's own path, with no slash at its end: `/contacts`. */
  collection: string;
  list?: RemoteList;
  read?: RemoteRecord;
  create?: RemoteRecord;
  /** Every field again (`PUT`), or the ones that change (`PATCH`). */
  update?: RemoteRecord & Readonly<{ method: "PUT" | "PATCH" }>;
  delete?: Readonly<{ statuses: readonly number[] }>;
  /**
   * The record's own fields that a create or an update sends, where the
   * document says what a body holds. The rest are the API's to fill.
   */
  accepts?: readonly string[];
}>;
