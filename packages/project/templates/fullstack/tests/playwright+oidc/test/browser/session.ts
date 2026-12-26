import type { Locator, Page } from "@playwright/test";
import { test as base, expect } from "@playwright/test";

import { callerPath, roles } from "../../src/app";
import type { Service } from "./asking";
import { NAMED, asking } from "./asking";
import { PAGES } from "./callers";

// Who goes through the app: somebody who signs in, by pressing the app's own
// button and answering the provider's own page. No test puts a token anywhere
// or asks the service for a session, since it is the way in that is looked at.
//
// Every test signs in for itself, in a browser with nothing in it. Playwright
// can keep a signed-in browser in a file and start each test from it, and
// here that would keep the wrong thing. The app holds its token in memory and
// nowhere else, so all there is to keep is the provider's cookie, which is as
// good as the sign-in for as long as the run lasts and would be on the disk.
// What it would save is one page and one click a test.

export type Person = Readonly<{ name: string; roles: readonly string[] }>;

/**
 * Whom the run goes through the app as: somebody who holds every role a rule
 * of this project names, and so may do all that anybody may. By the name the
 * examples have where a record says whose it is.
 */
export const FIRST: Person = { name: NAMED, roles };

/** The app's own way in. The provider's page has a button of the same name, and no `main`. */
export const wayIn = (page: Page): Locator =>
  page.getByRole("main").getByRole("button", { name: "Sign in", exact: true });

/** Who is signed in, as the app says it in its bar. */
export const nameSaid = (page: Page, { name }: Person): Locator =>
  page.getByRole("banner").getByText(name, { exact: true });

/** Where the provider asks who somebody is. */
export const whoAreYou = (page: Page): Locator =>
  page.getByRole("textbox", { name: "Name", exact: true });

/** Answers the provider's page as a person does: a name, and each role, ticked where it is offered. */
export const answersAs = async (page: Page, person: Person): Promise<void> => {
  const offered = await page
    .getByRole("checkbox")
    .evaluateAll((boxes) => boxes.map((box) => (box as HTMLInputElement).value));

  await whoAreYou(page).fill(person.name);
  await person.roles
    .filter((role) => offered.includes(role))
    .reduce(
      (before, role) =>
        before.then(() => page.getByRole("checkbox", { name: role, exact: true }).check()),
      Promise.resolve(),
    );
  await page
    .getByRole("textbox", { name: /^Others/ })
    .fill(person.roles.filter((role) => !offered.includes(role)).join(" "));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
};

/**
 * Signs somebody in, from a page of the app that offers it, and waits until
 * the app says who they are. Answers with a way to ask the service as them:
 * with the token the app itself sends, read off its own question of who that
 * is.
 */
export const signsIn = async (page: Page, person: Person): Promise<Service> => {
  const [asked] = await Promise.all([
    page.waitForRequest((one) => new URL(one.url()).pathname === `/api${callerPath ?? ""}`, {
      timeout: 15_000,
    }),
    wayIn(page)
      .click()
      // A provider that remembers this browser sends it straight back, as one
      // does for a second tab.
      .then(() => expect(whoAreYou(page).or(nameSaid(page, person))).toBeVisible())
      .then(async () =>
        (await whoAreYou(page).isVisible()) ? answersAs(page, person) : undefined,
      ),
  ]);

  await expect(nameSaid(page, person), "who is signed in, said on the page").toBeVisible();

  return {
    name: person.name,
    ask: asking({ authorization: (await asked.headerValue("authorization")) ?? "" }),
  };
};

/**
 * Opens a page of the app as somebody. Whoever was signed in already is again
 * by themselves: the app has lost its token with the page before, and asks
 * the provider, which remembers.
 */
export const opens = async (page: Page, path: string, person: Person = FIRST): Promise<void> => {
  await page.goto(path);
  await expect(wayIn(page).or(nameSaid(page, person))).toBeVisible();

  if (await wayIn(page).isVisible()) await signsIn(page, person);
};

/** The run's own way to ask the service, for what a test needs to be there: signed in once, in a browser apart from every test's. */
export const test = base.extend<Record<never, never>, { service: Service }>({
  service: [
    async ({ browser }, use) => {
      const context = await browser.newContext();
      const page = await context.newPage();

      await page.goto(PAGES.url);

      const service = await signsIn(page, FIRST);

      await context.close();
      await use(service);
    },
    { scope: "worker" },
  ],
});
