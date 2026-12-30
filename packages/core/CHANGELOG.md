# @formationjs/core

## 0.7.2

### Patch Changes

- aa36c8f: A generated list has no column for a key the service makes. A UUID that no client sends (`readOnly`, `"format": "uuid"`) was the first column of every list and the widest, and on a phone it was all a row showed. It is left out where nobody chose the columns and the record has something else to show. A row is still keyed by it and its buttons are still named by it, the record's own page still shows it, and the table's comment says how to have the column: name the key in the resource's `layout`, under `list`. A key a client writes, a number, and a key that is no UUID keep their column.

  Under MUI a column of long text keeps a width of its own, as it already did under shadcn. In a table too wide for a phone it was the column that gave way, and a message came out two words to a line.

- 9fb9ced: A record's page draws a field that may have one of several shapes. The form could fill one in and `<Name>Details` left it out, so a person could write a value that no page showed them back. What the form can fill in, the page now shows, in the schema's order and with the schema's labels.

  - **Shapes told apart by a property** (`oneOf` with a `discriminator`, `z.discriminatedUnion`): under the field's name, which shape the value has, in the words of the form's picker, and then that shape's fields and no other's.
  - **A word or a list:** the word beside the field's name, or the list under it.
  - **A list of either** is drawn item by item.

  One that may be absent or null, and is, is said to be not set, or is left out with its name under `"detailsBlank": "hide"`. `layout.details` may name such a field, and the run says so where it does not.

  A field whose shapes nothing tells apart has no picker in the form. It is still left out of the page, and the component's comment says why. A table still has no column for any of these.

  **In a project you have,** the next `sync` writes `<Name>Details.tsx` again where a schema has such a field. A view of it that you wrote beside the component now shows it a second time.

  The browser's run of a new project looks on a record's page for what it typed in such a field. A project that already has the run keeps the one it was created with.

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

- 72814b8: A schema file called by all it holds gives a resource that is one of them. `formation create --resources users.json`, for a schema with no `title`, called the resource `Users` and made that plural a second time: the table was `userses` and the project answered at `/userses`. It is now a `User`, at `/users`, and the run says the name is the file's in the singular. A schema with a `title` is named by it as before, and so is a file called by one thing (`status.json`, `delivery-address.json`).

  **What one of a list is called is right for more words.** A list field called `expenses` had the button "Add expens", and its items were an `Expens` in Rust and in GraphQL. The same went for `cases`, `purchases`, `responses`, `databases` and `sizes`: the "e" is the word's own, and was taken with the "s". `movies` gave a "Movy" and `ties` a "Ty". Words that are one thing and end in s are left as they are: an alias, a canvas, a lens, the news, a series.

  **In a project you have,** the next `sync` writes those names again where a list field has one of them: a label in a form, and the name of a nested type in a Rust service or a GraphQL schema. Code of your own that names such a type (`Expens`) has to follow. `formation dump` reads a table called `expenses` as an `Expense`.

  The `create_project` tool for an agent now says how a resource is named, and that the result says so under `project/resource-named`.

## 0.7.1

### Patch Changes

- d646591: A project begun with `formation create --resources` has a README that is right for the names its schemas and the project really have.

  The README's examples were changed from the template's task to your resource one rule after another, over the finished text. So a `SubTask` was read at `/sub-sub tasks`, a project called `tasks-api` had `kubectl` commands for `tickets-api`, and a field or a schema's file called `tasks` was renamed. The template's own text is now read once, before any name is in it, and what is put in is not read again. An upgrade writes the same text.

  The page the README gives whole compiles for a resource called `Case`, `Return` or `Class`: it keeps `records` and calls one `record`. The example of a `"layout"` is one `formation sync` accepts: a list, a nested value or a secret is not among the columns, and the state of a record with moves is not in the form.

  **A schema with no `title` is named after its file.** It became a resource called `Generated`, with nothing said. `purchase-order.json` now gives a `PurchaseOrder`, the run says so (`project/resource-named`), and the name is in the config and in the entry the README shows. The file's name is read as a title is: a `Schema` at its end is left off and a `Form` is kept, so `order.schema.json` is an `Order` and `consent-form.json` a `ConsentForm`. A file whose name says nothing either (`2024.json`) is refused, and told to give the schema a `title`. A title that loses letters outside A to Z is said too. `titleOf` in `@formationjs/ingest-json-schema` gives the title a schema is named by: its own, or that of what it refers to.

  Where a schema is refused for its name, its plural or its key, the refusal said to use `--name` or `--key`. `create` has no such flags for one resource, and its `--name` is the package's. It now says what can be done: change the schema, or create without it and `add` it afterwards.

  A flag that takes a list and is given twice keeps both, in every command. `--resources a.json --resources b.json` dropped the first.

  The first of the next steps quotes a directory with a space in it. `--template rust-service --api axum` is taken, as naming a template's one UI kit is, and any other `--api` there is told what to do. The same goes for `--api` and `--auth` with a template of your own that leaves them shut.

  The README of a TypeScript project shows the whole call of `createApp` where it says to pass `managed`: whoever copied it lost `identify` and `leaving`. It no longer calls `test/auth.test.ts` a file of a project created without `--auth oidc`. The comments of the generated module of pages give the path of the app's own first page.

- c881c62: `npm run dev` applies no migration that deletes data, whatever its comments say. It went by the `DESTROYS DATA` lines alone, so a file saved with those lines out and the drop still in was applied. It now reads the statements too: one that drops a table or a column, truncates or deletes rows waits for `npm run migrate`. A migration written by hand that writes over data in another way waits when a line of it starts `-- DESTROYS DATA`, in capitals or not. The files it asks about are the ones it then applies, where the folder used to be read a second time. For a renamed field the notice says to take those lines out last, since a file with neither them nor the drop is applied as it is. This is in projects created from 0.8.1 on.

  A service written in Rust answers a request with two `Content-Type` lines 415 and does not read its body, as the TypeScript services have since 0.8.0. It believed the first line.

  With `"graphql"` set, a project where no resource has a `read`, or none has a `list`, compiles. Its `graph.ts` ran and did not pass the project's own typecheck.

  A text column that becomes a number refuses a stored `NaN` or `Infinity`, in every spelling Postgres reads as one. No request can store either, and a migration let them through.

  `x-formation-moves` refuses a misspelt word whose list is empty (`"aproved": []`), and in Zod a `Map`, a function, a key that is a symbol, or a word whose list is `undefined`. A function or a symbol under another keyword of formation's is refused too. Each was dropped without a word.

  `sync` notes a `graphql` package that is listed under `devDependencies` only, since a created service's image is installed without those.

  The READMEs no longer promise the line of every migration that fails. It is there where Postgres says where.

- d6001f3: A resource may have a name the generated code uses for something else.

  - A `Task List` beside a `Task`, or an `Order Details` beside an `Order`, gave a `src/web/pages.tsx` that imported a name and declared it, and did not compile. The page of the first is now `TaskListAppPage` in that file.
  - With a `Create Order` beside an `Order`, a page in that file whose records point at both called the client of the first `createOrderClient`, which is what makes the client of the second, and the file did not compile. The first's is now `createOrderAppClient` there.
  - A resource called `Refusal` in a TypeScript project gave repositories in which that was also the name of a type parameter, for what a write is refused with, and they did not compile. The parameter is now `Refused` there.
  - A resource called `Graph` in a project that answers GraphQL gave an app module that imported `createGraphRoutes` twice. The graph's is now imported there as `createRoutesForGraph`.
  - A resource called `Query` with `"data": "tanstack-query"` gave a `queries.ts` that imported `QueryClient` twice. The library's is now `AppCache` there.
  - A form called `Field` with react-hook-form declared a `FieldValues` beside the library's. The library's is now `HookFormFieldValues` there.
  - A form called `Of` with formstand, where it is given some of its fields, had a hook that declared an `ofForm` of its own and read that in place of the form. The hook's is now `ofTheForm`.
  - A Zod schema exported as `profileForm` made a form whose module, with formstand, react-hook-form or TanStack Form, imported that name and declared it. The form's folder now has the schema as `profileSchema`, as it has for one exported as `Profile`. **With Zustand too**, where it was `profileForm` and did compile: change the import where you take the schema from the form's folder.

  Otherwise what a generated folder exports is called what it was, and a project with none of these names is written as it was.

  **A resource whose schema's name ends in `Form` keeps the word.** A schema titled `Consent Form` became the resource `Consent`, with nothing said, a field could not point at it by its title, and `"name": "ConsentForm"` was not taken. It is now `ConsentForm`, at `/consent-forms`, in a table of its own. A name given with `--name` or `"name"` is taken whole, one that ends in `Schema` too. A title that ends in `Schema` is still read without it, and a field may point at such a resource by the title. `formation generate` names a form as it did. For a table called `form_schemas`, whose schema would be read as a `Form`, `formation schemas` prints the `--name` to add it with.

  **If you have such a resource, say in its entry in `formation.config.json` which name you mean.** `"name": "Consent"` leaves everything as it is. `"plural": "ConsentForms"` has a new folder, path and table made and the old ones removed, with every row in the old table. Until the entry says one of them, `formation sync`, `formation add` and `formation upgrade` stop with `project/config-invalid` at the entry, and write nothing: nothing is renamed, and no table is dropped, because a newer formation read the same config. That is so where the project keeps migrations and where it keeps none.

  **It is asked once.** From 0.8.1 a run that goes through writes in `.formation/manifest.json` what it called each resource (`resources`), so the record of every project gains that list at its next run: commit it as before. A project whose record has the list is not stopped. A name that changes there was changed by you, and the migration warns of the table as it does for any rename. In a project whose record has no list yet, a run also stops where it finds a `Consent` and a `Consent Form` and the project has one folder or table for the two: until 0.8.1 they had one name, so one of them is new, and nothing says which. If the new one were the `Consent`, it would take the table the other one's rows are in, with no table dropped to warn of. The message says what to write for each case.

- 70e0977: What `add` and `upgrade` keep, and what a refusal says.

  - `formation add` of a schema the config has already changes the options its flags name and
    keeps the rest of the entry: its `plural`, `name`, `key`, `label` and `operations` too. A
    `plural` that was not given again used to be dropped, and the next migration dropped the
    table. The run says what it kept (`project/entry-kept`).
  - `formation upgrade` counts a conflict as settled only where the template's copy was deleted.
    In a clone the copy was never committed to, the conflict is open, and the copy is put back.
    Run the upgrade once more after deleting a copy, and commit what it writes, to have the
    conflict settled in every clone. One settled under 0.8.0 whose copy no commit has is asked
    about once more. A copy that still lies there is named by every run, also when
    the conflict is over or the template no longer has the file.
  - The text a merge starts from is found where only the commits of a merged branch have it, too.
  - A file the template dropped that could not be removed is tried again by the next upgrade.
  - A long value of `package.json` that changed at its end is shown where it changed.
  - `formation generate` says which fields it leaves out in a run that is refused, too.
  - A resource whose folder would be the migrations directory is refused, at its `plural`, and so
    is a migrations directory that is or holds the one the resources are written in. A project
    0.8.0 wrote so keeps its tables by moving its migrations and not by another `plural`, and the
    refusal says how.
  - A word under `server` that is not known is reported at its own key, such as `server.mcp`, and
    the message names keys of the config and no flags.
  - Where `add` refuses a new resource for a key it has no flag for, such as `records`, it says
    that nothing was written and gives the entry to write by hand.

## 0.7.0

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

- 820c588: The generated page of a list that is followed (`"follow": true`) says what is new. A line over its table says "2 new" when two records have been stored since the page last asked, and Refresh beside it asks for the list as the page is asking for it: the same filters, order and place. Nothing is put among the rows by itself, so no row moves under a pointer. The line is read out by a screen reader when it is idle, and takes the same room when it is empty. What was made or imported on the page itself is not counted. A page that cannot follow says so after its second failure.

  In a project with a `web` section each followed list gets a hook, `use<Name>Follow`, in a module of its own in the resource's folder, beside a Rust API too. The page uses it, and a screen of your own is written on it: `useMessageFollow({ client, filter, from: "start", onRecord })` for a conversation. It makes the connection again when it is lost and goes on from the last place, waits as long as a full service says and otherwise longer after each failure, tells each record once, holds one connection while the component is drawn and somebody can see the tab, and returns how it stands: `off`, `hidden`, `starting`, `following`, `waiting` or `ended`, the last two with why.

  With `"data": "tanstack-query"`, each record that comes marks what the cache holds as stale (`use<Name>Heard` in `queries.ts`). It is not written into the cache, and nothing is asked again for it.

  A project with a followed list gets the line and the hook on its next `formation sync`, and each open page of that list then holds a stream. In a project that identifies its callers such a page is drawn anew when somebody else is looking. A list that is not followed is written exactly as it was.

  A client adapter says which method follows a list and what it answers (`calls.followed`), and a UI adapter's list page is handed the line (`news`).

  The browser's run of an app (`--tests playwright`) goes through every followed list: a record stored by somebody else is said to be new, is not in the list until Refresh is pressed, and is then.

- 674ae71: A record's state, and the moves between its words, from 0.8.0, with a TypeScript API. The page's buttons are a change of their own, beside this one.

  `"x-formation-moves"` on a top-level field that is a closed set of text with a default says which word may follow which: `{ "draft": ["submitted"], "submitted": ["approved", "rejected"], "rejected": ["draft"] }`, in JSON Schema and OpenAPI, or the same key in a Zod `.meta()`. A word with no entry or an empty list has no move out of it. Staying is always allowed and never listed. The default is the word a record starts as.

  What the routes then hold, whether or not the project asks who is calling:

  - A create stores the word a record starts as. One that names another word is a 422 with one issue at the field (`A new record starts as "draft"`): from a body, from each row of a CSV file, and from an agent's tool.
  - A `PUT` and a `PATCH` change the word only by a listed move. Any other is a 409, `{ "error": "not_a_move", "field", "from", "moves" }`: the word the record holds and the words the schema lists after it, whoever asks. A stored word the schema does not know has no moves.
  - Where a resource has moves, a `PUT` is always shown the stored record, with `If-Match` or without: no replace goes by a key alone. A `PUT` that leaves the field out asks for its default, which is a move like any other. A `PATCH` that leaves it out does not change it.
  - A `PATCH` asks, inside the change a repository is handed and in order: whose the record is, the version, the body, the move, what storage could not hold. A `PUT` checks its body and what storage could not hold before it asks for the record, as before, and inside the change asks whose the record is, the version and the move. A caller the record is not theirs to change, or whose version is stale, learns nothing from a 409. A write that loses a race is asked again.

  Who may make a move is the config's: `"moves"` on a resource's entry, `{ "approved": ["approver"] }`, a grant by the word moved to, asked besides the update's and only of a move that is listed. A refusal is a 401 or a 403. The roles named count among the project's `roles`. `formation add --like` copies the key.

  Refused, with nothing written: `resource/moves-unusable` at the field, for a field that is not a closed set of text, may be null, has no default among its words, is read-only, nested in an object or filled with who is calling, for a key or a listed word that is not one of the field's, for a word that lists itself or lists one twice, and for a second field with the keyword (the keyword on a list's items, on one alternative of several or on the schema itself is `schema/keyword-unusable`, and a closed set of words named as the key is `resource/key-unusable`); `project/moves-unusable` at the grant, with no `auth`, on a resource with no such field or no `update`, for a word no move leads to, and for a grant that asks who is calling where `update` is open to `"anyone"`. The Rust API refuses a resource with the keyword (`emit/capability-unsupported`).

  The client's `update` and `revise` gain `forbidden` where a move asks a list of roles, and the reply `{ kind: "not_a_move", field, from, moves }`, read narrowly from the 409's body: anything that is not exactly that, for that field, with that field's words, is `conflict` as before. `outcomeOf` says one sentence for it. The OpenAPI document describes both bodies of the 409. The app module exports `moves` where some resource has one, and a created project's `test/app.test.ts` is made of it.

  A resource with no such field is generated as the files it was, byte for byte, in every emitter.

  Two readings changed on the way. A Zod field's default is now what the validator makes of a missing value, and not what `.catch()` falls back to: under `.default("draft").catch("void")` it was read as `void`, which would have been the word a record starts as, and is the word a form opened on. And a keyword of formation's own said of the schema itself (`x-formation-references`, `x-formation-caller`, `x-formation-moves`) is refused for that, with advice to put it on the field, where the message spoke of a list.

  New in `@formationjs/core`: the type `FieldMove`, `moves` on a `FieldNode`, and the two diagnostic codes. New in `@formationjs/resource`: `Moves` and `moves` on a `Resource`, `movesFrom`, `movedTo`, `readMoves`, `resolveMoves`, `moveGrant`, and the types `MoveRules`, `MoveGrants`, `MovesReading` and `ResolvedMoves`. `rolesNamed` takes the grants on moves as a second argument. Changed in `@formationjs/server-kit`: `replaces(kept, resource)` takes the resource, and is false where it has moves; `Guard` and `Mounted` gain `moves`; `inComment` is exported, which writes a schema's text so that it cannot end the generated comment it is shown in. `ResourceEntry` in `@formationjs/project` gains `moves`, and the schema of `formation.config.json` has the key.

  Not closed: the moves hold one field, so whoever may update a record may change its other fields in any state; a grant is by the word moved to and not by the pair; one field with moves a resource.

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

- aab3da7: GraphQL, the second step: a project on Hono answers reads at `POST /graphql`, beside its routes. Set `"graphql": "graph"` under `server` in `formation.config.json`, add the package (`npm install graphql@^16.15.0`) and run `formation sync`: it writes `schema.ts`, `graph.ts` and `routes.ts` in a `graphql` folder beside the app module, and the app mounts the route. The key needs `"api": "hono"` and an `app` module. It is refused beside Express, Fastify and Axum, where it is not built, and `"subgraph"` stays planned. With `"none"`, or nothing, every generated file is what it was.

  It reads only: one record by its key, a list with the filters, the sort and the cursor its route has, and the record a field points at. The schema that is executed is built from the document `graphSchemaText` gives, kept as a module. Every field asks the generated handler its route asks, so `access`, `records` and `audit` hold as they do on the routes: a record that is not the caller's is `null`, a caller who may not ask gets `null` and an error with the route's own body under `extensions`, and where reads are put on record each handler a query asks is an entry under the one request. A failure is the routes' 500, with nothing of it in the answer.

  A request is one query, as JSON, in a POST. A body not sent as `application/json`, one over the routes' size, a list of queries, a mutation, a subscription and a GET are refused before any handler is asked. Introspection is off: `__schema` and `__type` are refused, and a query that does not fit the schema is told where and is suggested nothing. Variables are held to what the query declares them as and to where it uses them, and `Date` and `DateTime` take text only, so nothing a request says is answered as a failure. Five limits are fixed and counted from the query before anything is read: 8,000 characters, 12 fields deep, 201 handler calls, 10 of them lists, which are read one after another, and a cost of 10,000 in which each field counts once for every record it is asked of. Fragments written inside one another (`... { }`) go 12 deep as well. A query is checked against the schema before any handler asks who is calling: the costliest 8,000 characters take 50 to 105 ms, and what bounds that is the library's own budget of comparisons. A query the check cannot follow to its end is refused as one that does not fit. A field below `Query` may not be given an alias. A key over 16,384 characters names nothing. A value held in storage that is not what the schema says its field holds is `null` with an error at that field, and the rest of the query is answered.

  New in `@formationjs/server-kit`: `emitGraph`, `emitGraphSchema`, `graphIdentifies`, `graphRecords`, `GRAPH_LIMITS`, `GRAPH_DEPENDENCY` and the names of the modules, `follows` on a `GraphSchema` (each field that answers the record another points at, as data), and `graph` among the options an app module is written with (`AppOptions`). New in `@formationjs/api-hono`: `emitGraphRoutes`. The registry lists `graph` as `available` beside `hono`. A new warning, `graphql/package-missing`, says that a project that set the key does not list the package yet.

- 87b5862: Tools for an agent, a resource at a time: a project on Hono can have its own MCP endpoint at `POST /mcp`, beside its routes. Set `"mcp": "tools"` under `server` in `formation.config.json` and run `formation sync`: it writes `tools.ts` and `routes.ts` in an `mcp` folder beside the app module, and the app mounts the route. A new project is created with it by `formation create --mcp tools`. No package is added, to a created project or anywhere: the protocol is spoken by hand in the generated module. The key needs `"api": "hono"` and an `app` module. It is refused beside Express, Fastify and Axum, where it is not built. With `"none"`, or nothing, every generated file is what it was. This is the created service's endpoint, for an agent that works with its records, and is not formation's own MCP server.

  There is one tool for each of list, read and create that a resource has, named by the resource's path with hyphens as underscores (`purchase_orders_list`), and none that replaces, deletes or imports. A create's `inputSchema` is `z.toJSONSchema` of the validator its handler holds a body to, a read's is the key by its own name, and a list's is the parameters its route has, by their own names and with the route's limits. A list and a read say `readOnlyHint: true`. A create says it is not read-only, not destructive and not idempotent.

  A tool decides nothing. Every call asks the generated handler its route asks, with the caller the app's `identify` finds from the request's headers, so `access`, `records`, validation and `audit` hold as they do on the routes. What the handler answered is `structuredContent` and one text block of the same JSON. What it refused is the same with `isError: true` and the route's own body, on HTTP 200, with the route's `WWW-Authenticate` where the caller could not be identified. A tool there is none of, or arguments that are not an object, is the protocol's `-32602`: no handler is asked, so such a request leaves no entry on record, and nor does a body that was not read. A handler that fails is the routes' 500, with nothing of the failure in the answer.

  The transport is Streamable HTTP with nothing kept between requests: one JSON-RPC message to a POST sent as `application/json`, one JSON answer, 202 for a notification. No session id and no stream: a GET or a DELETE is 405 with `Allow: POST`. A batch is refused. The methods answered are `initialize`, `ping`, `tools/list` and `tools/call`, and every other is `-32601`. The versions spoken are `2025-11-25` and `2025-06-18`: a client that speaks nothing newer than `2025-03-26` cannot connect. An id is text or a whole number a double holds exactly.

  A body is read to the routes' limit and only where the request says it is JSON. A list answers a page of the route's size at the most, and a key over 16,384 characters names nothing. A request that carries `Origin` or `Sec-Fetch-Site` is refused with 403 before its body is read: a browser writes those, no page is a client of this endpoint, and it is what stands against DNS rebinding, which the rule a project listens with does not (it lets the service's own origin through). So a client that runs in a web page cannot call the endpoint. What a tool returns is the content of records, which an agent must treat as data and never as instructions: the endpoint tells a client so in `instructions`, and nothing can make an agent heed it. `tools/list` is answered to anyone who reaches the endpoint.

  `formation create` takes `--mcp <id>` (`none`, `tools`) as it takes `--graphql`: the key is written into the config, the two modules are written in the same run, the choice is put on record in `.formation/manifest.json` (`keys`) and is in the command `formation upgrade` prints for making the first files again. `npm create formation` hands the option on, the MCP tool `create_project` takes it as `mcp`, and `formation describe` lists the ids under `create --mcp`. The config's JSON Schema has the key.

  New in `@formationjs/server-kit`: `emitTools`, `toolsOf`, `toolName`, `toolProblems`, `toolsIdentify`, `toolsRecord`, `TOOL_OPERATIONS`, `TOOL_PROTOCOL_VERSIONS`, `TOOL_LIMITS`, the names of the modules, `listParameters` (a list's parameters, which the OpenAPI document and a list's tool are both written from), and `tools` among the options an app module is written with (`AppOptions`). New in `@formationjs/api-hono`: `emitToolRoutes`. New in `@formationjs/registry`: `agentSurfaces` and `agentSurfaceIds`, and `mcp` in what `resolveServer` takes and gives. New in `@formationjs/project`: `mcp` under `server` in a config. Two new errors for a project whose tools could not be named: `mcp/name-taken`, which no config formation accepts today comes to, and `mcp/name-unusable`, for a resource whose path is too long to be a tool's name (over 121 characters, for one with a create).

  Not built: tools that replace, delete or import, `outputSchema`, Express, Fastify and Rust, MCP's authorization, sessions and streams, and the rest of the protocol. A record a tool created reaches the followers of a followed list at the list's next turn, and not early.

### Patch Changes

- 3699f69: What the tool says, where it said something untrue or unclear. Found by reading the docs site against the release.

  - `formation describe --json` is taken, and prints the same document. It was refused as an unknown option, by the one command an agent is sent to for the flags.
  - `--help` or `--version` beside `--json` is answered with the code `run/answered-in-text`. It had `stack/unknown-option`, the code of a misspelt flag.
  - A JSON Schema that describes an object with a property named `openapi` or `swagger` is no longer taken for an OpenAPI document. Only the top of a document is asked. The command printed for running the same thing again said `--schema openapi`.
  - `formation generate` refusing over an edited file names `--diff` before `--force`, and says that `--force` discards the lines and where code of your own goes. It offered `--force` alone.
  - Help: a flag that takes a list no longer ends `(default: [])`, which under `--operations` read as no operations. `--without` lists `layout.detailsBlank`, and its list is written from the code's. `--tests` names its runners and says none is built. `--select`, `--like`, `--diff` and `adopt --out` are reworded.
  - The MCP server's description of `sync_project` no longer says that no template creates a front end for a Rust service: two do.
  - A created project's README says `generated` for a resource's folder, where it said `generated, then you`. And it no longer says the service stops taking a token that was revoked: the service checks a token itself, so one already issued is taken until it runs out.
  - The comment on an audit entry's status says a 500 leaves it unknown whether anything changed. Two generated comments lose an em dash, and the note where a field has no control says its value is "held by the form", since three of the four state libraries write no store.

## 0.6.0

### Minor Changes

- acff0ec: `formation add <schema> --like <resource>`: the new resource gets the other one's label, operations, access, records, follow and layout. The run writes out the rules it copied. A `wake` beside `follow` is never copied: that a list's writes may show is chosen for one list. A part that names a field the new schema does not have is refused in a sentence, and `--without layout.form` leaves one out. The MCP server's `add_resource` takes `like` and `without`.
- 82c2bc5: A form can be given a field it does not ask for, and what a record shows can be chosen:
  `given` and `details` under a resource's `layout`.

  A message belongs to a thread, and the screen that writes one knows which. The generated
  form drew a control for the thread's id all the same.

  ```json
  {
    "schema": "schemas/message.json",
    "layout": {
      "given": ["threadId"],
      "details": ["body", "author", "sentAt"]
    }
  }
  ```

  - `given` is top-level fields a client writes. The form draws no control for one. It takes
    their values as a required prop, `<MessageForm given={{ threadId }} onSubmit={save} />`,
    typed from the schema, and checks and sends them with what is typed. What the schema or
    the server says of one is the form's own error, under the field's label. It works with
    every `state` and every `ui`.
  - The resource's list page has no value to give, so it has no New button and no Import, and
    the run says so. Edit stays, with the record's own values.
  - A given value is sent as it was given, a group that holds only `false` too. An edit
    neither removes a field the schema names from the record nor adds one the record did
    not have. Two things are the schema's and stay so. A missing field it states a default
    for is saved with that default, as one left out of any request is. And a group is read
    by the fields it names: a key beyond them, which only a Zod `looseObject` keeps, is
    not sent back by an edit, in a given group as in a drawn one.
  - `details` is what one record read on its own shows, in order. A field not named is not
    shown. Without it the details are the form's sections, as before.
  - Refused, each with what to write instead: a name that is no top-level field, a given
    field the server fills in, a field in both `given` and a section of `form`, a detail
    with nothing to show as text, and a name twice.

  A resource with neither is written exactly as it was. For whoever writes an adapter:
  `StateAdapterInput` has an optional `given`, and a state adapter that is handed one answers
  with `binding.given`. One that does not know of it writes a form that is given nothing.

- 3d8b4cc: GraphQL, the first step: a project's resources as a GraphQL schema, as text. `graphSchemaOf` and `graphSchemaText` in `@formationjs/server-kit` make the schema document for a project's resources. It reads only: one record, a list with the filters, the sort and the cursor the routes give it, and the record a reference points at. Where a list has a cursor under some sorts and none under others, `next`, `after` and `sort` say which. Nothing serves it yet and nothing is installed for it.

  What GraphQL cannot say is left out and reported as a warning, never approximated: a field whose name is no GraphQL name, a value that may be one of several shapes, a file. A choice is an `enum` only where every option is a GraphQL name, and its plain type otherwise, with the options in its description. A whole number is `Int` only where its stated bounds fit 32 bits. Two resources whose names would meet in the schema are an error (`graphql/name-taken`).

  A list in the FormIR now says where its schema lets an item be null: `nullableItems` on a shape of kind `array`, set by the JSON Schema reader, which a Zod module is read through too (`z.array(z.string().nullable())`). Nothing generated before this changes for it. The GraphQL schema reads it, so that such a list is `[String]` and every other is `[String!]`.

  `formation.config.json` has a new key under `server`: `"graphql"`. It takes `"none"`, which is what leaving it out means, and a project that says it is written exactly the files it was. `"graph"` and `"subgraph"` are named in the registry as planned and are refused until they are built.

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

- 1db256a: A list can be followed: `"follow": true` on a resource entry.

  ```json
  { "schema": "schemas/message.json", "follow": true }
  ```

  The list's own address then also answers `Accept: text/event-stream`: the records it has,
  then each new one, on a connection that stays open. A new one is sent within about two
  seconds. Where the list keeps no record from anybody who may list it, one that the same
  process stored is usually sent within about a tenth of a second.
  `client.follow(query, onEvent, signal)` reads it with `fetch`. Every batch is read from the
  repository for the caller as they are at that moment, with `access` and `records` asked
  again, and is put on record first where reads are. Who is calling and `access` are asked
  once more when the batch has come, before it is put on record or sent: its statement waits
  for as long as the process is busy, and a token can run out in that time. A caller who may
  no longer by then is closed on with none of it sent. The three TypeScript frameworks send the
  same bytes. The OpenAPI document describes it.

  It sends new records only. It does not say that a record was changed or deleted, or that one
  stopped being the caller's. A write that takes more than 30 seconds to become visible can be
  missed, and a record can be sent again after a reconnect. It needs a required `createdAt`
  the server fills, as a date and time. A Rust API follows by turns (another note says how).
  With no `follow` a resource is written byte for byte as it was.

  Every repository of a followed resource has a new member, `follow`. One written by hand
  does not compile without it.

  Every followed list is asked for again every two seconds: its turn. What a write does besides
  depends on the list's `records`.

  - No record is kept from anybody (no `records`, or a `read` of `"all"`): a create ends the
    wait of the streams in its own process, and tells them only that there was one. Each then
    asks for itself, at most ten times a second.
  - Some are (a `read` that names a field): the list keeps to its turn, and a write makes
    nobody look. Nothing that would end a wait is generated for it. One write or a few move
    nothing: what a caller is sent, and when, is the same.
  - Some are, and the entry says `"wake": "shows-writes"` beside `"follow": true`: the list is
    woken like the first. A caller who is not given the record is sent nothing for it, and the
    records they are sent are the same ones. When their own next record comes can differ, by at
    most a tenth of a second and what two looks take: finding out who is calling, the wait for a
    place, and the statement. So somebody who follows the list can measure that something was
    written, and about when. Never what it was, by whom or for whom. Every `sync` says so
    (`resource/follow-shows-writes`).

  ```json
  { "schema": "schemas/alert.json", "follow": true, "wake": "shows-writes" }
  ```

  `"wake": "never"` holds a list of the first kind to its turn. `"wake"` is one of the two
  words, beside `"follow": true`, or it is left out: anything else is refused when the config
  is read (`project/config-invalid`). Several processes change none of it: a wake is within one
  process. All the followed lists of a process share four statements at a time, and a turn that
  waits goes before a look that waits. A turn can still wait for a statement already under way,
  as under any load on the database.

  A connection remembers each record it sent until that is 30 seconds old, up to 10,000 of
  them, and a process remembers at most 200,000 between all the connections of all its
  followed lists, and up to 400 more for each connection. One that finds no room left is still
  sent a page or two and then rests for half a minute, as one does at 10,000, and misses
  nothing for it. Where there is no room, a connection is sent a few hundred closely stamped
  records and then rests half a minute, again and again until it has read what there is: 150
  readers who opened a list of 8,000 such records together took up to a minute and a half,
  where one alone took under a second. New records come after those. Followers with no name
  share at most half of the room, so they cannot take what signed-in followers are given.
  Signed-in followers can still fill it between them, since a caller may have six connections
  to a list that remember 10,000 each. A share for each caller would be the next step where a
  deployment needs one, and is not built. Without that bound, followers who need no sign-in
  and one large import took a service past its memory: 200 followers of one list and 10,000
  records made at once held 241 MiB of heap, and 482 MiB with two such lists, where Node stops
  at 268 MiB in the 512 MiB a created project's container is given. With it they hold 45 MiB
  and 70 MiB, and each further list with 200 followers up to 24 MiB more. `following.room`, in
  the last argument of `createApp`, shares out another number. It is told whether a connection
  is somebody's, and one that does not read that keeps no half from followers with no name. A
  stream ends after a quarter of an hour whether or not anybody reads it, and holds nothing
  after that.

  What no list is closed against is load. Where 200 records or more come within about half a
  minute, whoever is given them reads them a page of 200 after another, again each turn, through
  the same four statements. The turns of other followers can then come later by the time that
  takes: 40 milliseconds with 12 followers, and seconds with 198, measured with a file of 1,000
  records. So a large import can show to somebody who is not given it, in when their turns come.
  The README says the rest.

  A process that stops waits for its streams and then cuts them. To close them in order,
  `createApp` takes a last argument, `following`, with a signal (`leaving`), where a list is
  followed. A project's `src/server.ts` is written once, when nothing is followed yet, so a new
  project adds the lines as an existing one does, and `sync` gives them until they are there
  (`project/follow-unclosed`):

  ```ts
  const leaving = new AbortController(); // above the call of createApp

  createApp(postgresRepositories(database.client), INFO, identify, undefined, {
    leaving: leaving.signal,
  });

  leaving.abort(); // first in `stop`
  ```

  `client.follow` ends as `cut` when it has read nothing for 20 seconds. The service writes
  something every two while its process keeps up, so that is a connection whose other end is
  gone and nobody said so. With many streams and slow statements a turn comes round every
  streams times statement time over four, which has to stay well under 20 seconds. A client
  can be given its own `wait`, for a test.

  The `vite.config.ts` of a new full-stack project cuts an answer off when the service stops in
  the middle of it. Vite leaves the browser waiting. An existing project gets it with
  `formation upgrade`, or by copying `configure` under `server.proxy["/api"]`.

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

- cb44b84: A resource can say which of its records a caller is given, and not only who may ask.

  `access` knows a caller and an operation and nothing of the record, so "only its author"
  and "the members of its thread" could not be written. Two things are new for that, read
  and held against the schemas at `formation sync` and kept by what is generated for a
  TypeScript API (Hono, Express, Fastify), in memory and in Postgres.

  A keyword for a schema: `"x-formation-caller": "creator"` on a field says the server writes
  into it who created the record. The field is one of the record's own, required, read-only
  and plain text (`"type": "string", "readOnly": true`; `z.string().readonly()` with
  `.meta({ "x-formation-caller": "creator" })` in Zod), in a project that identifies its
  callers, on a resource whose `create` is not open to `"anyone"`. Anything else is refused
  (`resource/caller-unusable`), and any other word in the keyword is refused as an unusable
  keyword is.

  A key for a resource's entry in `formation.config.json`, beside `access`:

  ```json
  {
    "schema": "schemas/message.json",
    "access": { "read": "signed-in", "write": "signed-in" },
    "records": { "read": "threadId", "write": "author" }
  }
  ```

  `read` is which records a caller sees, and `write` which they may change (`update` and
  `delete` apart, where they differ). Each is `"all"`, or the name of one field of the
  record: one the server fills with who created it, a required list of text that names the
  callers it is for, or, for `read` only and one step only, a field a client writes that
  points at another record (`x-formation-references`), which gives the record to whoever is
  given that one.
  `records` only narrows what `access` opens. A caller is known by their subject and nothing
  else.

  What a service generated with it answers:

  - A record that is not a caller's to read is a record there is not. It is in no list, on
    no page after a cursor, in no total and in no CSV, whatever the list is narrowed or
    ordered by, and a read, a replace, a revise and a delete of it are the `404` of a key
    nobody has, in the same words and whatever `If-Match` they carry. Never a `403`.
  - A write that names such a record, in a field that points at one, is the `422` of a write
    that names nothing, one record at a time or in a file. A replace or a revise that leaves
    such a field as the record has it is not asked about it again: a caller who has lost
    sight of what a record of theirs points at can still change the rest of it.
  - A record a caller is given and may not change is a `403`, or the `404` where `access`
    would not have let them read it.
  - A create writes its caller into the field marked for it, whatever the body says, and
    puts them in the list `read` names where the body did not (a `422` at that field if
    that is more than the list may hold).
  - A replace or a revise that would take its writer out of the list `read` names, or point
    a record whose `read` goes through another at a different one, is a `422` at that field.
  - A caller whose subject storage would not hand back as it is (empty, over 512
    characters, with U+0000 or half a surrogate pair in it, or beginning with U+FEFF, which
    the embedded Postgres reads as the mark of a byte order and leaves out) is a `403`
    wherever a rule would look for them.

  How it is kept. A repository method that reads or writes a record takes the caller's
  subject first, and the repository of a resource with a rule has no `update`: every write
  is a `revise`, which is shown the record as it is held. Where a rule says whose a record
  is to delete, `remove` takes `parting` as a required argument, and `removed` carries the
  `leave` that `parting` answered with (`<Name>Leave`, a type only the handlers make a
  value of). A repository of a project's own whose remove answers `removed` and never
  asked has nothing to answer with, and does not compile; one that calls `parting` passes
  on `parted.leave`. That is all the compiler holds: asking about the record as it is
  held, before anything is deleted, deleting only the version shown, deleting nothing
  where the answer is anything but `removed`, and answering with the leave given for that
  record remain the repository's to get right. In Postgres the rule is a clause
  of every statement over the resource's rows, the count and the writes included, with the
  subject in a parameter of its own; in memory it is the same test, and a field that names
  a record not every caller is given asks the repository that holds that record
  (`seen`, wired by the app module). The app module publishes the rules as the config spells
  them (`records`), the OpenAPI document says of a `404` that it is one answer for a record
  that is not the caller's and one there is not, and the generated client can reply
  `forbidden` from each method that has to know who is calling: every method where `read`
  is not `"all"`, and otherwise a create that signs its caller, a create or an update
  where a field a client writes points at a hidden record, and an update or a delete with
  a rule of its own (so not a list or a read under `"read": "all"`). A resource with no `records`,
  or with `"all"` said for each, and no field marked for the caller is generated as it was,
  byte for byte; a project's `src/app.ts` gains the `records` export, empty.

  A created project's tests hold it, for every resource with a rule that a record can be
  created in through the API: two callers and a record that is one's, with each answer the
  other gets held equal to the answer for a record that does not exist; and where an update
  and a delete go by different rules, a caller who passes one of the two, where one can be
  found, held to exactly that one. A resource with a rule that is only listed and read, or
  that publishes no example, is asked nothing, and the run counts it as skipped, naming it
  under `vitest run --reporter verbose`: green tests say nothing of its records. A resource
  keyed by a field its client writes is asked less, and skipped by name the same way: its
  example is one record, so the two cases that make several are left out (the two rules
  told apart, and who a record says made it). They are in `test/app.test.ts`, which `sync` does not
  rewrite: a project created earlier gets the rules kept and not these tests of them, until
  that file is brought up to a newly created project's.

  What stops a sync, each with `project/records-unusable` at the rule it is about: `records`
  in a project with no `auth`; `read`, or a rule for a write the resource has, left unsaid;
  a field that is not there, is nested, may be blank or is none of the three kinds; text a
  client sends; a list or a reference that is read-only (no request fills it); a list whose
  items' own rules would refuse some caller's name; `"all"` in a resource with a field of
  that name a rule could have meant; a write rule that goes through another record; a
  `read` that goes through to records that are everybody's, through two records, or to a
  resource whose own rule is refused; a rule over an operation open to `"anyone"`, and a
  create or an update open to `"anyone"` where a field a client writes points at hidden
  records (a read-only one does not count: no caller names a record in it); records that
  are not everybody's under a key a client chooses or a whole-number key; a resource that
  points at such records and states no `records` of its own (the sentence offers the field
  as `read` only where the field can be the rule; `access` is held after); and `access` that is wider than the hidden
  records it reaches. Whether a caller is given the record a field points at is asked of
  that record's `records` and never of its `access`, so reading, listing or deleting a
  resource whose `read` goes through another, and creating or updating one whose field
  names a hidden record, have to be open to nobody that reading the other is not open to.
  Where the resource reached has no `read` and no `list` at all, nothing says who may be
  told of one of its records, and that is refused too.

  What it warns of, with the same code: a field that holds the key of a hidden record and
  is not what `read` goes through. Whoever is given the record is shown that key (under
  `"read": "all"`, every caller), and so learns that a record with it is there.

  What it does not do: keep a record a caller is given from showing the keys it holds, of
  records they are not given too; hand out copies from the in-memory repository, which
  gives the record it holds; tell two issuers that vouch for one subject apart; say anything to a
  cache (no `Cache-Control`); hold a hidden record and a missing one to the same time to
  answer; or keep a delete of a record others point at from saying what points (`409`).
  `"api": "axum"` refuses both the key and the keyword, in a sentence, until the Rust output
  keeps them.

  The JSON Schema of `formation.config.json` describes the new key.

  Five more names are refused for a resource (`resource/name-reserved`), since the generated
  modules now mean something by them: `RecordRule`, `ReturnType`, `SEEN`, `TAKEN`, and
  `Reflect`, which a schema with a field named as something every object inherits already
  leaned on.

- aa8e72d: A run refused for a file somebody changed now shows what stands in the way, and says
  where such a change belongs.

  Under each file it names are the lines that differ: a line that begins `-` is
  formation's, one that begins `+` is the project's, and `--force` discards the project's.
  Then one sentence. A file that only draws a screen (a form and its controls, a table, a
  record, a page) is changed by `layout` in the config, by `theme` there for a colour with
  Material UI (with shadcn that is the app's own stylesheet), or by a component of the
  project's own beside it. Every other generated file follows from the schema and the
  config, and is changed there. A file formation has no record of writing is said to be
  that. Where formation's own text for the file has changed as well, the run says that some
  of the lines may be formation's. A terminal shows the first forty lines of each file.
  `formation generate` on a terminal still names the files and no more.

  The `--json` document and an MCP tool's result have the same, whole, in a new field:
  `standing`, as `{ path, diff, belongs, moved }` for each file in `blocked`, where
  `belongs` is `drawn`, `derived` or `unrecorded`. `blocked` is the list of paths it was.
  `formation describe` says what each means.

  Which files only draw a screen is said where each is made: `GeneratedFile` in
  `@formationjs/core` gains an optional `draws`, set on six kinds of file and absent on
  every other. An adapter written outside this repository is not affected, and a file it
  says nothing of is not one of them. No generated file's text changes, and what `--force`
  does, what counts as an edit and what the manifest records are as they were.

- fc723ef: Small things, each met while an app was being designed on formation.

  - **A page is told who is looking.** The `Viewer` a generated `pages.tsx` hands its pages
    has a `subject` beside its roles where somebody is signed in: the name the service knows
    them by, as `/whoami` answers it. An app created before this has to pass it on. Its
    `src/web/session.ts` stops compiling after the next `sync`, at the one place that makes a
    viewer: `{ kind: "signed-in", subject: caller.subject, roles: caller.roles }`.
  - **`npm run dev` outlives a `sync`.** In a new project with a TypeScript API, the
    development start applies pending migrations to the embedded database, whatever it holds,
    and starts again when a file arrives in `migrations/`. It names each file before it
    applies it, since one may delete data, and the watcher no longer clears the terminal
    when it starts again, so the names stay. It never applies one this way with `DATABASE_URL`
    set, and `npm start` never does. A project created earlier keeps its own `package.json`
    and `src/server.ts` until it is upgraded.
  - **"An InvoiceReading".** Diagnostics and generated comments put "an" before a name that
    begins with a vowel letter, and "a" before one said as "you" or "won" (User, Unit, URL).
    `article`, `withArticle` and `startingWithArticle` in
    `@formationjs/core` are the one place that decides it.
  - **A created project's README says what `"records"` is**, where it said there were no rules
    about records. A Rust project's says that it has none.
  - **The header of a generated file says what is so.** It said "This file is yours: edit it
    freely" over files that a run writes again and an edit stops. It says that now, and that
    code of your own goes in a file beside it. A migration, written once, keeps the old words.
    The next run changes the first lines of every generated file.
  - **A root `oneOf` or `anyOf` beside `properties` is reported** (`schema/unsupported-node`, a
    warning). It was left out with nothing said, and still is not generated. So are the
    `properties` and `required` stated beside a nested choice between objects, and a choice
    listed inside one of its alternatives.
  - **Quieter text is quieter under MUI 9.** A form's descriptions, "Not set" on a record and
    "Finding out who you are..." were drawn as dark as the text beside them: MUI 9 passes over
    `color="text.secondary"` on a `Typography`. It is written with `sx` now, which MUI 7
    reads the same.

- 66d3be2: What an app looks like is data in the config: `theme` under `web`.

  Every generated app looked the same, and the only theme was whatever the project wrote
  by hand. `theme` is a small closed set of tokens, each optional:

  ```json
  {
    "web": {
      "ui": "mui",
      "list": "page",
      "app": "src/web/pages.tsx",
      "theme": {
        "mode": "system",
        "primary": "#0b6e4f",
        "secondary": "#c2410c",
        "radius": 10,
        "density": "compact",
        "font": "Inter, system-ui, sans-serif"
      }
    }
  }
  ```

  `formation sync` writes a module that makes Material UI's theme from them, `theme.ts`
  beside the module of pages, and writes it again on every run. Each value is held to its
  rule when the config is read: a colour is `#rgb` or `#rrggbb`, a corner a whole number of
  pixels from 0 to 32, and a font a family as CSS writes one. No font is fetched or bundled.
  An unknown token is refused. The key needs `app`, and is refused for `shadcn`, whose
  colours are the CSS variables of a stylesheet the app owns.

  A colour is the one given on a light page. On a dark one (`dark`, and the dark half of
  `system`) a colour too dark for text to be read in is written as the nearest lighter one
  that reads at 4.5 to 1 on a dialog, and the module says so. The app's page also takes the
  theme's own background under a dark theme, where it was a light grey whatever the theme.

  A project created from `fullstack`, `rust-fullstack` or `rust-fullstack-single` now has
  `"theme": { "mode": "light" }` and an entry (`main.tsx`) that hands the theme to MUI's
  `ThemeProvider`, which draws what it drew before. A project created earlier is unchanged
  until it adds the key. It then edits its own `main.tsx` once: import `ThemeProvider` from
  `@mui/material` and `theme` from `./theme`, and wrap `<CssBaseline />` and `<App />`.

  `formation upgrade` carries the template's new `main.tsx` into such a project and does not
  change its config. Where the entry it wrote imports `./theme` and the config has no
  `theme`, the run now says so, with the line to add: until it is added the app does not
  compile.

## 0.5.1

### Patch Changes

- 558199a: A choice one of whose options is the empty text (`"enum": ["", "v1"]`) is warned about
  when its form is written (`emit/blank-option`). Every kit holds nothing chosen as the
  empty text, so that option, picked, is stored and sent as itself and the control shows
  nothing picked. The form is written as before; the warning says to give the option a value
  of its own if somebody is to choose it.

## 0.5.0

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

## 0.4.0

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

- e1f34b3: `formation schemas <dump.sql>` writes a JSON Schema for each table of a Postgres database that
  exists, ready for `formation add`. It reads a plain-SQL dump of the schema
  (`pg_dump --schema-only`) and nothing else: no database is connected to, and the dump holds no
  rows.

  Each schema holds what the dump states: each column's type, NOT NULL, a default that is a value,
  the checks a schema can say (a length, a bound, an `IN` list, a pattern), enum types, the primary
  key, `COMMENT ON` as a description, and a foreign key to another table of the same run as
  `x-formation-references`. A key or a stamp the database fills is `readOnly`. Everything it could
  not carry is said under a `dump/` code: a check, a default or a type it left out, an `ON DELETE`
  formation does not write, a name formation would store under another. A column whose name
  suggests an email address, a web address, a phone number, a secret or long text is asked about,
  with what to write if the answer is yes. A table with no primary key or a composite one, a
  partition and an inherited table are left out, with the reason. The `formation add` line for
  each schema is printed with the `--key` and `--plural` it needs, a table that points at others
  after them.

  `--out <dir>` (default `schemas`), `--table a,b`, `--dry-run`, `--diff` and `--json` are as on
  the other commands. A schema is written once and is its owner's from then on: one that is there
  already is never replaced without `--force`.

  `@formationjs/core` has the `dump/` diagnostic codes, and `@formationjs/db-postgres` exports
  `snake`, the rule a field's name is stored under as a column.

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

- 3f44c2d: One record can point at another. A field says which resource its value is the key of, with
  `"x-formation-references": "Customer"` on the property in JSON Schema or OpenAPI and the same
  key in a Zod `.meta()`. It is read in a project, where the other resource is known, and held
  there to that resource's key: `resource/reference-unusable` where the project has no such
  resource, the field holds another type, the field is the record's own key or is inside a nested
  value, or the schema was read alone by `formation resource`.

  The column has a foreign key (`on delete restrict`) and an index, and a migration drops foreign
  keys first and adds them last, so tables may point at each other. A create or a write whose
  field names no record is answered 422 at that field (`There is no customer with this key`). A
  delete of a record something still points at is answered 409
  `{ "error": "referenced", "by": { "resource", "field" } }`, which the client's `remove` replies
  as `referenced` and the description states. The in-memory repositories of a project keep the
  same rules, and a Rust service answers as a TypeScript one does. An example whose record has to
  point is published by the app module apart from the rest, as `linked` (`linked()` in Rust), each
  with the records it `needs` first, and a created project's tests make them. The form has no
  picker yet and a list shows the key: that half comes next.

  A key of a schema that starts `x-formation-` and that formation does not have now stops the run
  (`schema/keyword-unknown`), as does one said of something that is not a field or holding what is
  not a name (`schema/keyword-unusable`). Any other `x-` key is passed over as before.

  What changes for code written against the generated output: a TypeScript repository's `update`
  resolves `{ kind: "updated", record } | { kind: "missing" }` where it resolved the record or
  `undefined`, for every resource; a resource that points adds `dangling` to what `create`,
  `update` and `revise` come to, and one that is pointed at adds `referenced` to what `remove`
  does, in both languages. A Rust resource with no reference to or from it is written as it was.

### Patch Changes

- f63dfc9: A run started by the MCP server no longer writes through a link that leads out of the directory
  the server runs in. The folders a run was given were asked about (a tool's `out`, a config's
  `out`, `app` and `migrations`), and the files written beneath them were not: with `src` a folder
  of the project and `src/tasks` in it a symbolic link or a junction, as a checkout can come with,
  `sync_project` wrote the resource's files wherever the link led. Now every file such a run would
  write is asked where it leads before any is read or written, formation's own record included, and
  a run with one that leads out writes nothing and says which (`run/outside`, `usage`), under
  `write: false` too. `generate_form`, `generate_resource`, `create_project`, `add_resource` and
  `sync_project` alike. A run made at a terminal is not confined and writes where a project's own
  links lead, as before.
- 79ac6ee: A third round of edge cases, each found by a reviewer and reproduced or read against the source
  before it was fixed.

  What a run writes and keeps:

  - A dead run's lock is cleared in place, by one run at a time, and is never moved: two runs that
    both found it dead could each take it away and both go on.
  - A file that differs from what would be written only in its line endings is left alone, so a
    checkout with `\r\n` no longer stops `formation upgrade` or is rewritten by every run.
  - `formation upgrade` takes the files it removed off the project's record.
  - An import from a folder whose name starts with a dot is written as a relative path, and not as
    the name of a package.
  - A layer's blocks file saved with a byte order mark is still read as blocks. It was taken for a
    whole README and replaced the base's.
  - `formation adopt` refuses `--db` where no routes are asked for, in place of dropping it without
    a word; refuses `--out` in `.formation`, as a config now is for `out`, `app` and `migrations`
    there; says where a folder further down than `src` is declared in words that are Rust; and reads
    a crate written a key to a line (`serde.features = ["derive"]`).
  - `formation create` holds a Rust project's `--name` to npm's rules only where the project has a
    `package.json` the name goes in.

  What is read from a schema:

  - A union's branches are not chosen by a property whose name no field can have (`"a.b"`): the
    validator written for it threw as its module loaded.
  - A file of one of several types (`z.file().mime([...])`) is read as a file.
  - A union with a word that is the empty text is not read as words beside a list.
  - An outside API's path with a `.` or `..` segment is not one a client is written for; a write
    whose body is not sent as JSON is passed over, and says so; and a list is paged only by
    parameters that are counted, so a `size` of `S`, `M` or `L` is no longer taken for a page size.
  - A pattern with a character outside the basic plane is not read with its two halves apart.
  - An example is not written out past 10,000 characters or 1,000 items, is on its step as the
    validator finds, and holds no text a table cannot.

  What is generated:

  - A field whose column would be the same as a long key's, once both are cut to 63 bytes, keeps
    apart from it.
  - A rename's recipe leaves the text a `CHECK` compares with as it was.
  - A form reads a record's date with no time as that day in the reader's own zone (it opened as the
    day before west of Greenwich), and writes a year below 1000 with four digits.
  - An optional section inside a section of one branch of a union is left out, while blank, in the
    branch that lets it be.
  - With formstand and TanStack Form, what a server or a rule of the union's own says at a union's
    path is shown beside its picker with a branch chosen. It was shown nowhere.
  - The printer looks a name up among a module's own imports, so a reference called `constructor`
    no longer stops it.
  - The warning about an input validator derived with `.omit()` says that a schema wrapped whole
    (`.readonly()`) has none.

## 0.3.0

### Minor Changes

- 607dc6f: `formation adopt` brings formation into an app it did not create. It reads what the app is
  built with, writes a config to match and generates into one folder of its own, changing no
  file that was there. Who may call the routes is asked for (`--auth`) and never assumed.

  `"imports": "js"` (or `"ts"`) under `server` ends relative imports in generated files, for a
  project checked with `"module": "NodeNext"` or run by Node unbuilt.

  The app module of a Fastify project exports `appRoutes`, its routes as a plugin, for an app of
  your own to register.

- 05ea831: A web side for an API that is somebody else's. A `client` asked for with no `api` calls the
  routes the schema's own OpenAPI document describes, and the run writes the client, the forms
  and the pages, and no server. It finds a record's routes by what they answer with, pages by
  the API's own parameters, and says which operations it cannot call and why
  (`schema/no-routes`, `schema/route-passed-over`).
- 47bd65e: `formation upgrade` carries what has changed in a project's template into the project, then
  syncs. A file nobody edited is replaced, one changed on both sides is merged, and one that
  cannot be merged is left as it is with the template's version beside it. A project created
  before this says once which template it came from (`--template`).

### Patch Changes

- e526a69: `formation add <document> --all` adds one resource for every schema in a JSON Schema or
  OpenAPI document that can be one, and says what it passed over and why
  (`project/schema-passed-over`). `--except <names>` leaves schemas out. Entries that are in
  the config already are left as they are, so running it again adds what the document has
  gained. The MCP server's `add_resource` takes the same as `all` and `except`.

  `@formationjs/ingest-json-schema` exports `everySchema` and `readsAsObject`.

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

## 0.2.0

### Minor Changes

- 8dc6c10: A value that is one of some words or a list (`anyOf` of an `enum` and one array, or
  `z.union([z.enum([...]), z.array(...)])`) has a control. It was read as a field with none.
  A form draws it as one picker, with an option for each word and one for the list (named by
  the array's `title`), and the list's rows under it while the list is chosen. What is held
  and sent is the word or the list itself. The validator written for it says what an unpicked
  select says while it is neither, and what the list or the row says once it is a list.

  A resource with such a field stores it as one `jsonb` column and checks it in the API as
  that choice.

  The config's schema names its lists of roles ("Named roles"), so a form generated from it
  has a control for every key.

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
