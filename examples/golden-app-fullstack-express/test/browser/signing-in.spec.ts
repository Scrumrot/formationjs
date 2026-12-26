import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

// The app module as a whole, beside the names below: `moves` is there only
// where a schema says which words a record's state may go between.
import * as published from "../../src/app";
import type { AccessGrant, ResourceExample } from "../../src/app";
import { examples, grants, linked, listable, resources, roles } from "../../src/app";
import { pages } from "../../src/web/pages";
import { SERVICE } from "./addresses";
import { asking } from "./asking";
import { IDENTITY, PAGES } from "./callers";
import { looksRight } from "./look";
import { emptied, made } from "./records";
import type { Person } from "./session";
import { FIRST, answersAs, nameSaid, opens, signsIn, test, wayIn, whoAreYou } from "./session";

// What signing in is for: that somebody who has not is shown nothing and told
// nothing, that somebody who has signed out is nobody again, and that somebody
// without a role is not given what the role is for. `app.spec.ts` goes
// through every page as somebody who may do everything.
//
// As there, nothing here names a resource. Which pages there are and who may
// do what are what the app publishes of itself.

type Stated = Readonly<{
  resource: string;
  field: string;
  start: string;
  follows: readonly Readonly<{ from: string; to: readonly string[] }>[];
  may: readonly Readonly<{ to: string; grant: AccessGrant }>[];
}>;

const stating: readonly Stated[] =
  (published as Readonly<{ moves?: readonly Stated[] }>).moves ?? [];

/** The example of what a page lists, where a record can be made of it. */
const exampleAt = (path: string): ResourceExample | undefined =>
  [...examples, ...linked].find(
    ({ resource, operations }) => `/${resource}` === path && operations.includes("create"),
  );

const signOut = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: "Sign out", exact: true });

/** That the app is asking for a sign-in, and that this is all there is: no name, no page, no way to one, nothing of a record. */
const showsNothing = async (page: Page): Promise<void> => {
  await expect(wayIn(page), "the app's own way in").toBeVisible();
  await expect(nameSaid(page, FIRST), "somebody's name").toHaveCount(0);
  await expect(page.getByRole("navigation"), "the names of the pages").toHaveCount(0);
  await expect(
    page
      .getByRole("main")
      .getByRole("heading")
      .or(page.getByRole("table"))
      .or(page.getByRole("definition")),
    "something of a page or of a record",
  ).toHaveCount(0);
};

/**
 * What a page asks for from here on, as it is sent and not as it is answered:
 * one that is refused, or never answered, was asked for too. Whatever loads
 * the page has to come after this.
 */
const askedBy = (page: Page): (() => readonly URL[]) => {
  const sent = new Set<string>();

  page.on("request", (request) => sent.add(request.url()));

  return () => [...sent].map((address) => new URL(address));
};

/** That none of it was asked of the service, which the app has under `/api`. */
const askedNothing = (asked: () => readonly URL[]): void => {
  const paths = asked().map(({ pathname }) => pathname);

  // The app itself was, or nothing here was listening.
  expect(paths.length, "what the page asked for, the app among it").toBeGreaterThan(0);
  expect(
    paths.filter((path) => path.startsWith("/api")),
    "asked of the service with nobody signed in",
  ).toEqual([]);
};

test.describe("before anybody has signed in", () => {
  test.beforeEach(({ service }) => emptied(service));

  pages.forEach(({ path, record }) => {
    test(`shows nothing at ${path}, nor of a record there`, async ({ page, service }) => {
      const example = exampleAt(path);
      const key = example === undefined ? undefined : await made(service, example);
      const asked = askedBy(page);

      await page.goto(path);
      await showsNothing(page);
      askedNothing(asked);
      await looksRight(page, `${path}, with nobody signed in`);

      if (record !== undefined && key !== undefined) {
        await page.goto(`${path}/${encodeURIComponent(key)}`);
        await showsNothing(page);
        askedNothing(asked);
      }
    });
  });

  test("is refused by the service, whatever the app shows", async ({ service }) => {
    const closed = (resource: (typeof resources)[number], operation: "list" | "read"): boolean =>
      (grants[resource]?.[operation] ?? "anyone") !== "anyone";
    const one = resources.map((resource) => ({
      resource,
      example: exampleAt(`/${resource}`),
    }));
    const kept = await one.reduce<Promise<readonly string[]>>(
      async (before, { resource, example }) => [
        ...(await before),
        ...(closed(resource, "list") && listable.includes(resource) ? [resource] : []),
        ...(example !== undefined && example.operations.includes("read") && closed(resource, "read")
          ? [`${resource}/${encodeURIComponent(await made(service, example))}`]
          : []),
      ],
      Promise.resolve([]),
    );

    test.skip(kept.length === 0, "every read is open to anyone");

    // Straight at the service, and through what serves the app, which is
    // where a browser would ask: with nothing, and with a token nobody signed.
    const nobodys = [SERVICE.url, `${PAGES.url}/api`].flatMap((url) => [
      asking({}, url),
      asking({ authorization: "Bearer not.a.token" }, url),
    ]);
    const answers = await Promise.all(
      kept.flatMap((path) => nobodys.map((ask) => ask("GET", path))),
    );

    expect(answers).toEqual(
      answers.map(() => ({ status: 401, body: { error: "unauthenticated" } })),
    );
  });
});

test.describe("signing out", () => {
  const [first] = pages.filter(({ shownTo }) =>
    shownTo({ kind: "signed-in", subject: FIRST.name, roles: FIRST.roles }),
  );
  const path = first?.path ?? "/";

  test("is by the app's own button, and leaves nothing behind it", async ({ page }) => {
    await opens(page, path);
    await expect(page.getByRole("navigation")).toBeVisible();

    await test.step("the signed-out page is back", async () => {
      await signOut(page).click();
      // By way of the provider, which forgets them too, to the app's root.
      await page.waitForURL(`${PAGES.url}/`, { timeout: 15_000 });
      await showsNothing(page);
      await looksRight(page, "signed out");
    });

    await test.step("a page's address shows nothing, typed or gone back to", async () => {
      const asked = askedBy(page);

      await page.goto(path);
      await showsNothing(page);
      await page.goBack();
      await showsNothing(page);
      askedNothing(asked);
    });

    await test.step("the provider asks who it is again", async () => {
      await wayIn(page).click();
      await page.waitForURL((url) => url.origin === IDENTITY.url);
      await expect(whoAreYou(page)).toBeVisible();
    });
  });

  test("signs out the app's other tabs", async ({ page, context }) => {
    const other = await context.newPage();

    await opens(page, path);
    await opens(other, path);
    await signOut(page).click();
    await showsNothing(other);
    await looksRight(other, "signed out in another tab");
    await other.reload();
    await showsNothing(other);
  });

  test("ends a sign-in that another tab was in the middle of", async ({ page, context }) => {
    const other = await context.newPage();

    // One tab is at the provider's page, where nothing of the app is loaded
    // that could be told anything.
    await page.goto(path);
    await wayIn(page).click();
    await expect(whoAreYou(page)).toBeVisible();

    await opens(other, path);
    await signOut(other).click();
    await other.waitForURL(`${PAGES.url}/`);
    await showsNothing(other);

    // And comes back from it with an answer that is good.
    const asked = askedBy(page);

    await answersAs(page, FIRST);
    await page.waitForURL((url) => url.origin === PAGES.url);
    await showsNothing(page);
    await expect(
      page.getByRole("main").getByText("You signed out in another tab."),
      "why nobody is signed in",
    ).toBeVisible();
    askedNothing(asked);
    expect(
      asked()
        .filter(({ origin, pathname }) => origin === IDENTITY.url && pathname === "/token")
        .map(({ href }) => href),
      "asked of the provider for a token",
    ).toEqual([]);
  });
});

// ---- A role somebody has not -------------------------------------------------------

const followsOf = (stated: Stated, from: string): readonly string[] =>
  stated.follows.find((one) => one.from === from)?.to ?? [];

const holds = (person: Person, grant: AccessGrant | undefined): boolean =>
  grant === undefined ||
  typeof grant === "string" ||
  grant.some((role) => person.roles.includes(role));

const mayMake = (person: Person, stated: Stated, to: string): boolean =>
  stated.may.every((one) => one.to !== to || holds(person, one.grant));

/** The moves somebody may make that bring a record from a word to one that `to` may follow, or nothing where none do. The fewest there are. */
const wayTo = (
  person: Person,
  stated: Stated,
  to: string,
  from: string,
  been: readonly string[] = [],
): readonly string[] | undefined =>
  followsOf(stated, from).includes(to)
    ? []
    : followsOf(stated, from)
        .filter((word) => ![...been, from].includes(word) && mayMake(person, stated, word))
        .flatMap((word) => {
          const rest = wayTo(person, stated, to, word, [...been, from]);

          return rest === undefined ? [] : [[word, ...rest]];
        })
        .sort((one, other) => one.length - other.length)[0];

type Tried =
  | Readonly<{
      kind: "tried";
      stated: Stated;
      example: ResourceExample;
      to: string;
      person: Person;
      /** The moves they make first. */
      way: readonly string[];
    }>
  | Readonly<{ kind: "left"; stated: Stated; to: string; why: string }>;

/**
 * Each move that takes a role, with somebody who holds every other role and
 * so may do all but that: make a record of their own and bring it to where
 * the move could be made. A move that cannot be tried so is named as a test
 * left out, with why (`left`).
 */
const tried: readonly Tried[] = stating.flatMap((stated) => {
  const example = exampleAt(`/${stated.resource}`);
  const page = pages.find(({ path }) => path === `/${stated.resource}`);
  const open = grants[stated.resource as (typeof resources)[number]] ?? {};

  return stated.may.flatMap(({ to, grant }): readonly Tried[] => {
    // Open to anyone, or to whoever is signed in: no role is asked for.
    if (typeof grant === "string") return [];

    const left = (why: string): readonly Tried[] => [{ kind: "left", stated, to, why }];
    const person = {
      name: "somebody else",
      roles: roles.filter((role) => !grant.includes(role)),
    };
    const way = wayTo(person, stated, to, stated.start);

    return example === undefined
      ? left("src/app.ts publishes no example to make a record from")
      : page?.record === undefined
        ? left("the app has no page for one record, which is where the button is")
        : !["read", "update"].every((one) =>
              (example.operations as readonly string[]).includes(one),
            )
          ? left("a record cannot be both read and changed")
          : ![open.read, open.create, open.update].every((one) => holds(person, one))
            ? left("without the role a record cannot be made, read and changed either")
            : way === undefined
              ? left("without the role no record can be brought to where the move is made")
              : [{ kind: "tried", stated, example, to, person, way }];
  });
});

tried.forEach((one) => {
  if (one.kind === "left") {
    test.skip(`keeps the move of ${one.stated.resource} to ${one.to} from somebody without the role for it: ${one.why}`, () => {});
  }
});

const withheld = tried.flatMap((one) => (one.kind === "tried" ? [one] : []));

withheld.forEach(({ stated, example, to, person, way }) => {
  test(`keeps the move of ${stated.resource} to ${to} from somebody without the role for it`, async ({
    page,
  }) => {
    const { field, resource } = stated;
    const main = page.getByRole("main");
    const buttons = main.getByRole("group", { name: "Move to" }).getByRole("button");

    await page.goto(`/${resource}`);

    const theirs = await signsIn(page, person);
    // Their own record, so that nothing but the role is between them and the move.
    const key = await made(theirs, example);
    const at = `${resource}/${encodeURIComponent(key)}`;

    await way.reduce(async (before, word) => {
      await before;
      expect(await theirs.ask("PATCH", at, { [field]: word })).toMatchObject({ status: 200 });
    }, Promise.resolve());

    const from = way.at(-1) ?? stated.start;
    const follows = followsOf(stated, from);

    const offered = await test.step("has no button for it", async () => {
      await opens(page, `/${at}`, person);
      await expect(main.getByRole("definition").first()).toBeVisible();
      await expect(buttons, "a button for each move they may make, and no other").toHaveCount(
        follows.filter((word) => mayMake(person, stated, word)).length,
      );
      await looksRight(page, `/${resource}, one record, to somebody without a role`);

      return buttons.allInnerTexts();
    });

    await test.step("is refused it by the service", async () => {
      expect(await theirs.ask("PATCH", at, { [field]: to })).toEqual({
        status: 403,
        body: { error: "forbidden" },
      });
      expect(await theirs.ask("GET", at)).toMatchObject({ status: 200, body: { [field]: from } });
    });

    // The same person and the same record, with the role: so it was the role.
    await test.step("has the button, and may, once they hold the role", async () => {
      const holder = { ...person, roles };

      await signOut(page).click();
      await page.waitForURL(`${PAGES.url}/`);
      await opens(page, `/${at}`, holder);
      await expect(buttons).toHaveCount(follows.length);

      const names = await buttons.allInnerTexts();

      expect(
        names.filter((_, place) => mayMake(person, stated, follows[place] ?? "")),
        "the buttons that were there without it",
      ).toEqual(offered);

      await buttons.nth(follows.indexOf(to)).click();
      await expect(main.getByRole("status")).toContainText(/\S/);
      expect(await theirs.ask("GET", at)).toMatchObject({ status: 200, body: { [field]: to } });
    });

    // Theirs, so nobody else's to clear away.
    await emptied(theirs);
  });
});
