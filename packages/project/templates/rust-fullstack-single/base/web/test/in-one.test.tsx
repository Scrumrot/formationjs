// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";

import { Frame } from "../src/web/App";
import { pages } from "../src/web/pages";
import { served as toldByName } from "../src/web/served";
import type { Session } from "../src/web/session";

import { caller } from "./caller";
import { ROLES, exampleOf, served, servedWith } from "./service";
import type { Served } from "./service";

// The project as it is deployed, in one process: the program cargo built,
// told where a built app is (`WEB_ROOT`), which is then the whole site. It
// serves the app at the root and its own API under /api (`../src/web.rs`),
// and every request here goes the way a browser's does.
//
// `web.test.tsx` draws the app against the same program with no app to
// serve, where the API is at the root: that is what `cargo run` starts, and
// what `npm run dev` puts Vite in front of. `tests/web.rs`, in the crate,
// holds what serves the app to its own rules, in process. This is the one
// place the two halves are joined as they are deployed: that the page the
// program sends is one the app can read its number from, that what the app
// asks under /api reaches the routes, and that what comes back is something
// the app can draw.
//
// One thing stands in. The app is not built for a test, so what is served is
// a folder this file writes: a page with nothing in it but what a built one
// must have, and one script named as a build names one. What serves them
// does not look inside either.

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>The app</title>
    <script type="module" src="/assets/app-1a2b.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
`;

const SCRIPT = 'console.log("the app");\n';

/** A built app in a folder of this test's own, gone when the test is. */
const built = (): string => {
  const folder = mkdtempSync(join(tmpdir(), "built-app-"));

  // Left where it is if the system will not let go of it yet: it is in the
  // system's own folder for such things, and a test does not fail on that.
  onTestFinished(() => {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Nothing to do about it here.
    }
  });

  mkdirSync(join(folder, "assets"));
  writeFileSync(join(folder, "index.html"), PAGE);
  writeFileSync(join(folder, "assets", "app-1a2b.js"), SCRIPT);

  return folder;
};

/**
 * The program as the whole site, for as long as one test runs: started as
 * every other test starts it (`./service.ts`), knowing the caller
 * `./caller.ts` says, and told one thing more, where a built app is. Answers
 * with where it is and who to call it as.
 */
const site = async (): Promise<Served> => {
  const known = await caller(ROLES);
  const { url } = await servedWith({ ...known.settings, WEB_ROOT: built() });

  return { url, viewer: known.viewer, fetch: known.fetch };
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

describe("the program, serving the app as well as its API", () => {
  it("answers with the app's page where the app has one, under a policy that names the page's own number", async () => {
    const { url } = await site();
    const answers = await Promise.all(
      ["/", ...pages.map((page) => page.path)].map((path) => fetch(`${url}${path}`, asPage)),
    );
    const sent = await Promise.all(answers.map((answer) => answer.text()));

    expect(answers.map((answer) => answer.status)).toEqual(answers.map(() => 200));
    sent.forEach((page, index) => {
      // The page, and not the API's list at the same path: a page of the
      // app and a list of the API's are both at `/tasks`, which is what
      // /api is there to keep apart.
      expect(page).toContain('<div id="root"></div>');
      // The number its styles must carry, which is the one thing every page
      // is told, and the policy that goes by it and lets nothing in without
      // it.
      const nonce = /name="csp-nonce" content="([^"]+)"/.exec(page)?.[1] ?? "none";
      const policy = answers[index]?.headers.get("content-security-policy") ?? "";

      expect(policy).toContain(`style-src 'self' 'nonce-${nonce}'`);
      expect(policy).toContain("script-src 'self'");
      expect(policy).not.toContain("unsafe-inline");
      // Never kept: the number is for that answer and no other.
      expect(answers[index]?.headers.get("cache-control")).toBe("no-store");
    });
    // And no two answers carry the same one.
    expect(
      new Set(sent.map((page) => /name="csp-nonce" content="([^"]+)"/.exec(page)?.[1])).size,
    ).toBe(sent.length);
  });

  it("is where the app's page is read from as the app reads it: the number, by the name it is served under", async () => {
    const { url } = await site();
    const page = await (await fetch(`${url}/`, asPage)).text();

    // Put where a browser would put it, and asked as `src/web/served.ts`
    // asks: by a `<meta>`'s name.
    document.head.innerHTML = /<head>([^]*)<\/head>/.exec(page)?.[1] ?? "";
    onTestFinished(() => {
      document.head.innerHTML = "";
    });

    expect(toldByName("csp-nonce")).toMatch(/^[0-9a-zA-Z+/_-]{22,}$/);
    expect(toldByName("no-such-setting")).toBeUndefined();
  });

  it("sends the files the page names, and 404 for one that is not there", async () => {
    const { url } = await site();
    const script = await fetch(`${url}/assets/app-1a2b.js`);

    expect(script.status).toBe(200);
    expect(await script.text()).toBe(SCRIPT);
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    // Named after its contents, and kept for as long as a browser likes.
    expect(script.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(script.headers.get("x-content-type-options")).toBe("nosniff");

    // A script that is missing is missing to whatever loads it: answered
    // with the page, it fails in the browser as nonsense. Asked as a page
    // loads one, which never says it wants HTML.
    const missing = await fetch(`${url}/assets/app-0000.js`, { headers: { accept: "*/*" } });

    expect(missing.status).toBe(404);
    expect(await missing.text()).not.toContain('<div id="root"></div>');

    // A visit to an address under that folder is the app's page, whatever
    // the name ends in: a resource called Asset has its records there, and a
    // key may end as a file does. Without it a record's address was a 404 on
    // a reload, in a new tab and from a link.
    const visited = await fetch(`${url}/assets/srv-01.example.js`, asPage);

    expect(visited.status).toBe(200);
    expect(await visited.text()).toContain('<div id="root"></div>');
  });

  it("answers under /api what it answers at the root with no app to serve", async () => {
    const alone = await served();
    const { url } = await site();
    const [through, direct, own] = await Promise.all(
      [`${url}/api/health`, `${alone.url}/health`, `${url}/health`].map(async (address) => {
        const answer = await fetch(address);

        return { status: answer.status, said: (await answer.json()) as unknown };
      }),
    );

    // What the API says of itself with no app in the way, to the letter:
    // `/api/health` reached its `/health`, with the prefix off.
    expect(through).toEqual(direct);
    expect(through?.status).toBe(200);
    // And the same at `/health` itself, which is where whatever runs the
    // program asks whether it is up, in either shape: one program has one
    // answer to that.
    expect(own).toEqual(direct);
    // A path the API has nothing at is the API's to refuse: the app has a
    // page for every path that is not under /api, and would have answered
    // this with one.
    const unknown = await fetch(`${url}/api/no-such-resource-anywhere`, asPage);

    expect(unknown.status).toBe(404);
    expect(await unknown.text()).not.toContain('<div id="root"></div>');
  });

  it.skipIf(written === undefined)(
    "stores a record sent under /api, and lists it back",
    async ({ skip }) => {
      const app = await site();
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
      // Under the API's own address, which the app's is too: the record is
      // at `/tasks/<key>` in both, and the prefix is not written into it.
      expect(created.headers.get("location")).toMatch(new RegExp(`^${path}/`));
      // And the same path without the prefix is still the app's page.
      expect(await (await fetch(`${url}${path}`, asPage)).text()).toContain(
        '<div id="root"></div>',
      );
    },
  );

  it.skipIf(written === undefined)(
    "is where the app, drawn, finds what the API holds",
    async ({ skip }) => {
      const app = await site();
      const { url } = app;
      const path = written?.page.path ?? "";
      const created = await app.fetch(`${url}/api${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(written?.create),
      });

      if (created.status === 405) return skip();

      // Whoever the program was started to know, with each request sent as
      // them: nobody in particular, in a project whose routes are open.
      const session: Session = { kind: "ready", viewer: app.viewer, fetch: app.fetch };

      window.history.pushState(null, "", path);
      // The app asks under /api on the origin it was served from, which is
      // the program's. Written whole, since a test's document has no origin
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
  // it, each by itself: what the program listens with
  // (`../src/cross_site.rs`), and the API's routes.
  it.skipIf(written === undefined)(
    "takes a write from the app's own page, and none a browser says is from another site",
    async ({ skip }) => {
      const app = await site();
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
      // And were it to get past that, with neither header on it: the API
      // reads a body as JSON only where it says it is JSON.
      expect({
        status: await sent({ "content-type": "text/plain;charset=UTF-8" }),
        held: await held(),
      }).toEqual({ status: 415, held: 1 });
    },
  );

  it("does not start told of a folder with no built app in it, and says which", async () => {
    const empty = mkdtempSync(join(tmpdir(), "no-app-"));

    onTestFinished(() => rmSync(empty, { recursive: true, force: true }));

    const known = await caller(ROLES);

    await expect(servedWith({ ...known.settings, WEB_ROOT: empty })).rejects.toThrow(
      /WEB_ROOT is .*index\.html could not be read/,
    );
  });
});
