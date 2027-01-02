import { camelCase, isIdentifier, splitWords, tsString, unusedName } from "@formationjs/core";
import type { KeyType, Resource } from "@formationjs/resource";

/**
 * Every identifier a resource's server modules declare, derived from the
 * resource's name in one place. The kit writes these names and the binding
 * advertises them, so an API adapter and a database adapter cannot disagree
 * about what the repository type is called. It is the server-side twin of
 * `state-kit`'s `stateNames`, and it buys the same thing: swapping `--api` or
 * `--db` leaves an app's own imports of `OrderRepository` or `Order` alone.
 */
export type ServerNames = Readonly<{
  /** Validator of what a client sends. */
  inputSchema: string;
  /** A stored record. */
  recordType: string;
  inputType: string;
  /** What a revise is sent: any of the input's fields. A type in the client, a schema in the description. */
  patchType: string;
  keyType: string;
  /** The values and the ranges a list is narrowed to; only declared when a field can narrow one. */
  filterType: string;
  sortType: string;
  /** A place in a list, which a list is read on from; only declared with a list. */
  placeType: string;
  listQueryType: string;
  pageType: string;
  createResultType: string;
  /** What a replace comes to; only declared with an update. */
  updateResultType: string;
  /** The fields that hold another record's key; only declared where a write can point at nothing. */
  referenceType: string;
  /** The fields that say their value is no other record's (`Resource.uniques`). */
  uniqueType: string;
  /** What points at a record, that it is not removed for; only declared where something can. */
  referrerType: string;
  /** The in-memory repository with what the app's other ones ask of it; only declared where they do. */
  memoryRepositoryType: string;
  /** What a revise is handed to decide with, and what it comes to; only declared with an update. */
  changeType: string;
  revisionType: string;
  /** What a remove is handed to decide with, and what it comes to; only declared with a delete. */
  partingType: string;
  removalType: string;
  /**
   * What a revise and a remove are refused with: the type parameter of the
   * four types above and of the two methods. Within its reach nothing else has
   * its name, so where a resource is called `Refusal` it is the parameter that
   * is called something else, which no file but the repositories' sees.
   */
  refusalType: string;
  /** What says a record may go; only declared where a rule says whose a record is to delete. */
  leaveType: string;
  repositoryType: string;
  /** The values a `managed` function supplies; only declared when one is needed. */
  managedType: string;
  memoryRepository: string;
  /** One thing wrong with a request; only declared when an operation can refuse one. */
  issueType: string;
  /** One thing wrong with a file of records, with the row it is in; only declared with a create. */
  rowIssueType: string;
  /** What storing a file's records came to; only declared with a create. */
  importResultType: string;
  /** Why one of a file's records was not stored; only declared where one can be refused. */
  importRefusalType: string;
  /** What an answer that is not a success carries. */
  problemType: string;
  /** An HTTP answer as data: what every handler resolves. */
  answerType: string;
  /** What a request to follow the list is answered with; only declared where it can be followed. */
  followAnswerType: string;
  handlersType: string;
  handlersFactory: string;
  /**
   * The function an API adapter exports to turn a repository into routes. The
   * name is the kit's, so an app mounts a resource the same way whichever
   * adapter wrote its routes.
   */
  routesFactory: string;
  /** The function that describes the routes as part of an OpenAPI document. */
  openApiFactory: string;
  /** Two request bodies the input validator accepts; only declared when they could be made. */
  example: string;
  /** The changes to the example that the validator refuses, one rule broken by each. */
  refused: string;
  /**
   * The route parameter a record's key is read from: `orderKey`, in
   * `/:orderKey` and in the description's `/{orderKey}`.
   *
   * The resource's own name and not `id`, because routes are mounted under
   * other routes. A framework that hands a route its parents' parameters with
   * its own (Hono does) reads the parent's under a shared name: mounted at
   * `/shops/:id/products`, a product read by `id` was the product whose key
   * was the shop's. A name is the kit's to choose once, here, so that every
   * binding and the description spell the same one.
   */
  keyParameter: string;
}>;

/** The modules the kit writes, relative to the resource's folder, without extension. */
export const MODEL_MODULE = "model";
export const REPOSITORY_MODULE = "repository";
export const HANDLERS_MODULE = "handlers";
/** The module an API adapter writes: the same name for every one of them. */
export const ROUTES_MODULE = "routes";
export const OPENAPI_MODULE = "openapi";
export const EXAMPLE_MODULE = "example";
/**
 * The module that stands in for the repository's and the handlers' where a
 * resource's TypeScript is the half a browser is sent and its routes are in
 * another language (`emitWebKit`): the types a client is written in terms of
 * and nothing that runs. Not written beside TypeScript routes, whose own
 * modules declare the same types.
 */
export const TYPES_MODULE = "types";

/**
 * The two types a guarded resource's handlers module declares for who is
 * calling. One name each for every resource, and not one derived from the
 * resource's: they are the same two shapes whichever resource declares them,
 * and an app writes one `identify` for all of them (as it has one `SqlClient`).
 * Both are names no resource can have (`@formationjs/resource`'s reserved list).
 */
export const CALLER_TYPE = "Caller";
export const IDENTIFY_TYPE = "Identify";

/**
 * The two types a resource's writes are put on record through: what one entry
 * says, and where entries go. Like the caller's two, they have the same names
 * in every module that declares them, so that the app's one `audit` fits every
 * resource's.
 */
export const AUDIT_ENTRY_TYPE = "AuditEntry";
export const AUDIT_TYPE = "Audit";

/**
 * How a request arrived: which request it was and where it came from, which a
 * binding hands a handler and the handler puts on record (`emit-arrival.ts`).
 * One name in every module that declares it, for the reason the two above
 * have one, and a name no resource can have. `Arrived` and not `Arrival`: the
 * second is a thing a schema is quite likely to be of (a flight's, a
 * shipment's), and a name refused here is a resource somebody cannot have.
 */
export const ARRIVED_TYPE = "Arrived";

/**
 * What following a list is given by whoever runs the service: when it is about
 * to stop, and the time. One name in every followed resource's handlers and in
 * the app, and a name no followed resource can have (`FOLLOWED_NAMES`).
 */
export const FOLLOWING_TYPE = "Following";

export const serverNames = (resource: Resource): ServerNames => {
  const name = resource.name;

  return {
    inputSchema: `${camelCase(name)}InputSchema`,
    recordType: name,
    inputType: `${name}Input`,
    patchType: `${name}Patch`,
    keyType: `${name}Key`,
    filterType: `${name}Filter`,
    sortType: `${name}Sort`,
    placeType: `${name}Place`,
    listQueryType: `${name}ListQuery`,
    pageType: `${name}Page`,
    createResultType: `${name}CreateResult`,
    updateResultType: `${name}UpdateResult`,
    referenceType: `${name}Reference`,
    uniqueType: `${name}Unique`,
    referrerType: `${name}Referrer`,
    memoryRepositoryType: `Memory${name}Repository`,
    changeType: `${name}Change`,
    revisionType: `${name}Revision`,
    partingType: `${name}Parting`,
    removalType: `${name}Removal`,
    refusalType: unusedName("Refusal", [name], () => "Refused"),
    leaveType: `${name}Leave`,
    repositoryType: `${name}Repository`,
    managedType: `${name}Managed`,
    memoryRepository: `createMemory${name}Repository`,
    issueType: `${name}Issue`,
    rowIssueType: `${name}RowIssue`,
    importResultType: `${name}ImportResult`,
    importRefusalType: `${name}ImportRefusal`,
    problemType: `${name}Problem`,
    answerType: `${name}Answer`,
    followAnswerType: `${name}FollowAnswer`,
    handlersType: `${name}Handlers`,
    handlersFactory: `create${name}Handlers`,
    routesFactory: `create${name}Routes`,
    openApiFactory: `${camelCase(name)}OpenApi`,
    example: `${camelCase(name)}Example`,
    refused: `${camelCase(name)}Refused`,
    keyParameter: `${camelCase(name)}Key`,
  };
};

/** "PurchaseOrder" → "purchase order", for comments and messages in generated code. */
export const nounOf = (resource: Pick<Resource, "name">): string =>
  splitWords(resource.name)
    .map((word) => word.toLowerCase())
    .join(" ");

// Exhaustive on purpose: a new key type has to say what TypeScript calls it.
const KEY_TYPES: Readonly<Record<KeyType, string>> = {
  uuid: "string",
  string: "string",
  integer: "number",
};

export const keyTypeText = (resource: Pick<Resource, "key">): string =>
  KEY_TYPES[resource.key.type];

const quote = (value: string): string => tsString(value);

/** `record.id`, or `record["order-id"]` for a name that is not an identifier. */
export const access = (target: string, property: string): string =>
  isIdentifier(property) ? `${target}.${property}` : `${target}[${quote(property)}]`;

/** An object-literal or type-literal key. */
export const keyText = (property: string): string =>
  isIdentifier(property) ? property : quote(property);
