# Bellpull

Your software agents ring when they need a person. An agent names the kind of answer it
needs. The form for that answer is already there, and the agent gets back a typed record.

Bellpull is a showcase of formation: an app built on what formation generates, kept in this
repository and used to find out what formation does not do yet. The setting, a small candle
workshop, is made up, and so is everything in it. Its agents are fixed scripts. There is no
model behind them.

To an agent it is one call:

```ts
const answer = await desk.ask(spendDecisions, {
  threadId,
  title: "May I order wick for January?",
  facts,
});

switch (answer.decision) {
  case "yes": // ...
  case "no": // ...
  case "not-yet": // ...
}
```

The `switch` has no default. Add a word to `decision` in `schemas/spend-decision.json`, and
the agent stops compiling until it is told what to do about it.

## Run it

From the root of the repository:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm showcase
```

It needs no container and no database server. It starts a development sign-in, the service on
an embedded Postgres, the web app, and then three agents: `buyer`, `dispatch` and `books`.
Open the address Vite prints, sign in as `developer`, and tick `person`. Three questions are
waiting. Answer one, and watch what its agent does. `books` also asks `buyer` about an
invoice, in a thread the two of them are in alone, so you are not shown it.

When `dispatch` has its first answer it asks for something the app has no form for. In another
terminal, at the root:

```sh
pnpm showcase:kind collection-window
```

That copies `demo/collection-window.json` into the running copy, gives it an entry in the config
like the one of `spend-decision`, and syncs. The table, the checks, the routes and the form are
made from the one file. The page loads itself again, the form is there, and `dispatch`, which has
been asking all along, goes on with the answer. What was being typed in a form at that moment is
lost.

It runs in a copy, `.demo`, which git ignores and which is made afresh each time.
`PORT` (3000), `IDENTITY_PORT` (9090) and `PERSON` (`developer`) can be set. Ctrl-C stops all
of it.

- The development sign-in asks for no password and believes any name. It is for one machine.
- It remembers who signed in, in a cookie. To be two people at once, use two browser profiles.

To work on the app itself, run `npm run dev` here, and `npx tsx dev/agents/buyer.ts` beside it.
`pnpm showcase:check`, at the root, is what CI holds the app to: a sync that has nothing to
write, the typecheck, the tests and the build.

## What is generated, and what is written by hand

| Generated from `schemas/` and `formation.config.json` | Written by hand                                    |
| ----------------------------------------------------- | -------------------------------------------------- |
| `src/resources/`: tables, checks, routes, clients,    | `src/web/inbox/`: the inbox and the thread         |
| forms, lists and details                              | `src/web/App.tsx`, `RecordsPage.tsx`, `session.ts` |
| `src/app.ts`, `src/web/pages.tsx`, `src/web/theme.ts` | `dev/agents/`: the agents                          |
| `migrations/`                                         | `test/inbox`, `timeline`, `follow`, `agents`       |

Everything else came from the full-stack template when the project was created, and is brought
up to a newer one with `formation upgrade`. `test/web`, `src/server.ts` and `vite.config.ts` are
changed in part. Every field, label and check in the thread, and every message about a field,
comes from generated code. What a form says when a send is refused or fails is written by hand,
in `src/web/inbox/words.ts`.

After changing a schema or the config, run `pnpm build` at the root and `npm run sync` here.
Never edit a generated file, and never sync with `--force`: a sync that is refused means
somebody edited one. This project is never created again, unlike those in `examples/`.

To add a kind of answer, write its schema with a `threadId` and a `questionId` as the others
have them, add its entry to the config with both under `given`, and sync. `src/web/inbox/kinds.ts` finds it. There is
no list of kinds to add it to. Sync warns, once for each kind and once for pick-ups, that `questionId` shows a key.
The warning is correct and stays: an answer can name a question from another thread.

Under Records, every list but Threads has no New button. Each of those records belongs to a
thread, and a page of the whole list has none to give it.

## How the screen keeps up

New messages and questions are sent to the browser as they are stored, usually within two
seconds. An open thread holds two connections: one for its messages, and one for every question
the viewer may see, which the list of what is waiting shares. A browser gives a site six where
nothing in front of it speaks HTTP/2, so a kind of answer has no connection of its own.

Messages ask for the wake (`"wake": "shows-writes"` in `formation.config.json`): one that the
process answering has just stored is sent within about a tenth of a second, which is what lets a
thread read as a conversation. It has a price, and `sync` says it on every run. Somebody who
follows messages can tell, from when their own arrive, that a message was written in a thread
they are not in. Never what it says or which thread. Among the people of one workshop that is
taken. Questions and answers are left as formation makes them: they keep to their turn every two
seconds, and a write makes nobody look.

Pick-ups, answers and the thread itself are read again when either connection tells something,
and every 10 seconds. An agent that goes on says so in a message, so its pick-up is on the screen
with that. What no message goes with can be 10 seconds late: somebody else's answer, or being
taken out of a thread. A tab that is hidden has no connection open and asks for nothing. Shown
again, it has both lists told from their start.

An agent follows the answers to its own question the same way. Most answers are read a second or
so after they are sent, and what the agent says about one is on the screen a second after that.

A record can be told twice after a connection broke, and is kept once. One whose write took more
than 30 seconds can be missed until the tab has been hidden and shown. `src/web/inbox/follow.ts`
holds all of this.

The list of what is waiting is worked out from every question and every answer the viewer may
see, read again each time. That is right for a workshop and wrong for years of answers.

## What the service holds

- Only somebody with the role `agent` can ask, or record that an answer was read. Only
  somebody with the role `person` can decide on spending or on a late order. `buyer` tries to
  answer its own question when it starts, and is refused.
- Anybody signed in can read an invoice for somebody else, an agent too.
- A thread you are not in is answered as one that does not exist, and is in no list or total.
- Nobody can change a question, an answer or a pick-up afterwards, the asking agent included.

## What the server does not hold

The screen and the agents are written around these.

- Two people can answer one question, and both answers are stored. The earliest counts, and
  the agent's pick-up names the one it went by.
- An answer names a thread and a question, and nothing holds the two to belong together. The
  screen and the agents match on both.
- A question can ask for a kind of answer that does not exist. The screen says so.
- Nothing ties a question to one asking. An agent that is started again finds its question by
  its title, so two questions in one thread need two titles, and an agent should run once.
- The generated Threads page offers Edit on a thread you did not start. Saving is refused.
- Amounts are `double precision`. That is fine for a demo and wrong for a ledger.
