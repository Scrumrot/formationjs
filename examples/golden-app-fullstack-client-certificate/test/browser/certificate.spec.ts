import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import { callerPath, examples, grants, linked, listable } from "../../src/app";
import { pages } from "../../src/web/pages";
import { APP, SERVICE } from "./addresses";
import { asking } from "./asking";
import { PAGES, SUBJECT, UNCERTIFIED, WRITTEN } from "./callers";
import { looksRight } from "./look";
import { emptied, made } from "./records";
import { opens, test } from "./session";

// What a certificate is for: that somebody who came with none is shown
// nothing and told nothing. `app.spec.ts` goes through every page as somebody
// whose certificate the service knows. Nothing here names a resource.

const again = (page: Page) =>
  page.getByRole("main").getByRole("button", { name: "Sign in", exact: true });

/** That the app says it knows nobody, and that this is all there is: no name, no page, no way to one, nothing of a record. */
const showsNothing = async (page: Page): Promise<void> => {
  await expect(again(page), "the app's way to ask again").toBeVisible();
  await expect(page.getByText(SUBJECT), "somebody's name").toHaveCount(0);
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
 * Does what has the app ask who is looking, and expects the service to have
 * said that it is nobody. The app shows the same page where the service is
 * down or something else answered for it, and that page would say nothing of
 * whether a browser with no certificate is let in.
 */
const isNobody = async (page: Page, asks: () => Promise<unknown>): Promise<void> => {
  const [answer] = await Promise.all([
    page.waitForResponse((one) => new URL(one.url()).pathname === `/api${callerPath ?? ""}`, {
      timeout: 15_000,
    }),
    asks(),
  ]);

  expect(answer.status(), "asking the service who is looking").toBe(200);
  expect(await answer.json(), "who the service says is looking").toEqual({ kind: "anonymous" });
};

test.describe("a browser with no certificate", () => {
  test.beforeEach(({ service }) => emptied(service));

  pages.forEach(({ path, record }) => {
    test(`is shown nothing at ${path}, nor of a record there`, async ({ page, service }) => {
      const example = [...examples, ...linked].find(
        ({ resource, operations }) => `/${resource}` === path && operations.includes("create"),
      );
      const key = example === undefined ? undefined : await made(service, example);

      await isNobody(page, () => page.goto(`${UNCERTIFIED.url}${path}`));
      await showsNothing(page);
      await looksRight(page, `${path}, with no certificate`);

      // Asked again, the service has nothing else to say.
      await isNobody(page, () => again(page).click());
      await showsNothing(page);

      if (record !== undefined && key !== undefined) {
        await isNobody(page, () =>
          page.goto(`${UNCERTIFIED.url}${path}/${encodeURIComponent(key)}`),
        );
        await showsNothing(page);
      }
    });
  });

  test("is refused by the service, wherever it asks", async () => {
    const closed = listable.filter((resource) => (grants[resource]?.list ?? "anyone") !== "anyone");

    test.skip(closed.length === 0, "every list is open to anyone");

    const nobodys = [
      ...[SERVICE.url, `${APP.url}/api`, `${UNCERTIFIED.url}/api`].map((url) => asking({}, url)),
      // Sending the proxy's own lines to the proxy makes nobody anybody. Only
      // there: the service, and what serves the app, believe those lines,
      // which is why nothing but the proxy may reach them.
      asking(WRITTEN, `${UNCERTIFIED.url}/api`),
    ];
    const answers = await Promise.all(
      closed.flatMap((resource) => nobodys.map((ask) => ask("GET", resource))),
    );

    expect(answers).toEqual(
      answers.map(() => ({ status: 401, body: { error: "unauthenticated" } })),
    );
  });
});

test("offers nobody a way out that it does not have", async ({ page }) => {
  await opens(page, `${PAGES.url}/`);
  await expect(page.getByRole("navigation")).toBeVisible();
  // A page cannot take a certificate back from a connection.
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
});
