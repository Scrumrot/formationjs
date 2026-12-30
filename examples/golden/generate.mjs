// Regenerates every golden form with the CLI as built, once per target stack.
// The output under src/generated is committed: a diff there after a generator
// change is that change's effect on real output, reviewable as code.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../packages/cli/dist/bin.js", import.meta.url));
const prettier = fileURLToPath(
  new URL("../../node_modules/prettier/bin/prettier.cjs", import.meta.url),
);

const forms = [
  ["schemas/profile.ts"],
  ["schemas/booking.ts"],
  ["schemas/order.json"],
  ["schemas/petstore.yaml", "--select", "NewPet"],
  ["schemas/consent.json"],
  ["schemas/delivery.json"],
  ["schemas/sharing.json"],
  // Two fields that hold another record's key, one of them a number that may
  // be null. Read alone, as here, nothing says which records there are: the
  // form takes them (`choices`) from whoever draws it, as a project's page
  // does, and types the key where it is given none.
  ["schemas/visit.json"],
];

// Not the full state × UI product, on purpose. The two axes are independent by
// construction (a UI adapter only ever sees the hook contract), so each value
// of each axis needs to appear once, not once per partner: every UI target
// runs under zustand, and every other state library runs under the current MUI.
const targets = [
  { state: "zustand", ui: "mui@9" },
  { state: "zustand", ui: "mui@7" },
  { state: "formstand", ui: "mui@9" },
  { state: "react-hook-form", ui: "mui@9" },
  { state: "tanstack-form", ui: "mui@9" },
  { state: "zustand", ui: "shadcn" },
];

targets.forEach(({ state, ui }) =>
  forms.forEach((args) =>
    execFileSync(
      process.execPath,
      [
        cli,
        "generate",
        ...args,
        "--state",
        state,
        "--ui",
        ui,
        "--out",
        `src/generated/${state}-${ui.replace("@", "")}`,
        // The goldens are regenerated wholesale; nobody hand-edits them.
        "--force",
      ],
      { stdio: "inherit" },
    ),
  ),
);

// One resource per target as well: its routes, its client, the form for what
// a client may send, a table of what it lists and the page the two are used on,
// written by a single run.
// `resource-form.test.tsx` and `resource-table.test.tsx` join them end to
// end, which is the only place they are run together.
targets.forEach(({ state, ui }) =>
  execFileSync(
    process.execPath,
    [
      cli,
      "resource",
      "schemas/order.json",
      "--api",
      "hono",
      "--client",
      "fetch",
      "--state",
      state,
      "--ui",
      ui,
      "--list",
      "page",
      "--out",
      `src/generated/${state}-${ui.replace("@", "")}/resources`,
      "--force",
    ],
    { stdio: "inherit" },
  ),
);

// And a resource whose form is given some of its fields by whoever draws it,
// and whose details were chosen, and one whose details leave out what is
// blank. That is said by a `layout`, which only a
// project's config holds, so each target has a config of its own and is
// synced. `given-form.test.tsx`, `blank-details.test.tsx` and
// `shape-details.test.tsx` render what comes of it.
targets.forEach(({ state, ui }) => {
  const folder = `src/generated/${state}-${ui.replace("@", "")}/given`;
  const config = {
    server: { api: "hono", client: "fetch", out: "resources" },
    web: { state, ui, list: "page" },
    resources: [
      {
        schema: "../../../../schemas/answer.json",
        layout: {
          form: [{ title: "Answer", columns: 2, fields: ["body", "confidence"], wide: ["body"] }],
          given: ["threadId", "questionId", "source", "settings", "internal", "tags"],
          details: ["body", "confidence", "source"],
        },
      },
      // Its details leave out what is blank, and all of them are drawn: a
      // value of every kind, a group in a group and a list of groups.
      {
        schema: "../../../../schemas/visit-note.json",
        layout: {
          details: ["summary", "count", "paid", "seenAt", "tags", "place", "steps"],
          detailsBlank: "hide",
        },
      },
      // Fields that may have one of several shapes, in every way a schema
      // lets one be there or not, and the same record with its blanks left
      // out. Each shape is read on a test of its own, and only a compiler
      // says whether that test tells it which shape it is.
      { schema: "../../../../schemas/bulletin.json" },
      {
        schema: "../../../../schemas/bulletin.json",
        name: "BriefBulletin",
        layout: { detailsBlank: "hide" },
      },
    ],
  };

  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/formation.config.json`, `${JSON.stringify(config, null, 2)}\n`);
  // Committed, so held to the repository's format check, and `JSON.stringify`
  // breaks a short list over lines where Prettier does not.
  execFileSync(process.execPath, [prettier, "--write", `${folder}/formation.config.json`]);
  execFileSync(process.execPath, [cli, "sync", "--force"], { cwd: folder, stdio: "inherit" });
});

// And a small app: a topic that is somebody's, and two kinds of answer given
// under one. It is what a screen of an app's own is made from (`resource-map`)
// and what the pages offer where a record says whose it is (`records`).
// `resource-map.test.tsx` and `record-rules.test.tsx` render what comes of it.
//
// Under MUI it has a theme too, of the one token that writes both a light and
// a dark palette and names no colour: what an app looks like before anybody
// chose anything. `theme.test.ts` makes MUI's own theme of it, under each
// major, and holds the colours text is drawn in to what text is read at.
// shadcn has none: its colours are the app's own stylesheet, and the key is
// refused there.
//
// And a proposal, whose status has moves ("x-formation-moves" in its schema,
// and a role asked of one of them under "moves"). The service refuses a
// change of status that is not a listed move, and the client has a reply of
// its own for that. The page for one proposal draws a button for each move
// its status allows, the form is given the status and offers none, and the
// module of pages tells the page who may make which. `moves.test.tsx` draws
// both pages and holds them to what each move comes to.
targets.forEach(({ state, ui }) => {
  const folder = `src/generated/${state}-${ui.replace("@", "")}/app`;
  const open = { read: "signed-in", write: "signed-in" };
  const config = {
    server: { api: "hono", client: "fetch", auth: "oidc", out: "resources", app: "app.ts" },
    web: {
      state,
      ui,
      list: "page",
      app: "web/pages.tsx",
      ...(ui.startsWith("mui") ? { theme: { mode: "system" } } : {}),
    },
    resources: [
      {
        schema: "../../../../schemas/topic.json",
        access: { ...open, delete: ["moderator", "member"] },
        records: { read: "all", update: "members", delete: "owner" },
      },
      {
        schema: "../../../../schemas/decision.json",
        access: open,
        layout: { given: ["topicId"], detailsBlank: "hide" },
      },
      {
        schema: "../../../../schemas/estimate.json",
        access: open,
        layout: { given: ["topicId"], detailsBlank: "hide" },
      },
      {
        schema: "../../../../schemas/proposal.json",
        access: open,
        moves: { accepted: ["moderator"] },
      },
    ],
  };

  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/formation.config.json`, `${JSON.stringify(config, null, 2)}\n`);
  execFileSync(process.execPath, [prettier, "--write", `${folder}/formation.config.json`]);
  execFileSync(process.execPath, [cli, "sync", "--force"], { cwd: folder, stdio: "inherit" });
});

// And the same kind of app with its pages reading through one cache: "data"
// under "web". A topic is its members' to read here, so that two people are
// answered differently and what one was answered can be told from what the
// next is. A decision points at a topic, so that a page asks another
// resource too. `data-layer.test.tsx` draws the pages against the library
// itself and holds the cache to whose it is: two pages on one record, a write
// on one, and then somebody else looking.
//
// And the proposal again, so that `moves.test.tsx` makes its moves through
// the cache as well: a move is a write, and the cache is told of it.
//
// Under every target: a page's hook is written for its form's state library,
// and the spec is one file that every target's types are checked against.
targets.forEach(({ state, ui }) => {
  const folder = `src/generated/${state}-${ui.replace("@", "")}/cached`;
  const open = { read: "signed-in", write: "signed-in" };
  const config = {
    server: { api: "hono", client: "fetch", auth: "oidc", out: "resources", app: "app.ts" },
    web: { state, ui, list: "page", app: "web/pages.tsx", data: "tanstack-query" },
    resources: [
      {
        schema: "../../../../schemas/topic.json",
        access: open,
        records: { read: "members", update: "members", delete: "owner" },
      },
      {
        schema: "../../../../schemas/decision.json",
        access: open,
        // Whoever is given the topic is given what was decided under it: a
        // rule that goes through another resource's record, so that a write
        // to a topic changes what a list of decisions answers.
        records: { read: "topicId", write: "all" },
        layout: { given: ["topicId"], detailsBlank: "hide" },
      },
      {
        schema: "../../../../schemas/proposal.json",
        access: open,
        moves: { accepted: ["moderator"] },
      },
    ],
  };

  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/formation.config.json`, `${JSON.stringify(config, null, 2)}\n`);
  execFileSync(process.execPath, [prettier, "--write", `${folder}/formation.config.json`]);
  execFileSync(process.execPath, [cli, "sync", "--force"], { cwd: folder, stdio: "inherit" });
});

// And a list that is followed ("follow"), with its pages asking the client
// themselves and with them reading through a cache. `follow.test.tsx` draws the
// hook that follows it over a client that answers as it is told to, and the
// page over the same: every way a connection can end, and what the page says
// of what came. Under every target, since the line it is said in is each kit's
// own markup.
targets.forEach(({ state, ui }) =>
  [
    { name: "followed", data: {} },
    { name: "followed-cached", data: { data: "tanstack-query" } },
  ].forEach(({ name, data }) => {
    const folder = `src/generated/${state}-${ui.replace("@", "")}/${name}`;
    const config = {
      server: { api: "hono", client: "fetch", auth: "oidc", out: "resources", app: "app.ts" },
      web: { state, ui, list: "page", app: "web/pages.tsx", ...data },
      resources: [
        {
          schema: "../../../../schemas/notice.json",
          access: { read: "signed-in", write: "signed-in" },
          follow: true,
        },
        // Says when it was last changed, so whoever follows can be told of that too.
        // A notice does not, and what is written for it has nothing of it.
        {
          schema: "../../../../schemas/handover.json",
          access: { read: "signed-in", write: "signed-in" },
          follow: true,
        },
      ],
    };

    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}/formation.config.json`, `${JSON.stringify(config, null, 2)}\n`);
    execFileSync(process.execPath, [prettier, "--write", `${folder}/formation.config.json`]);
    execFileSync(process.execPath, [cli, "sync", "--force"], { cwd: folder, stdio: "inherit" });
  }),
);

// And a topic whose own page lists what points at it ("under", in its layout), with the
// pages asking the client themselves and with them reading through a cache. Two kinds:
// a remark, whose form is given its topic and whose list is followed, and a decision,
// whose form asks for it and whose list is for a clerk alone. `under.test.tsx` draws
// the topic's page over the service the same config makes.
targets.forEach(({ state, ui }) =>
  [
    { name: "under", data: {} },
    { name: "under-cached", data: { data: "tanstack-query" } },
  ].forEach(({ name, data }) => {
    const folder = `src/generated/${state}-${ui.replace("@", "")}/${name}`;
    const open = { read: "signed-in", write: "signed-in" };
    const config = {
      server: { api: "hono", client: "fetch", auth: "oidc", out: "resources", app: "app.ts" },
      web: { state, ui, list: "page", app: "web/pages.tsx", ...data },
      resources: [
        {
          schema: "../../../../schemas/topic.json",
          access: open,
          layout: {
            under: [
              { list: "remarks", by: "topicId" },
              { list: "decisions", by: "topicId" },
            ],
          },
        },
        {
          schema: "../../../../schemas/remark.json",
          access: open,
          follow: true,
          layout: { given: ["topicId"] },
        },
        {
          schema: "../../../../schemas/decision.json",
          access: { read: ["clerk"], write: ["clerk"] },
        },
      ],
    };

    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}/formation.config.json`, `${JSON.stringify(config, null, 2)}\n`);
    execFileSync(process.execPath, [prettier, "--write", `${folder}/formation.config.json`]);
    execFileSync(process.execPath, [cli, "sync", "--force"], { cwd: folder, stdio: "inherit" });
  }),
);

// And a topic whose page draws what points at it as streams ("as": "stream"). Two kinds
// again: a message, whose form is given its topic, which says who wrote it and which may
// answer another one, and a remark, whose form asks for its topic and which only a clerk
// may make. `stream.test.tsx` draws the topic's page over the service the same config
// makes.
targets.forEach(({ state, ui }) =>
  [
    { name: "stream", data: {} },
    { name: "stream-cached", data: { data: "tanstack-query" } },
  ].forEach(({ name, data }) => {
    const folder = `src/generated/${state}-${ui.replace("@", "")}/${name}`;
    const open = { read: "signed-in", write: "signed-in" };
    const config = {
      server: { api: "hono", client: "fetch", auth: "oidc", out: "resources", app: "app.ts" },
      web: { state, ui, list: "page", app: "web/pages.tsx", ...data },
      resources: [
        {
          schema: "../../../../schemas/topic.json",
          access: open,
          layout: {
            under: [
              { list: "messages", by: "topicId", as: "stream" },
              { list: "remarks", by: "topicId", as: "stream" },
            ],
          },
        },
        {
          schema: "../../../../schemas/message.json",
          label: "body",
          access: open,
          follow: true,
          layout: { given: ["topicId"] },
        },
        {
          schema: "../../../../schemas/remark.json",
          access: { read: "signed-in", write: ["clerk"] },
          follow: true,
        },
      ],
    };

    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}/formation.config.json`, `${JSON.stringify(config, null, 2)}\n`);
    execFileSync(process.execPath, [prettier, "--write", `${folder}/formation.config.json`]);
    execFileSync(process.execPath, [cli, "sync", "--force"], { cwd: folder, stdio: "inherit" });
  }),
);

// A page is written to match what its resource can do, so it is not one file
// but several, and the run above writes only the fullest of them. These are
// the others, each a resource that lacks something: the page for it has no
// button for what is missing and no code behind one. Nothing renders them.
// They are here to be typechecked, since a page whose hook is left calling a
// method the client does not have is a file that does not compile, and the
// only way to know that is to compile it.
//
// Under one target: what varies is the hook and which elements are drawn, and
// neither depends on what holds a form's values.
const pages = [
  // New and nothing else: no row has a button, and nothing asks before a removal.
  { folder: "adds", operations: "list,create", form: true },
  // Edit and nothing else: the form is only ever opened on a record.
  { folder: "changes", operations: "list,read,update", form: true },
  // Asked for with no form, by a resource that could have used one. The page
  // lists and removes, and the run says what it left out.
  { folder: "removes", operations: "list,create,delete", form: false },
  // Nothing to withhold from anyone, so nothing to be told about who may.
  { folder: "lists", operations: "list", form: false },
];

// One tree under src/generated is not written here: `zustand-mui9-axum`, the
// web side of the same resource with its routes in Rust. A run that writes
// Rust needs a `rustfmt`, and this script is run on machines that compile
// none (`pnpm verify --no-rust`), so that tree is regenerated where the
// toolchain is, by examples/golden-rust/generate.mjs. It is typechecked here
// (`tsconfig.zustand-mui9-axum.json`), and `src/web-side.test.ts` holds it
// to the tree beside it, file by file: a change to a page's emitter that
// regenerated this example and not that one fails there.

pages.forEach(({ folder, operations, form }) =>
  execFileSync(
    process.execPath,
    [
      cli,
      "resource",
      "schemas/order.json",
      "--api",
      "hono",
      "--client",
      "fetch",
      ...(form ? ["--state", "zustand"] : []),
      "--ui",
      "mui@9",
      "--list",
      "page",
      "--operations",
      operations,
      "--out",
      `src/generated/zustand-mui9/pages/${folder}`,
      "--force",
    ],
    { stdio: "inherit" },
  ),
);

// And a memo, whose status has moves and is not required by its schema
// (`schemas/memo.json`): a default says what a memo starts as, and a stored
// one may be held without the field. The type of a record then leaves it out,
// which the page for one memo has to be written for: it reads such a memo as
// at the word it starts as, as the routes do. Nothing renders these. They are
// here to be typechecked, since a hook that hands a word that may be absent
// to something that takes a word is a file that does not compile.
//
// Twice: with the page asking the client itself, and reading through a cache.
// Under one target: the hook is the same text under every state library.
[
  { folder: "unrequired", web: {} },
  { folder: "unrequired-cached", web: { data: "tanstack-query" } },
].forEach(({ folder, web }) => {
  const path = `src/generated/zustand-mui9/pages/${folder}`;
  const config = {
    server: { api: "hono", client: "fetch", out: "resources", app: "app.ts" },
    web: { state: "zustand", ui: "mui@9", list: "page", app: "web/pages.tsx", ...web },
    resources: [{ schema: "../../../../../schemas/memo.json" }],
  };

  mkdirSync(path, { recursive: true });
  writeFileSync(`${path}/formation.config.json`, `${JSON.stringify(config, null, 2)}\n`);
  execFileSync(process.execPath, [prettier, "--write", `${path}/formation.config.json`]);
  execFileSync(process.execPath, [cli, "sync", "--force"], { cwd: path, stdio: "inherit" });
});

// A form's state module imports its schema under the name the schema was
// exported by, and declares constants of its own beside it. These are forms
// of schemas exported by names such constants once had (`schemas/names.ts`).
// Nothing renders them. They are here to be typechecked, since a module that
// imports a name and declares it is a file that does not compile, and the only
// way to know that is to compile it.
//
// Under each state library once: what a state module declares does not depend
// on what draws the form.
const named = ["reset", "made", "resets", "resolver"];

targets
  .filter(({ ui }) => ui === "mui@9")
  .forEach(({ state }) =>
    named.forEach((name) =>
      execFileSync(
        process.execPath,
        [
          cli,
          "generate",
          "schemas/names.ts",
          "--export",
          name,
          "--state",
          state,
          "--ui",
          "mui@9",
          "--out",
          `src/generated/${state}-mui9/names`,
          "--force",
        ],
        { stdio: "inherit" },
      ),
    ),
  );
