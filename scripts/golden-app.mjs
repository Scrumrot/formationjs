// Recreates each golden app with the CLI as built, then puts it through what a
// person who had just created it would: typecheck, its own tests, a production
// build, and the smoke check against the running bundle. Then it changes the
// project's config the ways a person is told they may, and checks that what
// they are left with still compiles and still passes (see `variants`). And it
// breaks the generated code the ways a generator could, and checks that the
// project's own tests then fail (see `faults`).
//
// There is one golden app per choice a template offers. A template layer that
// no project is made from is a layer nothing checks, so offering a choice
// means adding its app here.
//
//   node scripts/golden-app.mjs      (after `pnpm build`)
import { execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ELSEWHERE,
  FRAME,
  LEFT_THERE,
  NOTICE,
  REPLY,
  WHO_IN_DARK,
  certifiedFaults,
  chatIn,
  checkBrowserFault,
  checkInBrowser,
  commentOn,
  inBrowser,
  lookFaults,
  makeFault,
  passingTests,
  plantBrowserFault,
  refusedOnce,
  streamFaults,
  withCommentsStreamed,
  withMessagesFollowed,
  withNoticesFollowed,
  withRepliesHanded,
} from "./in-browser.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = fileURLToPath(new URL("../packages/cli/dist/bin.js", import.meta.url));
const prettier = fileURLToPath(
  new URL("../node_modules/prettier/bin/prettier.cjs", import.meta.url),
);
const smoke = fileURLToPath(new URL("./smoke-app.mjs", import.meta.url));
const smokeWeb = fileURLToPath(new URL("./smoke-web.mjs", import.meta.url));

const apps = [
  { directory: "examples/golden-app", name: "@formationjs/example-golden-app", options: [] },
  {
    // On Express, and answering GraphQL there: created with `--graphql graph`,
    // as the app that asks who is calling below is, which says why. The route
    // that reaches the graph is each framework's own, so each framework has an
    // app that mounts it, serves it and is asked over it by its own tests.
    // This one asks nobody and keeps no read on record, which is the route at
    // its barest, handed the repositories alone. With both turned on it is the
    // route the faults in `graphFaultsOf` are made in.
    directory: "examples/golden-app-express",
    name: "@formationjs/example-golden-app-express",
    options: ["--api", "express", "--graphql", "graph"],
    graph: true,
  },
  {
    // The same on Fastify.
    directory: "examples/golden-app-fastify",
    name: "@formationjs/example-golden-app-fastify",
    options: ["--api", "fastify", "--graphql", "graph"],
    graph: true,
  },
  {
    // The other choice of the other option: a project that asks who is
    // calling. One framework is enough for it, because who may do what is
    // decided in the handlers, which are the same under all three, and each
    // framework's way of handing them a caller is typechecked and run by the
    // variant below that turns the asking on in the other apps.
    //
    // It is also the one app that puts every read on record. No template
    // starts a project that way, so there is no option to create it with:
    // it is created, its config is told ("audit": "reads-and-writes" under
    // "server"), and it is synced, which is what its README tells a person
    // to do. So what is committed, typechecked, tested, built and started
    // here is the output with reads on record, and every other app is the
    // output with the setting left out.
    //
    // And it answers GraphQL, which a create is asked for: `--graphql graph`
    // writes the key, lists the package and generates `src/graphql/`. What is
    // put in afterwards is the test of it (see `answeringGraphQL`). Here,
    // because what a query is answered turns on who asks and on what is put
    // on record, and this is the app that has both as it is created. It is on
    // Hono. The apps on Express and on Fastify answer GraphQL too, each
    // through its own framework's route.
    //
    // And it has tools for an agent, which a create is asked for as well:
    // `--mcp tools` writes the key and generates `src/mcp/`, with no package
    // to list. Here for the reason the graph is: what a tool answers turns on
    // who asks and on what is put on record. The test of it is the template's
    // own (`test/mcp.test.ts`), which every TypeScript project has and which is
    // skipped where there are no tools: in every other app here.
    //
    // And one of its resources has a state (see `addMoving`): an expense,
    // added after the create as a person adds a resource, whose schema says
    // which word of its `status` may follow which and whose config asks a
    // role for two of the moves. No template starts a project with one, so
    // without it nothing committed would be generated with moves under the
    // project's own tests, which are made of the moves the app publishes and
    // of a project that has none ask nothing. Here, because who may make a
    // move turns on who asks, and whose a record is comes before both.
    directory: "examples/golden-app-oidc",
    name: "@formationjs/example-golden-app-oidc",
    options: ["--auth", "oidc", "--graphql", "graph", "--mcp", "tools"],
    reads: true,
    graph: true,
    moves: true,
  },

  {
    // The service with a web app in front of it. Its own tests draw the app
    // in a browser's document against the service itself, and its build is
    // both halves. The variants matter more here than anywhere: each changes
    // what `src/web/pages.tsx` lists or whom it shows it to, under an
    // `App.tsx` and a test that were written once. Turning the asking on is
    // the sharpest of them: the app as created signs nobody in, and has to
    // say so on the page and not draw pages that cannot load.
    //
    // And it has a browser's own run (`--tests playwright`), as every
    // full-stack app here does: the committed look at what the pages come to
    // on a screen, light, dark and at a phone's width, which until there was
    // one a person had to remember to take. This is the run that signs nobody
    // in, of the app that asks nobody who they are. What it notices that no
    // other test of the project does is held by `browserFaults`.
    //
    // And one of its lists is followed (see `addFollowed`): a notice, whose
    // page says how many are new since it asked, and asks again when it is told
    // to. Here, beside the app on Axum that has the same, because what a page
    // says of a record somebody else stored is a claim about a page, a service
    // and what stands between the two, and only this run has all three.
    //
    // And another has a field of each kind that may have one of several shapes
    // (`SHAPES`), which nothing else committed is a whole app of: typed into the
    // form and looked for on the record's page in a browser, and written to a
    // file and taken back in by the project's own tests. See `shapeFaults`.
    directory: "examples/golden-app-fullstack",
    name: "@formationjs/example-golden-app-fullstack",
    options: ["--template", "fullstack", "--tests", "playwright"],
    browser: true,
    follows: true,
  },
  {
    // The same app drawn with the other kit: shadcn/ui, whose components are
    // files of the project, on a stylesheet Tailwind builds. The frame round
    // the pages is written again for it, and so is the build, and a layer no
    // project is made from is one nothing checks.
    //
    // With the browser's run, which is the point of it. Until this app there
    // was no place where these pages were drawn with their styles: the forms
    // and tables of `examples/golden` are tested in a document that has none.
    //
    // And with two resources of its own (see `addPurchases`), because the
    // starter schema leaves out what this kit draws in its own way: a number,
    // a field that points at another record, and a button for each move of a
    // state. Committed with them, so that the first thing seen when the
    // emitter changes is these files. The first of them has the two fields of
    // several shapes too, since this kit draws the picker for one in its own way.
    directory: "examples/golden-app-fullstack-shadcn",
    name: "@formationjs/example-golden-app-fullstack-shadcn",
    options: ["--template", "fullstack", "--ui", "shadcn", "--tests", "playwright"],
    browser: true,
    purchases: true,
  },
  {
    // The same app, signing somebody in: the one golden app whose tests take
    // a person from the button, through an identity provider, to a page, with
    // the project's own service checking that provider's tokens. One web
    // framework is enough for it, for the reason given above.
    //
    // And it is the one app whose pages read and write through a cache
    // (`--data tanstack-query`). Here, because whose a cache is turns on who
    // is signed in, and this is the app that signs somebody in and can have
    // their sign-in run out. Every other full-stack app is the output with
    // the key left out, where each page keeps what it was answered.
    //
    // And it has the expense, added the way it is added to the service above
    // (see `addMoving`). Here for its pages: the page for one expense draws
    // a button for each move its status allows, the form is given the status
    // and asks for none, and the module of pages tells the page who may make
    // which, by the viewer's roles and by whose the expense is. One other
    // committed app is generated with those (the whole app on Express, below,
    // which has no cache), and both are typechecked against the browser's
    // types and built. Under the cache, because that is
    // the page whose state is the longer text. The faults in holding a move
    // are made once, in the service above: the handlers are the same text
    // here. None is made in the buttons, since nothing in this project's own
    // tests presses one: `test/web.test.tsx` draws the first page that has a
    // record, which is the task's. What a button does is held in
    // `examples/golden` (`moves.test.tsx`), against the service itself, and
    // which of them are drawn for whom is held here, in a browser.
    //
    // The browser's run (`--tests playwright`) signs somebody in here, at the
    // provider this project is developed against, and the expense is what gives
    // it a second person to sign in: one who may do all but approve. What of
    // that only a browser notices is held by `signedFaults`.
    directory: "examples/golden-app-fullstack-oidc",
    name: "@formationjs/example-golden-app-fullstack-oidc",
    options: [
      ...["--template", "fullstack", "--auth", "oidc", "--data", "tanstack-query"],
      ...["--tests", "playwright"],
    ],
    browser: true,
    moves: true,
  },
  {
    // The other way of asking: a proxy in front checks the caller's
    // certificate (a smart card's, for one) and says whose it was. Once, and
    // as the whole app, because that holds both halves: the service's
    // `src/auth.ts`, which is the service template's own file, and the app's
    // `src/web/session.ts`. The handlers and the rules are the ones above.
    // What is checked here and nowhere else is a built server that has to
    // believe a proxy's headers and nothing less than all of them, and an
    // app drawn behind something standing where the proxy would. The browser's
    // run has one of those too, which writes the headers and checks no
    // certificate. See `certifiedFaults`.
    directory: "examples/golden-app-fullstack-client-certificate",
    name: "@formationjs/example-golden-app-fullstack-client-certificate",
    options: ["--template", "fullstack", "--auth", "client-certificate", "--tests", "playwright"],
    browser: true,
  },
  {
    // The other kit's frame beside a sign-in. The frame is what draws who is
    // signed in, the button that signs them in and the one that signs them
    // out, and the app drawn with that kit above signs nobody in, so nothing
    // there presses either. The project's own tests here do, through an
    // identity provider, and so does the browser's run, where this frame is
    // seen with its styles. See `frameFaults` and `kitSignedFaults`.
    //
    // And the kit beside a certificate is held in this one's journey, without
    // a third example for it: see `besideCertificate`.
    directory: "examples/golden-app-fullstack-shadcn-oidc",
    name: "@formationjs/example-golden-app-fullstack-shadcn-oidc",
    options: [
      ...["--template", "fullstack", "--ui", "shadcn", "--auth", "oidc"],
      ...["--tests", "playwright"],
    ],
    browser: true,
  },
  {
    // The whole app with Express behind it. Every whole app above is on Hono, and
    // the services on Express are asked by tests alone: here what asks is the
    // app's own pages, through what serves them, and a browser.
    //
    // With a sign-in, since a token crosses both halves, and with the expense
    // (see `addMoving`), for the reason the app on Hono has it: it gives the
    // browser's run somebody who may do all but approve. Without the cache of
    // that one, so this is also the one app whose expense has pages that keep
    // what they were answered by themselves.
    //
    // And the same API asking nobody is held in this one's journey, without an
    // example for it: see `besideNobody`.
    directory: "examples/golden-app-fullstack-express",
    name: "@formationjs/example-golden-app-fullstack-express",
    options: [
      ...["--template", "fullstack", "--api", "express", "--auth", "oidc"],
      ...["--tests", "playwright"],
    ],
    browser: true,
    moves: true,
  },
  {
    // And with Fastify behind it, where a proxy says whose certificate a
    // request came with. The two frameworks have one way of asking each: a
    // third pair would be the same files of each side again.
    directory: "examples/golden-app-fullstack-fastify",
    name: "@formationjs/example-golden-app-fullstack-fastify",
    options: [
      ...["--template", "fullstack", "--api", "fastify", "--auth", "client-certificate"],
      ...["--tests", "playwright"],
    ],
    browser: true,
  },
];

/** The app that identifies its callers: where a fault in doing so is made. */
const IDENTIFYING = "examples/golden-app-oidc";

/** Every app that does: where records can be some callers' and not others'. */
const IDENTIFIES = [
  IDENTIFYING,
  "examples/golden-app-fullstack-oidc",
  "examples/golden-app-fullstack-client-certificate",
  "examples/golden-app-fullstack-shadcn-oidc",
  "examples/golden-app-fullstack-express",
  "examples/golden-app-fullstack-fastify",
];

const inherit = { cwd: root, stdio: "inherit" };
/** Room for what a project's whole run of tests writes, where that is kept to be read. */
const LONG_OUTPUT = 64 * 1024 * 1024;

// ---- The project after its config has changed ------------------------------------
//
// A created project has files that are written once (`src/server.ts`, the
// tests) and a file that is regenerated on every sync (`src/app.ts`). The
// first kind is written against the second. So a change to the config that
// changes what the app module exports can break a project without anyone
// touching a line of it, and nothing about the project as it was created shows
// that. Each variant below is such a change, made to a copy of a golden app.
// The claim checked is the one a user relies on: after the change and a sync,
// the project typechecks and its own tests pass. That is found out by
// compiling it and running them, not by looking for a string in `src/app.ts`.

// What a copy leaves behind: what is installed, what is built, and what a run
// made. The record of what formation wrote is taken across separately.
const NOT_COPIED = ["node_modules", "dist", ".formation", ".data"];

const customer = `${JSON.stringify(
  {
    title: "Customer",
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string", minLength: 1 },
      email: { type: "string", format: "email" },
    },
  },
  null,
  2,
)}\n`;

// Two resources whose records point: a card is on a board, which every card
// has, and may be held up by another card, or by none.
const board = `${JSON.stringify(
  {
    title: "Board",
    type: "object",
    required: ["name"],
    properties: { name: { type: "string", minLength: 1 } },
  },
  null,
  2,
)}\n`;

const card = `${JSON.stringify(
  {
    title: "Card",
    type: "object",
    required: ["title", "boardId"],
    properties: {
      title: { type: "string", minLength: 1 },
      boardId: { type: "string", format: "uuid", "x-formation-references": "Board" },
      blockedBy: {
        type: ["string", "null"],
        format: "uuid",
        "x-formation-references": "Card",
      },
    },
  },
  null,
  2,
)}\n`;

// Two resources whose records are not every caller's. A thread is for the
// callers its list names, and its maker's alone to change; a message is for
// whoever is given its thread, and its author's alone to change. Between them
// they are every kind of rule there is: a list of callers, a field the server
// fills with who made the record, and a rule that goes through another record.
const thread = `${JSON.stringify(
  {
    title: "Thread",
    type: "object",
    required: ["subject", "members", "owner"],
    properties: {
      subject: { type: "string", minLength: 1 },
      members: { type: "array", items: { type: "string" }, maxItems: 20 },
      owner: { type: "string", readOnly: true, "x-formation-caller": "creator" },
    },
  },
  null,
  2,
)}\n`;

const message = `${JSON.stringify(
  {
    title: "Message",
    type: "object",
    required: ["threadId", "body", "author", "createdAt"],
    properties: {
      threadId: { type: "string", format: "uuid", "x-formation-references": "Thread" },
      body: { type: "string", minLength: 1 },
      author: { type: "string", readOnly: true, "x-formation-caller": "creator" },
      // What the list is in order of, so that it can be followed.
      createdAt: { type: "string", format: "date-time", readOnly: true },
    },
  },
  null,
  2,
)}\n`;

// Two more, for the shapes those two leave out. Which handler is written
// for a write turns on whether there is a rule for reading and on whether
// the two writes go by one rule, and a thread and a message are one shape
// in both: a read rule, and one rule for both writes.
//
// A note is every caller's to read, its maker's to change and its editors' to
// delete: no rule for reading, so whose it is to change is all its routes
// ask, and a different rule for each write.
const note = `${JSON.stringify(
  {
    title: "Note",
    type: "object",
    required: ["text", "editors", "author"],
    properties: {
      text: { type: "string", minLength: 1 },
      editors: { type: "array", items: { type: "string" }, maxItems: 20 },
      author: { type: "string", readOnly: true, "x-formation-caller": "creator" },
    },
  },
  null,
  2,
)}\n`;

// A draft is for the callers its list names, to read, to change and to
// delete: the delete has no rule of its own, so it is the one remove here
// that is handed nothing to ask, and has to be kept by the statement alone.
const draft = `${JSON.stringify(
  {
    title: "Draft",
    type: "object",
    required: ["text", "readers", "createdAt", "updatedAt"],
    properties: {
      text: { type: "string", minLength: 1 },
      readers: { type: "array", items: { type: "string" }, maxItems: 20 },
      createdAt: { type: "string", format: "date-time", readOnly: true },
      updatedAt: { type: "string", format: "date-time", readOnly: true },
    },
  },
  null,
  2,
)}\n`;

// A shelf is a note's shape again, under a key whoever makes one chooses
// (`code`). Its example body holds that key, so a second record made from
// the same body is a 409: the project's tests can make one shelf and no
// more, and the cases that need several have to leave it out and say so. A
// key of a client's own is allowed only where every record is every
// caller's to read, which is why this is a note's rules and not a thread's.
//
// The key is held to a length, on purpose. The address's key is written
// into a body that replaces a record before the body is judged, so a key
// longer than that is answered 422 at the key and not the 404 of a record
// there is not. The project's test of a key 300 characters long has to
// know the two apart, and this is the one resource that asks it to.
const shelf = `${JSON.stringify(
  {
    title: "Shelf",
    type: "object",
    required: ["code", "keepers", "owner"],
    properties: {
      code: { type: "string", minLength: 1, maxLength: 40 },
      keepers: { type: "array", items: { type: "string" }, maxItems: 20 },
      owner: { type: "string", readOnly: true, "x-formation-caller": "creator" },
    },
  },
  null,
  2,
)}\n`;

// A resource whose records have a state. An expense starts as a draft, is
// submitted, and is then approved or rejected; a rejected one can be made a
// draft again, and an approved one goes nowhere. It is for the callers its
// list names to change, so that there is somebody a 409 must not be said to.
// A list in the body and not a field the server fills with who is calling:
// the app is also generated asking nobody (`callers-the-other-way`), where
// such a field is refused, and the moves have to be held there too.
const expense = `${JSON.stringify(
  {
    title: "Expense",
    type: "object",
    required: ["title", "status", "claimants"],
    properties: {
      title: { type: "string", minLength: 1, maxLength: 200 },
      amount: { type: "number", minimum: 0 },
      status: {
        type: "string",
        enum: ["draft", "submitted", "approved", "rejected"],
        default: "draft",
        "x-formation-moves": {
          draft: ["submitted"],
          submitted: ["approved", "rejected"],
          rejected: ["draft"],
        },
      },
      claimants: { type: "array", items: { type: "string" }, maxItems: 20 },
    },
  },
  null,
  2,
)}\n`;

// The two fields that may have one of several shapes: one told apart by a
// property (a page to open, or a desk to go to), and a word or a list. Each kit
// draws a picker for them that no other field has, a record's page draws the
// shape a value has, and a file of records writes a word in the second as its
// JSON, so that it is read back as a word. Two examples are stated of each: the
// record the tests make then has the one shape, and what it is changed to has
// the other, so both are typed in and both are read back.
const SHAPES = {
  reach: {
    title: "How to reach it",
    oneOf: [
      {
        type: "object",
        required: ["by", "address"],
        properties: {
          by: { const: "web" },
          address: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
      {
        type: "object",
        required: ["by", "room"],
        properties: {
          by: { const: "desk" },
          room: { type: "string", minLength: 1, maxLength: 40 },
        },
      },
    ],
    discriminator: { propertyName: "by" },
    examples: [
      { by: "web", address: "help.example" },
      { by: "desk", room: "Ground floor" },
    ],
  },
  openTo: {
    title: "Open to",
    anyOf: [
      { enum: ["everyone", "staff"] },
      {
        type: "array",
        title: "Named teams",
        items: { type: "string", minLength: 1, maxLength: 40 },
        maxItems: 10,
      },
    ],
    examples: ["everyone", ["Finance", "Facilities"]],
  },
};

// A resource that is a name and those two, for the app whose others are held
// equal to a Rust project's (`packages/cli/src/published.test.ts`): a service in
// Rust takes no field of several shapes. It points at nothing, on purpose. A
// project's tests ask for the file of a list only where its example can be sent
// as it stands.
const helpdesk = `${JSON.stringify(
  {
    title: "Helpdesk",
    type: "object",
    required: ["name", "reach", "openTo"],
    properties: { name: { type: "string", minLength: 1, maxLength: 120 }, ...SHAPES },
  },
  null,
  2,
)}\n`;

// Two resources that between them have one of everything a form here draws: a
// line of text and a long one, a number, a switch, a choice, a date, a field
// that points at another record, a state with its moves, and the two that may
// have one of several shapes. Those are the supplier's, for the reason above:
// a purchase points at one.
const supplier = `${JSON.stringify(
  {
    title: "Supplier",
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 120 },
      email: { type: "string", format: "email" },
      ...SHAPES,
    },
  },
  null,
  2,
)}\n`;

const purchase = `${JSON.stringify(
  {
    title: "Purchase",
    type: "object",
    required: ["item", "supplierId", "quantity", "status"],
    properties: {
      item: { type: "string", minLength: 1, maxLength: 120 },
      supplierId: { type: "string", format: "uuid", "x-formation-references": "Supplier" },
      quantity: { type: "integer", minimum: 1, maximum: 1000 },
      category: { type: "string", enum: ["hardware", "software", "services"] },
      neededOn: { type: "string", format: "date" },
      urgent: { type: "boolean", default: false },
      reason: { type: "string", maxLength: 2000 },
      status: {
        type: "string",
        enum: ["draft", "submitted", "approved", "rejected"],
        default: "draft",
        "x-formation-moves": {
          draft: ["submitted"],
          submitted: ["approved", "rejected"],
          rejected: ["draft"],
        },
      },
    },
  },
  null,
  2,
)}\n`;

/** Adds the comments on something, which its own page draws as a stream, and syncs. */
const addComments = (directory, formation, schema, streamed) => {
  const path = join(directory, "schemas", "comment.json");
  const config = join(directory, "formation.config.json");

  writeFileSync(path, `${JSON.stringify(schema, null, 2)}\n`);
  formation("add", "schemas/comment.json");
  rewriteJson(config, streamed);
  // Committed, so held to the repository's format check, as the expense is.
  execFileSync(process.execPath, [prettier, "--write", path, config]);
  formation("sync");
};

/**
 * Adds the two, the one that is pointed at first, as a person adds a resource. Then
 * each supplier's page lists its purchases: a list whose form asks for the supplier
 * itself, so that New there opens with it filled in, where the reply of the other
 * kit's app is handed its notice and asks for none.
 */
const addPurchases = (directory, formation) => {
  [
    ["supplier", supplier],
    ["purchase", purchase],
  ].forEach(([name, schema]) => {
    const path = `schemas/${name}.json`;

    writeFileSync(join(directory, path), schema);
    formation("add", path);
    // Committed, so held to the repository's format check, as the expense is.
    execFileSync(process.execPath, [
      prettier,
      "--write",
      join(directory, path),
      join(directory, "formation.config.json"),
    ]);
  });
  rewriteJson(join(directory, "formation.config.json"), (config) => ({
    ...config,
    resources: config.resources.map((resource) =>
      resource.schema === "schemas/supplier.json"
        ? { ...resource, layout: { under: [{ list: "purchases", by: "supplierId" }] } }
        : resource,
    ),
  }));
  // And what is said of a supplier, as a stream: with a form that asks which supplier.
  addComments(
    directory,
    formation,
    commentOn("supplierId", "Supplier"),
    withCommentsStreamed("schemas/supplier.json", "supplierId"),
  );
};

/** The folders of what those two apps are given after their create, which a create over them would find in its way. */
const ADDED = {
  moves: ["expenses"],
  purchases: ["suppliers", "purchases", "comments"],
  follows: ["notices", "replies", "helpdesks", "comments"],
};

/**
 * Whose an expense is, and who may make which move, as a config states them:
 * every caller's to read and its claimants' to change, and approving or
 * rejecting one takes a role besides. Submitting one, and taking a rejected
 * one back to a draft, ask nothing more than an update does.
 */
const MOVING = {
  "schemas/expense.json": {
    records: { read: "all", write: "claimants" },
    moves: { approved: ["approver"], rejected: ["approver"] },
  },
};

/**
 * Adds the notice, with its list followed, which takes no line written by hand: the
 * entry point closes what is followed from the start. And the reply, whose form
 * is handed the notice it is to. And the helpdesk, for its two fields that may have
 * one of several shapes.
 */
const addFollowed = (directory, formation) => {
  const path = join(directory, "schemas", "notice.json");
  const reply = join(directory, "schemas", "reply.json");
  const desk = join(directory, "schemas", "helpdesk.json");
  const config = join(directory, "formation.config.json");

  writeFileSync(path, `${JSON.stringify(NOTICE, null, 2)}\n`);
  formation("add", "schemas/notice.json");
  writeFileSync(reply, `${JSON.stringify(REPLY, null, 2)}\n`);
  formation("add", "schemas/reply.json");
  writeFileSync(desk, helpdesk);
  formation("add", "schemas/helpdesk.json");
  rewriteJson(config, withNoticesFollowed);
  rewriteJson(config, withRepliesHanded);
  // Committed, so held to the repository's format check, as the expense is.
  execFileSync(process.execPath, [prettier, "--write", path, reply, desk, config]);
  // And what is said of a notice, as a stream beside the list: its form is handed the
  // notice, as the reply's is.
  addComments(
    directory,
    formation,
    commentOn("noticeId", "Notice"),
    withCommentsStreamed("schemas/notice.json", "noticeId", { given: ["noticeId"] }),
  );
};

/**
 * Adds the expense to a project that asks who is calling, with its rules.
 * `formation` runs the CLI in the project. The last sync is the caller's to
 * run, since the app this is done to has one coming.
 */
const addMoving = (directory, formation) => {
  writeFileSync(join(directory, "schemas", "expense.json"), expense);
  // Added open to whoever is signed in, as `add` adds a resource to a
  // project that asks who is calling, and then told the rest.
  formation("add", "schemas/expense.json");
  rewriteJson(join(directory, "formation.config.json"), (config) => ({
    ...config,
    resources: config.resources.map((resource) => ({
      ...resource,
      ...MOVING[resource.schema],
    })),
  }));
  // Both are committed, so held to the repository's format check, and
  // `JSON.stringify` breaks a short list over lines where Prettier does not.
  // Nothing is generated from how either is laid out.
  execFileSync(process.execPath, [
    prettier,
    "--write",
    join(directory, "formation.config.json"),
    join(directory, "schemas", "expense.json"),
  ]);
};

/**
 * Which records of each a caller is given, as a config states it under
 * "records". And for a thread, who may ask at all: reading one takes a role
 * that changing one does not. That is the one shape of rules under which a
 * refusal could tell of a record. Somebody let change threads and not read
 * them, asking to change one that is not theirs, would learn from "you may
 * not" that it is there, so they are answered as for a thread there is not,
 * and the project's tests ask it only where the rules have that shape.
 *
 * A message takes the role to read a thread for everything: it is given to
 * whoever is given its thread, and a write of one is answered by whether its
 * caller is given the thread it names. Open to anybody a thread's own routes
 * turn away, it would tell them of threads, and `sync` refuses that.
 *
 * And the list of messages can be followed, which is a second way to be given
 * records and has to be kept to the same rules for as long as it is open. It
 * says no more than that, so it keeps to its turn: a message is not every
 * caller's, and a write that ended a wait would show in when the next thing
 * comes. `askingForTheWake` is the same project having asked for that anyway.
 *
 * The drafts are followed too. A draft says when it was last changed, which a message
 * does not, so that list tells of changes as well, by a second statement that has to be
 * kept to the rule as the first is.
 */
const MESSAGING = {
  "schemas/thread.json": {
    access: { read: ["reader"], write: "signed-in" },
    records: { read: "members", write: "owner" },
  },
  "schemas/message.json": {
    access: { read: ["reader"], write: ["reader"] },
    records: { read: "threadId", write: "author" },
    follow: true,
  },
  "schemas/note.json": { records: { read: "all", update: "author", delete: "editors" } },
  "schemas/draft.json": {
    records: { read: "readers", update: "readers", delete: "all" },
    follow: true,
  },
  "schemas/shelf.json": { records: { read: "all", update: "owner", delete: "keepers" } },
};

/** The same config with those rules on the resources they are for. */
const withRecordRules = (config) => ({
  ...config,
  resources: config.resources.map((resource) => ({
    ...resource,
    ...MESSAGING[resource.schema],
  })),
});

/**
 * Adds the five to a project, with their rules: what the variant below does
 * to a copy of an app, and what a fault in keeping the rules is made after.
 * `formation` runs the CLI in the project.
 */
const addMessaging = (directory, formation) => {
  writeFileSync(join(directory, "schemas", "thread.json"), thread);
  writeFileSync(join(directory, "schemas", "message.json"), message);
  writeFileSync(join(directory, "schemas", "note.json"), note);
  writeFileSync(join(directory, "schemas", "draft.json"), draft);
  writeFileSync(join(directory, "schemas", "shelf.json"), shelf);
  formation("add", "schemas/thread.json");
  formation("add", "schemas/message.json");
  formation("add", "schemas/note.json");
  formation("add", "schemas/draft.json");
  // Keyed from the start: a key changed after the table is made is a
  // migration the tool leaves for its reader to finish.
  formation("add", "schemas/shelf.json", "--key", "code", "--plural", "Shelves");
  // Added open to whoever is signed in, as `add` adds a resource to a
  // project that asks who is calling, and then told whose each record is.
  rewriteJson(join(directory, "formation.config.json"), withRecordRules);
  formation("sync");
  copyFileSync(
    join(root, "scripts", "following-in-app.ts"),
    join(directory, "test", "following.test.ts"),
  );
  addBrokenAnswers(directory);
};

/**
 * Has the list of messages ask for the wake by name (`"wake": "shows-writes"`
 * beside its `"follow": true`), and generates it again: a write then ends the
 * wait of whoever follows. The test beside the app's own
 * reads the config, and holds the list to what it says there.
 */
const askingForTheWake = (directory, formation) => {
  rewriteJson(join(directory, "formation.config.json"), (config) => ({
    ...config,
    resources: config.resources.map((resource) =>
      resource.schema === "schemas/message.json" ? { ...resource, wake: "shows-writes" } : resource,
    ),
  }));
  // It says what that shows, as every run of such a project does.
  formation("sync");
};

/**
 * Puts the tests of what is in between beside the tests of an app that has something
 * there: an answer cut off on its way, and a service that is away while a page asks.
 */
const addBrokenAnswers = (directory) => {
  if (!existsSync(join(directory, "vite.config.ts"))) return;

  ["broken-answer", "away"].forEach((name) =>
    copyFileSync(
      join(root, "scripts", `${name}-in-app.ts`),
      join(directory, "test", `${name}.test.ts`),
    ),
  );
};

const rewriteJson = (path, change) =>
  writeFileSync(
    path,
    `${JSON.stringify(change(JSON.parse(readFileSync(path, "utf8"))), null, 2)}\n`,
  );

const withoutDescription = (config) => {
  const { openapi: _openapi, ...server } = config.server;

  return { ...config, server };
};

/** The same config with the project asking who is calling, or no longer asking. */
const withCallersTheOtherWay = (config) =>
  (config.server.auth ?? "none") === "none"
    ? {
        ...config,
        server: { ...config.server, auth: "oidc" },
        resources: config.resources.map((resource) => ({
          ...resource,
          // One rule of each kind, so that all three answers are asked for.
          access: { list: "anyone", read: "signed-in", write: ["maintainer"], delete: ["admin"] },
        })),
      }
    : {
        ...config,
        server: { ...config.server, auth: "none" },
        // With everything that is about a caller: who may ask, whose a record
        // is, and who may make a move. Which moves there are is the schema's
        // to say and stays, held with nobody asked anything.
        resources: config.resources.map(
          ({ access: _access, records: _records, moves: _moves, ...resource }) => resource,
        ),
      };

/**
 * The same config with the customers of the variant below read only by
 * whoever holds a role. Nothing else in a golden app's config asks a role of
 * a read, so nothing else has a read that is refused for want of one: the
 * 403 a list and a read are then answered with, and the entry that says so
 * where reads are kept, would be asserted by no run at all.
 */
const withCustomersForAuditors = (config) => ({
  ...config,
  resources: config.resources.map((resource) =>
    resource.schema === "schemas/customer.json"
      ? { ...resource, access: { read: ["auditor"] } }
      : resource,
  ),
});

/** The same config with every read put on record, or no longer. */
const withReadsTheOtherWay = (config) => {
  const { audit, ...server } = config.server;

  return {
    ...config,
    server: audit === "reads-and-writes" ? server : { ...server, audit: "reads-and-writes" },
  };
};

/**
 * Puts the test of a project's GraphQL beside the app's own
 * (`scripts/graphql-in-app.ts`), which is what notices the faults in
 * `graphFaultsOf`. It finds a caller by the template's own `test/callers.ts`,
 * which is written for each way a project is created asking who that is. The
 * surface itself the create wrote (`--graphql graph`): the key,
 * the package among the dependencies, and `src/graphql/`. No template has a
 * test of it, since no template has the surface.
 */
const answeringGraphQL = (directory) =>
  copyFileSync(
    join(root, "scripts", "graphql-in-app.ts"),
    join(directory, "test", "graphql.test.ts"),
  );

/**
 * A page of the app's own, put in the way the created project's README says to: the
 * code is the README's, taken out of it, so that what a person copies is what is held
 * to compile. The project's tests are run with it there, first in the navigation.
 */
const ownPageCode = (directory) => {
  const readme = readFileSync(join(directory, "README.md"), "utf8");
  const section = readme.split("\n### A page of your own\n")[1]?.split(/\n##+ /)[0] ?? "";
  const [page, imports, list, recordPage, recordList, ...more] = [
    ...section.matchAll(/```tsx\n([\s\S]*?)```/g),
  ].map(([, code]) => code);

  if (recordList === undefined || more.length > 0) {
    throw new Error(
      "The README's section on a page of one's own no longer has its five pieces of code.",
    );
  }

  return { page, imports, list, recordPage, recordList };
};

/** `src/web/App.tsx` with a page of the project's own imported and a list of pages of its own. */
const withOwnPages = (directory, imports, list) => {
  const app = join(directory, "src", "web", "App.tsx");
  const written = readFileSync(app, "utf8");
  const importing = 'import { authentication, pages } from "./pages";\n';
  const firstOfItsOwn = 'const TITLE = "';

  if ([importing, firstOfItsOwn].some((text) => written.split(text).length !== 2)) {
    throw new Error("src/web/App.tsx no longer has the lines the README says to change.");
  }

  writeFileSync(
    app,
    written
      .replace(importing, () => imports)
      .replace(firstOfItsOwn, () => `${list}\n${firstOfItsOwn}`),
  );
};

const addOwnPage = (directory) => {
  const { page, imports, list } = ownPageCode(directory);

  writeFileSync(join(directory, "src", "web", "FirstPage.tsx"), page);
  withOwnPages(directory, imports, list);
};

/**
 * A page of the app's own in place of the generated page for one record, the README's
 * code again. "Import it as `FirstPage` is imported" is done as it is said: the same
 * two lines, with the other page's name. The project's tests then ask of this page
 * what they ask of the one it replaced, which is the README's claim about it.
 */
const addOwnRecordPage = (directory) => {
  const { imports, recordPage, recordList } = ownPageCode(directory);

  writeFileSync(join(directory, "src", "web", "RecordPage.tsx"), recordPage);
  withOwnPages(directory, imports.replaceAll("FirstPage", "RecordPage"), recordList);
};

const variants = [
  {
    // What the README says of a page of one's own, done. Under both kits, whose
    // `App.tsx` is not one file, and in the app that asks who is calling, where the
    // tests of its frame count pages too.
    name: "a-page-of-its-own",
    in: (directory) => [FULL_STACK, KIT, CERTIFIED].includes(directory),
    steps: (project) => {
      addOwnPage(project.copy);
      project.typecheck();
      project.test();
    },
  },
  {
    // The README's other page of one's own: the one for a single record, in place of
    // the generated one. The tests of the app's frame ask of whatever page is there
    // for a link back, for nothing left loading, and for what is said where no record
    // is, so a README whose page lacked one of the three fails here.
    name: "a-record-page-of-its-own",
    in: (directory) => [FULL_STACK, KIT, CERTIFIED].includes(directory),
    steps: (project) => {
      addOwnRecordPage(project.copy);
      project.typecheck();
      project.test();
    },
  },
  {
    // A resource with a state, a list and a number, in the app whose tests
    // open a browser. What was created has one resource, and its form has
    // neither: this is the claim that the run needs no line changed for a
    // resource that is added. One look, since what a page looks like in the
    // other two is asked of the app as it was created.
    name: "a-state-moved-in-a-browser",
    in: (directory) => directory === FULL_STACK,
    steps: (project) => {
      addOpenMoving(project.copy);
      project.typecheck();
      project.inBrowser("light");
    },
  },
  {
    // The created project's own README: to put every read on record, set
    // "audit" to "reads-and-writes" under "server" and run npm run sync. That
    // changes what every resource's handlers put on record, under tests that
    // were written once and read the setting to know what to hold the app
    // to. In the app that was made keeping reads it is the same change made
    // backwards, which is the way out the README gives.
    //
    // In an app created asking nobody the asking is turned on with it. An
    // entry for a read then says who asked, and each web framework's way of
    // handing a list and a read their caller is what puts that there. The
    // app that keeps reads and stops asking is the next variant, in the app
    // that was made keeping them.
    //
    // And a resource that can only be read is added. Where reads are kept
    // its routes take somewhere to put entries, and where they are not they
    // take none, because it changes nothing: the one resource whose routes
    // are called differently by the app on either side of the setting.
    //
    // Read by whoever holds a role, and by nobody else (see
    // `withCustomersForAuditors`). The project's tests then refuse a caller
    // with no role a list and a read, and where reads are kept hold both
    // refusals to their entries. They count them against the config too, so
    // a run in which none was asserted fails and does not pass for want of
    // anything to do.
    name: "reads-the-other-way",
    steps: (project) => {
      const config = join(project.copy, "formation.config.json");
      const asking = (JSON.parse(readFileSync(config, "utf8")).server.auth ?? "none") !== "none";

      rewriteJson(config, (current) =>
        withReadsTheOtherWay(asking ? current : withCallersTheOtherWay(current)),
      );
      project.formation("sync");
      writeFileSync(join(project.copy, "schemas", "customer.json"), customer);
      project.formation("add", "schemas/customer.json", "--operations", "list,read");
      rewriteJson(config, withCustomersForAuditors);
      project.formation("sync");
      project.typecheck();
      project.test();
    },
  },
  {
    // The created project's own README: to start asking who is calling, set
    // "auth", give every resource an "access" and run npm run sync. That
    // changes the signature of every handler and every route factory, under
    // an entry point and tests that were written once. In an app that was
    // created asking, it is the same change made backwards. Either way the
    // project has to compile and pass afterwards, and in the first its tests
    // then hold each of the three kinds of rule to its answer, through that
    // app's own web framework.
    name: "callers-the-other-way",
    steps: (project) => {
      rewriteJson(join(project.copy, "formation.config.json"), withCallersTheOtherWay);
      project.formation("sync");
      project.typecheck();
      project.test();
    },
  },
  {
    // The created project's own README: "To stop serving it, remove "openapi"
    // from formation.config.json and run npm run sync". Doing so used to take
    // a parameter away from `createApp` that `src/server.ts` still passed, and
    // leave a test asking for a document nothing served.
    name: "no-description",
    steps: (project) => {
      rewriteJson(join(project.copy, "formation.config.json"), withoutDescription);
      project.formation("sync");
      project.typecheck();
      project.test();
    },
  },
  {
    // A resource that is mounted and cannot be listed. The project's tests
    // used to ask every mounted resource for a page, and parse a 404.
    name: "not-listable",
    steps: (project) => {
      writeFileSync(join(project.copy, "schemas", "customer.json"), customer);
      project.formation("add", "schemas/customer.json", "--operations", "read,create");
      project.typecheck();
      project.test();
    },
  },
  {
    // Records that point at each other. A card's example cannot be sent until
    // there is a board for it to be on, so the app publishes it apart
    // (`linked`), and the project's tests make the board first. They then ask
    // what a foreign key keeps, of the repositories in memory and of the
    // tables its own migration makes: a card on no board is refused, with the
    // field, and a board with a card on it is not deleted. No other golden
    // app has a record that points, so without this nothing committed would
    // run those tests on anything.
    //
    // In an app with a web side, its pages are handed each other's clients
    // (`related` in `src/web/pages.tsx`): a card's page asks the boards what
    // each is called, and its form picks a board. The typecheck holds that
    // wiring to the pages' own types, and the build is the bundle a browser
    // would be sent, which the typecheck does not make.
    name: "linked",
    steps: (project) => {
      writeFileSync(join(project.copy, "schemas", "board.json"), board);
      writeFileSync(join(project.copy, "schemas", "card.json"), card);
      project.formation("add", "schemas/board.json");
      project.formation("add", "schemas/card.json");
      project.typecheck();
      project.test();
      if (existsSync(join(project.copy, "vite.config.ts"))) project.buildWeb();
    },
  },
  {
    // Records that are not every caller's. No golden app states a rule about
    // them, so without this nothing committed would be generated with one:
    // not a repository that is asked as somebody, not a handler that asks
    // whose a record is, not a line of the project's own tests of either.
    // Those tests are made of the rules the app publishes, and of a project
    // that states none they ask nothing.
    //
    // Only in an app that asks who is calling. A rule about a caller in one
    // that asks nobody is refused at sync, and that is said by the CLI's own
    // tests.
    //
    // In an app with a web side they get pages like any other resource,
    // and the typecheck and the build hold those to the clients they are
    // handed, which now answer `forbidden` in more places.
    name: "record-rules",
    in: (directory) => IDENTIFIES.includes(directory),
    steps: (project) => {
      addMessaging(project.copy, project.formation);
      project.typecheck();
      project.test();
      if (existsSync(join(project.copy, "vite.config.ts"))) project.buildWeb();
      // And again with the list of messages woken by a write, which is other
      // text in its handlers and other things to hold it to.
      askingForTheWake(project.copy, project.formation);
      project.typecheck();
      project.test();
    },
  },
  {
    // A project with no resources yet, with a description and then without:
    // the two parameters of `createApp` that then go unread, one at a time and
    // together. Only the app module is compiled. The entry point and the
    // tests are about an app with a database behind it, and an app that
    // mounts nothing has no resource to take a database client's type from.
    name: "no-resources",
    steps: (project) => {
      const config = join(project.copy, "formation.config.json");

      writeFileSync(
        join(project.copy, "tsconfig.app.json"),
        `${JSON.stringify({ extends: "./tsconfig.json", include: ["src/app.ts"] }, null, 2)}\n`,
      );
      // In the app that answers GraphQL the key goes with the resources. A
      // schema with nothing to ask by is refused, which the CLI's own tests
      // say, and what is asked here is the app module of a project that
      // mounts nothing.
      rewriteJson(config, (current) => {
        const { graphql: _graphql, ...server } = current.server;

        return { ...current, server, resources: [] };
      });
      project.formation("sync");
      project.typecheck("-p", "tsconfig.app.json");
      rewriteJson(config, withoutDescription);
      project.formation("sync");
      project.typecheck("-p", "tsconfig.app.json");
    },
  },
];

// ---- What the project's own tests would notice -----------------------------------
//
// A created project's tests are worth what they catch, and for a long time
// they caught nothing a generator could get wrong in storage: they asked every
// resource for a page, of a database with nothing in it. Each fault below is a
// mistake of that kind, made to a copy of a golden app: a statement that
// deletes nothing, two values stored in each other's columns, a record
// changed and never kept. Each still compiles, which is checked, because a
// mistake the compiler sees needs no test. The claim checked is that the
// project's own `npm test` then fails.
//
// They are all made to the storage of one resource of one app. The files they
// change are the same in every golden app (a repository knows nothing of the
// web framework in front of it), and so are the tests.

const POSTGRES = "src/resources/tasks/repository.postgres.ts";
const HANDLERS = "src/resources/tasks/handlers.ts";
const MEMORY = "src/resources/tasks/repository.ts";
const SCHEMA = "src/resources/tasks/schema.ts";

const faults = [
  {
    name: "a delete statement that deletes nothing",
    file: POSTGRES,
    // By the constant's name: a delete that is held to a version is a second
    // statement, and begins as this one does.
    from: 'const REMOVE = `delete from "tasks" where "id" = $1',
    to: 'const REMOVE = `delete from "tasks" where false and "id" = $1',
  },
  {
    name: "a delete held to a version that deletes nothing",
    file: POSTGRES,
    from: 'const REMOVE_HELD = `delete from "tasks" where "id" = $1',
    to: 'const REMOVE_HELD = `delete from "tasks" where false and "id" = $1',
  },
  {
    name: "a write that goes over whatever version it was held to",
    file: HANDLERS,
    from: ".some((tag) => tag === version);",
    // The version is still read, so that the fault compiles: a name nothing
    // reads does not.
    to: ".some((tag) => tag === version || tag.length > 0);",
  },
  {
    name: "a write that is refused whatever version it names",
    file: HANDLERS,
    from: ".some((tag) => tag === version);",
    to: ".some((tag) => tag === `not ${version}`);",
  },
  // A list asked for as CSV is the same list as the JSON one, written as a
  // file. The project's tests hold every file to the JSON list beside it, so
  // either of these is a file that differs from it.
  {
    name: "a CSV that lets a spreadsheet run a cell that starts with = + - or @",
    file: HANDLERS,
    from: "const FORMULA = /^'*[=+\\-@\\t\\r]/;",
    to: "const FORMULA = /^[\\t\\r]/;",
  },
  {
    name: "a CSV of the whole list, whatever it was narrowed to",
    file: HANDLERS,
    from: "      filter,\n      // Only where one was asked for",
    to: "      filter: csv ? {} : filter,\n      // Only where one was asked for",
  },
  // A list narrowed to what a field's text contains. The project's tests ask
  // each text a record holds with A to Z the other way round, which has to
  // find it, and with a letter more, which has to find nothing.
  {
    name: "a search in memory that folds the record's text and not the asked, so MILK does not find milk",
    file: MEMORY,
    from: "folded(held).includes(folded(asked))",
    // `folded` is still called, so that the fault compiles: a function
    // nothing calls does not.
    to: "folded(held).includes(asked)",
  },
  {
    name: "a search in the database that is never asked what text to look for",
    file: POSTGRES,
    from: 'filter["title.contains"] ?? null',
    to: "null",
  },
  // A file of records taken in is the way out read back. The project's tests
  // send every list's file back to a service that holds nothing, with a row
  // spoiled and then whole, and hold what is stored to what was listed.
  {
    name: "a file of records half stored: the good rows kept though a row was refused",
    file: HANDLERS,
    from: "    if (issues.length > 0) return fileRejected(issues);\n",
    to:
      "    if (issues.length > 0)\n" +
      "      return repository\n" +
      '        .createAll(checked.flatMap((entry) => ("input" in entry ? [entry.input] : [])))\n' +
      "        .then(() => fileRejected(issues));\n",
  },
  {
    name: "a file of records whose text keeps the guard the way out put on it",
    file: HANDLERS,
    from: "/^''*[=+\\-@\\t\\r]/.test(text) ? text.slice(1) : text",
    to: "/^''*[=+\\-@\\t\\r]/.test(text) ? text.slice(0) : text",
  },
  {
    name: "a file of records whose rows are numbered one off",
    file: HANDLERS,
    from: "  const start: CsvReading = {\n    at: 0,\n    row: 1,",
    to: "  const start: CsvReading = {\n    at: 0,\n    row: 0,",
  },
  {
    name: "an insert that stores two values in each other's columns",
    file: POSTGRES,
    from: "values ($1, $2, $3, $4, $5)",
    to: "values ($2, $1, $3, $4, $5)",
  },
  {
    name: "an update that writes two values into each other's columns",
    file: POSTGRES,
    from: 'const UPDATE = `update "tasks"\nset "title" = $2, "notes" = $3',
    to: 'const UPDATE = `update "tasks"\nset "title" = $3, "notes" = $2',
  },
  // A revise has a statement of its own, so each of the two can be wrong alone.
  {
    name: "a revise that writes two values into each other's columns",
    file: POSTGRES,
    from: 'const REVISE = `update "tasks"\nset "title" = $2, "notes" = $3',
    to: 'const REVISE = `update "tasks"\nset "title" = $3, "notes" = $2',
  },
  {
    name: "a revise that never finds the row it read",
    file: POSTGRES,
    from: 'where "id" = $1 and xmin::text = $7',
    to: 'where "id" = $1 and false and xmin::text = $7',
  },
  {
    name: "an update that matches no row",
    file: POSTGRES,
    from: 'where "id" = $1\nreturning',
    to: 'where "id" = $1 and false\nreturning',
  },
  {
    name: "a column read back under another field's name",
    file: POSTGRES,
    from: '"id", "title", "notes",',
    to: '"id", "title", "title" as "notes",',
  },
  {
    name: "an in-memory revise that writes nothing and says it did",
    file: MEMORY,
    from: "const written = await repository.update(id, changed.input);",
    // What a replace comes to is a union now, so the fault is made of one:
    // the record as it is held, said to have been written.
    to:
      "const held = await repository.read(id);\n" +
      "        const written =\n" +
      '          held === undefined ? { kind: "missing" as const } : { kind: "updated" as const, record: held };',
  },
  {
    name: "an in-memory delete that says it deleted and did not",
    file: MEMORY,
    // The one line of a remove that removes. What it is put in place of still
    // reads the map, so that the fault is a statement and compiles.
    from: "        records.delete(id);\n",
    to: "        records.has(id);\n",
  },
  {
    name: "an in-memory update that answers with the new record and keeps the old",
    file: MEMORY,
    from: "records.set(id, record);",
    to: "",
  },
  // A validator that has lost a rule, which every test made of good records
  // passes. Each is one the cases beside the example are there to notice: a
  // bound, and a set of options read as any text. (The table checks the second
  // as well, and answers a 500 for it, which is no refusal.)
  {
    name: "a title that may be empty",
    file: SCHEMA,
    from: 'z.string().min(1, "Required").max(200,',
    to: "z.string().max(200,",
  },
  {
    name: "a date that may be any text",
    file: SCHEMA,
    from: 'dueOn: z.iso.date("Enter a date").optional(),',
    to: "dueOn: z.string().optional(),",
  },
];

// The same claim about who is let in. Each fault below still compiles, and is
// one a generator or a careless edit could make: a rule looser in the code than
// in the config, a check that believes anybody, a route that never asks, a
// token believed for the wrong reason. They are made to the app that
// identifies its callers, whose rules are the ones `formation create` starts a
// project with.

const ROUTES = "src/resources/tasks/routes.ts";
const AUTH = "src/auth.ts";

const SOMEBODY = '{ kind: "identified", subject: "", roles: [] }';

const accessFaults = [
  {
    name: "a rule that is looser in the code than in the config",
    file: HANDLERS,
    from: '  delete: "signed-in",\n} as const;',
    to: '  delete: "anyone",\n} as const;',
  },
  {
    name: "a check that takes a caller nobody identified for one somebody did",
    file: HANDLERS,
    from: 'grant === "anyone" || caller.kind === "identified" ? undefined : UNAUTHENTICATED;',
    to: 'grant === "anyone" || caller.kind !== undefined ? undefined : UNAUTHENTICATED;',
  },
  {
    name: "a route that asks nobody who is calling",
    file: ROUTES,
    // The delete's, by what follows it: every route that names one record
    // asks who is calling in these words, and only a delete reads its key and
    // then `If-Match` with no body between.
    from: '        await asked(c, "remove", c.req.param("taskKey")),\n        c.req.param("taskKey"),\n        c.req.header("If-Match"),\n',
    to: `        ${SOMEBODY},\n        c.req.param("taskKey"),\n        c.req.header("If-Match"),\n`,
  },
  {
    // The service's own failure, on record as a refusal of nobody: an entry
    // that says a caller with no proof was let as far as a 500.
    name: "a request whose sender could not be found out, put on record as sent by nobody",
    file: ROUTES,
    from: "      await audit?.(unidentified(operation, key, arrived));\n",
    to: '      await audit?.({ ...unidentified(operation, key, arrived), caller: { kind: "anonymous" } });\n',
  },
  {
    name: "a request whose sender could not be found out, on record under an id its answer does not carry",
    file: ROUTES,
    from: "      await audit?.(unidentified(operation, key, arrived));\n",
    to: '      await audit?.(unidentified(operation, key, { ...arrived, request: "00000000-0000-4000-8000-000000000000" }));\n',
  },
  {
    name: "a refusal that does not say what to come back with",
    file: ROUTES,
    from: '  if (answer.status === 401) c.header("WWW-Authenticate", answer.challenge);\n',
    to: "",
  },
  {
    name: "an app that takes a caller for somebody when it is told no way to find out",
    file: "src/app.ts",
    from: 'const nobody: Identify = () => Promise.resolve({ kind: "anonymous" });',
    to: `const nobody: Identify = () => Promise.resolve(${SOMEBODY});`,
  },
  {
    name: "a token believed whoever it was meant for",
    file: AUTH,
    from: "        audience: settings.audience,\n",
    to: "",
  },
  {
    name: "a token believed whichever provider issued it",
    file: AUTH,
    from: "        issuer: settings.issuer,\n",
    to: "",
  },
  {
    name: "a token believed for ever, for not saying when it expires",
    file: AUTH,
    from: '        requiredClaims: ["exp"],\n',
    to: "",
  },
  {
    name: "a token believed an hour after it expired",
    file: AUTH,
    from: "const CLOCK_TOLERANCE_SECONDS = 5;",
    to: "const CLOCK_TOLERANCE_SECONDS = 3600;",
  },
  {
    // Every machine taken for this one, which is the one place plain HTTP
    // is let through.
    name: "keys fetched unencrypted from another machine",
    file: AUTH,
    from: "/^127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(url.hostname)",
    to: "/./.test(url.hostname)",
  },
  {
    // The one way round that refusal is the keys' host said a second time.
    // Taken on any word at all, it is a switch somebody leaves on.
    name: "keys fetched unencrypted on a word that is not their host",
    file: AUTH,
    from: "exec(written)?.[1] === unencrypted",
    to: "exec(written)?.[1] !== undefined",
  },
  // A token the provider signed for something else: an ID token above all,
  // which an application is handed when somebody signs in to it. Each of
  // these takes away one of the marks such a token is known by, or one of
  // the two settings that ask for more. The signature, the issuer, the
  // audience and the expiry all still hold, so nothing above notices.
  {
    name: "a token taken whatever its header says it is",
    file: AUTH,
    from: "if (kind !== undefined && !TOKEN_TYPES.includes(kind)) {",
    to: 'if (kind === "" && !TOKEN_TYPES.includes(kind)) {',
  },
  {
    name: "a token taken whatever it says it is among its claims",
    file: AUTH,
    from: 'Object.hasOwn(payload, "typ") && payload["typ"] !== "Bearer"',
    to: 'Object.hasOwn(payload, "typ") && payload["typ"] === ""',
  },
  {
    name: "a token that carries what only an ID token does, taken",
    file: AUTH,
    from: '["at_hash", "c_hash"].find(',
    to: '["c_hash"].find(',
  },
  {
    // Told to take access tokens only, and taking what says it is any JWT.
    name: "a token taken that does not say it is an access token, where only those are asked for",
    file: AUTH,
    from: 'settings.tokenType === "at+jwt" && kind !== ACCESS_TOKEN_TYPE',
    to: 'settings.tokenType === "at+jwt" && kind !== undefined && !TOKEN_TYPES.includes(kind)',
  },
  {
    // Amazon Cognito's ID token, which has no other mark.
    name: "a token taken whatever it says it is for",
    file: AUTH,
    from: 'Object.hasOwn(payload, "token_use") && payload["token_use"] !== "access"',
    to: 'Object.hasOwn(payload, "token_use") && payload["token_use"] === ""',
  },
  {
    // Refused only where it is bound the one way somebody thought of.
    name: "a token bound to a key taken as if it were bound to none",
    file: AUTH,
    from: 'if (Object.hasOwn(payload, "cnf")) {',
    to: 'if (Object.hasOwn(payload, "cnf") && typeof payload["cnf"] === "string") {',
  },
  {
    // The other way to get this wrong: a token every provider would call a
    // JWT, turned away for the way its header spells that.
    name: "a token refused for saying application/jwt, which is a JWT",
    file: AUTH,
    from: 'return lowered.startsWith("application/") ? lowered.slice("application/".length) : lowered;',
    to: "return lowered;",
  },
  {
    // What a token says is whatever somebody put in it, and as long as a
    // request may be.
    name: "what a token said written into the log however long it is",
    file: AUTH,
    from: "characters.slice(0, SHOWN_AT_MOST).map(written)",
    to: "characters.map(written)",
  },
  {
    // A line separator that is not a control character, and the mark that
    // turns the rest of a line to read backwards.
    name: "what a token said written into the log in characters that are not plain ones",
    file: AUTH,
    from: ": /^[\\x20-\\x7e]$/.test(character)",
    to: ": /^[^\\x00-\\x1f]$/u.test(character)",
  },
  {
    // A list of roles that something put on every object is then every
    // caller's.
    name: "roles read from a name the token does not hold",
    file: AUTH,
    from: "!Array.isArray(held) && Object.hasOwn(held, name)\n",
    to: "!Array.isArray(held) && name in held\n",
  },
  {
    name: "a token taken whichever client it was issued to, where the clients are listed",
    file: AUTH,
    from: 'typeof party === "string" && settings.authorizedParties.includes(party)',
    to: 'typeof party === "string" && settings.authorizedParties.length > 0',
  },
  {
    // What the default was: every service's roles at once.
    name: "roles taken from the whole realm when nothing says where they are",
    file: AUTH,
    from: '  "resource_access",\n  audience,\n  "roles",\n];',
    to: '  "realm_access",\n  ...(audience === "" ? [] : ["roles"]),\n];',
  },
  {
    // The audience as a dotted path, which an address is not.
    name: "a service name with a dot in it read as two names when the roles are looked for",
    file: AUTH,
    from: '  "resource_access",\n  audience,\n  "roles",\n];',
    to: '  "resource_access",\n  ...audience.split("."),\n  "roles",\n];',
  },
  {
    // Whoever holds one such token then writes to the server's output for
    // as long as they care to.
    name: "the reason a signed token was refused said every time it is sent",
    file: AUTH,
    from: "if (told.has(why) || told.size > most) return;",
    to: "if (told.size > most) return;",
  },
];

// And the same claim about how a request's headers are read to find out who
// sent it, which is the one part of that a web framework is under. Three
// things are decided by the reader (`sentOnce`, declared in a resource's
// routes and again in the app for its own route), and each fault takes one
// of them away in one of the two places:
//
//   - a header sent twice names nobody. Read as its first, it is the caller's
//     own whenever a proxy adds its header after it.
//   - neither does any header of a request with a hundred lines or more. Node
//     drops lines past a bound without a word, so with no limit a caller who
//     sends enough of them is whoever their first line says.
//   - nor a value with a byte outside ASCII, which the Rust output refuses
//     and JavaScript would trim into somebody.
//
// What the reader is handed is the framework's (`request.rawHeaders`,
// `request.raw.rawHeaders`, `c.env.incoming`), and the tests that notice ask
// over a socket. So these are made under each framework and not in one app:
// in a copy of each app that was created asking nobody, after the asking is
// turned on in it, which is what `callers-the-other-way` does. Without that,
// nothing committed would run Express's or Fastify's reader at all.
const APP = "src/app.ts";

const readerFaults = [ROUTES, APP].flatMap((file) =>
  [
    {
      name: "the first of a header sent twice believed",
      from: "    values.length === 1 &&\n",
      to: "    values.length >= 1 &&\n",
    },
    {
      name: "a request believed however many header lines it arrives with",
      from: "const HEADER_LINES = 100;\n",
      to: "const HEADER_LINES = 100000;\n",
    },
    {
      name: "a header believed whatever bytes its value holds",
      from: "/^[\\t\\x20-\\x7e]*$/.test(value)",
      to: "/^[^]*$/.test(value)",
    },
  ].map((fault) => ({ ...fault, file, name: `${fault.name}, in ${file}` })),
);

// And one about when a request's body is read, which is the framework's
// business too: each of them reads a body its own way (`bodyOf`, in a
// resource's routes), and what the handlers are given is a way of asking
// for it. Asked for before the caller is known to be allowed, every answer
// is still the same answer, and only its timing differs: a caller who may
// not write has their body taken in whole, or waited for, before they are
// told. The tests that notice send a body that never finishes arriving, so
// like the reader's these are made under each framework with the asking on.
const bodyFaults = [
  {
    name: "a body read before it is known whether its sender may write",
    file: HANDLERS,
    from: "  create: async (caller, sent) => {\n    const denied = refusal(caller, MAY.create);\n\n    if (denied !== undefined) return denied;\n\n    const body = await sent();\n",
    to: "  create: async (caller, sent) => {\n    const body = await sent();\n    const denied = refusal(caller, MAY.create);\n\n    if (denied !== undefined) return denied;\n",
  },
];

/** The apps created asking nobody, one to a web framework. */
const BY_FRAMEWORK = [
  "examples/golden-app",
  "examples/golden-app-express",
  "examples/golden-app-fastify",
];

// And one that is Fastify's alone. Its router matches no key over 100
// characters unless the instance is made to, and answers such a request
// itself: no handler says the record is not there, and nothing is put on
// record of an attempt to change it. The app module lifts the limit where it
// makes the instance, and the test that notices asks by a key of 300.
const LONG_KEYED = "examples/golden-app-fastify";

const routerFaults = [
  {
    name: "a long key answered by the router, and what was tried by it left off the record",
    file: APP,
    from: "    routerOptions: { maxParamLength: Number.MAX_SAFE_INTEGER },\n",
    to: "",
  },
];

// And the same claim about the record of who changed what. Each of these
// leaves every request answered exactly as it was, so only a test that reads
// the record can tell: a write that leaves no trace, an entry that says what
// did not happen, an app that keeps nothing when it is not told where.
const auditFaults = [
  {
    name: "a delete that is not put on record",
    file: HANDLERS,
    from: '    remove: (caller, raw, ifMatch, arrived) =>\n      recorded("remove", caller, raw, arrived, handlers.remove(caller, raw, ifMatch, arrived)),\n',
    to: "",
  },
  {
    name: "an entry that says a refused attempt went through",
    file: HANDLERS,
    from: "        answer.status,\n",
    to: "        200,\n",
  },
  {
    name: "an entry for a create that does not say which record it made",
    file: HANDLERS,
    from: '        "location" in answer ? decodeURIComponent(answer.location) : key,\n',
    to: "        key,\n",
  },
  {
    name: "an app that keeps no record when it is not told where to put one",
    file: "src/app.ts",
    from: '  console.log(JSON.stringify({ log: "audit", at: new Date().toISOString(), ...entry }));',
    to: "  void entry;",
  },
  // And of what was only read, which the app these are made in keeps too
  // (see `apps`). A read answers exactly as it did with or without its
  // entry, so again only a test that reads the record can tell.
  {
    name: "a read that is not put on record",
    file: HANDLERS,
    from: '    read: (caller, raw, arrived) =>\n      recorded("read", caller, raw, arrived, handlers.read(caller, raw, arrived)),\n',
    to: "",
  },
  {
    name: "a list that is not put on record",
    file: HANDLERS,
    from: '    list: (caller, url, accept, arrived) =>\n      recorded("list", caller, undefined, arrived, handlers.list(caller, url, accept, arrived)),\n',
    to: "",
  },
  {
    // The refusals of a change are still on record as refusals, so the
    // tests of those pass: it takes one about a read to notice.
    name: "a refused read recorded as let through",
    file: HANDLERS,
    from: "        answer.status,\n",
    to: '        operation === "read" && answer.status === 401 ? 200 : answer.status,\n',
  },
  {
    // A record handed over with no entry that says to whom: what keeping
    // reads is there to prevent. Every entry is still asked to be kept, so
    // every test that reads the record passes. It takes one whose record
    // cannot be written.
    //
    // Made where a read is handed to what records it, and not inside that:
    // past a `return` for the two reads the compiler takes what is left for
    // no list, and the line that counts what a list handed over stops
    // compiling. A fault has to be one the compiler lets through.
    name: "a read answered though it could not be put on record",
    file: HANDLERS,
    from: '      recorded("read", caller, raw, arrived, handlers.read(caller, raw, arrived)),\n',
    to: [
      '      recorded("read", caller, raw, arrived, handlers.read(caller, raw, arrived)).catch(() =>',
      "        handlers.read(caller, raw, arrived),",
      "      ),",
      "",
    ].join("\n"),
  },
  // And of how a request arrived, which every entry ends with: which request
  // it was, and where it came from. The two things an entry says of that on
  // the service's own word must stay the service's own, and what a header
  // said must stay a header's and be held to a shape. Each of these answers
  // every request exactly as before, so again only a test that reads the
  // record can tell, and three of the four only one that asks over a socket.
  {
    // What a list handed over, which an entry says the size of and nothing
    // more. Left out, a list is still on record as asked for and answered.
    name: "a list on record with nothing of how many records it handed over",
    file: HANDLERS,
    from: '        operation === "list" && answer.status === 200\n          ? "csv" in answer\n            ? answer.rows\n            : (answer.body as TaskPage).items.length\n          : undefined,\n',
    to: "        undefined,\n",
  },
  {
    // The id something in front gave the request, used as the service's own.
    // A caller then chooses what their request is on record as, and two
    // requests can be on record as one.
    name: "a request on record by the id it was given, and not one made here",
    file: ROUTES,
    from: "    request: randomUUID(),\n",
    to: "    request: requestId ?? randomUUID(),\n",
  },
  {
    // The address a header names, taken for the connection's. Every entry
    // then says a request came from wherever its sender liked.
    name: "a request on record as from the address its own header names",
    file: ROUTES,
    from: '  const arrived = arrivalOf(linesOf(c), typeof peer === "string" ? peer : undefined);\n',
    to: '  const arrived = arrivalOf(\n    linesOf(c),\n    headerOf(c)("x-forwarded-for") ?? (typeof peer === "string" ? peer : undefined),\n  );\n',
  },
  {
    // Where a request is said to have come from, read as every other header
    // is: as plain text, or not at all. It is the one header that must not
    // be. A proxy adds its address after whatever a caller sent, on the same
    // line, so one byte from the caller that is not plain text then throws
    // the line away, and the address the proxy vouched for with it.
    // `asItArrived` is still asked, so that the fault is in what is read and
    // not in a function left unused.
    name: "a line with a byte that is not plain is thrown away whole",
    file: ROUTES,
    from: '  const forwardedFor = nearest(asItArrived(raw, "x-forwarded-for").join(","));\n',
    to: '  const forwardedFor = nearest(\n    asItArrived(raw, "x-forwarded-for")\n      .flatMap((line) => sentOnce(["x-forwarded-for", line], "x-forwarded-for") ?? [])\n      .join(","),\n  );\n',
  },
  {
    // Two lines of it read as none, which is the rule this one replaced. A
    // proxy that adds its address as a line of its own, after whatever
    // arrived, then has it taken off the record by any caller who sends a
    // line of their own.
    name: "what a proxy added on a line of its own left out because a caller sent a line too",
    file: ROUTES,
    from: '  const forwardedFor = nearest(asItArrived(raw, "x-forwarded-for").join(","));\n',
    to: '  const forwardedFor = nearest(\n    asItArrived(raw, "x-forwarded-for")\n      .filter((_, _at, lines) => lines.length === 1)\n      .join(","),\n  );\n',
  },
  {
    // A trace id kept whole or not at all, which is the rule this one
    // replaced. A caller who adds one long or odd field after the one a load
    // balancer wrote first then takes the balancer's off the record.
    // `leading` is still asked, so that the fault compiles.
    name: "the trace id a load balancer wrote left out because a caller added a field after it",
    file: ROUTES,
    from: "  const traceId = traced !== undefined && again.length === 0 ? leading(traced) : undefined;\n",
    to: "  const traceId =\n    traced !== undefined && again.length === 0 && leading(traced) === traced ? traced : undefined;\n",
  },
  {
    // The first of two trace ids believed. Which of them a load balancer
    // wrote is not known, and the first may be the caller's own.
    name: "the first of two trace ids on record",
    file: ROUTES,
    from: "  const traceId = traced !== undefined && again.length === 0 ? leading(traced) : undefined;\n",
    to: "  const traceId = traced !== undefined && again.length <= 1 ? leading(traced) : undefined;\n",
  },
  {
    // What a header said of where a request came from, kept only when every
    // part of it is an address: the rule this one replaced. A caller then takes
    // the address a proxy added off the record by sending anything that is no
    // address ahead of it.
    name: "what a proxy added to a header left out because of what a caller sent ahead of it",
    file: ROUTES,
    from: "  const kept = last.slice(last.lastIndexOf(undefined) + 1);\n",
    to: "  const kept = last.includes(undefined) ? [] : last;\n",
  },
  {
    // Read from its start, which is the end a caller writes at. What is on
    // record of a request that passed proxies is then whatever its sender put
    // first, and what the nearest proxy saw only when little came before it.
    name: "what a header said of where a request came from read from its start",
    file: ROUTES,
    from: "    .slice(-FORWARDED_FOR_KEPT)\n",
    to: "    .slice(0, FORWARDED_FOR_KEPT)\n",
  },
  {
    // One more than is said to be kept. The bound is what holds a line of
    // the log to a length, and what a project's README tells whoever reads
    // the log: a sixth address is on record and nobody was told.
    name: "what a header said of where a request came from kept one address past its bound",
    file: ROUTES,
    from: "    .slice(-FORWARDED_FOR_KEPT)\n",
    to: "    .slice(-FORWARDED_FOR_KEPT - 1)\n",
  },
  {
    // A part that is no address, kept as it stands. `AN_ADDRESS` is still
    // asked, so that the fault is in what is kept and not in a pattern left
    // unused, and the parts are still said to be ones that may be absent, so
    // that the line after this one still compiles.
    name: "what a header said of where a request came from kept whatever it is",
    file: ROUTES,
    from: "    .map((part) => AN_ADDRESS.exec(part)?.[1]);\n",
    to: "    .map((part): string | undefined => AN_ADDRESS.exec(part)?.[1] ?? part);\n",
  },
];

// ---- Which records a caller is given ---------------------------------------------
//
// And seven in keeping a record from a caller it is not for. Each is one place
// a rule has to be said again, or said first, and could be left out or put
// second: the statement that counts a list, the delete that names no version,
// the question a write asks of what it points at, what a revise says of a
// body before it has asked whose the record is, which of two rules a write is
// asked by, how many a list may name once its maker is in it, and whom a row
// of a file is made for. None is in an app as created,
// which states no rule about records, so each is made after the thread and
// what goes with it are added (`addMessaging`), in the app that asks who is
// calling.
//
// What notices is the group of the project's tests that is made of the rules
// the app publishes: a caller is asked everything there is to ask about a
// record that is not theirs, and nothing they are answered may differ from
// what they would be answered were it not there.
const THREADS_POSTGRES = "src/resources/threads/repository.postgres.ts";
const THREADS_HANDLERS = "src/resources/threads/handlers.ts";
const THREADS_MEMORY = "src/resources/threads/repository.ts";
const NOTES_HANDLERS = "src/resources/notes/handlers.ts";

const recordFaults = [
  {
    // The list is still only the caller's, and its total is everybody's: how
    // many threads there are that they are not on, and narrowed by a filter,
    // whether one of them holds a value. The subject is still bound and still
    // read, so that the statement takes the values it is handed.
    name: "a total that counts the records a caller is not given",
    file: THREADS_POSTGRES,
    from: '> 0) and $3::text = any("threads"."members")`;\n\n// The list in an order',
    to: "> 0) and $3::text is not null`;\n\n// The list in an order",
  },
  {
    // Whose a record is to delete is asked in the same place as which version
    // it is. Asked only of a delete that names one, a member of a thread who
    // did not make it deletes it by leaving `If-Match` out.
    name: "a delete that names no version, not asked whose the record is",
    file: THREADS_HANDLERS,
    from: '        !removableBy(current, subject)\n          ? { kind: "refuse", refusal: notTheirs(caller) }',
    to: '        ifMatch !== undefined && !removableBy(current, subject)\n          ? { kind: "refuse", refusal: notTheirs(caller) }',
  },
  {
    // What a message's repository asks of a thread before it stores a message
    // on it: whether there is one its caller is given. Answered for any
    // thread there is, a caller posts into a thread they are not on, and is
    // told by the 201 that its key is somebody's.
    name: "a record pointed at a record its caller is not given, and stored",
    file: THREADS_MEMORY,
    from: "  const given = (subject: string, key: ThreadKey): boolean => {\n    const record = records.get(key.toLowerCase());\n\n    return record !== undefined && shown(subject, record);\n  };",
    to: "  const given = (_subject: string, key: ThreadKey): boolean => {\n    const record = records.get(key.toLowerCase());\n\n    return record !== undefined;\n  };",
  },
  {
    // What is wrong with a body that changes part of a record is said of the
    // record as it would become, so it can only be said of a record there is.
    // Said before whose the record is was asked, a caller the rules let
    // change threads and not read them learns from "your body is wrong" that
    // a thread with that key is there: one there is not is answered 404.
    name: "a revise that judges the body before it asks whose the record is",
    file: THREADS_HANDLERS,
    from: [
      '        if (!writableBy(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };',
      "",
      "        // The version first: a body that would be refused for what it holds is not",
      "        // looked at when it was written for a record that has since changed.",
      "        if (ifMatch !== undefined && !matches(ifMatch, current))",
      '          return { kind: "refuse", refusal: CHANGED };',
      "",
      "        const parsed = await threadInputSchema.safeParseAsync(",
      "          isRecord(body) ? revisedBy(current, body) : body,",
      "        );",
      "",
      '        if (!parsed.success) return { kind: "refuse", refusal: invalid(parsed.error) };',
    ].join("\n"),
    to: [
      "        const parsed = await threadInputSchema.safeParseAsync(",
      "          isRecord(body) ? revisedBy(current, body) : body,",
      "        );",
      "",
      '        if (!parsed.success) return { kind: "refuse", refusal: invalid(parsed.error) };',
      '        if (!writableBy(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };',
      "        if (ifMatch !== undefined && !matches(ifMatch, current))",
      '          return { kind: "refuse", refusal: CHANGED };',
    ].join("\n"),
  },
  {
    // A note is changed by its author and deleted by its editors: two rules,
    // each asked in its own handler. A change to part of a note asked by the
    // delete rule lets an editor who did not write it rewrite it, and refuses
    // its author. Whoever made a record passes both rules as the examples
    // have it, and a stranger neither, so only a caller who passes one of
    // the two tells them apart.
    name: "a change to part of a record asked by the rule for a delete",
    file: NOTES_HANDLERS,
    from: [
      "      await repository.revise(id, async (current) => {",
      "        // Seen, and not theirs to change. Asked first: of the record as it is held,",
      "        // and before anything else is said about the request.",
      '        if (!writableBy(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };',
      "",
      "        // The version first: a body that would be refused for what it holds is not",
    ].join("\n"),
    to: [
      "      await repository.revise(id, async (current) => {",
      '        if (!removableBy(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };',
      "",
      "        // The version first: a body that would be refused for what it holds is not",
    ].join("\n"),
  },
  {
    // Whoever makes a thread is put among its members after the validator
    // has passed the body, so a list that was full without them is one
    // longer than the schema allows by the time it is stored: a record its
    // own validator refuses on every write after.
    name: "a list that is full without its maker, stored one longer",
    file: THREADS_HANDLERS,
    from: "    const refused = [...unstorable(parsed.data), ...overfull(input)];\n\n    if (refused.length > 0) return rejected(refused);",
    to: "    const refused = [...unstorable(parsed.data)];\n\n    if (refused.length > 0) return rejected(refused);",
  },
  {
    // A row of a file is a create, and is made for whoever sent the file as
    // a create is. Handed on as it was parsed, a row whose members leave its
    // sender out is stored (201) as a thread they then cannot list or read.
    name: "a row of a file that is not made for whoever sent it",
    file: THREADS_HANDLERS,
    from: "        // Each row is a create, and is made for whoever sent the file as a create is.\n        const input = withCaller(parsed.data, subject);",
    to: "        const input = parsed.data;",
  },
];

// ---- A list that is followed -----------------------------------------------------
//
// And eighteen in following one. A page is asked for once, and who asked, whether
// they may, and what they are given are each asked once. A stream has to ask
// them again at every turn, for a quarter of an hour, and a thing kept from the
// turn before looks right for as long as nothing about its caller changes. Two
// are in asking once more when a statement's records have come: the statement
// waits for room for as long as the process is busy, and what was asked before
// it is old by then. The rest are what a stream has that a page has not: how far
// back it looks for a record that was written late, the place it can be gone on
// from, an entry that has to be kept before the bytes go, and an end. Four are in what a connection
// makes of hearing that something was written: that it hears, how often it looks,
// that it sends nothing for a look that found nothing, and that its turn stays put. One
// is in closing it when the process stops, and one is in the client, which has to give
// up on a connection that says nothing more.
//
// The four are marked `woken`, and are planted in the project after its list of
// messages has asked for the wake (`askingForTheWake`). As the project is, that list
// keeps to its turn and holds none of the text they are in.
//
// What notices is `scripts/following-in-app.ts`, which `addMessaging` puts beside
// the app's own tests.
const MESSAGES_HANDLERS = "src/resources/messages/handlers.ts";
const MESSAGES_MEMORY = "src/resources/messages/repository.ts";
const MESSAGES_ROUTES = "src/resources/messages/routes.ts";
const MESSAGES_CLIENT = "src/resources/messages/client.ts";

const followFaults = [
  {
    name: "a followed list whose caller is kept from when it was opened",
    file: MESSAGES_HANDLERS,
    from: "      const caller = await who();\n      const subject = subjectOf(caller);\n",
    to: "",
  },
  {
    name: "a followed list that does not ask again whether its caller may",
    file: MESSAGES_HANDLERS,
    // The one before a turn's statement: `subject` is what that one has.
    from: "        refusal(caller, MAY.list) !== undefined ||\n        subject === undefined ||\n",
    to: "        subject === undefined ||\n",
  },
  {
    name: "a followed list that sends what a turn found on the word of who was calling before it",
    file: MESSAGES_HANDLERS,
    from: 'const sure = found.text === "" ? caller : await still();',
    to: "const sure = caller;",
  },
  {
    name: "a followed list whose first messages are sent on the word of who was calling before they were asked for",
    file: MESSAGES_HANDLERS,
    from: [
      "    const sure = await still()",
      "      .catch(async (failure: unknown) => {",
      '        await audit?.(unidentified("list", undefined, arrived));',
      "",
      "        throw failure;",
      "      })",
      "      .catch(letGo);",
    ].join("\n"),
    to: "    const sure = await Promise.resolve<Caller | undefined>(caller);",
  },
  {
    name: "a followed list that is everybody's",
    file: MESSAGES_MEMORY,
    from: [
      "    follow: async (subject, { limit, after, filter = {} }) => {",
      "      // The list again, by the same three questions: whose, which, and what follows.",
      "      const from = after === undefined ? undefined : { ...after, id: after.id.toLowerCase() };",
      "",
      "      return [...records.values()]",
      "        .filter((record) => shown(subject, record))",
    ].join("\n"),
    to: [
      "    follow: async (_subject, { limit, after, filter = {} }) => {",
      "      const from = after === undefined ? undefined : { ...after, id: after.id.toLowerCase() };",
      "",
      "      return [...records.values()]",
    ].join("\n"),
  },
  {
    name: "a followed list that never looks back",
    file: MESSAGES_HANDLERS,
    from: "const FOLLOW_LATE = 30_000;",
    to: "const FOLLOW_LATE = 0;",
  },
  {
    // Right for as long as the two clocks agree.
    name: "how far a followed list looks back worked out from this process's clock alone",
    file: MESSAGES_HANDLERS,
    from: "Math.floor(began + lead) - FOLLOW_LATE",
    to: "Math.floor(began) - FOLLOW_LATE",
  },
  {
    // The place is then as far on as the record, and what was written before it
    // and seen after it is behind whoever goes on from there.
    name: "the place of an event made from its record's stamp alone",
    file: MESSAGES_HANDLERS,
    from: "(stamp < floor ? stamp : floor - 1) + FOLLOW_LATE",
    to: "stamp + FOLLOW_LATE",
  },
  {
    name: "a batch sent and then put on record",
    file: MESSAGES_HANDLERS,
    from: [
      "              if (seen.fresh > 0) await recorded(seen.caller, 200, seen.fresh);",
      "              if (stop.signal.aborted) return;",
      "",
      "              held.state = seen.state;",
      "              remembers(held.state.sent.size);",
      "",
      "              // Something every turn, so that whatever is between the two can tell a list",
      "              // with nothing new from a connection that is gone.",
      '              controller.enqueue(encoder.encode(seen.text === "" ? ":\\n\\n" : seen.text));',
    ].join("\n"),
    to: [
      "              held.state = seen.state;",
      "              remembers(held.state.sent.size);",
      '              controller.enqueue(encoder.encode(seen.text === "" ? ":\\n\\n" : seen.text));',
      "              if (seen.fresh > 0) await recorded(seen.caller, 200, seen.fresh);",
    ].join("\n"),
  },
  {
    name: "a new message that nobody who follows the list hears of",
    woken: true,
    file: MESSAGES_HANDLERS,
    from: '    if (result.kind === "created") tell();\n',
    to: "",
  },
  {
    name: "a followed list asked for at once by every write",
    woken: true,
    file: MESSAGES_HANDLERS,
    from: "        await wait(next - gone, stop.signal);\n",
    to: "",
  },
  {
    // A byte sent, or the wait begun again: either tells a caller that somebody has
    // just written something they are not given.
    name: "a followed list that says it has looked for what is not its caller's",
    woken: true,
    file: MESSAGES_HANDLERS,
    from: "return seen === undefined || seen.fresh === 0 ? looking() : seen;",
    to: "return seen;",
  },
  {
    name: "a followed list whose turn is put off by what is sent before it",
    woken: true,
    file: MESSAGES_HANDLERS,
    from: "const beat = (held.beat ??= {",
    to: "const beat = (held.beat = {",
  },
  {
    name: "a followed list that is left open when the process stops",
    file: MESSAGES_HANDLERS,
    from: 'leaving?.addEventListener("abort", () => close(controller), { signal: stop.signal });',
    to: "",
  },
  {
    name: "a place that whoever hung up still has",
    file: MESSAGES_HANDLERS,
    from: "cancel: () => stop.abort(),",
    to: "cancel: () => undefined,",
  },
  {
    name: "a followed list that is never closed",
    file: MESSAGES_HANDLERS,
    from: "stop.signal).then(() =>\n              close(controller),\n            );",
    to: "stop.signal);",
  },
  {
    name: "a followed list opened by a HEAD",
    file: MESSAGES_ROUTES,
    from: 'c.req.method === "GET" && asksForEvents(',
    to: "asksForEvents(",
  },
  {
    // What a proxy leaves that lost the service and says nothing of it. The page then
    // looks as it does when there is nothing new, for good.
    name: "a client that waits for ever on a connection that has gone silent",
    file: MESSAGES_CLIENT,
    from: "wait(FOLLOW_SILENCE, heard.signal).then(",
    to: "wait(FOLLOW_SILENCE, heard.signal).then(() => new Promise<never>(() => undefined)).then(",
  },
];

// And four in telling what was changed, of the drafts. It is a second reading of one
// list, so it can be given what the first is refused, and either can tell what the
// other did. The last is the wake a list that is not everybody's has not: planted by
// hand, since there is nothing in such a list to change into one.
const DRAFTS_HANDLERS = "src/resources/drafts/handlers.ts";
const DRAFT_CHANGES = "tells what was changed of a draft that is the caller's, and of no other";

const changeFaults = [
  {
    name: "a change sent to a caller the record is kept from",
    file: "src/resources/drafts/repository.ts",
    from: [
      "    changed: async (subject, { limit, after, filter = {} }) => {",
      "      // And again in the order the list has when it is sorted by that stamp.",
      '      const inTurn = sortedBy({ by: "updatedAt" });',
      "      const from = after === undefined ? undefined : { ...after, id: after.id.toLowerCase() };",
      "",
      "      return [...records.values()]",
      "        .filter((record) => shown(subject, record))",
    ].join("\n"),
    to: [
      "    changed: async (_subject, { limit, after, filter = {} }) => {",
      '      const inTurn = sortedBy({ by: "updatedAt" });',
      "      const from = after === undefined ? undefined : { ...after, id: after.id.toLowerCase() };",
      "",
      "      return [...records.values()]",
    ].join("\n"),
    caught: [DRAFT_CHANGES],
  },
  {
    name: "a change that is never told",
    file: DRAFTS_HANDLERS,
    from: "changeOf(record) !== stampOf(record) &&",
    to: "changeOf(record) < stampOf(record) &&",
    caught: [DRAFT_CHANGES],
  },
  {
    name: "a creation told a second time, as a change",
    file: DRAFTS_HANDLERS,
    from: "changeOf(record) !== stampOf(record) &&",
    to: "",
    caught: ["tells a draft that was made once, as new"],
  },
  {
    // What a review found: the second statement waits for a place at the gate, and a
    // draft may be taken from the caller in that time.
    name: "a new draft held back until what was changed has been asked for",
    file: DRAFTS_HANDLERS,
    from: "(reached.changed === undefined || reached.began !== undefined || reached.owed === true)",
    to: "(reached.changed === undefined || reached.began !== undefined || reached.rest !== undefined)",
    and: [
      {
        from: "        : changed(reached, of, subject);\n",
        to: '        : changed(reached, of, subject).then((then) => ({ ...then, text: `${first?.text ?? ""}${then.text}`, fresh: (first?.fresh ?? 0) + then.fresh }));\n',
      },
    ],
    caught: [
      "sends a new draft before it asks for what was changed, by when it may be kept from the caller",
    ],
  },
  {
    name: "a list that keeps to its turn, woken by a change that is somebody else's",
    file: DRAFTS_HANDLERS,
    from: "                await wait(FOLLOW_TURN, stop.signal);\n",
    to: "                await Promise.race([wait(FOLLOW_TURN, stop.signal), new Promise<void>((go) => WRITTEN.add(go))]);\n",
    and: [
      {
        from: "const FOLLOW_TURN = 2_000;\n",
        to: "const FOLLOW_TURN = 2_000;\nconst WRITTEN = new Set<() => void>();\n",
      },
      {
        from: '    case "revised":\n',
        to: '    case "revised":\n      WRITTEN.forEach((go) => go());\n',
      },
    ],
    caught: [DRAFT_CHANGES],
  },
];

// ---- The page a full-stack app draws for a resource ------------------------------
//
// And two in what the app does, and not what the service does. One is in the page's
// own hook. A full-stack project's `test/web.test.tsx` takes a file of records in
// through the page's Import, and reads the list it then shows. These are made
// in the full-stack app as it was created, where that page is.
const FULL_STACK = "examples/golden-app-fullstack";
const PAGE = "src/resources/tasks/useTaskListPage.ts";

const pageFaults = [
  {
    // Stored, and said to be, while the list in view stays the list from
    // before: what was just taken in is nowhere on the page until it is
    // loaded again by hand.
    name: "a file of records stored, and the list not read again",
    file: PAGE,
    from: "              asked: { ...shown(held), offset: 0 },\n",
    to: "              asked: held.asked,\n",
  },
  {
    // Made in how the app is served while it is worked on, and noticed by
    // `scripts/broken-answer-in-app.ts`. Vite leaves the browser waiting.
    name: "an answer the service stopped in the middle of, left open by the development proxy",
    file: "vite.config.ts",
    from: "              if (!answer.complete) response.destroy();\n",
    to: "              if (!answer.complete) response.uncork();\n",
  },
  {
    // And by `scripts/away-in-app.ts`, as the next two are. The page that is open
    // when a schema changes asks while the service is starting, is refused, and
    // says the server is broken until somebody loads it again.
    name: "a request passed on while the service is away, and refused",
    file: "vite.config.ts",
    from: "          await waitedFor(Date.now() + PATIENCE);\n",
    to: "          await waitedFor(Date.now() - PATIENCE);\n",
  },
  {
    // Held is not refused, and a page that waits shows nothing: with only half of
    // the app started, or a service stopped on an error, it loads for half a
    // minute and nothing anywhere says why.
    name: "a request held while the service stays away, with nothing said of why",
    file: "vite.config.ts",
    from: "  if (until - Date.now() <= PATIENCE - SILENCE) sayAway();\n",
    to: "  if (until - Date.now() <= SILENCE - PATIENCE) sayAway();\n",
  },
  {
    // A renamed field is written as a drop and an add. Applied before anybody has
    // read it, what the field held is gone.
    name: "a migration that deletes data, applied by npm run dev with nobody asked",
    file: "src/database.ts",
    from: '      if (destroying.length > 0) return { kind: "left", pending, destroying };\n',
    to: '      if (destroying.length > pending.length) return { kind: "left", pending, destroying };\n',
  },
  {
    // `tsx watch` starts the service again when a file changes, and running the
    // migrations changes none: the page that is open waits for a service that
    // nobody told.
    name: "a service that waits for a migration, and is not told that it was run",
    file: "src/migrate.ts",
    from: "if (!process.exitCode) await sayMigrated(database);\n",
    to: "if (process.exitCode === undefined) await sayMigrated(database);\n",
  },
];

/**
 * Runs something in a copy of a golden app, and removes the copy.
 *
 * The copy goes inside the app's own directory, so that every import in it
 * resolves to the packages installed for the app, with nothing linked and
 * nothing installed twice. And inside `.formation/`, which git ignores, and
 * which neither the app's `tsconfig` nor its test run looks in: a copy that a
 * stopped run left behind is in nobody's way, and is removed by the next one.
 */
const inCopyOf = (directory, name, body) => {
  const source = join(root, directory);
  const scratch = join(source, ".formation", "variant");
  const copy = join(scratch, name);
  const tool = (...path) => join(source, "node_modules", ...path);

  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(join(copy, ".formation"), { recursive: true });
  readdirSync(source)
    .filter((entry) => !NOT_COPIED.includes(entry))
    .forEach((entry) => cpSync(join(source, entry), join(copy, entry), { recursive: true }));
  // What formation wrote into the project it was copied from, so that the
  // copy's sync finds those files to be its own and not somebody's edits.
  copyFileSync(
    join(source, ".formation", "manifest.json"),
    join(copy, ".formation", "manifest.json"),
  );

  try {
    body({ copy, tool });
  } finally {
    // Windows lets go of a stopped process's files a moment after it exits.
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
};

/** Makes one fault in a copy of a golden app and checks that its tests fail. */
const noticesFault = (directory, fault, position, prepare = () => {}) =>
  inCopyOf(directory, `fault-${position + 1}`, ({ copy, tool }) => {
    // What the copy is put through first, where the fault is in something
    // the app as created does not have.
    prepare(copy);
    makeFault(directory, fault, { copy, tool });

    if (PLANTING) {
      console.log(`${directory}, with ${fault.name}: can be made, and compiles`);
      return;
    }

    // Asked again where the machine refused a port: the tests that are for this
    // fault have to be among what failed, and one that never ran is not.
    const tested = refusedOnce(() =>
      spawnSync(process.execPath, [tool("vitest", "vitest.mjs"), "run"], {
        cwd: copy,
        encoding: "utf8",
      }),
    );

    if (tested.status === 0) {
      console.error(tested.stdout);
      throw new Error(
        `${directory}, with ${fault.name}: the project still compiles, and its own tests still pass. They did not notice.`,
      );
    }

    // Where a fault names the tests that are for it, each of them has to be
    // among the ones that failed. That some test failed is not that: a rule
    // kept in two places is still half kept when the test of the other
    // place is the only one to notice.
    // With the colours taken off first. Where a run is told it is CI's, what
    // runs the tests colours its lines though nothing reads them as a
    // terminal, and a line that begins with a colour begins with neither word.
    const failed = `${tested.stdout}\n${tested.stderr}`
      .replace(/\u001b\[[0-9;]*m/g, "")
      .split(/\r?\n/)
      .filter((line) => /^\s*(?:FAIL|×)\s/.test(line));
    const unnoticed = (fault.caught ?? []).filter(
      (name) => !failed.some((line) => line.includes(name)),
    );

    if (unnoticed.length > 0) {
      console.error(tested.stdout);
      throw new Error(
        `${directory}, with ${fault.name}: its tests fail, but not the ${unnoticed.length === 1 ? "one" : "ones"} written for it: ${unnoticed.map((name) => JSON.stringify(name)).join(", ")}.`,
      );
    }

    console.log(
      `${directory}, with ${fault.name}: its own tests fail, as they should${
        fault.caught === undefined ? "" : ` (${fault.caught.length} named)`
      }`,
    );
  });

/**
 * What is done with one fault, where a run only plants (`PLANTING`): a fault
 * that cannot be made, or that does not compile, is said and the run goes on
 * to the next, so that one run names every such fault and not the first.
 */
const planted = (made) => {
  try {
    made();
  } catch (error) {
    console.error(`\nFAILED: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
};

/** The same, where the fault is one this run is to make: see `part`. */
const checkFault = (directory, fault, position, prepare) => {
  if (!inPart(position)) return;
  if (PLANTING) return planted(() => noticesFault(directory, fault, position, prepare));

  noticesFault(directory, fault, position, prepare);
};

// ---- A field of several shapes -------------------------------------------------------
//
// In the full-stack app, as it was created, which has a resource with a word or
// a list. A word in that column of a file is written as its JSON, in quotes, and
// a list is its JSON anyway, so a service that wrote the word bare would write a
// file it could not take back: `everyone` is not JSON. The project's tests say
// what each cell has to be, and which columns are written so they are told by the
// app. For a while they were not told, wrote every word bare themselves, and
// took the right file for the wrong one. No golden app had such a field to show it.

const shapeFaults = [
  {
    name: "a word written bare in a column that is read as JSON",
    file: "src/resources/helpdesks/handlers.ts",
    from: 'cell(typeof value === "string" ? JSON.stringify(value) : value)',
    to: "cell(value)",
    caught: [
      "answers the list of helpdesks as CSV, in memory",
      "answers the list of helpdesks as CSV, in a Postgres its own migrations set up",
    ],
  },
];

// ---- What only a browser notices ---------------------------------------------------
//
// The full-stack app is created with a browser's own run (`--tests playwright`,
// `npm run test:e2e`). Each fault below is one a person would see at once and
// the rest of the project's tests say nothing of, which is what the run is
// for: so each has to leave `npm test` passing and make the browser's run
// fail, and fail for what is wrong and not for something else (`said`).
//
// Each is looked at in the one look it shows in (`look`), and the run stops at
// its first failure. The whole run, in all three, is made once, on the app
// with nothing wrong with it.

/**
 * Adds the expense to the app that asks nobody who they are: a resource with a
 * state, whose page has a button for each move. No template starts with one,
 * and the browser's run presses those buttons only where there are some.
 */
const addOpenMoving = (copy) => {
  writeFileSync(join(copy, "schemas", "expense.json"), expense);
  execFileSync(process.execPath, [cli, "add", "schemas/expense.json"], {
    cwd: copy,
    stdio: "inherit",
  });
};

const browserFaults = [
  ...lookFaults,
  ...streamFaults,
  {
    // The control is there, takes a choice and shows it, and the list is what it
    // was. The project's other tests press nothing over a list. Not among the faults
    // both languages have: the Rust example has no resource that points at another.
    name: "a list that is asked for whole, whatever is picked to narrow it to",
    file: "src/resources/replies/useReplyListPage.ts",
    from: "  noticeId: (held) => ({ noticeId: held }),\n",
    to: "  noticeId: () => ({}),\n",
    look: "light",
    said: "the key the list is asked by",
  },
  {
    // Moved, and said to be, over a page that still shows the word before.
    name: "a record moved, and its page still showing the word it held",
    file: "src/resources/expenses/useExpenseDetailsPage.ts",
    prepare: addOpenMoving,
    from: [
      "                asked: { again: held.asked.again + 1 },",
      "                // The expense as the routes answered, with its version: what",
      "                // is drawn, and what the next move is made from, until the",
      "                // read has answered.",
      "                answered: {",
      "                  id,",
      '                  answer: { kind: "found", record: reply.record, version: reply.version },',
      "                },\n",
    ].join("\n"),
    to: "",
    look: "light",
    said: "moves it to submitted",
  },
  {
    // The replies, whose form is handed the notice they are to: a page with no New
    // button, that the run has to go through by a record the service made. Nothing
    // else opens a form there. Saved, and the form left standing over the list. Only
    // after a change: one made under a notice has its form shut, as it should be, or the
    // run would stop at the notice's page.
    name: "a change saved on a page with no New, and its form not shut",
    file: "src/resources/replies/useReplyListPage.ts",
    from: "held.editing.opening === opening ? { ...held.editing, open: false } : held.editing,\n        asked",
    to: "held.editing.opening === opening ? { ...held.editing, open: record !== undefined } : held.editing,\n        asked",
    look: "light",
    said: "reads a record the service made, changes it and removes it",
  },
  {
    // Every reply there is, on the page of every notice. Each is drawn as it should
    // be, and nothing on the page says whose it is: its column is left out there.
    name: "a list under a record that is not held to it",
    file: "src/resources/replies/useReplyListPage.ts",
    from: "    ...filterOf(narrowing),\n    ...under,\n",
    to: "    ...filterOf(narrowing),\n",
    look: "light",
    said: "whose records the list under a record is asked for",
  },
  {
    // Made, and to some other notice: a uuid as good as any to the schema.
    name: "a record made under another that does not point at it",
    file: "src/resources/replies/useReplyListPage.ts",
    from: "        given: { noticeId: under.noticeId },\n",
    to: '        given: { noticeId: "00000000-0000-4000-8000-000000000000" },\n',
    look: "light",
    said: "what is made under a record points at it",
  },
  {
    // The list is right, and the file of it is of every reply there is.
    name: "a file exported from under a record that holds every other's too",
    file: "src/resources/replies/useReplyListPage.ts",
    from: "        filter: asksFor(now.narrowed),\n",
    to: "        filter: filterOf(now.narrowed),\n",
    look: "light",
    said: "whose records the file of the list under a record is asked for",
  },
];

// The same, in the app drawn with shadcn/ui. What that kit is drawn with is the
// project's own files, so two of the four are made in those: a stylesheet and
// components that the rest of the project's tests never see drawn, since they
// run in a document with no styles at all.
const KIT = "examples/golden-app-fullstack-shadcn";

const kitFaults = [
  ...streamFaults,
  {
    // The same fault as the other kit's in `lookFaults`, as this one has it.
    name: "the buttons of a row past the edge of a phone",
    file: "src/resources/tasks/TaskListTable.tsx",
    from: '<TableCell className="sticky -right-px ',
    to: '<TableCell className="',
    look: "phone",
    said: ", of 16 to 359 in sight",
  },
  {
    // What is left is black on white, which is read, with a name to every
    // control: the page of an app that has lost its look and nothing else.
    name: "an app whose stylesheet is not on the page",
    file: "src/web/main.tsx",
    from: 'import "./styles.css";\n',
    to: "",
    look: "dark",
    said: "drawn as a browser draws one with no styles",
  },
  {
    // A grey that is right in the light half of the palette, copied into the dark one.
    name: "names of fields in a colour that can be read in light only",
    file: "src/web/styles.css",
    from: "  --muted-foreground: #a1a1a1;\n",
    to: "  --muted-foreground: #6b6b6b;\n",
    look: "dark",
    said: "text under 4.5 to 1",
  },
  {
    name: "a table that makes the page wider than a phone",
    file: "src/components/ui/table.tsx",
    from: '"relative w-full overflow-x-auto"',
    to: '"relative w-full"',
    look: "phone",
    said: "pixels wide on a screen of 375",
  },
  {
    name: "a button with no name",
    file: "src/resources/tasks/TaskListPage.tsx",
    from: "            Export\n",
    to: '            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" />\n',
    look: "light",
    said: "controls with no name",
  },
  {
    // What places the list is as wide as the window then, and is moved to its edge.
    name: "a list to pick from at the edge of the window, away from its box",
    file: "src/components/ui/field.tsx",
    from: '["flex-col [&>*]:w-full',
    to: '["flex-col [&>*]:w-full [&_div]:w-full',
    look: "light",
    said: "stands aside of its box",
  },
  {
    // The form asks for the supplier, and somebody on that supplier's page is asked it.
    name: "a form opened under a record that does not have it filled in",
    file: "src/resources/purchases/usePurchaseListPage.ts",
    from: "{ ...purchaseInitialValues, supplierId: under.supplierId }",
    to: "{ ...purchaseInitialValues }",
    look: "light",
    said: "the record it is under is filled in",
  },
  // What a stream does is the same text here. What it is drawn with is this kit's: the box
  // it scrolls in, without which the page is as long as the stream is.
  {
    name: "a stream with no box of its own to scroll in",
    file: "src/resources/comments/CommentStream.tsx",
    from: "max-h-[60vh] overflow-y-auto ",
    to: "",
    look: "light",
    said: "the newest is in sight in its box when it is opened",
  },
  // And its form asks for the supplier, which each new one has to be given again.
  {
    name: "a form under a stream that has the record filled in no longer, once it was sent",
    file: "src/resources/comments/useCommentStream.ts",
    from: "form.reset({ ...commentInitialValues, supplierId: under.supplierId })",
    to: "form.reset(commentInitialValues)",
    look: "light",
    said: "the record it is under is filled in",
  },
];

// And in the frame of that kit where somebody signs in. It is a whole file of
// its own, so what the other kit's frame is held to says nothing of it: each
// of these is a line of it that a copy could have lost, and the project still
// compiles without.
const KIT_SIGNED = "examples/golden-app-fullstack-shadcn-oidc";

const frameFaults = [
  {
    name: "a button to sign in with that asks nobody",
    file: FRAME,
    from: "onClick={session.signIn}>",
    to: "onClick={() => void session.signIn}>",
    caught: [
      "sends the browser to the provider, and draws the app for whoever comes back",
      "says that the sign-in has run out when the service stops taking it, whichever page asked",
    ],
  },
  {
    name: "a button to sign out with that signs nobody out",
    file: FRAME,
    from: "onClick={session.signOut}>",
    to: "onClick={() => void session.signOut}>",
    caught: ["signs out of the provider too, so that signing in asks who it is again"],
  },
  {
    name: "a navigation that names pages the viewer is not shown",
    file: FRAME,
    from: "const shown = pages.filter((page) => page.shownTo(session.viewer));",
    to: "const shown = [...pages];",
    caught: [
      "shows somebody nobody knows only the pages open to anyone, and tells them of the rest",
    ],
  },
];

// And the ones that are about being signed in. The project's own tests take
// somebody through the provider too, in a document with no screen, where
// leaving for another page is a call that is noted and not made. So what they
// cannot see is how it looks, whether anybody comes back, and a button
// nothing in them presses.

const signedFaults = [
  LEFT_THERE,
  {
    // The service refuses it all the same, so nobody approves anything they
    // may not. They are offered it, and told no.
    name: "a button for a move the viewer's roles do not allow",
    file: "src/web/pages.tsx",
    from: '{ to: "approved", grant: ["approver"] }',
    to: '{ to: "approved", grant: "signed-in" }',
    look: "light",
    // As it is said of a count that is wrong. The words are also a line of the
    // test, where a failure beside them would print them, and there no
    // `Error:` is in front.
    said: "Error: a button for each move they may make, and no other",
  },
  WHO_IN_DARK,
];

const kitSignedFaults = [
  LEFT_THERE,
  {
    // A grey named outright, and not the kit's, which has one for each theme.
    name: "who is signed in, in a colour that can be read in light only",
    file: FRAME,
    from: "text-sm wrap-anywhere text-muted-foreground",
    to: "text-sm wrap-anywhere text-neutral-600",
    look: "dark",
    said: '<span> \\"a test\\" is',
  },
];

/**
 * That an app drawn with shadcn/ui was built with its stylesheet: a class the
 * frame uses, and a variable of the kit's. A build that lost Tailwind's plugin
 * ends well and writes the file as it found it, and no test of a project
 * reads what its build wrote.
 */
const holdsItsStyles = (project) => {
  const assets = join(project, "dist", "web", "assets");
  const styles = readdirSync(assets)
    .filter((name) => name.endsWith(".css"))
    .map((name) => readFileSync(join(assets, name), "utf8"))
    .join("\n");
  const absent = [".bg-primary", ".min-h-svh", "--primary-foreground:"].filter(
    (held) => !styles.includes(held),
  );

  if (absent.length > 0) {
    throw new Error(`${project}: its built stylesheet does not hold ${absent.join(", ")}.`);
  }
};

/**
 * A project beside an example: created, typechecked, tested and built, and
 * removed. For a pair of choices that is a line or two apart from two examples
 * there are, so that it is held without another to install and read.
 *
 * Made inside the example, where every package it lists is found, for the
 * reasons given at `inCopyOf`. `held` is asked of it before anything is run
 * (that it is the project that was meant), and `built` once it is built.
 */
const beside = (directory, { name, options, held, built = () => {}, said }) => {
  const source = join(root, directory);
  const project = join(source, ".formation", name);
  const run = (args) => execFileSync(process.execPath, args, { cwd: project, stdio: "inherit" });
  const tool = (...path) => join(source, "node_modules", ...path);

  rmSync(project, { recursive: true, force: true });

  try {
    execFileSync(
      process.execPath,
      [
        ...[cli, "create", project, "--name", name, "--cli", "workspace:*"],
        ...["--template", "fullstack", ...options],
      ],
      inherit,
    );
    held(project);

    run([tool("typescript", "bin", "tsc"), "--noEmit"]);
    run([tool("vitest", "vitest.mjs"), "run"]);
    // Its own script, which is both halves. npm finds the programs it names
    // where the example has them: it looks in every folder above.
    execSync("npm run build", { cwd: project, stdio: "inherit" });
    built(project);
    console.log(`${directory}, ${said}: compiles, passes and builds`);
  } finally {
    rmSync(project, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
};

/**
 * The kit beside a certificate. That choice has a build of its own (a layer
 * for the pair), which no example is made with.
 */
const besideCertificate = (directory) =>
  beside(directory, {
    name: "certified",
    options: ["--ui", "shadcn", "--auth", "client-certificate"],
    held: (project) => {
      // It has to be the pair's build that is run, and not the kit's alone.
      if (!readFileSync(join(project, "vite.config.ts"), "utf8").includes("CLIENT_CERT_SUBJECT")) {
        throw new Error(`${directory}: the kit beside a certificate has the build of a kit alone.`);
      }
    },
    built: holdsItsStyles,
    said: "the kit beside a certificate",
  });

/**
 * A framework's whole app that asks nobody who they are and has no browser's
 * run, which is what `--api` alone creates. The example is the same API with
 * both, so what is left out of it is what this holds.
 */
const besideNobody = (directory, api) =>
  beside(directory, {
    name: "asks-nobody",
    options: ["--api", api, "--auth", "none"],
    held: (project) => {
      const { dependencies, devDependencies } = JSON.parse(
        readFileSync(join(project, "package.json"), "utf8"),
      );
      const { server } = JSON.parse(readFileSync(join(project, "formation.config.json"), "utf8"));
      const listed = ["hono", "express", "fastify", "@playwright/test"].filter(
        (name) => name in dependencies || name in devDependencies,
      );

      if (server.api !== api || server.auth !== "none" || listed.join() !== api) {
        throw new Error(
          `${directory}: the project beside it was to be on ${api}, asking nobody. Its config says ${JSON.stringify(server.api)} and ${JSON.stringify(server.auth)}, and it lists ${listed.join(", ")}.`,
        );
      }
    },
    said: `${api} asking nobody`,
  });

/**
 * A project begun with schemas of its own (`create --resources`) and no task in it, the
 * messages of its chat followed with no line written by hand. Its own tests and its run
 * in a browser were written for a project of any resources, and here none is a task.
 *
 * Beside the app whose pages read through a cache, with one: the list there is narrowed
 * by what a record points at too, and is asked for by another way. Asking nobody, since
 * what is held is not about a caller.
 */
const besideAChat = (directory) => {
  const folder = mkdtempSync(join(tmpdir(), "formation-chat-"));

  try {
    beside(directory, {
      name: "begun-with-a-chat",
      options: [
        ...["--data", "tanstack-query", "--tests", "playwright"],
        ...["--resources", chatIn(folder)],
      ],
      held: (project) => {
        const config = join(project, "formation.config.json");
        const { resources } = JSON.parse(readFileSync(config, "utf8"));
        const folders = readdirSync(join(project, "src", "resources"));

        if (
          resources.map(({ schema }) => schema).join() !==
            "schemas/message.json,schemas/thread.json" ||
          folders.join() !== "messages,threads"
        ) {
          throw new Error(
            `${directory}: the project beside it was to begin with a message and a thread. Its config lists ${JSON.stringify(resources)}, and it has ${folders.join(", ")}.`,
          );
        }

        rewriteJson(config, withMessagesFollowed);

        const synced = spawnSync(process.execPath, [cli, "sync"], {
          cwd: project,
          encoding: "utf8",
        });
        const said = `${synced.stdout}${synced.stderr}`;

        if (synced.status !== 0 || said.includes("project/follow-unclosed")) {
          throw new Error(
            `${directory}: a list followed in a new project was to take no line written by hand. sync says:\n${said}`,
          );
        }
      },
      built: (project) =>
        execFileSync(
          process.execPath,
          [
            join(root, directory, "node_modules", "@playwright", "test", "cli.js"),
            "test",
            "--project=light",
          ],
          { cwd: project, stdio: "inherit" },
        ),
      said: "a chat, and no task",
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

/** The tests of a run that signs somebody in, in an app that has the expense. */
const SIGNED_AND_MOVED = [
  "is refused by the service, whatever the app shows",
  "keeps the move of expenses to approved from somebody without the role for it",
  "keeps the move of expenses to rejected from somebody without the role for it",
];

/**
 * What the run of each of those has to have asked, by the names of its tests.
 * A test there is left out where a project has nothing it could ask about,
 * and these projects have: left out here, it would be holding nothing.
 */
const HAS_TO_ASK = {
  "examples/golden-app-fullstack": [
    "Replies › reads a record the service made, changes it and removes it",
    "lists its replies under it, and makes one there",
    "shows its comments under it as they come",
  ],
  "examples/golden-app-fullstack-shadcn": [
    "lists its purchases under it, and makes one there",
    "shows its comments under it as they come",
  ],
  "examples/golden-app-fullstack-oidc": SIGNED_AND_MOVED,
  "examples/golden-app-fullstack-express": SIGNED_AND_MOVED,
  "examples/golden-app-fullstack-shadcn-oidc": [
    "is refused by the service, whatever the app shows",
  ],
  "examples/golden-app-fullstack-client-certificate": [
    "is refused by the service, wherever it asks",
  ],
  "examples/golden-app-fullstack-fastify": ["is refused by the service, wherever it asks"],
};

/** Makes one fault in a copy of an app, for its browser's run to notice, where it is this run's to make. */
const plantedForBrowser = (directory, fault, position) => {
  if (!inPart(position)) return;

  if (!PLANTING) {
    return inCopyOf(directory, `browser-fault-${position + 1}`, (project) =>
      checkBrowserFault(directory, fault, project),
    );
  }

  planted(() =>
    inCopyOf(directory, `browser-fault-${position + 1}`, (project) => {
      plantBrowserFault(directory, fault, project);
      console.log(`${directory}, with ${fault.name}: can be made, and compiles`);
    }),
  );
};

// ---- A write from another site ---------------------------------------------------
//
// A page on any site can have a browser send a write to an address it knows,
// with whatever the browser holds for that address: a certificate first of
// all. A created project refuses that twice, each by itself: where a
// browser's request arrives (`src/cross-site.ts`, kept by `src/front.ts` and
// by `src/listen.ts`), and in the routes, which read a body as JSON only
// where it says it is JSON. Each fault below takes one of those away, or one
// part of the first, and each names the tests that are written for it: they
// have to be among the ones that fail (`caught`, in `checkFault`). With one
// rule gone the other still refuses the write, so a test that asked only
// whether a record was made would notice neither.
//
// They are made in the whole app that goes by a certificate, which is the
// project the finding was about and the one with every place the rule is
// kept. The two that are a web framework's (what it listens with, and how
// its routes read a body) are made under each framework besides.

const CERTIFIED = "examples/golden-app-fullstack-client-certificate";
const CROSS_SITE = "src/cross-site.ts";

/** The tests of a created project that are about such a write, by what each is for. */
const NOTICES = {
  cases: "is told from every other request by what a browser says of it, case by case",
  front:
    "answers a write from another site itself, 403 and a sentence, and the service is never asked",
  frontSibling:
    "refuses a sibling of this site, an origin that is not the one asked, and every method that changes something",
  certified:
    "is refused by what serves the app, with the certificate's lines on it, and makes no record",
  certifiedType:
    "is refused by the routes for what it calls its body, were it to get past what serves the app",
  listener: "is refused where the browser says it comes from another site, and stores nothing",
  sibling: "is refused from a sibling of this site too, which is somebody else",
  origin: "is refused where a browser says only where the page is, and that is not here",
  type: "is refused by the routes for a body that does not say it is JSON, with nothing read",
};

/** How each framework's listener is told to keep the rule, and how its routes ask. */
const ARRIVES = {
  "examples/golden-app": {
    kept: "    refusingElsewhere(server);\n",
    left: "    void refusingElsewhere;\n",
    asked: "sendsJson(contentTypeOf(c))",
  },
  "examples/golden-app-express": {
    kept: "    refusingElsewhere(server);\n",
    left: "    void refusingElsewhere;\n",
    asked: "sendsJson(contentTypeOf(request.rawHeaders))",
  },
  "examples/golden-app-fastify": {
    kept: "  refusingElsewhere(app.server);\n",
    left: "  void refusingElsewhere;\n",
    asked: "sendsJson(contentTypeOf(payload.rawHeaders))",
  },
};

/**
 * What a route asks in place of `asked`, for a body to be read as JSON
 * whatever the request calls it.
 *
 * Still asked, so that the fault compiles, and of a type that is always the
 * right one. Every framework's routes read the type off the header lines as
 * they arrived, and the lines are still read too: the function that reads
 * them is declared in the module, and one nothing calls is one the compiler
 * refuses. A module with one other caller of it would compile either way, and
 * the route that answers GraphQL has none. Under Express and Fastify the
 * lines read are always one line that says JSON. Under Hono the function
 * takes the request and not its lines, so it is asked of the request and
 * whatever it answers is called JSON.
 */
const alwaysJson = (asked) =>
  asked.includes("contentTypeOf(c)")
    ? 'sendsJson(contentTypeOf(c) === undefined ? "application/json" : "application/json")'
    : 'sendsJson(contentTypeOf(["Content-Type", "application/json"]))';

/**
 * The two that are a framework's: the rule left off what the service listens
 * with, and a body read as JSON whatever the request calls it. `how` is that
 * framework's entry in `ARRIVES`.
 */
const arrivingFaults = (how) => [
  {
    // The name is still read, so that the fault compiles: an import nothing
    // uses is one the compiler refuses.
    name: "the rule against a write from another site left off what the service listens with",
    file: "src/listen.ts",
    from: how.kept,
    to: how.left,
    caught: [NOTICES.listener, NOTICES.sibling, NOTICES.origin],
  },
  {
    name: "a body read as JSON whatever the request calls it",
    file: ROUTES,
    from: how.asked,
    to: alwaysJson(how.asked),
    caught: [NOTICES.type],
  },
];

const crossSiteFaults = [
  {
    // Asked as a request that only reads, which the rule lets through: the
    // rule is still called, and refuses nothing.
    name: "a write handed on to the service whatever site a browser says it is from",
    file: "src/front.ts",
    from: "    if (fromElsewhere(method, request.rawHeaders)) {\n",
    to: '    if (fromElsewhere("GET", request.rawHeaders)) {\n',
    caught: [NOTICES.front, NOTICES.frontSibling, NOTICES.certified],
  },
  {
    name: "a write from a sibling of this site let through",
    file: CROSS_SITE,
    from: 'const FROM_HERE: readonly string[] = ["same-origin", "none"];\n',
    to: 'const FROM_HERE: readonly string[] = ["same-origin", "none", "same-site"];\n',
    caught: [NOTICES.cases, NOTICES.frontSibling, NOTICES.sibling],
  },
  {
    // `host` is still read, so that the fault compiles.
    name: "where a page is taken on its word, and not held to where the request is addressed",
    file: CROSS_SITE,
    from: "SCHEMES.some((scheme) => lowered(origin) === `${scheme}${lowered(host)}`);\n",
    to: "SCHEMES.some((scheme) => lowered(origin).startsWith(scheme));\n",
    caught: [NOTICES.cases, NOTICES.frontSibling, NOTICES.origin],
  },
  // And the two of a framework's, in this app: it is the one with something
  // in front of the routes, so that what its tests send past the front is
  // refused by the routes alone.
  ...arrivingFaults(ARRIVES["examples/golden-app"]).map((fault) =>
    fault.file === ROUTES ? { ...fault, caught: [...fault.caught, NOTICES.certifiedType] } : fault,
  ),
];

// ---- What serves the app, by two rules of its own ----------------------------------
//
// Two that are the front's and nobody else's, each with one test written for
// it, which has to be among the ones that fail.
//
// The service's tools are for a program. The service tells a page from one by
// two headers, and the front sends neither on, so the front keeps that rule
// itself: left off, every page's request arrives at the tools as a program's.
//
// And a visit to an address under the build's own folder is the app's page: a
// resource called Asset has its records there. Without that, a record's
// address is a 404 on a reload, in a new tab and from a link.
//
// Made in the app that goes by a certificate, beside the other faults of what
// serves an app.

const frontFaults = [
  {
    // Asked of an address that is not the tools', so that the rule is still
    // called, and refuses nothing.
    name: "a request to the service's tools handed on to it, whoever sent it",
    file: "src/front.ts",
    from: '    if (toolsFromAPage(request.url ?? "/", request.rawHeaders)) {\n',
    to: '    if (toolsFromAPage("/", request.rawHeaders)) {\n',
    caught: [
      "answers a request to the service's tools that a browser sent itself, 403 in the tools' own words, and the service is never asked",
    ],
  },
  {
    // As it was: nothing under the build's folder is a page, whoever asks.
    // What a request wants is still read, so that the fault compiles.
    name: "a visit to a record of a resource called Asset answered as a file that is not there",
    file: "src/front.ts",
    from: '  return accept.includes("text/html") || (!path.startsWith(LASTING) && extname(path) === "")\n',
    to: '  return !path.startsWith(LASTING) && (accept.includes("text/html") || extname(path) === "")\n',
    caught: [
      "is the app's page for a browser visiting an address under the build's own folder, where a resource called Asset has its pages",
    ],
  },
];

// ---- The whole app, on Express and on Fastify ---------------------------------------
//
// The services on Express and on Fastify have their faults planted above, and
// `test/app.test.ts` is what notices those. These are the ones that a whole app
// adds: each is in how the framework hands a request to the project, and what
// notices is a test that asks through the app's own pages or through what
// serves them, which no service has. One is in a list that is followed, which is
// asked over a connection here and in process on Hono.

const ON_EXPRESS = "examples/golden-app-fullstack-express";
const ON_FASTIFY = "examples/golden-app-fullstack-fastify";

const onExpressFaults = [
  {
    // Express's reader takes only the types it is told to, and told of none it
    // takes `application/octet-stream`. A file of records is then a body
    // nobody read, which is an empty file.
    name: "a file of records left unread, for what it calls itself",
    file: ROUTES,
    from: "raw({ type: () => true, limit: MAX_CSV_BYTES })",
    to: "raw({ limit: MAX_CSV_BYTES })",
    caught: [
      "takes in a file of records through the page's own Import, and shows them in the list",
    ],
  },
  {
    // How a stream is most often handed to Express. `pipe` leaves off where the
    // reader hangs up and tells the stream nothing, so the list goes on being
    // looked at for nobody and the caller's place is never given back. Asked in
    // process, as the app on Hono is, there is no connection to hang up.
    name: "a followed list that is not told its reader hung up",
    messaging: true,
    file: MESSAGES_ROUTES,
    from: "    pipeline(\n      Readable.fromWeb(answer.events as Parameters<typeof Readable.fromWeb>[0], {\n        highWaterMark: 0,\n      }),\n      response,\n      () => undefined,\n    );\n",
    to: "    void pipeline;\n    Readable.fromWeb(answer.events as Parameters<typeof Readable.fromWeb>[0], {\n      highWaterMark: 0,\n    }).pipe(response);\n",
    caught: ["holds six of a caller's, and gives up the place of one that hangs up"],
  },
];

const onFastifyFaults = [
  {
    // `request.headers` is what a handler on Fastify is given first, and it is
    // the lines after Node has joined them: a caller's line and the proxy's
    // are then one, and somebody is let in under a name neither of them wrote.
    name: "whose certificate it was read from the headers as they are joined",
    file: APP,
    from: "sentOnce(request.raw.rawHeaders, name)",
    to: "sentOnce(Object.entries(request.headers).flat().map(String), name)",
    caught: ["is nobody when a caller's own line arrived beside the proxy's, whichever is first"],
  },
  // The rule in front of the service, and the one in its routes, each noticed
  // with a certificate's lines on the write.
  ...crossSiteFaults
    .filter(({ file }) => file === "src/front.ts")
    .map((fault) => ({ ...fault, caught: [NOTICES.certified] })),
  ...arrivingFaults(ARRIVES["examples/golden-app-fastify"])
    .filter(({ file }) => file === ROUTES)
    .map((fault) => ({ ...fault, caught: [NOTICES.certifiedType] })),
];

// ---- A query, in the project as it is served --------------------------------------
//
// What `POST /graphql` answers is decided in modules that are tested by
// themselves: the examples of `examples/golden-api` hold the generated
// `src/graphql/` to every refusal and every limit. What is left to go wrong
// is where a project puts those modules together, and each fault below is one
// of those places: the line of `src/app.ts` that mounts the route and what it
// is handed there, what the project listens with, and the two things a
// request has only on a real connection, which are its id sent back and the
// address it came from.
//
// They are made under each web framework, in the app that answers GraphQL
// there, and each names the tests of `scripts/graphql-in-app.ts` that are
// written for it. The route that reaches the graph is the framework's own
// (`GRAPH_BINDINGS`), so a fault found under one is not a fault found under
// another.
//
// The app on Hono asks who is calling and keeps every read as it is created,
// so all of them are made in it as it is. The apps on Express and on Fastify
// are created asking nobody and keeping no read: the two faults that need
// neither are made in them as they are, and the four in what the route is
// handed are made with both turned on first (`askingAndKeeping`), which is
// the config the `reads-the-other-way` variant holds to its tests. The
// seventh, the rule left off what the service listens with, is one fault
// under every framework: `arrivingFaults` makes it in each app, and where
// the app answers GraphQL the test of a query from another site has to be
// among the ones that notice.

const GRAPH_ROUTES = "src/graphql/routes.ts";
const GRAPH = "src/graphql/graph.ts";

const GRAPH_NOTICES = {
  answers: "answers a query at POST /graphql with what the routes answer the same caller",
  who: "asks who is calling as the routes do, by the way the app was handed to find out",
  elsewhere:
    "refuses a query a page of another site had a browser send, before the app hears of it",
  type: "reads no body that is not said to be JSON, which is all a page of another site can send unasked",
  record:
    "puts what a query read on record as the routes do, under the request the server gave an id",
  refusal: "puts a query refused for what it asks on record as a refusal, and asks storage nothing",
  elsewhereWrites:
    "refuses a mutation a page of another site had a browser send, and stores nothing",
  writes:
    "writes for whom the routes write, and puts a write on record as they do, in every project",
};

/**
 * How each framework's app mounts the route at an address and hands it
 * something, how its route asks what a body says it is, and the line that
 * sends a request's id back, with what is left of it when it does not.
 *
 * Under Express and Fastify that line is the one use of a parameter, so it is
 * still read, for the fault to compile.
 */
const GRAPH_BINDINGS = {
  "examples/golden-app-oidc": {
    mounted: (address, handed) => `  app.route("${address}", createGraphRoutes(${handed}));\n`,
    asked: "sendsJson(contentTypeOf(c))",
    told: '  c.header("X-Request-Id", arrived.request);\n',
    untold: "",
  },
  "examples/golden-app-express": {
    mounted: (address, handed) => `  app.use("${address}", alone(createGraphRoutes(${handed})));\n`,
    asked: "sendsJson(contentTypeOf(payload.rawHeaders))",
    told: '  response.set("X-Request-Id", arrived.request);\n',
    untold: "  void response;\n",
  },
  "examples/golden-app-fastify": {
    mounted: (address, handed) =>
      `    void app.register(createGraphRoutes(${handed}), { prefix: "${address}" });\n`,
    asked: "sendsJson(contentTypeOf(payload.rawHeaders))",
    told: '  void reply.header("X-Request-Id", arrived.request);\n',
    untold: "  void reply;\n",
  },
};

/** What the route is handed in an app that asks who is calling and keeps every read. */
const ALL_HANDED = "repositories, identify, audit";

/** And in one that asks nobody and keeps its writes alone, which a mutation makes too. */
const BARE_HANDED = "repositories, audit";

/**
 * The faults in the route alone, which any app that answers GraphQL can have:
 * `how` is the framework's entry in `GRAPH_BINDINGS`, and `handed` what the app
 * hands the route as it stands.
 */
const graphRouteFaults = (how, handed) => [
  {
    name: "an app that answers queries at some other address",
    file: "src/app.ts",
    from: how.mounted("/graphql", handed),
    to: how.mounted("/graph", handed),
    caught: [GRAPH_NOTICES.answers],
  },
  {
    name: "a query read as JSON whatever the request calls its body",
    file: GRAPH_ROUTES,
    from: how.asked,
    to: alwaysJson(how.asked),
    caught: [GRAPH_NOTICES.type],
  },
];

/**
 * The faults in what the route is handed, and in what it does with it: made
 * where the app asks who is calling and keeps every read.
 */
const graphHandedFaults = (how) => [
  {
    // The routes beside it go on asking, so a test of them notices nothing.
    name: "a query answered as somebody, whoever sent it",
    file: "src/app.ts",
    from: how.mounted("/graphql", ALL_HANDED),
    to: how.mounted("/graphql", `repositories, async () => (${SOMEBODY}), audit`),
    caught: [GRAPH_NOTICES.who, GRAPH_NOTICES.writes],
  },
  {
    name: "what a query reads kept off the record the app was given",
    file: "src/app.ts",
    from: how.mounted("/graphql", ALL_HANDED),
    to: how.mounted("/graphql", "repositories, identify"),
    caught: [GRAPH_NOTICES.record, GRAPH_NOTICES.refusal, GRAPH_NOTICES.writes],
  },
  {
    name: "a query whose caller is never told the id its entries are under",
    file: GRAPH_ROUTES,
    from: how.told,
    to: how.untold,
    caught: [GRAPH_NOTICES.record],
  },
  {
    // The id is still handed on, so that each entry is under its request:
    // what is lost is where the request came from.
    name: "a record a query read put on record with no word of where the request came from",
    file: GRAPH,
    from: "handlers.tasks.read(caller, key, arrived),",
    to: "handlers.tasks.read(caller, key, { request: arrived.request }),",
    caught: [GRAPH_NOTICES.record],
  },
];

/**
 * What a mutation writes left off the record of an app that keeps its writes
 * alone, as every template's does. No read is on record there, so no test of
 * a query notices.
 */
const graphWriteFault = (how) => ({
  name: "what a mutation writes kept off the record the app was given",
  file: "src/app.ts",
  from: how.mounted("/graphql", BARE_HANDED),
  to: how.mounted("/graphql", "repositories"),
  caught: [GRAPH_NOTICES.writes],
});

/**
 * The rule against a query from another site, left off what the service
 * listens with: in the app on Hono, which no other list of faults is made in
 * with that rule in mind. Under Express and Fastify it is `arrivingFaults`'
 * own, with this test added to the ones that have to notice.
 */
const graphListenerFault = {
  // The name is still read, so that the fault compiles.
  name: "a query from another site handed on to the app",
  file: "src/listen.ts",
  from: "    refusingElsewhere(server);\n",
  to: "    void refusingElsewhere;\n",
  caught: [GRAPH_NOTICES.elsewhere, GRAPH_NOTICES.elsewhereWrites],
};

// ---- A call of a tool, in the project as it is served ------------------------------
//
// What `POST /mcp` answers is decided in modules that are tested by
// themselves: `examples/golden-api/src/mcp.test.ts` holds the generated
// `src/mcp/` to every refusal and every limit. What is left to go wrong is
// where a project puts those modules together, as for the graph above, and
// each fault below is one of those places. Each names the tests of the
// template's own `test/mcp.test.ts` that are written for it.
//
// They are made in the one app created with `--mcp tools`, which is on Hono,
// the one framework the tools are written for. It asks who is calling and
// keeps every read as it is created, so all of them are made in it as it is.

const TOOL_ROUTES = "src/mcp/routes.ts";
const TOOLS = "src/mcp/tools.ts";

const TOOL_NOTICES = {
  hello: "says hello at POST /mcp as the service the app was told it is, and lists its tools",
  answers: "answers a call at POST /mcp with what the route answers the same caller",
  other: "answers no stream and no session: a GET or a DELETE is told that POST is the one method",
  who: "asks who is calling as the routes do, by the way the app was handed to find out",
  elsewhere: "refuses a call a page of another site had a browser send, before the app hears of it",
  page: "refuses a call any page had a browser send, one that says it is this service's own too",
  type: "reads no body that is not said to be JSON, which is all a page of another site can send unasked",
  record:
    "puts what a call did on record as the route does, under the request the server gave an id",
};

/** How the app on Hono mounts the tools' route at an address, handed something. */
const toolsMounted = (address, handed) =>
  `  app.route("${address}", createRoutesForTools(${handed}));\n`;

/** What the route is handed in an app that asks who is calling and keeps a record. */
const TOOLS_HANDED = "repositories, info, identify, audit";

const toolFaults = [
  {
    name: "an app that answers an agent at some other address",
    file: "src/app.ts",
    from: toolsMounted("/mcp", TOOLS_HANDED),
    to: toolsMounted("/tools", TOOLS_HANDED),
    caught: [TOOL_NOTICES.hello, TOOL_NOTICES.answers],
  },
  {
    // The routes beside it go on asking, so a test of them notices nothing.
    name: "a call answered as somebody, whoever sent it",
    file: "src/app.ts",
    from: toolsMounted("/mcp", TOOLS_HANDED),
    to: toolsMounted("/mcp", `repositories, info, async () => (${SOMEBODY}), audit`),
    caught: [TOOL_NOTICES.who],
  },
  {
    name: "what a call does kept off the record the app was given",
    file: "src/app.ts",
    from: toolsMounted("/mcp", TOOLS_HANDED),
    to: toolsMounted("/mcp", "repositories, info, identify"),
    caught: [TOOL_NOTICES.record],
  },
  {
    name: "a client told it is speaking to a service of another name",
    file: "src/app.ts",
    from: toolsMounted("/mcp", TOOLS_HANDED),
    to: toolsMounted("/mcp", 'repositories, { title: "API", version: "0.0.0" }, identify, audit'),
    caught: [TOOL_NOTICES.hello],
  },
  {
    // The id is still handed on, so that each entry is under its request:
    // what is lost is where the request came from.
    name: "what a call did put on record with no word of where the request came from",
    file: TOOLS,
    from: "who: request.who, arrived: request.arrived }",
    to: "who: request.who, arrived: { request: request.arrived.request } }",
    caught: [TOOL_NOTICES.record],
  },
  {
    name: "a call whose caller is never told the id its entries are under",
    file: TOOL_ROUTES,
    from: '  c.header("X-Request-Id", arrived.request);\n',
    to: "",
    caught: [TOOL_NOTICES.record],
  },
  {
    name: "a message read as JSON whatever the request calls its body",
    file: TOOL_ROUTES,
    from: "sendsJson(contentTypeOf(c))",
    to: alwaysJson("sendsJson(contentTypeOf(c))"),
    caught: [TOOL_NOTICES.type],
  },
  {
    // The rule where the project listens still stands, and passes a request
    // that says it is from this origin: this is the one that does not.
    name: "a call a page of this very origin had a browser send, answered",
    file: TOOLS,
    from: "    if (FROM_A_BROWSER.some((name) => request.sent(name).length > 0)) return FROM_A_PAGE;\n",
    to: "    void FROM_A_BROWSER;\n    void FROM_A_PAGE;\n",
    caught: [TOOL_NOTICES.page],
  },
  {
    // A client asks for a stream with a GET. Hono's 404 would tell it the
    // address is not there.
    name: "a route that hears a POST alone",
    file: TOOL_ROUTES,
    from: '  app.all("/", async (c) => {\n',
    to: '  app.post("/", async (c) => {\n',
    caught: [TOOL_NOTICES.other],
  },
];

/** The apps that answer GraphQL and are created asking nobody and keeping no read: one to a framework. */
const GRAPH_BARE = ["examples/golden-app-express", "examples/golden-app-fastify"];

/**
 * Turns on, in a copy of an app created with neither, the asking of callers
 * and the keeping of reads, which is where the route is handed everything it
 * can be. The config the `reads-the-other-way` variant comes to before it adds
 * a resource, and holds to the project's own tests.
 */
const askingAndKeeping = (copy) => {
  rewriteJson(join(copy, "formation.config.json"), (config) =>
    withReadsTheOtherWay(withCallersTheOtherWay(config)),
  );
  execFileSync(process.execPath, [cli, "sync"], { cwd: copy, stdio: "inherit" });
};

// ---- A record's state, and the moves between its words -----------------------------
//
// And six in holding a record's state to the moves its schema lists. Each is
// one place the rule is asked, or the order it is asked in, and each could be
// left out with every other test of the project still green: a write that is
// not a move is an ordinary write, and is answered as one. They are made in
// the app that asks who is calling, as it was created: its expense has a
// state, a rule for whose it is, and a role asked of two of its moves.
//
// What notices is the group of the project's tests that is made of the moves
// the app publishes (`test/app.test.ts`), and each fault names the case that
// is written for it.
const EXPENSES_HANDLERS = "src/resources/expenses/handlers.ts";

const MOVE_NOTICES = {
  start:
    "does not let a record of expenses start as any word but the one its schema says, in memory",
  startInPostgres:
    "does not let a record of expenses start as any word but the one its schema says, in a Postgres its own migrations set up",
  listed: "changes the state of a record of expenses only by a move its schema lists, in memory",
  listedInPostgres:
    "changes the state of a record of expenses only by a move its schema lists, in a Postgres its own migrations set up",
  approving:
    "asks the role a move of expenses to approved takes, besides what an update takes, in memory",
  rejecting:
    "asks the role a move of expenses to rejected takes, besides what an update takes, in memory",
  untold:
    "says nothing of a move of expenses to a caller the record is not theirs to change, in memory",
  untoldInPostgres:
    "says nothing of a move of expenses to a caller the record is not theirs to change, in a Postgres its own migrations set up",
};

/** The question a write asks of the word held and the word it would write, as the handlers write it. */
const ASKED_OF_THE_MOVE = [
  "        // Then the move: the word held and the word that would be written.",
  "        const stopped = unmoved(current, parsed.data, caller);",
].join("\n");

/** The same question asked of the record against itself, which is never a move. */
const ASKED_OF_NOTHING = [
  "        // Then the move: the word held and the word that would be written.",
  "        const stopped = unmoved(current, current, caller);",
].join("\n");

const moveFaults = [
  {
    // A revise validates the record as it would become, so a word of the
    // field is a valid body whatever word the record holds. Not asked
    // whether it follows, a PATCH writes "approved" over "draft".
    name: "a revise that is not asked whether its change of state is a move",
    file: EXPENSES_HANDLERS,
    from: `        if (!parsed.success) return { kind: "refuse", refusal: invalid(parsed.error) };\n\n${ASKED_OF_THE_MOVE}`,
    to: `        if (!parsed.success) return { kind: "refuse", refusal: invalid(parsed.error) };\n\n${ASKED_OF_NOTHING}`,
    caught: [MOVE_NOTICES.listed, MOVE_NOTICES.listedInPostgres],
  },
  {
    // The same of a replace, which is the other way to write the field. Held
    // in one and not the other, the rule is a suggestion: a client sends
    // the other method.
    name: "a replace that is not asked whether its change of state is a move",
    file: EXPENSES_HANDLERS,
    from: `          return { kind: "refuse", refusal: CHANGED };\n\n${ASKED_OF_THE_MOVE}`,
    to: `          return { kind: "refuse", refusal: CHANGED };\n\n${ASKED_OF_NOTHING}`,
    caught: [MOVE_NOTICES.listed, MOVE_NOTICES.listedInPostgres],
  },
  {
    // A record gets to "approved" by the moves, each asked of somebody. A
    // create that may name the word is a record nobody approved.
    name: "a create that stores whatever word its body names",
    file: EXPENSES_HANDLERS,
    from: "    const refused = [...unstorable(parsed.data), ...unstarted(parsed.data)];\n\n    if (refused.length > 0) return rejected(refused);",
    to: "    const refused = [...unstorable(parsed.data), ...unstarted({})];\n\n    if (refused.length > 0) return rejected(refused);",
    caught: [MOVE_NOTICES.start, MOVE_NOTICES.startInPostgres],
  },
  {
    // And the other way to create one: a row of a file. The body's create
    // still refuses the word, so only a case that sends a file notices.
    name: "a file of records whose rows start wherever they say",
    file: EXPENSES_HANDLERS,
    from: "        const refused = [...unstorable(parsed.data), ...unstarted(parsed.data)];\n\n        return refused.length > 0",
    to: "        const refused = [...unstorable(parsed.data), ...unstarted({})];\n\n        return refused.length > 0",
    caught: [MOVE_NOTICES.start, MOVE_NOTICES.startInPostgres],
  },
  {
    // A listed move is asked who may make it, by the word moved to. Asked
    // only that its caller is known, whoever may update an expense of their
    // own approves it. Still a grant, so that the statement compiles.
    name: "a move that asks no role of whoever makes it",
    file: EXPENSES_HANDLERS,
    from: "  return grant === undefined ? undefined : refusal(caller, grant);\n};",
    to: '  return grant === undefined ? undefined : refusal(caller, "signed-in");\n};',
    caught: [MOVE_NOTICES.approving, MOVE_NOTICES.rejecting],
  },
  {
    // Whose a record is comes first, and the version it names second. With
    // the move asked before either, a caller the expense is not theirs to
    // change is told the word it holds and what may follow it: a 409 where
    // everything else they ask of it is a 403.
    name: "a replace that says its move is none before it asks whose the record is",
    file: EXPENSES_HANDLERS,
    from: [
      '        if (!writableBy(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };',
      "",
      "        if (ifMatch !== undefined && !matches(ifMatch, current))",
      '          return { kind: "refuse", refusal: CHANGED };',
      "",
      ASKED_OF_THE_MOVE,
      "",
      '        if (stopped !== undefined) return { kind: "refuse", refusal: stopped };',
      "",
    ].join("\n"),
    to: [
      ASKED_OF_THE_MOVE,
      "",
      '        if (stopped !== undefined) return { kind: "refuse", refusal: stopped };',
      "",
      '        if (!writableBy(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };',
      "",
      "        if (ifMatch !== undefined && !matches(ifMatch, current))",
      '          return { kind: "refuse", refusal: CHANGED };',
      "",
    ].join("\n"),
    caught: [MOVE_NOTICES.untold, MOVE_NOTICES.untoldInPostgres],
  },
  {
    // One walk from "draft" goes to "submitted" and on to "approved", and
    // never holds "rejected". A move allowed from there is asked only by a
    // case that brings a record to every word it can come to hold: here, a
    // rejected expense approved without being sent in again.
    name: "a move the schema does not list, from a word one walk does not pass",
    file: EXPENSES_HANDLERS,
    from: '  ["rejected", ["draft"]],\n]);',
    to: '  ["rejected", ["draft", "approved"]],\n]);',
    caught: [MOVE_NOTICES.listed, MOVE_NOTICES.listedInPostgres],
  },
];

// ---- What the pages keep, and whose it is -----------------------------------------
//
// A project created with `--data` has its pages read and write through one
// cache for whoever is looking. The modules that hold it are generated
// (`src/web/data.tsx`, and `queries.ts` in each resource's folder) and are
// run against the library where the generator is held
// (`examples/golden/src/data-layer.test.tsx`). What is left to go wrong is
// the wiring a whole app depends on: whose a cache is, and when
// what it holds goes. Each fault below takes one of those away, in the app
// that was created with the cache, and names the test of the project's own
// `test/web.test.tsx` that is written for it.
//
// The first two are the two things that empty a cache, each by itself. An app
// that stops drawing pages when a sign-in runs out is covered by either, so
// a test of that app as a whole would be passed by one of them alone: the
// tests named here ask each of them where the other does not reach.

const CACHED = "examples/golden-app-fullstack-oidc";
const CACHE = "src/web/data.tsx";
const QUERIES = "src/resources/tasks/queries.ts";

const CACHE_NOTICES = {
  undrawn:
    "is in one cache for whoever is looking, and is gone from it when the app stops drawing pages for them",
  next: "is not drawn for the next person, where the app sends their requests with the same function",
  unknown: "is dropped when the routes stop knowing who is asking, though a page is still drawn",
};

const cacheFaults = [
  {
    // Still read, so that the fault compiles. What somebody was answered
    // then stays in memory after they have signed out, or after the app has
    // been told their sign-in ran out and has stopped drawing their pages.
    name: "what the cache held kept when no page is drawn under it any more: a sign-out, or a sign-in that has run out",
    file: CACHE,
    from: "          if ((drawing.get(cache) ?? 0) === 0) cache.clear();\n",
    to: "          if ((drawing.get(cache) ?? 0) === 0) void cache;\n",
    caught: [CACHE_NOTICES.undrawn],
  },
  {
    // Asked of a key no reply is ever the answer to, so that the fault
    // compiles and the drop is never made.
    name: "a sign-in that has run out no longer dropping what the cache held, where pages go on being drawn",
    file: QUERIES,
    from: '  if (reply.kind === "unauthenticated") {\n',
    to: '  if (reply.kind === "unauthenticated" && answering === EVERY) {\n',
    caught: [CACHE_NOTICES.unknown],
  },
  {
    name: "a cache found by where the API is, whoever is looking",
    file: CACHE,
    from: '  JSON.stringify([api.url, viewer.kind === "signed-in" ? [viewer.subject, viewer.roles] : null]);\n',
    to: '  JSON.stringify([api.url, viewer.kind === "signed-in" ? [] : null]);\n',
    caught: [CACHE_NOTICES.next],
  },
  {
    // The cache is the next person's and empty, and the page above it was
    // never started again: it goes on showing the rows it had.
    name: "pages left drawn as they were when the cache under them becomes somebody else's",
    file: CACHE,
    from: "    <QueryClientProvider key={turn} client={cache}>\n",
    to: "    <QueryClientProvider client={cache}>\n",
    caught: [CACHE_NOTICES.next],
  },
];

/** Turns the asking of callers on in a copy of an app created asking nobody. */
const turnAskingOn = (copy) => {
  rewriteJson(join(copy, "formation.config.json"), withCallersTheOtherWay);
  execFileSync(process.execPath, [cli, "sync"], { cwd: copy, stdio: "inherit" });
};

/** Runs a variant in a copy of a golden app. */
const checkVariant = (directory, variant) =>
  inCopyOf(directory, variant.name, ({ copy, tool }) => {
    const inCopy = { cwd: copy, stdio: "inherit" };

    variant.steps({
      copy,
      formation: (...args) => execFileSync(process.execPath, [cli, ...args], inCopy),
      // The project's own `typecheck` and `test` scripts, run as what they
      // are, since the copy is not a package pnpm knows to run a script in.
      typecheck: (...args) =>
        execFileSync(
          process.execPath,
          [tool("typescript", "bin", "tsc"), "--noEmit", ...args],
          inCopy,
        ),
      test: () =>
        passingTests(`${directory}, ${variant.name}`, () =>
          spawnSync(process.execPath, [tool("vitest", "vitest.mjs"), "run"], {
            cwd: copy,
            encoding: "utf8",
            maxBuffer: LONG_OUTPUT,
          }),
        ),
      // Its `test:e2e`, in one of its looks, for the same reason.
      inBrowser: (look) =>
        execFileSync(
          process.execPath,
          [tool("@playwright", "test", "cli.js"), "test", `--project=${look}`],
          inCopy,
        ),
      // The project's `build:web`, for the same reason. What it writes is in
      // the copy, and goes with it.
      buildWeb: () =>
        execFileSync(process.execPath, [tool("vite", "bin", "vite.js"), "build"], inCopy),
    });
    console.log(`${directory}, ${variant.name}: still compiles and still passes`);
  });

// Named on the command line, only those apps are gone through: one app's
// journey takes minutes, and a change to one template is about one of them.
// CI names one on each of its runners.
//
//   node scripts/golden-app.mjs golden-app-fullstack
//
// And of one app, one part. Its faults are made one after another, and an app
// with a hundred of them is three quarters of an hour on a slow runner, where
// three runners are done in a third of that. The first part is the app itself,
// its variants, and its share of the faults. Any other makes the app again,
// since a fault is planted in a copy of it, and then only its share.
//
//   node scripts/golden-app.mjs golden-app-oidc 2/3
const PART = /^([1-9]\d?)\/([1-9]\d?)$/;
const only = process.argv.slice(2).filter((asked) => !PART.test(asked));
const parts = process.argv.slice(2).flatMap((asked) => {
  const said = PART.exec(asked);

  return said === null ? [] : [{ at: Number(said[1]), of: Number(said[2]) }];
});
const part = parts[0] ?? { at: 1, of: 1 };

if (parts.length > 1 || part.at > part.of || (parts.length === 1 && only.length !== 1)) {
  throw new Error(
    "One part of one app is asked for as `golden-app-oidc 2/3`: the second of three.",
  );
}

// With GOLDEN_FAULTS=plant in the environment, every fault of the apps named
// is made and nothing is run on it: each app is created again, each fault is
// planted in a copy of it, and the copy is compiled. That is all.
//
//   GOLDEN_FAULTS=plant node scripts/golden-app.mjs golden-app-oidc
//
// It is for a change to an emitter or a template, before the journeys: a fault
// is one text put in the place of another, and a statement the generator now
// writes differently is a fault that can no longer be made. A journey says so
// where it gets to that fault, which may be an hour in, and this says it of
// every one in minutes. It notices nothing, so it holds nothing: what a push
// waits for is still the journey.
const PLANTING = process.env.GOLDEN_FAULTS === "plant";

if (PLANTING && parts.length > 0) {
  throw new Error("GOLDEN_FAULTS=plant makes every fault of an app: name no part with it.");
}

/** Whether this run goes through the app itself: its first part does, and one that only plants does not. */
const itself = part.at === 1 && !PLANTING;

/**
 * Whether a fault is one this run makes, by the number it has in its app. Every
 * number is in one part and in no other, so a fault that is added is in one too,
 * and nobody has to put it there.
 */
const inPart = (position) => PLANTING || position % part.of === part.at - 1;
const unknown = only.filter((asked) => !apps.some((app) => app.directory.endsWith(`/${asked}`)));

if (unknown.length > 0) {
  throw new Error(
    `No golden app is called ${unknown.join(", ")}. There are: ${apps.map((app) => app.directory.replace("examples/", "")).join(", ")}.`,
  );
}

const chosen = (directory) =>
  only.length === 0 || only.some((asked) => directory.endsWith(`/${asked}`));

apps
  .filter((app) => chosen(app.directory))
  .forEach((app) => {
    const { directory, name, options, reads, graph, moves, purchases, follows, browser } = app;

    // The apps a table is added to after their create. Their committed
    // migrations then hold that table, and a create over them would take the
    // project for one that has dropped it: a migration that drops the table,
    // and another that makes it again. So they are made from nothing, which
    // is what a project's first two migrations are.
    //
    // So are the added resource's own files. A checkout has them and has no
    // record of who wrote them (the manifest is not committed), and they are
    // the files of the finished app, with the rules the config is given
    // after the add. The add writes the files of a resource with no rules
    // yet, finds others in their place, and stops: on CI every time, and
    // never on a machine that has run this before and kept its manifest.
    const added = [
      ...(moves === true ? ADDED.moves : []),
      ...(purchases === true ? ADDED.purchases : []),
      ...(follows === true ? ADDED.follows : []),
    ];

    if (added.length > 0) {
      ["migrations", ...added.map((resource) => `src/resources/${resource}`)].forEach((folder) =>
        rmSync(join(root, directory, folder), { recursive: true, force: true }),
      );
    }

    execFileSync(
      process.execPath,
      // The goldens are recreated wholesale; nobody hand-edits them.
      [cli, "create", directory, "--name", name, "--cli", "workspace:*", "--force", ...options],
      inherit,
    );

    // See the notes on the app that has these.
    if (reads === true) {
      rewriteJson(join(root, directory, "formation.config.json"), withReadsTheOtherWay);
    }

    if (graph === true) answeringGraphQL(join(root, directory));
    if (moves === true) {
      addMoving(join(root, directory), (...args) =>
        execFileSync(process.execPath, [cli, ...args], {
          cwd: join(root, directory),
          stdio: "inherit",
        }),
      );
    }

    if (purchases === true) {
      addPurchases(join(root, directory), (...args) =>
        execFileSync(process.execPath, [cli, ...args], {
          cwd: join(root, directory),
          stdio: "inherit",
        }),
      );
    }

    if (follows === true) {
      addFollowed(join(root, directory), (...args) =>
        execFileSync(process.execPath, [cli, ...args], {
          cwd: join(root, directory),
          stdio: "inherit",
        }),
      );
    }

    // Only for the config changed above: what a create is asked for with a
    // flag it has written already.
    if (reads === true || moves === true) {
      execFileSync(process.execPath, [cli, "sync"], {
        cwd: join(root, directory),
        stdio: "inherit",
      });
    }

    // The rest is asked of the app itself, by whoever has its first part.
    if (!itself) return;

    execSync(`pnpm --filter ${name} run typecheck`, inherit);
    passingTests(directory, () =>
      spawnSync(`pnpm --filter ${name} run test`, {
        cwd: root,
        shell: true,
        encoding: "utf8",
        maxBuffer: LONG_OUTPUT,
      }),
    );
    execSync(`pnpm --filter ${name} run build`, inherit);

    execFileSync(process.execPath, [smoke, directory], inherit);

    // A project with an app in front of its service has a second thing that
    // is built and started: what serves the app. Known by the file it is
    // built from, so that a template that gains one is checked without being
    // named here.
    if (existsSync(join(root, directory, "src", "web-server.ts"))) {
      execFileSync(process.execPath, [smokeWeb, directory], inherit);
    }

    // Drawn with shadcn/ui, whose stylesheet is made by the build.
    if (existsSync(join(root, directory, "components.json"))) {
      holdsItsStyles(join(root, directory));
    }

    if (browser === true) {
      // As its README tells a person to. Nothing is fetched where the browser
      // is there, which on CI it is (the workflow installs it, with what it
      // needs of the system). And no other version of one is tidied away: a
      // machine this is run on may have a project that uses it.
      execSync(`pnpm --filter ${name} exec playwright install chromium`, {
        ...inherit,
        env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" },
      });
      const asks = HAS_TO_ASK[directory];

      checkInBrowser(directory, name, asks, {
        ...process.env,
        ...(asks === undefined ? {} : ELSEWHERE),
      });
    }

    variants
      // A variant is for every app unless it says which.
      .filter((variant) => variant.in === undefined || variant.in(directory))
      .forEach((variant) => checkVariant(directory, variant));
  });

// ---- One migrator at a time, over a Postgres server ------------------------------
//
// A created project's own tests run on the embedded Postgres, which has one
// session. Two runs cannot meet in it, and the half of `src/database.ts`
// that talks to a server (a pool, a connection a run has to itself, a lock
// another session holds) is run by none of them. Here it is run, by the
// built programs as a deploy runs them: `node dist/migrate.js` and
// `node dist/server.js`, over a schema of this run's own.
//
// It needs a server, named by GOLDEN_DATABASE_URL. CI names one and fails
// without it; anywhere else these steps are skipped, and say so.

const fail = (message) => {
  console.error(`\nFAILED: ${message}`);
  process.exit(1);
};

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const overPostgres = async (directory, databaseUrl) => {
  const project = join(root, directory);
  const { Client } = createRequire(join(project, "package.json"))("pg");
  // The number a migration run locks, from the one place it is written.
  const key = /^const MIGRATION_LOCK = "(-?\d+)";$/m.exec(
    readFileSync(join(project, "src", "database.ts"), "utf8"),
  )?.[1];

  if (key === undefined) fail(`${directory}/src/database.ts does not say which lock a run takes`);

  const schema = `golden_app_${process.pid}`;
  const separator = databaseUrl.includes("?") ? "&" : "?";
  const url = `${databaseUrl}${separator}options=${encodeURIComponent(`-c search_path=${schema}`)}`;
  const session = async () => {
    const client = new Client({ connectionString: databaseUrl });

    await client.connect();
    return client;
  };
  const outside = await session();
  const asked = async (text) => (await outside.query(text)).rows;
  const emptied = () =>
    outside.query(`drop schema if exists "${schema}" cascade; create schema "${schema}"`);
  /** How many sessions of this database are waiting for an advisory lock. */
  const waiting = async () =>
    (
      await asked(
        `select count(*)::int as "waiting" from pg_locks
         where locktype = 'advisory' and not granted
           and database = (select oid from pg_database where datname = current_database())`,
      )
    )[0].waiting;
  const untilWaiting = async (tries = 300) => {
    if ((await waiting()) > 0) return;
    if (tries === 0) fail("nothing came to wait for the lock in thirty seconds");
    await pause(100);
    return untilWaiting(tries - 1);
  };
  /** One of the project's built programs, run to its end. */
  const ran = (program) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [join("dist", program)], {
        cwd: project,
        // On this machine alone, on any free port, were it to get as far as
        // listening: none of these is meant to.
        env: { ...process.env, DATABASE_URL: url, PORT: "0", HOST: "127.0.0.1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const said = { stdout: [], stderr: [] };
      // A server that started, where it was to refuse, would never end.
      const patience = setTimeout(() => child.kill(), 60_000);

      child.stdout.on("data", (chunk) => said.stdout.push(chunk));
      child.stderr.on("data", (chunk) => said.stderr.push(chunk));
      child.once("close", (status) => {
        clearTimeout(patience);
        resolve({
          status,
          stdout: Buffer.concat(said.stdout).toString("utf8").trim(),
          stderr: Buffer.concat(said.stderr).toString("utf8").trim(),
        });
      });
    });
  /** A session that holds the lock a run takes, as another migrator would. */
  const holding = async () => {
    const holder = await session();

    await holder.query(`select pg_advisory_lock(${key})`);
    return holder;
  };

  try {
    await emptied();

    console.log(`\n${directory}, over Postgres: two migrators started together`);

    const together = await Promise.all([ran("migrate.js"), ran("migrate.js")]);

    together.forEach((migrator) => {
      if (migrator.status !== 0) {
        fail(`a migrator started beside another ended with ${migrator.status}: ${migrator.stderr}`);
      }
    });

    const said = together.map((migrator) => migrator.stdout).sort();

    if (
      !said[0].startsWith("Applied 0001_create_tasks.sql (Postgres at DATABASE_URL") ||
      !said[1].startsWith("Nothing to migrate (Postgres at DATABASE_URL")
    ) {
      fail(`two migrators at once said: ${said.join(" | ")}`);
    }
    if (
      (await asked(`select count(*)::int as "applied" from "${schema}"."formation_migrations"`))[0]
        .applied !== 1
    ) {
      fail("two migrators at once did not leave each migration on record once");
    }

    // The server's own decision, taken when it holds the lock and not before.
    // It finds the schema empty, waits for the migrator this script plays,
    // and is let in to a schema that has a table and none of its migrations.
    console.log(
      `\n${directory}, over Postgres: a server that waited for a migrator asks again what the database holds`,
    );
    await emptied();

    const migrator = await holding();
    const server = ran("server.js");

    await untilWaiting();
    await migrator.query(`create table "${schema}"."left_by_another" ("id" text)`);
    await migrator.query(`select pg_advisory_unlock(${key})`);
    await migrator.end();

    const refused = await server;

    if (refused.status !== 1) {
      fail(
        `over a database that stopped being empty it ended with ${refused.status}: ${refused.stdout}`,
      );
    }
    [
      "Another migration of this database is running. Waiting for it to finish.",
      "This database has not had a migration: 0001_create_tasks.sql",
      "A migration of this database may be running at this moment.",
    ].forEach((line) => {
      if (!refused.stderr.includes(line)) fail(`it did not say "${line}": ${refused.stderr}`);
    });
    if ((await asked(`select to_regclass('"${schema}"."tasks"') as "made"`))[0].made !== null) {
      fail("a server migrated a database that was no longer empty when it got the lock");
    }

    // A run whose session Postgres ends under it: said in a line, with no
    // stack, and not as an event nobody was listening for.
    console.log(
      `\n${directory}, over Postgres: a migrator whose session is ended says so in a line`,
    );
    await emptied();

    const blocking = await holding();
    const cut = ran("migrate.js");

    await untilWaiting();
    await outside.query(
      `select pg_terminate_backend(pid) from pg_locks
       where locktype = 'advisory' and not granted
         and database = (select oid from pg_database where datname = current_database())`,
    );

    const ended = await cut;

    await blocking.end();

    const lines = ended.stderr.split(/\r?\n/);

    if (
      ended.status !== 1 ||
      lines.length !== 2 ||
      lines[0] !== "Another migration of this database is running. Waiting for it to finish." ||
      !lines[1].startsWith("Postgres ended the session this was running on. ")
    ) {
      fail(
        `a migrator whose session was ended ended with ${ended.status} and said: ${ended.stderr}`,
      );
    }
  } finally {
    await outside.query(`drop schema if exists "${schema}" cascade`);
    await outside.end();
  }
};

if (chosen(apps[0].directory) && itself) {
  if (process.env.GOLDEN_DATABASE_URL !== undefined) {
    await overPostgres(apps[0].directory, process.env.GOLDEN_DATABASE_URL);
  } else if (process.env.CI !== undefined) {
    fail("GOLDEN_DATABASE_URL is not set on CI");
  } else {
    console.log(
      "\nSKIPPED: the Postgres steps. Set GOLDEN_DATABASE_URL to a Postgres server to run them.",
    );
  }
}

// Once, in the first app: see the note over `faults`.
(chosen(apps[0].directory) ? faults : []).forEach((fault, position) =>
  checkFault(apps[0].directory, fault, position),
);
// And once in the app that asks who is calling: see the notes over
// `accessFaults` and `auditFaults`.
(chosen(IDENTIFYING) ? [...accessFaults, ...auditFaults] : []).forEach((fault, position) =>
  checkFault(IDENTIFYING, fault, faults.length + position),
);
// And under each web framework, with the asking turned on: see the notes
// over `readerFaults` and `bodyFaults`.
BY_FRAMEWORK.filter(chosen).forEach((directory) =>
  [...readerFaults, ...bodyFaults].forEach((fault, position) =>
    checkFault(
      directory,
      fault,
      faults.length + accessFaults.length + auditFaults.length + position,
      turnAskingOn,
    ),
  ),
);
// And in the app on Fastify, as it was created: see the note over
// `routerFaults`.
(chosen(LONG_KEYED) ? routerFaults : []).forEach((fault, position) =>
  checkFault(
    LONG_KEYED,
    fault,
    faults.length +
      accessFaults.length +
      auditFaults.length +
      readerFaults.length +
      bodyFaults.length +
      position,
  ),
);
// And in the app that asks who is calling, with a thread and its messages
// added: see the notes over `recordFaults` and `followFaults`.
(chosen(IDENTIFYING) ? [...recordFaults, ...followFaults] : []).forEach((fault, position) =>
  checkFault(
    IDENTIFYING,
    fault,
    faults.length +
      accessFaults.length +
      auditFaults.length +
      readerFaults.length +
      bodyFaults.length +
      routerFaults.length +
      pageFaults.length +
      position,
    (copy) => {
      const formation = (...args) =>
        execFileSync(process.execPath, [cli, ...args], { cwd: copy, stdio: "inherit" });

      addMessaging(copy, formation);
      // A fault in what a write does to a wait is in a list that a write wakes.
      if (fault.woken === true) askingForTheWake(copy, formation);
    },
  ),
);
// And in the same one, the faults in telling what was changed: see the note over
// `changeFaults`. Numbered from seven hundred.
(chosen(IDENTIFYING) ? changeFaults : []).forEach((fault, position) =>
  checkFault(IDENTIFYING, fault, 700 + position, (copy) =>
    addMessaging(copy, (...args) =>
      execFileSync(process.execPath, [cli, ...args], { cwd: copy, stdio: "inherit" }),
    ),
  ),
);
// And in the app that answers GraphQL on Hono, as it was created: see the
// note over `GRAPH_BINDINGS`. Numbered from three hundred, for the reason
// given below.
(chosen(IDENTIFYING)
  ? [
      ...graphRouteFaults(GRAPH_BINDINGS[IDENTIFYING], ALL_HANDED),
      // A call of a tool from another site comes in by the same door, so the
      // test of that has to be among the ones that fail too.
      { ...graphListenerFault, caught: [...graphListenerFault.caught, TOOL_NOTICES.elsewhere] },
      ...graphHandedFaults(GRAPH_BINDINGS[IDENTIFYING]),
    ]
  : []
).forEach((fault, position) => checkFault(IDENTIFYING, fault, 300 + position));
// And the faults in its tools for an agent, as it was created: see the note
// over `toolFaults`. Numbered from five hundred.
(chosen(IDENTIFYING) ? toolFaults : []).forEach((fault, position) =>
  checkFault(IDENTIFYING, fault, 500 + position),
);
// And the faults in holding its expense to the moves between its states, as
// it was created: see the note over `moveFaults`. Numbered from six hundred.
(chosen(IDENTIFYING) ? moveFaults : []).forEach((fault, position) =>
  checkFault(IDENTIFYING, fault, 600 + position),
);
// And in the apps that answer it on Express and on Fastify: the faults in the
// route alone as each was created, and the faults in what the route is handed
// with the asking and the keeping turned on. Twenty apart, so that a fault
// added under one framework moves none of another's.
GRAPH_BARE.filter(chosen).forEach((directory, at) => {
  const how = GRAPH_BINDINGS[directory];
  const first = 320 + 20 * at;
  const bare = graphRouteFaults(how, BARE_HANDED);
  const handed = graphHandedFaults(how);

  bare.forEach((fault, position) => checkFault(directory, fault, first + position));
  handed.forEach((fault, position) =>
    checkFault(directory, fault, first + bare.length + position, askingAndKeeping),
  );
  checkFault(directory, graphWriteFault(how), first + bare.length + handed.length);
});
// And in the app whose pages read through a cache, as it was created: see
// the note over `cacheFaults`. Numbered from four hundred.
(chosen(CACHED) ? cacheFaults : []).forEach((fault, position) =>
  checkFault(CACHED, fault, 400 + position),
);
// And in the whole app that goes by a certificate, as it was created: see
// the note over `crossSiteFaults`. Numbered from a hundred, past every fault
// above, so that adding one there moves none of these.
(chosen(CERTIFIED) ? crossSiteFaults : []).forEach((fault, position) =>
  checkFault(CERTIFIED, fault, 100 + position),
);
// And the two of what serves it: see the note over `frontFaults`. Numbered
// from a hundred and fifty, so that adding one above moves neither.
(chosen(CERTIFIED) ? frontFaults : []).forEach((fault, position) =>
  checkFault(CERTIFIED, fault, 150 + position),
);
// And the two of them that are a framework's, under each, as it was created.
// Where the app answers GraphQL, a query from another site comes in by the
// same door: with the rule left off what the service listens with, the test
// of that has to be among the ones that fail.
BY_FRAMEWORK.filter(chosen).forEach((directory) =>
  arrivingFaults(ARRIVES[directory])
    .map((fault) =>
      fault.file === "src/listen.ts" && GRAPH_BARE.includes(directory)
        ? {
            ...fault,
            caught: [...fault.caught, GRAPH_NOTICES.elsewhere, GRAPH_NOTICES.elsewhereWrites],
          }
        : fault,
    )
    .forEach((fault, position) => checkFault(directory, fault, 200 + position)),
);
// And in the full-stack app, as it was created: see the note over `pageFaults`.
(chosen(FULL_STACK) ? pageFaults : []).forEach((fault, position) =>
  checkFault(
    FULL_STACK,
    fault,
    faults.length +
      accessFaults.length +
      auditFaults.length +
      readerFaults.length +
      bodyFaults.length +
      routerFaults.length +
      position,
    addBrokenAnswers,
  ),
);
// And there, the one in a field of several shapes: see the note over
// `shapeFaults`. Numbered from nine hundred.
(chosen(FULL_STACK) ? shapeFaults : []).forEach((fault, position) =>
  checkFault(FULL_STACK, fault, 900 + position),
);
// And there, the ones that only its browser's run notices: see the note over
// `browserFaults`.
(chosen(FULL_STACK) ? browserFaults : []).forEach((fault, position) =>
  plantedForBrowser(FULL_STACK, fault, position),
);
// And in the same app drawn with the other kit: see the note over `kitFaults`.
(chosen(KIT) ? kitFaults : []).forEach((fault, position) =>
  plantedForBrowser(KIT, fault, position),
);
// And in the ones that find out who is looking: see the note over `signedFaults`.
[
  [CACHED, signedFaults],
  [KIT_SIGNED, kitSignedFaults],
  [CERTIFIED, certifiedFaults],
  [ON_EXPRESS, signedFaults],
  [ON_FASTIFY, certifiedFaults],
]
  .filter(([directory]) => chosen(directory))
  .forEach(([directory, planted]) =>
    planted.forEach((fault, position) => plantedForBrowser(directory, fault, position)),
  );
// And in its frame where somebody signs in: see the note over `frameFaults`.
// Numbered from seven hundred. Then the kit beside the other way of asking.
(chosen(KIT_SIGNED) ? frameFaults : []).forEach((fault, position) =>
  checkFault(KIT_SIGNED, fault, 700 + position),
);
if (chosen(KIT_SIGNED) && itself) besideCertificate(KIT_SIGNED);
if (chosen(CACHED) && itself) besideAChat(CACHED);
// And in the whole apps on Express and on Fastify: see the notes over
// `onExpressFaults`. Numbered from eight hundred. Then each API asking nobody.
[
  [ON_EXPRESS, "express", onExpressFaults],
  [ON_FASTIFY, "fastify", onFastifyFaults],
]
  .filter(([directory]) => chosen(directory))
  .forEach(([directory, api, planted]) => {
    planted.forEach((fault, position) =>
      checkFault(directory, fault, 800 + position, (copy) => {
        if (fault.messaging !== true) return;

        addMessaging(copy, (...args) =>
          execFileSync(process.execPath, [cli, ...args], { cwd: copy, stdio: "inherit" }),
        );
      }),
    );
    if (itself) besideNobody(directory, api);
  });
