<!-- formation:blocks -->

<!-- formation:block browser-run -->

**In a browser.** `npm run test:e2e` starts the service and the built app on ports of
their own (`test/browser/addresses.ts`), with records kept in memory, and goes through
the app in Chromium as a person would. The browser is a download made once:

```bash
npx playwright install chromium
npm run test:e2e
```

For every resource with a page it opens the list, makes a record through the form with the
resource's own example, changes it, removes it, and types one value the schema refuses,
which has to be said beside its field. A record whose state has moves is moved along one,
where the app has a page for one record and the resource has `update`. All of it three times:
in light, in dark and at a phone's width. What is looked for on a record's page is what it
shows (`layout.details` in `formation.config.json` says which fields those are). The app has
to have its styles, and on each page the run stops at nothing may run off the screen
sideways and text has to stand out from what it is on by at least 4.5 to 1
(`test/browser/look.ts` says what that cannot see). In a list, the buttons of a row have to
be in sight without scrolling sideways. A resource you add is gone through too, where the
app publishes an example to make its record from. One with none has its list opened and no
more, and the run names it as a test left out. Where a form
is given a field (`layout.given` in `formation.config.json`), its page has no New button: the
record is made at the service and then read, changed and removed on the page, and the run
names making one with New as a test left out. Where a record's page lists the records that
point at it (`layout.under`), the run makes one there with New and looks for it on that page
and on no other's. Where it draws them as a stream (`"as": "stream"`), the run sends one
from the form under it, and waits for one that is stored elsewhere to come by itself.

<!-- formation:end -->

<!-- formation:block browser-run-in-ci -->

It is a script of its own and not part of `npm test`, and `.github/workflows/ci.yml` does
not run it. To have it there, add `npx playwright install --with-deps chromium` and
`npm run test:e2e` after the tests.

<!-- formation:end -->
