import type { Page } from "@playwright/test";
import { test as base, expect } from "@playwright/test";

import type { Service } from "./asking";
import { asking } from "./asking";
import { SUBJECT, WRITTEN } from "./callers";

// Who goes through the app: whoever the certificate says. There is no button
// to press and nothing to answer. The pages are opened where a browser with a
// certificate would arrive (`PAGES`, in `callers.ts`), and the app finds out
// from the service who that is.

/** The run's own way to ask the service, for what a test needs to be there: with what the proxy writes. One for all the tests. */
export const test = base.extend<Record<never, never>, { service: Service }>({
  service: [async ({}, use) => use({ name: SUBJECT, ask: asking(WRITTEN) }), { scope: "worker" }],
});

/** Opens a page of the app, and waits until the app says whose certificate it was. */
export const opens = async (page: Page, path: string): Promise<void> => {
  await page.goto(path);
  await expect(page.getByRole("banner").getByText(SUBJECT, { exact: true })).toBeVisible();
};
