// @vitest-environment jsdom
import { File as NodeFile } from "node:buffer";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { Identify, ResourceExample } from "../src/app";
import * as published from "../src/app";
import { authentication, createApp, examples, memoryRepositories, roles } from "../src/app";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";
import { App, Frame } from "../src/web/App";
import { mount } from "../src/web/mount";
import { pages } from "../src/web/pages";
import type { Api, Viewer } from "../src/web/pages";
import { SIGNS_IN } from "../src/web/session";
import type { Session } from "../src/web/session";

// The web app as a whole, drawn the way a browser draws it and asking a real
// service: the project's own app, in memory, on a port of its own on this
// machine. Like `app.test.ts`, these cases ask the project what it is (`pages`,
// `examples`, `authentication`) instead of assuming it is as it was created,
// so they keep passing as resources are added and when the project starts
// asking who is calling. What one page *means* is yours to test beside these.

/** Who that caller is, to the service and to the app alike. */
const SUBJECT = "a test";

/**
 * A caller who holds every role the project's rules name. It is who the
 * service is told is calling, in a project that asks, so that what these tests
 * are about is the app and not who was let in.
 */
const everyRole: Identify = () => Promise.resolve({ kind: "identified", subject: SUBJECT, roles });

/** The same person, as the app knows them. */
const EVERYBODY: Viewer = { kind: "signed-in", subject: SUBJECT, roles };

/**
 * The project's service, listening, for as long as one test runs. Answers
 * with where. `identify` is who it takes a caller for, in a project that
 * asks: left out, the caller above.
 */
const served = async (identify: Identify = everyRole): Promise<string> => {
  const listening = await listen(
    createApp(
      memoryRepositories(),
      undefined,
      authentication === undefined ? undefined : identify,
      // What these change is not what they are about, so no record is kept of
      // it: left out, the app would print an entry for each.
      () => {},
    ),
    LOCAL,
  );

  onTestFinished(() => listening.close());

  return `http://127.0.0.1:${listening.port}`;
};

const session = (viewer: Viewer = EVERYBODY): Session => ({
  kind: "ready",
  viewer,
  fetch: (input, init) => fetch(input, init),
});

/** The browser at a path of the app, as if it had been opened there. */
const at = (path: string): void => window.history.pushState(null, "", path);

afterEach(() => {
  cleanup();
  at("/");
});

/** The first page whose resource has an example to write, and that example. */
const writable = pages.flatMap((page) => {
  const example = examples.find(
    (candidate) =>
      `/${candidate.resource}` === page.path && candidate.operations.includes("create"),
  );

  return example === undefined ? [] : [{ page, example }];
})[0];

/**
 * The first whose page takes in a file. One whose resource has a unique
 * constraint takes none: `src/app.ts` publishes those as `uniques`, and has no
 * such name in a project without one, so the module is asked whether it has.
 */
const importable = pages.flatMap((page) => {
  const example = examples.find(
    (candidate) =>
      `/${candidate.resource}` === page.path && candidate.operations.includes("create"),
  );

  return example === undefined ||
    (
      (published as Readonly<{ uniques?: readonly Readonly<{ resource: string }>[] }>).uniques ?? []
    ).some(({ resource }) => resource === example.resource)
    ? []
    : [{ page, example }];
})[0];

/** The first page with an example to write whose resource has a page for one of its records, too. */
const recorded = pages.flatMap((page) => {
  const example = examples.find(
    (candidate) =>
      `/${candidate.resource}` === page.path && candidate.operations.includes("create"),
  );

  return example === undefined || page.record === undefined ? [] : [{ page, example }];
})[0];

/** One record of a resource, stored. Answers with its address, which is the same in the app as in the service. */
const stored = async (url: string, example: NonNullable<typeof recorded>["example"]) => {
  const created = await fetch(`${url}/${example.resource}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(example.bodies.create),
  });

  expect(created.status).toBe(201);

  return created.headers.get("location") ?? "";
};

/**
 * The cells of a CSV a row at a time, each as the text it was written as: the
 * service ends every row with CR LF, the last one too, so each cell is
 * followed by a comma or by that.
 */
const csvRows = (text: string): readonly (readonly string[])[] =>
  [...text.matchAll(/("(?:[^"]|"")*"|[^,\r\n"]*)(,|\r\n)/g)]
    .reduce<readonly (readonly string[])[]>(
      (rows, [, cell = "", after]) => {
        const row = [...(rows.at(-1) ?? []), cell];

        return after === "\r\n" ? [...rows.slice(0, -1), row, []] : [...rows.slice(0, -1), row];
      },
      [[]],
    )
    .filter((row) => row.length > 0);

/**
 * A file of one record, made the way a person would make one: the list of a
 * service that holds the example's record, as the service writes it, with
 * the columns it writes itself (a key it mints, the moments it stamps) taken
 * out. Which those are, the service says: a file that names them is refused
 * with them, at row 1, and a file that is that row alone stores nothing.
 */
const fileOf = async (example: ResourceExample): Promise<string> => {
  const at = `/${example.resource}`;
  const holding = await served();

  await stored(holding, example);

  const listed = await fetch(`${holding}${at}`, { headers: { accept: "text/csv" } });
  const [header = [], ...rows] = csvRows((await listed.text()).replace(/^\uFEFF/, ""));
  const probe = await fetch(`${holding}${at}`, {
    method: "POST",
    headers: { "content-type": "text/csv; charset=utf-8" },
    body: `${header.join(",")}\r\n`,
  });
  const refused =
    probe.status === 422
      ? (
          (await probe.json()) as Readonly<{
            issues: readonly Readonly<{ row: number; path: string }>[];
          }>
        ).issues
          .filter((issue) => issue.row === 1)
          .map((issue) => issue.path)
      : [];
  const kept = header.flatMap((name, index) => (refused.includes(name) ? [] : [index]));

  return [header, ...rows]
    .map((row) => `${kept.map((index) => row[index] ?? "").join(",")}\r\n`)
    .join("");
};

/** Where the rows in view are in the list: the page's own line, beside any notice. */
const rangeShown = (): string =>
  screen
    .getAllByRole("status")
    .map((status) => status.textContent ?? "")
    .find((said) => / to /.test(said) && !said.startsWith("Stored")) ?? "";

/**
 * The names in the navigation that are pages formation generated. An app may have
 * pages of its own beside them (`src/web/App.tsx`), and those are not these
 * cases' to count.
 */
const generatedAmong = (
  tabs: readonly HTMLElement[],
  generated: readonly Readonly<{ title: string }>[],
): readonly (string | null)[] =>
  tabs
    .map((tab) => tab.textContent)
    .filter((title) => generated.some((page) => page.title === title));

describe("the app", () => {
  it("has every page in its navigation, under the name the page goes by", async () => {
    render(<Frame session={session()} url={await served()} />);

    expect(generatedAmong(screen.getAllByRole("tab"), pages)).toEqual(
      pages.map((page) => page.title),
    );
  });

  it.skipIf(pages.length === 0)("opens on its first page", async () => {
    render(<Frame session={session()} url={await served()} />);

    // The first in the navigation, whoever's it is: a page of the project's own
    // may be put before the generated ones, and what it draws is its own.
    const [first] = screen.getAllByRole("tab");
    const generated = pages.find((page) => page.title === first?.textContent);

    expect(screen.getByRole("tab", { selected: true })).toBe(first);

    if (generated !== undefined) {
      expect(await screen.findByRole("heading", { level: 1, name: generated.title })).toBeDefined();
    }
  });

  it.skipIf(writable === undefined)(
    "draws a page at its own path, filled with what the service holds",
    async () => {
      const url = await served();
      const { page, example } = writable ?? { page: undefined, example: undefined };

      const created = await fetch(`${url}/${example?.resource ?? ""}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(example?.bodies.create),
      });

      expect(created.status).toBe(201);

      at(page?.path ?? "/");
      render(<Frame session={session()} url={url} />);

      // The page's own line about where the rows in view are in the list.
      await waitFor(() => expect(screen.getByRole("status").textContent).toBe("1 to 1 of 1"));
    },
  );

  it.skipIf(importable === undefined)(
    "takes in a file of records through the page's own Import, and shows them in the list",
    async () => {
      const url = await served();
      const { page, example } = importable ?? { page: undefined, example: undefined };
      const file = example === undefined ? "" : await fileOf(example);

      at(page?.path ?? "/");
      render(<Frame session={session()} url={url} />);
      await screen.findByRole("button", { name: "Import" });
      // What the browser's picker hands the page once a file is picked in it.
      fireEvent.change(screen.getByLabelText("Import a file", { selector: "input" }), {
        target: { files: [new NodeFile([file], `${example?.resource ?? ""}.csv`)] },
      });

      // Said as a notice and not as a problem, and the list asked for again.
      expect(await screen.findByText(/^Stored 1 /)).toBeDefined();
      await waitFor(() => expect(rangeShown()).toBe("1 to 1 of 1"));
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it.skipIf(pages.length < 2)("goes to another page when its name is pressed", async () => {
    render(<Frame session={session()} url={await served()} />);

    const second = pages[1];

    fireEvent.click(screen.getByRole("tab", { name: second?.title ?? "" }));

    expect(window.location.pathname).toBe(second?.path);
    expect(
      await screen.findByRole("heading", { level: 1, name: second?.title ?? "" }),
    ).toBeDefined();
  });

  it.skipIf(recorded === undefined)(
    "draws one record at an address of its own, under its list's name, with a way back",
    async () => {
      const url = await served();
      const { page, example } = recorded ?? { page: undefined, example: undefined };
      const address = example === undefined ? "" : await stored(url, example);

      at(address);
      render(<Frame session={session()} url={url} />);

      // It says it is waiting until the record has arrived, and then draws it
      // with nothing to say about a problem.
      await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe(page?.title);

      const back = screen.getByRole("link", { name: page?.title ?? "" });

      expect(back.getAttribute("href")).toBe(page?.path);

      fireEvent.click(back);

      expect(window.location.pathname).toBe(page?.path);
      expect(
        await screen.findByRole("heading", { level: 1, name: page?.title ?? "" }),
      ).toBeDefined();
    },
  );

  it.skipIf(recorded === undefined)(
    "goes from a row to its record's address when View is pressed",
    async () => {
      const url = await served();
      const { page, example } = recorded ?? { page: undefined, example: undefined };
      const address = example === undefined ? "" : await stored(url, example);

      at(page?.path ?? "/");
      render(<Frame session={session()} url={url} />);
      // A row's button is named for its record: "View" and then the key.
      fireEvent.click(await screen.findByRole("button", { name: /^View / }));

      expect(window.location.pathname).toBe(address);
      // The list is gone and the record's page is what is drawn: a link back,
      // which a list has none of.
      expect(await screen.findByRole("link", { name: page?.title ?? "" })).toBeDefined();
    },
  );

  it.skipIf(recorded === undefined)(
    "says so at an address that has no record, and at one that is deeper than any page",
    async () => {
      const url = await served();
      const { page } = recorded ?? { page: undefined };

      at(`${page?.path ?? ""}/no-such-record-anywhere`);
      render(<Frame session={session()} url={url} />);

      // The record's own page says it, having asked: the address is one a
      // record could be at.
      expect((await screen.findByRole("alert")).textContent).toMatch(/^There is no /);

      at(`${page?.path ?? ""}/one/two`);
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });

      expect(screen.getByText(`There is no page at ${page?.path ?? ""}/one/two.`)).toBeDefined();
    },
  );

  it("follows the browser's own Back", async () => {
    render(<Frame session={session()} url={await served()} />);

    at("/nowhere-at-all");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(screen.getByText("There is no page at /nowhere-at-all.")).toBeDefined();
  });

  it("asks somebody who is signed out to sign in, and says why where it knows", () => {
    const signIn = vi.fn();

    render(<Frame session={{ kind: "signed-out", signIn, said: "Your sign-in has run out." }} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.getByText("Your sign-in has run out.")).toBeDefined();
    expect(signIn).toHaveBeenCalledOnce();
    // And draws no page behind the question.
    expect(screen.queryAllByRole("tab")).toEqual([]);
  });

  it("says that it has stopped, and why, when a page throws while it is drawn", async () => {
    const container = document.body.appendChild(document.createElement("div"));
    // React reports what it could not recover from. It is this test's subject.
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Broken = (): never => {
      throw new Error("a page that cannot be drawn");
    };

    onTestFinished(() => {
      reported.mockRestore();
      container.remove();
    });

    // Not inside `act`, which is how a test usually draws: it throws whatever
    // a component threw back at the test, and here that is what is being drawn.
    const root = mount(container, <Broken />);

    onTestFinished(() => root.unmount());

    expect(await screen.findByText("The app has stopped")).toBeDefined();
    expect(screen.getByText("a page that cannot be drawn")).toBeDefined();
  });
});

// What the pages read through, where formation.config.json names something
// ("data" under "web"): one cache for whoever is looking, in
// `src/web/data.tsx`. A project created without it keeps no cache, and these
// do not run. They are for the day the key is set, and for the project that
// was created with it.
//
// A cache holds what the routes answered one person. So what is held here is
// the app's half of the rule: that it is theirs alone, and that it goes when
// the app stops drawing pages for them or the routes stop knowing them.

/**
 * What formation.config.json says the pages read through, or nothing. Read
 * without the mark some editors begin a file with (U+FEFF): formation takes
 * it off the same file, and `JSON.parse` refuses it.
 */
const DATA = (
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "..", "formation.config.json"),
      "utf8",
    ).replace(/^\uFEFF/, ""),
  ) as Readonly<{ web?: Readonly<{ data?: string }> }>
).web?.data;

/** A cache, as far as these read one: every question it holds, each with its answer. */
type Cache = Readonly<{
  getQueryCache: () => Readonly<{
    getAll: () => readonly Readonly<{ state: Readonly<{ data?: unknown }> }>[];
  }>;
}>;

/**
 * The module the cache is in, beside the module of pages. Not a path the
 * compiler follows: a project with no cache has no such module, and has to
 * go on compiling.
 */
const DATA_MODULE = ["..", "src", "web", "data"].join("/");

/**
 * The cache the pages of one viewer are drawn under: the module's own answer
 * to who is looking and what the app sends with. Asked while their pages are
 * drawn, it is the one those pages read.
 */
const cacheOf = async (api: Api, viewer: Viewer): Promise<Cache> =>
  (
    (await import(/* @vite-ignore */ DATA_MODULE)) as Readonly<{
      cacheFor: (api: Api, viewer: Viewer) => Cache;
    }>
  ).cacheFor(api, viewer);

/** The answers a cache holds that are somebody's: every one but a reply that the routes do not know who is asking. */
const theirs = (cache: Cache): readonly unknown[] =>
  cache
    .getQueryCache()
    .getAll()
    .map((question) => question.state.data)
    .filter(
      (answer) =>
        answer !== undefined && (answer as Readonly<{ kind?: unknown }>).kind !== "unauthenticated",
    );

/** The first row's button, which a list draws for each record it shows. */
const firstRow = (): Promise<HTMLElement[]> => screen.findAllByRole("button", { name: /^View / });

/** What an app sends its requests with: a function of its own, which a cache is found by. */
const sending = (): typeof fetch => (input, init) => fetch(input, init);

describe.runIf(DATA !== undefined && recorded !== undefined)(
  "what the pages keep of what they were answered",
  () => {
    const { page, example } = recorded ?? { page: undefined, example: undefined };

    it("is in one cache for whoever is looking, and is gone from it when the app stops drawing pages for them", async () => {
      const url = await served();
      const send = sending();

      if (example !== undefined) await stored(url, example);

      at(page?.path ?? "/");

      const drawn = render(
        <Frame session={{ kind: "ready", viewer: EVERYBODY, fetch: send }} url={url} />,
      );

      await firstRow();

      const cache = await cacheOf({ url, fetch: send }, EVERYBODY);

      // Held: a second page of theirs that shows the same list is told the same.
      expect(theirs(cache).length).toBeGreaterThan(0);

      // Signed out, or a sign-in that ran out: either way the app's session
      // is no longer one it draws pages for.
      drawn.rerender(<Frame session={{ kind: "signed-out", signIn: () => {} }} url={url} />);

      await waitFor(() => expect(cache.getQueryCache().getAll()).toEqual([]));
    });

    it("is not drawn for the next person, where the app sends their requests with the same function", async () => {
      // As an app that goes by a certificate does: one `fetch` whoever holds
      // the card. Its requests are held back from when `shut` is called off
      // until `opened` is, so that what is drawn meanwhile is what the app
      // had, and not what the routes then said.
      const shut = new AbortController();
      const opened = new AbortController();
      const heldBack = vi.fn();
      const send: typeof fetch = async (input, init) => {
        if (shut.signal.aborted && !opened.signal.aborted) {
          heldBack();
          await new Promise<void>((resolve) =>
            opened.signal.addEventListener("abort", () => resolve(), { once: true }),
          );
        }

        return fetch(input, init);
      };
      const url = await served();
      const next: Viewer = { kind: "signed-in", subject: "somebody else", roles };

      if (example !== undefined) await stored(url, example);

      at(page?.path ?? "/");

      const drawn = render(
        <Frame session={{ kind: "ready", viewer: EVERYBODY, fetch: send }} url={url} />,
      );

      await firstRow();

      const cache = await cacheOf({ url, fetch: send }, EVERYBODY);

      shut.abort();
      drawn.rerender(<Frame session={{ kind: "ready", viewer: next, fetch: send }} url={url} />);

      // Nothing of the first person's, on the page or in what was theirs,
      // before the routes have said a word about the second.
      await waitFor(() => expect(heldBack).toHaveBeenCalled());
      expect(screen.queryAllByRole("button", { name: /^View / })).toEqual([]);
      expect(cache.getQueryCache().getAll()).toEqual([]);
      expect(await cacheOf({ url, fetch: send }, next)).not.toBe(cache);

      opened.abort();
      // And the second person's own, once the routes answer them.
      expect((await firstRow()).length).toBeGreaterThan(0);
    });

    it.runIf(authentication !== undefined)(
      "is dropped when the routes stop knowing who is asking, though a page is still drawn",
      async () => {
        // Who the service takes the caller for, until it is told to stop.
        const revoked = new AbortController();
        const url = await served((header) =>
          revoked.signal.aborted ? Promise.resolve({ kind: "anonymous" }) : everyRole(header),
        );
        const send = sending();
        const address = example === undefined ? "" : await stored(url, example);

        at(page?.path ?? "/");
        // A session that stays as it is whatever the routes answer: an app
        // that goes on drawing. The app's own stops (`src/web/session.ts`),
        // and what is held must not wait for that.
        render(<Frame session={{ kind: "ready", viewer: EVERYBODY, fetch: send }} url={url} />);
        await firstRow();

        const cache = await cacheOf({ url, fetch: send }, EVERYBODY);

        expect(theirs(cache).length).toBeGreaterThan(0);

        revoked.abort();
        // To the record's own page: the list is left held, with nothing reading it.
        at(address);
        act(() => {
          window.dispatchEvent(new PopStateEvent("popstate"));
        });

        // The page says what it was answered, and nothing held is anybody's.
        expect(await screen.findByRole("alert")).toBeDefined();
        await waitFor(() => expect(theirs(cache)).toEqual([]));
        // Still the app, with its pages: nothing here signed anybody out.
        expect(screen.getAllByRole("tab").length).toBeGreaterThan(0);
      },
    );
  },
);

// A project is created with routes that are open. These are for the day it
// starts asking who is calling (`"auth"` in formation.config.json): nothing
// here changes, and they begin to run.
describe.runIf(authentication !== undefined)(
  "the app, in front of routes that ask who is calling",
  () => {
    it("shows somebody nobody knows only the pages open to anyone, and tells them of the rest", async () => {
      const nobody: Viewer = { kind: "anonymous" };
      const withheld = pages.filter((page) => !page.shownTo(nobody));

      at(withheld[0]?.path ?? "/");
      render(<Frame session={session(nobody)} url={await served()} />);

      expect(generatedAmong(screen.queryAllByRole("tab"), pages)).toEqual(
        pages.filter((page) => page.shownTo(nobody)).map((page) => page.title),
      );
      expect(
        withheld.length === 0 ||
          screen.queryByText("You are not permitted to see this page.") !== null,
      ).toBe(true);
    });

    it("says so, in place of everything else, exactly when it has no way to sign anyone in", () => {
      render(<App />);

      // `SIGNS_IN` is `src/web/session.ts`'s own account of itself. An app
      // that signs nobody in, here, could only draw pages that answer 401.
      expect(screen.queryByText("This app cannot sign anyone in") !== null).toBe(!SIGNS_IN);
      expect(screen.queryAllByRole("tab")).toEqual([]);
    });
  },
);
