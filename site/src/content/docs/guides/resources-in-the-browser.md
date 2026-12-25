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

The run also lists the server's files, as `same` where an earlier run wrote them.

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
- **A uuid has no control.** The routes filter by one, and a key is nothing a person
  types.
- **It narrows to a range.** There is a "from" and a "to" for each field the routes take a
  range of. A number is typed. A day is picked from the browser's own date input, and so
  is a point in time, as the day of whoever is looking.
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
is sent live: the records it has, and then each new one as it is made.
[Resources](/formationjs/guides/resources/#a-list-that-is-followed) says how to turn it
on and what it costs.

The generated list page does not follow. It shows the list as it was loaded. A screen that
shows records as they arrive is one you write, with the client's `follow`. One call is one
connection, so the screen calls again when a connection is over. Here `tasks` is the Task
client, and `keep`, `caughtUp` and `pause` are yours:

```ts
type Place = Readonly<{ after?: string }>;

const following = async (place: Place, stop: AbortSignal): Promise<void> => {
  const reply = await tasks.follow(
    place,
    // Kept by key: after a reconnect a record can be sent again.
    (event) => (event.kind === "record" ? keep(event.record) : caughtUp()),
    stop,
  );

  switch (reply.kind) {
    case "ended": // Closed in order, after a quarter of an hour at the most.
      return following(reply, stop);
    case "cut": // The connection failed, or brought nothing for 20 seconds.
      await pause(2_000);
      return following(reply, stop);
    case "busy": // No room for another stream yet.
      await pause(reply.retryAfter * 1_000);
      return following(place, stop);
    case "unreachable":
      await pause(5_000);
      return following(place, stop);
    default: // Stopped by the signal, refused, or not answered by these routes.
      return;
  }
};
```

- **Keep records by key.** On one connection a record is sent once. After a reconnect it
  can be sent again.
- **`ended` and `cut` carry `after`**, the place to go on from. That is why the reply
  itself is handed to the next call.
- **New records only.** A record that was changed or deleted is not sent. Read the list
  again for those.
- **Six streams.** A process gives one caller six streams of a list, and a browser gives a
  site six connections where nothing in front speaks HTTP/2. So follow a list once in a
  screen, and abort the signal when the screen closes.
- **It reads with `fetch`**, so the same call works in Node.

## Changing what is drawn

Do not edit these files: the next run writes them again, and stops where one was edited.

- **In a project**, where the fields go is
  [`layout`](/formationjs/reference/glossary/#layout) on the resource in
  `formation.config.json`, and a colour under Material UI is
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
- A list page that follows its list.
