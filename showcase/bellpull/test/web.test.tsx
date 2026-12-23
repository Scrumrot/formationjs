// @vitest-environment jsdom
import { File as NodeFile } from "node:buffer";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { Identify, ResourceExample } from "../src/app";
import { authentication, createApp, examples, memoryRepositories, roles } from "../src/app";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";
import { App, Frame } from "../src/web/App";
import { mount } from "../src/web/mount";
import { pages } from "../src/web/pages";
import type { Viewer } from "../src/web/pages";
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

/** The project's service, listening, for as long as one test runs. Answers with where. */
const served = async (): Promise<string> => {
  const listening = await listen(
    createApp(
      memoryRepositories(),
      undefined,
      authentication === undefined ? undefined : everyRole,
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

/** The first of those whose page has a page for one of its records, too. */
const recorded = pages.flatMap((page) => {
  const example = examples.find(
    (candidate) =>
      `/${candidate.resource}` === page.path && candidate.operations.includes("create"),
  );

  return example === undefined || page.record === undefined ? [] : [{ page, example }];
})[0];

/** The first page after Threads, which are found under Records and not by a tab each. */
const listed = pages[1];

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

describe("the app", () => {
  it("has Inbox, Threads and Records in its navigation, and every other page under Records", async () => {
    at("/records");
    render(<Frame session={session()} url={await served()} />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Inbox",
      "Threads",
      "Records",
    ]);
    expect(
      within(screen.getByRole("main"))
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(pages.filter((page) => page.path !== "/threads").map((page) => page.path));
  });

  it("opens on what is waiting", async () => {
    render(<Frame session={session()} url={await served()} />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Nobody is waiting for you." }),
    ).toBeDefined();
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

  it.skipIf(writable === undefined)(
    "takes in a file of records through the page's own Import, and shows them in the list",
    async () => {
      const url = await served();
      const { page, example } = writable ?? { page: undefined, example: undefined };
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

    fireEvent.click(screen.getByRole("tab", { name: "Records" }));
    fireEvent.click(await screen.findByRole("link", { name: listed?.title ?? "" }));

    expect(window.location.pathname).toBe(listed?.path);
    expect(
      await screen.findByRole("heading", { level: 1, name: listed?.title ?? "" }),
    ).toBeDefined();
    // A page with no tab of its own is under the one it was found by.
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Records");
  });

  it.skipIf(recorded === undefined)(
    "draws a thread at an address of its own, in the inbox, with a way back to it",
    async () => {
      const url = await served();
      const { page, example } = recorded ?? { page: undefined, example: undefined };
      const address = example === undefined ? "" : await stored(url, example);

      at(address);
      render(<Frame session={session()} url={url} />);

      // It says it is waiting until the record has arrived, and then draws it
      // with nothing to say about a problem.
      await waitFor(() => expect(screen.queryByText(/^Loading/)).toBeNull());
      expect(screen.queryByRole("alert")).toBeNull();
      expect(page?.path).toBe("/threads");
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Inbox");

      const back = screen.getByRole("link", { name: "Back to waiting" });

      expect(back.getAttribute("href")).toBe("/");

      fireEvent.click(back);

      expect(window.location.pathname).toBe("/");
      expect(
        await screen.findByRole("heading", { level: 1, name: "Nobody is waiting for you." }),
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
      expect(await screen.findByRole("link", { name: "Back to waiting" })).toBeDefined();
    },
  );

  it.skipIf(listed === undefined)(
    "says so at an address that has no record, and at one that is deeper than any page",
    async () => {
      const url = await served();
      // Not a thread, which has a page of this app's own: `inbox.test.tsx`.
      const page = listed;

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

      expect(screen.queryAllByRole("tab").map((tab) => tab.textContent)).toEqual(
        // All, or none: every page of this app asks for a sign-in.
        pages.some((page) => page.shownTo(nobody)) ? ["Inbox", "Threads", "Records"] : [],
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
