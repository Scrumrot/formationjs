<!-- formation:blocks -->

<!-- formation:block a-command -->

formation is a command, and not a dependency of this crate. The app's package has it to
develop with, for its run in a browser. With Node installed, at the project's root:

<!-- formation:end -->

<!-- formation:block browser-run -->

**In a browser.** `npm run test:e2e`, in `web/`, builds the app and starts the program
`cargo build` left with it (`WEB_ROOT`), so that one process serves both as it does once
deployed. It is on a port of its own (`web/test/browser/addresses.ts`), with records kept
in memory, and the run goes through the app in Chromium as a person would. Build the
service first: the run compiles nothing, and one that finds no program says so and fails.
The browser is a download made once:

```bash
cargo build
cd web
npx playwright install chromium
npm run test:e2e
```

For every resource with a page it opens the list, makes a record through the form with the
resource's own example, changes it, removes it, and types one value the schema refuses,
which has to be said beside its field. All of it three times: in light, in dark and at a
phone's width. The app has to have its styles, and on each page the run stops at nothing may
run off the screen sideways and text has to stand out from what it is on by at least 4.5 to
1 (`web/test/browser/look.ts` says what that cannot see). In a list, the buttons of a
row have to be in sight without scrolling sideways. A resource you add is
gone through too, where the app publishes an example to make its record from. One with
none has its list opened and no more, and the run names it as a test left out. Where a form
is given a field (`layout.given` in `formation.config.json`), its page has no New button: the
record is made at the service and then read, changed and removed on the page, and the run
names making one with New as a test left out. Where a record's page lists the records that
point at it (`layout.under`), the run makes one there with New and looks for it on that page
and on no other's. Where it draws them as a stream (`"as": "stream"`), the run sends one
from the form under it, and waits for one that is stored elsewhere to come by itself.

The service publishes its examples and its rules in Rust, which the run cannot import. So
it asks formation, which reads them out of `formation.config.json` and the schemas, and a
project created with this run has `@formationjs/cli` among the packages its app is
developed with. Nothing of it is in what is deployed.

<!-- formation:end -->

<!-- formation:block browser-run-in-ci -->

It is a script of its own and not part of `npm test`, and `.github/workflows/ci.yml` does
not run it. To have it there, add `npx playwright install --with-deps chromium` and
`npm run test:e2e` after the tests of its `web` job, which has built the service by then,
both run in `web/`.

<!-- formation:end -->
