// @vitest-environment jsdom
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { front } from "../src/front";
import type { BuiltApp } from "../src/front";
import { sentOnFrom, speaksTo, told } from "../src/front-settings";
import { Frame } from "../src/web/App";
import { callerPath, pages } from "../src/web/pages";
import type { Session } from "../src/web/session";

import { caller } from "./caller";
import { ROLES, exampleOf, servedWith } from "./service";
import type { Served } from "./service";

// The project as it is deployed, in one process and one other: what serves
// the app (`src/front.ts`, as `src/web-server.ts` starts it) in front of the
// project's real service (`./service.ts`), which is the arrangement the two
// containers are run in. Every request here goes the way a browser's does:
// to what serves the app, and through it to the service under /api.
//
// `front.test.ts` holds what serves the app to its own rules, with something
// standing where the service would be that says what it was asked.
// `web.test.tsx` draws the app against the service, asked directly. This is
// the one place the three are joined: that what the front hands on is
// something this service takes, and that what it hands back is something the
// app can draw.
//
// One thing stands in. The app's files are not built for a test, so the page
// served is a page with nothing in it but what a built one must have. What
// serves it does not look inside.

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>The app</title>
  </head>
  <body><div id="root"></div></body>
</html>
`;

const BUILT: BuiltApp = { page: PAGE, files: {} };

/** What serves the app, and where the service behind it is, to ask that directly as well. */
type Fronted = Served & Readonly<{ behind: string }>;

/**
 * What serves the app, in front of the service, for as long as one test
 * runs: a service started for this test, and the front started as
 * `src/web-server.ts` starts it. Answers with where it is, with where the
 * service is, and with the caller the service was started to know
 * (`./caller.ts`): a request sent as them here goes through the front.
 *
 * The front hands on a header only when it was told of it
 * (`src/front-settings.ts`), and which headers say who is calling is read
 * there from the settings the service reads. So it is given the settings the
 * service is started with, and no other, which is what one ConfigMap or one
 * shell gives the two where the project is deployed. Nothing about the app
 * is said to it: `told({})` is a page told what a process with nothing set
 * tells it.
 */
const fronted = async (): Promise<Fronted> => {
  const known = await caller(ROLES);
  const sending = sentOnFrom(known.settings);

  if (sending.kind === "invalid") throw new Error(sending.problems.join("\n"));

  const behind = (await servedWith(known.settings)).url;
  const server = createServer(
    front({
      app: BUILT,
      api: new URL(behind),
      told: told({}),
      speaksTo: speaksTo({}),
      sendsOn: sending.names,
      patienceMs: 10_000,
      leaving: () => false,
    }),
  );

  onTestFinished(
    () =>
      new Promise<void>((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      }),
  );

  return new Promise((listening) => {
    server.listen(0, "127.0.0.1", () => {
      listening({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        viewer: known.viewer,
        fetch: known.fetch,
        behind,
      });
    });
  });
};

/** The first page whose resource has an example to write, and that example's body. */
const written = pages.flatMap((page) => {
  const example = exampleOf(page.path.slice(1));

  return example.kind === "found" ? [{ page, create: example.create }] : [];
})[0];

/** How a browser asks for a page. */
const asPage = { headers: { accept: "text/html" } };

afterEach(() => {
  cleanup();
  window.history.pushState(null, "", "/");
});

describe("what serves the app, in front of the service", () => {
  it("answers with the app's page where the app has one, and tells it what the settings say", async () => {
    const { url } = await fronted();
    const answers = await Promise.all(
      ["/", ...pages.map((page) => page.path)].map((path) => fetch(`${url}${path}`, asPage)),
    );
    const sent = await Promise.all(answers.map((answer) => answer.text()));

    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 200));
    sent.forEach((page, index) => {
      // The page, and not the service's list at the same path: a page of the
      // app and a list of the service's are both at `/tasks`, which is what
      // /api is there to keep apart.
      expect(page).toContain('<div id="root"></div>');
      // The number its styles must carry, which is the one thing every page
      // is told, and the policy that goes by it.
      const nonce = /name="csp-nonce" content="([^"]+)"/.exec(page)?.[1] ?? "none";

      expect(answers[index]?.headers.get("content-security-policy")).toContain(`'nonce-${nonce}'`);
      // And whatever `src/front-settings.ts` reads for the app, by name.
      Object.entries(told({})).forEach(([name, content]) => {
        expect(page).toContain(`<meta name="${name}" content="${content}" />`);
      });
    });
  });

  it("hands /api to the service with the prefix off, and hands back what it said", async () => {
    const { url, behind } = await fronted();
    const [through, direct, own] = await Promise.all(
      [`${url}/api/health`, `${behind}/health`, `${url}/health`].map(async (address) => {
        const answer = await fetch(address);

        return { status: answer.status, said: (await answer.json()) as unknown };
      }),
    );

    // What the service says of itself when it is asked directly, to the
    // letter: `/api/health` reached its `/health`, with the prefix off.
    expect(through).toEqual(direct);
    expect(through?.status).toBe(200);
    // And not what the front says of itself at the same path without the
    // prefix. The two answer in different words, which is what tells a
    // front that answered for the service from one that asked it.
    expect(own?.status).toBe(200);
    expect(through?.said).not.toEqual(own?.said);
    // A path the service has nothing at is the service's to refuse: the
    // front has a page for every path that is not under /api, and would
    // have answered this with one.
    const unknown = await fetch(`${url}/api/no-such-resource-anywhere`, asPage);

    expect(unknown.status).toBe(404);
    expect(await unknown.text()).not.toContain('<div id="root"></div>');
  });

  it.skipIf(written === undefined)(
    "stores a record sent through it, and lists it back",
    async ({ skip }) => {
      const app = await fronted();
      const { url } = app;
      const path = written?.page.path ?? "";
      const created = await app.fetch(`${url}/api${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(written?.create),
      });

      // A resource that takes no create has no such route: nothing to list.
      if (created.status === 405) return skip();

      expect(created.status).toBe(201);

      const listed = await app.fetch(`${url}/api${path}`);

      expect(listed.status).toBe(200);
      expect(await listed.json()).toMatchObject({ total: 1 });
      // Under the service's own address, which the app's is too: the record
      // is at `/tasks/<key>` in both, and the front has not rewritten it.
      expect(created.headers.get("location")).toMatch(new RegExp(`^${path}/`));
    },
  );

  it.skipIf(written === undefined)(
    "is where the app, drawn, finds what the service holds",
    async ({ skip }) => {
      const app = await fronted();
      const { url } = app;
      const path = written?.page.path ?? "";
      const created = await app.fetch(`${url}/api${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(written?.create),
      });

      if (created.status === 405) return skip();

      // Whoever the service was started to know, with each request sent as
      // them: nobody in particular, in a project whose routes are open.
      const session: Session = { kind: "ready", viewer: app.viewer, fetch: app.fetch };

      window.history.pushState(null, "", path);
      // The app asks under /api on the origin it was served from, which is
      // the front's. Written whole, since a test's document has no origin
      // that anything listens at.
      render(<Frame session={session} url={`${url}/api`} />);

      await waitFor(() => expect(screen.getByRole("status").textContent).toBe("1 to 1 of 1"));
    },
  );

  // A write that a page of another site had the browser send. A browser
  // sends a form, or a request that reads no answer (`fetch` with
  // `mode: "no-cors"`), wherever a page tells it to, with whatever it holds
  // for that address: a certificate first of all, which no page has to
  // know. Such a request has a body of the page's choosing under one of
  // three types, none of them JSON, and the browser says on it where it
  // comes from. Two things refuse
  // it, each by itself: what serves the app (`src/cross-site.ts`), and
  // the service's routes.
  it.skipIf(written === undefined)(
    "takes a write from the app's own page, and none a browser says is from another site",
    async ({ skip }) => {
      const app = await fronted();
      const at = `${app.url}/api${written?.page.path ?? ""}`;
      const body = JSON.stringify(written?.create);
      const sent = async (headers: Readonly<Record<string, string>>): Promise<number> =>
        (await app.fetch(at, { method: "POST", headers, body })).status;
      const held = async (): Promise<unknown> =>
        ((await (await app.fetch(at)).json()) as Readonly<{ total?: unknown }>).total;
      const own = await sent({
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      });

      // A resource that takes no create has no such route: nothing to refuse.
      if (own === 405) return skip();

      expect({ status: own, held: await held() }).toEqual({ status: 201, held: 1 });
      // As `fetch(url, { method: "POST", mode: "no-cors", credentials:
      // "include", body })` sends it: a body that reads as JSON, called text.
      expect({
        status: await sent({
          origin: "https://elsewhere.example",
          "sec-fetch-site": "cross-site",
          "content-type": "text/plain;charset=UTF-8",
        }),
        held: await held(),
      }).toEqual({ status: 403, held: 1 });
      // Whatever it calls its body, and from a sibling of this site too.
      expect({
        status: await sent({ "sec-fetch-site": "same-site", "content-type": "application/json" }),
        held: await held(),
      }).toEqual({ status: 403, held: 1 });
      // And were it to get past that, with neither header on it: the service
      // reads a body as JSON only where it says it is JSON.
      expect({
        status: await sent({ "content-type": "text/plain;charset=UTF-8" }),
        held: await held(),
      }).toEqual({ status: 415, held: 1 });
    },
  );

  // Where the project asks who is calling. What says who a caller is (a
  // token, or the header a proxy writes of a certificate) is sent on by
  // what serves the app only because it was told of it, and every header it
  // was not told of stops there. So what it reads from the service's own
  // settings has to be what the service goes by, and has to arrive as it
  // was sent: otherwise everybody is nobody once the project is deployed,
  // with every other test here passing.
  it.runIf(callerPath !== undefined)(
    "hands on what says who is calling, so the service takes a caller for whoever it would have, asked directly",
    async () => {
      const app = await fronted();
      const who = async (answer: Promise<Response>): Promise<unknown> => (await answer).json();
      const direct = await who(app.fetch(`${app.behind}${callerPath ?? ""}`));

      // Somebody, to begin with: the caller the service was started to know.
      expect(direct).toMatchObject({ kind: "identified" });
      expect(await who(app.fetch(`${app.url}/api${callerPath ?? ""}`))).toEqual(direct);
      // And nobody, with nothing sent that says who: the front adds no name
      // of its own.
      expect(await who(fetch(`${app.url}/api${callerPath ?? ""}`))).toEqual({ kind: "anonymous" });
    },
  );
});
