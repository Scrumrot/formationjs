import type { Page } from "@playwright/test";
import { test as base } from "@playwright/test";

import type { Service } from "./asking";
import { NAMED, asking } from "./asking";

// Who goes through the app: here nobody in particular, since nothing in this
// project asks. The tests open a page and ask the service through this file
// alone, so they are the same tests in a project where somebody signs in.

/** The run's own way to ask the service, for what a test needs to be there. One for all the tests. */
export const test = base.extend<Record<never, never>, { service: Service }>({
  service: [async ({}, use) => use({ name: NAMED, ask: asking() }), { scope: "worker" }],
});

/** Opens a page of the app, as whoever the run goes through it as. */
export const opens = async (page: Page, path: string): Promise<void> => {
  await page.goto(path);
};
