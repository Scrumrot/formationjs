import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { PROJECT, configured } from "./project";

// Filling a resource's form as a person does: by what each control is called.
// The values are the resource's own example, so this knows how to use a kind
// of control and nothing of what any field means.

/**
 * Fields an example has a value for and your form draws nothing for, each as
 * `resource.field`. They are then left as the form has them. A field that is
 * missing from a form and is not said here is a failure, because a control
 * whose name is wrong looks the same.
 */
export const LEFT_OUT: readonly string[] = [];

export type Body = Readonly<Record<string, unknown>>;

/** A part of a JSON Schema, as far as a field's title and its choices are read from it. */
type Said = Readonly<{
  title?: string;
  format?: string;
  enum?: readonly unknown[];
  properties?: Readonly<Record<string, Said>>;
  items?: Said;
}>;

/** Does one thing after another: a form is filled a control at a time. */
export const inTurn = <Item>(
  items: readonly Item[],
  act: (item: Item) => Promise<void>,
): Promise<void> => items.reduce((before, item) => before.then(() => act(item)), Promise.resolve());

/**
 * The schemas the config names, by what is at the end of a resource's path.
 * One written in Zod is not read: its fields are looked for by their names.
 */
const schemas: readonly Said[] = (
  configured<Readonly<{ resources?: readonly Readonly<{ schema?: string }>[] }>>().resources ?? []
).flatMap(({ schema }) =>
  schema !== undefined && schema.endsWith(".json")
    ? [JSON.parse(readFileSync(join(PROJECT, schema), "utf8")) as Said]
    : [],
);

/** The schema whose fields are the ones a body has: the resource's, whatever it is called. */
export const schemaOf = (body: Body): Said =>
  schemas.find(({ properties }) =>
    Object.keys(body).every((field) => properties?.[field] !== undefined),
  ) ?? {};

/** The text a body holds as a person would read it back: a line of it, and not a choice, a date or a key, which are shown as something else. */
export const wordsOf = (body: Body): readonly string[] => {
  const { properties } = schemaOf(body);

  return Object.entries(body).flatMap(([field, value]) =>
    typeof value === "string" &&
    properties?.[field] !== undefined &&
    properties[field].enum === undefined &&
    properties[field].format === undefined
      ? [value]
      : [],
  );
};

const letters = (words: string): readonly string[] => [
  ...words.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""),
];

/** Words as a name on the screen may have them: `dueOn` is "Due On", and "due on". */
const spelled = (words: string): string => letters(words).join("[^\\p{L}\\p{N}]*");

const anyOf = (names: readonly string[], end: string): RegExp =>
  new RegExp(`^[^\\p{L}\\p{N}]*(?:${names.map(spelled).join("|")})${end}`, "iu");

const exactly = (names: readonly string[]): RegExp => anyOf(names, "[^\\p{L}\\p{N}]*$");

/** One of several, from the name of them all: "Claimants", and a control called "Claimant". */
const oneOf = (names: readonly string[]): readonly string[] =>
  names.flatMap((name) => [
    name,
    name.replace(/s$/i, ""),
    name.replace(/es$/i, ""),
    name.replace(/ies$/i, "y"),
  ]);

/** The names a field may go by: its title, its own name, and what it points at without the `Id`. */
export const namesOf = (field: string, said: Said | undefined): readonly string[] => [
  ...(said?.title === undefined ? [] : [said.title]),
  field,
  ...(/.[iI][dD]$/.test(field) ? [field.slice(0, -2)] : []),
];

const TYPED = ["textbox", "spinbutton", "checkbox", "switch", "searchbox"] as const;

/**
 * The control for a field: the one of that name, by role. A box that offers
 * choices may say after its name what it holds now ("Priority Low").
 *
 * Two of one name (a section's Name beside the record's own), or none (a
 * field given a title in a schema written in code), are told by the `name`
 * the control was given, which is the field's path. Whether it has a name a
 * person can call it by is asked of every control: see `look.ts`.
 */
const controlFor = async (
  form: Locator,
  path: string,
  names: readonly string[],
): Promise<Locator | undefined> => {
  const typed = TYPED.map((role) => form.getByRole(role, { name: exactly(names) }));
  const called = typed.reduce(
    (all, one) => all.or(one),
    form.getByRole("combobox", { name: anyOf(names, "(?![\\p{L}\\p{N}])") }),
  );
  if ((await called.count()) === 1) return called;

  const named = form.locator(`[name="${path}"]:visible:not([aria-hidden="true"])`);
  if ((await named.count()) === 1) return named;

  return (await called.count()) > 1 ? called.first() : undefined;
};

/** A moment as a control for one takes it: the time on this machine's clock, to the minute. */
const localMoment = (value: string): string => {
  const at = new Date(value);

  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** Picks a choice from a box that is open: the one called for the value, or the one in its place. */
const pick = async (page: Page, value: unknown, said: Said | undefined): Promise<void> => {
  const options = page.getByRole("option");
  await options.first().waitFor();

  const called = page.getByRole("option", { name: exactly([String(value)]) });
  if ((await called.count()) === 1) return called.click();

  // A choice may be called something else on the screen ("US dollar", for
  // USD). They are in the schema's order, after one for none of them where
  // the field may be left empty.
  const place = said?.enum?.indexOf(value) ?? -1;
  const before = (await options.count()) - (said?.enum?.length ?? 0);

  if (place === -1) {
    throw new Error(
      `none of the choices offered is called "${String(value)}": ${(await options.allTextContents()).join(", ")}`,
    );
  }

  return options.nth(before + place).click();
};

/** Puts a value in a control, by what kind of control it is. Answers with the text it typed, where a person would read it back. */
const put = async (
  page: Page,
  control: Locator,
  value: unknown,
  said: Said | undefined,
): Promise<readonly string[]> => {
  const { tag, type, role } = await control.evaluate((element) => ({
    tag: element.tagName,
    type: element.getAttribute("type") ?? "",
    role: element.getAttribute("role") ?? "",
  }));

  if (typeof value === "boolean") {
    await control.setChecked(value);
    return [];
  }

  // A record picked by what it is called. The one it is to be is the only one
  // there is, or as good as any other.
  if (role === "combobox" && tag === "INPUT") {
    await control.click();
    await page.getByRole("option").first().click();
    return [];
  }

  if (tag === "SELECT") {
    await control.selectOption(String(value));
    return [];
  }

  if (role === "combobox") {
    await control.click();
    await pick(page, value, said);
    await page.getByRole("listbox").waitFor({ state: "hidden" });
    return [];
  }

  await control.fill(type === "datetime-local" ? localMoment(String(value)) : String(value));

  return typeof value === "string" && (type === "" || type === "text") ? [value] : [];
};

/** Fills in one field, or each part of one that has parts. Answers with the text it typed. */
const fillField = async (
  page: Page,
  form: Locator,
  resource: string,
  path: string,
  names: readonly string[],
  said: Said | undefined,
  value: unknown,
): Promise<readonly string[]> => {
  if (value === undefined || value === null || LEFT_OUT.includes(`${resource}.${path}`)) return [];

  if (Array.isArray(value)) {
    return value.reduce<Promise<readonly string[]>>(async (before, item: unknown, index) => {
      const typed = await before;
      const row = `${path}.${index}`;
      const there = form.locator(`[name="${row}"], [name^="${row}."]`);

      if ((await there.count()) === 0) {
        await form
          .getByRole("button", {
            name: anyOf(
              oneOf(names).map((name) => `add ${name}`),
              "$",
            ),
          })
          .click();
      }

      return [
        ...typed,
        ...(await fillField(page, form, resource, row, oneOf(names), said?.items, item)),
      ];
    }, Promise.resolve([]));
  }

  if (typeof value === "object") {
    return Object.entries(value).reduce<Promise<readonly string[]>>(
      async (before, [part, held]: [string, unknown]) => {
        const typed = await before;
        const inside = said?.properties?.[part];

        return [
          ...typed,
          ...(await fillField(
            page,
            form,
            resource,
            `${path}.${part}`,
            namesOf(part, inside),
            inside,
            held,
          )),
        ];
      },
      Promise.resolve([]),
    );
  }

  const control = await controlFor(form, path, names);

  if (control === undefined) {
    throw new Error(
      `The form has no control called ${names.map((name) => `"${name}"`).join(" or ")}, for "${path}" of ${resource}. If it is meant to have none, say so in LEFT_OUT, in test/browser/form.ts.`,
    );
  }

  return put(page, control, value, said);
};

/** Fills in a form from a body, a field at a time. Answers with the text it typed. */
export const fillForm = (
  page: Page,
  form: Locator,
  resource: string,
  body: Body,
): Promise<readonly string[]> => {
  const { properties } = schemaOf(body);

  return Object.entries(body).reduce<Promise<readonly string[]>>(
    async (before, [field, value]) => [
      ...(await before),
      ...(await fillField(
        page,
        form,
        resource,
        field,
        namesOf(field, properties?.[field]),
        properties?.[field],
        value,
      )),
    ],
    Promise.resolve([]),
  );
};

/**
 * The box a list is narrowed by a field in, where the field points at another record and
 * is picked by what that one is called. Nothing where the controls over the list have none.
 */
export const pickedOver = async (
  controls: Locator,
  field: string,
  body: Body,
): Promise<Locator | undefined> => {
  const control = await controlFor(
    controls,
    field,
    namesOf(field, schemaOf(body).properties?.[field]),
  );
  const picks = await control?.evaluate(
    (element) => element.getAttribute("role") === "combobox" && element.tagName === "INPUT",
  );

  return picks === true ? control : undefined;
};

/** The box a person types a field's value in, or nothing where it is picked, switched or not there. */
export const typedIn = async (
  form: Locator,
  field: string,
  body: Body,
): Promise<Locator | undefined> => {
  const control = await controlFor(form, field, namesOf(field, schemaOf(body).properties?.[field]));
  if (control === undefined) return undefined;

  const free = await control.evaluate(
    (element) =>
      element.getAttribute("role") !== "combobox" &&
      (element instanceof HTMLTextAreaElement ||
        (element instanceof HTMLInputElement &&
          ["text", "email", "url", "tel", "number", "password"].includes(element.type))),
  );

  return free ? control : undefined;
};
