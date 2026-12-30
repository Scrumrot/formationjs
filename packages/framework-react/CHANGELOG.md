# @formationjs/framework-react

## 0.6.2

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

## 0.6.1

### Patch Changes

- d646591: A project begun with `formation create --resources` has a README that is right for the names its schemas and the project really have.

  The README's examples were changed from the template's task to your resource one rule after another, over the finished text. So a `SubTask` was read at `/sub-sub tasks`, a project called `tasks-api` had `kubectl` commands for `tickets-api`, and a field or a schema's file called `tasks` was renamed. The template's own text is now read once, before any name is in it, and what is put in is not read again. An upgrade writes the same text.

  The page the README gives whole compiles for a resource called `Case`, `Return` or `Class`: it keeps `records` and calls one `record`. The example of a `"layout"` is one `formation sync` accepts: a list, a nested value or a secret is not among the columns, and the state of a record with moves is not in the form.

  **A schema with no `title` is named after its file.** It became a resource called `Generated`, with nothing said. `purchase-order.json` now gives a `PurchaseOrder`, the run says so (`project/resource-named`), and the name is in the config and in the entry the README shows. The file's name is read as a title is: a `Schema` at its end is left off and a `Form` is kept, so `order.schema.json` is an `Order` and `consent-form.json` a `ConsentForm`. A file whose name says nothing either (`2024.json`) is refused, and told to give the schema a `title`. A title that loses letters outside A to Z is said too. `titleOf` in `@formationjs/ingest-json-schema` gives the title a schema is named by: its own, or that of what it refers to.

  Where a schema is refused for its name, its plural or its key, the refusal said to use `--name` or `--key`. `create` has no such flags for one resource, and its `--name` is the package's. It now says what can be done: change the schema, or create without it and `add` it afterwards.

  A flag that takes a list and is given twice keeps both, in every command. `--resources a.json --resources b.json` dropped the first.

  The first of the next steps quotes a directory with a space in it. `--template rust-service --api axum` is taken, as naming a template's one UI kit is, and any other `--api` there is told what to do. The same goes for `--api` and `--auth` with a template of your own that leaves them shut.

  The README of a TypeScript project shows the whole call of `createApp` where it says to pass `managed`: whoever copied it lost `identify` and `leaving`. It no longer calls `test/auth.test.ts` a file of a project created without `--auth oidc`. The comments of the generated module of pages give the path of the app's own first page.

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

## 0.6.0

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

- 9bc999f: A followed list tells a record that changed, to whoever asks. It sent new records only, so an edited message did not reach the other window.

  Where a resource's records carry a required, read-only `updatedAt` that is a date and time, `GET /messages?changes=true` with `Accept: text/event-stream` also sends an event `changed`, with the record as it is by then. In the client that is `client.follow({ changes: true }, onEvent)` and an event whose `kind` is `changed`. A date and time in place of `true` leaves out what the list had before it. Nobody is sent a change who did not ask, so a client written before goes on as it was. A list whose records carry no `updatedAt` is written as it was.

  A change is read as a new record is: for the caller as they are at that moment, by the rule under `"records"`, asked once more when the batch has come, and put on record before it is sent. It comes in a batch of its own, after what is new has been sent. A list that keeps records from somebody keeps to its turn for a change as it does for a new record, so a change that is not a caller's shows them nothing. Where a write wakes a list, an update, a replace and a move wake whoever asked. Several changes between two looks are told once. What a connection remembers of changes counts in the room there was. One that asked costs two statements a turn and not one. If either what is new or what was changed has to rest, neither is read, so a bulk update of more than 10,000 records a caller is given holds their new records for about half a minute.

  **Where the web and the API are deployed apart, deploy the service first.** A service generated before 0.8.0 refuses `changes` with a 422. A page that asks it for changes says that it has stopped checking, and a client's `follow` ends.

  A record that was deleted is still not told, nor one that stopped being the caller's. A field that marks a record as taken back is a change, and is told. A record that became the caller's can come as `changed` without having come before: keep records by key.

  `use<Name>Follow` takes `onChanged`, and asks for changes only where it is given one. The generated page of a followed list counts what somebody else changed beside what is new, "2 new, 1 changed", with the same Refresh. What the page itself changed is not counted. Through the cache a change marks what is held as stale, as a new record does.

  A Rust API (`"api": "axum"`) sends the same bytes at its turns.

  **A repository written by hand for a followed resource with an `updatedAt` has one method more to give**, `changed`, beside `follow`: the records in the order they were last changed in, after a place. It does not compile until it does. The generated ones have it after the next `formation sync`.

  The browser's run of an app (`--tests playwright`) changes a record elsewhere, and looks for the page to say so.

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

## 0.5.0

### Minor Changes

- decbf05: `"data"` under `"web"` in `formation.config.json` is a known key: what the generated pages keep answers in, one cache for a caller. Nothing can be asked for with it yet. The registry names two libraries, `tanstack-query` and `redux-toolkit`, and both are on its roadmap, so a config that names either is refused at `web.data` and nothing is written. A project with no `"data"` is written exactly as it was.

  What is behind the key is built: a module of hooks for each resource (`queries.ts`) that its two pages read and write through, a module beside the pages (`data.tsx`) that holds one cache for whoever is looking, and the pages drawn under it. None of it is reached from a config until a library is let through, and no package is installed.

  A client's adapter can now name the update's second method (`revised`), so that whatever has to know every method that writes can.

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

- acff0ec: A project whose `web` section names an `app` gets a second module beside it,
  `resource-map.tsx`: what the app is made of, for a screen that is no resource's own page.

  `resources[name]` holds each resource's title and path, key, client maker, form, details,
  pages, the fields its form is `given`, what it points at and whether it can be followed,
  each typed as the resource's own files type it. `givenExactly(...fields)` names the
  resources whose form is given those fields and no others. `Create` is a resource's form
  with the save, the server's errors and the emptying done (not of what somebody typed since), and `DetailsOf` draws a record of
  any resource from the pair `Create` answers with. A schema added to the config is in the
  map after the next sync, with nothing written by hand.

  It is a new file. `pages.tsx` does not import it and is written as it was.

### Patch Changes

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

## 0.4.1

### Patch Changes

- 05eb927: Faults in generated clients, pages and servers.

  - A resource that only deletes, pointed at by another, got a client that did not compile.
  - A label that is an optional field did not compile under `exactOptionalPropertyTypes`,
    which every template sets. A label that is empty, or only spaces, shows the key.
  - A pointing field with `format: "password"` is not asked about by the pages.
  - `AuditEntry` in `app.ts` has `created`, as the handlers write it.
  - Two resources whose names meet in the API's description (`Order` beside `OrderRow`, both
    filing `OrderRowIssue`) are refused at sync in TypeScript projects too, naming both. One
    overwrote the other. This is a new refusal: rename one of the two.
  - The client's CSV helpers: a file with LF line ends was counted as -1 rows, an empty
    `X-Total-Count` was read as 0, and `text/csvx` was taken for CSV.
  - A list is answered as CSV where `Accept` names `text/csv` and does not weigh JSON more.
    `application/json, text/csv;q=0.1` was answered CSV and is now answered JSON, in both
    languages. A comma inside a quoted parameter no longer ends its entry.
  - The memory repository stores a file of records whole or not at all, where the app's own
    code throws for one row.
  - `If-Match` with many tags works the record's version out once.

- Updated dependencies [558199a]
  - @formationjs/core@0.5.1

## 0.4.0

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

- 6e372b3: A list is narrowed to the records whose text contains some. `GET /<plural>?<field>.contains=<text>`
  is offered for each of the client's own top-level fields of text, in schema order: not a
  choice, a date, a uuid or a secret, and not where a parameter the list already reads has
  that name. The letters A to Z match in either case and nothing else is folded or
  normalised, so the same records are found in memory and on Postgres, from TypeScript and
  from Rust; the asked text has to appear in the field's text as a run of its code points,
  and `%`, `_`, `\` and a quote are themselves. A record that holds nothing in the field is
  never found, empty text finds every record that holds some, and it narrows with the
  filters and ranges beside it. One given twice, one of a field that has none, one with a
  NUL in it, and text past 200 characters (`Must be at most 200 characters`) are answered 422.

  On Postgres it is `strpos` over `translate`, never `like`, `ilike` or `lower()`, and it
  reads every row the other filters leave: no index is made for it. `/openapi.json`
  describes each, the client's filter takes `"<field>.contains"` as it takes the ends of a
  range, a CSV of the list is narrowed the same way, and the list page's box of text asks
  for what a field contains where it asked for its exact value (a uuid's box still asks for
  the exact value).

### Patch Changes

- Updated dependencies [3eeb3ef]
  - @formationjs/core@0.5.0

## 0.3.0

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

- 282c6c6: A save no longer undoes somebody else's. Every answer that is one record carries its version as
  an `ETag`, and a `PUT`, `PATCH` or `DELETE` sent with it as `If-Match` writes only over that
  version: 412 `{ "error": "changed" }` where the record was written to since. The version is a
  tag made of the record as answered and is stored nowhere, so no table gains a column. The
  generated client hands it over beside the record (`reply.version`) and takes it back as the last
  argument of `update`, `revise` and `remove`, which can now reply `changed`. A generated list page
  reads the record as its form opens and sends that version with the save. In TypeScript and in
  Rust, which answer alike. A write that names no version goes over whatever is there, as before.

  What changes for code written against the generated output: a repository's `remove` returns
  `{ kind: "removed" | "missing" | ... }` where it returned a boolean, and takes an optional
  function that is asked first (Rust gains `remove_if` beside `remove`); the handlers' `update`,
  `revise` and `remove` take the `If-Match` they were sent before `arrived`; `update` and `remove`
  on the client can reply `conflict` and `changed`, which an exhaustive `switch` has to handle;
  and `BigInt`, `TextEncoder`, `ATTEMPTS` and `CHANGED` are no longer names a resource can have.
  What serves a full-stack app hands `If-Match` on to the service by default.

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

- Updated dependencies [f63dfc9]
- Updated dependencies [d98be49]
- Updated dependencies [79ac6ee]
- Updated dependencies [e1f34b3]
- Updated dependencies [d090ff2]
- Updated dependencies [171e99a]
- Updated dependencies [3f44c2d]
  - @formationjs/core@0.4.0

## 0.2.0

### Minor Changes

- 05ea831: A web side for an API that is somebody else's. A `client` asked for with no `api` calls the
  routes the schema's own OpenAPI document describes, and the run writes the client, the forms
  and the pages, and no server. It finds a record's routes by what they answer with, pages by
  the API's own parameters, and says which operations it cannot call and why
  (`schema/no-routes`, `schema/route-passed-over`).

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

## 0.1.1

### Patch Changes

- Updated dependencies [8dc6c10]
  - @formationjs/core@0.2.0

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
