import type { Locator, Page } from "@playwright/test";

import { configured, written } from "./project";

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

/** A part of a JSON Schema, as far as a field's title, its choices and the shapes it may have are read from it. */
type Said = Readonly<{
  type?: string | readonly string[];
  title?: string;
  format?: string;
  const?: unknown;
  enum?: readonly unknown[];
  properties?: Readonly<Record<string, Said>>;
  items?: Said;
  oneOf?: readonly Said[];
  anyOf?: readonly Said[];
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
  schema !== undefined && schema.endsWith(".json") ? [written(schema) as Said] : [],
);

/** The one of some schemas that has every field a value has. */
const thatHas = (among: readonly Said[], value: object): Said | undefined =>
  among.find(({ properties }) =>
    Object.keys(value).every((field) => properties?.[field] !== undefined),
  );

/** The schema whose fields are the ones a body has: the resource's, whatever it is called. */
export const schemaOf = (body: Body): Said => thatHas(schemas, body) ?? {};

/**
 * Text a person would read back, beside the top-level field it is of: a part
 * of a group or an item of a list is its field's. A record's own page may be
 * told which fields to show ("details", under "layout"), and what is looked
 * for on it is then the text of those.
 */
export type Typed = Readonly<{ field: string; word: string }>;

/**
 * The text a body holds as a person would read it back: a line of it, and not
 * a choice, a date or a key, which are shown as something else. Only of a
 * field its schema says is text. One that may have one of several shapes says
 * so in place of a type, and no page that shows a record draws it.
 */
export const wordsOf = (body: Body): readonly Typed[] => {
  const { properties } = schemaOf(body);

  return Object.entries(body).flatMap(([field, value]) => {
    const said = properties?.[field];

    return typeof value === "string" &&
      [said?.type].flat().includes("string") &&
      said?.enum === undefined &&
      said?.const === undefined &&
      said?.format === undefined
      ? [{ field, word: value }]
      : [];
  });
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
 * What a kit draws in place of a control that it hides, by the path the
 * hidden one was given: a box of choices, and in one kit a switch. The two
 * are side by side, and the one that is drawn says no path.
 */
const drawnFor = (form: Locator, path: string): Locator =>
  form
    .locator(`[name="${path}"][aria-hidden="true"]`)
    .locator("..")
    .locator('[role="combobox"], [role="switch"], [role="checkbox"]');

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

  const drawn = drawnFor(form, path);
  if ((await drawn.count()) === 1) return drawn;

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

/** What is said of the shape a value has, where its field may have one of several: a list, or the fields it is made of. */
const shapeOf = (said: Said | undefined, value: object): Said | undefined => {
  const shapes = said?.oneOf ?? said?.anyOf ?? [];

  return Array.isArray(value)
    ? shapes.find(({ items }) => items !== undefined)
    : thatHas(shapes, value);
};

/**
 * Says which of several shapes a value has, in the box that asks it. Answers
 * with what is left of the value to fill in.
 *
 * A choice is called for the word that tells its shape from the others, so
 * the part that says which is the first whose value is what a choice is
 * called. The box is the one control that part has. A list is the last choice
 * there is, after the words that may stand in its place.
 */
const pickShape = async (page: Page, box: Locator, value: object): Promise<object> => {
  await box.click();

  const options = page.getByRole("option");
  await options.first().waitFor();

  const offered = await options.allTextContents();
  const [shape] = Array.isArray(value)
    ? [{ part: undefined, place: offered.length - 1 }]
    : Object.entries(value).flatMap(([part, held]: [string, unknown]) =>
        offered.flatMap((name, place) =>
          exactly([String(held)]).test(name) ? [{ part, place }] : [],
        ),
      );

  if (shape === undefined) {
    throw new Error(
      `none of the shapes offered is the one of ${JSON.stringify(value)}: ${offered.join(", ")}`,
    );
  }

  await options.nth(shape.place).click();
  await page.getByRole("listbox").waitFor({ state: "hidden" });

  return Array.isArray(value)
    ? value
    : Object.fromEntries(Object.entries(value).filter(([part]) => part !== shape.part));
};

/** Fills in each item of a field that is a list, or each part of one that has parts. Answers with the text it typed. */
const fillParts = async (
  page: Page,
  form: Locator,
  resource: string,
  path: string,
  names: readonly string[],
  said: Said | undefined,
  value: object,
): Promise<readonly string[]> => {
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
};

/** Fills in one field, or each part of one that has parts. Answers with the text it typed that a page which shows the record draws. */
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

  if (typeof value === "object") {
    const box = drawnFor(form, path);

    // The controls of a group or a list are its parts', and none is at its
    // own path. One that is there asks which of several shapes the field has.
    if ((await box.count()) === 0) {
      return fillParts(page, form, resource, path, names, said, value);
    }

    const shape = shapeOf(said, value);

    await fillParts(
      page,
      form,
      resource,
      path,
      shape?.title === undefined ? names : [shape.title, ...names],
      shape,
      await pickShape(page, box, value),
    );

    // It is held to what the service answers, and not read back: a page that
    // shows a record leaves out a field that may have one of several shapes.
    return [];
  }

  const control = await controlFor(form, path, names);

  if (control === undefined) {
    throw new Error(
      `The form has no control called ${names.map((name) => `"${name}"`).join(" or ")}, for "${path}" of ${resource}. If it is meant to have none, say so in LEFT_OUT, in test/browser/form.ts.`,
    );
  }

  return put(page, control, value, said);
};

/** Fills in a form from a body, a field at a time. Answers with the text it typed, each beside the field it was typed for. */
export const fillForm = (
  page: Page,
  form: Locator,
  resource: string,
  body: Body,
): Promise<readonly Typed[]> => {
  const { properties } = schemaOf(body);

  return Object.entries(body).reduce<Promise<readonly Typed[]>>(
    async (before, [field, value]) => [
      ...(await before),
      ...(
        await fillField(
          page,
          form,
          resource,
          field,
          namesOf(field, properties?.[field]),
          properties?.[field],
          value,
        )
      ).map((word) => ({ field, word })),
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
