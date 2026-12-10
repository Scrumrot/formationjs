import type { Access, Grant, Resource } from "@formationjs/resource";
import { closedWhereUnstated, isGuarded } from "@formationjs/resource";

import { rustString } from "./rust.js";

/**
 * Who is asking, and who an operation is open to, in Rust: the `Caller`,
 * `Identify` and access grants of the TypeScript output.
 *
 * They are declared once, by a project's app module, for the reason
 * `emit-audit.ts` gives: a Rust type is its name, and a caller identified for
 * one resource has to be the same type as a caller identified for the next,
 * or whatever identifies callers would be written once per resource.
 *
 * Unlike the audit types, nothing declares them for a resource generated on
 * its own. Rules about who may call are a project's (`"access"` in
 * formation.config.json, beside the `"auth"` that says how callers are
 * identified), and `formation resource` reads neither.
 *
 * An app declares them whether or not its project identifies callers, as a
 * TypeScript app does. `src/main.rs` is written once and is the project's
 * from then on, so what it hands the app has to be the same thing on the day
 * `"auth"` is turned on as on the day before.
 */

/**
 * What a project that identifies its callers says of one resource: where the
 * access types are declared, and who may do what.
 */
export type AccessSource = Readonly<{
  /** The module, as a path from the crate: `crate::app`. */
  from: string;
  /** The scheme a 401 names in `WWW-Authenticate`. */
  challenge: string;
  /** Who each of the resource's operations is open to. */
  access: Access;
}>;

/**
 * The names a guarded resource's handlers take from the app. `Identify` is
 * not used by them and is asked of them all the same, by the routes: the
 * handlers are the one place the routes ask for anything.
 *
 * `Grant` is not among them, though the handlers use it. They write it by its
 * whole path (`crate::app::Grant`), because a name brought into a module is
 * a name no record in that module can have, and `Grant` is a likely thing to
 * call a resource in a service that has roles. `Caller` and `Identify` are
 * names no resource has in any target (`RESERVED_NAMES` in
 * `@formationjs/resource`).
 */
export const ACCESS_NAMES: readonly string[] = ["Caller", "Identify"];

/**
 * Whether any of the resource's operations asks who is calling. One open to
 * anyone throughout is generated as it would be with no rules at all, as the
 * TypeScript output is.
 */
export const guards = (access: AccessSource | undefined): access is AccessSource =>
  access !== undefined && isGuarded(access.access);

/**
 * The grant of each operation the resource has. One the rules leave out is
 * closed to everybody and not open to anybody: see `closedWhereUnstated`.
 */
export const grantsOf = (resource: Resource, access: AccessSource): Access =>
  closedWhereUnstated(access.access, resource.operations);

/** `MAY_CREATE`: the constant a handler asks its grant by. */
export const mayName = (operation: string): string => `MAY_${operation.toUpperCase()}`;

/**
 * A grant as the Rust that says it. `type` is how the place it is written
 * names the type: `Grant` in the app module, which declares it, and its whole
 * path in a resource's handlers (see `ACCESS_NAMES`).
 */
export const grantSource = (grant: Grant | undefined, type = "Grant"): string => {
  if (grant === undefined) return `${type}::Anyone`;

  switch (grant.kind) {
    case "anyone":
      return `${type}::Anyone`;
    case "signed-in":
      return `${type}::SignedIn`;
    case "roles":
      return `${type}::Roles(&[${grant.roles.map(rustString).join(", ")}])`;
  }
};

/**
 * The declarations, for an app module. Whoever includes them brings `Future`
 * and serde's `Serialize` into scope.
 */
export const accessDeclarations: readonly string[] = [
  "/// Who is asking: nobody the app could identify, or someone, as the name",
  "/// whatever identifies them knows them by and the roles it says they hold.",
  "#[derive(Debug, Clone, PartialEq, Eq, Serialize)]",
  '#[serde(tag = "kind", rename_all = "lowercase")]',
  "pub enum Caller {",
  "Anonymous,",
  "Identified {",
  "subject: String,",
  "roles: Vec<String>,",
  "/// Who vouched for them, where whatever identifies callers is told whose",
  "/// word to take and holds them to it: the authority that issued the",
  "/// certificate they were let in by, as the proxy in front names it. It",
  "/// goes on record with everything they change, because the same name",
  "/// under another authority is not the same proof of who somebody is.",
  "/// `None` where no issuer is asked for, and then it is not written out.",
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "issuer: Option<String>,",
  "},",
  "}",
  "",
  "/// Who an operation is open to: anyone, whoever the app could identify, or",
  "/// whoever holds any one of some roles.",
  "#[derive(Debug, Clone, Copy, PartialEq, Eq)]",
  "pub enum Grant {",
  "Anyone,",
  "SignedIn,",
  "Roles(&'static [&'static str]),",
  "}",
  "",
  "/// Why the app could not find out who is asking. It is the server's failure",
  "/// and not the caller's, and is answered as one (500).",
  "pub type IdentifyError = Box<dyn std::error::Error + Send + Sync>;",
  "",
  "/// Finds out who sent a request, from its headers: it is handed a way to read",
  "/// one by name. It answers `Caller::Anonymous` for a request with no proof of",
  "/// who sent it and for one whose proof does not hold, and fails only when it",
  "/// could not find out.",
  "///",
  "/// `Clone`, because every resource's routes hold one: see `Audit`.",
  "pub trait Identify: Clone + Send + Sync + 'static {",
  "fn identify(",
  "&self,",
  "header: &(dyn Fn(&str) -> Option<String> + Sync),",
  ") -> impl Future<Output = Result<Caller, IdentifyError>> + Send;",
  "}",
  "",
  "/// Every caller is nobody: what an app goes by when it is not told how to find",
  "/// out. An entry point that forgot to say serves 401s, and not every record.",
  "#[derive(Debug, Clone, Copy, Default)]",
  "pub struct Unidentified;",
  "",
  "impl Identify for Unidentified {",
  "async fn identify(",
  "&self,",
  "_header: &(dyn Fn(&str) -> Option<String> + Sync),",
  ") -> Result<Caller, IdentifyError> {",
  "Ok(Caller::Anonymous)",
  "}",
  "}",
  "",
  "/// A way of finding out that may not be there: with none, every caller is",
  "/// nobody. It is what lets an entry point hand over whatever its settings",
  "/// came to, and be one program whether or not callers are identified.",
  "impl<I: Identify> Identify for Option<I> {",
  "async fn identify(",
  "&self,",
  "header: &(dyn Fn(&str) -> Option<String> + Sync),",
  ") -> Result<Caller, IdentifyError> {",
  "match self {",
  "Some(identify) => identify.identify(header).await,",
  "None => Ok(Caller::Anonymous),",
  "}",
  "}",
  "}",
  "",
];

/**
 * How a request's headers are read to find out who sent it: a header that
 * arrives more than once is read as one that did not arrive. The counterpart
 * of the `sentOnce` every TypeScript binding is given, for the reason given
 * there (`emit-headers.ts` in the server kit): behind a proxy that adds its
 * header where it should have written over the caller's, one of two values is
 * the caller's own, and `HeaderMap::get` answers with the first.
 *
 * Declared by each module that reads a request's headers, and private to it:
 * the app's, each guarded resource's routes, and the routes of each resource
 * that puts its requests on record, which read what the headers said of where
 * a request came from (`Arrived`, in `emit-audit.ts`). It is a few lines, and a
 * function the routes took from the app would be one more thing a resource's
 * folder needs from outside itself.
 *
 * Whoever includes it brings `HeaderMap` into scope.
 */
export const sentOnce: readonly string[] = [
  "/// What a header says, where it was sent once. `None` for a header that was",
  "/// not sent, and for one that was sent more than once: behind a proxy that",
  "/// adds its header where it should have written over the caller's, one of",
  "/// the two is the caller's own. Nothing says which, so neither is believed.",
  "///",
  "/// A header that is not plain text is read as one that was not sent. Guessing",
  "/// at what it says could take one name for another.",
  "fn sent_once(headers: &HeaderMap, name: &str) -> Option<String> {",
  "let mut sent = headers.get_all(name).iter();",
  "",
  "match (sent.next(), sent.next()) {",
  "(Some(value), None) => value.to_str().ok().map(str::to_string),",
  "_ => None,",
  "}",
  "}",
  "",
];
