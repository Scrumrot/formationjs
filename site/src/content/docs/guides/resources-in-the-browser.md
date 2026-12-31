---
title: Resources in the browser
description: The form, the table, the list page and the page for one record that formation writes for a resource, and how to use them in a React app.
sidebar:
  order: 3.5
---

[Resources](/formationjs/guides/resources/) wrote a
[resource](/formationjs/reference/glossary/#resource)'s server side: one kind of record,
its routes, and a typed client that calls them. This page is what a browser draws for it:
a form, a table, a list page and a page for one record, as React components.

They need a React app to go in. A project made from the `fullstack` template is one, and
there `npx formation sync` writes all of this for every resource and mounts it for you
([Projects](/formationjs/guides/projects/)). The rest of this page says what the files do,
and how to use them in an app of your own.

## Writing them

Three more flags write what a browser draws, into the resource's folder:

```bash
npx formation resource schemas/customer.json --api hono --db postgres --client fetch --openapi \
  --state zustand --ui mui --list page
```

```text
Generated Customer (Hono + Postgres + fetch client + Zustand + MUI 9 form + MUI 9 page)
...
  wrote  src/server/customers/CustomerListTable.tsx
  wrote  src/server/customers/CustomerListPage.tsx
  wrote  src/server/customers/useCustomerListPage.ts
  wrote  src/server/customers/CustomerDetails.tsx
  wrote  src/server/customers/CustomerDetailsPage.tsx
  wrote  src/server/customers/useCustomerDetailsPage.ts
  wrote  src/server/customers/CustomerForm/schema.ts
  wrote  src/server/customers/CustomerForm/store.ts
  wrote  src/server/customers/CustomerForm/controls.tsx
  wrote  src/server/customers/CustomerForm/CustomerForm.tsx
  wrote  src/server/customers/CustomerForm/index.ts
```

The server's files that an earlier run wrote are counted under the list, as `same`.
`--verbose` lists them (from 0.8.0).

Give the command every flag the first run had, and add the new ones. A flag left out takes
its part out of what the folder exports. Without `--db postgres`, for one, `index.ts` is
written again with no Postgres repository in it.

- **`--state`** is what holds a form's values: `zustand`, `formstand`, `react-hook-form` or
  `tanstack-form`. It needs `--ui`.
- **`--ui`** is what draws: `mui`, `mui@7`, `mui@9` or `shadcn`.
- **`--list`** is `table`, for a table of the records, or `page`, for that table and the
  pages around it. It needs `--ui` and `--client`.

The files import React and the two libraries you chose, and
[Forms](/formationjs/guides/forms/) says what to install for each. `formation resource`
writes these files and nothing around them: the React app that mounts them is yours.

## The form

`--state` and `--ui` write `<Name>Form/`, the same files as
[`formation generate`](/formationjs/guides/forms/), with two differences:

- It has no control for a field the server owns, such as a key the routes make or a
  `readOnly` timestamp. The routes would refuse the value.
- Its validator is the routes' own, from `model.ts`, so the form and the routes cannot
  come to disagree about what is acceptable.

Wiring it to the client is three lines. What the server found wrong goes beside its field:

```tsx
import { createCustomerClient } from "./server/customers/client";
import { CustomerForm } from "./server/customers/CustomerForm";

const customers = createCustomerClient({ url: "/customers" });

<CustomerForm
  onSubmit={async (data) => {
    const reply = await customers.create(data);

    if (reply.kind === "invalid") return reply.issues;
  }}
/>;
```

Import the form from its own folder and the client from `client.ts`, and not from the
resource's `index.ts`. That file also exports the handlers and the repository, which a
browser should not be sent.

The same form edits. Open it on a record the client returned, and send what it submits to
`update`:

```tsx
import type { CustomerWire } from "./server/customers/client";
import { CustomerForm, customerValuesFrom, useCustomerForm } from "./server/customers/CustomerForm";

const form = useCustomerForm();
const edit = (customer: CustomerWire) => form.reset(customerValuesFrom(customer));

<CustomerForm
  submitLabel="Save"
  onSubmit={async (data) => {
    const reply = await customers.update(id, data, version);

    if (reply.kind === "invalid") return reply.issues;
  }}
/>;
```

`version` is what the reply that carried the record carried beside it. Handed to `update`,
it keeps the save from undoing somebody else's: the reply is `changed` where the record
has been written to since, and nothing was saved
([Resources](/formationjs/guides/resources/#a-save-that-does-not-undo-somebody-elses)).

## The table

`--list table` writes `<Name>ListTable.tsx`, a table of the rows it is handed. It takes
`--ui` and no `--state`.

```tsx
<CustomerListTable
  rows={page.items}
  onEdit={mayEdit ? (customer) => open(customer.id) : undefined}
  onRemove={mayRemove ? (customer) => remove(customer.id) : undefined}
/>
```

- **It does not fetch.** It is handed its rows. Loading them, paging them and putting them
  in order are its caller's.
- **Columns** are the schema's fields, the server's own among them. A choice shows its
  label, true or false shows Yes or No, and a date is written in the reader's locale.
- **No column** for a field one line of text cannot show: a list, a map, a union, a file,
  a group that may be absent. Nor for a password. The run says which were left out.
- **No column for a generated primary key** (from 0.8.2). A UUID key the service generates
  (`readOnly`, `"format": "uuid"`) has no column where nobody chose the columns and the
  record has another field to show. The row is still keyed by it, and the record's own
  page still shows it. To have the column, name the key in
  [`layout.list`](/formationjs/guides/projects/#layout-where-a-resources-fields-go).
- **Buttons** are drawn only where the table is handed something to call. Leave `onEdit`
  or `onRemove` out and there is no button to find. Hiding a button is not what stops a
  caller: the routes' rules are.
- **A heading sorts** where the routes sort by that column's field and the table is handed
  `onSort`. The table puts nothing in order itself. It calls `onSort` with the field's
  name, and its caller asks for the rows again.

## The list page

`--list page` writes that table and the page around it (`<Name>ListPage.tsx`, and
`use<Name>ListPage.ts` for what the page holds and does), and `<Name>Details.tsx`, which
draws one record.

```tsx
// Once, outside the component: a new client is a reason to load the list again.
const customers = createCustomerClient({ url: "/customers" });

<CustomerListPage client={customers} may={{ remove: user.isAdmin }} />;
```

What the page does:

- **It loads its own rows**, 25 at a time unless `pageSize` says, with Previous and Next.
  It pages by `offset`, and not by a cursor.
- **It narrows the list.** Over the table is a control for each field the routes filter by
  that a person would type or pick: a box for short text or a whole number, and a menu for
  a choice and for true or false. Nothing is asked while they change. Apply, or Enter,
  asks for the list as they stand, and Clear empties them.
- **A box of text finds what contains it.** `milk` typed into Title finds the titles with
  milk in them, and not only a title that is exactly `milk`.
- **A long text field has a contains filter** (from 0.8.2). A field of several lines
  (`"format": "multiline"`, or long enough for a paragraph) has a box where the routes take
  `<field>.contains`, and the box asks for that and never for the whole text. Before 0.8.2
  it had no filter. A password has none.
- **A field that points at another record is picked by that record's name** (from 0.8.0, in
  a project), with the same [combobox as the form's](#a-record-that-points-at-another).
  Pick a thread over the messages, and Apply shows that thread's. Where it cannot be
  picked, a key that is a uuid has no control, since it is nothing a person types, and one
  that is text or a number has a box for exactly that key. That is so where the other list
  is refused, and past 200 records where the label is not text. A uuid that points at
  nothing has no control either. Where a search fails while the page is open, the combobox
  takes a key typed or pasted. From 0.8.1 text there that is no uuid is said beside the
  box, "Must be a uuid", and is not sent.
- **It narrows to a range.** There is a "from" and a "to" for each field the routes take a
  range of. A number is typed. A day is picked from the browser's own date input, and so
  is a point in time, as the day of whoever is looking.
- **Filters stay on one row** (from 0.8.2). A field's filter counts as one box and a range
  as two. The first four boxes' worth stay over the table with Apply and Clear. The rest
  are behind a third button, "More filters", which shows them under the row and hides them
  again ("Fewer filters", with `aria-expanded`). Hidden filters still apply, and the button
  counts the ones that hold a value: "More filters (2)". If Apply is refused for a hidden
  filter, they are shown, so that its error can be read. A list with no more than four
  boxes' worth has no such button.
- **A heading sorts.** The heading of a column the routes sort by is a button. One press
  sorts from the smallest, a second from the largest, and a third puts the list back in
  its own order.
- **View opens a row's record** in a dialog, drawn by `<Name>Details.tsx`. Hand the page
  `onView` and View calls that instead, to go to a page of your own.
- **New and Edit open the form in a dialog.** A save the routes find invalid shows each
  message beside its field. Without `--state` there is no form to open, so the page lists
  and removes, and the run says which buttons that left out.
- **Edit does not undo somebody else's save.** The page asks for the record as the form
  opens, and sends that version with the save. If somebody else saved first, the form says
  so and nothing is written.
- **Remove asks first.** A delete is not held to a version: it removes the record as it is
  then.
- **Export** saves the list as a CSV file, narrowed and sorted as it is on the page. Where
  the file holds fewer records than the list has, the page says so.
- **Import** is beside Export, where the page can create. It sends the file picked as it
  is, and a file past 5 MiB not at all. It says how many records were stored, or that none
  was, with each issue by its row and column. Once stored, the list is read again from its
  start. [Resources](/formationjs/guides/resources/#a-file-of-records-taken-in) says what
  a file may hold.
- **Every reply the client can give has a sentence**: gone since the list was loaded, too
  large, unreachable. In a project that signs people in there is one for not signed in
  and one for not permitted as well.
- **Where the list is followed, it says what is new** (from 0.8.0):
  [A list that is followed](#a-list-that-is-followed).

`may` says which buttons are drawn: `create`, `edit` and `remove`, each allowed unless it
says `false`. It is what the page is told about the person looking. It is not access
control: the routes' rules are, and somebody they refuse is told so on the page whatever
`may` said.

In a project that signs people in, you do not work `may` out yourself. The generated
`src/web/pages.tsx` tells each page which buttons the viewer may be offered, from the
project's rules. From 0.7.0, where
[`records`](/formationjs/reference/glossary/#records) says whose a record is to change,
Edit and Remove are offered only on the viewer's own records
([Signing in](/formationjs/guides/signing-in/#whose-record-it-is)).

What the page does and what it looks like are two files. `use<Name>ListPage.ts` has no
markup and names no UI library. `<Name>ListPage.tsx` is one call to it, and then markup.

## A page for one record

Where the resource can be read one at a time, `--list page` also writes
`<Name>DetailsPage.tsx` and `use<Name>DetailsPage.ts`: a page for one record by its key,
for an app that gives each record an address.

```tsx
<CustomerDetailsPage client={customers} id={key} back={link} />
```

It is handed the key as the address holds it, asks the client's `read` for the record, and
draws it with `<Name>Details`. A key no record has is answered with a sentence and a
button to ask again. It imports no router: `back` is a link's `href` and `onClick`, from
whatever routes your app. A project's web app has this page at `/customers/<key>`.

### Moving a record's state

From 0.8.0, where the record has a
[state with moves](/formationjs/guides/schemas/#a-field-that-is-a-records-state), this page
makes them. Under the record is a group named "Move to", with a button for each word the
schema lets come next: Approved and Rejected for an expense that is submitted. At a word
nothing follows, there is no group.

- **A press sends one `PATCH` of that one field,** with the version the page read. Every
  button is disabled until the answer comes.
- **What came of it is said under the record,** and to a screen reader: "The expense is now
  Submitted.", or for a `403`, "You are not permitted to make this move." Where somebody
  else changed the record first, nothing is written and the page reads it again.
- **The page draws the buttons, and not the form.** The form has no control for the state.
  It takes it in its `given` prop, as
  [a form that is given a value](/formationjs/guides/forms/#a-form-that-is-given-a-value)
  does. So a save is never a move, and a screen of your own that draws the form has to pass
  `given`.
- **`may`** is `{ edit, move: (to) => boolean }` on this page, and says which buttons are
  drawn. A project fills it in from its rules. The routes decide.

A button asks for no confirmation and takes no note. A row of the list has none, and
several records are not moved at once.

### A field that is a union

From 0.8.2 this page shows a union field (`oneOf`). The form could already fill one in,
and `<Name>Details` left it out.

- **A discriminated union** (`oneOf` with a `discriminator`, `z.discriminatedUnion`) is
  shown under the field's name: which variant the value is, in the words of the form's
  picker, then that variant's fields.
- **A word or a list** shows the word beside the field's name, or the list under it.
- **A list of either** is shown item by item.

A union that is absent or null is "Not set", or is left out under
`"detailsBlank": "hide"`. A union with nothing to tell its variants apart has no picker in
the form, and is still left out of the page. A table has no column for a union. The next
`sync` writes `<Name>Details.tsx` again, so a view of the field that you wrote beside the
component now shows it twice.

### Related records under a record

From 0.8.2, in a project, a record's page can list the records whose foreign key points at
it: the replies to a notice, the purchases from a supplier. Say which in the resource's
[`layout`](/formationjs/reference/configuration/#layout), with `under`:

```json
{
  "schema": "schemas/notice.json",
  "layout": { "under": [{ "list": "replies", "by": "noticeId" }] }
}
```

`list` is the other resource, by its path. `by` is the foreign key field of its records
(`x-formation-references`) that holds this record's key. The page of one notice then has
the replies' own list page under the notice, filtered to that notice.

- **Its filters narrow the list further and never widen it.** `noticeId` has no filter and
  no column there.
- **Export and a followed list are held to the same records.**
- **New makes a record that points at this one.** A form that is
  [given](/formationjs/guides/forms/#a-form-that-is-given-a-value) the foreign key gets it
  from the page. A form that asks for it opens with it filled in. A form that is given any
  other field has no New here, since the page does not know that value.
- **There is no Import.** Each row of a file names its own parent.
- **Access control is the routes'.** The list is drawn for whoever `access` lets list the
  replies, and for nobody else.

It needs `app` under `web`. On a screen of your own, hand the list page the record:
`<ReplyListPage client={replies} under={{ noticeId }} />`. An entry is refused with
`project/config-invalid` where `list` is not a resource that can be listed, where `by` is
not a foreign key to this resource that the list can be filtered by, and where this
resource has no page for one record.

### A stream under a record

With `"as": "stream"` (from 0.8.2) the related records are drawn as a live feed: the
messages of a room, the comments on a ticket.

```json
{
  "schema": "schemas/room.json",
  "layout": { "under": [{ "list": "messages", "by": "roomId", "as": "stream" }] }
}
```

The other resource needs
[`"follow": true`](/formationjs/guides/resources/#a-list-that-is-followed): the stream
reads it over server-sent events (SSE). An entry that asks for a stream without it is
refused.

- **Oldest first, newest at the bottom,** in a box that scrolls. It starts with the newest
  twenty, and a button over the box loads the ones before them.
- **A new record appears as it is stored,** whoever stored it, with nothing to press. A
  reader at the end stays at the end. A reader who has scrolled up is left where they are.
- **A changed record is updated in place,** where its schema has an `updatedAt`.
- **Each record shows who made it and when:** the field with
  `"x-formation-caller": "creator"`, and "You" for the viewer. Then comes its first plain
  text field, with no label, and its other fields by name. Empty fields are left out.
  `details` on the other resource chooses the fields and their order.
- **The form is under the box, always open.** What is sent is in the stream at once, and
  the form is empty again with the focus left in it.
- **It says when it cannot follow:** signed out, or the service unreachable.

There is no table there, and no filter, Export, Edit or Remove: the page of all the
messages has those. A deleted record stays in the stream until the page is opened again.
On a screen of your own it is
`<MessageStream client={client} under={{ roomId }} me={subject} />`, and its logic is the
hook `useMessageStream`.

## A record that points at another

This needs a project, where one resource's field can hold the key of another's record
([Resources](/formationjs/guides/resources/#one-record-that-points-at-another)). In the
project's web app, from 0.5.0, the record pointed at is shown by its name and not by its
key.

- **A record's name is its label.** That is the resource's `label` in
  `formation.config.json`: a top-level field of text or a number. Left out, it is the
  first of `name`, `title`, `label` and `displayName` that is required text. With none of
  those, the key is shown.
- **A list and a record's page** show the label, linked to that record's own page.
  `src/web/pages.tsx`, the generated module that lists the pages, hands each page the
  clients of the resources its records point at.
- **The field is labelled by the record** (from 0.8.2). A foreign key field with no
  `title` in its schema drops the `Id`: `roomId` is "Room" in the form, the filter and the
  column heading, where it was "Room Id". A `title` is kept as written.
- **The form picks the record from a list**, from 0.6.0, so nobody has to know a key. The
  control is a combobox: a box that shows the label of the record held, and drops a list
  that narrows as somebody types.

How the picker finds records depends on how many there are:

- **Up to 200 records**, it narrows all of them in the browser, by the rule
  `.contains` has on the server.
- **Past 200, where the label is text**, it asks the server (`<label>.contains`) once
  typing has stood for 250 ms, 20 records at a time. Where it shows only some it says so:
  "Showing 20 of 134. Type to narrow it."
- **Past 200, where the label is a number or a choice, or there is no label**, the person
  types the key. The server can search only a label that is text.

Either way the records come in the order of their labels. It is the ARIA combobox pattern:
Down and Up move, Enter picks, and Escape goes back to what was held. What is said of the
list is also said to a screen reader, in a polite live region.

A page that is refused the other resource's list, or is handed no client for it, shows
keys and takes a typed key. Nothing is said about it to the person looking.

## A list that is followed

This needs a project, and 0.7.0. A [followed](/formationjs/reference/glossary/#follow) list
is sent live: each new record as it is made and, from 0.8.0, each one that changes.
[Resources](/formationjs/guides/resources/#a-list-that-is-followed) says how to turn it
on and what it costs.

**The generated list page says what is new** (from 0.8.0). A line over the table reads
"2 new", or "2 new, 1 changed" where the records carry an `updatedAt`. Refresh, beside it,
asks for the list again, with the same filters, order and place. Nothing is put among the
rows by itself, so no row moves under somebody's pointer. What was made on the page itself
is not counted. From 0.8.1 the page keeps the newest thousand it was told of, and says
"1000+ new" where there are as many. If the page cannot follow, it says so after the
second failure.

**A screen of your own** that shows records as they arrive is written with the hook
`use<Name>Follow` (from 0.8.0), which is in the resource's folder. A conversation is this
much, where `client` is the Message client:

```tsx
import { useMessageFollow } from "./resources/messages/useMessageFollow";

const [messages, setMessages] = useState<readonly MessageWire[]>([]);
const following = useMessageFollow({
  client, // made once: a new client begins anew
  from: "start", // all there are and then each new one; left out, only the new ones
  filter: { threadId },
  onRecord: (message) => setMessages((before) => [...before, message]),
  // Where a message has an `updatedAt`. It may be one this list does not hold yet.
  onChanged: (message) =>
    setMessages((before) =>
      before.some(({ id }) => id === message.id)
        ? before.map((held) => (held.id === message.id ? message : held))
        : [...before, message],
    ),
});
```

- **Each record comes once,** oldest first, also after a connection was lost and made
  again.
- **It asks for changes only where it is given `onChanged`.** That costs the service a
  second statement each time it looks.
- **What was deleted is not told.** Read the list again for that.
- **Another `client`, `filter`, `from` or `viewer` begins anew,** and what you kept is
  yours to empty. Give the component a `key` of the thread and the viewer.
- **It holds one connection** while the component is drawn and the tab can be seen. In a
  hidden tab it lets go, and goes on from its place when the tab is looked at. A process
  gives one signed-in caller six streams of a list, and a browser gives a site six
  connections where nothing in front speaks HTTP/2, so follow a list once in a screen.
- **It returns how it stands,** as `kind`: `starting`, `following`, `hidden`, `off` (with
  `enabled: false`), `waiting` or `ended`. `waiting` tries again by itself: as long after
  as a full service says, and otherwise after 1, 2, 4 and up to 30 seconds. `ended` is a
  refusal the routes would repeat, or a callback of yours that threw. It has `because`, and
  `again()` to try once more. It stays ended until `again()` is called or it begins anew,
  from 0.8.1 also where the tab is hidden and shown. In 0.8.0 that tried again.
- **What it remembers is bounded** (from 0.8.1). Once it has caught up, each new
  connection, at least one every quarter of an hour, goes on with the keys of the newest
  20,000 records it told and lets the others go. Given `onChanged`, it keeps those of the
  20,000 changed last as well. In 0.8.0 it kept the key of every record since the page
  was opened.

Outside React, call the client's `followOn` (from 0.8.2). It reconnects by itself and
delivers each state of a record once
([Resources](/formationjs/guides/resources/#reading-it)). `follow` is one connection, for
code that manages its own. Both read with `fetch`, so they work in Node too. A reply of `ended` or `cut` carries `after`, the place
to go on from: hand it to the next call. A reply of `busy` says how many seconds to wait
(`retryAfter`). Keep the records by key, since after a reconnect one can come again.

## Changing what is drawn

Do not edit these files: the next run writes them again, and stops where one was edited.

- **In a project**, where the fields go is
  [`layout`](/formationjs/reference/glossary/#layout) on the resource in
  `formation.config.json`, and the app's main colour, corners and font are
  [`theme`](/formationjs/reference/glossary/#theme) there
  ([Projects](/formationjs/guides/projects/#how-a-screen-looks)).
- **Anywhere**, a component of your own beside the generated one can draw what you want
  with the same client, and the same hook.

[When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)
says what to do if you already have.

## In front of a Rust service

`--api axum` writes the routes in Rust, and TypeScript does not go in a Rust module's
folder. So the web side goes in a folder of its own, which `--web-out` names:

```bash
npx formation resource schemas/order.json --api axum --db postgres --out service/src \
  --client fetch --state zustand --ui mui --list page --web-out web/src/resources
```

- The form, the pages and the details are the same files the flags write beside TypeScript
  routes.
- Nothing in the folder is a server: no repository, no handlers, no routes, no table. It
  compiles in a front end that has never heard of the service.
- Beside `--api axum`, each of `--client`, `--state` and `--list` needs `--web-out`. A run
  that asks for one without it is refused, and says so.
- The two folders have to be apart. A `--web-out` that is `--out`, or inside it, or around
  it, is refused.
- Beside a TypeScript API `--web-out` is refused, because there the web side is written
  beside the routes.

## Not written yet

- A range of a time of day. The routes and the client take `<field>.from` and
  `<field>.to` to the millisecond, and the page draws days.
- A filter or an order that is remembered between visits. Both are the page's own state,
  and are gone when the page is loaded again.
- A sort by two fields at once, which the routes do not take either.
- A search for a record whose label is not text. Past 200 records, where the label is a
  number or a choice or there is none, the key is typed.
- New records put among the rows by themselves. The page says how many there are, and
  shows them when it is told to. A [stream under a record](#a-stream-under-a-record) does put them there
  (from 0.8.2).
