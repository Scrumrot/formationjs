# @formationjs/example-golden-app-fullstack-shadcn-oidc

A React app, and the HTTP API on Hono and Postgres it talks to, created with
[formation](https://github.com/Scrumrot/formationjs).

```bash
npm install
npm run dev       # the app on http://localhost:5173, the API on http://localhost:3000
npm test
```

`npm run dev` starts both and stops both: the API, restarted when its code changes or a
migration is written, and the app on [Vite](https://vite.dev), which redraws a page as you
save it. `npm run dev:api` and `npm run dev:web` start one of them. Where the project asks
who is calling, the API started by itself has to be told how in the terminal it is started
in, or it stops and says which setting it missed: `npm run dev` gives those settings, and
the top of `scripts/dev.mjs` says which they are. Open the app and there is a page for
every resource: a table of its records, a form in a dialog to add or change one, and a
button to remove one.

The app asks the API for everything under `/api` on its own address, so the browser is
never sent to a second origin and the API needs no CORS. In development Vite passes those
requests on to the API and takes the `/api` off (`vite.config.ts`); deployed, what serves
the built app does the same (see [Serving the app](#serving-the-app)). Set `PORT` to move
the API, and Vite follows it. To have the app ask an API somewhere else, build it with
`VITE_API_URL` set to that address, and allow the app's origin there.

`npm run dev` needs no database installed. With `DATABASE_URL` set, the server uses that
Postgres instead; without it, it runs Postgres embedded in the process (PGlite) and keeps
its data in `.data/`. The SQL is the same either way.

```bash
curl localhost:3000/tasks
curl -X POST localhost:3000/tasks -H 'content-type: application/json' -d '{"title":"Write the docs"}'
curl 'localhost:3000/tasks?done=false&limit=10'
curl -X PATCH localhost:3000/tasks/<id> -H 'content-type: application/json' -d '{"done":true}'
curl localhost:3000/openapi.json     # the API, described: OpenAPI 3.1
```

Where the project asks who is calling (`"auth"` in `formation.config.json`), these are
answered 401 as they stand. [Who is calling](#who-is-calling) says what each has to carry.

`PUT` replaces a record. `PATCH` replaces the fields its body names and keeps the rest,
and a field sent as null is blanked. Two of them sent to one record at the same moment
are applied one after the other, so neither undoes the other.

A record is answered with its version, as an `ETag`. Send that back as `If-Match` with a
`PUT`, a `PATCH` or a `DELETE`, and the write goes through only while the record is still
that version: where somebody has written to it since, the answer is 412
`{ "error": "changed" }` and nothing is written. A write that sends no `If-Match` goes
over whatever is there.

A list is narrowed by a query parameter named for a field, to the records that hold
exactly that value: the fields a client sends that are text, true or false, a whole
number, or a uuid that is not the record's key. Any other parameter, `limit`, `offset`,
`after`, `sort` and the ends of a range apart, is answered 422 with its name, so a filter
that was misspelled is not answered with every record. `/openapi.json` lists each
resource's filters.

A page that more records follow carries `next`, a cursor, and `?after=<next>` answers
the page after it, in the same order. Read from `next` to `next`, a list shows once
every record that was there when the reading began and is still there, where a list read
by `offset` can show one twice or not at all. A record written meanwhile may be shown or
not. Where records are stamped with the moment they were made (a read-only
`createdAt`), a new one is usually after the place reached, so to watch such a list for
new records read on from an earlier `next` and drop what was already seen. Where they
are not, the list is in the order of its keys and a new record lands anywhere in it:
watch that list by reading it again, or give the schema a `createdAt`.
`/openapi.json` says which a list is, where it describes `after`. A list sorted by
text with no `maxLength`, or one over 256, has no cursor: no page of it has a `next`,
`after` is answered 422, and it is read on by `offset`. `/openapi.json` names those
sorts. A resource whose key is such text has no
cursor in any order, since every cursor holds the key: give the key a `maxLength` of
256 or fewer to have one.

A list is also a file. Asked with `Accept: text/csv`, it is answered with the same
records as CSV, narrowed, sorted and refused as the JSON list is: up to 10,000 of them,
which is also how many when no `limit` is given, with `offset` for the rest and the
list's total in `X-Total-Count`. The file starts with a UTF-8 byte order mark and a row
of the fields' names, and its rows end with CR LF. Text that a spreadsheet would run as a
formula (it starts with `=`, `+`, `-`, `@`, a tab or a carriage return) is written
with a `'` before it, so the file is safe to open, and whatever reads one back has to
take that off again.

A file is also taken in. `POST` one to the list's path with `Content-Type: text/csv`:
a row naming fields a record is created with, then a row for each record, in the same
shape the list is written in. Each record is checked as a create's body is, and all of
them are stored or none is. The answer is a 201 with `{ "created": 3 }`, or a 422 whose
issues each say the `row` they are on (the first row is 1), the first 100 of them with
how many there are in `total`. A file is up to 5 MiB and 10,000 records. An empty cell is
a field left out where it may be, and null where it may not; `""` is empty text. The `'`
the list put before a formula is taken off again. A file saved from the list also has the
columns the server writes itself (a key it mints, its stamps): take those out first, or
the file is refused with their names, and not stored a second time. A record that points
at another has to point at one that is stored already, and not at one in the same file.
Any other `Content-Type` is a create, read as JSON as before. In the app, the page of a
resource that can be created has an Import button beside Export that sends a file picked
that way, as its bytes, and says how many records were stored, or each issue by its row
and column; a file past 5 MiB is not sent.

A list is narrowed to a range by two more parameters, named for a field that holds a
number or a date: `?total.from=10` for the records that hold at least 10 there, and
`?total.to=20` for the ones that hold at most 20. Either is given without the other, and
both ends are in the range. A whole number is read as a filter reads one, a fraction as a
decimal number, a day as `2030-01-21`, and a point in time as `2030-01-21T09:30:00Z`: in
UTC, and compared to the millisecond. The key and the server's own stamps have ranges
too, which is how the records made since a moment are asked for. A record that holds
nothing in the field is in no range of it. A least above its most is not an error:
nothing is in that range, and the list is empty. An end that cannot be read is answered
422, and so is an end of a field that has no range. `/openapi.json` lists each resource's
ranges.

A list is narrowed to the records whose text contains some by one more parameter, named
for a field of text a person types: `?title.contains=milk` for the records with `milk`
anywhere in their title. The letters A to Z match in either case and nothing else is
folded: an accented letter does not match its capital, and no text is normalised. `%`, `_` and `\` are
themselves. A record that holds nothing in the field is never found, and empty text finds
every record that holds some. It narrows with the filters and ranges beside it, and text
longer than 200 characters is answered 422. A choice, a date and a uuid have none. On
Postgres it reads every row the other filters leave: no index is made for it.

A list is put in order by `sort`, which names one field: `?sort=title` for the smallest
first, and `?sort=-title` for the largest. The fields are the ones that hold one plain
value: text, a number, true or false, a date or a time, the key and the server's own
stamps among them. Text is in the order of its characters' code points, not a
dictionary's. Records that hold the same in the field come in the order of their keys,
and one that holds nothing in it comes last, both ways. A `sort` that names anything else
is answered 422, and with no `sort` a list is in its own order: oldest first where a
record says when it was made, and by key where none does. `/openapi.json` lists what each
resource can be sorted by.

The description at `/openapi.json` is not a file kept beside the code. It is worked out,
when it is asked for, from the validators the routes run, so it cannot fall behind them.
It says what JSON Schema can say: a rule only code can state (a refinement or a transform
in a Zod schema) is enforced by the server and not described. Point a client generator or
an API explorer at it. To stop serving it, remove `"openapi"` from `formation.config.json`
and run `npm run sync`, which also deletes each resource's `openapi.ts`. Nothing else has
to change: `src/server.ts` still compiles, and the test that reads the description is
skipped.

## What is here

| Path                        | What it is                                                            | Who owns it                         |
| --------------------------- | --------------------------------------------------------------------- | ----------------------------------- |
| `schemas/`                  | one schema per entity: the description everything follows from        | you                                 |
| `formation.config.json`     | which schemas are resources, and what each is generated for           | you                                 |
| `src/resources/<name>/`     | a resource: validator, repository, routes, table, client, form, pages | generated                           |
| `src/app.ts`                | every resource mounted on one app                                     | generated                           |
| `migrations/*.sql`          | how the database gets from one version of the schemas to next         | written once, yours                 |
| `migrations/snapshot.json`  | the tables the last migration left behind                             | formation: commit it, never edit it |
| `src/server.ts`             | the entry point: database, migrations, listen                         | you                                 |
| `src/auth.ts`               | how a caller is identified, where the project asks who is calling     | you                                 |
| `src/listen.ts`             | putting the app on a port: the one file that knows it is Hono         | you                                 |
| `src/cross-site.ts`         | the rule that refuses a write a page of another site had sent         | you                                 |
| `src/database.ts`           | which Postgres, and applying migrations                               | you                                 |
| `src/settings.ts`           | where it listens and how long a request is given, from settings       | you                                 |
| `src/timeout.ts`            | what happens to a request that takes too long                         | you                                 |
| `dev.env`                   | what `npm run dev` sets for the API: this machine alone               | you                                 |
| `test/app.test.ts`          | the app as a whole, over HTTP, in memory and on Postgres              | you                                 |
| `src/web/pages.tsx`         | every resource's page, and who each is shown to                       | generated                           |
| `src/web/resource-map.tsx`  | each resource's form, details and client, for a screen of yours       | generated                           |
| `src/web/theme.ts`          | what the app looks like, from `theme` in the config                   | generated                           |
| `src/web/App.tsx`           | the frame around a page: the bar, the navigation, what went wrong     | you                                 |
| `src/web/session.ts`        | who is looking, and what requests are sent with                       | you                                 |
| `src/web/router.ts`         | which page an address is: the browser's own history, no library       | you                                 |
| `src/web/main.tsx`          | the entry point: the theme, and the app put on the page               | you                                 |
| `src/web/mount.tsx`         | putting the app on the page, and the screen shown if it stops         | you                                 |
| `index.html`                | the one page the browser is sent                                      | you                                 |
| `vite.config.ts`            | the development server, the build, and where `/api` goes              | you                                 |
| `scripts/dev.mjs`           | `npm run dev`: the API and the app, started and stopped together      | you                                 |
| `test/web.test.tsx`         | the app in a browser's document, against the real API in memory       | you                                 |
| `dev/identity.ts`           | with `--auth oidc`: a sign-in provider to develop against, only       | you                                 |
| `dev/clients.ts`            | with `--auth oidc`: the scripts that may sign in to it, if any        | you                                 |
| `test/sign-in.test.tsx`     | with `--auth oidc`: from the Sign in button to a page                 | you                                 |
| `test/certificate.test.tsx` | with `--auth client-certificate`: who the app takes somebody for      | you                                 |
| `src/web-server.ts`         | the deployed app's entry point: serve it, and hand `/api` on          | you                                 |
| `src/front.ts`              | how: what each request is answered with, and under which policy       | you                                 |
| `src/front-settings.ts`     | what the deployed app is told, and which headers are handed on        | you                                 |
| `test/front.test.ts`        | that, asked over HTTP as a browser asks                               | you                                 |
| `Dockerfile`                | the project as one image: the server, the app, the migrations         | you                                 |
| `compose.yaml`              | that image three ways, beside a real Postgres                         | you                                 |
| `.github/workflows/ci.yml`  | typecheck, test, build and an image build, on every push              | you                                 |
| `deploy/kubernetes/`        | the project on a cluster: a base, and an overlay per place            | you                                 |
| `deploy/terraform/aws/`     | a cluster, a Postgres and a registry on AWS, for that base            | you                                 |

`npm test` writes to every resource, including ones you add later. Each resource is
generated with an example of itself (`src/resources/<name>/example.ts`: a body to create a
record and a body to replace it with, made from the schema), and the tests take each one
through create, read, list, replace and delete. To choose the values, state `examples` in
the schema and run `npm run sync`. If a resource's test fails with a 422, the schema has a
rule the generator could neither see nor ask about, and the same cure applies. A resource
has no example, and no such test, when its schema does not say enough to make a record
from: the run that added it said which field.

Code of your own goes in a file beside a generated one, and not in it. formation records
what it wrote in `.formation/manifest.json`: running `npm run sync` again regenerates the
files you have not touched and refuses, writing nothing, if you have edited one it would
change (`--force` overrides). It also deletes generated files the config no longer
produces (a resource you took out, an option you dropped) when you have not edited them,
and leaves an edited one where it is, with a warning. Commit the manifest, and
`migrations/snapshot.json` with it.

`formation upgrade` brings these files up to a newer formation and keeps your changes: it
says of each file what it did, and leaves for you what it could not put together. What it
merges against next time is in `.formation/merged-from.json` once a file has been merged.
Commit that too: without it the next upgrade merges against an older version, and asks
again about what you have settled.

## The web app

What is drawn for a resource is in its folder, beside its routes: `<Name>ListPage.tsx`
(the page), `use<Name>ListPage.ts` (what the page holds and does), `<Name>ListTable.tsx`,
`<Name>Details.tsx` (one record), `<Name>DetailsPage.tsx` with `use<Name>DetailsPage.ts`
(the page for one record, at an address of its own) and `<Name>Form/`. `"web"` in `formation.config.json` says what they are written for:

```json
{
  "web": {
    "state": "zustand",
    "ui": "shadcn",
    "list": "page",
    "app": "src/web/pages.tsx",
    "theme": { "mode": "light" }
  }
}
```

`src/web/pages.tsx` is regenerated on every `npm run sync` and lists a page for each
resource that can be listed, in the config's order. `src/web/App.tsx` is yours: it draws
the bar and a navigation tab for each page, and shows the page the address names. A page
you write yourself goes in `App.tsx`, beside the generated ones, not in `pages.tsx` ("A
page of your own", below). For such a page `src/web/resource-map.tsx`, generated with it,
holds each resource's form, details and client by name.

**What it looks like is in the config as well.** `"theme"` under `"web"` is a few
tokens, each of which may be left out: `mode` (`light`, `dark` or `system`), `primary` (a
colour, as `#rrggbb`), `radius` (a corner, in pixels), `density` (`comfortable` or
`compact`) and `font` (a font family as CSS writes one, and one the reader's machine has:
none is fetched). `src/web/theme.ts` is written from them on every sync, and `main.tsx`
calls it before the app is drawn. There is a sixth, `secondary`, for the other kit. It
changes nothing here, and a sync says so.

What the tokens do not reach is in `src/web/styles.css`, which is yours: every colour of
the app as a CSS variable, the light ones under `:root` and the dark ones under `.dark`.
Change a colour in both. The tokens are set over it as the app starts, so a `primary` or a
`radius` in the config is the one that counts.

**What it is drawn with is yours too.** The app is drawn with [shadcn/ui](https://ui.shadcn.com)
on Tailwind 4, and that kit is files and not a package. The components the app uses are
in `src/components/ui`, as shadcn's own tool copies them in: its "new-york" style over
`radix-ui`, as of version 4.23 of that tool. They are the project's to change and
no sync writes them again. They differ from the kit's in four things: the ring that says where
the keyboard is has its whole colour and not half of it, a button under a pointer takes a colour
of its own (`--primary-hover`) in place of a paler one that words could not be read on, a list
of choices carries the page's number (see "Serving the app"), and `tabs` holds the one
variant the app draws. Every one imports `cn` from `src/lib/utils.ts`. To add another, run
`npx shadcn@latest add <name>`: `components.json` tells it where things are.
Do not run it for one that is there, which it would replace. One that comes with
`ring-ring/50` is given `ring-ring`: at half its strength the ring is under 2 to 1 on the page.

Nothing moves as a dialog or a list opens. The kit's classes for that are in its
components and mean nothing without `tw-animate-css`, a package this project does not have.
Install it and import it in `styles.css` to have them.

`@/` in an import is `src/`. `tsconfig.json`, `vite.config.ts` and
`vitest.config.ts` each say so, for the compiler, the build and the tests.

`"layout"` on a resource says where its fields go: the sections of its form, how many
columns each is drawn in, and which fields are the columns of its table.

```json
{
  "schema": "schemas/task.json",
  "layout": {
    "form": [
      {
        "title": "Task",
        "columns": 2,
        "fields": ["title", "priority", "dueOn", "notes"],
        "wide": ["notes"]
      }
    ],
    "list": ["title", "priority", "dueOn"]
  }
}
```

A section has one, two or three columns, which become one on a narrow screen, and a field
named in `"wide"` takes a whole row. A field no section names is not dropped: it is drawn
after the sections, and the sync says which. A record is read in the same sections. Change
either key and run `npm run sync`: nothing generated is edited by hand for it.

**A record has an address.** `/tasks` is the list, and `/tasks/<key>` is one task: a
row's View goes there, the page asks the service for that record, and a link over it
leads back to the list. The address can be opened in a tab of its own, sent to somebody
and come back to. `App.tsx` reads which of the two a path is, and hands every page
`go` and `linkTo` from `src/web/router.ts`, which is the only file that touches the
browser's history: to use a router of your choosing, replace it and the line in `App.tsx`
that names it. No generated page imports one.

When something goes wrong it is said where it happened and never thrown away. A page
that could not be loaded says so in its own place, with a button to load it again. A form
the API refused shows each message under the field it is about. An address that is no
page says so, and one this viewer is not shown says that instead. If a component throws, the whole app is replaced by a
screen that says it stopped, with the error and a button to load it again
(`src/web/mount.tsx`).

**Who is looking.** `src/web/session.ts` is the one place the app's requests go out
through, and so the one place that knows who is signed in. `pages.tsx` carries each
resource's rules from the config: a page is in the navigation only for a viewer who may
list it, and its New, Edit and Remove buttons are drawn only for a viewer the rule lets
through. The API still decides; the app only stops offering what would be refused.

In a project created with open routes (`"auth": "none"`) nobody signs in, and
`session.ts` sends each request as it is. If the config is later set to ask who is
calling while `session.ts` still signs nobody in, every request would be answered 401, so
the app says exactly that on the page instead of drawing pages that cannot load. See
[Signing in](#signing-in) for the other kind.

**The address bar.** `src/web/router.ts` is the whole router: the path names the page,
Back and Forward work, and a link is an ordinary link. Whatever serves the built app must
answer every path that is not a file with `index.html`, or a page reloaded at `/tasks` is
a 404.

**In the tests.** `test/web.test.tsx` draws the app in a browser's document (jsdom) and
points it at the real API, listening on a port of its own with its records in memory. It
goes through every page `pages.tsx` lists, so a resource you add is covered by it.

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

The run signs somebody in, so it starts the development provider too, on a port of its own.
Every test presses the app's own Sign in button and answers the provider's page, as
somebody who holds every role your rules name. No test writes a token anywhere. Beside
what is above (`test/browser/signing-in.spec.ts`):

- Before anybody has signed in, no page address shows a page, a record or the names of the
  pages, and the service answers a read with 401.
- After Sign out the app shows nothing and asks for nothing, in its other tabs too, and the
  provider asks who it is again. A tab that was at the provider's page meanwhile comes back
  signed out.
- For each move that takes a role, somebody with every role but that one has no button for
  the move and is refused it by the service, 403. Then, given the role, they have the
  button and may. A move this cannot be tried on is named as a test left out.

That a sign-in which has run out is said to have is not in this run: the provider gives
every token of a run the same life. `test/sign-in.test.tsx` holds it.

The run goes by what `test/browser/callers.ts` says and by no `OIDC_` setting of your
terminal or of an env file, so it never reaches your real provider.

It is a script of its own and not part of `npm test`, and `.github/workflows/ci.yml` does
not run it. To have it there, add `npx playwright install --with-deps chromium` and
`npm run test:e2e` after the tests.

### A page of your own

A page that is no resource's list, such as the tasks that come first, is a file beside
the generated ones and a line in `App.tsx`. Nothing generated is edited, so a sync leaves
both as they are. The page is handed what a generated page is: how to reach the API, and
who is looking. Write it as `FirstPage.tsx`, beside `src/web/App.tsx`:

```tsx
import { useEffect, useState } from "react";

import { createTaskClient } from "../resources/tasks/client";
import type { TaskWire } from "../resources/tasks/client";
import type { PageProps } from "./pages";

export const FirstPage = ({ api }: PageProps) => {
  const [tasks, setTasks] = useState<readonly TaskWire[]>([]);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  useEffect(() => {
    const left = new AbortController();

    void createTaskClient({ url: `${api.url}/tasks`, fetch: api.fetch })
      .list({ filter: { priority: "high" }, limit: 100 })
      .then((reply) => {
        // An answer that comes after the page has gone is nobody's.
        if (left.signal.aborted) return;

        setTasks(reply.kind === "ok" ? reply.page.items : []);
        setProblem(reply.kind === "ok" ? undefined : "The tasks could not be loaded.");
      });

    return () => left.abort();
  }, [api]);

  return (
    <>
      <h1>First</h1>
      {problem === undefined ? null : <p role="alert">{problem}</p>}
      <ul>
        {tasks.map((task) => (
          <li key={task.id}>{task.title}</li>
        ))}
      </ul>
    </>
  );
};
```

Then give it a place in `src/web/App.tsx`, where `pages` is what the navigation and the
addresses are read from. In place of the line that imports `pages`:

```tsx
import { FirstPage } from "./FirstPage";
import { authentication, pages as generated } from "./pages";
```

and under the imports:

```tsx
/** The app's own page first, and then one for each resource. */
const pages: readonly AppPage[] = [
  { path: "/first", title: "First", shownTo: () => true, Page: FirstPage },
  ...generated,
];
```

The app opens on the first page of that list. `shownTo` says who is shown the page, and
only that: what the page asks for is refused by the routes, whoever is shown it. In a
project whose routes ask who is calling, `(viewer) => viewer.kind === "signed-in"` is the
usual answer. Under a cache (`"data"` in `formation.config.json`), what a page of your own
fetches this way is not in it: wrap it in `DataProvider` and use the hooks in the
resource's `queries.ts` to share what the other pages read.

The project's tests hold with it there. They ask about the generated pages, and what
yours means is for a test of your own.

**In place of a generated page.** The page for one record, at `/tasks/42`, is the `record`
of its resource's entry in that list. To draw one resource's records your own way, write
the page as `RecordPage.tsx`, beside `FirstPage.tsx`:

```tsx
import { useMemo } from "react";

import { createTaskClient } from "../resources/tasks/client";
import { useTaskDetailsPage } from "../resources/tasks/useTaskDetailsPage";
import type { RecordPageProps } from "./pages";

export const RecordPage = ({ api, navigation, id }: RecordPageProps) => {
  const client = useMemo(
    () => createTaskClient({ url: `${api.url}/tasks`, fetch: api.fetch }),
    [api],
  );
  // What the generated page asks with: the record, or what is said in place of it.
  const { record, loading, problem } = useTaskDetailsPage({ client, id });
  const back = navigation?.linkTo("/tasks");

  return (
    <>
      {back === undefined ? null : (
        <a href={back.href} onClick={back.onClick}>
          Tasks
        </a>
      )}
      {loading ? <p role="status">Loading...</p> : null}
      {problem === undefined ? null : <p role="alert">{problem}</p>}
      {record === undefined ? null : <h1>{record.title}</h1>}
    </>
  );
};
```

Import it as `FirstPage` is imported, keep the entry, and give it your page:

```tsx
/** The generated pages, with one task drawn by a page of this project's own. */
const pages: readonly AppPage[] = generated.map((page) =>
  page.path === "/tasks" && page.record !== undefined
    ? { ...page, record: { ...page.record, Page: RecordPage } }
    : page,
);
```

`RecordPage` is handed what `FirstPage` is, and `id`: the record's key, as the address
holds it. Who is shown it stays what the config says. The project's tests ask of it what
they ask of the page it replaces: a link back to the list, called by the list's name,
nothing said to be loading once the record is there, and an alert that begins "There is no"
at an address no record is at. The hook answers the last two, in the generated page's own
words. Under a cache it reads through the cache: wrap what the page draws in
`DataProvider`, as a page of your own that fetches is wrapped.

## Signing in

This section is about a project created with `--auth oidc`, and at its end about one
created with `--auth client-certificate`. One created with open routes has none of the
files it names.

Somebody signs in at an identity provider (Keycloak, Entra ID, Okta: anything that speaks
OpenID Connect), not here. The app sends the browser to the provider, which does whatever
signing in takes there (a password, a second factor, a certificate on a card), and the
browser comes back with a token. `src/web/session.ts` is the app's half of that and
`src/auth.ts` is the service's, which checks the token on every request. Four things are
decided in `session.ts`:

- The app is a public client using the authorization code flow with PKCE. It holds no
  secret, because a browser cannot keep one.
- The token is kept in memory and nowhere else: not in `localStorage`, where any script on
  the page could read it for as long as it is good. Loading the app again asks the
  provider again, without a click, and the provider answers at once while its own sign-in
  still holds.
- Who the viewer is, and the roles they hold, is asked of the service (`/whoami`) and not
  read out of the token. The buttons the app offers follow what the service says.
- Signing out signs out the app's other tabs in the same browser. A tab that is loaded is
  told, and draws nothing more. One that is at the provider, or on its way there or back,
  reads when the sign-out was (a time in `localStorage`, and nothing of who) and does not
  finish a sign-in begun before it. The service is told nothing: a token is good there
  until it runs out, whoever holds it.

When a token runs out, the next request any page makes is answered 401, and the app goes
back to asking the viewer to sign in, saying that the sign-in ran out. The service checks
a token itself and asks the provider nothing about it, so a sign-in taken away at the
provider goes on being taken here until its token runs out. How long that is, the
provider sets. If somebody signs in and the service does not know them, the app
says that the two halves are pointed at different providers, since signing in again would
end the same way.

**While developing**, `npm run dev` starts a provider with the rest, at
`http://localhost:9090` (`dev/identity.ts`), and points both halves at it. It asks for no
password: its page asks who you are and which roles you hold, and believes you. That makes
trying the app as a maintainer and then as somebody with no role two clicks, and makes it
unfit for anything else. It listens on this machine only, sends a browser back only to
this machine, and forgets every token it signed when it stops. The roles its page offers
are the ones the rules in `formation.config.json` name. Start it with
`IDENTITY_LIFETIME=30` to see what the app does when a sign-in runs out after half a
minute.

**A script signs in as itself**, with nobody at a browser. Name it in `dev.env`, on
one line, with the roles it gets:

```bash
DEV_CLIENTS='[{"id":"nightly","secret":"development-only-nightly","roles":["maintainer"]}]'
```

Start `npm run dev` again, ask the provider for a token, and send it as a person's is sent:

```bash
curl http://localhost:9090/token -d grant_type=client_credentials \
  -d client_id=nightly -d client_secret=development-only-nightly
```

The answer's `access_token` goes in an `Authorization: Bearer` header. The service checks
it exactly as it checks a person's and takes the script to be `client:nightly`, a name
nobody can sign in at the page under; the token also says `"gty": "client-credentials"`. No
script can sign in until `dev.env` names one, and a request from a page in a browser is
refused. This is the development provider's (`dev/clients.ts`) and is not deployed. The
secret is in the repository and is worth nothing anywhere else, which is why it has to
begin with `development-only-`. A real client, with a secret that is one, is made at the
provider you deploy with, and is never named here.

**With a real provider**, set these and `npm run dev` starts no provider of its own:

| Setting               | Read by     | What it is                                                        |
| --------------------- | ----------- | ----------------------------------------------------------------- |
| `OIDC_ISSUER`         | the service | the provider, exactly as its tokens name it                       |
| `OIDC_AUDIENCE`       | the service | who a token must be meant for: the service's name at the provider |
| `OIDC_JWKS_URL`       | the service | where the provider publishes its signing keys                     |
| `VITE_OIDC_ISSUER`    | the app     | the same provider                                                 |
| `VITE_OIDC_CLIENT_ID` | the app     | the app's name at the provider: a public client                   |
| `VITE_OIDC_SCOPE`     | the app     | what to ask for. Default `openid`                                 |

At the provider, the app is a public client with the app's own address (its origin, with
`/`) as a redirect URI, and its tokens have to name the service as their audience.

The `VITE_` settings are for `npm run dev`, and are read when the app is built. A
deployed app is not built for a provider: it is told, by what serves it, from that
process's own `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_SCOPE` (see
[Serving the app](#serving-the-app)). `OIDC_ISSUER` is the name the service reads too, so
one setting given to both cannot name two providers.

`test/sign-in.test.tsx` takes somebody from the Sign in button to a page with nothing
stood in for: the app, the development provider, and the service checking that provider's
tokens.

### With a certificate

In a project created with `--auth client-certificate` nobody signs in on a page. Whoever
is looking is whoever the browser's certificate says (a smart card's, for one). The
browser shows it to the proxy in front of the app while it connects, the proxy checks it
and tells the service whose it was, and `src/auth.ts` reads that
([Who is calling](#who-is-calling)). `src/web/session.ts` is the app's half, and there is
little of it:

- Who the viewer is, and the roles they hold, is asked of the service (`/whoami`). A page
  cannot read the certificate its own connection was made with.
- Nothing is kept in the page: no token, and so nothing for a script to take.
- There is no Sign out. A page cannot take a certificate back from a connection, so the
  app does not offer a button that would only seem to.
- Somebody the service does not know is told so, and told that which certificate is
  shown is between the browser and the proxy. The button asks the service again.

The bar shows the certificate's subject whole. It is long, and it is exactly what
`CLIENT_CERT_ROLES` is written against, so somebody missing a role can read off what to
ask for.

**While developing** there is no proxy and no certificate, so `npm run dev` has the
development server say who you are in the proxy's place (`vite.config.ts`,
`scripts/dev.mjs`): a made-up subject that holds every role `formation.config.json`
names. `DEV_CLIENT_SUBJECT` makes you somebody else, `DEV_CLIENT_SUBJECT=nobody` shows
what somebody with no certificate is shown, and `CLIENT_CERT_ROLES` gives out fewer
roles. It says who issued your certificate too, a made-up authority
(`DEV_CLIENT_ISSUER`) that the service is told is the one whose certificates count, so
that what runs on your machine is the check and not the arrangement without it. Set
`CLIENT_CERT_ISSUERS` to a list that authority is not on to see what a certificate from
the wrong one is shown: the same as nobody. None of that is in the built app: what
serves it (`src/web-server.ts`) writes no such header.

**Deployed**, the proxy stands in front of what serves the app and not in front of the
service: requests under `/api` are handed on with the proxy's headers as they came, line
for line. So it is the app's port that the proxy alone must reach (`base/identity.yaml`
has that policy written out), and the app alone that reaches the service
(`base/web.yaml`).

What serves the app hands on a header only when it was told of it, so it has to be told
which headers the proxy writes, and is told by the settings the service is told them by:
`CLIENT_CERT_SUBJECT_HEADER`, `CLIENT_CERT_ISSUER_HEADER` and
`CLIENT_CERT_VERIFIED_HEADER`. `compose.yaml` hands them to both containers from your
shell, and `base/web.yaml` reads the ConfigMap the server reads. Told none, it hands on
nothing that says who is calling, and everybody is nobody:
[Serving the app](#serving-the-app) has the rest.

`test/certificate.test.tsx` draws the app behind a stand-in for the proxy, for somebody
it knows, somebody it does not, and somebody it stops knowing.

## Add a resource

Write a schema (JSON Schema, an OpenAPI document or a Zod module) with at least one
property, then:

```bash
npx formation add schemas/customer.json
npm run migrate
```

While `npm run dev` is running on the embedded database, leave the second line out: it
applies the migration itself, unless the migration deletes data (see [When a schema changes](#when-a-schema-changes)).

That adds it to `formation.config.json`, generates `src/resources/customers/`, mounts it in
`src/app.ts`, lists its page in `src/web/pages.tsx`, and writes a migration that creates its
table. The app has a Customers tab the next time it is drawn.

To change a resource, change its schema and run `npm run sync`. The schema decides the
output:

| To get this                        | Write this in the schema                                |
| ---------------------------------- | ------------------------------------------------------- |
| a field the client may not send    | `"readOnly": true`                                      |
| a timestamp the server stamps      | a read-only date-time named `createdAt`, `updatedAt`    |
| a value the server sets itself     | `"readOnly": true` and a `"default"`, not in `required` |
| a default when a field is left out | `"default"` on a field that is not required             |
| a check constraint in the table    | `minimum`, `maximum`, `minLength`, `maxLength`          |
| a key other than a generated `id`  | `"key": "sku"` on the resource in the config file       |

One kind of field needs your code. A field that is read-only and listed in `required`, and
is neither the key nor one of the timestamps, has no value formation can know. The run
warns about it (`resource/managed-unfilled`), and `memoryRepositories` and
`postgresRepositories` in `src/app.ts` then take a `managed` argument: for each such
resource, a function that is handed the input and returns those fields. `src/server.ts`
and `test/app.test.ts` are yours and are not regenerated, so they stop compiling until you
edit them to pass it. For a `documents` resource whose `owner` is such a field, in
`src/server.ts`:

```ts
const managed = { documents: () => ({ owner: "someone" }) };

createApp(postgresRepositories(database.client, managed), INFO, identify, undefined, {
  leaving: leaving.signal,
});
```

That is the call the file already has, with `managed` added and nothing else changed. Keep
the rest: without `identify` the app is not told who is calling, and without `leaving` a
stop waits for whoever is following a list. In the tests it is
`memoryRepositories(managed)`.

## When a schema changes

`npm run sync` compares the tables your schemas now describe with the ones the last
migration left behind (`migrations/snapshot.json`) and, if they differ, writes the
difference as the next numbered file in `migrations/`.

```bash
npm run sync       # writes, say, migrations/0002_alter_tasks.sql
npm run migrate    # applies what this database has not had
```

**Read a migration before you run it.** It is written once and never regenerated, so it is
the place to correct it. What it is unsure of is a comment above the statement it is
about:

- A migration that deletes data says so at the top, under `DESTROYS DATA`.
- A column that vanished and one that appeared are written as a drop and an add. If you
  renamed the field, the data goes with the old column unless you replace both with the
  statements the file lists, commented out, under `If it was "<the old column>":`. That
  is the `rename column` and a `rename constraint` for each of the column's checks, which
  are named after it.
- A new required column fails on a table that has rows, on purpose. Give it a default in
  the migration, or add it nullable, fill it, and set it `not null`.
- A change of type that cannot be converted without risk to what is stored, and any change
  of key, is not attempted. It is a `TODO(formation)` block with its statements commented
  out, and the run warns `migration/not-attempted`. Until you finish it by hand, the table
  disagrees with the schema.

Each file is applied as one transaction: if any statement fails, none of it happened, and
it runs again from the top once fixed. That holds for a file with no `BEGIN`, `COMMIT` or
`ROLLBACK` of its own and no statement that cannot run inside a transaction
(`CREATE INDEX CONCURRENTLY`, `VACUUM`): run one of those by hand, against the database.

A migration you write yourself is named like `0007_add_index.sql`: four digits, an
underscore, then lower-case letters, digits and underscores. A `.sql` file in
`migrations/` named any other way is reported and never run.

`migrations/snapshot.json` is formation's record of the tables the last migration left
behind, and the next migration is worked out from it. Commit it, and do not edit it. If it
goes missing while migrations are there, `npm run sync` stops and says how to recover.

Starting the server sets up a database that has no tables at all. It never changes any
other, `npm run dev` on the embedded database apart: with migrations pending it stops and
tells you to run `npm run migrate`. That includes a database that has tables and no record
of what was applied to it (one restored without its `formation_migrations` table, say),
which only `npm run migrate` migrates.

`npm run dev` with no `DATABASE_URL` is the exception. It applies what is pending to the
embedded database in `.data/`, and starts again when a file arrives in `migrations/` or
changes, so the API is back by itself after `npm run sync` or `formation add`. It names
each file before it applies it. Read each one all the same, before you commit it. One you
correct after it was applied is not applied again: delete `.data/` and the next start makes
the database afresh. A migration that fails stops the API with the file, what Postgres said
and, where Postgres says where, the line. Saving a corrected file starts it again.

**A migration that deletes data waits for you**, there too. With one pending, `npm run dev`
applies nothing, says which file it is and what would go, and lets the database go. If you
renamed the field, put the file's own statements for that in the place of the add and the
drop, and take out its `DESTROYS DATA` lines last: at that save it is applied, and the data
kept. If the data is to go, run `npm run migrate` in another terminal. Either way the API is
back by itself. At any other time do not run `npm run migrate` beside `npm run dev` on the
embedded database: a database in a folder is one process's at a time.

A file waits while a line of it starts `-- DESTROYS DATA`, and while a statement in it drops
a table or a column, truncates, or deletes rows, whatever its comments say. So taking out
the header alone applies nothing, and `npm run migrate` is the one way to have such a
statement run. Take the header out last all the same. A file with neither the header nor the
drop is applied as it is at that save: before the rename is in it, that leaves what was
written in the old column, and the file is not applied again.

The statements are read and not run. An `update` that writes over what was there, or a
function that deletes when it is called, is not seen. Start a migration of your own that has
one with `-- DESTROYS DATA`, and it waits too.

With `DATABASE_URL` set, `npm run dev` changes nothing that `npm start` would not. With
migrations pending it waits, where `npm start` ends: run `npm run migrate` with the same
`DATABASE_URL`, and the API is back by itself.

**A page that is open stays right through this.** While the API is away, the development
server (`vite.config.ts`) holds what the page asks for, up to half a minute, and passes it
on once the API is there. So after `npm run sync` an open page has the new field, with its
values, and is not loaded again by hand. Where the API stays away for three seconds, because
it was never started or stopped on an error, the development server says so once in the
terminal: a page that only waits says nothing of why. That is while you develop. In front of
a deployed API that is away, a page says that it could not load, with a button to load it
again.

A database that has had migrations `migrations/` does not hold is one a later version of
this project migrated. The server says which they are and starts: that is what going back
a version is.

Two migrators started at once (two replicas over a new database, a deploy step run twice)
do not collide. A run holds a Postgres advisory lock for as long as it takes. The second
says that it is waiting, and again every half minute, then finds nothing to do and says
so. It waits for as long as the first takes: what runs it (a Job, a deploy step) has a
deadline of its own to give it. A server that had to wait before setting up an empty
database looks again once it holds the lock, and where the database is no longer empty it
does what it does for any other: starts if nothing is pending, and refuses if something
is. A server that refuses may be looking at a migration still running, and says so.

The lock is on the database, whichever schema the tables are in, and it is the
session's. A migrator that is killed leaves nothing locked once the statement it was in
the middle of has ended. A pooler in transaction mode (PgBouncer) is the one thing that
strands it: the lock is taken on one of the pooler's connections and let go on another,
where there is nothing to let go, and every later run waits until the pooler closes the
first. A run reads Postgres's answer to its letting go, and one that is answered there
was nothing to let go has failed, whatever it applied: `npm run migrate` exits 1, and a
server that was setting up an empty database does not start. Each says what it applied,
which stays applied, that the lock is still held on another session, and how it goes:
the pooler closing that connection, or the session being ended (`pg_terminate_backend`).
Not every such mistake can be seen that way. Two runs that a pooler puts on one of its
connections are one session to Postgres: both are answered that they hold the lock, and
that they let it go, and they migrate at once. Migrations need one session from start to
finish: a connection that goes to Postgres itself, or a pooler in session mode.

A run that something other than a migration stopped says so in one line and exits 1: the
connection lost, the session ended from the other side, or a statement stopped by a
limit on how long it may wait for a lock or run (`lock_timeout`, `statement_timeout`). A
migration that fails is reported by the name of its file, with everything Postgres said of
it. Its line is there where Postgres says where, which it does for a word out of place, or
for a function or a type that is not there. It gives no place for what it finds as a
statement runs: a table that is there already, a column to drop that is not, a null in a
column that takes none, or a row that breaks a check.

## Who is calling

`"auth"` under `"server"` in `formation.config.json` says whether this service asks, and
each resource's `"access"` says who may do what to it:

```json
{
  "server": { "auth": "oidc" },
  "resources": [
    {
      "schema": "schemas/task.json",
      "access": {
        "list": "anyone",
        "read": "signed-in",
        "write": ["maintainer"],
        "delete": ["admin"]
      }
    }
  ]
}
```

| `"auth"`             | What it means                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `none`               | Nobody is asked who they are, and every route is open. No resource has an `"access"`.         |
| `oidc`               | A request carries a token signed by an identity provider, as `Authorization: Bearer <token>`. |
| `client-certificate` | A proxy in front checks the caller's certificate, and says whose it was in a header.          |

A rule is `"anyone"`, `"signed-in"` (whoever the service could identify) or a list of
roles, any one of which is enough. `"read"` covers reading one record and listing them,
`"write"` covers creating, changing and deleting, and a rule named for one operation
(`"list"`, `"read"`, `"create"`, `"update"`, `"delete"`) is used for it in place of those.
A `PATCH` is an update.

Nothing is allowed by being left out. With `"auth"` set, `npm run sync` stops, writing
nothing, at a resource with no `"access"` and at an operation no rule covers. A resource
added with `formation add` is given `{ "read": "signed-in", "write": "signed-in" }`, in the
config, where it can be read and tightened.

A rule under `"access"` is about an operation on a resource, and knows nothing of the
record. Which of a resource's records a caller is given is said beside it, under
`"records"`: `"read"` is which of them a caller sees and `"write"` which they may change,
each `"all"` or the name of the field that says whose a record is. A record that is not a
caller's to read is answered as one that is not there. Which fields can be named is in
[formation's README](https://github.com/Scrumrot/formationjs#who-may-call-it). The pages
of the app go by the same rule: Edit and Remove are not offered on a record the service
would refuse to change for whoever is signed in. The service decides either way.

The rules are enforced in the generated handlers (`src/resources/<name>/handlers.ts`), the
first thing each one does, and so they hold whichever web framework is in front. A request
the service cannot identify is answered `401` with a `WWW-Authenticate` header, and one
from a caller who holds none of the roles asked for is answered `403`. `/health` is always
open, and so is `/openapi.json`, which says of each operation whether it asks.

So is `/whoami`, which the app answers itself wherever `"auth"` is set. It answers every
request with who the service takes its sender to be: `{ "kind": "anonymous" }`, or
`{ "kind": "identified", "subject": "...", "roles": ["..."] }`, with an `"issuer"` beside
them where the service holds a caller to who issued their certificate. It is what an app
drawn for a person asks before it draws anything, so that the roles it goes by are the
ones the routes go by and no second reading of a token exists to disagree with them. No
resource can be served there in a project that asks.

How a caller is identified is `src/auth.ts`, which is yours. In a project created with
`--auth oidc` it checks the token's signature against the provider's published keys, and
that it comes from the provider this service trusts, is meant for this service and has not
expired. It reads these settings from the environment when the server starts, and the
server does not start without the first three:

| Setting                   | What it is                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OIDC_ISSUER`             | the provider, exactly as its tokens name it (`iss`)                                                                                                                                                           |
| `OIDC_AUDIENCE`           | who a token must be meant for (`aud`): this service's name at the provider, which is its own and not an application's client id                                                                               |
| `OIDC_JWKS_URL`           | where the provider publishes its signing keys, over `https://`                                                                                                                                                |
| `OIDC_ROLES_CLAIM`        | optional. Where in a token the caller's roles are, as a dotted path. Left out, the roles they hold at this service alone: `roles` under `OIDC_AUDIENCE`'s name under `resource_access` (Keycloak). See below. |
| `OIDC_TOKEN_TYPE`         | optional. `at+jwt`, to take a token only when its header says it is an access token (RFC 9068). See below.                                                                                                    |
| `OIDC_AUTHORIZED_PARTIES` | optional. The client ids whose tokens are taken, with commas between. See below.                                                                                                                              |
| `OIDC_CA_FILE`            | optional. A PEM file of the authorities believed about the provider's own certificate when its keys are fetched, in place of the public ones Node ships with. See below.                                      |
| `OIDC_JWKS_UNENCRYPTED`   | optional, and for development only: the host of an `http://` `OIDC_JWKS_URL` in another container, said again. See below.                                                                                     |

The service never sees a password or a smart card. Signing in, with whatever it takes (a
certificate on a card, a second factor), is the identity provider's, and what reaches this
service is the provider's signed statement of who that was. `compose.yaml` hands the
settings on from your shell or a `.env` file, and `deploy/kubernetes/base/api.yaml` reads
them from a ConfigMap named `formationjs-example-golden-app-fullstack-sh-identity`, which a project that asks nobody does not
need to have. The app reads the same ConfigMap (`web.yaml`): `OIDC_ISSUER` from it, as
the service does, and `OIDC_CLIENT_ID`, which is its own.

**Which token.** A provider signs more than one kind of token with the same keys. When
somebody signs in to an application, the application is handed an ID token: the
provider's statement, to that application, of who signed in. It is not permission to call
anything, and a service that took one would be called by whoever an application showed it
to. A token does not have to say which kind it is, and no one mark is on every provider's
ID token. `src/auth.ts` goes by the marks it knows, and refuses a token that

- says in its header that it is anything but a JWT or an access token (a `typ` other
  than `JWT` or `at+jwt`, with `application/` before it or without, in letters of
  either case),
- says among its claims that it is anything but `Bearer` (a `typ` there is Keycloak's
  own: it writes `ID` in an ID token, and `DPoP` in a token that is good only with a
  proof of possession, which this service does not check),
- says among its claims that it is for anything but `access` (a `token_use` there is
  Amazon Cognito's own: it writes `id` in an ID token, and marks one in no other way),
  or
- carries `at_hash` or `c_hash`, which OpenID Connect defines for an ID token and for
  nothing else.

It also refuses a token that carries `cnf`, which is not an ID token's mark. It binds a
token to a key, and such a token is good only with a proof that whoever sends it has that
key: a DPoP proof, or the certificate the connection was made with. This service checks
no such proof, so a project whose provider issues DPoP or certificate-bound tokens cannot
use this template as it is.

A caller with such a token is answered as with any token that will not do: `401`, and
nothing of why. Why is on the server's output, once for each reason and for the first
twenty of them, and never the token. What a token said is shown there in plain
characters, and 64 of them at most.

That does not refuse an ID token that carries none of those marks, and a provider may
sign one. What does is the audience. An ID token names the application it was issued to in
`aud`, so give this service a name of its own at the provider for `OIDC_AUDIENCE`, and
never the client id an application signs people in with. Two settings close what is left,
where the provider allows:

- `OIDC_TOKEN_TYPE=at+jwt` takes a token only when its header says it is an access
  token (`at+jwt` or `application/at+jwt`), which is how RFC 9068 tells the two apart
  for good. The provider has to be set to issue such tokens: against one that is not,
  every caller is refused. With anything else in the setting the server does not start.
- `OIDC_AUTHORIZED_PARTIES=web-app,cli` takes a token only when it was issued to one of
  the clients listed: its `azp`, or its `client_id` where it has no `azp`. A token that
  names neither is refused, and that is every token of a provider that names the client
  some other way (Okta writes `cid`, and Entra ID `appid` in its version 1 tokens): do
  not set it against one. With an entry that is empty the server does not start.

One case nothing above is sure to close: a provider that knows the application and the
service as one thing, as one app registration in Entra ID that is both. Its ID token
names this service in `aud`, says `JWT` in its header and carries none of the marks, and
it is taken. Register the service on its own there.

**Whose roles.** With `OIDC_ROLES_CLAIM` left out, a caller's roles are the ones they hold
at this service and nowhere else: `roles`, under the name `OIDC_AUDIENCE` holds, under
`resource_access`, which is where Keycloak puts the roles of one client. The audience is
taken as one name, dots and slashes included. A realm's roles (`realm_access.roles`) are
not read unless the setting says so, because they are every service's at once: somebody
made a `maintainer` there for another service would be one here. They were what a project
read when the setting was left out, before, so a project that goes by them sets
`OIDC_ROLES_CLAIM=realm_access.roles` to go on doing so. Without it, a caller whose roles
are only the realm's is signed in with none, and is answered `403` wherever a role is
asked for. The setting is a dotted path, one name to a step, so it cannot name a claim
whose own name has a dot in it (`https://example.com/roles`).

`OIDC_JWKS_URL` is an `https://` address. The keys are the whole of what the service
believes, and keys that come unencrypted are keys whoever is on the way can replace with
their own. An `http://` address is taken for a provider on the machine the service is
being written on (`localhost`, `127.0.0.1`, `[::1]`) and for no other: with one anywhere
else, a host inside the cluster or a private network included, the server does not start,
and says why. Neither does it with an address that is not one of the two.

There is one way to say otherwise, and it is for development only. A provider run in the
next container (`http://keycloak:8080`, under compose or in a local cluster) has no
certificate to offer, and is not on the machine the service runs on. Set
`OIDC_JWKS_UNENCRYPTED` to the host of `OIDC_JWKS_URL`, exactly as that address writes
it, port included (`keycloak:8080`), and the service fetches the keys from there over
plain `http://`, and warns that it does every time it starts. It is the host, and not a
yes, so that it cannot be left on: point `OIDC_JWKS_URL` at any other host and the two no
longer agree, and the server does not start. Nor does it start with the setting beside an
`https://` address or one on this machine, where nothing is given up, so that one left
behind is noticed. Nothing here sets it, and it is not for anywhere a real person signs
in: whoever is on the network between the service and that host can answer with keys of
their own, and sign in as anybody.

**Whose word is taken for the provider's certificate.** The keys come over HTTPS, and as
the project is created the server believes the public authorities Node ships with about
who is answering. A provider inside an organisation answers with a certificate the
organisation's own authority signed, which no public list has. Its keys are then not
fetched, and a request that carries a token is answered `500`. Name a file of that
authority's certificates in `OIDC_CA_FILE`, and they are believed in place of the public
ones, for fetching the keys and for nothing else the server connects to. What goes in the
file is the authority's own certificate as PEM, the one at the top that is signed by
itself, and after it any between that and the provider's own that the provider does not
send. The server reads it once, as it starts: with a file it cannot read, or one that
holds no certificate, it does not start, and says which.

Node has a setting of its own that looks like this one and is not: `NODE_EXTRA_CA_CERTS`
adds authorities to the public ones, where this file takes their place, and adds them
for every connection the process makes, the database's included. With `OIDC_CA_FILE` set
it is not read for the keys at all. And with the file set the keys are fetched a little
differently, which `src/auth.ts` says in full (`keysBelieving`): no proxy is gone
through, whatever Node has been told of one (`NODE_USE_ENV_PROXY`), and an answer of
more than a megabyte is given up on.

Where the file is depends on where the server runs:

- Under `npm run dev` or `npm start`, anywhere on the machine:
  `OIDC_CA_FILE=/path/to/authority.pem`.
- In compose the setting is a path inside the container, so the container has to be given
  the file as well. `compose.yaml` has the lines for that behind a `#`: put the
  certificate at `deploy/identity-ca.pem`, take the `#` off, and set
  `OIDC_CA_FILE=/etc/identity-ca/ca.pem`.
- On Kubernetes the file is a ConfigMap named `formationjs-example-golden-app-fullstack-sh-identity-ca`, which
  `deploy/kubernetes/base/api.yaml` mounts at `/etc/identity-ca` wherever there is one. A
  project with none runs as it did. `deploy/kubernetes/base/identity.yaml` writes that
  ConfigMap out, with the setting beside the others, and says what a server says when it
  has one and not the other. `deploy/kubernetes/local/identity.yaml` and
  `deploy/kubernetes/aws/identity.yaml` offer both behind a second `#`. A server reads
  the file when it starts and not again: after either ConfigMap is made or changed,
  `kubectl rollout restart deployment/formationjs-example-golden-app-fullstack-sh --namespace formationjs-example-golden-app-fullstack-sh` starts the servers
  again.

What has been tried is in the tests of a project created with `--auth oidc`
(`test/auth.test.ts`), which make an authority and a provider it signed for: the keys are
not fetched untold, are with the file, and are not with another authority's in it. What has
not been tried is a real organisation's certificates, and a pod reading the file on a
cluster. What these manifests build has been read as text, and no server has been started
from them with such a provider beside it.

In a project created with `--auth client-certificate`, `src/auth.ts` checks nothing
itself. A proxy in front of the project (a gateway, an Ingress controller, a cloud's load
balancer) ends the TLS connection, asks the caller for a certificate, checks it against
the authorities it trusts and against what they have revoked, and passes the request on
with headers that say whose certificate it was and who issued it. `src/auth.ts` reads those
headers. It is how a smart card signs somebody in with no identity provider in between.
It reads these when the server starts, and the server does not start without the first:

| Setting                       | What it is                                                                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLIENT_CERT_SUBJECT_HEADER`  | the header the proxy writes the certificate's subject in. For an AWS Application Load Balancer that verifies, `X-Amzn-Mtls-Clientcert-Subject`                             |
| `CLIENT_CERT_ISSUER_HEADER`   | with the next, or not at all. The header the proxy writes the certificate's issuer in. For an AWS Application Load Balancer that verifies, `X-Amzn-Mtls-Clientcert-Issuer` |
| `CLIENT_CERT_ISSUERS`         | with the one before, or not at all. The issuers whose certificates sign people in, as a JSON list of names: `["<issuer>"]`                                                 |
| `CLIENT_CERT_VERIFIED_HEADER` | optional. The header in which the proxy says whether the certificate held, for a proxy that can pass a request on either way                                               |
| `CLIENT_CERT_VERIFIED_VALUE`  | optional. What that header says of a certificate that held. Default `SUCCESS`, which is nginx's word. Set without that header, the server does not start                   |
| `CLIENT_CERT_ROLES`           | optional. Who has which roles, as JSON: `{ "<subject>": ["maintainer"] }`                                                                                                  |

The caller is the certificate's subject, whole, exactly as the proxy wrote it, such as
`CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US`. That is what
`/api/whoami` answers, what the record of who changed what holds, and what
`CLIENT_CERT_ROLES` is written against. It is never taken apart to find a name or a
number in it: proxies write a subject out differently, and a reader that gets one of them
wrong takes one person for another. A certificate says who somebody is and nothing of
what they may do here, so the roles are written down where the service is deployed, and
somebody who is not listed is signed in with no roles. They are read once, when the
server starts, which suits a few people and a prototype: `rolesIn` in `src/auth.ts` is
the function to replace with a table or a directory.

**Say whose certificates count.** A subject is only a name. Unless you know otherwise
of yours, a proxy lets through every certificate that any authority in its trust bundle
signed, whatever the certificate is for, and any of those authorities can write any
subject. So in a bundle of more than
one authority (the ones that issue to people beside the ones for email, devices and
software under the same root, or yours and a partner's) a certificate from the wrong one
that carries somebody's subject is that somebody, with their roles.
`CLIENT_CERT_ISSUER_HEADER` and `CLIENT_CERT_ISSUERS` are what stops that: a caller is
somebody only when the issuer the proxy names is one of the names listed, compared whole
and exactly, spaces and tabs at either end aside. A certificate from any other issuer, or
a request that names none, is nobody's. The issuer a caller was let in under is in what
`/api/whoami` answers (`"issuer"`) and on the record of everything they change. Who
somebody is stays the subject, and the roles stay written against the subject alone:
somebody whose card is issued again by another of the listed authorities keeps their
roles.

Set both, or neither. The server does not start on one without the other, on a list with
nothing in it, or on one that is not a JSON list of names. Nor on a name that holds a
character that is not printable ASCII (a letter with an accent, a tab, a no-break space
pasted in from a document): an issuer is read from the proxy's header in those characters
alone, so such a name could never match, and the server says which name it is. A name on
the list is the issuer exactly as this proxy writes it, for the reason a subject is. To
find it, list what you expect, sign in with a real certificate and ask `/api/whoami`: an
answer that names you has the issuer in it. An answer of nobody means the name as listed
is not the name as written, and the server has said so in its output, with the name as
the proxy wrote it, to be copied from there. It says so once for each issuer, for the
first twenty in a run, and then once that it will show no more: somebody with a
certificate from another authority cannot fill the output by asking again. A name that
never matches signs nobody in. It never signs everybody in.

With neither set the issuer is not read, and a caller is whoever the subject says. The
server says so in its output every time it starts: that every certificate the proxy
vouches for signs its holder in, whichever authority issued it. That is right for one
arrangement and no other: a proxy whose trust bundle holds one
authority, which signs for nothing but the people meant to sign in. It is an assumption
about the proxy that nothing in the service can check, so say whose certificates count
wherever the bundle is, or could come to be, more than that. And it is a check of a name
the proxy read off the certificate, not a second check of the signature: keep the bundle
itself to authorities that would not sign under one another's names. `src/auth.ts` has the
whole of it.

**The service believes those headers, so whoever can send it one is whoever they say
they are.** Two things have to be true where it runs, and neither can be checked from
inside it:

- Nothing but the proxy reaches the project. On Kubernetes that is `base/network.yaml`,
  which lets nothing in, and one policy that lets the proxy in and nothing wider:
  `base/identity.yaml` has it written out, for the overlay that adds the proxy. It also
  takes a cluster that enforces policies, and
  [Who the pods may talk to](#who-the-pods-may-talk-to) has the line that tells.
- The proxy writes those headers itself on every request, over whatever a client sent
  under the same names. Not every proxy's documentation says that it does, so find out,
  for each header the service is told to read. Send a request through the proxy with the
  subject's header already set to somebody else, and see who `/api/whoami` says you are: it
  has to be you. Then the issuer's, which is the one a proxy may not write at all. With a
  certificate from an authority the proxy trusts and you have not listed, send the
  issuer's header set to an issuer that is listed: the answer has to be nobody. A proxy
  that writes the subject and leaves the issuer to the caller makes the list check
  nothing. With no such certificate to hand, send your own with the issuer's header set
  to a name that is not listed: you have to be let in all the same, under your
  certificate's own issuer, and an answer of nobody means the proxy handed yours on. The
  same for the verdict's header, where one is read.

Nothing in `compose.yaml` is such a proxy. Its ports are published on this machine
alone, and whatever runs on the machine can send any header it likes, so with this way of
asking it is for trying the project and not for running it. While developing, `npm run dev` stands in for the proxy:
[Signing in](#signing-in) says how. To be somebody to the service with neither, start it
alone, say which headers, and send them yourself:

```bash
CLIENT_CERT_SUBJECT_HEADER=x-client-subject \
CLIENT_CERT_ISSUER_HEADER=x-client-issuer \
CLIENT_CERT_ISSUERS='["CN=MY AUTHORITY"]' \
  npm run dev:api
curl -H 'x-client-subject: CN=ME' -H 'x-client-issuer: CN=MY AUTHORITY' http://localhost:3000/whoami
```

Leave the issuer's header off the request, or name another authority in it, and the
answer is nobody.

This has been run behind one real proxy, AWS's load balancer ([A way in](#a-way-in)),
with certificates made for the purpose, and never with a real card. The project's tests
stand where the proxy would be and write what one writes.

Whichever way callers are identified, a header that says who is calling counts only when
it arrives once. A request with two `Authorization` headers, or two of a header the proxy
writes, is read as carrying none, and its sender is nobody. A proxy that adds its header
beside the caller's own, where it should have written over it, hands on both: one of the
two is the caller's, and nothing says which. The generated routes tell that from the
request as Node's HTTP server took it in, which is what serves the service
(`src/listen.ts`), and the project's tests ask over a socket for that reason.

Two more things make such a header one that was not sent, for the same reason: what the
routes read has to be all of what was sent. One is a request of a hundred header lines or
more. Node's server may keep a request's header lines up to a count and drop the rest
without a word, so past that count the lines it kept say nothing of a repeat among the
ones it dropped. No honest request has a hundred, so the sender of one is nobody, to
every header that says who is calling. The number is `HEADER_LINES` in the generated
routes, and it holds for as long as the server's own count (`maxHeadersCount`; 22.14 left
as it comes was seen to keep 1,023, and 22.23 and 26.13 refuse a request of more than a
thousand themselves) is not set below it. The other is a
value that holds anything but printable ASCII, spaces and tabs: a subject, an issuer or a
token with any other byte in it is not read, and `src/auth.ts` lets go of the spaces and
tabs at a value's ends and of nothing else. The Rust templates read a header the same
way, so a service rewritten from one to the other takes the same request for the same
caller.

**All of that holds through what serves the app, which is how a deployed request
arrives.** `src/front.ts` hands `/api` on with the lines of a header as they arrived
(`rawHeaders`, and not the headers as Node puts them together, in which two of one name
are already one): every line of it, in order, a repeat as a repeat, each name as it was
written. So the service is handed two subjects as two and two `Authorization` headers as
two, and rules on them as above. Which headers it hands on at all is a list, and the one
that says who is calling is on it only by how the project asks: `Authorization` with
`--auth oidc`, the headers the service's own settings name with
`--auth client-certificate`, and neither in a project that asks nobody. Every other
header a caller writes stops there. And a request for the service that arrives
with 94 header lines or more is refused by what serves the app (`431`) and the service
is not asked. What is handed on is up to six lines longer than what arrived (`Host`,
`X-Forwarded-For`, `X-Forwarded-Host` and `X-Forwarded-Proto`, and Node's own
`Connection` and `Transfer-Encoding`), so 93 is the most that can arrive and still leave
the service under its hundred, and it is far under the count past which Node would have
dropped lines that what serves the app never saw. `test/front.test.ts` asks for each of
these over a socket. See [Serving the app](#serving-the-app) for what is left off on
the way.

Reached any other way than through Node's server (`app.request(...)` in a test, another
runtime), an app on Hono is handed headers already joined, where a second one cannot be
told from a comma in the first and the lines cannot be counted: there a repeat is not
seen, and the comment over `linesOf` in the generated routes says what that leaves to
whatever serves it.

To start asking in a project that was created open: set `"auth"`, give every resource an
`"access"`, run `npm run sync`, and make `identifyFrom` in `src/auth.ts` return how. The
server refuses to start while the config says callers are identified and `src/auth.ts`
identifies nobody.

`npm test` checks the rules as they are written: every operation that is not open to
anyone answers `401` to a caller it cannot identify, and every one that asks for a role
answers `403` to a caller who holds none.

## A write from another site

A page on any site can have a browser send a write to an address it knows: a form, or
`fetch` with `mode: "no-cors"`. The page reads no answer, and needs none. The browser
sends the request with whatever it holds for that address. With
`"auth": "client-certificate"` that is the person's certificate, which the browser shows
whichever page asked, so the request arrives as theirs. With `"auth": "oidc"` the token is
in a header that only this app's own pages write, and a page elsewhere has none to send.

This project refuses such a write whichever way it asks who is calling, in two places.
Either is enough by itself.

**Where a request arrives.** A request by any method but `GET`, `HEAD` and `OPTIONS` is
answered `403` where a browser says it comes from somewhere else:

| What the request carries             | What happens to it                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| `Sec-Fetch-Site`                     | passes as `same-origin` or `none`. Refused as anything else, `same-site` included |
| no `Sec-Fetch-Site`, and an `Origin` | passes where `Origin` is `http://` or `https://` and then the request's `Host`    |
| neither                              | passes: no browser sent it                                                        |

```json
{
  "error": "cross_site",
  "message": "A browser sent this request for a page of another site, and it would change something here. A write is taken from this app's own pages, and from a program that is no browser."
}
```

A browser writes both headers itself, and a page cannot set either. Every current browser sends `Sec-Fetch-Site` with every request to an address it reached over HTTPS, or on this machine, and `Origin` with every write wherever it is sent, so over plain HTTP it is the second line of the table that refuses. `same-site` is refused because a sibling under
the same registered name (`other.example.com` beside `app.example.com`) is somebody else's
page. A header sent twice is refused. A program that is no browser (`curl`, a script,
another service) sends neither header and is taken as before: this stops a browser being
used by a page, and a program with a certificate or a token of its own is the caller it
says it is. It is the rule Go's `http.CrossOriginProtection` keeps.

The rule is `fromElsewhere`, in `src/cross-site.ts`: a file of its own that imports two of
Node's types and nothing that runs. `src/listen.ts` puts it ahead of everything the server answers with
(`refusingElsewhere`), so a refused request reaches no route and nothing of the
framework's.

No setting turns it off, and there is no list of other origins to let in. An app on
another origin that is to write here calls from its own server, which sends no such
header, or is served from this origin. To let an origin in all the same, let it go on
ahead of both steps, in `fromElsewhere` in `src/cross-site.ts`: an exact match on the one `Origin`
the request names, with its cases added to the test. `isHere` alone is not the place.
It is asked only where a browser sends no `Sec-Fetch-Site`, and every current one sends
it. A page there that sends JSON also needs its preflight answered, for that origin and
no other.

Two things it does not do. It does not compare the scheme: behind whatever ends TLS this
program cannot know which one a request came by, so with no `Sec-Fetch-Site` a page at
`http://` this host passes for one at `https://`. A browser that sends `Sec-Fetch-Site`
calls that page `cross-site`, and it is refused. And it holds `Origin` to `Host` as
text, so a proxy in front that rewrites `Host` has a write from a browser that sends no
`Sec-Fetch-Site` refused. Have the proxy keep `Host`.

**In this project a browser's request arrives at what serves the app** (`src/front.ts`),
and that is where the rule matters most. It keeps the same rule from the same file, for
every path and not `/api` alone, and answers the `403` itself, under the headers every
answer of its carries: the service is never asked. It reads `Origin` and `Sec-Fetch-Site`
and hands on neither, so the service behind it is told nothing of where a request came
from, and takes what the front took. The service keeps the rule all the same, for
whatever reaches it directly.

One path is stricter. `/api/mcp` is where the service's tools for an agent are, once
`"mcp": "tools"` is in `formation.config.json`, and no page is a client of them, this
app's own among them. The tools refuse a request that carries either header, and behind
the front neither arrives. So the front refuses it, with the same `403`
(`toolsFromAPage` in `src/front.ts`). It does so whether or not the project has the
tools, so a resource whose address would be `/mcp` needs another `plural`.

While developing, the browser asks Vite's server, which passes `/api` on as the browser
sent it, `Host` included (`vite.config.ts` says why `changeOrigin` is left unset). So a
write from the app on `npm run dev` passes, and one from a page on another port of this
machine is refused: another port is another origin.

**In the routes.** A body is read as JSON only where the request says it is JSON:
`Content-Type: application/json`, in any case of letters, with or without a parameter such
as `charset`. A list that takes a file reads one only as `text/csv`. Anything else is
answered `415`, before a byte of the body is read:

```json
{
  "error": "unsupported_media_type",
  "message": "The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json."
}
```

A page of another site can send a body under three types without asking first
(`text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data`), and none of
them is read. To send `application/json` its browser asks here first (`OPTIONS`, a
preflight), and nothing in this project answers that with leave to go on. So do not add a
CORS package that lets every origin in: with one, the first rule is the only one left. A
body with no `Content-Type` is refused too, and so is a type that ends in `+json`
(`application/merge-patch+json`): a `PATCH` here is sent as `application/json`. Who is
calling is still asked first, so a caller who is not let in is told `401` or `403`
whatever they called the body.

`curl -d` by itself calls its body `application/x-www-form-urlencoded`. Say what it is:

```bash
curl -X POST http://localhost:3000/tasks \
  -H 'content-type: application/json' \
  -d '{ "title": "Write the docs" }'
```

The generated client and the generated pages send `application/json` with every body, and
`text/csv` with a file, so nothing made here is refused by it.

**What is put on record.** A write the routes refuse for its type is on record like any
other attempt, as the `415` it was answered with. A write refused where it arrives is
not: no route was asked, so nothing was tried on a record, and nothing here writes a line
about it.

**What holds it.** `test/cross-site.test.ts` holds the rule case by case, from one table of cases that the Rust templates' test reads too, so a service in either language answers a request alike. `test/app.test.ts` sends such writes to the service over a socket, counts the records afterwards, sends a body under each type that is not JSON, and asks as a page elsewhere would ask first. `test/front.test.ts` asks what serves the app the same, with something standing where the service is that counts what reaches it: nothing does. Where the project goes by a certificate, `test/certificate.test.tsx` sends the write with a person's certificate lines on it, through the front and at the service, and no record is made.

## Tools for an agent

An agent can work with this project's records through tools: one to list, one to read and
one to create, for each resource that has the operation. They are at `POST /mcp`, an
endpoint of the service's own that speaks [MCP](https://modelcontextprotocol.io). It is not
there until the config asks for it, under `"server"` in `formation.config.json`:

```json
{ "server": { "mcp": "tools" } }
```

Then run `npm run sync`, which writes `src/mcp/` and mounts it in `src/app.ts`. There is no
package to install. A project created with `--mcp tools` has it from the start. The tools
are written for Hono alone, and this project is on Hono: `npm run sync` refuses the key
beside any other framework.

The service answers at `/mcp`: `http://localhost:3000/mcp` while developing. Through what
serves the app it is `/api/mcp`, and deployed that is the address to give an agent, since
the service itself is not reached from outside. No page can call it, at either address
([A write from another site](#a-write-from-another-site)).

An agent sends a token, as every other caller does, and is held to the same rules: the
roles it needs are the ones `formation.config.json` asks for. While developing, it signs in
to the development provider as itself, as any script does ([Signing in](#signing-in)).
Name it in `dev.env`, on one line, with the roles it gets, and start `npm run dev` again:

```bash
DEV_CLIENTS='[{"id":"agent","secret":"development-only-agent","roles":[]}]'
```

Then ask for a token, list the tools, and call one:

```bash
TOKEN=$(curl -s http://localhost:9090/token -d grant_type=client_credentials \
  -d client_id=agent -d client_secret=development-only-agent \
  | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).access_token')
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
curl http://localhost:3000/mcp -H 'content-type: application/json' \
  -H "authorization: Bearer $TOKEN" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"tasks_list","arguments":{"limit":10}}}'
```

Deployed, the agent is a client at your provider, with a secret that is one, and it asks
there for a token that names this service as its audience.

The answer to a call without the header, or with a token that will not do, is a result that
says `unauthenticated`. The list of tools is answered to anyone, as `/openapi.json` is.

An MCP client is given two things, the address and that header. Most take them in a file
of this shape, though the names in it differ from one to the next:

```json
{
  "mcpServers": {
    "formationjs-example-golden-app-fullstack-sh": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

A token runs out, and nothing here renews it. The endpoint has none of the part of MCP by
which a client signs in for itself, so the client goes on sending the token it was given.
When that has run out every call is answered `unauthenticated`, until somebody asks for
another and puts it in its place. Keep a file with a token in it out of the repository.

A tool asks the handler its route asks. The same rules say who may, the same schema says
what is taken, and the same entry goes on record ([Who changed what](#who-changed-what)).
Nothing replaces or deletes a record. What a tool returns is what people have stored: an
agent has to take it for data and not for instructions, and nothing here can make it.

`test/mcp.test.ts` holds the endpoint to the routes, in the project as it is served. It is
skipped until the config has the key, and runs from then on.

## Who changed what

Every attempt to change a record is put on record before it is answered: what was tried
(`create`, `update` for a replace, `revise` for a `PATCH`, `remove`), on which record of
which resource, what it was answered with, and by whom, where the resource asks who is
calling. The attempts that were refused are in it as much as the ones that changed
something. A `401`, a `403` and a `422` each leave an entry, since who tried what they
may not is half of what such a record is read for. Reading leaves none, unless the
project says it should ([Reads, too](#reads-too)).

Each entry also says which request it was and where it came from: an id the service made,
the address the connection came from and, kept apart from both, what the request's own
headers said ([Which request, and from where](#which-request-and-from-where)).

With nothing said about where, an entry is a line of JSON on the server's own output,
which is where a container's logs are collected from. Spread over lines here, to be read:

```json
{
  "log": "audit",
  "at": "2026-01-01T10:00:00.000Z",
  "resource": "tasks",
  "operation": "remove",
  "key": "8c2f…",
  "caller": { "kind": "identified", "subject": "…", "roles": ["…"] },
  "status": 204,
  "request": "5f0c1c1e-3b0a-4f6e-9a61-0d2f6c1b7e42",
  "peer": "10.0.3.17",
  "claimed": { "forwardedFor": "203.0.113.9" }
}
```

`"log": "audit"` is what tells these lines from everything else the server prints.
On AWS that output is kept in CloudWatch, and
[what the service prints](#what-the-service-prints) says how to pick these lines out of
it. To
put them somewhere else, hand `createApp` a fourth argument in `src/server.ts`: an
`Audit` from `./app`, which is a function that takes an entry. It is waited for before
the request is answered, and a request whose entry could not be kept is answered `500`.

What an entry is not:

- **What was written.** It names the record by its key and holds none of its fields. A
  log is kept longer than the records it is about and read by more people.
- **Proof of where a request came from.** It says the address the connection came from,
  which behind a proxy is the proxy's, and what the request's headers said, which is
  anybody's word ([Which request, and from where](#which-request-and-from-where)).
- **A guarantee.** The entry is written after the change and not with it, so a process
  that dies between the two has changed a record and said nothing. A record that has to
  hold whatever happens is written in the same transaction as the change, in the
  resource's Postgres repository.

### Which request, and from where

Every entry ends with how its request arrived, after `status`. Two of the three things
are what the service knows and one is what it was told, and they are kept under
different names so that neither is read for the other.

| In an entry | What it is                                                                            | Whose word it is        |
| ----------- | ------------------------------------------------------------------------------------- | ----------------------- |
| `request`   | An id the service made for this one request: a random UUID                            | The service's           |
| `peer`      | The address at the other end of the connection it arrived over, without its port      | The service's           |
| `claimed`   | What its own headers said of where it came from, and of what it was called on the way | Whoever sent the header |

- **`request` is in the answer too**, as the header `X-Request-Id`, so that somebody's
  report of an answer can be joined to its entry. It is made here for every request
  that is put on record, whatever the request said its id was, and it is unique and no
  secret. A request that leaves no entry is given none: a read, in a project that keeps
  only writes, and `/health`.
- **`peer` is read from the connection and from no header.** It is Node's own
  `socket.remoteAddress`, with an IPv4 address that came in over IPv6 written as the
  IPv4 address it is. Behind a proxy or a load balancer it is that proxy's address, the
  same for every caller, which is true and is all the service can know. It is left out
  where there was no connection to name (an app asked in process, as a test asks one
  through `app.request`), and no address is put in its place.
- **`claimed` is somebody's word.** `forwardedFor` is the end of the request's
  `X-Forwarded-For`, `requestId` its `X-Request-Id` and `traceId` the start of its
  `X-Amzn-Trace-Id`. Anybody can send those. They are worth what a proxy in front of
  the service makes them worth, by writing over what arrived or adding to it, and
  how many of the addresses a proxy of yours wrote is known where the deployment is
  known and not here.
  **Nothing in the project decides anything from them**: nobody is let in, kept out,
  limited or answered differently on their word, and an id a request was given is never
  used as the service's own.

What a header said is held to a shape before it is kept, so that nothing a caller sends
can end a line of the log, start another, or pass for a part of this one:

| Kept as        | What is kept                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forwardedFor` | The addresses the header ends with, five at most, with `, ` between, every line of it read as one list. An address is 2 to 53 characters of digits, `a` to `f`, `.`, `:`, `[` and `]` |
| `requestId`    | The whole header, only when it is 1 to 128 characters of letters, digits and `+` `.` `/` `:` `;` `=` `@` `_` `-`                                                                      |
| `traceId`      | The fields the header begins with, as many as fit in 128 characters with `;` between, each 1 or more letters, digits and `+` `.` `/` `:` `=` `@` `_` `-`                              |

**`X-Forwarded-For` is read from its end**, because that is the end a proxy writes at.
Every proxy a request passes adds the address it was reached from after whatever
arrived. So:

- **The right-most address is what the proxy nearest the service saw.**
- **Any to its left is only as good as the proxy that passed it on**: what a proxy of
  yours saw, where that proxy added its own, and otherwise whatever was sent to it.
- **With no proxy in front of the service, all of it is the caller's own word.**

The header is cut at its commas and read leftwards from the last part. Each part that
is an address is kept, until one is not or five are, and what is kept is written in the
order it arrived. Nothing to the left of that is read. So whatever a caller sends ahead
of what a proxy adds, a word or kilobytes of them, what the proxy added is still on
record. A header that ends with anything but an address (a word, or a comma with
nothing after it) has nothing kept: a proxy that added an address left it last.

A header sent on more than one line is read as one list: its lines joined with commas,
in the order they arrived, which is what several lines of one list mean (RFC 9110,
section 5.3). Some proxies add their address as a line of its own, after whatever
arrived, rather than at the end of the line that did (HAProxy's `option forwardfor`
does). A line a caller sent is then to the left of the proxy's, as anything a caller
sends on one line is, and costs the record nothing of it. AWS's page on the headers its
load balancers add says they append the client's address to the header that arrived,
and says nothing of a request that arrives with more than one line of it.

At most five are kept. That is more proxies than stand between a caller and a service
(a content network, a load balancer, an ingress and a front server are four), and any
part further left than the proxies you run is the caller's own word. It also bounds the
line an entry is written on, since the longest part kept is 53 characters and five of
them with `, ` between are 273.

An address is kept as it was written. A proxy told to keep the caller's port writes
the address with it, `203.0.113.9:54321`, and an IPv6 one in brackets so that the
port can be told from it, `[2001:db8::1]:54321`: both are addresses here, and the
port and the brackets are on record with them. 45 characters is the longest an IPv6
address is written, and two brackets, a colon and five digits make it 53.

**`X-Amzn-Trace-Id` is read from its start**, because that is where an AWS load
balancer writes. Where a request arrives with one, the load balancer puts a field of
its own (`Self=…`) ahead of what arrived and keeps the caller's fields after it, and
where a request arrives without one, it writes one of its own (`Root=…`). The header
is cut at its semicolons and read rightwards from the first field. Each field that is
of the shape above is kept, for as long as what is kept fits in 128 characters, and
the reading stops at the first that is not, an empty one included, or that does not
fit. So a caller who adds a long field, or one with a space in it, costs the record
nothing of what the load balancer wrote, which is the id its own access log names the
request by. With no load balancer in front of the service, all of it is the caller's
own word.

A header that arrived more than once is one that was not sent, and so is an id that
holds anything but printable ASCII: the reading `identify` is given
([Who is calling](#who-is-calling)). **`X-Forwarded-For` and `X-Amzn-Trace-Id` are
the two headers read as they arrived, whatever bytes they hold.** Every other header
read here either decides something or is one value that whatever sets it writes
over, and refusing one that is not plain text costs nothing. These two are added to
by what stands in front: what a caller sent and what a proxy or a load balancer added
share a line, and refusing the line for a byte in the caller's part would throw away
the rest. So a part or a field that holds such a byte is not kept, and the reading
stops at it as at any other. `X-Forwarded-For` is read from every line it arrived on.
`X-Amzn-Trace-Id` still has to arrive on one line: of two, it is not known which a
load balancer wrote, and neither is kept.

128 is room for a UUID, a W3C trace id, and the fields AWS's load balancers write. An
`X-Request-Id` that does not fit is left out whole, and of an `X-Amzn-Trace-Id` the
fields that fit are kept. Whatever is kept or left out, the request is answered
exactly as it would have been. `claimed` is left out when nothing of it was kept.

**In this project the service is reached through the front server** (`src/front.ts`), so
for every request a browser makes `peer` is the front server's address, and
`claimed.forwardedFor` ends with the address the front server itself was reached from:
it writes one line, what arrived under that name and then that address. That last
address is what the front server knows, for as long as nothing else can reach the
service. Any before it is the sender's word, or that of a proxy in front of the front
server. Two things follow. Whatever a caller sends as `X-Forwarded-For`, a word, a
very long line, bytes that are no text at all, the front server's address comes
after it and is kept: the entry says where the front server was reached from whether
or not anything before it is kept. And the front server hands on neither
`X-Request-Id` nor `X-Amzn-Trace-Id` unless `API_FORWARD_HEADERS` names them, so
`requestId` and `traceId` are absent until it does.

**Addresses are personal data.** An address says where somebody was when they asked.
Every entry holds one or more, in a project that asks nobody who they are as in one that
does, so the log is about people even where no entry names one. How long it is kept
and who may read it is decided where the server's output is collected, and is worth
deciding with this in mind.

The handlers are where this crosses into code of your own. A handler whose requests are
put on record takes how the request arrived as its last parameter (`arrived: Arrived`, a
type `./app` and each resource export), and the generated routes make one for each
request and hand it over (`arrival`, in a resource's `routes.ts`). Code of your own that
calls a resource's handlers hands one too, and `{ request: randomUUID() }` is a whole
one. A handler that is not put on record (a read, where only writes are kept) takes what
it took.

`npm test` holds the project to this over a socket: every entry's id is one made here
and is the one in the answer, `peer` is the address the test connected from whatever
`X-Forwarded-For` says, an `X-Forwarded-For` is kept from its end whatever was sent
ahead of that, on its line or on a line of its own, a byte that is not plain text
included, an `X-Amzn-Trace-Id` keeps the fields it begins with whatever was added after
them, an id a header gave is kept only in the shape above, and an id sent twice is not
kept.

### Reads, too

What is put on record is the project's to say, in `formation.config.json`, as `"audit"`
under `"server"`:

| `"audit"`          | What is put on record                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `writes`           | Every attempt to change a record. It is what leaving `"audit"` out means.                   |
| `reads-and-writes` | Those, and every request to read a record (`read`) or to list them (`list`), refused or not |

```json
{ "server": { "audit": "reads-and-writes" } }
```

Set it and run `npm run sync`: each resource's `handlers.ts` and `routes.ts`
(`src/resources/<name>/`) and `src/app.ts` are generated again to put reads on record,
and nothing else changes. Those three are formation's files. One of them that was edited
since formation wrote it stops the sync, which names the file and writes nothing: put the
edit somewhere of your own, or run the sync with `--force` to have the file replaced.
Take `"audit"` out and run it again to go back. No project is created with it.

An entry for a read is an entry like any other: which resource, the record for a `read`,
what it was answered with (`200`, `404`, `401`, `403`, and `422` for a list that was asked
for wrongly), and by whom, where the resource asks who is calling. A caller who was
refused a read is on record as refused. A list's entry names no record. Where it was answered `200` it says how many
records it handed over, as `"returned"`, and neither which they were nor what the list
was asked for: a filter's value is a record's value, and is no more for a log than the
record is. `/health`, `/whoami` and the service's description are no resource's, and
leave nothing.

Two things come with it, and both are yours to weigh before it is turned on:

- **The record gets much larger.** Most of what a service is asked is to read, so most of
  what is then kept is entries for reads: one for every page of every list anybody looks
  at. Whatever collects the server's output has to have room for that, for as long as
  the entries are kept.
- **Entries name people.** Each says who asked: the caller's subject, which for somebody
  signed in with a certificate is the name and the ID number on it. With reads on record
  the log says who looked at which record and when, of everybody who uses the service.
  Who may read the log then matters as much as who may read the records.

Neither is decided here. How long entries are kept, and who may read them, is decided
where the server's output is collected.

Two things to read it by, with reads in it as without:

- **A request whose caller could not be worked out is on record by nobody named.** Where
  a resource asks who is calling and finding that out fails outright (the identity
  provider's keys cannot be fetched, say), the request is answered `500` before any
  handler runs. Its entry says what was asked for and of which record, with `500` and no
  `"caller"`. Not `anonymous`, who is somebody with no proof and is refused: this caller
  may have had every right, and nobody found out. The server's own output says what
  failed.
- **A request the time limit gave up on may be on record as answered.** Its caller was
  told `408`, and the work went on to its end and was put on record as what it came to:
  `200`, for a read. So the record can say a read was answered that nobody received. It
  errs that way and never the other: nothing is handed over that it does not hold.

### What holds it

`npm test` holds the project to it: each resource's example is created, replaced and
deleted and the entries are compared, a caller the service cannot identify is on record
as refused, a key 300 characters long is on record as the `404` it was answered, and a
server that was not told where to put entries still prints them. The tests read
`"audit"` from `formation.config.json`. Where it says reads are kept, a list and a read
are compared the same way, a caller refused either is on record as refused, and a list
or a read whose entry cannot be kept is answered `500` with nothing of a record in it.
Where it does not, reading is checked to leave nothing.

The cases about who is refused are made from the rules in `formation.config.json`, and
counted against them: a rule that names roles and was held to nothing fails the run.

## What is not here

Relations between resources, beyond a field that holds the key of another resource's
record (`x-formation-references` in the schema).

Structured logs. What this server says about itself is plain lines on standard error,
and the record of who changed what is the one thing it writes as JSON. `LOG_FORMAT` is
read by the Rust template's service only, for now: there `LOG_FORMAT=json` makes every
line on standard error a line of JSON, and here the name is not read at all.

In the web app: renewing a sign-in without leaving the page (a token that runs out sends
the viewer back through the provider, and what they had typed into a form is lost).

On the way in, anywhere but AWS: an Ingress or a gateway and its certificate. The app and
the service are both plain HTTP inside the cluster, and nothing here is reachable from
outside it until something is put in front. On AWS that is written ([A way in](#a-way-in)).

## Why keys, dates and some numbers are text

A record's key and its dates are text, in the repository and on the wire, and a whole
number comes back from the database as text and is made a number again. All of it is on
purpose (`src/resources/<name>/`), and for one reason: a record reads the same, byte for
byte, whichever database client is plugged in and whichever language the service is
written in. formation generates this API in Rust too, and the two are held to one answer.

- **A key the server mints is a uuid, held as text in lower case.** A uuid is a number,
  and a database compares the number and returns it in lower case, so that is the one
  spelling every repository is asked by, whatever case a URL spelled it in.
- **A date is the text a client is sent**: a day as `2030-01-21`, a point in time as
  `2030-01-21T09:30:00.000Z`, in UTC and to the millisecond. The statement selects it in
  that spelling and no `Date` is made on the way. Database clients disagree about what a
  date comes back as; converted in SQL, the answer does not depend on which one is plugged
  in, and no repository has a spelling of a date of its own to get wrong. In that one
  spelling the order of the text is the order of the instants, which is what a sorted list
  and a range compare.
- **A whole number is stored as `bigint`** unless its schema bounds it to what fits in
  fewer bits. That is more than a client may safely hand back as a number, so most hand
  back text. Every value passed a validator that takes only
  the whole numbers a JSON number carries exactly (up to 2^53 - 1), which is what makes
  turning it back exact. A fraction is `double precision`, the type a JSON number already
  is, and comes back as it went in.

## Build and run

```bash
npm run build                                   # dist/server.js, dist/migrate.js, dist/web-server.js and dist/web/
DATABASE_URL=postgres://... node dist/migrate.js
DATABASE_URL=postgres://... npm start           # the API, on 3000
npm run start:web                               # the app, on 8080, with the API behind /api
```

`npm run build:api` and `npm run build:web` build one half. What the app is built from
(React, shadcn/ui, Vite) is under `devDependencies`: it is all in `dist/web/` once built, and
none of it is installed where either process runs.

## Serving the app

`dist/web/` is the app: an `index.html` and the files it loads. `npm run start:web`
(`node dist/web-server.js`) is what serves it once it is deployed, as a second process
from the same build. It is `src/web-server.ts` and `src/front.ts`: a few hundred lines,
half of them saying why, that use Node's own modules and nothing else. They are yours.

It does four things.

- **Serves the built app.** The files are read once, when it starts, and a request is
  answered from that list or not at all: nothing a request names is looked up on the
  disk. A file the build named after its contents (`/assets/…`) may be kept by a browser
  for good; the page is fetched again each time. A path that is no file is answered with
  the page, because `/tasks` is a page only the app knows. A file that is missing is
  answered 404. Under `/assets/` only a browser visiting an address (its `Accept` names
  `text/html`) is given the page, so a resource called Asset has its records there too.
- **Hands `/api` to the service**, with the `/api` taken off, at `API_URL`. One origin for
  both halves, as while developing: no CORS, and the service needs no address a browser
  can reach. When the service does not answer, the browser is told 502, and the app
  still loads. (One 502 is not the service being away: a caller it refused while a large
  upload was still on its way may be told that in place of the refusal. Where it listens,
  and for how long, below, has the numbers.) Of a request's headers the service is handed
  a short list and no other, each as it arrived, a header sent twice as two, and a
  request with too many header lines is refused: more on all of it below. A write that a
  browser says a page of another site had it send is answered 403 here and not handed
  on: A write from another site, above.
- **Sends a Content-Security-Policy with no `unsafe-inline` in it.** Scripts from this
  origin only. shadcn/ui writes `<style>` elements as it draws, so styles are let in from this
  origin or carrying a number made for that one answer, which `src/web/main.tsx` hands to
  what writes them. Requests go to this origin and to the origins the settings name.
  Beside it: no framing, no guessing at a file's type, no referrer, and
  `Strict-Transport-Security`. Change what is let in in `policyFor`, in `src/front.ts`.
- **Tells the app what its settings say.** `src/front-settings.ts` names what is read
  from this process's settings and written into the page, where `served()` in
  `src/web/served.ts` reads it. That is how one image is deployed in more than one
  place. Nothing there is a secret, and nothing that is one may be added: the page is
  sent to anyone who asks.

| Setting                       | What it is                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `PORT`                        | where it listens. Default 8080                                                                    |
| `HOST`                        | the address it listens at, as numbers. Default every address the machine has                      |
| `API_URL`                     | where the service is, from here. Default `http://localhost:3000`                                  |
| `API_PATIENCE`                | seconds the service is waited for before the browser is told 502. Default 30                      |
| `API_FORWARD_HEADERS`         | other headers of a request to hand on to the service, with commas between. Default none           |
| `WEB_CONNECT`                 | other origins the app may send requests to, with spaces between                                   |
| `OIDC_ISSUER`                 | with `--auth oidc`: the provider, as the service is told it                                       |
| `OIDC_CLIENT_ID`              | with `--auth oidc`: the name the app goes by at the provider                                      |
| `OIDC_SCOPE`                  | with `--auth oidc`: what to ask for. Default `openid`                                             |
| `CLIENT_CERT_SUBJECT_HEADER`  | with `--auth client-certificate`: the header the proxy writes a certificate's subject in          |
| `CLIENT_CERT_ISSUER_HEADER`   | with `--auth client-certificate`: the header it writes the issuer in, where the service reads one |
| `CLIENT_CERT_VERIFIED_HEADER` | with `--auth client-certificate`: the header its verdict is in, where the service reads one       |
| `DRAIN_SECONDS`               | how long it goes on answering after it is told to stop. Default 0                                 |

`PORT`, `HOST` and `DRAIN_SECONDS` are held to what the service holds its own to: a whole
number from 0 to 65535, an address written as numbers, a whole number of seconds from 0
to 3600, and any of them there and empty taken for unset. One that cannot be what its
name says stops this process with a line that says so (`listeningFrom`, in
`src/front-settings.ts`).

Each origin in `WEB_CONNECT` is held to being one: `https`, `http`, `wss` or `ws`, then
`://`, a host (which may begin `*.`) and a port where it has one, with nothing after.
Anything else (a path, a `;`, one of the policy's own words such as `*` or
`'unsafe-inline'`) stops this process too, with a line that says so (`unusable`, in
`src/front-settings.ts`): each is written into every page's policy as it stands.

The provider's origin is added to what the app may speak to. One that takes a sign-in's
code at another origin than its issuer's needs that one in `WEB_CONNECT`: the browser's
console names the origin the policy refused.

An `OIDC_ISSUER` with a name or a password in it stops this process, and so does one at an
address a page's policy cannot name: the app is told the setting in a page sent to anyone
who asks, and has to be let speak to the provider. One over plain http that is not on this
machine is said as the process starts, and not refused: the app will sign nobody in there.

It answers plain HTTP, like the service. TLS ends at whatever is in front of it, and that
is the only thing that needs to be: the service is reached through here.

**What the service is handed.** A request's header lines, for the few headers on a list,
and no line of any other. The list is short on purpose. What serves the app is the first
thing a request from outside meets, and whatever it hands on, the service may one day
come to believe: so it hands on what it knows the service to read, and a header nobody
named stops here. Five things make the list.

- **What says what a request's body is**, in every project: `Content-Type` and
  `Content-Encoding`. `SENT_ON` in `src/front.ts` is those, with why each is on it and
  what was left off: no cookie, no `User-Agent`, since nothing the project is created
  with reads one, and no `Origin` and no `Sec-Fetch-Site`, which are read here, to refuse
  a write from another site, and are nothing the service has to be told. Where the body ends is not on a list at all.
  What serves the app says it to the service itself, for every request, from how the body
  arrived: in chunks, or by its length. Left to what a request says of itself, a body can
  reach the service as a second request that nothing here read (`framed`, in
  `src/front.ts`, says what was tried). And an answer that begins before a request's body has arrived closes the connection it was asked on, so that what is left of the body is never taken for the next caller's request (`closesEarly`, in the same file).
- **What says which version of a record a write may go over**, in every project:
  `If-Match`. The generated page sends it with every edit, and the generated routes write
  only over the version it names. Stopped here, a save would reach the service naming
  none and go over whatever is there, which is somebody else's work undone and nobody
  told. It says nothing of who is calling, and one that was made up names a version the
  record is not.
- **What says what an answer is wanted as**, in every project: `Accept`. The generated
  routes answer a list as CSV where it names `text/csv`, and the generated page's Export
  asks by it. Stopped here, the page would ask for a file and be handed JSON. It says
  nothing of who is calling, and chooses between two writings of what the caller may read
  either way.
- **What says who is calling**, by how the project asks (`sentOnFrom`, in
  `src/front-settings.ts`). In a project that asks nobody, nothing: no `Authorization` and
  no header of a proxy's reaches the service. With `--auth oidc`, `Authorization`, which
  is where the app sends the token. It is on the list by what the project is and not by a
  setting: the service checks a token against the provider's keys, so handing one on
  believes nobody. With `--auth client-certificate`, the headers the service is told to
  believe about a certificate, and no others: whatever `CLIENT_CERT_SUBJECT_HEADER`,
  `CLIENT_CERT_ISSUER_HEADER` and `CLIENT_CERT_VERIFIED_HEADER` name, read here from the
  settings the service reads them from, so that the two cannot be told different
  headers. `compose.yaml` hands them to both containers from your shell, and on a
  cluster `base/web.yaml` reads the ConfigMap the server reads (`formationjs-example-golden-app-fullstack-sh-identity`),
  when a pod starts and not again: after that ConfigMap is first made, or a header's
  name in it changes, `kubectl rollout restart deployment/formationjs-example-golden-app-fullstack-sh-web --namespace formationjs-example-golden-app-fullstack-sh`.
  Started by hand (`npm run start:web`, or the `docker run` line under
  [In a container](#in-a-container)), it is told them as the server is: in its shell, or
  with `--env`. Told none of them, this hands on nothing that says who is calling, the service takes
  every caller for nobody, and the process says so when it starts. That is the safe way
  for the two to disagree: a header the service was told of and this was not is a header
  the service is never sent.
- **What the deployment adds**: `API_FORWARD_HEADERS`, with commas between
  (`API_FORWARD_HEADERS=if-none-match,x-request-id`), for routes of your own that come to
  read a header. To add one for every deployment, write it in `src/front-settings.ts`.

The process says what it hands on, in a line of its own, each time it starts. A name
that could never be handed on stops it instead, with a line that says which, whichever
setting named it: one of the four headers written here (below), one that is about a
connection, or something that is no header's name.

A header on the list is handed on as it arrived: every line of it, in order, a header
sent twice as two, each name as written. The service decides who is calling from them,
and takes a header that says so and arrived twice for one not sent, so this must not be
where two become one. What is never handed on, whatever the list says, is what was about
the connection and not the request: `Connection`, `Keep-Alive`, `TE`, `Trailer`,
`Transfer-Encoding`, `Upgrade`, `Proxy-Authenticate`, `Proxy-Authorization`, and every
header the request's own `Connection` lines name (RFC 9110, 7.6.1). A caller who names a
sign-in header there has asked for it to be dropped, and is nobody to the service. A
request for the service with 94 header lines or more is answered `431` here and goes no
further: [Who is calling](#who-is-calling) has the arithmetic.

Four headers are written here, one line of each, whatever arrived under their names.
`Host` is the service's. `X-Forwarded-Host` is the host that was asked for.
`X-Forwarded-For` is what arrived under that name with the address this was reached from
added at the end, and `X-Forwarded-Proto` is what arrived when exactly one line did and
otherwise how this was reached. **Nothing in the project decides anything from those
three**: the app reads none of them, the service reads `X-Forwarded-For` only to copy it
into the record of a request as what a header said
([Which request, and from where](#which-request-and-from-where)), nobody is let in or
kept out on their word, and everything in them but the last address of `X-Forwarded-For` is whatever
the sender wrote unless a proxy in front writes over it. If you come to read them (for a
log, a redirect, a limit by address), go by that.

`npm run dev` uses none of this. Vite serves the app there, with no policy, so that a
change shows without a reload. A style or a script that works there and is refused once
deployed is a policy refusal: `npm run build && npm start` in one terminal and `npm run
start:web` in another is the app as it will be deployed, and the browser's console says
what was refused. With `--auth client-certificate`, start the second with the header
names the first was given (`CLIENT_CERT_SUBJECT_HEADER` and the two beside it): without
them it hands on none of those headers. `test/front.test.ts` holds the rest of it in
place.

To serve `dist/web/` from something else (a CDN, an object store behind a gateway), that
has the same rules to keep: requests under `/api` go to the service with the `/api`
taken off, with no header the service is not meant to read, and with the lines of the
headers it is meant to read as they arrived, two of one name still two, and any other
path that is not a file is answered with `index.html`. Where the service asks who is calling, see that it
does the first of those before it is trusted with it: one that joins two headers of a
name into one hands the service a caller it would have refused, and one that hands on
every header hands on whichever the service comes to believe next.
The settings are then the build's (`VITE_…`), and the policy is that thing's to send.

Run both from the project root: migrations are read from `migrations/`, and both stop with
`Cannot read the migrations directory` when it is not there.

The database's password can be given a second way, which is the one to use wherever
something else keeps the password and may change it. `DATABASE_PASSWORD_FILE` names a
file that holds the password and nothing else, beside a `DATABASE_URL` with no password
in it:

```bash
DATABASE_URL=postgres://app@db.internal:5432/app DATABASE_PASSWORD_FILE=/run/secrets/database-password npm start
```

- **The file is read each time a connection is opened**, so a password that is changed
  where it is kept is the one the next connection signs in with, and nothing is
  restarted. Connections that are open stay open: Postgres asks for a password when a
  session starts and never again.
- **What it holds is the password, as it is.** The line ending an editor or `echo`
  leaves after it is let go, and nothing else is: no other space is taken off, nothing
  is parsed, and the password is never written into a URL, so it may hold any character.
- **It is given one way.** The server and the migrations do not start with a password in
  the URL as well, with a file that cannot be read, is empty or is not text, or with a
  file named and no `DATABASE_URL`. Each stops with one line that says which, and what to
  take out.
- **A file that stops being readable while the server runs** fails the connection that
  needed it, with a line that names the file. Nothing signs in without a password, or
  with an older one.
- **The password is in no log line and no error**, and neither is anything else the file
  holds.

Left unset, nothing is different: the password is whatever the URL holds. The server
says which it is when it starts: its line about the database ends
`password read from DATABASE_PASSWORD_FILE`. On Kubernetes the file is how the password
is given ([On Kubernetes](#on-kubernetes)), and `compose.yaml` keeps it in the URL, so
that both ways are run.

## Where it listens, and for how long

Four settings, read when the server starts (`src/settings.ts`). One that cannot be what
its name says stops the server with a line that says so, and one that is there and empty
is taken for unset.

| Setting                   | What it is                                                                            | Left unset                    |
| ------------------------- | ------------------------------------------------------------------------------------- | ----------------------------- |
| `PORT`                    | the port: a whole number from 0 to 65535, where 0 is any free one                     | 3000                          |
| `HOST`                    | the address to listen at, as numbers: `127.0.0.1`, `::1`, `0.0.0.0`                   | every address the machine has |
| `REQUEST_TIMEOUT_SECONDS` | how long one request may take: whole seconds, from 1 to 3600                          | 30                            |
| `DRAIN_SECONDS`           | how long it goes on answering after it is told to stop: whole seconds, from 0 to 3600 | 0, which is to stop at once   |

Every address is what a container needs, and it is what the image, `compose.yaml` and
`deploy/kubernetes` get by setting nothing. (`compose.yaml` then publishes the port on
this machine alone, and says how to open it on purpose.) It also means that `npm start` on your own
machine offers the server to whatever network the machine is on. `npm run dev` does not:
it reads `dev.env`, which sets `HOST=127.0.0.1`, this machine alone (a `HOST` already in
the environment wins over the file). The line the server prints when it starts says which
it is: `at every address this machine has`, or `at 127.0.0.1`. On Hono and Express every
address is IPv6 and IPv4 both, where the machine has both. On Fastify, and in a project
created in Rust, it is IPv4 (`0.0.0.0`). A name is refused, `localhost` with the rest: it
is two addresses on most machines. The image's health check asks `127.0.0.1`, so leave
`HOST` unset in a container.

One setting bounds a request in two places (`src/timeout.ts`), because a request can be
late in two:

- **Arriving.** Node's own server is told that a request has `REQUEST_TIMEOUT_SECONDS` to
  arrive whole, header lines and body, and its header lines that long or a minute,
  whichever is less. Node does not time each connection. It looks at all of them every so
  often, and here that is every tenth of the limit and never less than a second: a
  request given 30 seconds to arrive is gone by 33.
- **Being answered.** A request that has arrived, and has no answer begun
  `REQUEST_TIMEOUT_SECONDS` after its header lines did, is answered `408 Request Timeout`
  with no body and `Connection: close`, and its connection is closed. Everything a
  handler waits for is inside that time: a query, the identity provider's keys.

A body that had not been read when either ran out is not read afterwards, though every
byte of it had arrived by then: the read fails, nothing is changed, and what goes on
record is the 408 its sender was told.

The work is not stopped: a change that was being made is made, and is put on record, so a
caller answered 408 should ask what happened before sending the request again. A client
that hangs up stops nothing either. An answer that has begun is left to finish.

An answer that begins before its request's body has been read to the end is the last on
its connection. It says `Connection: close`, the connection is closed once it is written,
and nothing is written on it afterwards. That is a caller who is refused (401, 403), a
key that names no record, a body over the limit, and a body sent to a route that reads
none, whether the rest of the body is still on its way or all of it is there unread.
(Express reads a body over the limit to its end before it says so: that answer comes
after the body, and the connection is kept.) Kept, such a connection is one a client
holds for as long as it goes on sending, and one on which a `408` for the abandoned body
would be read as the answer to the client's next request, or to somebody else's where a
proxy shares its connections. A body that was read to the end leaves the connection as it
was.

What that rule costs, as measured with 200 requests of each kind, twenty at a time:

- **A caller refused while still sending a large body may not hear the refusal.** The
  connection is closed with bytes on it that nobody read, a machine may turn that into a
  reset, and a reset can overtake the answer. At 100 kB and under every answer was the
  right one. Above that a 401 or a 413 asked for directly was now and then a reset, and
  asked for through something in front that has no answer of its own to give
  (this app's own front is one: `pass`, in `src/front.ts`) it was often that thing's 502: at 1 MB the
  refusal itself came back 9 times of 200. Nothing is carried out either way. What the
  rule buys is everybody else's answers. With such connections kept, 99 to 132 of 200
  requests sent beside those uploads through the same front were answered 502, and one
  was handed an answer meant for another. With them closed, 198 to 200 are answered
  rightly and no answer goes astray.
- **A large answer begun before the body is read is cut short the same way.** 5 MB sent
  to a client that was still sending arrived whole 4 to 16 times of 20. No route here
  answers like that. One you add should read its request's body first.
- **It goes by the body and not by the method.** A `HEAD`, an `OPTIONS` or a `DELETE`
  that brings a body is closed on too. And a request sent behind an unread body on the
  same connection, without waiting for the answer, is dropped with the rest of that body.

A server told to stop does three things in order, and each ends. It goes on answering for
`DRAIN_SECONDS`, asking each client to close its connection. It stops taking connections
and answers what it has been asked, which takes the limit and a tenth at the most: a
connection nothing is being asked on is closed at once, a client that has not finished
asking is closed on as soon as the requests in flight are answered, and whatever
connection is left a tenth after the limit is closed as it is (`stoppedWithin`, in
`src/timeout.ts`). And it lets go of the database, waiting as long as one request is
given for work nobody is waiting for any longer that still holds a connection to it.
From the signal to the end that is `DRAIN_SECONDS`, and twice `REQUEST_TIMEOUT_SECONDS`
and a tenth, at the outside: 63 seconds as the settings are left, and 68 on Kubernetes,
where the manifest sets a drain of 5. Work that outlasts its wait is cut off on this
side, and a line says so: a statement Postgres had already been given is carried out all
the same, and nothing puts that on record.

Every one of those times is kept by this process, which has to be free to look at its
clocks. With a Postgres server it is: a query is waited for. With the embedded Postgres
(no `DATABASE_URL`) a query is this process's own work, and while a backlog of them is
worked through no limit here is kept and no stop goes on. 3,000 lists asked for at once
held a server with a limit of 2 seconds for 7 to 11 seconds past the signal to stop. The
same server in front of a Postgres server had stopped a tenth of a second after it.

That much is the same under each web framework this project could have been created
with, and in Rust. What follows is what a client meets, as measured against a project of
each kind on Node 22.14, 22.23 and 26.13, which agree on every row. `L` is the limit, and
"by L and a tenth" is some moment from L to a tenth of L later (a second later, where a
tenth is less):

| What the client does                                    | Hono                                                          | Express          | Fastify                                                           | Rust (axum)                                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Sends a whole request that is not answered in time      | at L: `408`, no body, `Connection: close`, closed             | the same         | the same                                                          | the same, with a `Date` and `Content-Length: 0` besides                                                         |
| Sends part of a body, and has not been answered         | the same, at L                                                | the same         | the same; now and then the 408 is Fastify's own, as two rows down | the same, at L                                                                                                  |
| The work such a request started                         | goes on to its end, unless it was still waiting for the body  | the same         | the same                                                          | the same                                                                                                        |
| Sends header lines that never finish                    | by L and a tenth: Node's `408`, `Connection: close`, closed   | the same         | by L and a tenth: Fastify's `408`, a line of JSON, closed         | at L: closed, with nothing said                                                                                 |
| Connects and sends nothing                              | as the row above                                              | as the row above | as the row above                                                  | as the row above                                                                                                |
| Goes on sending a body after being refused (401, 403)   | answered with `Connection: close`, and closed at once         | the same         | the same                                                          | the same                                                                                                        |
| Sends a body to a route that reads none (`GET /health`) | answered with `Connection: close`, and closed at once         | the same         | the same                                                          | the same while the body is unfinished; one that had arrived whole is dropped unread, and the connection is kept |
| Keeps a connection after an answer, and asks nothing    | closed after 6 seconds                                        | the same         | closed after 73 seconds, Fastify's choice                         | closed after L                                                                                                  |
| Sends two requests at once on one connection            | answered in order; a `408` for the second waits for the first | the same         | the same                                                          | answered in order                                                                                               |
| Has not finished asking when the server is told to stop | closed, with nothing said, once what is in flight is answered | the same         | the same                                                          | the same, a second later; one that has sent nothing at all, at once                                             |

Header lines have a minute at most, whatever the limit, so with a limit over 60 seconds
the fourth and fifth rows end by a minute and a tenth of the limit, and in Rust all three
of its rows that say L end at a minute. Fastify's own `408` is
`{"error":"Request Timeout","message":"Client Timeout","statusCode":408}`, with no
`Connection: close`, though it closes the connection all the same. One body is read that
no route asked for: Express and Fastify read what is sent to a path they have no route
for before they say so, so that connection is kept when the body arrives whole, and is
answered nothing until the body's time is up when it does not.

There is no limit on how many requests are in flight at once: that is bounded by the
container's limits and by the database's pool.

## What is encrypted

What this service and its database send each other is encrypted whenever the database
can do it, with nothing to configure. `DATABASE_URL` is read the way Postgres's own tools
read it:

| `sslmode` in the URL       | What happens                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| none, or `prefer`          | encrypted if the server offers TLS, plain if it does not                                          |
| `require`                  | encrypted, or no connection at all                                                                |
| `verify-ca`, `verify-full` | encrypted, and the server's certificate is checked (`sslrootcert=<file>` for a private authority) |
| `disable`                  | never encrypted                                                                                   |

The line the server prints when it starts says what was agreed, for example
`encrypted in transit (TLSv1.3, X25519MLKEM768: post-quantum)`, or `NOT encrypted in
transit` and why. Node 26 reports the exchange; on a Node that does not, the line names
the protocol alone.

**Post-quantum.** X25519MLKEM768 is a key exchange that does a classical one and a
post-quantum one (ML-KEM) together, so that what is recorded today cannot be decrypted
later by whoever has a quantum computer. It is used when both ends agree to it:

- This service offers it first on Node 22.20 or newer. The image runs Node 26.
- PostgreSQL accepts it only when its `ssl_groups` setting lists it, and by default that
  setting lists classical exchanges only. `compose.yaml` sets it to `X25519MLKEM768` and
  nothing else, so in that stack a connection is post-quantum or is not made. On a
  managed database it is the provider's setting to change or to ask for.

All of it is yours to change: `sslmode` in the URL, `ssl_groups` on the server, and the
few lines in `src/database.ts` that decide how to connect.

**What this project does not encrypt.** The API and the app answer plain HTTP: put the app behind whatever
terminates TLS where it is deployed (a load balancer, an ingress, a reverse proxy). Data
at rest is the database's and the disk's to encrypt. And `prefer` and `require` keep what
is sent from being read on the way without proving whose server answered: across a
network you do not own, use `verify-full`.

## What it is made of

Three things are fetched from somewhere to make this. Each can be fetched from somewhere
else without a change to the code: a registry of your own, a mirror, or only what your
organisation has approved.

- **The image it starts from.** `node:26-slim`, from Docker Hub, pinned by its digest:
  the `ARG NODE_IMAGE` line in the `Dockerfile` reads `node:26-slim@sha256:...`, and
  what follows the `@` is the image that is built on. It is the same one on every
  machine until that line changes, so building again never picks up a newer image, and
  one that mends something has to be asked for.
  `docker buildx imagetools inspect node:26-slim` prints, as its first `Digest:`, what
  the tag names today, and that goes after the `@`. A tag and its digest change
  together, since Docker goes by the digest and never checks the tag beside it.
  `docker build --build-arg NODE_IMAGE=...` names another image for one build, and the
  `ARG` line names it for every build. That is how to build on a hardened image from a
  registry your programme has approved: by that registry's name for
  the image with its digest there, and not by a tag alone. The comment above the line
  says this where it is needed, and what the image has to have.
- **The packages.** From the public npm registry, at the versions `package-lock.json`
  holds and checked against the checksums it holds (`npm ci`), which is why that file is
  committed. A `.npmrc` beside `package.json` says where else they come from, and the
  image's build reads it. A registry's address belongs in it and a token does not.
- **The Postgres beside it**, where there is one. `postgres:18`, from Docker Hub, by its
  tag and not by a digest: it is the database for a machine of your own, and
  no part of what is deployed. `POSTGRES_IMAGE` names another for `compose.yaml`, and
  the `images:` list in `deploy/kubernetes/local/kustomization.yaml` names another for a
  cluster. Either can name one by its digest: `postgres:18@sha256:...` in the first, and
  a `digest:` line in the second.

Whether any of those packages has since been found to have a vulnerability is asked on
every run of CI, and once a week with nothing pushed:

```bash
npm audit --audit-level=high
```

It reads `package-lock.json`, asks the registry the packages come from, and fails on
anything rated high or critical: in what the server runs on, and in what only builds and
tests it, since a build tool with a hole in it has it on the machine that builds. The
weekly run is for the finding made after the last change here, which no push would ever
turn up. `npm audit fix` moves the lock file to fixed versions where the ranges in
`package.json` let it. Those ranges each start at a version that had no known
vulnerability when this project's template was last checked, so no install of it reaches
back to one that had.

```bash
npm run --silent sbom > sbom.cdx.json
```

writes a list of every package installed here: its name, its version, where it was
fetched from, its checksum and its licence. The format is CycloneDX, which the tools that
look packages up against known vulnerabilities read. On the day a package turns out to be
bad, the list is what says whether a given build had it, so CI writes one on every run
and keeps it with the run.

Three things to know about that list. It is of the machine it was written on, so write
the one you keep where the image is built. It holds every package, and has to: what a
browser is sent is built out of `devDependencies`, so leaving those out would leave out
React and everything drawn with it. And it stops at npm: what the base image holds (the
operating system's packages, Node itself) is not in it. Listing those takes a tool that
reads images, and which one is yours to choose.

## In a container

```bash
docker compose up --build      # the app on http://localhost:8080, the API on :3000, and a Postgres
docker compose down            # stop; the data stays in a volume
docker compose down --volumes  # stop, and throw the data away
```

`compose.yaml` runs the project the way it is deployed: the image the `Dockerfile` builds,
a Postgres server in place of the embedded one, and the migrations applied by a service of
their own (`migrate`) that runs to its end before the API starts. That last part is the
shape a deploy should keep. The server only ever sets up a database with nothing in it, so
after the first start a migration reaches the database because a step ran it, and never
because a container restarted.

One image is the whole project: the bundles, the built app, the packages the server
imports and `migrations/`. What it is started as says which part it is. It runs as an
unprivileged user, answers `SIGTERM` by finishing the requests in flight (after
`DRAIN_SECONDS`, where that is set: see On Kubernetes below), and has a health check that
asks `/health`, which both the server and the app answer. To build it on its own:

```bash
docker build --tag formationjs-example-golden-app-fullstack-sh .
docker network create formationjs-example-golden-app-fullstack-sh
docker run --name formationjs-example-golden-app-fullstack-sh-api --network formationjs-example-golden-app-fullstack-sh --publish 127.0.0.1:3000:3000 --env DATABASE_URL=postgres://... formationjs-example-golden-app-fullstack-sh
docker run --network formationjs-example-golden-app-fullstack-sh --publish 127.0.0.1:8080:8080 --env PORT=8080 --env API_URL=http://formationjs-example-golden-app-fullstack-sh-api:3000 formationjs-example-golden-app-fullstack-sh node dist/web-server.js
```

The two are on a network of their own, and what serves the app asks the server by its
container's name, which is how `compose.yaml` has them too. That works wherever Docker
does. `host.docker.internal` in `API_URL` does not: Docker Engine on Linux has no such
name unless a container is given it (`--add-host host.docker.internal:host-gateway`), and
the address behind it is not one a port published to `127.0.0.1` answers on.

Without `DATABASE_URL` the container uses the embedded Postgres and keeps its data inside
itself, which is fine for a look and gone with the container. A `DATABASE_URL` that is
there and empty is not that: it is what a secret that was not found hands a container,
and the server and the migrations stop on it (`DATABASE_URL is set and empty.`).

The user, password and database in `compose.yaml` are `app`, written there in the open,
for a database on your own machine. Nothing in that file is a secret, and nothing in it
should be copied to a place that needs one. The Postgres is not published to your
machine; `docker compose exec db psql -U app` opens a prompt in it.

## On Kubernetes

`deploy/kubernetes/` is this service as a cluster runs it, in three folders.

- `base/` is what is the same wherever it runs: the app, two of it behind a Service
  (`formationjs-example-golden-app-fullstack-sh-web`); the server, two of it behind another (`formationjs-example-golden-app-fullstack-sh`), which the app
  asks; and the migrations as a Job. One image is all three, started three ways. The pods run as a user that is not root, on a file system they
  cannot write to, with no privileges to gain. All of it is in a namespace of the
  project's own, named `formationjs-example-golden-app-fullstack-sh`, which refuses a pod that asks for more
  ([where it runs, and what it may use](#where-it-runs-and-what-it-may-use)).
- `local/` is an overlay for a cluster on your own machine (Docker Desktop, kind, k3d,
  minikube): the base, the image as you built it, and a Postgres with the same settings
  `compose.yaml` gives it.
- `aws/` is an overlay for the cluster that `deploy/terraform/aws` makes. It has a
  section of its own below.

No pod of the project's may talk to anything it has not been let to.
[Who the pods may talk to](#who-the-pods-may-talk-to), further down, says what is let and
what is yours to let.

**A project that checks tokens (`--auth oidc`) has two things to fill in first.** One is
the range of addresses its identity provider answers in, as the `cidr` at the bottom of
`deploy/kubernetes/base/identity.yaml`. Such a project is not applied until that line is
filled in. The `kubectl apply` below makes everything else, says of the one policy that
it is invalid and where to look, and fails. The file says what to put.

The other is whose tokens the servers believe: the ConfigMap at the end of
`deploy/kubernetes/local/identity.yaml`, which makes nothing as the project is created.
Take the `#` off it and put a provider's addresses in. Left as it is, the servers stop as
they start, saying which settings they lack. The addresses written there are an
example's, and nothing made up will do in their place: the servers fetch the provider's
keys, so there has to be a provider.

**A project that goes by a certificate (`--auth client-certificate`) has one thing to
decide first.** Its servers do not start until they are told which header a proxy writes
a certificate's subject in, and a cluster on your own machine has no such proxy. As the
project is created, `deploy/kubernetes/local/identity.yaml` tells them nothing: the
lines below make everything, and the servers stop as they start, saying which setting
they lack. To try the project there, take the `#` off the ConfigMap at the end of that
file, which holds the made-up names [Who is calling](#who-is-calling) uses for trying the
project by hand. Those settings are for a cluster that is yours alone, and are never a
deployment's. No proxy writes headers by those names, so none writes over them: behind
any proxy, a caller's own arrive as they were sent, and whoever can reach a server is
whoever they say they are.

```bash
docker build --tag formationjs-example-golden-app-fullstack-sh:local .
kubectl delete job formationjs-example-golden-app-fullstack-sh-migrate --namespace formationjs-example-golden-app-fullstack-sh --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/local
kubectl wait --for=condition=complete job/formationjs-example-golden-app-fullstack-sh-migrate --namespace formationjs-example-golden-app-fullstack-sh
kubectl rollout status deployment/formationjs-example-golden-app-fullstack-sh --namespace formationjs-example-golden-app-fullstack-sh
kubectl rollout status deployment/formationjs-example-golden-app-fullstack-sh-web --namespace formationjs-example-golden-app-fullstack-sh
kubectl port-forward service/formationjs-example-golden-app-fullstack-sh-web 8080:80 --namespace formationjs-example-golden-app-fullstack-sh   # the app: http://localhost:8080
```

A cluster does not look in your machine's Docker for an image. Between the first two lines,
put it where the cluster can see it: `kind load docker-image formationjs-example-golden-app-fullstack-sh:local`,
`k3d image import formationjs-example-golden-app-fullstack-sh:local`, or nothing at all on Docker Desktop.

Everything those lines make is in the namespace `formationjs-example-golden-app-fullstack-sh`, which the apply makes first.
A `kubectl` line that names no namespace asks about `default`, where there is nothing of
this project's, so each line here names it.
`kubectl config set-context --current --namespace=formationjs-example-golden-app-fullstack-sh` makes it the one that is
meant when none is named. `kubectl delete --kustomize deploy/kubernetes/local` takes the
namespace away and everything in it with it: on a cluster of your own that is the
database's disk, and what was stored on it.

Those lines are also what a deploy is. The Job (`node dist/migrate.js`) is deleted
first because a Job cannot be changed once it exists. A server that finds a migration
pending does not start, so the pods of a new image wait, restarting, until the Job has
run, and the pods of the old image answer meanwhile.

A pod that is being replaced does not stop the moment it is told to. It goes on answering
for `DRAIN_SECONDS` (5, in `base/api.yaml`), asking each client to close the connection
its request came on, and only then stops taking requests and finishes the ones in flight.
The cluster tells whatever sends a pod requests that the pod is leaving at the moment it
tells the pod, and requests keep arriving until that has got round: a server that stopped
at once would refuse them. Something in front of the cluster that is slower to stop
sending needs a larger number. Where `DRAIN_SECONDS` is not set, which is everywhere but
here, the server stops as soon as it is told. It is a whole number of seconds, from 0 to
3600: an hour is as long as anything in front of a server takes to hear that it is
leaving, and a limit catches the number written in milliseconds. One that is not such a
number stops the server when it starts, as the settings under Where it listens do, and
is not taken for 0.

What has to cover all of a stop is the time the pod is given for one
(`terminationGracePeriodSeconds`), which the server is not told: past it the pod is
killed, with nothing said of what it was in the middle of, and left unset it is 30
seconds, which one slow request uses up. `base/api.yaml` sets 75: the 5 of the
drain, 33 for a request and a tenth, 30 more for work that still holds the database,
which is 68, and a margin. Raise it by as much as `DRAIN_SECONDS` is raised, and by twice
as much as `REQUEST_TIMEOUT_SECONDS` is. The app's own pods are given 45 (`base/web.yaml`): the drain, and the 30
seconds after which the app closes whatever it is still passing to the server
(`API_PATIENCE`). A client of the app's that has not finished asking is not waited for.

A pod that is starting does not give up on its database the moment it is refused, either.
A new pod's first connection can be refused for a reason that passes by itself: the
database is still starting, or the cluster's network has not yet learned that the new pod
is one a policy lets through (see [who the pods may talk to](#who-the-pods-may-talk-to)).
The server and the migrations keep trying for `DATABASE_WAIT_SECONDS` (30, in
`base/api.yaml` and `base/migrate.yaml`) before they take that for the answer. Only
silence is waited out: a wrong password, or a certificate for another name, is the
database answering, and is reported at once. Where the variable is not set, which again
is everywhere but here, there is one try.

A rollout replaces one server at a time. A machine being emptied does not, unless it is
told to: `kubectl drain`, an upgrade, or a cluster that replaces its own machines asks to
remove each pod on the machine, and both servers can be on it. `base/api.yaml` has a
PodDisruptionBudget that lets one go at a time, so the second is refused until the first
one's replacement is ready. No pod here is given a token for the cluster's own API
(`automountServiceAccountToken: false`): none of them asks the cluster anything. Take the
line out of a pod that you make do so. What the budget does not do is put the two servers
on different machines. A machine that fails takes whatever is on it, with no asking: to survive that,
spread the servers in your overlay (`topologySpreadConstraints`), which on a cluster that
makes machines to order means paying for a second one.

During a deploy the servers of the old version answer on tables the new version's
migrations have already changed. A column that is added does them no harm. One that is
removed or renamed does: they still read it, and answer 500 until they have been replaced.
So take something away in two deploys: first a version that no longer uses it, and then
the migration that removes it. `formation sync` warns when a migration it writes deletes
a column (`migration/destructive`), and that warning is the moment to split the change.

Going back a version is those lines again with the earlier tag. It does not undo a
migration, and nothing does: the earlier version runs on the tables as the later one left
them. It starts all the same, and says as it starts, as the Job does, which migrations the
database has had that it does not hold. It reads and writes the columns it knows and
leaves the others alone, so what the later version stored is still there when you go
forward again. Two things it cannot run on: a table that has lost a column it still uses,
which is the other reason to take one away in two deploys, and a column the later version
made required and gave no default, which it cannot write a record without.

A deployment has an overlay of its own beside `local/`, with four things in it: which
image (from your registry), a Secret called `formationjs-example-golden-app-fullstack-sh-database` holding where the
database is under the key `url` (a URL with no password in it) and its password under the
key `password` (the server and the migrations mount that one as a file and are told its
name, `DATABASE_PASSWORD_FILE`; `aws/` mounts the password from where AWS keeps it, in
place of a Secret), a policy that lets the server and the migrations out to where
that database is, and whatever is in front of the app's Service, `formationjs-example-golden-app-fullstack-sh-web`.
That is the one way in: the server's own Service is for the app to ask, and nothing
outside the cluster needs to reach it. The comment at the top of
`base/kustomization.yaml` shows the shape.

What is not here, and is yours to add in that overlay: an Ingress or a gateway, its
certificate (the Service is plain HTTP inside the cluster) and the policy that lets it
in, autoscaling, and the registry the image is pushed to.

`.github/workflows/ci.yml` runs on every push to `main` and every pull request: install
from the lock file, typecheck, test, build, list what it is made of (kept with the run,
as `sbom`), ask whether any of it has a known vulnerability, and build the image. It
runs once a week besides, for that one question. It publishes nothing.
Commit `package-lock.json`, which both it and the image install from.

Each action the workflow runs is named by the commit it is, with the release that commit
is beside it in a comment: a tag such as `v7` can be pointed at other code tomorrow, and
a commit cannot. To move one to a newer release, ask for the commit of that release's tag
(`git ls-remote https://github.com/actions/checkout 'refs/tags/v7.0.1*'`, where a line
ending `^{}` is the one to take if there are two) and change the commit and the comment
together.

The Node line is written in three places that have to agree: the tag of `NODE_IMAGE` in
the `Dockerfile` (with its digest, which changes with it), `node-version` in the
workflow, and `engines` in `package.json`.

### Where it runs, and what it may use

Everything of the project's is in one namespace, named `formationjs-example-golden-app-fullstack-sh` as the project is
(`base/namespace.yaml`), and not in `default` with whatever else a cluster holds. A
namespace is what a cluster's own rules hang on: who may read the Secrets in it, how much
it may use, and what a pod in it may ask for.

This one asks the cluster to hold its pods to the `restricted` Pod Security Standard,
the strictest of the three Kubernetes defines, and to refuse a pod that does not meet
it: one that may run as root, keeps a capability, can gain privileges, mounts a folder of
the machine's or shares its network. The project's own pods meet it. What that means for
you is that anything you put in this namespace has to meet it too (a sidecar, a job of
your own, a `kubectl run` to look at something), and the cluster says what is missing
when one does not. A Deployment whose pods are refused is itself accepted, and it is
`kubectl describe replicaset --namespace formationjs-example-golden-app-fullstack-sh` that has the refusal. Something that
cannot meet the standard belongs in a namespace of its own, and not in this one made
weaker. A cluster older than Kubernetes 1.23 does not act on these labels and enforces
nothing by them.

Every container says what it is promised and what it may not pass:

| Pod                                                        | Processor it asks for | Memory it asks for | Memory it may not pass |
| ---------------------------------------------------------- | --------------------- | ------------------ | ---------------------- |
| a pod that serves the app (`base/web.yaml`)                | 25m                   | 64Mi               | 256Mi                  |
| a server (`base/api.yaml`)                                 | 50m                   | 128Mi              | 512Mi                  |
| the migrations (`base/migrate.yaml`)                       | 50m                   | 128Mi              | 512Mi                  |
| Postgres, on a cluster of your own (`local/postgres.yaml`) | 50m                   | 128Mi              | 512Mi                  |

They are somewhere to start and not a measurement. Watch what a server uses under the
load you give it (`kubectl top pod --namespace formationjs-example-golden-app-fullstack-sh`, on a cluster that measures)
and change the numbers in your overlay. What is asked for is what the cluster sets aside,
and what a busy machine shares its processor out by. The limit on memory is a ceiling: a
container that passes it is killed and started again (`OOMKilled`, in
`kubectl describe pod`), and without one the pod that is killed when a machine runs out
is whichever the machine picks, which may be somebody else's.

There is no limit on the processor, on purpose. A server over such a limit is not
killed. It is stopped for the rest of each tenth of a second, in the middle of whatever
request it was answering, and that happens while the machine has processor to spare.
What it asks for already promises it its share when the machine has none. A namespace
with a quota that counts processor limits asks for one all the same, and says so when
this is applied.

### Who the pods may talk to

A cluster lets every pod reach every other, in every namespace, unless it is told
otherwise, and a server that has been broken into is then a way to everything else the
cluster runs. `base/network.yaml` tells it otherwise for this project's pods: nothing
reaches them and they reach nothing. Each thing they do need is then let by a policy of
its own, beside what needs it.

| Policy                                                                                                               | In                    | What it lets                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `formationjs-example-golden-app-fullstack-sh-default-deny`                                                           | `base/network.yaml`   | nothing, to or from any pod of the project's                                                                                                                                                                                                                                                                                                                                                                                |
| `formationjs-example-golden-app-fullstack-sh-dns`                                                                    | `base/network.yaml`   | every pod look up a name, at the cluster's own DNS (the `kube-dns` pods in `kube-system`) and nowhere else                                                                                                                                                                                                                                                                                                                  |
| `formationjs-example-golden-app-fullstack-sh-web-to-api`, `formationjs-example-golden-app-fullstack-sh-api-from-web` | `base/web.yaml`       | the app's pods ask the server's, and nothing else ask them                                                                                                                                                                                                                                                                                                                                                                  |
| `formationjs-example-golden-app-fullstack-sh-identity-provider`                                                      | `base/identity.yaml`  | the server out on HTTPS to the addresses the file names, to fetch the keys tokens are checked against. As created it names none: where your provider is, is yours to say, at the bottom of the file, and until it is said a cluster refuses this one policy and the apply fails. Live in a project that asks who is calling (`--auth oidc`); otherwise the file holds it with a `#` on every line, for the day that changes |
| `formationjs-example-golden-app-fullstack-sh-from-proxy`                                                             | `base/identity.yaml`  | the proxy in, in a project that goes by a certificate (`--auth client-certificate`). Written out with a `#` on every line: which proxy it is, is yours to say                                                                                                                                                                                                                                                               |
| `formationjs-example-golden-app-fullstack-sh-database`, `formationjs-example-golden-app-fullstack-sh-postgres`       | `local/postgres.yaml` | the server and the migrations reach the Postgres pod, and nothing else reach it                                                                                                                                                                                                                                                                                                                                             |
| `formationjs-example-golden-app-fullstack-sh-database`                                                               | `aws/network.yaml`    | the server and the migrations out to the network the database is in, on port 5432                                                                                                                                                                                                                                                                                                                                           |
| `formationjs-example-golden-app-fullstack-sh-dns-address`                                                            | `aws/network.yaml`    | every pod look up a name at the one address Terraform writes: the `.10` address of the range the cluster gives its Services. On EKS in Auto Mode the DNS is not pods that a policy can name, and that address is where AWS says it answers. That is AWS's documented arrangement, and it held where these files were applied, on 10 December 2026                                                                           |

Policies add up: a pod may do what any one of them allows. So a rule is taken away by
deleting it, and never by writing another.

Five things follow from starting shut.

- **Nothing lets a request in.** `kubectl port-forward` is not stopped, since it arrives
  inside the pod. Anything else is: an Ingress controller or a
  gateway is let in by the overlay that adds it, with a policy that names who. It is let
  in to the app's pods (`app.kubernetes.io/component: web`, port 8080) and not the
  server's. The top of `base/network.yaml` has one written out, for the server: change
  the component and the port.
- **An overlay of your own says where the database is**, as `local/` and `aws/` each do.
  Without that the server cannot reach it, and a server that cannot reach its database
  does not start.
- **A project that checks tokens says where its provider is, and is not applied until it
  has.** A policy names addresses and cannot name a host, and which addresses your
  provider answers at is not something these files can know. So where the range goes, at
  the bottom of `base/identity.yaml`, there is a sentence, and a cluster refuses a policy
  whose range is not one. `kubectl apply --kustomize` makes everything else, says

  ```text
  The NetworkPolicy "formationjs-example-golden-app-fullstack-sh-identity-provider" is invalid: spec.egress[0].to[0].ipBlock.cidr:
  Invalid value: "say where the identity provider is: see deploy/kubernetes/base/identity.yaml":
  must be a valid CIDR value, (e.g. 10.9.8.0/24 or 2001:db8::/64)
  ```

  and fails, each time, until the line is filled in. With `--dry-run=server` it says the
  same and makes nothing. With `--dry-run=client` the cluster is not asked, and nothing is
  said. What a failed apply did make depends on what else has been said. As the project
  was created, with no ConfigMap `formationjs-example-golden-app-fullstack-sh-identity`, it is a server that does not start:
  each pod says which of its three settings it was not given, is restarted, and nothing
  answers. With that ConfigMap made and the line still not filled in, it is a server that
  starts and reaches no provider, and answers 500 to a request that carries a token. An
  address nothing answers at would have been
  taken without a word, and found out by a caller. The file says what to put
  for a provider whose addresses stay put, for one in the cluster, and for one whose
  addresses cannot be listed. What it does not do unasked is let the server out to
  anywhere on that port: anywhere is the rest of the cluster, the address a machine's
  metadata is served at, and every address on the internet.

- **Names are looked up at the cluster's DNS and nowhere else.** Port 53 to any address
  is a way out for whatever a pod holds, a name at a time. A cluster whose DNS is not
  pods labelled `k8s-app: kube-dns` in `kube-system` (k3s, kind, minikube, Docker Desktop
  and EKS's CoreDNS all are) needs the policy `formationjs-example-golden-app-fullstack-sh-dns` changed to say what it is, or
  nothing of the project's can find its database by name.
- **A policy is only as good as what enforces it.** A cluster whose network does not
  enforce policies takes these, lists them, and does nothing with them. This tells which
  yours is, once the project is deployed from `local/`:

  ```bash
  kubectl run stranger --namespace default --rm --attach --restart=Never --image=postgres:18 \
    --command -- pg_isready --host=formationjs-example-golden-app-fullstack-sh-postgres.formationjs-example-golden-app-fullstack-sh --timeout=5
  ```

  The stranger is put in `default`, and so calls the database by its namespace as well as
  its name. In the project's own namespace a pod made this way would be refused before
  it asked anything, since it starts as root.

  `no response` is a cluster that enforces them: a pod that is nothing of this project's
  got no answer from its database. `accepting connections` is one that does not.

## On AWS

`deploy/terraform/aws/` makes a place on AWS for this service to run, and
`deploy/kubernetes/aws/` is the overlay that puts it there. Terraform makes six things.

- **A network of its own**, a VPC over two zones, so that nothing depends on what the
  account already holds.
- **A cluster**: EKS in Auto Mode, which makes and retires the machines itself. There is
  no node group to size or patch, and no machine has an address the internet can reach.
- **A Postgres**: RDS, PostgreSQL 18, with no public address, let in from the cluster
  alone, its disk encrypted with the project's key, a week of backups kept, and protected
  from deletion. Its password is AWS's to keep and to change, and is handed to nobody:
  [the database's password](#the-databases-password).
- **A registry**: ECR, where a tag that has been pushed cannot be pushed over.
- **A record of what is asked of them**: what every container prints, the service's
  record of who changed what among it, and the cluster's audit log, the network's
  connections and the database's log, kept a year. [What is recorded](#what-is-recorded)
  says what is in it, what it costs, and why who may read it matters.
- **A key**: in KMS, the account's own, its key material replaced every year. The
  database, what the cluster stores, the images and the logs are encrypted with it.
  [What it is encrypted with](#what-it-is-encrypted-with) says what that means before an
  apply, and before a destroy.

The database accepts TLS 1.3 and the post-quantum key exchange (X25519MLKEM768) and
nothing else, which is not what RDS does unless told. The service is handed a
`DATABASE_URL` with `sslmode=verify-full` and the certificates of AWS's authorities, so it
also checks that what answers is its own database. Both are yours to change:
`database_key_exchange` in `variables.tf` is the first, and the URL is put together in
`kubernetes.tf`. There is no password in it: [the database's password](#the-databases-password)
is AWS's to keep, and the pods read it from AWS.

Two things have to be said before Terraform will plan anything, and neither has a
default. A deployment that is somewhere, and open to somebody, because nothing was said
is not one anybody decided on.

- `region`: where all of it is made.
- `api_access_cidrs`: who may reach the cluster's API server, as IPv4 ranges. It asks for
  AWS credentials whoever calls, and this decides who gets as far as being asked. Put the
  addresses the people and pipelines that run the cluster reach AWS from, as AWS sees
  them: one machine's, with `/32` after it (`curl https://checkip.amazonaws.com` says
  yours); an office's or a VPN's range; or, for an organisation whose traffic leaves
  through a boundary of its own (an agency network on its way to GovCloud through a cloud
  access point), the ranges that boundary sends from, which whoever runs it will tell
  you. These are public addresses: one inside a network of your own is not what AWS
  sees, and EKS may refuse a private or reserved range at the apply. Every address there
  is, `["0.0.0.0/0"]`, is accepted when it is written out.

`terraform.tfvars.example` has both, empty, and what else is most often said. Copied to
`terraform.tfvars` it is read without being asked for. Commit it, so that the next apply
is told the same: nothing that belongs in it is a secret.

You need Terraform 1.9 or newer, the AWS CLI signed in to an account, `kubectl` and
Docker. Once, to make the place (about twenty minutes: it says what it will make and asks
before it does):

```bash
cd deploy/terraform/aws
cp terraform.tfvars.example terraform.tfvars   # and fill in `region` and `api_access_cidrs`
terraform init
terraform apply
aws eks update-kubeconfig --region "$(terraform output -raw region)" --name "$(terraform output -raw cluster)"
cd ../../..
```

Nothing is put in the cluster by hand. The database's password is not Terraform's to
know and not yours to carry: AWS makes it, keeps it in Secrets Manager and changes it
every week, and the pods that sign in to the database read it from there, as a file.
[The database's password](#the-databases-password) says how, what happens while it is
changing, and what a deployment that was applied the old way has to do.

A project that checks tokens (`--auth oidc`) is not applied until
`deploy/kubernetes/base/identity.yaml` says where its identity provider is: the release
below makes everything else and fails at that one policy
([who the pods may talk to](#who-the-pods-may-talk-to)). Fill the line in before the
first release.

Such a project has a second thing to fill in before then: whose tokens the servers
believe, which on AWS is the ConfigMap at the end of
`deploy/kubernetes/aws/identity.yaml`. Terraform makes no identity provider, so nothing
it writes says which is yours, and the file makes nothing as the project is created: take
the `#` off the ConfigMap and put your provider's addresses in. Left as it is, the
servers stop as they start, saying which settings they lack, and the release waits at
`kubectl rollout status` until it gives up. What serves the app reads the same
ConfigMap, and `OIDC_CLIENT_ID` is a line to add there for it.

A project that goes by a certificate (`--auth client-certificate`) is not brought up by
the lines below at all. Under this overlay nothing checks a certificate, so
`deploy/kubernetes/aws/identity.yaml` tells its servers nothing, on purpose, and they
stop as they start. It is released behind [a way in](#a-way-in), once Terraform has been
told a domain and whose certificates to take
([callers with a certificate](#callers-with-a-certificate)), with
`deploy/kubernetes/aws-door` in the `kubectl apply` line in place of
`deploy/kubernetes/aws`.

The apply writes two files into `deploy/kubernetes/aws/`: `terraform.env` (where the
registry is, which addresses are the network's own, which is as far as the overlay's
policy lets the service go to find its database, the one address that answers the
cluster's DNS, which is the only place a name may be asked, where the database is, as a
URL with no password in it, and which secret in Secrets Manager its password is kept in,
by name) and
`database-ca.pem` (who signs the
database's certificate). Neither is a
secret, the overlay does not build without them, and both are to be committed. Then, for
this release and each one after it:

```bash
registry="$(terraform -chdir=deploy/terraform/aws output -raw registry)"
region="$(terraform -chdir=deploy/terraform/aws output -raw region)"
aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "${registry%%/*}"
docker build --platform linux/amd64 --tag "$registry:0.1.0" .
docker push "$registry:0.1.0"
kubectl delete job formationjs-example-golden-app-fullstack-sh-migrate --namespace formationjs-example-golden-app-fullstack-sh --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/aws
kubectl wait --for=condition=complete --timeout=10m job/formationjs-example-golden-app-fullstack-sh-migrate --namespace formationjs-example-golden-app-fullstack-sh
kubectl rollout status deployment/formationjs-example-golden-app-fullstack-sh --namespace formationjs-example-golden-app-fullstack-sh
kubectl rollout status deployment/formationjs-example-golden-app-fullstack-sh-web --namespace formationjs-example-golden-app-fullstack-sh
kubectl port-forward service/formationjs-example-golden-app-fullstack-sh-web 8080:80 --namespace formationjs-example-golden-app-fullstack-sh   # the app: http://localhost:8080
```

A release is a new tag: in the two `docker` lines, and as `newTag` in
`deploy/kubernetes/aws/kustomization.yaml`. Going back a version is putting the old tag
back there. The first deploy waits a minute or two, because the cluster makes a machine
when the first pod needs one.

`kubectl delete --kustomize deploy/kubernetes/aws` takes the namespace away and
everything in it with it, as it does for `local/`. Nothing in it was made by hand, so the
next deploy makes all of it again. The database itself is not in the cluster, and is not
touched, and neither is its password, which is in Secrets Manager. The same line takes away the setting
that has the cluster enforce policies at all, for whatever else it runs
(`aws/network.yaml` says more).

`terraform test`, in `deploy/terraform/aws`, needs no account. It runs the configuration
against providers that make nothing, and holds the decisions that are easy to lose in an
edit: no public address, encryption on and with the project's key, the key exchange,
deletion protection.

**It costs money from the first minute.** The cluster, the network's way out (a NAT
gateway) and the database are each billed by the hour, deployed to or not. The key is a
dollar a month, a dollar more after each of its first two yearly rotations, and three
cents for every ten thousand uses past a month's first twenty thousand. Those are the
prices on AWS's page for KMS when this was written, and GovCloud's are its own. Nothing can be
destroyed by accident: `terraform destroy` stops at the database until the deployment has
been declared disposable. To take all of it down, the data included and with no last
snapshot:

```bash
cd deploy/terraform/aws
terraform apply -var disposable=true
terraform destroy -var disposable=true
```

If an apply stopped part way (a permission whoever applied does not hold, a quota), the
first of those two would try again to make what failed, and stop where it stopped before,
with everything that was made still up and billed. Declare disposable only the two things
that refuse to go until they are told they may, and then destroy:

```bash
terraform apply -var disposable=true -target=aws_db_instance.this -target=aws_ecr_repository.this
terraform destroy -var disposable=true
```

A load balancer is the third such thing, where there is a way in:
`-target='aws_lb.door[0]'`.

What is recorded is kept on the same terms. Until the deployment has been declared
disposable, a destroy leaves the log groups in the account (Terraform lets go of them
and does not delete them) and stops at the bucket the load balancer's logs are in while
there is anything in it: the record of a deployment outlives the deployment unless
somebody says otherwise. A group that is left goes on being charged for what it holds
until that is old enough to be deleted, and a new deployment of the same name stops at
it, since it is already there: delete it, or `terraform import` it. In a stack that was
never whole, the logs are named like the rest:
`-target=aws_cloudwatch_log_group.cluster`, `-target=aws_cloudwatch_log_group.network`,
`-target=aws_cloudwatch_log_group.database`, `-target=aws_cloudwatch_log_group.containers`
and, where there is a way in,
`-target='aws_s3_bucket.door_logs[0]'`.

Name only the ones `terraform state list` shows. One that was never made would be made
by this, to be destroyed.

One thing is not gone when a destroy is done: the key. KMS deletes no key at once. A
destroy asks for the deletion and the key then waits, seven days for a deployment that
was declared disposable, listed in the account as pending deletion, of no use to anybody
and not charged for. Nothing was left behind by mistake, and there is nothing to do
about it. Its name, `alias/formationjs-example-golden-app-fullstack-sh`, goes at once, so the same deployment can be made
again the same day. What is under the key can be read only while the key lives, and that
includes the log groups an earlier destroy left in the account and any snapshot of the
database taken by hand: [what it is encrypted with](#what-it-is-encrypted-with) says how
to keep them, and it is to be read before the destroy.

Whoever applies has to be allowed to hand two roles to the services that use them
(`iam:PassRole`): the cluster's and the machines'. AWS lists both `eks.amazonaws.com` and
`ec2.amazonaws.com` as who a role is handed to when a cluster is created, and an apply by
somebody allowed the first alone made everything but the cluster and stopped there, for
the machines' role. Terraform also did not read the credentials of an AWS CLI profile that
assumes a role from one signed in with `aws login`. Hand them over in the environment
instead: `eval "$(aws configure export-credentials --profile <name> --format env)"`.

What is recorded adds to what whoever applies has to be allowed. A third role to hand
over, the one the network's log is written with (`iam:PassRole`, to
`vpc-flow-logs.amazonaws.com`, and the calls that make a role and give it a policy). The
log groups: `logs:CreateLogGroup`, `logs:PutRetentionPolicy`, `logs:TagResource`,
`logs:DeleteLogGroup`, and the calls that describe and list them. The network's log:
`ec2:CreateFlowLogs`, `ec2:DescribeFlowLogs`, `ec2:DeleteFlowLogs`. And with a way in, a
bucket and its settings: `s3:CreateBucket`, `s3:DeleteBucket`, and the `Put` and `Get` of
its policy, its public access block, its encryption, its lifecycle and its tags.

The key adds to it again. To make the key and read it back: `kms:CreateKey`,
`kms:TagResource`, `kms:PutKeyPolicy`, `kms:EnableKeyRotation`, `kms:DescribeKey`,
`kms:GetKeyPolicy`, `kms:GetKeyRotationStatus`, `kms:ListResourceTags`, `kms:CreateAlias`
and `kms:ListAliases`. To take it down: `kms:DeleteAlias` and `kms:ScheduleKeyDeletion`.
To hand it to what uses it: `kms:CreateGrant`, which the database, the cluster and the
registry are each made with, and `kms:RetireGrant`, which ECR asks of whoever deletes a
repository. And where callers are asked for a certificate, `kms:GenerateDataKey` and
`kms:Decrypt`, to put the authorities' files in their bucket and for the load balancer to
read them, which it does as whoever applies. The key's own policy allows those last two
through S3 and not otherwise, so a policy of yours that allows them only that way
(`kms:ViaService`) is enough. KMS makes no key whose policy would keep its maker from
changing that policy afterwards, which is why `kms:PutKeyPolicy` is on the list from the
start. The list is read from the provider's source and from AWS's pages for each service.
An apply has since shown it to be enough. On 10 December 2026 a project created with
`--template rust-service` was applied in `us-east-1`, and destroyed, by a role that held
three policies written for the purpose (and three lines more, for what the script that
ran it does by itself), and none of its calls was refused. Every action named in this
paragraph is in those policies and was among the calls it made. They are written out in
full, to fill in and paste, with what that run used of them and what it did not, in
[formation's repository](https://github.com/Scrumrot/formationjs/blob/main/docs/deploy-role.md).

The database's password adds to it once more. A fourth role to hand over, the one the
pods read the password as (`iam:PassRole`, to `pods.eks.amazonaws.com`). What mounts the
password in a pod, which is an add-on of the cluster's: `eks:CreateAddon`,
`eks:DescribeAddon`, `eks:UpdateAddon` and `eks:DeleteAddon`. What ties the pods' service
account to that role: `eks:CreatePodIdentityAssociation`,
`eks:DescribePodIdentityAssociation`, `eks:UpdatePodIdentityAssociation` and
`eks:DeletePodIdentityAssociation`. And the secret itself, which RDS makes as whoever
applies: `secretsmanager:CreateSecret` and `secretsmanager:TagResource`, and on the key
`kms:DescribeKey`, `kms:GenerateDataKey`, `kms:Decrypt` and `kms:CreateGrant`, which is
what RDS's page asks for a secret under a key of the account's own. The key's policy
allows the middle two through Secrets Manager and not otherwise. Changing the password at
a time of your own choosing is `secretsmanager:RotateSecret`. These are the calls each
thing is made, read back, changed and deleted with, and what AWS's pages ask for. That
apply was refused none of them, and made every one but three. `eks:UpdateAddon` and
`eks:UpdatePodIdentityAssociation` change what is already there, and it changed nothing.
`secretsmanager:RotateSecret` is no call of an apply's: it is for whoever changes the
password by hand, and the policies there leave it out.

Keeping what the containers print adds a fifth role to hand over, the one the add-on's
Fluent Bit writes as (`iam:PassRole`, to `pods.eks.amazonaws.com`), a second add-on with
what ties it to that role, which are the same calls as the first, and three more log
groups, which are the same calls as the others. That apply did all of this too, and was
refused nothing.

If you have added anything that makes the cluster create something in AWS (an Ingress
makes a load balancer, a volume claim a disk), delete that from the cluster first, or the
network it sits in cannot be removed.

What is not here:

- **A way in, until it is given a domain.** The last line above is a tunnel from your
  own machine. _A way in_, below, is the rest.
- **A place for Terraform's state.** It is a file beside the configuration. It holds no
  password, since the database's is AWS's to keep, and it holds everything else Terraform
  made, by name and in full: the network, who may reach the cluster, every role's
  policy. `.gitignore` keeps it out
  of the repository, and that is all that is done for it. For anything that is not thrown
  away the same week, and before a second person or a pipeline applies it, keep the state
  somewhere that is encrypted, keeps every version, and lets in only the people who
  apply. `versions.tf` has an S3 backend written out with a `#` on every line, and says
  how the state is moved into it.
- **A change of password that no request notices.** AWS changes the database's password
  every week, and a connection opened in the minute before the pods' file has caught up
  is refused, and the request that needed it fails.
  [The database's password](#the-databases-password) says what that comes to.
- **Everything under the one key.** The load balancer's logs are encrypted with keys S3
  holds, the machines' own disks are as the cluster makes them, and Terraform's state is
  wherever it was put. [What it is encrypted with](#what-it-is-encrypted-with) says why
  of each.
- **A database role per service.** The service connects as the database's owner.
- **Survival of a zone.** There is one NAT gateway and, unless `database_multi_az` is
  set, one database machine.
- **A pipeline that deploys.** The lines above are run by a person.

### The database's password

Nobody is handed the database's password, and nothing these files make holds it: not
Terraform's state, not an output, and not a Secret in the cluster.

- **AWS makes it and keeps it.** RDS makes the password when it makes the database and
  puts it in Secrets Manager, in a secret of its own, encrypted with the project's key
  (`database.tf`). Terraform is told which secret that is, and nothing more.
- **AWS changes it**, every seven days, on the database and in the secret.
- **The pods read it from there, as a file.** The server and the migrations mount the
  password at `/etc/database-password/password` and are told to read it from there
  (`DATABASE_PASSWORD_FILE`), beside a `DATABASE_URL` that has no password in it. What
  mounts it is the Secrets Store CSI driver with AWS's provider for it, which Terraform
  installs in the cluster as an EKS add-on (`password.tf`) and tells to look for a new
  password once a minute.
- **And only they can.** They run as a service account, `formationjs-example-golden-app-fullstack-sh-database`, which
  Terraform ties to a role that may read that one secret and nothing else (EKS Pod
  Identity). No other pod of the project's runs as it, and a pod that runs as anything
  else is refused the secret by AWS (`deploy/kubernetes/aws/database.yaml`).

**When it changes.** RDS sets the new password on the database and writes it to the
secret, and the file in each pod follows within a minute or two: the driver looks once a
minute, and the machine a pod is on hands the file over on a turn of its own. Connections
that are open stay open: Postgres asks for a password when a session
starts and never again. A connection opened in between, with the password the file still
holds, is refused, and the request that needed it fails. A pod that starts in that minute
is refused too and is started again by the cluster, and a migration is tried again by its
Job.

The server reads the file each time it opens a connection, so the first connection it
opens once the file has caught up is let in, and nothing is restarted.

So a change of password is, at the worst, a minute or two once a week in which some
requests fail. When that falls is AWS's to say. To have it at a time of your own, ask RDS,
which is the way its own page gives for a password it keeps:

```bash
aws rds modify-db-instance --db-instance-identifier formationjs-example-golden-app-fullstack-sh --rotate-master-user-password --apply-immediately
```

If new connections go on being refused long after a change, the file in the pods is not
being brought up to date, and `password.tf` says what tells the driver to. Replacing the
pods has each read the secret afresh:
`kubectl rollout restart deployment/formationjs-example-golden-app-fullstack-sh --namespace formationjs-example-golden-app-fullstack-sh`.

Whoever IAM allows can read the password as it is now, with
`aws secretsmanager get-secret-value --secret-id "$(terraform -chdir=deploy/terraform/aws output -raw database_secret)"`.
The secret is the
database's: it cannot be deleted by itself, and RDS deletes it with the database.

**A deployment that was applied with a password of Terraform's own.** These files are
written when a project is created, so a project created now never had one. A deployment
applied from files that made the password with Terraform, and put the database's URL in
a Secret by hand, can be moved, and it is more than an apply. What a plan says once
these files are over its own, as read in the provider's source and AWS's pages, and not
seen happen:

- **The database is changed in place**, not replaced: it is handed to RDS to keep its
  password. AWS says the database does not stop for it. AWS also says the change is made
  at once, whatever the maintenance window, and it makes a new password at once.
- **The old password is forgotten** (`random_password.database` is destroyed). Run
  `terraform init` again before the plan: that password was made by the `random`
  provider, which these files no longer name, and Terraform needs it one last time.
- **What mounts the password is made**: the add-on, the role and what ties the service
  account to it. `terraform.env` is written again with two more lines, and the output
  `database_url` is gone: `database_address` and `database_secret` are in its place.

**A plan made straight away stops, with `Invalid index`.** The role that reads the
secret is written in terms of the secret, and until RDS keeps the password Terraform
takes the database to have none. So the provider reads at 6.74, and a plan for the
database alone (`-target`) stops the same way. The database is therefore handed over by
hand first, and Terraform is brought in after:

```bash
# 1. Build and push an image from the project as it is now, and have its release ready.

# 2. Hand the database over, under the project's key. From here the old password is nobody's.
aws rds modify-db-instance --db-instance-identifier formationjs-example-golden-app-fullstack-sh --manage-master-user-password \
  --master-user-secret-kms-key-id "$(terraform -chdir=deploy/terraform/aws output -raw key)" --apply-immediately

# 3. Wait for RDS, which goes on working after that command has returned. Go on once this
#    says `active`: sooner, the plan stops as it did before, or AWS refuses the change.
aws rds wait db-instance-available --db-instance-identifier formationjs-example-golden-app-fullstack-sh
aws rds describe-db-instances --db-instance-identifier formationjs-example-golden-app-fullstack-sh \
  --query "DBInstances[0].MasterUserSecret.SecretStatus" --output text

# 4. Everything else: Terraform finds the secret RDS made, and makes what mounts it.
terraform -chdir=deploy/terraform/aws init
terraform -chdir=deploy/terraform/aws apply

# 5. Commit terraform.env, and release.
```

The key is said at step 2 because the key a secret is under cannot be changed
afterwards. A deployment with no key yet is brought under one first
([What it is encrypted with](#what-it-is-encrypted-with)).

From step 2 until the release is out the service is as good as down, so have the image
first and do the five in one sitting. AWS makes the new password at once, whatever the
maintenance window. Servers that are running keep the connections they have open, let go
of the ones they are not using within seconds or minutes, and are refused every new one.
A server built before this does not know `DATABASE_PASSWORD_FILE`, and would sign in
with no password. Then
take away what is left of the old way,
`kubectl delete secret formationjs-example-golden-app-fullstack-sh-database --namespace formationjs-example-golden-app-fullstack-sh`, which nothing reads any
longer. Older versions of Terraform's state still hold the old password, and it opens
nothing.

**It has been applied to AWS once**, on 10 December 2026, in `us-east-1`, to a project
created with `--template rust-service` whose password AWS kept from its first apply. The
move above has not been applied to AWS. Past that one apply, it is written from AWS's
pages and from the provider's source, and what holds it is `terraform test`, the rules
the built overlay is held to, and a cluster with no AWS behind it on which a Secret
stands in for the mount. What only an apply shows, with what that one showed:

- **That the add-on installs and comes up** on a cluster in Auto Mode, and takes what it
  is told (`configuration_values`, in `password.tf`). AWS lists it for Auto Mode and for
  GovCloud. Where this was applied, AWS said it was installed and up. It has not been
  seen in GovCloud. If the apply stops at the add-on, the error names it.
- **That the file follows the password.** Keeping a mounted file up to date is something
  the driver does only when asked, and what asks is two words handed to the add-on,
  which AWS says it does not check. Misspelled, nothing fails until the first change of
  password, and then every new connection is refused until the pods are replaced. The
  cluster can be asked on the first day whether the driver was told:
  `kubectl get csidriver secrets-store.csi.k8s.io --output jsonpath='{.spec.requiresRepublish}'`
  says `true` where it was, because the driver's own chart writes that line from the
  same word. Where this was applied it said `true`, and no change of password was made
  there. That shows the asking and not the doing, so ask for a change by hand (above) as
  well, and watch that the servers go on answering a few minutes later.
- **That a pod with no token for the cluster is given the secret.** The project's pods
  mount no token for the cluster's own API (`automountServiceAccountToken: false`). The
  driver is handed one by the machine the pod is on, made out for this purpose alone,
  which is how Kubernetes says such a driver works, and AWS's pages do not speak of it.
  EKS does put something in these pods all the same: to any pod whose service account is
  tied to a role it adds a token for that role, and where to exchange it. So the server
  and the migration could ask AWS for the role themselves. What the role reads is the
  one secret, which is the password they hold already. Where this was applied the
  migration ran and the servers signed in to the database with the password from the
  file.
- **That the role is taken up.** It is trusted for a pod of this cluster, in the
  namespace `formationjs-example-golden-app-fullstack-sh`, running as `formationjs-example-golden-app-fullstack-sh-database`, by three conditions on what EKS
  says of the pod, as EKS's page writes them. If the pods wait at `ContainerCreating`, `kubectl describe pod`
  says what the driver was refused. Where this was applied it was taken up, by the pods
  above.
- **That RDS goes on changing the password** under a key of the account's own.
  `aws rds describe-db-instances --db-instance-identifier formationjs-example-golden-app-fullstack-sh --query "DBInstances[0].MasterUserSecret.SecretStatus"`
  says `active` while it can, and `impaired` when it cannot, which is a password that
  still works and is no longer changed. `keys.tf` says which statement of the key's
  policy that goes by. Where this was applied it said `active` after the apply, with the
  secret under the project's key. No week went by there, so a change RDS made of itself
  has not been seen.
- **That whoever applies is allowed all of it.** The list above is read, not observed.

### What is recorded

Five things write down what is asked of them, or what they did. Terraform makes the
place each writes to before it turns the writing on (`logs.tf`), because a log group
AWS makes for itself keeps what it holds for ever.

| What                          | Where                                                                                                 | What is in it                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The service's containers      | CloudWatch, `/aws/containerinsights/formationjs-example-golden-app-fullstack-sh/application`          | everything each container prints, the record of [who changed what](#who-changed-what) among it, with the pod, namespace and container it came from ([What the service prints](#what-the-service-prints))                                                                                                      |
| The cluster's control plane   | CloudWatch, `/aws/eks/formationjs-example-golden-app-fullstack-sh/cluster`                            | every call to the cluster's API, by whom and with what answer (its audit log); who signed in to it; what its own parts did                                                                                                                                                                                    |
| The network                   | CloudWatch, `/aws/vpc-flow-log/formationjs-example-golden-app-fullstack-sh`                           | every connection in the network, let through or refused: the two addresses, the ports, how much was sent. Not what was said                                                                                                                                                                                   |
| The database                  | CloudWatch, `/aws/rds/instance/formationjs-example-golden-app-fullstack-sh/postgresql` and `/upgrade` | Postgres's own log: each connection, from which address, as which user and whether it was let in, when it ended, and the server's errors. And, by pgAudit, the statements that change the database's shape or who may do what in it, with the user that ran each ([below](#the-statements-the-database-runs)) |
| The way in, once there is one | S3, in the bucket the output `door_logs` names                                                        | under `access/`, every request: when, from which address, for which path, with what answer. Under `connections/`, where callers are asked for a certificate, every connection: the certificate's subject and serial number, and whether it was let in or why not                                              |

All of it is kept for `log_retention_days` and then deleted by AWS. That is 365 unless
you say otherwise. A year is this project's default and nobody's ruling: what this system
owes is decided by the baseline its own program is held to and by its records schedule,
and is for whoever accredits it to confirm. Some ask for longer. OMB M-21-31, which
FedRAMP's Rev. 5 baselines point to, is commonly read as twelve months within reach and
eighteen more in cold storage: it is one to check, and not one these files have checked
for you. To change the number, set `log_retention_days` in `terraform.tfvars` to one of
the numbers of days CloudWatch takes (`variables.tf` lists them), and apply.

**All of it is charged for**, by how much is written and by how long it is kept. The
network's log grows with traffic and is the one to watch, and the containers' with how
much the servers print. `log_retention_days` is the one number here that changes the
bill.

**These logs name people, and so does the service's own.** An address a caller came from
is in the load balancer's log and the network's. Where callers sign in with a
certificate, its subject is in the load balancer's connection log, and in the service's
record of [who changed what](#who-changed-what): on a smart card that subject may be the
holder's name and an ID number (`CN=LAST.FIRST.MIDDLE.1234567890`). So who may read
these is a decision, and nothing here makes it. As applied, it is everyone in the account
whose role lets them read CloudWatch Logs or that bucket, and everyone who may read pods'
logs in the cluster. Narrow both, in IAM and in the cluster's own roles, to the people
whose work it is.

What is not recorded by any of this:

- **What was read**, by anybody, unless the project says so. The service records changes,
  and reads only with `"audit": "reads-and-writes"` in `formation.config.json`
  ([Reads, too](#reads-too)). The database's log has the statements that change its
  shape and its roles, and not what was read or written, unless `database_audit` says so
  ([below](#the-statements-the-database-runs)).
- **Calls to AWS itself**, which is CloudTrail's, and the account's to have on.
- **An alarm on any of it.** Nothing here reads these logs.

They are kept from being lost, and not from being changed by somebody with the account's
own permissions. A deployment that has to show its records were not altered sends them
somewhere its own administrators cannot write.

#### What the service prints

Every container's output, the servers' and the migration's among it, is sent to CloudWatch
Logs as it is printed, by AWS's CloudWatch Observability add-on, which EKS installs and
keeps (`logs.tf`). Its Fluent Bit runs on every machine and reads what each container
prints off the machine's disk: the project's pods are not changed for it, and the overlay
does not know of it. It all goes to `/aws/containerinsights/formationjs-example-golden-app-fullstack-sh/application`, under
the project's key and kept for `log_retention_days` like the rest. Fluent Bit also writes
what each machine's kubelet and container runtime said (`/dataplane`) and the machine's
own system log (`/host`), which come with it, and are kept and charged for the same way.
What else the add-on does is turned off: the cluster's metrics, instrumenting
applications, an endpoint any pod may send telemetry to, and scraping Prometheus targets.
This was asked for as a record and not as monitoring. Each is one word in `logs.tf`, and
each would need the add-on's role to be let do more than it is.

Each line arrives as a record of Fluent Bit's: the line as it was printed under `log`,
the pod, namespace and container it came from under `kubernetes`, and, where the line was
JSON, its fields under `log_processed`. So an entry of [who changed what](#who-changed-what)
has `log_processed.log` set to `audit`, and a CloudWatch Logs Insights query on the group
picks them out:

```
fields @timestamp, log_processed.operation, log_processed.resource, log_processed.key,
  log_processed.status, log_processed.caller.subject, log_processed.request
| filter log_processed.log = "audit"
| sort @timestamp desc
```

`log_processed` is the name the add-on's own configuration gives (`Merge_Log_Key`, in its
chart), and has not been seen in a group.

**It names callers.** Where callers are identified, an entry says who: a certificate's
subject, which on a smart card may be the holder's name and an ID number, or the name an
identity provider knows them by. Anything else a server prints is there too. So who may
read this group is who may read that, and as applied it is everyone in the account whose
role lets them read CloudWatch Logs: the key lets whoever may read a group have it
decrypted ([What it is encrypted with](#what-it-is-encrypted-with)). Narrow that in IAM
(`logs:StartQuery`, `logs:GetLogEvents` and `logs:FilterLogEvents` on this group) to the
people whose work it is.

**It is charged for** like the other groups: by the gigabyte written, which is about half
a dollar a gigabyte in the commercial regions and more in GovCloud, by the gigabyte kept,
a few cents a month, and by the gigabyte a query reads. A gigabyte is millions of lines,
and the group grows with how much the servers print. AWS's pricing page for CloudWatch has
each region's numbers.

**It has been applied to AWS once**, on 10 December 2026, in `us-east-1`, to a project
created with `--template rust-service`. Past that, it is written from AWS's pages for the
add-on, from its chart and from Fluent Bit's source, and `terraform test` holds what a
plan asks for. What only an apply shows, with what that one showed:

- **That the add-on comes up on a cluster in Auto Mode** and takes what it is told
  (`configuration_values`, in `logs.tf`). AWS lists it for Auto Mode. If the apply stops at
  the add-on, the error names it, and `logs.tf` says how to see what a version takes.
  Where this was applied, AWS said it was installed and up. The CloudWatch agent the
  add-on runs beside Fluent Bit is left with nothing to do, and that it stays up so has
  not been seen.
- **That Fluent Bit writes into groups it did not make, and that are under a key.** It
  makes a group only when it finds none, and is not let make one here, so a group that is
  missing stays missing and nothing is written to it. Under the key, whoever writes needs
  the key as well: the role is given it, through CloudWatch Logs alone, and the key's
  policy names the three groups. Where this was applied it wrote to `application`, under
  the key. `dataplane` and `host` were not looked at.
- **That the role is enough, and is taken up.** It may write log lines to the three
  groups and do nothing else, which is less than AWS's page gives
  (`CloudWatchAgentServerPolicy`): what it may do is read from Fluent Bit's source. It is
  trusted for a pod of this cluster, in `amazon-cloudwatch`, running as `cloudwatch-agent`.
  Too little, and nothing stops: the add-on is `ACTIVE` and the group stays empty. Every
  pod's output goes there, the add-on's own included, so something should arrive within
  minutes of the apply:
  `aws logs describe-log-streams --log-group-name /aws/containerinsights/formationjs-example-golden-app-fullstack-sh/application --limit 1`
  says whether it has, and `kubectl logs -n amazon-cloudwatch daemonset/fluent-bit` what
  Fluent Bit was refused. Where this was applied one had arrived within a minute of the
  apply's end.

#### The statements the database runs

pgAudit writes them to the database's log, beside the connections, each with the user
that ran it and the text of the statement. Which statements is `database_audit` in
`terraform.tfvars` (`variables.tf`):

| `database_audit`     | What is written down                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ddl,role` (default) | every change to the database's shape (a table made, altered or dropped) and to who may do what in it (a role made or changed, a grant, a revoke). Few lines |
| add `write`          | every insert, update and delete                                                                                                                             |
| add `read`           | every select                                                                                                                                                |
| `none`               | no statement: the connections alone                                                                                                                         |

`write` and `read` cost more than money. The text of every such statement goes in a log
that is kept for `log_retention_days` and read by more people than the data is, and on a
busy service those lines are most of the log and of what it is charged. The values a
statement was sent with are not written (`pgaudit.log_parameter` is left off, and
`database.tf` says why). The service sends its values apart from its statements, so what
is written of what it does is `$1` and `$2`. A statement somebody types into `psql` with
the values written in it is written down as it was typed, except a password given to a
role, which pgAudit leaves out, AWS's page says. A change of the setting is an apply,
and is taken at once, with no restart.

The library is loaded when the database starts: `shared_preload_libraries`, after
`pg_stat_statements`, which is what RDS loads when it is told nothing. A database made by
the apply starts with it. **A database that was applied before these files had it does
not load it until it is rebooted**, and no apply reboots it. The service cannot reach
its database for as long as the reboot takes, so it is down for that long:

```bash
region="$(terraform -chdir=deploy/terraform/aws output -raw region)"
aws rds reboot-db-instance --db-instance-identifier formationjs-example-golden-app-fullstack-sh --region "$region"
aws rds wait db-instance-available --db-instance-identifier formationjs-example-golden-app-fullstack-sh --region "$region"
```

Then run the migration Job again (the release above), or leave it to the next release.
pgAudit also has an extension, made inside the database, that adds the kind and name of
what a change of its shape changed. Each migration run makes it before the migrations,
wherever the library is loaded and it has not been made, and says so in its log. Until
the reboot it says instead that the library is not loaded. Anywhere else, the Postgres in
`compose.yaml` and on a laptop included, there is no pgAudit, and it does nothing. A run
the database refuses the extension says so, with what the database said, and goes on: the
statements are still written down, without that detail, and no migration waits on it.

**It has been applied to AWS once**, on 10 December 2026, in `us-east-1`, to a project
created with `--template rust-service`, whose database the apply made. Past that, it is
written from AWS's pages for pgAudit on RDS, which do not name PostgreSQL 18, and from
pgAudit's own. What only an apply shows, with what that one showed:

- **That RDS takes both settings** in a parameter group of the `postgres18` family, and
  starts with the library loaded. `SHOW shared_preload_libraries;`, as the database's
  owner, says `pgaudit` among the rest where it did. Where this was applied RDS took both,
  on PostgreSQL 18.3, and said so of the parameter group afterwards. Whether the database
  started with the library loaded was not asked of it.
- **That `pg_stat_statements` is what it loads when told nothing.** AWS's page says so
  of PostgreSQL 11 and later. If 18 loads something more, these files unload it.
- **That the migration Job makes the extension.** AWS's page says making it takes
  `rds_superuser`, which RDS gives the database's owner, who is the user the Job signs in
  as. The Job's log says `Made the pgaudit extension` once, and
  `select extname from pg_extension;` lists it after. pgAudit's own README says the
  extension is to be made before `pgaudit.log` is set, and here the parameter group has
  set it first. pgAudit 18's source refuses nothing for that, and its tests make the
  extension with the setting at `all`. If RDS does refuse, the Job's log says
  `The pgaudit extension could not be made` with RDS's reason, and the migrations apply
  all the same. What pgAudit's README asks for then is the setting off while the
  extension is made, and AWS's page on leaving a database out of the record has the
  statements for one database: `ALTER DATABASE app SET pgaudit.log TO 'none';` before,
  and `ALTER DATABASE app RESET pgaudit.log;` after.
- **That the statements are in the log group**, as lines that begin `AUDIT:`.

### What it is encrypted with

Terraform makes one key in KMS (`keys.tf`), and what the deployment keeps is encrypted
with it. It is a key of the account's own, which AWS calls a customer managed key. Left
to themselves the same things are encrypted with keys AWS holds, and the difference is
who decides. Who may use this one is written in its policy. Every use of it is in the
account's CloudTrail. It can be turned off. And its key material is replaced every year,
by KMS, with nothing that names the key changing.

| What                               | What of it is under the key                                                |
| ---------------------------------- | -------------------------------------------------------------------------- |
| The database                       | its disk, its backups and every snapshot of it                             |
| The database's password            | the secret RDS keeps it in, in Secrets Manager                             |
| The cluster                        | everything its API stores                                                  |
| The registry                       | the images                                                                 |
| The logs in CloudWatch             | the containers', the cluster's, the network's and the database's           |
| The bucket of callers' authorities | the files the load balancer reads, where it asks callers for a certificate |

Three things are not. The load balancer's logs are encrypted with keys S3 holds, because
a load balancer writes its logs to no other kind of bucket (`logs.tf`). The machines' own
disks are Auto Mode's to make, and it puts them under a key of yours only for a NodeClass
that names one, which is an object in the cluster and nothing these files make. Nothing
of the project's is kept on them: its data is in the database. And Terraform's state is
wherever you put it (above).

**One key, and who may use it.** There is one key for the deployment and not one for
each thing, so that whoever answers for it has one policy to read, one rotation to show
and one key whose use to watch. The policy has four statements, and `keys.tf` gives the
reason for each. Whoever IAM allows in this account may run the key: read it, change its
policy, turn it off, hand it to a service, ask for it to be deleted. Whoever IAM allows
may encrypt and decrypt with it, but only through RDS, ECR, S3, Secrets Manager or
CloudWatch Logs in this region. Secrets Manager is there for one secret, the one RDS
keeps [the database's password](#the-databases-password) in: RDS writes it and the pods
that sign in to the database read it, each through that service.
CloudWatch Logs may use it for the log groups made here and for no others.
And whoever in this account writes to those groups or reads them has that done with the
key, through CloudWatch Logs alone. The cluster's log and the database's are written by
roles AWS keeps, which nothing here can give a permission to, and a log that is refused
the key fails nothing: it is simply not there. So who reads the logs is decided by who
IAM lets read the groups, as it was before there was a key.

That is less than the policy AWS writes when none is given, which hands IAM everything.
It keeps out the many roles that are allowed to use every key in an account. It does not
keep out somebody allowed to run this one. They can rewrite its policy. They can also
hand the key's use to themselves as they would to a service (a grant,
`kms:CreateGrant`), and then call KMS with no service between: making a cluster needs
that permission, so the policy cannot leave it out, and it is one to give the role that
applies this and nobody else. And they can take a grant away (`kms:RevokeGrant`). A
cluster whose grant is taken away cannot be had back, AWS's page says. What one key
costs is that everything stands on it together: turned off or deleted, it takes the
database, its password, the cluster, the registry and the logs with it at once.

**A key you already hold.** A program whose keys are made somewhere else names one,
`key_arn` in `terraform.tfvars`: the full ARN of a symmetric key in the same region.
Then no key is made here, and the rotation and the policy of the one named are yours.
Its policy has to let in what the one in `keys.tf` lets in, or the apply stops at the
first thing that cannot use it. Say it before the first apply, like `region`, and do not
change it afterwards. Named later, it has the key made here deleted while the cluster,
which can never change keys, is still under it.

**Deleting the key deletes what is under it.** KMS deletes no key when asked. It waits,
seven days for a deployment that was declared disposable and thirty for a key deleted
any other way, and for that long the key is listed as pending deletion, cannot be used
and is not charged for. After that, whatever was encrypted with it cannot be read by
anybody, AWS included. A destroy of a deployment nobody declared disposable does not get
that far: it lets go of the log groups and stops at the database, and the key stays. The
destroy that does finish, once the deployment is declared disposable, asks for the key
to be deleted, and anything of the deployment's still in the account is under it: the
log groups an earlier destroy left, and any snapshot of the database taken by hand. They
stay listed, and charged for, after they can no longer be read. To keep them, keep the
key. Within the wait:

```bash
aws kms cancel-key-deletion --key-id "$key"
aws kms enable-key --key-id "$key"
```

`$key` is what `terraform output -raw key` said before the destroy, and KMS's page in
the console lists the key for as long as it waits. A key that is had back stays, and is
charged for, until somebody deletes it by hand. `keys.tf` has a second way, which keeps
Terraform from asking for the deletion at all.

**A deployment applied before it had a key.** These files are written when a project is
created, so a project created now has the key from its first apply. A deployment that
was applied from files with no key in them is another matter. Putting these files over
its own does not bring it under the key, because which key a thing is under is decided
when the thing is made. What a plan then says, as read in the provider's source and
AWS's pages, and not seen happen:

- **The database is to be replaced**: deleted, and made again empty. Unless the
  deployment was declared disposable it is protected from deletion, so the apply stops
  there with the database as it was, having done whatever came before it in the plan.
  **Declared disposable, it is deleted, with no last snapshot.** AWS's way of moving a database under a key is a
  snapshot, a copy of the snapshot made with the key
  (`aws rds copy-db-snapshot --kms-key-id`), and a database restored from the copy, which
  Terraform is then told of (`terraform import`). That is done by hand, with the service
  stopped meanwhile, and it has not been done with these files.
- **The registry is to be replaced**: deleted, and made again with no images. With
  images in it the apply stops, unless the deployment was declared disposable, and then
  they are deleted. Every image still wanted is pushed again afterwards.
- **The cluster is given the key in place**, by a call EKS has for a cluster that had
  none. It cannot be undone. AWS's page for it speaks of clusters older than the one
  these files make, and whether a cluster of this version still takes it has not been
  seen.
- **The log groups are changed in place.** What was written before stays as it was
  written, and what is written after is under the key.
- **The bucket of authorities is changed in place**, and its files are uploaded again,
  under the key.

So read the plan before saying yes to it. Where it says the database or the registry
`must be replaced`, do not apply it as it is: leave `kms_key_id` out of `database.tf`
and `encryption_configuration` out of `registry.tf` until each has been moved.
`terraform test` will then say those two are not under the key, which is so.

**It has been applied to AWS once**, on 10 December 2026, in `us-east-1`, to a project
created with `--template rust-service`, under the key from its first apply. Past that,
what holds it is `terraform test`, which shows what a plan asks for and not that AWS
agrees. What only an apply shows, with what that one showed:

- **That the policy lets each service in.** It is written from AWS's pages for each of
  them and is narrower than the examples there. If it is too narrow somewhere, the apply
  stops at the thing that could not use the key, with an error that names KMS
  (`AccessDenied`, or `KMSKeyNotAccessibleFault` from RDS), and `keys.tf` says which
  statement that thing goes by. Where this was applied it let each in: the apply
  finished, and AWS said the database, its password's secret, the cluster, the registry
  and the log groups were under the key.
- **That whoever applies is allowed all that the key asks of them.** The list above is
  read, not observed.
- **That the logs go on being written.** This is the one to look at, because nothing
  fails when it is wrong: a flow log that cannot write is still listed as active, and a
  group that is refused the key is only empty. What shows it is a log stream in each of
  three groups within a quarter of an hour of the apply: the cluster's
  (`/aws/eks/<name>/cluster`), the network's (`/aws/vpc-flow-log/<name>`) and the
  database's (`/aws/rds/instance/<name>/postgresql`). The fourth, `upgrade`, is empty
  until the database is upgraded. The key's policy lets every writer in the account in,
  for these groups and through CloudWatch Logs (`keys.tf`), so that the cluster's log
  and the database's, which roles AWS keeps write, are not left to chance. If a group
  stays empty all the same, CloudTrail has the refusal: `GenerateDataKey`, with
  `AccessDenied`, by the role that was writing. Where this was applied all three had a
  stream within a minute of the apply's end, and the network's log said its last
  delivery had succeeded.
- **That the first log group is made at the first try.** The groups are made straight
  after the key, and AWS says a key can take up to five minutes to be usable by
  CloudWatch Logs. If the first apply stops at a log group, with an error that names the
  key, apply again before doubting the policy. Where this was applied it was.
- **That the load balancer reads callers' authorities from a bucket under the key.** AWS
  says it reads them as whoever applies, and says nothing of a key. If the apply stops
  where it makes the trust store, `door.tf` says how that one bucket is put back under
  keys S3 holds. Where this was applied it read them: the trust store was made from the
  bucket under the key, and the load balancer checked callers against it.
- **That the machines pull images from a registry under the key.** By AWS's page it is
  ECR that uses the key, through a grant it keeps for the registry, and nothing is asked
  of what pulls, so the machines' role is given nothing for it (`registry.tf`). If the
  first pods cannot pull their image, and the error names KMS, that is where to look.
  Where this was applied they pulled it.
- **That a cluster in Auto Mode is made with a key for what it stores**, in the
  commercial regions and in GovCloud. AWS documents it for any cluster. Where this was
  applied, in `us-east-1`, it was. It has not been seen in GovCloud.

### A way in

Nothing above can be reached from outside the cluster. Give Terraform a domain and it
makes the way in (`door.tf`): a load balancer in front of what serves the app, a certificate for
the name, and, where callers sign in with a certificate of their own, the check of that
certificate. In a file called `terraform.tfvars`, beside the configuration:

```hcl
domain            = "app.example.com"
zone_id           = "Z0123456789ABCDEFGHIJ" # the Route 53 zone the name is in, when it is in this account
door_access_cidrs = ["203.0.113.0/24"]      # who may reach it, which has to be said
```

```bash
terraform -chdir=deploy/terraform/aws apply
kubectl apply --kustomize deploy/kubernetes/aws-door
```

`deploy/kubernetes/aws-door/` is everything `deploy/kubernetes/aws/` is, with the pods
bound to the load balancer and a policy that lets it in. From then on it is the overlay a
release applies, in place of the other. It is the same base underneath, so a project
that checks tokens is not applied by this overlay either until
`deploy/kubernetes/base/identity.yaml` says where its identity provider is. Whose tokens
its servers believe is said once, in `deploy/kubernetes/aws/identity.yaml`, and this
overlay has what that file makes. The apply writes `door.env` beside it (which
target group, which addresses the load balancer sends from, what it checks of a caller,
which header it names a caller's certificate in), to be committed as the other two files
are. `kubectl delete --kustomize deploy/kubernetes/aws-door` takes away what the same
line takes for `aws/`, which this overlay holds whole: the namespace, and everything in
it.

- **The certificate for the name.** With `zone_id`, AWS issues it, proves the name is
  yours by a record in that zone, renews it, and points the name at the load balancer.
  Where the name's DNS is somewhere else, give `certificate_arn` in its place (a
  certificate already in AWS Certificate Manager: one from an authority of your own,
  imported, say) and point the name at the output `door_address` yourself.
- **What it accepts.** HTTPS on port 443 and nothing else: there is no listener on port
  80, not even one that redirects. TLS 1.3, and 1.2 with forward secrecy, with the
  post-quantum key exchange for a client that can do it. Unlike the database it does not
  insist on that, because its callers are browsers nobody here chose. With `fips = true`
  it is AWS's FIPS policy of the same.
- **Who may reach it.** Whoever `door_access_cidrs` names, as IPv4 ranges, and Terraform
  plans no way in until it is said: the networks callers come from, or, for people behind
  a boundary of their own (an agency network on its way to GovCloud through a cloud
  access point), the ranges that boundary sends from. For something meant for anyone,
  `["0.0.0.0/0"]`, written out. `door_internal = true` gives it no address the internet
  can reach.
- **What it writes down.** Every request, and every connection where it asks for
  certificates, in a bucket of its own ([What is recorded](#what-is-recorded)).
- **What reaches the pods.** The load balancer and nothing else. Its security group is
  let in on the one port, and `aws-door/door.yaml` lets in the addresses it sends from.

#### Callers with a certificate

For callers who sign in with a certificate (a smart card), name who signs those
certificates, and what those authorities have taken back:

```hcl
client_ca_bundle        = "authorities.pem" # PEM, one authority after another
client_issuers          = ["CN=EXAMPLE ID CA-59,OU=PKI,OU=Example,O=Example Agency,C=US"] # whose certificates sign people in
client_revocation_lists = ["revoked.pem"]   # CRLs, as PEM
```

The load balancer then asks every caller for a certificate while the connection is made,
and refuses one that no authority in the file signed, that is past its date, or that is on
a list. A request it lets through carries the certificate's subject in the header
`X-Amzn-Mtls-Clientcert-Subject`, and its issuer in `X-Amzn-Mtls-Clientcert-Issuer`: both
were seen where this was applied.

A project created with `--auth client-certificate` reads those headers, and is told their
names, and which issuers sign people in (`client_issuers`), by the overlay, from
Terraform, and by nothing else. While the load balancer checks no certificates the names
are empty and the server does not start. That is on purpose: a load balancer that asks
nobody for a certificate passes on whatever a caller wrote in those headers. Name the
authorities and the issuers, and make the change by the three lines below. Who
has which roles is `CLIENT_CERT_ROLES` in `aws-door/identity.yaml`, by
subject exactly as `/api/whoami` answers it, and the server reads it when it starts, so `kubectl rollout restart deployment/formationjs-example-golden-app-fullstack-sh --namespace formationjs-example-golden-app-fullstack-sh` after a change to it. A change of `client_issuers` needs no such restart: the overlay writes the list on the server's pods as well as in their settings (the annotation `door-issuers`), so applying the overlay with a new list replaces them, as a release does.

**Turning the check of certificates on, or off, is three lines in this order**, and the
way in answers nobody from the first until the last has finished:

```bash
terraform -chdir=deploy/terraform/aws apply
kubectl delete targetgroupbinding formationjs-example-golden-app-fullstack-sh-door --namespace formationjs-example-golden-app-fullstack-sh --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/aws-door
```

A server started while certificates were checked believes the header that names a
caller, and goes on believing it for as long as it runs. Were the check taken off the
load balancer while such a server was behind it, whoever wrote the header would be
whoever they wrote. Two things keep a server from being behind a load balancer it was
not started for, and neither is a step for somebody to remember.

- **Terraform does not change the load balancer where it stands.** When whether it
  checks certificates changes, either way, the listener and the target group are both
  replaced (`door.tf`), and the new target group has no server in it. The servers are
  still bound to the old one, which is gone. So from that apply the way in answers `503`
  to everybody, and that is the first line doing its work, not a fault.
- **Every pod is marked with what the load balancer checked when the pod was made**
  (the label `door-checks`, which the overlay writes from `door.env`), and every Service
  sends only to pods that carry the mark for what it checks now. So when the third line
  binds the Service to the new target group, a server left running from before is not
  behind it. Where the check was taken off a project that goes by a certificate, the new
  servers do not start, as above, and nobody is let in. What serves the app does start,
  so the way in answers `503` until that is up, and then answers every request for the
  server `502`: that project has nothing to go by any more, and is to become one that
  asks somebody else.

The second line is there because a binding cannot be pointed at another target group
once it is made. Nothing is restarted by hand: a new mark is a change to the pods, and
the third line replaces them.

What this does not cover is a change made behind its back, and there are two. The check
turned off on the listener itself, in AWS's console or by its CLI, leaves the target
group and the servers behind it where they were, believing the header, until the next
`terraform apply` puts the check back. And `door.env` is a file: edited by hand to name
the new target group beside the old mark, it says what is not so, and the overlay
believes it. Neither is done by accident and nothing here stops either. Who may change a
listener is IAM's to say (`elasticloadbalancing:ModifyListener`), and `door.env` is
written by Terraform and by nobody else.

What to know before anybody is trusted by it:

- **Take it that the load balancer does not check what a certificate is for.** It checks
  that an authority in the file signed it, its dates and the lists: that much was seen
  where this was applied. Whether it reads anything more of a certificate (its key usage,
  its policy) has not been seen, and this project assumes that it does not: that every
  certificate under any authority in the file gets as far as the service, and that any of
  those authorities can put anybody's name on one. That is an assumption, made the way
  round that costs nothing if it is wrong, and not something observed of AWS. It is why
  `client_issuers` has to be set with `client_ca_bundle`, and Terraform
  refuses the one without the other: the service takes a caller for somebody only when
  the issuer the load balancer names is on the list
  ([Who is calling](#who-is-calling)). Where one root signs for people and for other
  things too, what belongs in the file and on the list is the authorities that issue
  people's identity certificates: those intermediates, and any others whose certificates
  you accept for signing in. Not the
  root. Under the root, every email, device and software certificate would sign in, if
  the load balancer does not tell one from a person's, as is assumed. Whether the load
  balancer verifies a
  certificate against intermediates with no root in the file is for you to see when you
  apply. If it has to have the root, the list is all that keeps the rest of that root's
  certificates out. **All of this is guidance for you to confirm**: what the load
  balancer reads of a certificate, with AWS, and which authorities belong here, against
  what the organisation that issues the certificates publishes and with whoever accredits
  the system. None of it is
  something this project has verified.
- **A name on the list is the issuer as the load balancer writes it**, which AWS
  documents as the name in RFC 2253 form: most specific part first, commas with no space
  after them. Where this was applied, on 10 December 2026, it wrote an authority made as
  `/C=US/O=Formation Proof/CN=Formation Proof Authority` that way:
  `CN=Formation Proof Authority,O=Formation Proof,C=US`. A name with more in it, or with
  a character that has to be escaped, has not been seen. A name that does not match
  signs nobody in, so the mistake shows at once: somebody with a good certificate is
  answered as nobody by `/api/whoami`, and `kubectl logs deployment/formationjs-example-golden-app-fullstack-sh --namespace formationjs-example-golden-app-fullstack-sh` has the
  issuer as it was written, to put in `client_issuers`.
- **Revocation is by list, and a list is as current as the last apply.** The load
  balancer reads the lists it was handed, and a certificate on one was refused where this
  was applied. AWS documents no asking of an authority whether a certificate still holds
  (no OCSP), and this project takes it that there is none. Fetch the authority's lists and
  apply on the schedule it
  publishes them, or a certificate taken back yesterday is let in today.
- **AWS limits what it will hold.** As it documented them when this was written: 25
  authorities, a chain four deep, 30 lists, 50 MB a list, half a million entries. None of
  those was reached here. Some can be raised by asking AWS. A large authority has
  more than fits, so name the ones that sign what your callers sign in with, not every
  one it has.
- **Two things to see for yourself.** AWS's documentation does not say what the load
  balancer does with these headers when a caller sends their own. Where this was applied
  it wrote over both (below): the subject's, and the issuer's, which a caller with a good
  certificate sent naming another issuer on the list. That is what was seen, and not a
  promise of AWS's. Send each, with a certificate of yours, and read what comes back:

  ```bash
  curl --cert me.pem --key me.key -H "X-Amzn-Mtls-Clientcert-Subject: CN=somebody else" https://app.example.com/api/whoami
  curl --cert me.pem --key me.key -H "X-Amzn-Mtls-Clientcert-Issuer: CN=not on the list" https://app.example.com/api/whoami
  ```

  The subject has to be yours both times, and the issuer in the second answer has to be
  your certificate's own. An answer of nobody to the second means the load balancer
  handed your header on, and then a caller chooses their issuer: the request that shows
  it outright is one with a certificate from an authority in the file that is not on the
  list, sending the header with a name that is. That has to be answered as nobody. If
  either goes the other way, do not put this in front of anybody.

**The way in was last applied to AWS on 10 December 2026**, in `us-east-1`, in front of a
project created with `--template rust-service --auth client-certificate`, with an
authority and certificates made for the purpose, and with `client_issuers`. What was
seen there:

- The cluster bound its pods to the target group Terraform made, and the load balancer
  found them healthy. A plan after the apply found nothing to do.
- With no authorities named, the servers did not start, and said why.
- With them named: a caller with no certificate, one the authority had taken back, one
  past its date, and one signed by an authority nobody named were each refused while the
  connection was made. A caller with a good one was answered by `/api/whoami` with their
  certificate's subject and its issuer, and so was the same caller sending that header
  with somebody else's name in it, once, twice, and in lower case, and sending the
  issuer's header with another issuer on the list. The record of who changed what named
  them.
- A pod in the cluster that is not this project's could not reach a server to tell it
  anything.
- TLS 1.3 and 1.2 were accepted and 1.1 was not, nothing answered on port 80, and a client
  offering the post-quantum key exchange alone was given it.
- The check of certificates was turned on, and then off, by the three lines above. Each
  time Terraform replaced the listener and the target group together, and a plan after
  found nothing to do. With the check taken off and the overlay not yet applied, the way
  in had no server to hand a request to, and a caller with no certificate who wrote the
  header was answered by no server, though the servers that would believe it were still
  running.

What was not: a certificate issued by AWS and a name pointed by it (`zone_id`), since the
run brought its own certificate and called the load balancer by its address; a real
authority's lists, at their real size; the load balancer's FIPS policy (`fips = true`);
and GovCloud, where nothing here says a load balancer checks callers' certificates at
all.

**And before that in front of an app**, which is this project's own shape: a project
created with `--template fullstack --auth client-certificate`, in the same region and
the same way, before the service read who issued a certificate and before the listener
and the target group were replaced when the check changes. There the load balancer leads
to what serves the app and not to the server. What is said above of the subject's
header, the refusals, TLS and a pod that is not this project's held there too. A caller
with a good certificate was served the app's page, and a pod that is not this project's
could reach neither what serves the app nor the server behind it.

Newer than the run in front of an app, and applied to AWS only on 10 December 2026, in
front of a service alone: the namespace and what it holds pods to; where names may be asked; everything under
[What is recorded](#what-is-recorded) and under
[What it is encrypted with](#what-it-is-encrypted-with); and the replacing of the listener
and the target group when the check of certificates changes. Past that one apply, what
holds them is what can be held with no account: Terraform's own tests, and a cluster on
one machine. Six things only an apply shows, with what that one showed:

- **That the load balancer's logs are delivered.** The bucket lets in what delivers them
  under both of the names AWS has for it, the service and the region's account
  (`logs.tf` says why both). Which of the two delivers in a given region has not been
  seen. An apply that stops at the load balancer with `Access Denied for bucket` is one
  where what delivers in that region is neither of the two. Where this was applied, in
  `us-east-1`, the apply did not stop there, and AWS said the load balancer writes its
  requests to that bucket. No log in the bucket was looked at.
- **That S3 takes the bucket's policy, wherever this is applied.** The policy names the
  service that delivers those logs, and whether S3 knows that name in every AWS and
  every region has not been seen. Where it does not, the apply stops earlier, at the
  bucket's policy (`aws_s3_bucket_policy.door_logs`) and before any load balancer is
  made, with `MalformedPolicy: Invalid principal in policy`. `logs.tf` says which line
  to take out for that one, and what to change for the other. In `us-east-1` S3 took it.
- **That RDS takes `log_connections` as it is written here**, which is the way
  PostgreSQL 18 spells it: `receipt,authentication,authorization`, where earlier
  versions took `on` (`database.tf`). If RDS wants it another way, the apply says so at
  the database's parameter group. Where this was applied, on PostgreSQL 18.3, it took it
  as written.
- **That the network's log is written at all.** The role AWS writes it as may write to
  the one log group and do nothing else, which is less than AWS's own example gives it
  (`logs.tf`). A flow log whose role cannot write is still listed as active, and says
  nothing. What shows it is a log stream in `/aws/vpc-flow-log/formationjs-example-golden-app-fullstack-sh`, some minutes
  after the apply. Where this was applied there was one, and AWS said the flow log's last
  delivery had succeeded.
- **That names resolve on a cluster in Auto Mode.** The overlay lets names be asked at
  one address, the `.10` address of the range the cluster gives its Services, which is
  where AWS says such a cluster answers them. That is AWS's documented arrangement, and
  it held where this was applied: the migrations found the database by name. If the
  migrations of a first deploy cannot find it, `aws/network.yaml` says how to see where
  the cluster's DNS answers, and where to write it.
- **The order things are replaced in when the check of certificates is turned off**, or
  on: that Terraform replaces the target group and the listener together as `door.tf`
  asks it to, and that between the three lines above nothing is behind the way in that
  believes a header nobody vouches for. Where this was applied Terraform replaced them
  together, both ways, and once the check was taken off, until the overlay was applied,
  the way in had no server to hand a request to.

### On GovCloud

AWS GovCloud (US) is another AWS: an account of its own, signed in to separately, in which
some things are spelled differently. These files are written to run in either, and what
differs is what they are told in `terraform.tfvars`: the region, and who may reach the
cluster, which from an agency network is the ranges its boundary sends from and not an
office's.

```hcl
region           = "us-gov-west-1"
api_access_cidrs = ["203.0.113.0/24"] # the ranges your boundary reaches AWS from
```

Two things differ there, and both are worked out from the account Terraform finds itself
signed in to (`data.aws_partition`, in `versions.tf`): the names of AWS's own policies,
which begin `arn:aws-us-gov:` there, and where RDS publishes the certificates the service
checks its database against. `terraform test` holds both. It also holds that an AWS these
files were not written for (the regions in China, for one) is refused by name, since a
guess there would fetch another AWS's certificates and leave the service refusing its own
database.

**Where the apply cannot reach that.** The bundle is fetched from a web address
(`truststore.pki.us-gov-west-1.rds.amazonaws.com` for both GovCloud regions), which is
not AWS's API, and it is the one thing an apply reaches for that is not. From inside a
network with no way out to it the apply stops there, at its end. Fetch the region's bundle
somewhere that can
(`https://truststore.pki.us-gov-west-1.rds.amazonaws.com/<region>/<region>-bundle.pem`),
carry it in, and name it in `terraform.tfvars`:

```hcl
database_ca_file = "us-gov-west-1-bundle.pem" # from deploy/terraform/aws, or a whole path
```

Nothing is fetched then, and an AWS these files do not know the address for is no longer
refused. The file is read at every plan, a destroy's included, so keep it where it was
named; it is no secret and may be committed. Terraform holds that it begins and ends as a
bundle of certificates does, so that one cut short on the way is found at the plan, and
that no private key is in it, since it is written where anybody reads it. A mark at its
start that some editors and Windows PowerShell save a file with is taken off. Which
authorities are in it is yours to have checked, and a bundle for another region leaves
the service refusing its own database, which the migration's log says.

What is recorded is spelled the same way: the role the network's log is written with,
and the policy on the bucket the load balancer's logs go to, name the account and the
partition Terraform finds itself in. What delivers a load balancer's logs is let into
that bucket under both of the names AWS has for it. One is a service
(`logdelivery.elasticloadbalancing.amazonaws.com`), which is what AWS's page recommends,
without saying in which regions it delivers. The other is an account of AWS's own for
each region, which that page calls the legacy policy and still supports, and which is
the only one GovCloud's own guide speaks of. `terraform test` holds that in
`us-gov-west-1` the bucket names the service and GovCloud's account for that region,
spelled as GovCloud spells it. Which of the two delivers there has not been seen, and
nor has whether S3 there knows the service by that name. An apply can stop over this in
two places, and `logs.tf` names both, with what each means and what to change: at the
bucket's policy, with `MalformedPolicy: Invalid principal in policy`, where S3 does not
know one of the two; and at the load balancer, with `Access Denied for bucket`, where
what delivers there is neither of them.

The key's policy is spelled the same way: the account and the log groups by GovCloud's
names, and CloudWatch Logs as the service of the region it is in. The services the key
may be used through are named as they are everywhere, which is what KMS's page says of
every AWS. `terraform test` holds all of that in `us-gov-east-1`. An apply in
`us-east-1` has shown it as it is spelled there
([What it is encrypted with](#what-it-is-encrypted-with)). None has shown it in GovCloud,
and none with `fips = true`: whether KMS names a service the same way when it is reached
through a FIPS endpoint has not been seen.

`fips = true`, in the same file, has Terraform itself talk to AWS through the endpoints
validated under FIPS 140. It is about those calls, and about what fetches the database's
password for the pods, which then asks Secrets Manager through its FIPS endpoint. It is
not about what else the cluster does, or what the database accepts.

**None of this has been applied in GovCloud.** What `terraform test` shows is that the
files ask for things by the right names. It cannot show that GovCloud has everything they
ask for, and three things here are newer than much of what is there: EKS Auto Mode,
PostgreSQL 18 on RDS, and the post-quantum key exchange the database is told to insist on
(`database_key_exchange`). A fourth is newer still: the add-on that mounts
[the database's password](#the-databases-password), which AWS announced in November 2025
and lists for GovCloud. The add-on that keeps what the containers print is listed for Auto
Mode, and its pages say nothing of GovCloud either way. Neither has anything under
[What is recorded](#what-is-recorded) been applied there, the database's `log_connections`
as PostgreSQL 18 spells it included. AWS's own page of what differs for EKS in GovCloud says nothing
of Auto Mode either way. Only an apply there finds out, and the first is best made with
`disposable = true`, so that what it does make can be taken down again.
