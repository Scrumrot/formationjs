import { defineConfig } from "@playwright/test";

import { APP, SERVICE } from "./test/browser/addresses";
import { PAGES, STARTED } from "./test/browser/callers";

// The app in a browser, as somebody uses it: `npm run test:e2e`.
//
// `npm test` draws the app in a document with no screen (jsdom), so it cannot
// see what a page looks like: text too faint to read, a table wider than a
// phone. This run can. It starts the project itself, both halves, on ports of
// its own and with records that are kept in memory, so it can be run beside
// `npm run dev` and touches none of its data. Both are stopped when it ends.
//
// Chromium only. What is asked here is about this app and not about browsers,
// and each further one is another large download.

export default defineConfig({
  testDir: "test/browser",
  // Under `dist/`, which git and the image already leave out. Pictures of
  // what a failed test was looking at are here.
  outputDir: "dist/browser/results",
  reporter: "list",
  // Every test shares one service, and a resource whose key is chosen by
  // whoever makes a record can hold its example once. So one at a time.
  workers: 1,
  timeout: 60_000,
  // A `test.only` left behind is a run that asked one question.
  forbidOnly: process.env["CI"] !== undefined,
  use: { baseURL: PAGES.url, screenshot: "only-on-failure" },
  // One look each. The app follows the browser's preference between light and
  // dark for this run, whatever the project's own theme says: see
  // `test/browser/app.ts`.
  projects: [
    { name: "light", use: { colorScheme: "light", viewport: { width: 1280, height: 800 } } },
    { name: "dark", use: { colorScheme: "dark", viewport: { width: 1280, height: 800 } } },
    { name: "phone", use: { colorScheme: "light", viewport: { width: 375, height: 812 } } },
  ],
  webServer: [
    // Nothing of its own where the service is what serves the app too.
    ...(SERVICE.port === APP.port
      ? []
      : [
          {
            name: "service",
            command: "node --import tsx test/browser/service.ts",
            // The line it prints once it can be asked. No path of the service is
            // sure to answer: a project need not serve a list or a description.
            wait: { stdout: /Listening on/ },
          },
        ]),
    // Whatever stands in for what says who is calling, where somebody does.
    ...STARTED,
    {
      name: "app",
      command: "node --import tsx test/browser/app.ts",
      url: APP.url,
      reuseExistingServer: false,
      // It is built first.
      timeout: 180_000,
    },
  ],
});
