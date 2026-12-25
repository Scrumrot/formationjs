import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Access, RecordScopes, ResourceOptions } from "@formationjs/resource";
import { EVERY_RECORD, resourceFromForm } from "@formationjs/resource";
import { FOLLOW } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { composeAxumApp } from "./emit-app.js";
import type { AxumInput, AxumOutput } from "./index.js";
import { FOLLOWED_TYPE_NAMES, emitAxumResource } from "./index.js";

// What is written for a list that can be followed, read as text: which files
// it is in, that a list nobody follows is written as it was, where a
// follower's records come from, and what is refused.
//
// What the text does is held where it runs. `examples/golden-rust` compiles a
// followed project under clippy, asks it what a story does not reach
// (`tests/following.rs`), and tells its handlers the stories the TypeScript
// handlers are told, to the byte (`spec/following.test.ts`). What is here is
// what reading says and running does not: a second source of records would
// pass every one of those until somebody was sent what they may not list.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "nullable" | "readOnly">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };

/** A record whose list is in the order it was made in, which is what can be followed. */
const STAMPED: readonly FieldNode[] = [
  field("text", text),
  field("createdAt", instant, { readOnly: true }),
];

const asked: Access = {
  list: { kind: "roles", roles: ["reader"] },
  read: { kind: "signed-in" },
  create: { kind: "signed-in" },
  update: { kind: "signed-in" },
  delete: { kind: "signed-in" },
};

/** The ways a project can stand over a resource: alone, under an app, and under one that asks who is calling. */
const ALONE: Partial<AxumInput> = {};
const UNDER_AN_APP: Partial<AxumInput> = { audit: { from: "crate::app" }, library: true };
const GUARDED: Partial<AxumInput> = {
  ...UNDER_AN_APP,
  access: { from: "crate::app", challenge: "Bearer", access: asked },
};
const ON_RECORD: Partial<AxumInput> = { ...GUARDED, audited: "reads-and-writes" };

const emitted = (
  options: ResourceOptions,
  setting: Partial<AxumInput> = ALONE,
  name: string = "Notice",
): AxumOutput => {
  const outcome = resourceFromForm({ name, fields: STAMPED, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

  return emitAxumResource({
    resource: outcome.value,
    schemaOrigin: "generated",
    database: "postgres",
    openapi: true,
    ...setting,
  });
};

const fileOf = (output: AxumOutput, path: string): string =>
  output.files.find((file) => file.path === path)?.content ?? "";

const errorsOf = (output: AxumOutput): readonly (readonly [string, string])[] =>
  output.diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map(({ code, message }) => [code, message]);

/** How often a piece of text is in another. */
const count = (whole: string, part: string): number => whole.split(part).length - 1;

/**
 * An item of a module, from where it begins to where the next one does. What
 * the emitters write has no indentation yet (rustfmt gives it one when a
 * project is written), so an item ends where a line next begins one, or the
 * comment over one.
 */
const itemIn = (source: string, begins: string): string => {
  const from = source.indexOf(`\n${begins}`);

  if (from < 0) return "";

  const rest = source.slice(from + 1);
  const next = rest
    .slice(begins.length)
    .search(/\n(?:\/\/\/ |#\[|(?:pub )?(?:async )?fn |(?:pub )?struct |(?:pub )?enum |impl)/);

  return next < 0 ? rest : rest.slice(0, begins.length + next);
};

const SETTINGS = [
  { name: "alone", setting: ALONE },
  { name: "under an app", setting: UNDER_AN_APP },
  { name: "where callers are asked", setting: GUARDED },
  { name: "where what is listed is put on record", setting: ON_RECORD },
];

describe("a list that can be followed, in Rust", () => {
  it.each(SETTINGS)(
    "is in the files that have to do with a list, and in no other, $name",
    ({ setting }) => {
      const followed = emitted({ follow: true }, setting);
      const plain = emitted({}, setting);

      expect(errorsOf(followed)).toEqual([]);
      expect(followed.files.map(({ path }) => path)).toEqual(plain.files.map(({ path }) => path));
      expect(
        followed.files
          .filter((file) => file.content !== fileOf(plain, file.path))
          .map(({ path }) => path)
          .sort(),
      ).toEqual(["handlers.rs", "openapi.rs", "postgres.rs", "repository.rs", "routes.rs"]);
    },
  );

  // The promise to every project that follows nothing: its modules are the
  // ones it had. None of what a followed list is made of is in them, and
  // saying no aloud is saying nothing.
  it.each(SETTINGS)(
    "leaves a list nobody follows as it was written, to the byte, $name",
    ({ setting }) => {
      const plain = emitted({}, setting);

      expect(emitted({ follow: false }, setting).files).toEqual(plain.files);
      expect(plain.files.map(({ content }) => content).join("\n")).not.toMatch(
        /event-stream|Follow|follow\(|tokio|http_body|Method::GET/,
      );
      expect(plain.mount).not.toHaveProperty("followed");
      expect(emitted({ follow: true }, setting).mount).toMatchObject({ followed: true });
    },
  );

  // What a follower is sent is what the same caller's list would give them:
  // the one source of a follower's records is the repository's `follow`, which
  // is the list itself, and it is asked in one place.
  it.each(SETTINGS)("asks for a follower's records in one place, $name", ({ setting }) => {
    const output = emitted({ follow: true }, setting);
    const handlers = fileOf(output, "handlers.rs");

    expect(count(handlers, "repository.follow(")).toBe(1);
    expect(count(handlers, "repository.list(")).toBe(
      count(fileOf(emitted({}, setting), "handlers.rs"), "repository.list("),
    );
    expect(itemIn(handlers, "async fn look(")).toContain(
      ".through(async move { repository.follow(query).await })",
    );
    // In memory it is the list, asked in the list's own order from the place.
    expect(itemIn(fileOf(output, "repository.rs"), "async fn follow(")).toContain(
      [".list(NoticeListQuery {", "limit: query.limit,", "offset: 0,", "after: query.after,"].join(
        "\n",
      ),
    );
    // In Postgres it is the list's own statement, and nothing is counted.
    const statement = itemIn(fileOf(output, "postgres.rs"), "async fn follow(");

    expect(statement).toContain("sqlx::query_scalar(LIST)");
    expect(statement).not.toContain("COUNT");
    expect(statement).not.toMatch(/select|from "/);
  });

  it.each([GUARDED, ON_RECORD])(
    "asks who is calling, and what a list asks them, before every look",
    (setting) => {
      const handlers = fileOf(emitted({ follow: true }, setting), "handlers.rs");
      const admit = itemIn(handlers, "async fn admit(");
      const turn = itemIn(handlers, "async fn turn(");

      // Who, by the request's own headers, every time; whose the connection is;
      // and the list's own question, with the list's own grant.
      expect(admit).toContain("self.identify.identify(&self.named).await?");
      expect(admit).toContain("if whose_is(&caller) != self.whose {");
      expect(admit).toContain("Ok(may_follow(caller).ok())");
      expect(itemIn(handlers, "fn may_follow(")).toContain("match refusal(&caller, MAY_LIST) {");
      // A look takes the answer and uses it up, and a turn has no other way to one.
      expect(turn.indexOf("self.admit().await?")).toBeGreaterThan(-1);
      expect(turn.indexOf("self.admit().await?")).toBeLessThan(turn.indexOf("self.look(by)"));
      expect(count(handlers, "fn look(&self, by: Allowed)")).toBe(1);
    },
  );

  // A look waits for one of the four places a process has, for as long as the
  // process is busy, and then for the database. What was asked before it may be
  // minutes old when its records have come, so it is asked again then.
  it.each([GUARDED, ON_RECORD])(
    "asks again when the records have come, before any is put on record or handed over",
    (setting) => {
      const handlers = fileOf(emitted({ follow: true }, setting), "handlers.rs");
      const turn = itemIn(handlers, "async fn turn(");
      const first = itemIn(handlers, "pub async fn follow<");
      const again = turn.indexOf("self.admit().await?", turn.indexOf("self.look(by)"));

      expect(count(turn, "self.admit().await?")).toBe(2);
      expect(again).toBeGreaterThan(turn.indexOf("self.look(by)"));
      expect(again).toBeLessThan(turn.indexOf("self.state = seen.state;"));
      // Only where there is something to send: a turn with nothing in it says nothing.
      expect(turn).toContain("seen.text.is_empty()");
      // The first statement is a look like any other.
      expect(first.indexOf("turns.admit().await")).toBeGreaterThan(first.indexOf("turns.look(by)"));
      expect(first.indexOf("turns.admit().await")).toBeLessThan(
        first.indexOf("turns.state = first.state;"),
      );
      // Refused then, the answer says the list is open and gives nothing to go on with.
      expect(first).toContain('Events(": open\\n\\n".to_string(), None)');
    },
  );

  it("asks again before a batch is put on record, where a list is put on record", () => {
    const handlers = fileOf(emitted({ follow: true }, ON_RECORD), "handlers.rs");
    const turn = itemIn(handlers, "async fn turn(");
    const first = itemIn(handlers, "pub async fn follow<");

    expect(turn.lastIndexOf("self.admit().await?")).toBeLessThan(turn.indexOf("follow_recorded("));
    expect(first.indexOf("turns.admit().await")).toBeLessThan(first.indexOf("Some(first.fresh)"));
    // What was found and not sent is on record as nothing given.
    expect(first).toContain(
      "follow_recorded(&turns.audit, &caller, &turns.arrived, 200, Some(0)).await?;",
    );
  });

  // One number of remembered records for the process, which every list is handed
  // with what following is given, and a connection's share of it given back when
  // the connection is dropped. It is counted apart for connections that are
  // nobody's, which have half of it between them: a list that asks nobody who
  // they are says so of every connection, and one that asks says what it found.
  it.each(SETTINGS)(
    "remembers by what the process has room for, and gives it back, $name",
    ({ setting }) => {
      const named = setting === GUARDED || setting === ON_RECORD ? "self.named" : "false";
      const output = emitted({ follow: true }, setting);
      const handlers = fileOf(output, "handlers.rs");
      const mounted = output.mount;
      const declared =
        setting === ALONE || mounted === undefined
          ? handlers
          : composeAxumApp([mounted], { resources: "crate::resources", database: true });

      expect(FOLLOW.remembered).toBe(200_000);
      expect(declared).toContain("most: 200_000,");
      expect(declared).toContain("pub fn remembering(mut self, most: usize) -> Self {");
      expect(itemIn(handlers, "fn turn_of(")).toContain(
        "let most = room.clamp(FOLLOW_PAGE, FOLLOW_SENT);",
      );
      expect(itemIn(handlers, "async fn look(")).toContain("self.place.room()");
      expect(declared).toContain("pub(crate) fn room(&self, named: bool, mine: usize) -> usize {");
      expect(declared).toContain("let half = self.most / 2;");
      // What those with no name hold is counted against the others up to the half.
      expect(declared).toContain("(self.most - of_nameless.min(half))");
      expect(handlers).toContain(`self.following.room(${named}, self.remembered)`);
      expect(handlers).toContain(`self.following.remembers(${named}, self.remembered, count);`);
      expect(count(handlers, "named: whose.is_some(),")).toBe(named === "false" ? 0 : 1);
      // Dropped, a connection gives up its place and then what it remembered.
      expect(
        handlers
          .slice(handlers.indexOf("impl std::ops::Drop for NoticeFollowing"))
          .split("\n")
          .slice(0, 10)
          .join("\n"),
      ).toContain(`self.following.remembers(${named}, self.remembered, 0);`);
      expect(count(handlers, ".place.remembers(")).toBe(2);
    },
  );

  // A reader that has stopped reading is not polled, so nothing in the body ends
  // what the connection holds. The end of its life is waited for by a task of its
  // own, which takes the turns away and wakes whoever waits for one.
  it.each(SETTINGS)(
    "ends what a connection holds with its life, whether or not it is read, $name",
    ({ setting }) => {
      const output = emitted({ follow: true }, setting);
      const outlived = itemIn(fileOf(output, "handlers.rs"), "pub fn outlived(");
      const routes = fileOf(output, "routes.rs");
      const body = routes.slice(routes.indexOf("impl Events {"));

      // A turn longer than the life a read connection is closed by.
      expect(outlived).toContain("self.turns.following.after(FOLLOW_LIFE + FOLLOW_TURN, end)");
      expect(body).toContain("events.outlived(move || {");
      expect(body).toContain("(slot.turn.take(), slot.waker.take())");
      expect(body).toContain("waker.wake();");
      // Held weakly: the wait does not keep a body alive that the server has dropped.
      expect(body).toContain("let held = Arc::downgrade(&slot);");
    },
  );

  // A turn that fails puts nothing on record, so the line it says is all that
  // tells whose stream was cut. It names the request where requests are named.
  it("says which request a cut stream was, where reads are put on record", () => {
    const named = fileOf(emitted({ follow: true }, ON_RECORD), "routes.rs");
    const unnamed = fileOf(emitted({ follow: true }, GUARDED), "routes.rs");

    expect(named).toContain(
      'eprintln!("Request {request}: notices: a followed list was cut off: {error}");',
    );
    expect(named).toContain("Events::new(first, arrived.request.clone(), events)");
    expect(unnamed).toContain('eprintln!("notices: a followed list was cut off: {error}");');
    expect(unnamed).not.toContain("Request {request}");
  });

  // An answer to "may they list" cannot be kept for the next look: nothing
  // copies one, and only the question makes one.
  it("makes what a look is handed impossible to keep or to make up", () => {
    const handlers = fileOf(emitted({ follow: true }, GUARDED), "handlers.rs");
    const declared = handlers.slice(0, handlers.indexOf("struct Allowed(Caller);"));

    expect(handlers).toContain("struct Allowed(Caller);");
    // The line over it is its comment, and not a derive.
    expect(declared.trimEnd().split("\n").at(-1)).toMatch(/^\/\/\/ /);
    expect(handlers).not.toMatch(/impl[^\n]* for Allowed/);
    // Made once, by the question. Everything else takes one apart.
    expect(count(handlers, "Ok(Allowed(caller))")).toBe(1);
    expect(count(handlers, "Allowed(")).toBe(count(handlers, "let Allowed(") + 2);
    // And nowhere is a caller held between turns.
    expect(itemIn(handlers, "struct NoticeTurns<")).not.toMatch(/caller|Caller/);
  });

  it("puts a batch on record before it hands it over, where a list is put on record", () => {
    const turn = itemIn(
      fileOf(emitted({ follow: true }, ON_RECORD), "handlers.rs"),
      "async fn turn(",
    );
    const recorded = turn.indexOf(
      "follow_recorded(&self.audit, &caller, &self.arrived, 200, Some(seen.fresh)).await?;",
    );

    expect(recorded).toBeGreaterThan(-1);
    expect(recorded).toBeLessThan(turn.indexOf("self.state = seen.state;"));
    // Where reads are not kept there is nothing to write, and no audit to hold.
    expect(fileOf(emitted({ follow: true }, GUARDED), "handlers.rs")).not.toContain(
      "follow_recorded",
    );
  });

  it("goes by the numbers the TypeScript output goes by", () => {
    const handlers = fileOf(emitted({ follow: true }, GUARDED), "handlers.rs");

    expect(FOLLOW).toMatchObject({ page: 200, turn: 2_000, late: 30_000, sent: 10_000 });
    expect(FOLLOW).toMatchObject({ life: 900_000, open: 200, each: 6, atOnce: 4, retryAfter: 5 });
    expect(FOLLOW).toMatchObject({ remembered: 200_000 });
    [
      "const FOLLOW_PAGE: usize = 200;",
      "const FOLLOW_TURN: f64 = 2_000.0;",
      "const FOLLOW_LATE: f64 = 30_000.0;",
      "const FOLLOW_SENT: usize = 10_000;",
      "const FOLLOW_LIFE: f64 = 900_000.0;",
      "const FOLLOW_OPEN: usize = 200;",
      "const FOLLOW_EACH: usize = 6;",
      "const FOLLOW_RETRY_AFTER: u64 = 5;",
    ].forEach((line) => expect(handlers).toContain(line));
  });

  it("opens a stream for a GET alone, and before it asks anything else of the request", () => {
    const routes = fileOf(emitted({ follow: true }, ON_RECORD), "routes.rs");
    const list = itemIn(routes, "async fn list<");

    expect(list).toContain(
      "if method == Method::GET && handlers::asks_for_events(accept_of(&headers).as_deref()) {",
    );
    expect(list.indexOf("return follow(")).toBeLessThan(list.indexOf("who(&identify"));
  });

  // Declared once, by whoever stands over the resources, as the audit types are.
  it("declares what following is given once: in the app, or in the handlers where there is none", () => {
    const alone = fileOf(emitted({ follow: true }, ALONE), "handlers.rs");
    const under = emitted({ follow: true }, UNDER_AN_APP);

    expect(alone).toContain("pub struct Following {");
    expect(alone).toContain("pub trait FollowClock: Send + Sync + 'static {");
    expect(fileOf(under, "handlers.rs")).not.toContain("pub struct Following {");
    expect(fileOf(under, "handlers.rs")).toContain("following: crate::app::Following,");
    expect(fileOf(under, "routes.rs")).toContain("following: crate::app::Following) -> Router {");

    const mounted = under.mount;

    if (mounted === undefined) throw new Error("Nothing to mount");

    const settings = { resources: "crate::resources", database: true };
    const app = composeAxumApp([mounted], settings);

    expect(count(app, "pub struct Following {")).toBe(1);
    // What called the app goes on calling it, and is given the default.
    expect(app).toContain("memory_app_following(audit, identify, Following::default())");
    expect(app).toContain("postgres_app_following(pool, audit, identify, Following::default())");
    // And an app that follows nothing is the app it was.
    const { followed: _followed, ...unfollowed } = mounted;

    expect(composeAxumApp([unfollowed], settings)).not.toMatch(/Following|FollowClock|tokio/);
  });
});

describe("what is refused of a followed list, in Rust", () => {
  // The Rust server keeps to its turns. A config that asks for a wake asks for
  // what is not there, and is told so, not given a list that is never woken.
  it('refuses "wake": "shows-writes", and says the Rust server has no wake yet', () => {
    const output = emitted({ follow: true, wake: "shows-writes" }, GUARDED);

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      [
        "emit/capability-unsupported",
        'The axum target cannot yet wake a followed list: "Notice" states "wake": "shows-writes" in the project\'s config, and the Rust server has no wake yet. A list followed there keeps to its turns, and a new record is sent within about 2 seconds. Take "wake" out or set it to "never", or generate this project with a TypeScript API (hono, express, fastify).',
      ],
    ]);
  });

  it('writes the same for "wake": "never" as for nothing said, which is what it means here', () => {
    const said = emitted({ follow: true, wake: "never" }, GUARDED);

    expect(errorsOf(said)).toEqual([]);
    expect(said.files).toEqual(emitted({ follow: true }, GUARDED).files);
  });

  // Which records a caller is given is not generated in Rust yet. A followed
  // list there would be sent to everybody who may list, so it is refused as the
  // list is, and never generated open.
  it("refuses a followed list whose records are not every caller's alike", () => {
    const refused = (records: RecordScopes): AxumOutput => {
      const outcome = resourceFromForm(
        {
          name: "Notice",
          fields: [...STAMPED, field("members", { kind: "array", of: text })],
          diagnostics: [],
        },
        { follow: true },
      );

      if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

      return emitAxumResource({
        resource: outcome.value,
        schemaOrigin: "generated",
        ...GUARDED,
        records,
      });
    };
    const output = refused({
      read: { kind: "list-field", field: "members" },
      // As the rules are read where none was written for an operation.
      update: { kind: "all" },
      delete: { kind: "all" },
      seen: [],
    });

    expect(output.files).toEqual([]);
    expect(errorsOf(output).map(([, message]) => message)).toEqual([
      'The axum target cannot yet generate a resource whose records are not every caller\'s alike: "Notice" states "records" in the project\'s config. Which records a caller is given is generated for a TypeScript API (hono, express, fastify) and not yet for a Rust one: take it out, or generate this project with a TypeScript API.',
    ]);
    expect(refused(EVERY_RECORD).files).toEqual([]);
  });

  it.each(FOLLOWED_TYPE_NAMES)(
    "refuses a followed resource called %s, and generates one that is not followed",
    (name) => {
      const output = emitted({ follow: true }, GUARDED, name);

      expect(output.files).toEqual([]);
      expect(errorsOf(output)).toEqual([
        [
          "resource/follow-unusable",
          `"follow" cannot be set for a resource called "${name}" in a Rust project: the modules generated for a followed list already use that name for something else. Choose another "name" in the project's config, or leave "follow" out.`,
        ],
      ]);
      expect(errorsOf(emitted({}, GUARDED, name))).toEqual([]);
    },
  );
});
