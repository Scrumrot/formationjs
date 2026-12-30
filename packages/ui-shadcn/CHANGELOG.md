# @formationjs/ui-shadcn

## 0.5.2

### Patch Changes

- 2d6f05a: What points at a record can be drawn on its page as a stream: the messages of a room, the comments on a ticket. An app with such a screen had to write it by hand, on the hook that follows the list.

  ```json
  {
    "schema": "schemas/room.json",
    "layout": { "under": [{ "list": "messages", "by": "roomId", "as": "stream" }] }
  }
  ```

  - **As they come.** Oldest first and the newest at the bottom. A record that somebody else stores is there with no click, and one that is changed is changed where it stands. The page begins with the newest twenty, and a button asks for the ones before them.
  - **Who and when** is over each one, and the viewer's own are set apart, where the schema says who made it (`"x-formation-caller": "creator"`).
  - **The form is under it**, always open, where a list there would have New. What is sent is in the stream at once, the form is empty again, and the keyboard is left in it for the next one.
  - **Whoever is reading is left alone.** The box stays at the end for whoever is there, and does not pull down whoever has scrolled up.

  The other resource needs `"follow": true`, and is refused without it. `"as": "list"` is what `under` drew before and draws with `as` left out. With no stream in a config every generated file is as it was.

  The browser's run of a new project goes through each stream its config has. A project that already has the run keeps the one it was created with.

- 0bb932b: A record's page lists the records that point at it. A list page shows every record of its resource and knows no one parent, so a reply's had no New button and a notice's page said nothing of its replies. An app with a thread and its messages had to write that screen by hand.

  ```json
  {
    "schema": "schemas/notice.json",
    "layout": { "under": [{ "list": "replies", "by": "noticeId" }] }
  }
  ```

  - **The list is held to the record.** It is the other resource's own list page, always narrowed to this record, whatever its controls hold. The field has no column and no control there, Export is of these records, and a followed list tells only of these.
  - **New is there.** A form that is given the field is given this record. A form that asks for it opens with it filled in. There is no Import there, since each row of a file says for itself what it points at.
  - **Who sees it** is whoever `access` lets list the other resource.

  `under` needs `app` under `web`, which is where one resource's page is drawn inside another's. An entry that cannot be drawn is refused at its place in the config, with the reason. With no `under` every file is written as it was.

  The browser's run of a new project makes a record under another where the config lists one, and looks for it on that page and on no other's. A project that already has the run keeps the one it was created with.

- f51710b: A list page keeps its filters to one row, with the rest behind "More filters", and a long text field gets a contains filter.

  **The row.** A field's control counts as one box and a range as two. The first four boxes' worth stay over the table with Apply and Clear, and the rest are folded away behind a third button, More filters. It draws them under the row and folds them away again. Folded away they still narrow the list, and the button says how many of them hold something: "More filters (2)". Where Apply is refused for one of them, they are drawn. Before, every control was drawn: a resource with a few fields and the two stamps' ranges began its list halfway down the window, and under MUI Clear could be left on a line by itself. Apply and Clear now wrap together. Under MUI every box over a list is one width, where a text box was drawn wider than a pick: four of them and the buttons were wider than the page.

  **A long text.** A field of prose (`"format": "multiline"`, or room for a paragraph) had no control over a list, since nobody types a paragraph to the letter. It has a box now, which asks for the records whose text contains what was typed (`body.contains`), as a short text's box does. A secret still has none.

  `npm run sync` brings both to a project that exists. Its browser tests (`test/browser/app.spec.ts`) open the fold before they look for a control in it, and look at the page with it open: `formation upgrade` brings that file.

- Updated dependencies [aa36c8f]
- Updated dependencies [9fb9ced]
- Updated dependencies [2d6f05a]
- Updated dependencies [0bb932b]
- Updated dependencies [f51710b]
- Updated dependencies [72814b8]
  - @formationjs/core@0.7.2
  - @formationjs/ui-kit@0.4.2

## 0.5.1

### Patch Changes

- 06f2c71: What runs in a browser keeps to what its page draws and what the README says.

  The browser's run of an app (`--tests playwright`) passes where a config changes what a record's page shows. Where `layout.details` names the fields, it looks for the text of those and of no other. It moves a record only where the resource has `update`, which is where the page has the buttons. And it fills in a field that may have one of several shapes (`oneOf`), and does not look for it on a record's page, which shows none. Before, it failed for all three.

  A config or a schema that begins with a byte order mark, as some editors on Windows save one, is read by a created project's own tests, its browser run and its `npm run dev` as `formation` reads it. Before, `sync` took the file and `test/app.test.ts` did not load. `formation upgrade` brings the changed files to a project that is there already, where nobody has edited them. `formation generate` also takes a marked OpenAPI document and a marked `components.json` for what they are.

  With `"data": "tanstack-query"` and `x-formation-moves`, the buttons on a record's page that move it along are disabled while the page draws what the cache held, until the routes have answered that page. The buttons on a list's rows were so already.

  `use<Name>Follow` that has `ended` stays so until `again()` is called. Before, hiding and showing the tab tried it again. Once it has caught up, a new connection goes on with the keys of the newest 20,000 records it told, and of the 20,000 changed last where it is given `onChanged`. Before, it kept those of every one since the page was opened. The page of a followed list keeps the newest thousand, and says "1000+ new" where there are as many.

  Over a list, the box that picks a record by a uuid says "Must be a uuid" beside itself and sends nothing, where a search failed and what is typed is no uuid. With shadcn/ui, Clear beside a box that picks a record puts the keyboard back in the box.

  `resource/label-unusable`, for a name that is no field, offers only the fields that can be the label.

- Updated dependencies [d646591]
- Updated dependencies [c881c62]
- Updated dependencies [d6001f3]
- Updated dependencies [70e0977]
  - @formationjs/core@0.7.1
  - @formationjs/ui-kit@0.4.1

## 0.5.0

### Minor Changes

- 7e546f9: The page for one record makes the moves of its state, from 0.8.0: a button for each move the record's word allows. Only for a resource whose schema lists moves (`"x-formation-moves"`), with a list page (`--list page`, or `"list": "page"` under `"web"`). A resource with none is generated as it was, byte for byte.

  - Under the record, `<Name>DetailsPage` draws a group named "Move to" with a real button for each word the schema lists after the one the record holds, labelled as the record shows that word. At a word nothing follows there is no group. Under MUI and under shadcn/ui, asking the client itself or through the cache (`"data"`): the page's markup is one text either way.
  - A press is one `PATCH` of that one field, with the version the record was read with. While it is under way every button is disabled, the one pressed says it is busy, and a second press asks nothing.
  - A move that was made shows the record as the routes answered it, keeps its version, and is said in a `role="status"`. One that was not is said in a `role="alert"`, with a sentence for every reply. After any reply but one that says nothing was stored (a `401`, a `403`, a `422`, a `413`) the page reads the record again: after a move that was made, after `not_a_move` and a stale version, where the record is gone, and where no answer arrived. A `403` says the viewer may not and keeps the record. Where the record then cannot be read the page says that once, and a sentence is dropped once the record is read in another state. A record held without its state, where the schema does not require the field, is read as at the start word. An answer that arrives after the address has moved on is dropped. Where the button pressed is gone afterwards, focus is put on the sentence.
  - Through the cache, a move tells it as every write does: the record is asked for again and the resource's lists are stale.
  - The page takes an optional `may` prop, `{ edit, move: (to) => boolean }`, each allowed unless it answers `false`. A project's module of pages (`"app"` under `"web"`) fills it from the `update` grant, from whose the record is where `"records"` says, and from the grants of `"moves"`. It decides which buttons are drawn. The routes decide who may, and a refusal is said on the page.
  - Where the page makes the moves, the resource's form no longer does: it is given the state as a field under `"layout"."given"` is, draws no control for it, and sends back the word it was handed. The list's page hands a new record the word a record starts as and an edit the record's own word, so New stays. An edit saved before the record's own answer has arrived asks for the record first, and is not sent over one that has changed since the list was read. A screen that draws `<Name>Form` itself now has to pass `given`, and `resource-map.tsx` lists the field. A form generated with no page for one record (`formation generate`) is unchanged and still offers every word.

  What a button does not do: ask for a confirmation, take a note, send any other field, or move several records. A row of the list has none.

  For anyone with a UI adapter of their own: `DetailsPageSite` gains an optional `moves`, set only for such a resource, and `DetailsPageBinding` an optional `moves` naming the type of `may`. An adapter that ignores them draws the page it drew before.

- 0fd6d1d: A list's table on a phone keeps the buttons of a row in sight. The column they are in is held at the right edge while the others scroll under it. Before, it was the column past the edge: "View" was cut off, and nothing said there was more to the side. On a phone a row's buttons go under one another where the table is short of room, so that the held column leaves room for the rest. Where a table fits, it looks as it did. The held column has the page's own background, so in a table you have set down on another colour, give those cells that colour.

  The two ends of a range in the filters over a list, drawn with MUI, are as far apart as any other two boxes when one goes under the other on a narrow screen. They were half as far apart, with the second's label against the box above it.

  The browser's run of an app (`--tests playwright`) holds the first: every button of a row has to be all in sight without scrolling sideways.

- 820c588: The generated page of a list that is followed (`"follow": true`) says what is new. A line over its table says "2 new" when two records have been stored since the page last asked, and Refresh beside it asks for the list as the page is asking for it: the same filters, order and place. Nothing is put among the rows by itself, so no row moves under a pointer. The line is read out by a screen reader when it is idle, and takes the same room when it is empty. What was made or imported on the page itself is not counted. A page that cannot follow says so after its second failure.

  In a project with a `web` section each followed list gets a hook, `use<Name>Follow`, in a module of its own in the resource's folder, beside a Rust API too. The page uses it, and a screen of your own is written on it: `useMessageFollow({ client, filter, from: "start", onRecord })` for a conversation. It makes the connection again when it is lost and goes on from the last place, waits as long as a full service says and otherwise longer after each failure, tells each record once, holds one connection while the component is drawn and somebody can see the tab, and returns how it stands: `off`, `hidden`, `starting`, `following`, `waiting` or `ended`, the last two with why.

  With `"data": "tanstack-query"`, each record that comes marks what the cache holds as stale (`use<Name>Heard` in `queries.ts`). It is not written into the cache, and nothing is asked again for it.

  A project with a followed list gets the line and the hook on its next `formation sync`, and each open page of that list then holds a stream. In a project that identifies its callers such a page is drawn anew when somebody else is looking. A list that is not followed is written exactly as it was.

  A client adapter says which method follows a list and what it answers (`calls.followed`), and a UI adapter's list page is handed the line (`news`).

  The browser's run of an app (`--tests playwright`) goes through every followed list: a record stored by somebody else is said to be new, is not in the list until Refresh is pressed, and is then.

- cdd744f: `formation create --template fullstack --ui shadcn` gives a project whose app is drawn with shadcn/ui on Tailwind 4. `rust-fullstack` and `rust-fullstack-single` take it too. `npm create formation` hands the option on, and the MCP tool `create_project` takes it as `ui`. `mui` is the default, and a project created without the option is what it was.

  The project has the kit's components in `src/components/ui`, its variables for light and dark in `src/web/styles.css`, `components.json`, the `@` alias, and a frame of its own. It has no package of MUI's or Emotion's. The policy the app is served under is unchanged, with nothing unsafe in it.

  `theme` under `web` works with `"ui": "shadcn"`. `sync` writes `theme.ts` beside the module of pages, which exports `applyTheme`: it sets the kit's `dark` class and CSS variables on the page's root element, for `mode`, `primary`, `radius`, `density` and `font`. A `primary` that cannot be seen on a page fills a button as the nearest colour that can, in light and in dark. `secondary` changes nothing there, and a run says so with a new diagnostic, `project/theme-unused`. The key was refused with shadcn before.

  What is generated for shadcn/ui has changed, and the next `sync` writes it again. It had been typechecked and tested without its styles, and was looked at in a browser for the first time: a table's words wrap, a column of paragraphs keeps a readable width, the filters stand two to a row on a phone, links are underlined, and a form in a dialog fits the window. A form's dialog opens with the focus on itself and not in its first field: leaving that field marked it as missing, which moved the form under the pointer, and the first press on a switch or on Cancel was lost.

  A run in a project drawn with shadcn/ui ends with the `npx shadcn@latest add` line for the components that are not there yet, and with none where they all are. It named every component the project imports before.

  The kit a project was created with is put on record where it is not MUI, and `upgrade` goes by the record and not by `"ui"` in the config. A project made with MUI whose config names shadcn by now keeps its frame, its stylesheet and its packages, and the run says so.

  A template of your own can offer it: `ui` is an option a manifest may list, with a layer for each choice. A layer may also be for two choices at once (`ui/shadcn+client-certificate/`), laid after the layer it is named for first. A template's files may use `{{ui}}`, what draws the app as a person names it.

- 0def977: The first hour of a new project takes less by hand.

  - `formation create my-chat --resources thread.json,message.json` begins a project with schemas you have, in place of `task`. Each is a JSON Schema or OpenAPI document of one resource. They are copied into `schemas/`, listed in `formation.config.json` in the order given, and the first migration makes their tables. One that points at another (`x-formation-references`) may come before or after it. All five templates take it, `npm create formation` hands it on, and the MCP tool `create_project` takes `resources`. Refused before anything is written, as `project/resources-unusable`: a file that is not there, a Zod module, two of one name, a document of several schemas, and a template of your own. Left out, a project is what it was. `formation upgrade` reads what a project began with from `.formation/manifest.json` and brings no task into it.
  - `"follow": true` takes no line by hand in a project created from here on. `createApp` of a TypeScript API takes `leaving`, the signal that closes the streams of followed lists, whether or not a list is followed, and a new project's `src/server.ts` passes it and gives it first when it stops. A project created earlier keeps its file, and `project/follow-unclosed` still gives it the lines.
  - A generated list page narrows its list by the record a field points at: the combobox the form has, over the table, by that record's label. It is in a module of its own beside the page, `<Name>ListPick.tsx`, under MUI and shadcn/ui, asking the client itself or through the cache. A key that is a uuid has no control where there is nothing to pick from (the page is not handed `related`, the list is refused, or there are over 200 records with a label that cannot be searched). One that is text or a number has the box it had.
  - Under shadcn/ui the list of the form's combobox stands under its box in a form drawn on a page too. Only in a dialog did it: elsewhere it was moved to the edge of the window.
  - What a run prints on a terminal counts the files that are as they were in place of listing them, and ends with what it warns of and then what it refuses. `--verbose` lists every file. `--json` is as it was.

  For anyone with a UI adapter of their own: a filter in `ListPageSite` gains an optional `pick`, and `UiAdapter` a `listPick`, which it has to have: the module that draws the combobox, asked for only where a list is narrowed by such a field.

- 380e774: `"data": "tanstack-query"` under `"web"` is taken: the generated pages of a project that sets it read and write through one cache for whoever is looking. `redux-toolkit` is still on the roadmap and is refused at `web.data`. A project with no `"data"` is written exactly as it was.

  Each resource gets `queries.ts` and the app gets `data.tsx` beside the module of pages. Every read a page makes goes through the cache: the list (its filters, sort and place are part of what an answer is kept under), a record, the record a form opens on, and another resource's records shown by name. Every write names every answer the pages keep as stale, so a second page that shows the same record or list asks again.

  A cache is one caller's. It is found by who is looking and by what the app sends requests with, and one found for somebody new is empty. A cache no page is drawn under is emptied, which is what signing out, a 401 and a new token come to in the `fullstack` app. An answer that arrives after the caller changed is dropped, and a read of your own that awaited it is answered `unreachable` with a `cause` that says so. So is a read whose question an `unauthenticated` reply to something else took out. What the cache held for a list is drawn only while the routes are asked: when they refuse, a page that was just opened is left with no rows, and one that was on screen with the rows the routes last answered it with. While a list draws rows the cache held, View, Edit and Remove on each row are disabled, until the routes answer: the table of such a project takes `held`, its page hands it, and both kits disable a row's buttons with it (`withheld` on the adapter's table). The routes are asked every time a page is shown or a read is made, whatever the computer's clock says: the hooks ask with `refetchOnMount: "always"` and a `staleTime` of negative infinity (the second is not in the library's documentation, and is what covers a hook that moves to another question while drawn), and a read through `use<Name>Reads` marks what is held invalid first. A reply of `unauthenticated` drops what is held, asks nothing, and leaves every page on the question it was reading, so the next write still reaches it. One answer held before it can still be drawn after it: one the routes are being asked again for, for a page on screen, at that moment. It goes when that reply comes, or when a write is stored after its page was left. Nothing is written to storage. What it cannot know is an app that sends as somebody else under the same `viewer` and the same `fetch`: the README says so under "One cache for the pages".

  The package is the project's to add, and no template lists it. A run that finds `@tanstack/react-query` missing from the project's `package.json` says the command that adds it, at `^5.108.9`, as a warning (`project/data-uninstalled`, a new code), on every run until it is listed.

  `client.listCsv` is not asked through the cache. A followed list tells it that what it holds is stale, and puts nothing in it.

### Patch Changes

- Updated dependencies [7e546f9]
- Updated dependencies [820c588]
- Updated dependencies [674ae71]
- Updated dependencies [cdd744f]
- Updated dependencies [0def977]
- Updated dependencies [380e774]
- Updated dependencies [aab3da7]
- Updated dependencies [3699f69]
- Updated dependencies [87b5862]
  - @formationjs/core@0.7.0
  - @formationjs/ui-kit@0.4.0

## 0.4.0

### Minor Changes

- acff0ec: What an app wrote by hand to draw a generated form or record on a screen of its own.

  - **The client's answer as the form's outcome.** Every resource of a project with a form
    and a client that saves it has an `outcome.ts`:
    `onSubmit={async (data) => answerOutcome(await client.create(data))}`. What the server
    found wrong goes to its field, and the rest is said under the form in the words the
    resource's own pages use. A second argument replaces any of those sentences.
  - **A form that starts again.** What is typed is kept when `given` changes and when the form
    is drawn again, under every `state`. With the new prop `startsAgain` the form is emptied
    each time it is drawn and each time `given` holds something else.
  - **A save that is answered late.** What a submit is answered with after the form was reset is
    about something the form no longer holds, and is dropped, under every `state`: it was shown
    on whatever the form was on by then. The form can be sent again as soon as it is reset, and
    "submitting" is then the new submit's alone. `onSubmit` is handed a second argument, a
    function that says whether the form still holds what was sent, to ask before emptying it.
    A number begun since and not finished (`3e`, a lone `-`) counts as typed. On a list
    page, a save answered after its dialog was cancelled and the form opened on another record
    no longer shuts that one, and Save pressed on a row that was out of date counts as typing
    in it does: the form is not put on the newer record under it, so a refusal is said.
  - **Details that leave out what is blank.** `"detailsBlank": "hide"` under a resource's
    `layout` leaves out a field that holds nothing, its name with it, on the record's page and
    in `<Name>Details`. `false` and `0` are values and are shown. `"show"`, the default, is
    what was written before.

  Every form's state module changes for the late answers, and its `onSubmit` type with it, and
  so does the hook of every list page with a form (`use<Name>ListPage.ts`). What a state module
  holds beside its form is named after the form (`profileFormResets`), so that it is not in the
  way of a schema exported by a short name: one exported as `resolver` did not compile under
  react-hook-form, and now does. The other files a resource already had are written exactly as
  they were where none of the rest is used; `outcome.ts` is a new one beside them. For whoever writes a state adapter: the handler
  given to `handleSubmit` takes the second argument. For whoever writes a UI adapter: `details` is handed one more kind of part (`held`), and may be handed `present` on
  an entry and on a list's item, `filled` on a list, and `blank` on the record.

- 66d3be2: Where a resource's fields go is data in the config: `layout` on a resource entry.

  A generated form listed a schema's fields in the schema's order, in one column, and the
  only way to change that was to edit the generated file, which the next `formation sync`
  then refused to write over. `layout` says it in `formation.config.json` instead:

  ```json
  {
    "schema": "schemas/supplier.json",
    "layout": {
      "form": [
        {
          "title": "Company",
          "columns": 2,
          "fields": ["name", "taxId", "notes"],
          "wide": ["notes"]
        },
        { "title": "Contact", "columns": 2, "fields": ["email", "phone"] }
      ],
      "list": ["name", "status", "email"]
    }
  }
  ```

  `form` is the form's sections in order, each with its fields, an optional title, one to
  three columns and the fields that take a whole row. `list` is the table's columns. It is
  structure and never position, and the same layout is drawn under `mui`, `mui@7`, `mui@9`
  and `shadcn`. Columns become one on a narrow screen. A record's own page is read in the
  same sections, and the dialog the form opens in widens with its columns.

  A field the form's layout does not name is never dropped: it is drawn after the sections,
  and the run says which (`project/layout-unplaced`). A name that is not a field the form
  or the table can show, a field named twice and an unknown key are each refused with
  `project/config-invalid` at their place in the config. Only top-level fields are placed.
  With no `layout` a resource is written byte for byte as it was.

  For an adapter written outside this repository: `UiAdapter` has a new member,
  `formSection`, which draws one section. An adapter without it no longer compiles.

- acff0ec: The pages of an app go by a resource's `records`. Where a rule says whose a record is to
  update or to delete, Edit and Remove are left out of the rows that are not the viewer's,
  and Edit of a record in view that is not. They were offered on every record, and the
  service answered `403`.

  The service decides, as it did, and nothing generated for it changes. A page goes by
  the record as it was read: where that has changed since, a button may be missing, or may be
  there and be refused, until the list is read again. Where the viewer has no subject the
  button is offered. A resource with no such rule is written exactly as it was.

  For whoever writes a UI adapter: a table's action may carry `offered`, the expression that
  says whether its button is drawn in that row. In a list page, `may.edit` and `may.remove`
  take a function of the record as well as a yes or no, for a resource with such a rule.

### Patch Changes

- 37a0844: What formation draws before anybody chose a colour can be read, and a list's heading fits
  a phone.

  Three faults were seen in a browser, in an app made from the `fullstack` template with no
  colour of its own. What formation writes by default is now held to WCAG 2, level AA, in
  light and in dark: 4.5 to 1 for text.

  **A dark page's red for an error.** After the next `formation sync`, the `theme.ts` of a
  project whose `theme` says `"mode": "dark"` or `"mode": "system"` has a red of its own in
  its dark palette:

  ```ts
  error: { main: "#f8857c", dark: "#f44336" }
  ```

  No token sets it, so it was MUI's own (`#f44336`), and that could not be read in two
  places. The line under a field that says what is wrong with it, with the field's label,
  was 3.13 to 1 in a dialog, and is 4.74. The word on "Remove" was white on that red at
  3.68 to 1, and is black on the lighter one at 7.5, and at 5.18 under a pointer. `main` is
  MUI's red held to the rule a `primary` of yours is held to on a dark page, so the two
  cannot come apart. With `"mode": "system"` and no colour the module said
  `colorSchemes: { light: true, dark: true }`, and now says what its dark scheme is. A
  project with `"mode": "light"`, or no `mode`, is written as it was: MUI's red there is
  4.98 to 1. For another red, make a theme of your own over the generated one
  (`createTheme(theme, { ... })`), as for anything the tokens do not reach.

  **A list page's heading.** After the next sync every `<Entity>ListPage.tsx` is written
  again. The row that holds a page's heading and its buttons wraps, and so does the group
  of buttons in it. At 390 pixels wide, a heading with Export, Import and New beside it
  pushed the last button off the page and the page 43 pixels sideways. The buttons now go
  under the heading, and under one another where they are wider than the page. Where they
  fit on one row nothing moves. Under `shadcn` it is the same change, by `flex-wrap`.

  **The page's own background.** A new project's `src/web/App.tsx` draws the page on the
  theme's `background.default`, in light as it already did in dark. It drew a light page
  on a grey of its own (`grey.50`), and MUI's blue, which every outlined and text button is
  written in, was 4.41 to 1 there. On the theme's white it is 4.6. That file is the
  project's own, written when the project is created and never by a sync, so a project made
  before this keeps its grey. To have the change, make the frame's `sx` in `App.tsx` this:

  ```tsx
  <Box sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
  ```

  A `primary` of your own is still written as you gave it on a light page, and nothing
  checks it there.

- Updated dependencies [acff0ec]
- Updated dependencies [82c2bc5]
- Updated dependencies [3d8b4cc]
- Updated dependencies [acff0ec]
- Updated dependencies [66d3be2]
- Updated dependencies [1db256a]
- Updated dependencies [acff0ec]
- Updated dependencies [cb44b84]
- Updated dependencies [aa8e72d]
- Updated dependencies [fc723ef]
- Updated dependencies [66d3be2]
  - @formationjs/core@0.6.0
  - @formationjs/ui-kit@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [558199a]
  - @formationjs/core@0.5.1
  - @formationjs/ui-kit@0.3.1

## 0.3.0

### Minor Changes

- 3eeb3ef: A field that points at another resource's record is picked with a combobox, where it was
  picked from a select only while the other resource had no more than 200 records. One
  control in every case, so that a field does not change its control when the 201st record
  is stored: a box that shows the label of the record held, and drops a list of records that
  narrows as somebody types.

  Where the page's first 200 records were all there are, what is typed narrows them in the
  browser by the rule `.contains` has on the server: A to Z in either case, nothing else
  folded, anywhere in the label. Where there are more and the other resource's label is a
  field its list can be asked about by `.contains`, what is typed is asked of the server
  once it has stood for 250 ms (`list({ filter: { "<label>.contains": typed }, limit: 20 })`,
  and the first 20 with nothing typed), an answer to a question that is no longer the one
  asked is dropped, and the list ends with "Showing 20 of 134. Type to narrow it." where it
  shows only some. A label that is a number or a choice, or no label, leaves the key typed
  past 200 records, as before; so does a list that is refused, and nothing alarming is said.

  The records come in the order of what they are called, in both cases: the page asks the
  other resource's list for them by its label (`sort=name`) where the label is a field the
  list can be sorted by. They came in the list's own order before, which for a key the
  server makes up is no order at all. `ReferenceTarget` carries `labelSort` for it, and
  `sortFields` takes any resource with fields, a key and operations.

  It is the ARIA combobox pattern: the box has the role, says whether its list is open,
  which list it controls and which option the keyboard is on; Down and Up move, Enter picks,
  Escape closes the list and goes back to what was held; "Searching...", "No customer
  found." and the line above are said in a polite live region. Under MUI it is
  `Autocomplete`, told not to narrow the options itself. Under shadcn it is the app's
  `Input` over a Radix popover from the `radix-ui` package its components already import:
  no `cmdk`, and no new shadcn component. Its list closes when the focus arrives somewhere
  else and not when the box loses it: under a dialog, which holds the focus in, closing it
  at that moment sent Tab to the dialog and not to the next control. A field the schema lets be left out can be
  emptied, and a record held that no list holds is shown by its label where the page knows
  it, and by its key until then.

  The form's `choices` prop changes shape: each field takes `{ kind: "known", choices }`
  (every record, as the array it took before) or `{ kind: "asked", ask, labelOf }`, typed
  `PickFrom` in the form's `controls.tsx`. A page generated by this version hands it so; a
  form handed an array by hand has to wrap it in `{ kind: "known", choices }`. What a
  resource is to another one's field (`ReferenceTarget`) carries `labelContains`, the
  parameter its label is asked by, and `containsFields` and the helpers beside it take any
  resource with fields, managed fields and operations, and not only a whole one.

### Patch Changes

- Updated dependencies [3eeb3ef]
  - @formationjs/core@0.5.0
  - @formationjs/ui-kit@0.3.0

## 0.2.0

### Minor Changes

- d98be49: A list is also a CSV file. `GET /<plural>` with an `Accept` that names `text/csv` (in any
  case, with any parameters, and not with `q=0`) is answered with the same records as CSV:
  narrowed, sorted and refused by the same code, with `offset` as before and a `limit` of up
  to 10,000, which is also its default. Any other `Accept`, `*/*` among them, is answered
  JSON as before. The answer is `text/csv; charset=utf-8` with `Content-Disposition:
attachment; filename="<plural>.csv"` and the list's total in `X-Total-Count`, and every
  list answer now carries `Vary: Accept`. What serves a full-stack project's app hands
  `Accept` on to the service (`SENT_ON`, in `src/front.ts`), which it did not before: a
  project created earlier takes that with `formation upgrade`, or by adding `accept` to
  `API_FORWARD_HEADERS`, and until it does its Export button is answered JSON and says so.

  The file starts with a UTF-8 byte order mark, then a header row of the record's top-level
  fields, and every row ends with CR LF. Null or nothing is an empty cell and empty text is
  `""`. Numbers and true or false are written as the JSON writes them, and a group or a list
  is its JSON text. So is text in a field that may hold text or something else (one of
  several types, or of none that is said): it is written as JSON, in quotes, which is how a
  file taken in reads such a field. Text is quoted where it holds a quote, a comma or a line break, starts or
  ends with a space, or is empty. Text that starts with `=`, `+`, `-`, `@`, a tab or a
  carriage return has a `'` put before it and is quoted, so that a spreadsheet does not run
  it. So has text with quotes of its own before one of those (`'=1` is written `''=1`), so
  that taking one quote off a guarded cell gives back what was written. Hono, Express, Fastify and axum write the same bytes; the Rust service writes numbers
  as JavaScript does (`12`, not `12.0`). The OpenAPI description of a list's 200 has
  `text/csv` beside `application/json`, and its two headers.

  The client has `listCsv(query?)` beside `list`: it takes what `list` takes, sends
  `Accept: text/csv`, and replies `ok` with `csv`, `rows` and `total`, or the failures `list`
  has. The generated list page has an Export button beside New that asks for the list as it
  is narrowed and sorted, from its start and with no `limit`, and hands the browser the file
  to save. Where the file holds fewer records than the list has, the page says so with the
  numbers. Created projects test the CSV of every resource that can be listed, beside its
  JSON list, in memory and on Postgres, in TypeScript and in Rust.

  What changes for code written against the generated output: a handlers module's `list`
  takes `accept` (the request's `Accept`, or `undefined`) after the URL, and before `arrived`
  where reads are put on record; the Rust `handlers::list` takes `accept: Option<&str>` after
  the query. Its answer type has a variant for the file. A list page's hook returns
  `exportList` where the client can ask for CSV, and the binding's `can` has `export`. A resource
  can no longer be called `FORMULA` or `UNQUOTED`, which the handlers module now declares.

- d090ff2: The generated list page has an Import button. It is drawn beside Export, as Export is,
  where the resource's client has `createFromCsv` and the page can create, and is left out
  for whoever `may.create` says may not, as New is. It opens the browser's own file picker
  (one file, `.csv` or `text/csv`) and sends the file picked to the create as it is: its
  bytes, so that a file that is not UTF-8 is refused at the row it stops being so, and not
  stored with stand-in characters. A file past 5 MiB is not sent, and the page says it can
  be sent in parts. While a file is on its way the button is disabled and says
  `Importing...`, and a second pick sends nothing. The same file picked twice is sent twice.

  What came of it is said over the list, where the problem banner is, until it is dismissed
  or another file is picked: how many records were stored (`Stored 12 tasks.`), as a notice
  and not an error, with the list read again from its start as it is narrowed and sorted;
  or that nothing was stored, and why, as an alert: each issue by its row (the header is
  row 1), its column and its message, the first 10 of them and how many there are; the row
  where the file stops being CSV or UTF-8; or the size. Any other refusal is said as the
  page says it elsewhere. MUI draws it in an `Alert` with its close button, and shadcn/ui
  in its `Alert` with a Dismiss button. The created full-stack projects' own tests take a
  file in through the page and read the record in the list after, against the TypeScript
  service and the Rust one.

  What changes for code written against the generated output: the client's `createFromCsv`
  takes `string | Blob`, so a `File` is sent as its bytes. A client adapter's `calls` has
  `imported` beside `exported`. A list page's binding has `can.import`, and its hook
  returns `importFile`, `picker`, `picked`, `importing`, `imported` and `dismissImport`
  where it holds; `ListPageSite` has `import`, which a UI adapter of somebody else's draws
  or leaves out. A resource can no longer be called `Blob`, which the client now names.

- 171e99a: A record that points at another is shown, and picked, by what that record is called. A
  resource's entry in `formation.config.json` may name its `label`: the top-level field, text or
  a number, that a record is known by where another points at it. Left out, it is the first of
  `name`, `title`, `label` and `displayName` that is required text, and with none of those the
  key is shown. A `label` that names no such field stops the run (`resource/label-unusable`).

  In a project's web app, `src/web/pages.tsx` hands each list page and page for one record the
  clients of the resources its records point at, as `related`, with a link to each record's own
  page where there is one. A page asks each of those for its first 200 records, and for any key
  in view that was not among them, and shows the label in place of the key, linked. Where those
  200 were every record there is, the list page hands its form `choices`, and the form draws a
  select: blank where the field may be empty, and keeping the record it holds even where that is
  not among them. Otherwise, and on a page that is handed nothing, the key is typed as before.
  There is no searching picker yet.

  An edit opened on a row that somebody else had changed is no longer put back under the person
  typing: what they typed is kept, and the save is answered with the form's `changed` sentence
  without being sent. Where nothing has been typed, the form takes the record as it is now, as
  before.

  What changes for code written against the generated output: every generated form's hook
  returns `edited` beside `submitting` (whether anything has been typed since it was opened or
  reset), and a zustand store holds `opened` beside `values`. The form takes an optional
  `choices` where a field holds another record's key; a table, a record, a list page and a page
  for one record take an optional `related` where their records point; the list page's hook
  returns `related` and `choices` for those. The list page's hook of a resource whose writes
  name a version holds `behind` and `answered` in what it says is being edited. A page whose
  records point at nothing takes nothing new.

### Patch Changes

- Updated dependencies [f63dfc9]
- Updated dependencies [d98be49]
- Updated dependencies [79ac6ee]
- Updated dependencies [e1f34b3]
- Updated dependencies [d090ff2]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
  - @formationjs/core@0.4.0
  - @formationjs/ui-kit@0.2.0

## 0.1.2

### Patch Changes

- a5d1f3f: Schemas at the edges of what a schema can say come out right, or are refused by name:

  - A pattern that names characters (`\p{L}`, `\u{…}`) is asked with the `u` flag it needs. Text
    held to several patterns is held to all of them, and Zod's `startsWith`, `endsWith` and
    other text checks reach what is generated in Rust.
  - Names that fold to one no longer meet: two emoji columns, `ID` beside an added `id` in Rust,
    a tenth list in one form, a resource beside the page of another's record, and two resources
    in one table.
  - An optional section with a default inside it can be left blank. Its defaults are no longer
    filled in before anybody has touched it.
  - A section that one branch of a union requires and another does not is asked of the branch
    that is chosen.
  - What a server said of a field stays until that field is edited (TanStack Form), and what was
    said of no choice goes once there is one (formstand).
  - A date that cannot be read is shown as it is stored, where it took the page with it. One a
    `z.coerce.date()` makes outside the years 1 to 9999 is a 422.
  - A union is told apart only by a property its branches really pin, options keep their own
    `x-enumNames` beside a null, `const: true` says that nothing checks it, and YAML that holds
    itself is refused with where.
  - An authored schema whose export is named as something generated is (`z`, `ProfileForm`) is
    known by another name in the generated folder.
  - A template cannot put a project's web side outside the project.
  - A Rust project's test of a database without pgAudit no longer fails now and then, when
    another test is migrating at the same moment.

- Updated dependencies [e526a69]
- Updated dependencies [607dc6f]
- Updated dependencies [a5d1f3f]
- Updated dependencies [05ea831]
- Updated dependencies [47bd65e]
  - @formationjs/core@0.3.0
  - @formationjs/ui-kit@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [8dc6c10]
  - @formationjs/core@0.2.0
  - @formationjs/ui-kit@0.1.1

## 0.1.0

### Minor Changes

- 732f418: The first release. `formation generate` writes a typed React form from a Zod schema, a JSON
  Schema or an OpenAPI document, for zustand, formstand, react-hook-form or TanStack Form,
  with Material UI or shadcn/ui.
  `formation resource` writes an entity's server side: validator, repository contract with an
  in-memory and a Postgres implementation, routes for Hono or Express, a table, a typed
  fetch client, and an example record made from the schema that a project's tests write with.
  A list is narrowed by a query parameter named for a field (`?status=open`), to the records
  that hold exactly that value, alike in memory and in Postgres; a parameter that is not a
  filter is answered 422, and the client's `list` takes a typed `filter`.
  A list is put in order by `?sort=<field>`, or `?sort=-<field>` for the largest first: one
  field, ties by key, a record that holds nothing in it last, and the same order in memory
  and in Postgres; the client's `list` takes a typed `sort`.
  A list is narrowed to a range of a number or a date by `?<field>.from=` and
  `?<field>.to=`: both ends in the range, a record that holds nothing there in none, and the
  same records in memory and in Postgres; the client's `filter` takes the two ends.
  `PATCH` replaces the fields a body names and keeps the rest, and two sent to one record at
  the same moment are applied one after the other; the client has it as `revise`.
  `formation resource --api axum` writes the same resource in Rust, for axum, from a schema
  document: the same API, body for body, with a repository trait implemented in memory and,
  with `--db postgres`, on the same table with sqlx.
  `formation create`, `add` and `sync` make and maintain a whole project from a config file,
  in TypeScript or, with `--template rust-service`, as a Rust crate.
  A created service puts every attempt to change a record on record, as a line of JSON, and
  each entry says which request it was and where it came from, the same in TypeScript and in
  Rust: an id the service made (`request`, also the answer's `X-Request-Id`), the address at
  the other end of the connection (`peer`, never read from a header), and, kept apart as what
  a header said (`claimed`), an id something in front gave the request and the addresses its
  `X-Forwarded-For` ends with. That header is read from its end, where a proxy writes, and at
  most five are kept, each as it was written, so what a caller sends ahead of a proxy's
  address cannot take it off the record, whatever bytes it is. A list's entry says how many records it handed over.
  A created service encrypts what it sends its database whenever the database offers TLS,
  with a post-quantum key exchange (X25519MLKEM768) by default where both ends can.
  A created project has Kubernetes manifests (`deploy/kubernetes`): a kustomize base and
  an overlay for a cluster on one machine, deployed with four `kubectl` lines.
  On a cluster a server goes on answering for `DRAIN_SECONDS` after it is told to stop, so
  that a rollout refuses no request. Going back a version is the earlier tag deployed
  again: the earlier server starts on the later tables and says which migrations it does not
  hold. A PodDisruptionBudget keeps a machine being emptied from taking both servers at once,
  and no pod is handed a token for the cluster's API.
  It also has Terraform for AWS (`deploy/terraform/aws`: a VPC, EKS, RDS for PostgreSQL and
  ECR) and the overlay that deploys onto it (`deploy/kubernetes/aws`).
  `--template` also takes the directory of a template of your own (`./templates/api`): a
  `formation.template.json` beside a `base` directory and a directory per choice.
  `formation describe`, `--json` and `@formationjs/mcp` make all of it callable by a coding agent.
  `formation suggest` asks TypeSafe's Jev what a schema's names mean that its keywords do not
  say (a plural, a key, a stamp, a text that is several lines or a secret) and prints each as a
  flag to pass or a keyword to write. It is the one command that uses a network, it writes
  nothing, and no other command reads what it says.

### Patch Changes

- Updated dependencies [732f418]
  - @formationjs/core@0.1.0
  - @formationjs/ui-kit@0.1.0
