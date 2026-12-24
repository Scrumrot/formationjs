# formation — design plan

A form code generator with two surfaces:

1. **Generate into an existing app.** `formation generate ./schemas/user.ts` emits form
   components for a chosen stack.
2. **Generate a whole app.** `npm create formation@latest` — pick a stack, hand it schemas,
   get a repo. (Phase 2; shares everything below.)

Decisions already made:

| Question         | Decision                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------- |
| Output ownership | **Eject / own it.** Generate once, the user edits freely, re-running warns before overwrite. |
| v0.1 scope       | **One vertical slice, end to end.**                                                          |
| Pilot stack      | React + TypeScript + **zustand** (raw store) + **MUI 7 and 9**. Built; see §11.              |
| State axis       | One axis, `--state`, for whatever holds the form's values (see below).                       |
| Repo shape       | Monorepo                                                                                     |

**Why the pilot changed, and what "state" means.** The first draft of this plan piloted
formstand + shadcn/ui. But `formstand-cli` already generates formstand forms; a second tool
doing the same would prove nothing about the design. Formation exists to do what
formstand-cli does for _other_ ways of holding form state, so the pilot is the one with no
form library at all: a raw zustand store, where the generator has to emit the whole state
layer itself. If the adapter boundary survives that, an adapter that merely emits calls
into formstand or react-hook-form is the easy case.

That is also why there is a single **state** axis rather than separate "state library" and
"form library" ones. To the generator they answer the same question — where do values live
and how does a field bind — and a project picks exactly one answer. `zustand`, `formstand`
and `react-hook-form` are all ids on `--state`.

---

## 1. Naming

The packages are scoped: `@formationjs/cli` and the rest, under `@formationjs`. The npm
organization of that name exists and is the repository owner's, and the name
`create-formation` is the owner's too. Every package is published there, from 0.1.0.
Unscoped `formation` is taken (v0.1.0, unrelated) and the `formation` scope belongs to
someone else, which is why the scope is `@formationjs`.

**What choosing it taught, kept as history:** a 404 on a scoped package does _not_ prove
its _scope_ is free — scopes are owned by an org or user account independently of whether
any package under them exists. This plan once read that 404 as "unclaimed" and said to
confirm by creating the organization before the name showed up in a README. That was the
right test, and it is done: there is nothing left here to verify.

---

## 2. The core idea: this is a compiler, not a template engine

The naïve shape — a template per (framework × form library × UI library × runner) — is a
cross-product. Five schema libraries, four input formats, two syntaxes, seven frameworks,
several form libraries each, a dozen UI kits, three test runners. Thousands of templates,
none of them individually maintained.

The tractable shape is a compiler with **two IRs** and adapters that each know one thing:

```
   sources                    ingest              semantic IR
 ┌──────────────┐
 │ zod / valibot│──┐
 │ arktype      │  │
 │ typebox      │  ├──▶ ingest-* ──▶  FormIR  ──┐
 │ yup          │  │                            │
 │ TypeScript   │──┤                            │
 │ JSON Schema  │──┤                            │
 │ OpenAPI      │──┘                            │
 └──────────────┘                               │
                                                ▼
                              state adapter + ui adapter + validator emitter
                                                │
                                                ▼
                                          ComponentIR          (props, setup, element tree)
                                                │
                                       framework printer
                                                │
                                                ▼
                                          prettier ──▶ files
```

**FormIR** answers _what the form means_: fields, types, constraints, messages.
**ComponentIR** answers _what the component contains_: imports, hook calls, an element tree
with bindings — but still framework-neutral.

That second IR is the load-bearing one. Without it, every UI adapter would need to know JSX
vs. Vue templates vs. Svelte vs. Angular, and you are back to N×M. With it, a UI adapter is
a pure function `FieldNode → ControlSpec`, and a framework printer is a pure function
`ComponentIR → string`. Adding Mantine costs one file. Adding Svelte costs one file.

---

## 3. FormIR

Semantic, lossless-where-it-matters, and explicit about what it could not represent.

```ts
export type FormIR = Readonly<{
  name: string;
  fields: readonly FieldNode[];
  diagnostics: readonly Diagnostic[];
}>;

export type FieldNode = Readonly<{
  path: readonly string[]; // ["address", "street"] — adapters serialize this themselves
  label: string;
  optional: boolean; // the key may be absent
  nullable: boolean; // the value may be null — a different blank, see below
  description?: string;
  defaultValue?: unknown;
  shape: FieldShape;
}>;

export type FieldShape =
  | { kind: "string"; format?: StringFormat; min?: number; max?: number; pattern?: string }
  | { kind: "number"; min?: number; max?: number; step?: number; integer: boolean }
  | { kind: "boolean" }
  | { kind: "enum"; options: readonly EnumOption[] }
  | { kind: "date"; min?: string; max?: string }
  | { kind: "file"; accept?: readonly string[]; multiple: boolean }
  | { kind: "array"; of: FieldShape; min?: number; max?: number }
  | { kind: "object"; fields: readonly FieldNode[] }
  | { kind: "union"; discriminator?: string; variants: readonly FieldShape[] }
  | { kind: "unsupported"; reason: string };
```

Three things earn their place:

- **`unsupported` is a variant, not a dropped field.** A `z.custom()` or a transform with no
  static shape becomes a node the emitters turn into a commented `// TODO:` stub. Silently
  omitting a field from a generated form is the worst possible failure mode — the form
  compiles, passes tests, and loses data.
- **`diagnostics` is a return channel, not a throw.** Ingest is lossy by nature (see §4);
  the CLI prints what was lost. Matches the repo rule that expected failure is a value.
- **`path` is an array, not a string.** `address.street` vs `address[street]` vs
  `["address","street"]` is a form-library concern; FormIR must not pick a side.

Constraints stay attached to fields rather than being flattened into "a validator", because
the **test emitter reads them** (§7) and so does the UI adapter (a `max: 500` string becomes
a textarea, not an input).

Three more things the pilot forced into the IR (the sketch above is abridged; the source of
truth is `packages/core/src/form-ir.ts`):

- **`nullable` is separate from `optional`.** Clearing a control has to write _something_
  back: `undefined` for an optional field, `null` for a nullable one. An API that
  distinguishes the two rejects the wrong blank, so the IR cannot merge them.
- **A date carries its `encoding`** — ISO text (a JSON document) or a `Date` (`z.date()`).
  Same control, opposite conversions. A `Date` shape also carries `coerce` when its
  validator turns ISO text into the `Date` itself (`z.coerce.date()`): a form has no use
  for it, and to a server it is the difference between a field a JSON request can send and
  one it cannot. And a field carries `requiredInOutput` where a validator fills it in
  (`.default()`), so that it may be left out of a request and is still in every record.
- **A path through an array uses `*` for the row**: `["contacts", "*", "phone"]`. Ingest
  refuses a property literally named `*`, numeric, or containing a dot (`isAddressable`),
  because generated state code addresses fields as dotted strings and each of those would
  be read back as something else.

---

## 4. Ingest

**JSON Schema is the hub**, because nearly every source can reach it:

| Source     | Route                                                            |
| ---------- | ---------------------------------------------------------------- |
| TypeBox    | Already JSON Schema                                              |
| Zod        | `z.toJSONSchema()` (v4+)                                         |
| Valibot    | `@valibot/to-json-schema`                                        |
| ArkType    | `.toJsonSchema()`                                                |
| Yup        | No JSON Schema export — introspect `schema.describe()` directly  |
| TypeScript | `ts-json-schema-generator` or the TS compiler API via `ts-morph` |
| OpenAPI    | Extract `components.schemas`, convert the dialect differences    |

**But JSON Schema is not the IR.** It loses exactly the things a form needs: custom error
messages, refinements, field ordering guarantees, branded types, UI hints. So each ingest
adapter converts to `FormIR` and may consult the _native_ schema for what JSON Schema drops.
Zod's ingest reads `z.toJSONSchema()` for structure and the Zod internals for messages.

Every lossy step emits a `Diagnostic`. Yup, TypeScript, and OpenAPI are the lossiest and
should say so out loud.

**Bulk mode** is just `FormIR[]` plus a shared symbol table so `$ref`/imported types resolve
across files instead of being inlined per form.

---

## 5. The registry (compatibility)

One declarative source of truth describing which combinations exist:

```ts
export const registry = {
  frameworks: { react: { versions: ">=18", ext: "tsx", printer: "jsx" } /* … */ },
  stateLibraries: {
    zustand: { status: "available", frameworks: ["react"] },
    formstand: { status: "available", frameworks: ["react"] },
    "react-hook-form": { status: "available", frameworks: ["react"] },
    "tanstack-form": { status: "available", frameworks: ["react", "vue", "solid", "svelte"] },
    formik: { status: "planned", frameworks: ["react"] },
    // …
  },
  uiLibraries: {
    mui: { status: "available", frameworks: ["react"], majors: { supported: [7, 9], current: 9 } },
    shadcn: { status: "available", frameworks: ["react"], distribution: "copy-in" },
    vuetify: { status: "planned", frameworks: ["vue"] },
  },
} as const;
```

**`planned` is a status, not an absence.** `--state formik` answers "on the roadmap but
not implemented yet", where an unknown id answers "unknown". An entry is `available` only
when an adapter exists; a test in the CLI fails if the registry and the adapter maps
disagree in either direction.

**UI majors are pinned.** `--ui mui@7` selects a major; bare `mui` means the current one.
A major is listed only if the golden project (§10) typechecks and runs generated output
against it, and an unlisted major is refused rather than approximated — emitting for it
would claim a check nobody ran. A copy-in library has no major to pin: `--ui shadcn@2` is
refused, because there is no installed version the output could have been checked against.

Both CLI modes consume it: the **wizard** filters the next question's options by it (pick
Vue, never see shadcn), and the **raw CLI** validates flag combinations against it with the
same error text. This is the thing that keeps the two modes from drifting into two products.

---

## 6. Emit

Four adapter kinds, each with one job:

**UI adapter** — `FieldNode → ControlSpec`. Which component, which import, which props.
No framework knowledge. `{ kind: "string", format: "email" }` → `<Input type="email" />`
plus the shadcn import path.

**State adapter** — emits the state module (for zustand: the whole store; for formstand: a
`createForm` call and wrappers over its hooks) and returns a `StateBinding` describing the
hooks it exports. How a field binds, how errors are read, how submit wires up: all of it
lives here.

What does _not_ vary by adapter lives in `state-kit`, which every state adapter emits from:
the working values and their blank starting state, the typed path unions, and the handle
types.

What a blank _is_ varies in exactly one case, and `state-kit` takes it as a parameter
(`BlankPolicy`). A field that is both optional and nullable can honestly be blank as `null`
or as `undefined`. A store the generator writes itself has no library to ask, so it says
`null` and looks cleared values up in a generated table. formstand already answers the
question — `useField` reads `emptyValue` off the schema, and says `undefined` — so the
formstand adapter writes what formstand says and emits no table. The rule a library applies
at run time is the rule its adapter prints the form's starting values under, so that typing
into a field and deleting it again is a round trip rather than an edit.

**Validator emitter** — emits the schema itself when the input carried no runtime validator
(JSON Schema, OpenAPI, later TypeScript). A Zod input is never re-emitted: its own schema is
imported as-is, because refinements and messages have no JSON Schema form and a regenerated
copy would validate less than the original.

**Framework printer** — `ComponentIR → source text`.

### The contract between state and UI

A UI adapter never sees the state library. What lets that work is a fixed contract for the
_generated_ code: every state adapter emits hooks returning these shapes, and every UI
adapter binds only to them.

| Hook                                                      | Takes  | Returns                                      |
| --------------------------------------------------------- | ------ | -------------------------------------------- |
| field — one per kind: text, number, boolean, choice, date | `path` | `{ name, value, error, setValue, onBlur }`   |
| variant — picks a discriminated union's branch            | `path` | the same handle; `value` is the branch's tag |
| list                                                      | `path` | `{ ids, error, append, remove }`             |
| form                                                      | —      | `{ submitting, error, handleSubmit, reset }` |

`handleSubmit` takes the caller's handler, and that handler may answer with what a server
found wrong with what it was sent: a list of `{ path, message }`, the path dotted as a
field's is (`lines.0.sku`). The form then shows each message through the handle of the field
at that path, and through its own `error` for a path it draws nothing at, with the path
named. This is the one member of the contract that carries something _into_ the state from
outside it, and it is an answer rather than a method on the handle for a reason: the only
moment a server's verdict exists is the end of a submit, and an answer cannot be forgotten
the way a call can. How it is stored is each library's own (a second error map in the
zustand store, formstand's `setError`, react-hook-form's errors of type `"server"`,
TanStack Form's `onServer` cause). What the contract fixes is what a user sees: the message
at once, released when that field is edited, and replaced by the next submit's answer.
An answer that arrives after the form was reset is dropped, and "submitting" is the submit
of what the form holds now. The handler's second argument says whether that is still what
was sent: not reset since, the same values, and no number begun since that is not yet one,
which is text of its control's own and in nobody's values.

`reset` takes the form back to blank, or to the values it is handed. That second use is how
a form is opened on a stored record, and the values come from a function every state module
exports beside its initial values (`orderValuesFrom`): the record's fields, with a blank
where the record has nothing and never the schema's default, and with a date read back from
the text JSON made of it where the form holds a `Date`. It is written out as a literal with
one line per field, not as a table walked at run time, because it is where a maintainer
looks when a field opens blank that should not have. Each library is always told what to
reset to: handed values, three of the four keep them as their new starting point, and a
bare `reset()` after an edit would otherwise reopen the record. The react-hook-form module
also reads a field's value from the form and not from its controller for the same reason: a
controller is handed the field's default in place of `undefined`, and on a form opened on a
record that default is the record's value, which a cleared field would show again.

A variant handle is deliberately the same shape as a choice field's, so a UI adapter draws a
union's branch picker with the control it already has. What differs is behind the handle:
`setValue` replaces the whole union with the chosen branch's blank, rather than carrying the
old branch's fields into data they do not belong to.

The load-bearing detail: a field handle's `value` is always the **control's** type —
`string` for text, number, choice and date controls, `boolean` for a switch. Converting to
and from the stored value (a number, a `Date`, `null` for a cleared nullable field, the
half-typed `"1."` that is not a number yet) is the state adapter's job, because only it
knows how its library stores a value. The UI adapter is left with nothing to decide but
which component to draw.

Two adapters implement the contract, and a test pins what that buys: for the same schema,
`controls.tsx` and the form component are byte-identical under every state library apart
from the name of the module they import from.

`core` owns the walk that puts the two together (`assembleForm`): which fields nest in which
sections, which arrays become list components, what path each control binds. It asks the UI
adapter only "what do you draw here" — the same split formstand-cli's `Backend` record
made, and the reason a new UI kit is leaves and chrome rather than a re-decision of how
nested arrays work.

### ComponentIR

```ts
export type PropBinding =
  | { kind: "static"; name: string; value: string | number | boolean }
  | { kind: "expr"; name: string; expr: Expr } // value={x} / :value="x" / [value]="x"
  | { kind: "event"; name: string; handler: Expr } // onChange / @change / on:change / (change)
  | { kind: "spread"; expr: Expr };
```

`spread` is where framework-neutrality genuinely leaks: React and Svelte have it, Vue has
`v-bind="obj"`, Angular templates have nothing equivalent. So **printers declare
capabilities**, and the emitter degrades — a printer that can't spread gets explicit
bindings enumerated for it instead. Better to design that in now than to discover it when
the Angular adapter lands and every UI adapter needs rewriting.

`Expr` stays a small tagged tree (`ref` / `member` / `call` / `lit` / `raw`). The `raw`
escape hatch exists, but it's a tagged variant so printers can warn when a raw string
crosses a framework boundary.

### A component that does something

A form and a table are drawn from what they are handed. A list page is the first generated
component with behaviour of its own: it loads its rows, pages, opens the form, saves,
removes, and decides what to say when a call does not end as it was meant to. That
behaviour is state and effects, and ComponentIR has no words for either, on purpose.

So the page is two files, split where a form is split. What it does is a hook, emitted as
text by the framework package (`emitListPageState` in `framework-react`): it is React, as
a state adapter's module is zustand, and a tree buys nothing where there is no template.
What it looks like is ComponentIR, assembled in core (`assembleListPage`) and drawn by a
UI adapter's `listPage`. The component is one call to the hook and then markup. Between
the halves is a `ListPageBinding`: the hook's name and which of its parts exist, which is
the same arrangement as `StateBinding` between a form's state and its controls.

The page is made of the resource's other generated components and writes none of them. It
is handed the names the client, the table and the form export, and uses them as a page
written by hand would.

A page has to be ready for every reply its client can give, and those vary with the
resource: a route that asks who is calling can refuse, one that does not cannot. Only the
client adapter knows, so it now says (`ClientAdapterOutput.calls`): for each operation,
the method's name, the reply it was called for, and every other. The adapter writes its
reply types from the same list, so what it says and what it typed cannot differ. The hook
is then written with one sentence per reply in a table typed by exactly those kinds. A
client regenerated with a new kind of reply stops the page compiling at the line that
looks a sentence up, which is the rule in `CLAUDE.md` about omissions applied to output.

It follows that there is not one page but one per shape of resource. A resource with no
`delete` gets no Remove button and no code behind one, and so on for each operation and
for the form. That is the case for generating a page over shipping one component that
switches on props: nothing in the file is for a resource other than its own.

### Formatting

Do not hand-roll indentation. Emit approximately-correct text and run Prettier over it —
built-in parsers cover TS/JSX/Vue/Angular HTML, `prettier-plugin-svelte` covers the rest.
This turns "the printer must produce beautiful output" into "the printer must produce
_parseable_ output", which is a far cheaper correctness bar.

---

## 7. Tests

Per the brief: `--tests` takes a **list**, not a choice (`--tests vitest,playwright`), and
config grows a `tests` block alongside `ui` and `layout`.

Combinations are not the same test twice. Derive **cases** from FormIR once:

```ts
export type TestCase =
  | { kind: "happy-path"; values: Record<string, unknown> }
  | { kind: "required-empty"; field: readonly string[]; message: string }
  | { kind: "below-min" | "above-max"; field: readonly string[]; value: unknown; message: string }
  | { kind: "invalid-enum"; field: readonly string[]; value: unknown; message: string }
  | { kind: "array-min"; field: readonly string[]; count: number; message: string };
```

Then emit per runner:

- **Vitest / Jest** — component spec. Render, fill, assert the schema's own messages appear.
  These two share a generator; they differ in imports and globals, not in structure. The
  Testing Library package is chosen by the _framework_ adapter (`@testing-library/react`,
  `/vue`, `/svelte`, …).
- **Playwright** — browser spec. Navigate, fill by label and role, assert visible text.
  Structurally different, not a syntax variant.

One thing the brief doesn't resolve: **a Playwright spec needs a URL.** In app mode the
generator knows the route. In generate-into-existing-app mode it does not, so `--tests
playwright` needs `--route /signup` or it emits a spec with a `TODO` placeholder URL and a
diagnostic. Worth deciding which; the placeholder is friendlier.

---

## 8. CLI

Two modes, one engine. The unifier: **the wizard's real output is a config file plus the
equivalent raw command, printed on completion.** Anything the wizard can do is reproducible
in CI, and users learn the flags by using the wizard.

```
formation generate ./schemas/user.ts \
  --state zustand --ui mui@9 \
  --schema zod --framework react \
  --out ./src/components/forms
```

Only `--state` and `--ui` are required. `--framework` defaults to `react`, and `--schema`
is read from the file (a module is Zod; a `.json`/`.yaml` document is JSON Schema, or
OpenAPI when it says so). `--select` picks a schema inside a document, `--export` an export
inside a module. `--tests` exists and takes a list, but every runner is still `planned`.

```ts
// formation.config.ts — not built yet
export default defineConfig({
  schema: { source: "./schemas/**/*.ts", library: "zod" },
  output: { framework: "react", syntax: "ts", state: "zustand", dir: "./src/components/forms" },
  ui: { library: "mui@9", extensions: ["date-picker"] },
  layout: {/* … */},
  tests: { runners: ["vitest", "playwright"] },
});
```

Flags override config. Parsing is `commander`; the wizard is `@clack/prompts`.

**Eject semantics** (per the ownership decision), as built: every write records a content
hash in `.formation/manifest.json`. On a re-run, a file whose hash still matches is
regenerated silently; a file that was edited — or that formation has no record of writing —
blocks the run. Blocking is all-or-nothing (a fresh store beside a stale component would not
compile) and `--force` overrides it. The flag path reports and exits rather than prompting,
so it behaves the same in CI; an interactive "overwrite?" belongs to the wizard and is not
built yet.

Three things were added to that since. A JSON file is recorded and compared by the value
it holds, not by its text, so a formatter that re-flows one has not edited it. The
manifest also names the files the last project run (`create`, `sync`, `add`) generated
from the config (`fromConfig`), which is what lets the next run remove a file it has
stopped generating: deleted when nobody edited it, left in place with a warning when
somebody did. And writes are staged: each file is written whole under a temporary name
beside its destination, and renamed into place only once all of them have been, so a run
the file system refuses while writing has not half happened. One run at a time holds
`.formation/lock` in the directory it works in. The terminal rendering of
`formation generate` takes that lock too, and still writes its files one after another.

---

## 9. Monorepo layout

pnpm workspaces + Changesets. The split exists so third parties can publish
`@formationjs/ui-mantine` without a PR to this repo.

```
packages/
  core/               FormIR, ComponentIR, adapter contracts, assembly walk, diagnostics   ✔
  registry/           compatibility matrix — consumed by both CLI modes                    ✔
  ingest-json-schema/ JSON Schema and OpenAPI → FormIR                                     ✔
  ingest-zod/         … ingest-typescript, ingest-yup, …                                   ✔
  schema-zod/         FormIR → a Zod validator, for inputs with none                       ✔
  framework-react/    printer   (… -vue, -svelte, -solid, …)                               ✔
  state-kit/          what every state adapter emits alike: values, paths, handles, blanks ✔
  state-zustand/      a self-contained store                                               ✔
  state-formstand/    a formstand form                                                     ✔
  state-react-hook-form/  a react-hook-form form                                           ✔
  state-tanstack-form/    a TanStack Form form  (… state-formik)                           ✔
  ui-kit/             what every UI adapter emits alike: control names, props, use sites   ✔
  ui-mui/             MUI 7 and 9                                                          ✔
  ui-shadcn/          shadcn/ui on its Field components  (… ui-mantine, ui-vuetify)        ✔
  cli/                @formationjs/cli                                                       ✔
  plugin-kit/         public adapter interfaces + test harness for adapter authors
  tests-vitest/       … tests-jest, tests-playwright
  create/             create-formation (app mode, phase 2)
examples/
  golden/             golden project (see §10); its schemas/ are the canonical fixtures    ✔
```

Two departures from the first draft. OpenAPI lives inside `ingest-json-schema` rather than
in a package of its own: selecting a schema out of a document is needed for a bare
`{ "$defs": … }` file too, and what remained of "OpenAPI support" after that was a handful
of dialect spellings the JSON Schema walk had to understand anyway. And the adapter
interfaces currently live in `core`; `plugin-kit` should re-export them once a second state
adapter has tested their shape.

Ship `plugin-kit` early even though it's small. Breadth across this matrix has to come from
contributors; if the adapter API isn't public by the time there are four adapters, it will
be shaped by whatever the first four happened to need.

---

## 10. Testing the generator

This is the largest sustained engineering cost and the thing most likely to be
under-invested in. Snapshot tests alone are not enough — they prove output is _stable_, not
that it _compiles_.

Three layers:

1. **Unit** — ingest and adapters are pure functions. Cheap, fast, most of the coverage.
2. **Snapshot** — canonical fixture schemas × sampled stack combinations. Fixtures should
   cover: kitchen-sink primitives, deeply nested objects, array-of-objects, discriminated
   union, and one schema with a deliberately `unsupported` node.
3. **Golden projects** — a small set of generated apps actually installed, typechecked,
   built, and their generated tests _run_, in CI. This is what catches a UI library's
   breaking change or a resolver package rename. Expensive, so sample the matrix rather than
   covering it; run nightly rather than per-PR if needed.

Without layer 3, generated code rots silently and the first person to notice is a user.

`examples/golden` is that layer today. It samples the matrix along each axis rather than
covering the product: every UI target (both MUI majors, and shadcn/ui) under zustand, and
each other state library under the current MUI.
One spec file runs against every target; where an assertion has to look at stored state it
goes through a per-library harness, and the spec is typechecked against each harness so
they cannot drift into different shapes. The same is done for the UI kit, through a second,
much smaller harness: the spec drives forms by role and label, which no kit changes, so the
only per-kit question left is "is this run really against the kit its config claims".

---

## 11. v0.1 milestones

The slice: **Zod + JSON Schema + OpenAPI in → React + TS + zustand + MUI 7/9 out.**

1. ✔ `core` — FormIR types, diagnostics, adapter contracts, the assembly walk
2. ✔ `ingest-json-schema` (OpenAPI included), then `ingest-zod` on top of it
3. ✔ `registry` with the pilot stack available and everything else planned
4. ✔ ComponentIR + the JSX printer + Prettier pass
5. ✔ `ui-mui` (majors 7 and 9), `state-zustand`, `schema-zod`
6. ✔ `cli generate` — raw flags, `--dry-run`, manifest-guarded writes
7. ✔ Golden project (`examples/golden`), run locally with `pnpm golden`
8. ◐ Wizard — asks, prints the equivalent command, generates. Not yet: a config file.
9. ✔ Golden project in CI (`.github/workflows/ci.yml`: format, build, unit tests, the
   golden run, and a check that the committed goldens match what the CLI emits)
10. ✔ `state-formstand`, and `state-kit` extracted from what the two adapters share
11. ✔ `state-react-hook-form`
12. ✔ `ui-shadcn`, and `ui-kit` extracted from what the two UI adapters share
13. ✔ `state-tanstack-form`
14. ☐ `tests-vitest` — TestCase derivation + component spec emitter

**Known gaps in the pilot's output**, each degraded loudly rather than silently (a `TODO` in
the component, the field kept in the store and schema, a diagnostic on stderr):

- **Unions with nothing to choose by.** A discriminated union generates a branch picker and
  a block per branch (at the root, nested, or as a list's row). A union whose branches are
  not told apart by one property pinned to a distinct value each has no picker to offer.
- **A field two union branches both declare, with different blanks.** It binds, but what a
  cleared control writes back is looked up by path and so is one value for both branches;
  the generator warns and names it (`emit/branch-conflict`).
- **File inputs, tuples, records/maps, recursive and external `$ref`s.**
- **Async Zod schemas.** The zustand store validates with `safeParse`, which throws on an
  async refinement. formstand and react-hook-form validate async schemas themselves, but
  the golden project does not exercise that yet. The TanStack Form output registers the
  schema as a synchronous validator, so an async refinement throws there too.
- **A form-level schema error under formstand and react-hook-form is refreshed on submit,**
  not on every change as the zustand store does: both validate one field at a time between
  submits, and an error with no path belongs to none of them.
- **JavaScript output** (`--syntax js`) and **every test runner**: accepted as ids, refused
  as not implemented.

**What the second state adapter showed.** formstand went in without a change to the handle
contract or to `ui-mui`: the same spec file passes against both, and the UI files are
byte-identical. Two things did move. The parts of a state module that have nothing to do
with the library (values, paths, handle types) were extracted into `state-kit`. And one
real divergence surfaced — formstand's own answer to "what does a cleared optional-and-
nullable field hold" differs from the generator's. The library's answer wins in its own
output: a generated formstand control clears a field to what formstand's own components
would, at the price that this one value differs between `--state zustand` and
`--state formstand`.

**What the third showed.** react-hook-form was the adapter the contract was most likely to
bend for: uncontrolled inputs, and a form that lives in a component and reaches its fields
through a provider. It did not bend, and `ui-mui` was again untouched. `useController`
returns what a field handle needs, and `createFormControl` puts the form at module level,
so a hook still takes a path and nothing else.

What react-hook-form could not supply was the list. `useFieldArray` filters falsy rows out
on every operation, so it cannot hold a blank row of a list of plain values (`""`, `0`) or
of a union with no branch chosen (`undefined`) — both of which the contract's lists start
with. The generated list hook writes rows with `setValue` and keeps row identity itself.
The shared spec found this, and it now has a test for two blank rows in a list of strings.

Two smaller things the spec gained from the exercise, both of which apply to every adapter:
a removed row's error must not land on the row that moves into its place, and a form-level
error (a refinement that names no field) must actually reach the form's alert.

**What the second UI kit showed.** shadcn/ui went in without a change to any state adapter:
`store.ts` is byte-identical under MUI and shadcn, and a test pins it. The UI side of the
contract did move, in three places, and each is something MUI had been hiding.

- _A kit may leave the labelling to the author._ A MUI `TextField` wires its own label,
  helper text and ARIA attributes. shadcn hands over a `Label` and an `Input` and the
  generated control connects them, which takes an id, which takes a hook. Controls could
  already call one. A union's branch picker could not: its markup came from the UI adapter
  but its component from the assembler. `UiAdapter.variantSetup` is the result.
- _The IR needed an "else"._ One helper slot under a control (the error, or else the
  description) and one input (a textarea, or else an input) are both choices between two
  elements. `when` gained an `otherwise`, and expressions gained a conditional, for a value
  that is present or absent (`aria-describedby`).
- _What a control is called is not the kit's to decide._ Both adapters had the same control
  names, the same props and the same rules for a use site ("a string capped at 256 is
  prose"). That moved to `ui-kit`, and a test pins the consequence: every `<TextControl … />`
  in a form component is the same line under either kit.

Two things about the kit itself are worth recording. Radix refuses a select item whose
value is the empty string, so "None" travels under a sentinel and is mapped back to a blank.
And a Radix select moves focus into its menu when it opens, so the trigger blurs while the
user is still choosing; passed on as the field's blur, that showed "Required" beside a menu
that had only just opened. The generated trigger reports a blur only while its menu is
closed, and the shared spec now checks that under every target.

**What the fourth state adapter showed.** TanStack Form went in without a change to the
contract, to either UI adapter, or to the shared spec, which passed on its first run. It is
the library built most like the contract (a form is a store, a field subscribes to its own
slice, no provider), so the interesting part is the three places it was not.

- _It spells a row differently._ `lines[0].sku`, where the contract's paths are
  `lines.0.sku`. It reads both, but files schema errors and shifts a removed row's state
  under the bracketed name only. The hooks keep the contract's paths and translate where
  they address the form. Had the contract leaked one library's path syntax into the UI
  files, this is where it would have shown.
- _It keeps one verdict per cause._ A validator registered for "change" and again for "blur"
  holds two results, and the blur one goes stale as the user types a fix. The schema is
  registered once, the hooks ask for that validation when a field is left, and visibility
  is the hooks' own rule (left, or a submit tried) — "touched" in TanStack Form starts at
  the first keystroke.
- _It releases a server error more readily._ Any change to the form clears an `onServer`
  error, not only an edit to the field it was about. Left as the library does it, as with
  formstand's blank: in a library's own output, the library's rule wins.

It is also the first state library here that is not React-only, which this adapter does not
yet use: it emits React hooks, as the others do.

Next, the open hypotheses are no longer on the state or UI axes — each now has a second and
third implementation behind one contract. They are the framework printer (below) and
generated tests.

Then, before broadening: **add Vue or Svelte second, not fifth.** The render-tree IR is a
hypothesis until a non-JSX printer exists. Everything about the adapter API should be
considered provisional until that happens — which is an argument for tagging v0.1 as
`0.x` and keeping `plugin-kit` explicitly unstable.

---

## 12. Risks worth naming now

- **The handle contract has four implementations, all React, all controlled.** It held
  for a hand-rolled store, a store-backed form library, react-hook-form and TanStack Form,
  and under two UI kits. What it has not
  met is a UI kit that wants an uncontrolled input (a `ref` and `register`, for native
  inputs at scale): a field handle has no `ref`, so react-hook-form's uncontrolled mode —
  its reason for existing — is not something this output uses. If that matters, the handle
  grows an optional `ref`, and every state adapter has to decide what it means.
- **Self-contained output duplicates its runtime.** Each generated store carries its own
  ~150 lines of path and validation plumbing, which is the price of "no runtime package".
  Ten forms is ten copies. If that grates, the fix is an opt-in shared module emitted once
  per output directory — not a published runtime, which would end the ownership model.
- **UI library churn.** Control maps go stale silently. Layer 3 testing is the only defense.
  Today MUI 7 and 9 take byte-identical output (a test pins it); the first API that
  diverges is what `muiAdapter(major)`'s parameter is for.
- **shadcn is not a dependency**, it's copy-in source. Decided: the generator assumes the
  components are there and says which ones the form uses, with the `shadcn add` command
  for them; it does not shell out. Running another tool's installer from inside a code
  generator would make "generate a form" write files nobody asked it to. What remains a
  risk is drift: a copied-in component is the app's to edit, so the output is verified
  against shadcn's components as shipped (Radix primitives), not against anyone's fork of
  them, and not yet against the Base UI variants.
- **OpenAPI ingest is a tar pit.** Discriminators, `allOf` merging, nullable-vs-optional,
  vendor extensions. Scope it to a documented subset and diagnose the rest.
- **Angular** is the printer most likely to break the ComponentIR assumptions (no spread,
  template syntax, DI, standalone-vs-module). Treat it as a later validation of the design,
  not an early win.

---

## 13. Housekeeping

`CLAUDE.md` at the repo root is inherited from formstand — it describes _that_ library
("formstand is a library rather than an app"). The code-style rules are good and worth
keeping verbatim; the framing paragraphs need rewriting for this project.
