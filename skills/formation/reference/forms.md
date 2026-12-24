# Generate a form

Part of the formation skill: [SKILL.md](../SKILL.md) says when to read this.

```bash
formation generate ./schemas/profile.ts --state zustand --ui mui
```

- The input is a Zod module (`.ts`, `.js`, `.mts`, `.cts`, `.mjs`, `.cjs`) or a JSON Schema / OpenAPI document (`.json`, `.yaml`). `--select Name` picks one schema out of a document; `--export name` picks one export out of a module. For any other extension pass `--schema zod`, `--schema json-schema` or `--schema openapi`.
- A Zod schema is re-exported from the module it is written in, never copied. One kept in a `.mts`, `.cts`, `.mjs` or `.cjs` module is re-exported by the `.mjs` or `.cjs` extension such a module has to be imported by.
- `--state` is what holds the values, `--ui` is what draws them. Match what the project already uses: read its `package.json` first.
- Output goes to `./src/components/forms/<Name>Form/`: `schema.ts`, `store.ts` or `form.ts`, `controls.tsx`, `<Name>Form.tsx`, `index.ts`.

```tsx
import { ProfileForm } from "./components/forms/ProfileForm";

<ProfileForm onSubmit={async (data) => api.save(data)} />;
```

`onSubmit` may return what the server found wrong, as a list of `{ path, message }` with dotted paths (`lines.0.sku`), and the form shows each message beside the field at its path. Do not write that mapping by hand, and do not reach for the state library's own error setter to do it. A generated client's `invalid` reply already carries its issues in that shape:

```tsx
<OrderForm
  onSubmit={async (data) => {
    const reply = await orders.create(data);

    if (reply.kind === "invalid") return reply.issues;
    // …handle the other kinds; return nothing when it was saved.
  }}
/>
```

To empty the form after a save, use `onSubmit`'s second argument: `onSubmit={async (data, still) => { …; if (still()) reset(); }}`. It answers whether the form still holds what was sent, and is false once the form was reset or edited since. A number begun and not finished (`3e`, a lone `-`) counts as an edit, and goes on counting where it is then taken back or the field is left. A bare `reset()` there wipes what somebody typed while the save was out. What `onSubmit` returns after a reset is not shown.
