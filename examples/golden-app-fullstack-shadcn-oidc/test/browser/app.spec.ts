import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

import { pages } from "../../src/web/pages";
import { resources } from "../../src/web/resource-map";
import type { Body, Typed } from "./form";
import {
  LEFT_OUT,
  fillForm,
  inTurn,
  namesOf,
  pickedOver,
  schemaOf,
  typedIn,
  wordsOf,
} from "./form";
import { buttonsInSight, isBare, lightness, looksRight } from "./look";
import { configured, detailsOf, underOf } from "./project";
// All that is published, beside the names below: `moves` is there only
// where a schema says which words a record's state may go between.
import * as published from "./published";
import { examples, linked, listable, resources as mounted } from "./published";
import { emptied, ready } from "./records";
import { opens, test } from "./session";

// Every resource that has a page, gone through as somebody at a browser would:
// open the list, make a record, read it, move it along, change it, remove it,
// and be told what is wrong with a value that is not allowed. Nothing here
// names a resource. The pages, what a record is made of and which values are
// refused are all what the app publishes of itself, so a resource you add is
// gone through too. What yours *means* is a test to write beside these.
//
// A form that is handed a field ("given" under "layout", in
// formation.config.json) is a form for a screen of your own, which knows what
// to hand it, and the resource's own page has no New button. A record of such
// a resource is then made by the service, what can be done with it on its page
// is done, and what only that button starts is passed over, by name.
//
// A record's page may list the records that point at it ("under", in "layout").
// There the list does know the record, and one is made in it with New. Or it draws them
// as a stream ("as": "stream"), and one is made with the form that is open under it.
//
// What is looked for on a page is what that page draws, and the config says
// what that is. A record's page that is told which fields to show ("details",
// under "layout") is asked for the text of those and of no other, and for the
// word of its state only where the state is one of them. One kind of field is
// not looked for by what was typed: one that points at another record, which
// is there by what that one is called. A record is moved along only where its
// page has the buttons: where the resource can be updated, since a move is a
// change to it.
//
// Each test runs in light, in dark and at a phone's width (`projects`, in
// `playwright.config.ts`), and every page it stops at is measured
// (`look.ts`).

type Stated = Readonly<{
  resource: string;
  field: string;
  start: string;
  follows: readonly Readonly<{ from: string; to: readonly string[] }>[];
}>;

const stating: readonly Stated[] =
  (published as Readonly<{ moves?: readonly Stated[] }>).moves ?? [];

/** Each page, with the example of what it lists, where that can be made at all. */
const paged = pages.map((page) => {
  const example = [...examples, ...linked].find(({ resource }) => `/${resource}` === page.path);

  return {
    page,
    example: example?.operations.includes("create") === true ? example : undefined,
    stated: stating.find(({ resource }) => `/${resource}` === page.path),
  };
});

/** What a form is given and a person does not type: the state a record starts in, which only a move changes, and on an existing record its key. */
const typed = (body: Body, without: readonly (string | undefined)[]): Body =>
  Object.fromEntries(Object.entries(body).filter(([field]) => !without.includes(field)));

/** A moment is typed to the minute and on this machine's clock, so the one that comes back is not the example's letter for letter. */
const MOMENT = /^\d{4}-\d{2}-\d{2}T/;

/**
 * What an answer has to hold of a body that was typed in: all of it, but a
 * moment as any value at all, and nothing for a field the example leaves
 * empty. Without this a control that takes a value and sends none is a record
 * made, and a test that passes: only text was ever read back off the page.
 */
const kept = (value: unknown): unknown =>
  typeof value === "string" && MOMENT.test(value)
    ? expect.anything()
    : Array.isArray(value)
      ? value.map(kept)
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([, held]) => held !== null && held !== undefined)
              .map(([part, held]) => [part, kept(held)]),
          )
        : value;

/** Whether the list at a path is one its page follows ("follow", in formation.config.json). */
const isFollowed = (path: string): boolean =>
  Object.values<Readonly<{ path: string; followed: boolean }>>(resources).some(
    (resource) => resource.path === path && resource.followed,
  );

/** What a record's page says of itself, and not what a list drawn under it says ("under", in formation.config.json). */
const saidBy = (page: Page): Locator =>
  page.getByRole("main").getByRole("status").and(page.locator(":not(section *)"));

/** The fields the form of the resource at a path is handed, and has no control for. */
const handedAt = (path: string): readonly string[] =>
  Object.values<Readonly<{ path: string; given: readonly string[] }>>(resources).find(
    (resource) => resource.path === path,
  )?.given ?? [];

/** Text as a pattern that finds that text. */
const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** What the service answers a write with, once `act` has made the page send one. */
const answerTo = async (
  page: Page,
  resource: string,
  methods: readonly string[],
  act: () => Promise<void>,
): Promise<Readonly<{ status: number; body: Body }>> => {
  const [response] = await Promise.all([
    page.waitForResponse(
      (answer) =>
        methods.includes(answer.request().method()) &&
        new RegExp(`/${resource}(/[^/]+)?$`).test(new URL(answer.url()).pathname),
      // Said as this, and not as a test that ran out of time.
      { timeout: 10_000 },
    ),
    act(),
  ]);

  return { status: response.status(), body: (await response.json()) as Body };
};

/**
 * Opens a page, as whoever this run goes through the app as (`session.ts`),
 * and waits until it has what it asked the service for. The
 * heading is drawn while that is on its way and when it failed alike, so by
 * itself it says nothing: a page that could not reach the service would be
 * measured as an empty list.
 */
const opened = async (page: Page, path: string): Promise<void> => {
  const resource = path.slice(1);
  const main = page.getByRole("main");
  const [answer] = await Promise.all([
    // Asked for by name, and not waited for as a quiet moment on the wire: a
    // page that keeps asking has none.
    (listable as readonly string[]).includes(resource)
      ? page.waitForResponse(
          (one) =>
            one.request().method() === "GET" &&
            // Under `/api`, where the pages ask. The page itself is at the
            // resource's own name, and is answered before it has asked.
            new URL(one.url()).pathname === `/api/${resource}`,
          { timeout: 10_000 },
        )
      : undefined,
    opens(page, path),
  ]);

  expect(answer?.status() ?? 200, `${path}: what its list was answered with`).toBe(200);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // What the generated pages say while they wait. Yours may say something
  // else, and then this line waits for nothing.
  await expect(main.getByText(/^Loading\b/)).toHaveCount(0);
  await expect(main.getByRole("alert"), `${path}: something went wrong opening it`).toHaveCount(0);
};

test.beforeEach(({ service }) => emptied(service));

test("draws the page light or dark, as the browser asks", async ({ page, colorScheme }) => {
  const { web } = configured<Readonly<{ web?: Readonly<{ theme?: unknown }> }>>();

  // Then the app's theme is somebody's own, and so is what it follows.
  test.skip(web?.theme === undefined, "formation.config.json states no theme");

  await opens(page, "/");

  // Without this, a run whose app stayed light would measure light twice and
  // say that dark can be read.
  await (colorScheme === "dark"
    ? expect.poll(() => lightness(page)).toBeLessThan(80)
    : expect.poll(() => lightness(page)).toBeGreaterThan(200));
});

test("has its styles", async ({ page }) => {
  await opens(page, "/");
  await expect(page.getByRole("main")).toContainText(/\S/);
  // The app is on the page by now, and what styles it came before it or with it.
  expect(await isBare(page), "the page is drawn as a browser draws one with no styles").toBe(false);
});

test("says so at an address that is no page", async ({ page }) => {
  test.skip(pages.length === 0, "the app has no page at all, and says that instead");

  await opens(page, "/no-such-page-as-this");

  const main = page.getByRole("main");

  await expect(main).toContainText("There is no page at /no-such-page-as-this.");
  // And nothing of a page that there is: no title of one, and no list.
  await expect(main.getByRole("heading").or(main.getByRole("table"))).toHaveCount(0);
  await looksRight(page, "an address that is no page");
});

paged.forEach(({ page: { path, title, record }, example, stated }) => {
  test.describe(title, () => {
    test("opens its list", async ({ page }) => {
      await opened(page, path);
      await looksRight(page, `${path}, empty`);

      // Where its list has more controls than a row holds, the last of them
      // are folded away behind a button, and are looked at drawn as well.
      const more = page
        .getByRole("main")
        .getByRole("search")
        .getByRole("button", { name: "More filters", exact: true });

      if ((await more.count()) === 0) return;

      await more.click();
      await expect(more).toHaveCount(0);

      const folded = page.getByRole("main").getByRole("group", { name: "More filters" });

      await expect(folded.locator("input").first()).toBeVisible();
      await expect(
        page.getByRole("main").getByRole("button", { name: "Fewer filters", exact: true }),
      ).toHaveAttribute("aria-expanded", "true");
      // Off the button that was pressed: see the same below.
      await page.mouse.move(0, 0);
      await looksRight(page, `${path}, every control over its list drawn`);
    });

    if (example === undefined) {
      test.skip("makes, changes and removes a record: the service publishes no example to make one from", () => {});
      return;
    }

    const { resource, key, operations } = example;
    // The fields that hold the key of another record.
    const pointing = (linked.find((one) => one.resource === resource)?.needs ?? []).map(
      ({ field }) => field,
    );
    // A record that is picked is the first there is to pick, which is the one
    // made for it only where no two fields pick from the same list. And what
    // a form draws no control for is left as the form has it.
    const unheld = [
      ...pointing,
      ...LEFT_OUT.flatMap((left) =>
        left.startsWith(`${resource}.`) ? [left.slice(resource.length + 1)] : [],
      ),
    ];
    // A record whose key is in its example can be made once, and again only
    // when it has been removed.
    const once = key in (example.bodies.create as Body) && !operations.includes("delete");
    const handed = handedAt(path);
    // A state is handed too, by the page itself, which knows the word a record
    // starts as: with nothing else handed the page has its New button.
    const others = handed.filter((field) => field !== stated?.field);
    const hasNew = others.length === 0;
    // The fields a record's own page shows, where the config chooses them.
    // What was typed for any other is stored, and is held to what the service
    // answered: it is on no page to be read back from.
    const shown = detailsOf(resource, mounted);
    const drawn = (field: string): boolean => shown === undefined || shown.includes(field);

    if (!hasNew) {
      test.skip(`makes a record with New: its page has no such button, since its form is handed ${others.join(", ")} ("given", in formation.config.json)`, () => {});
    }

    const goesThrough = hasNew
      ? "makes a record, reads it, changes it and removes it"
      : "reads a record the service made, changes it and removes it";

    test(goesThrough, async ({ page, service }, info) => {
      test.skip(
        once && info.project.name !== info.config.projects[0]?.name,
        "its example can be made once, and no record of it can be removed",
      );

      const bodies = await ready(service, example);
      const main = page.getByRole("main");
      const dialog = page.getByRole("dialog");

      /** One made by the service, and there when the page is opened. */
      const madeElsewhere = async () => {
        const stored = await service.ask("POST", resource, bodies.create);

        expect(stored.status, "a record made by the service").toBe(201);
        await opened(page, path);

        return { id: String(stored.body[key]), words: wordsOf(bodies.create) };
      };

      const madeHere = async () => {
        await opened(page, path);
        await main.getByRole("button", { name: /^new\b/i }).click();
        await expect(dialog).toBeVisible();
        await looksRight(page, `${path}, its form`);

        const asked = typed(bodies.create, [stated?.field]);
        const words = await fillForm(page, dialog, resource, asked);
        await looksRight(page, `${path}, its form filled in`);

        const answer = await answerTo(page, resource, ["POST"], () =>
          dialog.getByRole("button", { name: /^create$/i }).click(),
        );

        expect(answer, "what the service made of what was typed").toMatchObject({
          status: 201,
          body: kept(typed(asked, unheld)),
        });

        return { id: String(answer.body[key]), words };
      };

      const { id, words } = await (hasNew
        ? test.step("makes one", madeHere)
        : test.step("finds one the service made", madeElsewhere));

      /** The buttons of the record's row are called for it: "Edit 42". */
      const button = (verb: string) =>
        main.getByRole("button", { name: `${verb} ${id}`, exact: true });

      /**
       * The record's row, by the buttons that are called for it. Its key need
       * not be a column.
       */
      const row = main
        .getByRole("row")
        .filter({ has: page.getByRole("button", { name: new RegExp(` ${escaped(id)}$`) }) });

      /** Opens the record from its row, and holds what is shown to what was typed for the fields it shows. */
      const reads = async (typedWords: readonly Typed[]): Promise<void> => {
        await button("View").click();

        // On a page of its own, or over the list where the app has none.
        const opened = record === undefined ? dialog : main;

        if (record !== undefined) {
          await expect(page).toHaveURL(new RegExp(`${path}/[^/]+$`));
        }

        // Something of the record, whatever it is made of: a value beside its
        // name, or an item where the page is told to show a list and no more.
        // One with no text in it has no word to look for, and the page says
        // "Loading" and "not there any more" under the same address.
        await expect(
          opened.getByRole("definition").or(opened.getByRole("listitem")).first(),
        ).toBeVisible();
        // A record that this one points at is there by what it is called, once
        // the page has asked, and no longer by its key.
        await Promise.all(
          typedWords
            .filter(({ field }) => drawn(field) && !pointing.includes(field))
            .map(({ word }) =>
              expect(opened.getByText(word, { exact: true }).first()).toBeVisible(),
            ),
        );
        // Off where View was, which on this page may be a button of a list under the
        // record: a kit tints one the pointer is over (see `measure`).
        await page.mouse.move(0, 0);
        await looksRight(page, `${path}, one record`);
      };

      const back = async (): Promise<void> =>
        record === undefined
          ? dialog.getByRole("button", { name: /^close$/i }).click()
          : main.getByRole("link", { name: title, exact: true }).click();

      await test.step("shows it in the list, without being loaded again", async () => {
        await expect(row).toBeVisible();
        await looksRight(page, `${path}, with a record`);
        await buttonsInSight(row, `${path}, with a record`);
      });

      if (operations.includes("read") || record === undefined) {
        await test.step("reads it", async () => {
          await reads(words);

          const to = stated?.follows.find(({ from }) => from === stated.start)?.to[0];

          // The service publishes the moves of a state whether or not a
          // record can be updated. The page has the buttons only where it can.
          if (
            record !== undefined &&
            stated !== undefined &&
            to !== undefined &&
            operations.includes("update")
          ) {
            await test.step(`moves it to ${to}`, async () => {
              const group = main.getByRole("group", { name: "Move to" });
              // The first the schema lists, which is the first there is a
              // button for. What it is called may be the schema's to say.
              const moved = (): Promise<Readonly<{ status: number; body: Body }>> =>
                answerTo(page, resource, ["PUT", "PATCH"], () =>
                  group.getByRole("button").first().click(),
                );

              // A page told to show other fields than the state has the
              // buttons and no word to read before and after: what the routes
              // answered and what the page says of it are all there is to ask.
              if (!drawn(stated.field)) {
                const answer = await moved();

                expect(answer).toMatchObject({ status: 200, body: { [stated.field]: to } });
                await expect(saidBy(page)).toContainText(/\S/);
                await looksRight(page, `${path}, one record moved`);
                return;
              }

              const said = schemaOf(bodies.create).properties?.[stated.field];
              const terms = await main.getByRole("term").allTextContents();
              const names = namesOf(stated.field, said).map((name) =>
                name.toLowerCase().replace(/\W/g, ""),
              );
              const place = terms.findIndex((term) =>
                names.includes(term.toLowerCase().replace(/\W/g, "")),
              );

              // The last of them is what "the one at -1" would be.
              expect(
                place,
                `the record's page says its ${names.map((name) => `"${name}"`).join(" or ")}`,
              ).toBeGreaterThanOrEqual(0);

              const word = main.getByRole("definition").nth(place);
              const before = await word.innerText();
              const answer = await moved();

              expect(answer).toMatchObject({ status: 200, body: { [stated.field]: to } });
              await expect(saidBy(page)).toContainText(/\S/);
              await expect(word).not.toHaveText(before);
              await looksRight(page, `${path}, one record moved`);
            });
          }

          await back();
        });
      }

      if (operations.includes("update")) {
        await test.step("changes it", async () => {
          await button("Edit").click();
          await expect(dialog).toBeVisible();

          const asked = typed(bodies.replace, [stated?.field, key, ...handed]);
          const changed = await fillForm(page, dialog, resource, asked);
          const answer = await answerTo(page, resource, ["PUT", "PATCH"], () =>
            dialog.getByRole("button", { name: /^save$/i }).click(),
          );

          expect(answer, "what the service made of the change").toMatchObject({
            status: 200,
            body: kept(typed(asked, unheld)),
          });
          await expect(dialog).toBeHidden();
          await reads(changed);
          await back();
        });
      }

      if (operations.includes("delete")) {
        await test.step("removes it", async () => {
          await button("Remove").click();
          await expect(dialog).toBeVisible();
          await looksRight(page, `${path}, asked about a removal`);
          await dialog.getByRole("button", { name: /^remove$/i }).click();
          await expect(dialog).toBeHidden();
          await expect(row).toHaveCount(0);
        });
      }
    });

    // Each field that points at a record of a list there is: the page's own list is
    // narrowed by it, to the records that point at the one that is picked.
    (linked.find((one) => one.resource === resource)?.needs ?? [])
      .filter(({ of }) => (listable as readonly string[]).includes(of))
      .forEach(({ field, of }) => {
        test(`narrows its list to one of ${of}, by ${field}`, async ({ page, service }) => {
          test.skip(
            LEFT_OUT.includes(`${resource}.${field}`),
            "it is said to be left out, in test/browser/form.ts",
          );
          test.skip(
            key in (example.bodies.create as Body),
            "its example can be made once, and this takes two",
          );

          // Two records, each pointing at one of its own.
          const one = (await ready(service, example)).create;
          const other = (await ready(service, example)).create;

          test.skip(one[field] === other[field], "there is one record to point at, and no two");

          const stored = [
            await service.ask("POST", resource, one),
            await service.ask("POST", resource, other),
          ];

          expect(stored.map(({ status }) => status)).toEqual([201, 201]);
          await opened(page, path);

          const main = page.getByRole("main");
          const rowOf = (id: unknown) =>
            main.getByRole("row").filter({
              has: page.getByRole("button", { name: new RegExp(` ${escaped(String(id))}$`) }),
            });
          const controls = main.getByRole("search");

          await inTurn(stored, async ({ body }) => {
            await expect(rowOf(body[key])).toBeVisible();
          });

          // The pick may be among the controls that are folded away, where the
          // list has more than a row of them: those are drawn first.
          const more = controls.getByRole("button", { name: /^More filters/ });

          if ((await more.count()) > 0) await more.click();

          const box = await pickedOver(controls, field, one);

          expect(box, `a control over the list that picks "${field}"`).toBeDefined();
          if (box === undefined) return;

          await box.click();
          await page.getByRole("option").first().waitFor();
          await looksRight(page, `${path}, picking what to narrow it to`);

          // Under its box, and not at the edge of the window or over another control:
          // where a list that floats is drawn is worked out as it opens, so nothing in
          // the page's own text says it. A kit may set the words in from the box's edge.
          const [boxAt, listAt] = await Promise.all([
            box.boundingBox(),
            page.getByRole("listbox").boundingBox(),
          ]);

          expect(
            Math.abs((listAt?.x ?? Infinity) - (boxAt?.x ?? 0)),
            "how far the list of what there is to pick stands aside of its box",
          ).toBeLessThan(20);
          await page.getByRole("option").first().click();

          const [asked] = await Promise.all([
            page.waitForRequest(
              (request) =>
                request.method() === "GET" &&
                new URL(request.url()).pathname === `/api/${resource}`,
              { timeout: 10_000 },
            ),
            controls.getByRole("button", { name: "Apply", exact: true }).click(),
          ]);
          // The two may be called the same, so which was picked is read off what was asked.
          const picked = new URL(asked.url()).searchParams.get(field);

          expect(picked, "the key the list is asked by").toMatch(/\S/);
          await inTurn(stored, async ({ body }) => {
            await expect(
              rowOf(body[key]),
              "only what points at the one that was picked is in the list",
            ).toHaveCount(String(body[field]) === picked ? 1 : 0);
          });
          // Off the button that was pressed: a kit tints one the pointer is over, and
          // that is no state a page is measured in (see `measure`).
          await page.mouse.move(0, 0);
          await looksRight(page, `${path}, narrowed to one of ${of}`);

          await controls.getByRole("button", { name: "Clear", exact: true }).click();
          await inTurn(stored, async ({ body }) => {
            await expect(rowOf(body[key])).toBeVisible();
          });
          await expect(box).toHaveValue("");
        });
      });

    // Each list drawn under a record, on its own page: of what points at that one
    // record and of nothing else, and what is made there points at it too.
    const drawnUnder = record === undefined ? [] : underOf(resource, mounted);

    drawnUnder.forEach(({ list, by, as }) => {
      if (as === "stream") return;

      const child = paged.find((one) => one.page.path === `/${list}`);
      const its = child?.example;

      if (child === undefined || its === undefined) {
        test.skip(`lists its ${list} under it: the service publishes no example to make one from`, () => {});
        return;
      }

      test(`lists its ${list} under it, and makes one there`, async ({ page, service }) => {
        test.skip(
          its.key in (its.bodies.create as Body),
          "its example can be made once, and this takes two",
        );

        // Two, each pointing at a record of its own. The second is the one that must
        // not be seen on the page of the first's.
        const one = (await ready(service, its)).create;
        const other = (await ready(service, its)).create;

        test.skip(one[by] === other[by], "there is one record to point at, and no two");

        const theirs = await service.ask("POST", list, other);

        expect(theirs.status, "a record that points at another one").toBe(201);

        const main = page.getByRole("main");
        const dialog = page.getByRole("dialog");
        const under = main.getByRole("region", { name: child.page.title, exact: true });
        const rowOf = (id: unknown) =>
          under.getByRole("row").filter({
            has: page.getByRole("button", { name: new RegExp(` ${escaped(String(id))}$`) }),
          });
        /** What the list's next request asks for, by the field that points here, once `act` has made it ask. */
        const askedBy = async (act: () => Promise<void>): Promise<string | null> => {
          const [request] = await Promise.all([
            page.waitForRequest(
              (sent) => sent.method() === "GET" && new URL(sent.url()).pathname === `/api/${list}`,
              { timeout: 10_000 },
            ),
            act(),
          ]);

          return new URL(request.url()).searchParams.get(by);
        };
        const opensOne = async (id: unknown): Promise<void> => {
          expect(
            await askedBy(() => opens(page, `${path}/${encodeURIComponent(String(id))}`)),
            "whose records the list under a record is asked for",
          ).toBe(String(id));
          await expect(under.getByText(/^Loading\b/)).toHaveCount(0);
          await expect(main.getByRole("alert")).toHaveCount(0);
        };

        await opensOne(one[by]);
        // Under the record's own heading, which is the page's one.
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(under.getByRole("heading", { level: 2 })).toHaveText(child.page.title);
        await expect(rowOf(theirs.body[its.key])).toHaveCount(0);
        await looksRight(page, `${path}, one record with its ${list} under it`);

        const state = child.stated?.field;
        const handedOthers = handedAt(child.page.path).filter(
          (field) => field !== state && field !== by,
        );

        // A form that is handed more than the record it is under is for a screen that
        // knows the rest: no New there either.
        if (handedOthers.length > 0) return;

        const made = await test.step("makes one there", async () => {
          await under.getByRole("button", { name: /^new\b/i }).click();
          await expect(dialog).toBeVisible();

          // A form that asks for the field has it filled in, and no other does ask.
          const box = await pickedOver(dialog, by, one);

          if (box !== undefined) {
            await expect(box, "the record it is under is filled in").toHaveValue(/\S/);
          }

          const asked = typed(one, [state, by]);

          await fillForm(page, dialog, list, asked);
          await looksRight(page, `${path}, the form of one of its ${list}`);

          const answer = await answerTo(page, list, ["POST"], () =>
            dialog.getByRole("button", { name: /^create$/i }).click(),
          );
          const others = (linked.find(({ resource: named }) => named === list)?.needs ?? []).map(
            ({ field }) => field,
          );
          const left = LEFT_OUT.flatMap((named) =>
            named.startsWith(`${list}.`) ? [named.slice(list.length + 1)] : [],
          );

          expect(answer, "what is made under a record points at it").toMatchObject({
            status: 201,
            body: { ...(kept(typed(asked, [...others, ...left])) as Body), [by]: one[by] },
          });
          await expect(dialog).toBeHidden();
          await expect(rowOf(answer.body[its.key])).toBeVisible();
          await expect(rowOf(theirs.body[its.key])).toHaveCount(0);
          // Off the button that was pressed, as after Apply above.
          await page.mouse.move(0, 0);
          await looksRight(page, `${path}, one record with one of its ${list}`);

          return answer.body[its.key];
        });

        const exporting = under.getByRole("button", { name: "Export", exact: true });

        if ((await exporting.count()) === 1) {
          expect(
            await askedBy(() => exporting.click()),
            "whose records the file of the list under a record is asked for",
          ).toBe(String(one[by]));
        }

        await test.step("and lists it under no other", async () => {
          await opensOne(other[by]);
          await expect(rowOf(theirs.body[its.key])).toBeVisible();
          await expect(rowOf(made)).toHaveCount(0);
        });
      });
    });

    // And each drawn there as a stream: there as it is stored, by whoever, in the order
    // it was, with nothing to press. What a page with no height cannot say is asked
    // here too: that whoever is reading is left where they are.
    drawnUnder.forEach(({ list, by, as }) => {
      if (as !== "stream") return;

      const child = paged.find((one) => one.page.path === `/${list}`);
      const its = child?.example;

      if (child === undefined || its === undefined) {
        test.skip(`shows its ${list} under it as they come: the service publishes no example to make one from`, () => {});
        return;
      }

      test(`shows its ${list} under it as they come`, async ({ page, service }) => {
        test.skip(
          its.key in (its.bodies.create as Body),
          "its example can be made once, and this takes more",
        );

        const one = (await ready(service, its)).create;
        const other = (await ready(service, its)).create;

        test.skip(one[by] === other[by], "there is one record to point at, and no two");

        /** By the service and not on the page, as somebody else's would be. */
        const stored = async (body: Body): Promise<void> => {
          expect((await service.ask("POST", list, body)).status, "one stored elsewhere").toBe(201);
        };
        const main = page.getByRole("main");
        const stream = main.getByRole("region", { name: child.page.title, exact: true });
        const log = stream.getByRole("log");
        // The records, and not the lists that one of them may hold.
        const items = log.locator(":scope > ul > li");
        const opensOne = async (): Promise<void> => {
          const [followed] = await Promise.all([
            page.waitForResponse(
              (answer) =>
                answer.request().headers()["accept"] === "text/event-stream" &&
                new URL(answer.url()).pathname === `/api/${list}`,
              { timeout: 10_000 },
            ),
            opens(page, `${path}/${encodeURIComponent(String(one[by]))}`),
          ]);

          expect(followed.status(), "following what points at the record").toBe(200);
          await expect(log).toBeVisible();
          await expect(log.getByText(/^Loading\b/)).toHaveCount(0);
          await expect(main.getByRole("alert")).toHaveCount(0);
        };

        await stored(other);
        await opensOne();
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        await expect(stream.getByRole("heading", { level: 2 })).toHaveText(child.page.title);
        await expect(items, "what points at another record is not in the stream").toHaveCount(0);
        await looksRight(page, `${path}, one record with no ${list} in its stream`);

        const state = child.stated?.field;
        const handedOthers = handedAt(child.page.path).filter(
          (field) => field !== state && field !== by,
        );

        // A form that is handed more than the record is for a screen that knows the rest,
        // and there is none under the stream.
        const sent =
          handedOthers.length > 0
            ? 0
            : await test.step("sends one from the form under it", async () => {
                const form = stream.getByRole("group", { name: /^New / });
                const asked = typed(one, [state, by]);
                const box = await pickedOver(form, by, one);

                if (box !== undefined) {
                  await expect(box, "the record it is under is filled in").toHaveValue(/\S/);
                }

                const words = await fillForm(page, form, list, asked);

                await looksRight(page, `${path}, the form under its ${list} filled in`);

                const answer = await answerTo(page, list, ["POST"], () =>
                  form.getByRole("button", { name: "Send", exact: true }).click(),
                );

                expect(answer, "what is sent under a record points at it").toMatchObject({
                  status: 201,
                  body: { [by]: one[by] },
                });
                await expect(items, "what was sent is in the stream, and once").toHaveCount(1);
                await inTurn(words, async ({ field }) => {
                  const typedOver = await typedIn(form, field, one);

                  if (typedOver !== undefined) {
                    await expect(typedOver, "the form is empty once it was sent").toHaveValue("");
                  }
                });

                if (box !== undefined) {
                  await expect(box, "and still has the record it is under").toHaveValue(/\S/);
                }

                // The button that was pressed is disabled while what it sent is on its
                // way, and a browser takes the keyboard off a disabled button and puts
                // it nowhere. The next one is typed here, and not from the top of the page.
                await expect(
                  form.locator(":focus"),
                  "the keyboard is in the form still, for the next one",
                ).toHaveCount(1);

                return 1;
              });

        await test.step("and one that somebody else stores, with no click", async () => {
          await stored(other);
          await stored(one);
          // The other record's was stored first, so it would be there by now.
          await expect(items, "one that is stored while the page is open is shown").toHaveCount(
            sent + 1,
            { timeout: 10_000 },
          );
          // Off the button that was pressed: a kit tints one the pointer is over.
          await page.mouse.move(0, 0);
          await looksRight(page, `${path}, one record with its ${list} in a stream`);
        });

        await test.step("and leaves whoever is reading where they are", async () => {
          // More than are asked for at a time, and more than its box is high.
          const more = Array.from({ length: 24 }, () => one);

          await inTurn(more, stored);
          await opensOne();

          const earlier = stream.getByRole("button", { name: /^Earlier / });
          /** How far what is in sight of the box is from its end. A box that does not scroll has none. */
          const fromTheEnd = (): Promise<number> =>
            log.evaluate((element) =>
              element.scrollHeight > element.clientHeight
                ? element.scrollHeight - element.clientHeight - element.scrollTop
                : Number.MAX_SAFE_INTEGER,
            );
          const total = sent + 1 + more.length;

          await expect(earlier).toBeVisible();
          await expect
            .poll(fromTheEnd, "the newest is in sight in its box when it is opened")
            .toBeLessThan(2);

          const held = await items.count();
          const topOf = (item: Locator): Promise<number> =>
            item.evaluate((element) => element.getBoundingClientRect().top);

          expect(held, "the newest of them, and not all there are").toBeLessThan(total);

          // At the head of what is there, where the button for more would be pressed.
          await log.evaluate((element) => element.scrollTo({ top: 0 }));
          await earlier.scrollIntoViewIfNeeded();

          const boxTop = await topOf(log);
          const before = (await topOf(items.first())) - boxTop;

          await earlier.click();
          await expect(items, "and the ones before them, once they are asked for").toHaveCount(
            total,
          );
          await expect(earlier).toHaveCount(0);

          // In its box, since the button over the box is gone.
          const where = async (item: Locator): Promise<number> =>
            (await topOf(item)) - (await topOf(log)) - before;

          expect(
            Math.abs(await where(items.nth(total - held))),
            "what was being read stands where it did",
          ).toBeLessThan(2);
          await looksRight(page, `${path}, one record with many ${list} in a stream`);

          await stored(one);
          await expect(items).toHaveCount(total + 1, { timeout: 10_000 });
          expect(
            Math.abs(await where(items.nth(total - held))),
            "a new one does not pull down whoever has scrolled up",
          ).toBeLessThan(2);

          await log.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
          await stored(one);
          await expect(items).toHaveCount(total + 2, { timeout: 10_000 });
          await expect
            .poll(fromTheEnd, "a new one is in sight of whoever is at the end")
            .toBeLessThan(2);
        });
      });
    });

    if (isFollowed(path)) {
      test("says when somebody else stores a record, and shows it when it is told to", async ({
        page,
        service,
      }, info) => {
        test.skip(
          once && info.project.name !== info.config.projects[0]?.name,
          "its example can be made once, and no record of it can be removed",
        );

        const bodies = await ready(service, example);
        const main = page.getByRole("main");
        const line = main.locator('[aria-live="polite"]').filter({ hasText: /^1 new$/ });
        const [followed] = await Promise.all([
          page.waitForResponse(
            (one) =>
              one.request().headers()["accept"] === "text/event-stream" &&
              new URL(one.url()).pathname === `/api/${resource}`,
            { timeout: 10_000 },
          ),
          opened(page, path),
        ]);

        expect(followed.status(), "following the list").toBe(200);
        await expect(line).toHaveCount(0);

        // By the service and not on the page, as somebody else's would be.
        const stored = await service.ask("POST", resource, bodies.create);

        expect(stored.status, "a record stored by somebody else").toBe(201);

        const row = main.getByRole("row").filter({
          has: page.getByRole("button", {
            name: new RegExp(` ${escaped(String(stored.body[key]))}$`),
          }),
        });

        await expect(line, "what somebody else stored is said to be new").toBeVisible({
          timeout: 10_000,
        });
        // Said, and not put under the pointer of whoever is reading the list.
        await expect(row).toHaveCount(0);
        await looksRight(page, `${path}, with one that is new`);

        await main.getByRole("button", { name: "Refresh", exact: true }).click();
        await expect(row).toBeVisible();
        await expect(line).toHaveCount(0);

        // And one that somebody else changes, where the page asks to be told of those:
        // it does of a list whose records say when they were last changed.
        if (
          !operations.includes("update") ||
          !new URL(followed.url()).searchParams.has("changes")
        ) {
          return;
        }

        const changed = await service.ask(
          "PUT",
          `${resource}/${encodeURIComponent(String(stored.body[key]))}`,
          bodies.create,
        );
        const told = main.locator('[aria-live="polite"]').filter({ hasText: /^1 changed$/ });

        expect(changed.status, "a record changed by somebody else").toBe(200);
        await expect(told, "what somebody else changed is said to be changed").toBeVisible({
          timeout: 10_000,
        });
        // Off Refresh, which was pressed: see the same after Apply, above.
        await page.mouse.move(0, 0);
        await looksRight(page, `${path}, with one that was changed`);
        await main.getByRole("button", { name: "Refresh", exact: true }).click();
        await expect(told).toHaveCount(0);
        await expect(row).toBeVisible();
      });
    }

    // The form is also what changes a record, so where nothing makes one it is
    // opened on one that is there. With neither there is no form to refuse with.
    if (!hasNew && !operations.includes("update")) {
      test.skip("refuses a value the schema does, beside its field: no button of its page opens its form", () => {});
      return;
    }

    test("refuses a value the schema does, beside its field", async ({ page, service }, info) => {
      test.skip(
        !hasNew && once && info.project.name !== info.config.projects[0]?.name,
        "its example can be made once, and no record of it can be removed",
      );

      const bodies = await ready(service, example);
      const dialog = page.getByRole("dialog");
      const main = page.getByRole("main");

      if (hasNew) {
        await opened(page, path);
        await main.getByRole("button", { name: /^new\b/i }).click();
        await expect(dialog).toBeVisible();
        await fillForm(page, dialog, resource, typed(bodies.create, [stated?.field]));
      } else {
        expect((await service.ask("POST", resource, bodies.create)).status).toBe(201);
        await opened(page, path);
        await main
          .getByRole("button", { name: /^Edit / })
          .first()
          .click();
        await expect(dialog).toBeVisible();
      }

      // The first a person could type. The rest (a word that is none of a
      // list's, a date that is none) have a control that does not let them.
      const mistakes = example.refused.filter(
        ({ value }) => value === undefined || ["string", "number"].includes(typeof value),
      );
      const found = await mistakes.reduce<
        Promise<Readonly<{ typed: string; that: string; field: string }> | undefined>
      >(async (before, { field, that, value }) => {
        const held = await before;
        const example = bodies.create[field];

        // A text where a number goes, or a number where a text does, is what
        // a request can get wrong and a box to type in cannot. Nor can a box
        // for text leave its field out: emptied it holds "", which a schema
        // refuses only where it says so, and that is a case of its own.
        return held !== undefined ||
          field === stated?.field ||
          handed.includes(field) ||
          (value === undefined && typeof example === "string") ||
          (value !== undefined && typeof value !== typeof example) ||
          (await typedIn(dialog, field, bodies.create)) === undefined
          ? held
          : { field, that, typed: value === undefined ? "" : String(value) };
      }, Promise.resolve(undefined));

      test.skip(found === undefined, "no field of it can be typed wrong");
      if (found === undefined) return;

      const control = await typedIn(dialog, found.field, bodies.create);
      if (control === undefined) return;

      /** What is read out with the control: its hint, and then what is wrong with it. */
      const described = (): Promise<string> =>
        control.evaluate((element) =>
          (element.getAttribute("aria-describedby") ?? "")
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ")
            .trim(),
        );

      await expect(control).not.toHaveAttribute("aria-invalid", "true");
      const hint = await described();

      await control.fill(found.typed);
      await dialog.getByRole("button", { name: hasNew ? /^create$/i : /^save$/i }).click();

      await expect(control, `"${found.field}", ${found.that}`).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      // What is wrong with it is tied to the field, so it is read out with
      // it. And it is not the hint the field had all along, which is drawn in
      // the same place.
      await expect(control).toHaveAccessibleDescription(/\S/);
      await expect.poll(described).not.toBe(hint);
      await expect(dialog).toBeVisible();
      await looksRight(page, `${path}, a value refused`);

      // Put right, it is said no longer: what was said was about that value.
      await control.fill(String(bodies.create[found.field] ?? ""));
      await expect(control).not.toHaveAttribute("aria-invalid", "true");
    });
  });
});
