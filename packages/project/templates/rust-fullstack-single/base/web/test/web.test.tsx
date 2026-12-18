// @vitest-environment jsdom
import { File as NodeFile } from "node:buffer";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { App, Frame } from "../src/web/App";
import { mount } from "../src/web/mount";
import { authentication, pages } from "../src/web/pages";
import type { AppPage, Viewer } from "../src/web/pages";
import { SIGNS_IN } from "../src/web/session";
import type { Session } from "../src/web/session";

import { exampleOf, examplesHeld, examplesListed, served } from "./service";
import type { Served } from "./service";

// The web app as a whole, drawn the way a browser draws it and asking the
// project's real service: the program cargo built, started in memory on a
// port of its own for each test (`./service.ts`, which says why it is the
// real one, and that it has to have been built: `cargo build`, one folder up).
//
// These cases ask the project what it is (`pages`, and each resource's own
// example) instead of assuming it is as it was created, so they keep passing
// as resources are added. What one page *means* is yours to test beside these.
//
// Who they call the service as is `./caller.ts`'s to say, and the service is
// started knowing them (`served`): nobody in particular where the project's
// routes are open, and where it asks who is calling, somebody who holds every
// role its rules name. So what these are about is the app, and not who was
// let in.

/**
 * The app's session for whoever the service was started to know, sending
 * each request as them. Or for another viewer, drawn over the same service:
 * what the app shows somebody is the app's to decide, whatever the service
 * would then answer them.
 */
const session = (service: Served, viewer: Viewer = service.viewer): Session => ({
  kind: "ready",
  viewer,
  fetch: service.fetch,
});

/** The browser at a path of the app, as if it had been opened there. */
const at = (path: string): void => window.history.pushState(null, "", path);

afterEach(() => {
  cleanup();
  at("/");
});

/** A page whose resource has an example to write, and that example's body. */
type Written = Readonly<{ page: AppPage; create: unknown }>;

/**
 * Every page whose resource has an example. A page is at its resource's own
 * path (`/tasks`), which is what `./service.ts` finds the example by. It is
 * not the name of the resource's folder on the service's side, wherever the
 * path is more than one word: `/purchase-orders` is `purchase_orders` there.
 */
const exampled: readonly Written[] = pages.flatMap((page) => {
  const example = exampleOf(page.path.slice(1));

  return example.kind === "found" ? [{ page, create: example.create }] : [];
});

/**
 * One record, stored in the first of `among` whose resource takes a create.
 * Answers with its page and its address, which is the same in the app as in
 * the service, or with nothing where the project has no such resource.
 *
 * Whether a resource takes a create is asked of the service, by trying: one
 * that does not has no such route, and says so (405). Anything else but a
 * record made is a failure and is not passed over: an example the service
 * refuses is an example that is wrong.
 */
const stored = (
  service: Served,
  among: readonly Written[],
): Promise<Readonly<{ page: AppPage; address: string }> | undefined> =>
  among.reduce<Promise<Readonly<{ page: AppPage; address: string }> | undefined>>(
    async (earlier, { page, create }) => {
      const found = await earlier;

      if (found !== undefined) return found;

      const created = await service.fetch(`${service.url}${page.path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(create),
      });

      if (created.status === 405) return undefined;

      expect(created.status).toBe(201);

      return { page, address: created.headers.get("location") ?? "" };
    },
    Promise.resolve(undefined),
  );

/** The pages of those that have a page for one of their records, too. */
const recorded = exampled.filter(({ page }) => page.record !== undefined);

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
 * A file of the records a service holds at a path, made the way a person
 * would make one: its list, as the service writes it, with the columns it
 * writes itself (a key it mints, the moments it stamps) taken out. Which
 * those are, the service says: a file that names them is refused with them,
 * at row 1, and a file that is that row alone stores nothing.
 */
const fileOf = async (service: Served, path: string): Promise<string> => {
  const listed = await service.fetch(`${service.url}${path}`, {
    headers: { accept: "text/csv" },
  });
  const [header = [], ...rows] = csvRows((await listed.text()).replace(/^\uFEFF/, ""));
  const probe = await service.fetch(`${service.url}${path}`, {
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

describe("the app", () => {
  it("reads the example of every resource that has one", () => {
    // `./service.ts` reads each from the text of a generated file. One it
    // can no longer read is said here, and not taken for a resource that has
    // none: every case below that needs a record would then pass over it.
    expect(
      pages.flatMap((page) => {
        const example = exampleOf(page.path.slice(1));

        return example.kind === "unread" ? [example.why] : [];
      }),
    ).toEqual([]);
    // Every resource the service names an example for, and the app has a
    // page of, was handed that example. One that was not is a page looked
    // for under another name than its folder's (`/purchase-orders` is
    // `purchase_orders` there), and every case below would pass over it
    // without a word while the resources beside it were tried.
    expect(
      examplesListed()
        .filter(({ path }) => pages.some((page) => page.path === `/${path}`))
        .filter(({ path }) => !exampled.some(({ page }) => page.path === `/${path}`))
        .map(
          ({ path, file }) =>
            `The page at /${path} was handed no example, and the service has one for it in ${file}. See \`exampleOf\` in test/service.ts.`,
        ),
    ).toEqual([]);
    // And the reading is held to the files themselves, counted another way.
    // The service's side holds this many examples, and the app has pages:
    // with not one page matched to an example, nothing below writes a
    // record, every case that needs one is skipped, and the run passes
    // having tried no resource at all. That is a page looked for under the
    // wrong name, or a list this can no longer read, and it fails here.
    const held = examplesHeld();

    expect(
      pages.length > 0 && held.length > 0 && exampled.length === 0
        ? `No page of the app was matched to an example, and the service has ${held.length}: ${held.join(", ")}. The pages are at ${pages.map((page) => page.path).join(", ")}. See \`exampleOf\` in test/service.ts.`
        : "some page has an example, or there are none to have",
    ).toBe("some page has an example, or there are none to have");
  });

  it("has every page in its navigation, under the name the page goes by", async () => {
    const service = await served();

    render(<Frame session={session(service)} url={service.url} />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(
      pages.map((page) => page.title),
    );
  });

  it.skipIf(pages.length === 0)("opens on its first page", async () => {
    const service = await served();

    render(<Frame session={session(service)} url={service.url} />);

    expect(
      await screen.findByRole("heading", { level: 1, name: pages[0]?.title ?? "" }),
    ).toBeDefined();
  });

  it.skipIf(exampled.length === 0)(
    "draws a page at its own path, filled with what the service holds",
    async ({ skip }) => {
      const service = await served();
      const record = await stored(service, exampled);

      // No resource that has a page takes a create: nothing to fill one with.
      if (record === undefined) return skip();

      at(record.page.path);
      render(<Frame session={session(service)} url={service.url} />);

      // The page's own line about where the rows in view are in the list.
      await waitFor(() => expect(screen.getByRole("status").textContent).toBe("1 to 1 of 1"));
    },
  );

  it.skipIf(exampled.length === 0)(
    "takes in a file of records through the page's own Import, and shows them in the list",
    async ({ skip }) => {
      // The file is made from a service that holds a record, and taken in by
      // one that holds none.
      const holding = await served();
      const record = await stored(holding, exampled);

      // No resource that has a page takes a create: nothing to make one of.
      if (record === undefined) return skip();

      const file = await fileOf(holding, record.page.path);
      const service = await served();

      at(record.page.path);
      render(<Frame session={session(service)} url={service.url} />);
      await screen.findByRole("button", { name: "Import" });
      // What the browser's picker hands the page once a file is picked in it.
      fireEvent.change(screen.getByLabelText("Import a file", { selector: "input" }), {
        target: { files: [new NodeFile([file], `${record.page.path.slice(1)}.csv`)] },
      });

      // Said as a notice and not as a problem, and the list asked for again.
      expect(await screen.findByText(/^Stored 1 /)).toBeDefined();
      await waitFor(() => expect(rangeShown()).toBe("1 to 1 of 1"));
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it.skipIf(exampled.length === 0)(
    "draws every page whose resource has an example, each filled with a record of its own",
    async () => {
      const service = await served();

      // One after another, against the one service: each resource's own
      // example written to it, and its own page drawn with that record in
      // it. The case above stops at the first resource that takes a create.
      // This is what covers one that was added yesterday, and it is where a
      // schema's example and the page made from the same schema are held to
      // each other for every resource there is.
      await exampled.reduce(async (earlier, written) => {
        await earlier;

        // A resource that takes no create has nothing to fill its page with.
        if ((await stored(service, [written])) === undefined) return;

        cleanup();
        at(written.page.path);
        render(<Frame session={session(service)} url={service.url} />);

        await waitFor(() => expect(screen.getByRole("status").textContent).toBe("1 to 1 of 1"));
      }, Promise.resolve());
    },
  );

  it.skipIf(pages.length < 2)("goes to another page when its name is pressed", async () => {
    const service = await served();

    render(<Frame session={session(service)} url={service.url} />);

    const second = pages[1];

    fireEvent.click(screen.getByRole("tab", { name: second?.title ?? "" }));

    expect(window.location.pathname).toBe(second?.path);
    expect(
      await screen.findByRole("heading", { level: 1, name: second?.title ?? "" }),
    ).toBeDefined();
  });

  it.skipIf(recorded.length === 0)(
    "draws one record at an address of its own, under its list's name, with a way back",
    async ({ skip }) => {
      const service = await served();
      const record = await stored(service, recorded);

      if (record === undefined) return skip();

      at(record.address);
      render(<Frame session={session(service)} url={service.url} />);

      // It says it is waiting until the record has arrived, and then draws it
      // with nothing to say about a problem.
      await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe(record.page.title);

      const back = screen.getByRole("link", { name: record.page.title });

      expect(back.getAttribute("href")).toBe(record.page.path);

      fireEvent.click(back);

      expect(window.location.pathname).toBe(record.page.path);
      expect(
        await screen.findByRole("heading", { level: 1, name: record.page.title }),
      ).toBeDefined();
    },
  );

  it.skipIf(recorded.length === 0)(
    "goes from a row to its record's address when View is pressed",
    async ({ skip }) => {
      const service = await served();
      const record = await stored(service, recorded);

      if (record === undefined) return skip();

      at(record.page.path);
      render(<Frame session={session(service)} url={service.url} />);
      // A row's button is named for its record: "View" and then the key.
      fireEvent.click(await screen.findByRole("button", { name: /^View / }));

      expect(window.location.pathname).toBe(record.address);
      // The list is gone and the record's page is what is drawn: a link back,
      // which a list has none of.
      expect(await screen.findByRole("link", { name: record.page.title })).toBeDefined();
    },
  );

  it.skipIf(recorded.length === 0)(
    "says so at an address that has no record, and at one that is deeper than any page",
    async () => {
      const service = await served();
      const page = recorded[0]?.page;

      at(`${page?.path ?? ""}/no-such-record-anywhere`);
      render(<Frame session={session(service)} url={service.url} />);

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
    const service = await served();

    render(<Frame session={session(service)} url={service.url} />);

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

// For a project whose config asks who is calling (`"auth"` in
// formation.config.json): in one whose routes are open these do not run.
//
// Such a project's service is the real one here too. It does not start until
// it is told how to find out who is calling, nor answer a caller it cannot
// name, and what it is started with, and who these tests call it as, is
// `./caller.ts`'s to say. The one a project is created with says it for the
// way that project asks and for no other: change `"auth"` in the config, and
// that file is the one to change with it.
describe.runIf(authentication !== undefined)(
  "the app, in front of routes that ask who is calling",
  () => {
    it("shows somebody nobody knows only the pages open to anyone, and tells them of the rest", async () => {
      const service = await served();
      const nobody: Viewer = { kind: "anonymous" };
      const withheld = pages.filter((page) => !page.shownTo(nobody));

      at(withheld[0]?.path ?? "/");
      render(<Frame session={session(service, nobody)} url={service.url} />);

      expect(screen.queryAllByRole("tab").map((tab) => tab.textContent)).toEqual(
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
