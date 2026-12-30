// What a project's own run in a browser is asked, by the journeys of the
// examples that have one: `scripts/golden-app.mjs` for the TypeScript ones and
// `scripts/golden-app-rust-browser.mjs` for the Rust ones.
//
// The app is one app whatever its service is written in (the `web-app` part),
// and so is the run that goes through it. So the faults a person would see are
// written once, here, and are planted in both. Each names a file from the
// folder of the app's package, which is the project's root in the one and
// `web/` in the other.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export const FRAME = "src/web/App.tsx";

/**
 * A resource whose list is followed, for the example of each language whose run
 * in a browser holds what the page says of one (`lookFaults`): no template
 * starts a project with a followed list. Stamped with the moment it was made,
 * which is what a list has to be in order of to be followed. And with the moment it
 * was last changed, so that its page says that too.
 */
export const NOTICE = {
  title: "Notice",
  type: "object",
  required: ["title", "createdAt", "updatedAt"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: 120 },
    body: { type: "string", maxLength: 2000 },
    createdAt: { type: "string", format: "date-time", readOnly: true },
    updatedAt: { type: "string", format: "date-time", readOnly: true },
  },
};

/** A project's config, with the list of those followed. */
export const withNoticesFollowed = (config) => ({
  ...config,
  resources: config.resources.map((resource) =>
    resource.schema === "schemas/notice.json" ? { ...resource, follow: true } : resource,
  ),
});

/**
 * A resource whose form is handed a field, as a thread's message is: it is
 * written under what it answers, and its own page has no New button. The
 * run in a browser has to go through it all the same, by a record the service
 * makes, and pass over what only that button starts. It once pressed the
 * button that was not there, and waited out a minute for each of six tests.
 */
export const REPLY = {
  title: "Reply",
  type: "object",
  required: ["noticeId", "body", "createdAt"],
  properties: {
    noticeId: { type: "string", format: "uuid", "x-formation-references": "Notice" },
    body: { type: "string", minLength: 1, maxLength: 500 },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
};

/**
 * A project's config, with the form of those handed the notice they are to, and with
 * each notice's own page listing them: the one place that has their New button.
 */
export const withRepliesHanded = (config) => ({
  ...config,
  resources: config.resources.map(
    (resource) =>
      ({
        "schemas/reply.json": { ...resource, layout: { given: ["noticeId"] } },
        "schemas/notice.json": {
          ...resource,
          layout: { under: [{ list: "replies", by: "noticeId" }] },
        },
      })[resource.schema] ?? resource,
  ),
});

/**
 * What a chat is made of, for a project begun with schemas of its own and no task
 * (`create --resources`), in the example of each language: the claim is that every
 * test a created project comes with goes through whatever it is about. A message
 * points at a thread and its list is followed.
 */
export const CHAT = {
  thread: {
    title: "Thread",
    type: "object",
    required: ["title", "createdAt"],
    properties: {
      title: { type: "string", minLength: 1, maxLength: 120 },
      createdAt: { type: "string", format: "date-time", readOnly: true },
    },
  },
  message: {
    title: "Message",
    type: "object",
    required: ["threadId", "author", "body", "createdAt"],
    properties: {
      threadId: {
        type: "string",
        format: "uuid",
        title: "Thread",
        "x-formation-references": "Thread",
      },
      author: { type: "string", minLength: 1, maxLength: 80 },
      body: { type: "string", minLength: 1, maxLength: 4000 },
      createdAt: { type: "string", format: "date-time", readOnly: true },
    },
  },
};

/** The two as files in a folder, the one that points first, as `--resources` takes them. */
export const chatIn = (folder) =>
  ["message", "thread"]
    .map((name) => {
      const path = join(folder, `${name}.json`);

      writeFileSync(path, `${JSON.stringify(CHAT[name], null, 2)}\n`);

      return path;
    })
    .join(",");

/** The same project with the messages followed. */
export const withMessagesFollowed = (config) => ({
  ...config,
  resources: config.resources.map((resource) =>
    resource.schema === "schemas/message.json" ? { ...resource, follow: true } : resource,
  ),
});

/**
 * What is drawn as a stream under what it is on ("as": "stream"), for the example of each
 * kit: `of` is the field that says on what, `on` the resource that is. Of a field that is
 * text and one that is a switch, so that a record in the stream is more than its words.
 */
export const commentOn = (of, on) => ({
  title: "Comment",
  type: "object",
  required: [of, "body", "urgent", "createdAt"],
  properties: {
    [of]: { type: "string", format: "uuid", "x-formation-references": on },
    body: { type: "string", minLength: 1, maxLength: 500 },
    urgent: { type: "boolean", default: false },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
});

/** A project's config, with the comments followed and drawn as a stream under what they are on. */
export const withCommentsStreamed = (on, by, layout) => (config) => ({
  ...config,
  resources: config.resources.map(
    (resource) =>
      ({
        "schemas/comment.json": {
          ...resource,
          follow: true,
          ...(layout === undefined ? {} : { layout }),
        },
        [on]: {
          ...resource,
          layout: {
            ...resource.layout,
            under: [...(resource.layout?.under ?? []), { list: "comments", by, as: "stream" }],
          },
        },
      })[resource.schema] ?? resource,
  ),
});

const STREAM = "src/resources/comments/useCommentStream.ts";

/** What is wrong with a stream, in either kit: what it does is one text for both. */
export const streamFaults = [
  {
    // Followed, and what comes is let go of. It is there when the page is opened again.
    name: "a record that comes while its stream is open and is not shown",
    file: STREAM,
    from: "    onRecord: take,\n",
    to: "    onRecord: () => undefined,\n",
    look: "light",
    said: "one that is stored while the page is open is shown",
  },
  {
    // Sent, and in the stream, and there in the box to be sent again.
    name: "a form under a stream that is not emptied after it was sent",
    file: STREAM,
    from: "      if (still()) emptied();\n",
    to: "      void still;\n",
    look: "light",
    said: "the form is empty once it was sent",
  },
  {
    // Only where a browser takes the keyboard off a button that is disabled: the
    // project's other tests run where it is left on it.
    name: "a form under a stream that lets go of the keyboard once it was sent",
    file: STREAM,
    from: "      setSent({ stored: true });\n",
    to: "",
    look: "light",
    said: "the keyboard is in the form still, for the next one",
  },
  {
    // Every comment there is, under every record. None of them says whose it is.
    name: "a stream that shows what points at another record",
    file: STREAM,
    from: "      .list({ limit: PAGE, filter: under, sort: NEWEST_FIRST })\n",
    to: "      .list({ limit: PAGE, sort: NEWEST_FIRST })\n",
    look: "light",
    said: "what points at another record is not in the stream",
  },
  {
    // Only where something has a height: the project's other tests draw none.
    name: "a page of earlier records that moves what was being read",
    file: STREAM,
    from: "      element.scrollTop = element.scrollHeight - stood.height + stood.top;\n",
    to: "",
    look: "light",
    said: "what was being read stands where it did",
  },
  {
    // Where one is told of, and not on every render: a page of earlier ones asked for
    // would pull them down too, and the run would fail for that first.
    name: "a new record that pulls down whoever has scrolled up",
    file: STREAM,
    from: "    onRecord: take,\n",
    to: "    onRecord: (record) => {\n      atEnd.current = true;\n      take(record);\n    },\n",
    look: "light",
    said: "a new one does not pull down whoever has scrolled up",
  },
];

const PAGE = "src/resources/tasks/useTaskListPage.ts";

/**
 * Makes one fault in a copy of a golden app, and checks that it still compiles.
 *
 * The text a fault replaces has to be there, exactly once. A fault that no
 * longer applies (the generator writes that statement differently now) would
 * otherwise leave the copy as it was, and "the tests pass" would be reported
 * as the tests missing it. It is an error of this script, said as one.
 */
export const makeFault = (directory, fault, { copy, tool }) => {
  const path = join(copy, fault.file);
  // One text for another, and in a fault that takes more than one (`and`), each of them.
  const planted = [{ from: fault.from, to: fault.to }, ...(fault.and ?? [])].reduce(
    (text, { from, to }) => {
      if (text.split(from).length !== 2) {
        throw new Error(
          `${directory}: cannot make the fault "${fault.name}". ${fault.file} does not hold ${JSON.stringify(from)} exactly once. The generator's output has changed: change the fault to match it.`,
        );
      }

      // A function as the replacement, so that "$1" stays the two characters it is.
      return text.replace(from, () => to);
    },
    readFileSync(path, "utf8"),
  );

  writeFileSync(path, planted);
  execFileSync(process.execPath, [tool("typescript", "bin", "tsc"), "--noEmit"], {
    cwd: copy,
    stdio: "inherit",
  });
};

/** What Node says where a server asked for a port and the machine had none to give. */
const REFUSED_A_PORT = "listen ENOBUFS";

/**
 * A run of a project's own tests, made once more where it was refused a port.
 *
 * Windows now and then answers `listen` with ENOBUFS for a port it was left to
 * choose: on one machine (build 26300) in about half the long runs, in a
 * different test each time, with ports to spare and nothing left waiting. It
 * is nothing the project did, and a journey that stops on it says a planted
 * fault was noticed by tests that never saw it. Once only: a run refused
 * twice is reported as it is, since a project that used its ports up would
 * read the same.
 *
 * `run` is asked for what `spawnSync` returns, with its output as text.
 */
export const refusedOnce = (run) => {
  const first = run();

  if (first.status === 0 || !`${first.stdout}${first.stderr}`.includes(REFUSED_A_PORT)) {
    return first;
  }

  console.error(
    "This machine refused one of the tests a port (listen ENOBUFS). They are run once more.",
  );

  return run();
};

/**
 * The same of a run whose output is shown as it would be with nothing kept:
 * what it wrote, once it is over, and an error where it failed.
 */
export const passingTests = (said, run) => {
  const ran = refusedOnce(run);

  process.stdout.write(ran.stdout ?? "");
  process.stderr.write(ran.stderr ?? "");
  if (ran.status !== 0) throw new Error(`${said}: its own tests fail.`);
};

/**
 * A project's `test:e2e`, run in a copy. The browser is not fetched here: the
 * journey has seen to it once.
 */
export const inBrowser = ({ copy, tool, env = process.env }, ...args) =>
  spawnSync(process.execPath, [tool("@playwright", "test", "cli.js"), "test", ...args], {
    cwd: copy,
    encoding: "utf8",
    env,
  });

/**
 * What a terminal may have set of who is calling, for a real provider or a
 * real proxy: each is a setting that keeps everybody out where the service or
 * the app reads it. The run of an app that asks who is calling takes all such
 * out of what it starts, and is made here with them set, so that one it leaves
 * in is found on CI, where nobody has any.
 */
export const ELSEWHERE = {
  OIDC_AUTHORIZED_PARTIES: "nobody",
  OIDC_ROLES_CLAIM: "nowhere",
  VITE_OIDC_ISSUER: "http://127.0.0.1:1/elsewhere",
  CLIENT_CERT_VERIFIED_HEADER: "x-none",
  CLIENT_CERT_VERIFIED_VALUE: "never",
};

/**
 * The browser's run of an app as it was created, in all three looks. `asks` is
 * the names of tests that have to be among what ran.
 */
export const checkInBrowser = (directory, name, asks = [], env = process.env) => {
  const looked = spawnSync(`pnpm --filter ${name} run test:e2e`, {
    cwd: root,
    shell: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env,
  });

  console.log(looked.stdout);
  console.error(looked.stderr);
  if (looked.status !== 0) throw new Error(`${directory}: the browser's run fails.`);

  // One line for each test in each look. A test left out has a dash before it.
  const ran = looked.stdout
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split(/\r?\n/)
    .filter((line) => /\[(?:light|dark|phone)\]/.test(line) && !/^\s*-/.test(line));
  const missed = asks.filter((title) => ran.filter((line) => line.includes(title)).length !== 3);

  if (missed.length > 0) {
    throw new Error(
      `${directory}: the browser's run passes, and did not ask in all three looks: ${missed.map((title) => JSON.stringify(title)).join(", ")}.`,
    );
  }
};

/** Makes one fault that is for the browser's run in a copy, with what the copy is put through first. */
export const plantBrowserFault = (directory, fault, project) => {
  (fault.prepare ?? (() => {}))(project.copy);
  makeFault(directory, fault, project);
};

/** Makes one fault in a copy, and checks that the browser's run fails for it and nothing else of the project does. */
export const checkBrowserFault = (directory, fault, project) => {
  const { copy, tool, env = process.env } = project;

  plantBrowserFault(directory, fault, project);

  const tested = refusedOnce(() =>
    spawnSync(process.execPath, [tool("vitest", "vitest.mjs"), "run"], {
      cwd: copy,
      encoding: "utf8",
      env,
    }),
  );

  if (tested.status !== 0) {
    console.error(tested.stdout, tested.stderr);
    throw new Error(
      `${directory}, with ${fault.name}: its other tests notice, so it is not a fault that only the browser's run does. Make another here.`,
    );
  }

  const looked = inBrowser(project, `--project=${fault.look}`, "--max-failures=1");

  if (looked.status === 0) {
    console.error(looked.stdout);
    throw new Error(
      `${directory}, with ${fault.name}: the browser's run still passes. It did not notice.`,
    );
  }

  if (!`${looked.stdout}`.includes(fault.said)) {
    console.error(looked.stdout, looked.stderr);
    throw new Error(
      `${directory}, with ${fault.name}: the browser's run fails, and not for ${JSON.stringify(fault.said)}.`,
    );
  }

  console.log(
    `${directory}, with ${fault.name}: its other tests pass, and the browser's run fails, as it should`,
  );
};

/** What is wrong with a page anybody can see, whoever is or is not signed in. */
export const lookFaults = [
  {
    // Stored, and the form shut on it, while the list stays the list from
    // before. The project's other tests make their records through the API
    // or from a file, and none through the form.
    name: "a record made through the form, and nowhere in the list until it is loaded again",
    file: PAGE,
    from: "        asked: { ...held.asked },\n        loading: true,\n        problem: undefined,\n      }));\n\n      return undefined;\n",
    to: "        problem: undefined,\n      }));\n\n      return undefined;\n",
    look: "light",
    said: "shows it in the list, without being loaded again",
  },
  {
    // A colour that reads well on white. In dark it is near black on black,
    // and an app that starts light has nobody looking at it dark.
    name: "names of fields in a colour that can be read in light only",
    file: "src/resources/tasks/TaskDetails.tsx",
    from: '"& dt": { color: "text.secondary" },',
    to: '"& dt": { color: "#5f6368" },',
    look: "dark",
    said: "text under 4.5 to 1",
  },
  {
    // The box a wide table scrolls in, not scrolling: the whole page is then
    // as wide as the table, and slides about under a thumb.
    name: "a table that makes the page wider than a phone",
    file: "src/resources/tasks/TaskListTable.tsx",
    from: "    <TableContainer>\n",
    to: '    <TableContainer sx={{ overflowX: "visible" }}>\n',
    look: "phone",
    // Words of the failure itself. Its label is also a line of the file, and
    // a failure on the line beside it is printed with that line under it.
    said: "pixels wide on a screen of 375",
  },
  {
    // As it was drawn until it was looked at on a phone: the last column,
    // which is the row's buttons, past the edge of a table that scrolls.
    name: "the buttons of a row past the edge of a phone",
    file: "src/resources/tasks/TaskListTable.tsx",
    // The row's cell, by how far in it is written. The heading's is as it was.
    from: '                    position: "sticky",\n',
    to: "",
    look: "phone",
    said: ", of 16 to 359 in sight",
  },
  {
    // A picture where the word was, which says nothing to a screen reader.
    name: "a button with no name",
    file: "src/resources/tasks/TaskListPage.tsx",
    from: "            Export\n",
    to: '            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" />\n',
    look: "light",
    said: "controls with no name",
  },
  {
    // The connection is there and what comes on it is read, and nobody is told.
    // The project's other tests draw each page over a service nobody else
    // writes to.
    name: "a record somebody else stored that the page never says is new",
    file: "src/resources/notices/useNoticeFollow.ts",
    from: "              latest.current.onRecord(event.record);\n",
    to: "",
    look: "light",
    said: "what somebody else stored is said to be new",
  },
  {
    // The same of a change: asked for, told, and said to nobody.
    name: "a record somebody else changed that the page never says is changed",
    file: "src/resources/notices/useNoticeFollow.ts",
    from: "              latest.current.onChanged?.(event.record);\n",
    to: "",
    look: "light",
    said: "what somebody else changed is said to be changed",
  },
  {
    // The button is there and says there is more, and pressing it draws
    // nothing: what a row did not hold is then out of everybody's reach. None
    // of the project's other tests presses it.
    name: "controls over a list that are folded away and never drawn",
    file: "src/resources/tasks/useTaskListPage.ts",
    from: "      toggle: (): void => setView((held) => ({ ...held, more: !held.more })),\n",
    to: "      toggle: (): void => undefined,\n",
    look: "light",
    // The button as a failure names it. The file names it in double quotes.
    said: "getByRole('button', { name: 'More filters', exact: true })",
  },
];

/** The app's half of a sign-out, as far as the provider is told where to send the browser. */
export const LEFT_THERE = {
  name: "a sign-out that leaves whoever signed out at the provider",
  file: "src/web/session.ts",
  from: '          at.searchParams.set("post_logout_redirect_uri", redirectUri());\n',
  to: "",
  look: "light",
  // The wait that is for the app's own address, as it says that it gave up.
  // The step it is in has other things in it that can fail.
  said: 'waiting for navigation to "http://127.0.0.1:8110/"',
};

/** Who is signed in, on the bar over every page. */
export const WHO_IN_DARK = {
  // Black on the bar's blue is read. In dark the bar is near black.
  name: "who is signed in, in a colour that can be read in light only",
  file: FRAME,
  from: "                  order: { xs: 1, sm: 0 },\n",
  to: '                  order: { xs: 1, sm: 0 },\n                  color: "#000",\n',
  look: "dark",
  said: '<p> \\"a test\\" is',
};

export const certifiedFaults = [
  {
    // What the frame did until this run was first made of it: a certificate's
    // subject has hardly a place to break a line at.
    name: "a certificate's subject on one line, which makes the page wider than a phone",
    file: FRAME,
    from: '                  overflowWrap: "anywhere",\n                  order',
    to: "                  order",
    look: "phone",
    said: "pixels wide on a screen of 375",
  },
  {
    name: "whose certificate it was, in a colour that can be read in light only",
    file: FRAME,
    from: "                  order: { xs: 1, sm: 0 },\n",
    to: '                  order: { xs: 1, sm: 0 },\n                  color: "#000",\n',
    look: "dark",
    said: '<p> \\"CN=DOE.JANE',
  },
];
