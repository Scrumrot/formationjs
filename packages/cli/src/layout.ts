import type { Diagnostic, FieldNode, FormLayout, Outcome } from "@formationjs/core";
import { columnFields, detailFields, failed, laidOut, ok } from "@formationjs/core";
import type { FormSectionConfig, ResourceLayout, UnderConfig } from "@formationjs/project";
import type { Resource } from "@formationjs/resource";
import { filterFields, supports } from "@formationjs/resource";

/**
 * A resource's layout, held against the resource: the one part of reading a
 * layout that needs its schema.
 *
 * The file's reader (`parseLayout` in `@formationjs/project`) has already held
 * a layout to everything it can be held to without one: its keys, how many
 * columns a section has, that a field is named once. What is left is whether
 * each name is a field, and one this part of the app can show. That is asked
 * here, once the schema is read and the resource is known, and answered at
 * the place in the config the name was written.
 */

/**
 * A layout as a resource is asked for it: what the config says, and where in
 * the config it says it (`resources.2.layout`), for what is said of it.
 */
export type AskedLayout = ResourceLayout & Readonly<{ at: readonly string[] }>;

const nameOf = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

const invalid = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  path,
});

const listed = (names: readonly string[]): string =>
  names.length === 0 ? "none" : names.map((name) => `"${name}"`).join(", ");

/**
 * Why a name is not one of `shown`, as far as can be told from the fields
 * there are: a field that is not shown here, a field inside a group, or no
 * field at all. `apart` is what to say of the first, and `inside` of the second.
 */
const whyNot = (
  name: string,
  all: readonly FieldNode[],
  apart: string,
  of: string,
  inside = "Only a top-level field is placed, by its own name: a group is one unit, laid out inside as it always is.",
): string =>
  all.some((field) => nameOf(field) === name)
    ? apart
    : name.includes(".")
      ? inside
      : `${of} has no field of that name.`;

/**
 * The form's layout, or what is wrong with it.
 *
 * `fields` are the form's: what a client may send, less what the form is
 * given (`givenFieldsOf`). `all` are the resource's,
 * the server's own among them, so that a name the form does not have can be
 * told from one nothing has: `createdAt` is a field, and has no control
 * because nobody types it.
 *
 * Said with it, where it is sound: the fields of the form that no section
 * names. They are drawn after the sections (`laidOut`), so nothing is lost,
 * and the run says which so that nobody finds out by looking for a field
 * where they did not put it.
 */
export const formLayoutOf = (
  sections: readonly FormSectionConfig[],
  fields: readonly FieldNode[],
  all: readonly FieldNode[],
  resource: string,
  at: readonly string[],
): Outcome<FormLayout> => {
  const shown = fields.map(nameOf);
  const problems = sections.flatMap((section, index) =>
    section.fields.flatMap((name, place) =>
      shown.includes(name)
        ? []
        : [
            invalid(
              `"${name}" is not a field of ${resource}'s form. ${whyNot(
                name,
                all,
                "It is one the server fills in, so the form has no control for it.",
                resource,
              )} The form's fields: ${listed(shown)}.`,
              [...at, "form", String(index), "fields", String(place)],
            ),
          ],
    ),
  );

  if (problems.length > 0) return failed(problems);

  const layout: FormLayout = {
    sections: sections.map((section) => ({
      ...(section.title === undefined ? {} : { title: section.title }),
      columns: section.columns ?? 1,
      fields: section.fields,
      wide: section.wide ?? [],
    })),
  };
  const unplaced = laidOut(fields, layout).unplaced.map(nameOf);

  return ok(
    layout,
    unplaced.length === 0
      ? []
      : [
          {
            severity: "info",
            code: "project/layout-unplaced",
            message: `${resource}'s form has ${unplaced.length === 1 ? "a field" : "fields"} that no section of its layout names: ${listed(unplaced)}. ${unplaced.length === 1 ? "It is" : "They are"} drawn after the sections, in the schema's order. Name ${unplaced.length === 1 ? "it" : "each"} in a section to place ${unplaced.length === 1 ? "it" : "them"}.`,
            path: [...at, "form"],
          },
        ],
  );
};

/**
 * The fields the form is given and draws no control for, or what is wrong
 * with the choice of them.
 *
 * Any field a client may send can be one, required or not. One the server
 * fills in cannot: nothing sends it, so there is nothing to give it to.
 */
export const givenFieldsOf = (
  given: readonly string[],
  fields: readonly FieldNode[],
  all: readonly FieldNode[],
  resource: string,
  at: readonly string[],
): Outcome<readonly string[]> => {
  const sent = fields.map(nameOf);
  const problems = given.flatMap((name, place) =>
    sent.includes(name)
      ? []
      : [
          invalid(
            `"${name}" cannot be given to ${resource}'s form. ${whyNot(
              name,
              all,
              "It is one the server fills in, so nothing sends it: leave it out.",
              resource,
              "Only a top-level field is given, by its own name: a group is given whole.",
            )} The fields that can be: ${listed(sent)}.`,
            [...at, "given", String(place)],
          ),
        ],
  );

  return problems.length > 0 ? failed(problems) : ok(given);
};

/**
 * What is said of the fields a choice of columns or of details leaves out, as
 * it is of a field no section of a form names. The choice stands and nothing is
 * wrong with it. But a field added to the schema later is in none of the lists
 * written before it, and one that went missing without a word is looked for in
 * the wrong place: in the service, in the database, in the sync that wrote it.
 *
 * Only of the fields a client sends (`sent`), less those the form is given. The
 * key and the stamps are there from the first sync, and a field that is given is
 * named in the layout already: each is left out on purpose.
 */
const leftOut = (
  shown: readonly string[],
  chosen: readonly string[],
  sent: readonly FieldNode[],
  said: (one: boolean, names: string) => string,
  path: readonly string[],
): readonly Diagnostic[] => {
  const names = sent.map(nameOf).filter((name) => shown.includes(name) && !chosen.includes(name));

  return names.length === 0
    ? []
    : [
        {
          severity: "info",
          code: "project/layout-unplaced",
          message: said(names.length === 1, listed(names)),
          path,
        },
      ];
};

/**
 * The table's columns, or what is wrong with the choice of them. `sent` are
 * the fields a client sends, for what is said of one left out (`leftOut`).
 *
 * A column is a field with a line of text to show, or a group that is always
 * there and has one (`columnFields`). A list, or a group that may be absent,
 * has none, and naming it would be asking for a column nothing could fill.
 */
export const listColumnsOf = (
  columns: readonly string[],
  sent: readonly FieldNode[],
  all: readonly FieldNode[],
  resource: string,
  at: readonly string[],
): Outcome<readonly string[]> => {
  // On the wire, as a table's rows are: every table here is typed by a client.
  const shown = columnFields(all, true);
  const problems = columns.flatMap((name, place) =>
    shown.includes(name)
      ? []
      : [
          invalid(
            `"${name}" cannot be a column of ${resource}'s table. ${whyNot(
              name,
              all,
              "A cell shows one line of text, and it has none to show.",
              resource,
            )} The fields that can be: ${listed(shown)}.`,
            [...at, "list", String(place)],
          ),
        ],
  );

  return problems.length > 0
    ? failed(problems)
    : ok(
        columns,
        leftOut(
          shown,
          columns,
          sent,
          (one, names) =>
            `${resource}'s table has no column for ${one ? "a field" : "fields"} that its layout does not name: ${names}. Name ${one ? "it" : "each"} in "list" to show ${one ? "it" : "them"}.`,
          [...at, "list"],
        ),
      );
};

/**
 * The fields a record read on its own shows, or what is wrong with the
 * choice of them. It shows what a table cannot (a list, a group that may be
 * absent), so what is refused is what it has no way to draw either: a
 * secret, a file, a value whose several shapes nothing tells apart. `sent` is
 * as `listColumnsOf` has it.
 */
export const detailsShownOf = (
  details: readonly string[],
  sent: readonly FieldNode[],
  all: readonly FieldNode[],
  resource: string,
  at: readonly string[],
  /** Whether the record leaves out what is blank, and with it a group that has nothing to show. */
  hideBlank = false,
): Outcome<readonly string[]> => {
  // On the wire, as the table's rows are: it is handed one of them.
  const shown = detailFields(all, true, hideBlank);
  const problems = details.flatMap((name, place) =>
    shown.includes(name)
      ? []
      : [
          invalid(
            `"${name}" cannot be among ${resource}'s details. ${whyNot(
              name,
              all,
              "It holds nothing that can be shown as text.",
              resource,
            )} The fields that can be: ${listed(shown)}.`,
            [...at, "details", String(place)],
          ),
        ],
  );

  return problems.length > 0
    ? failed(problems)
    : ok(
        details,
        leftOut(
          shown,
          details,
          sent,
          (one, names) =>
            `A record of ${resource} is shown without ${one ? "a field" : "fields"} that its layout does not name: ${names}. Name ${one ? "it" : "each"} in "details" to show ${one ? "it" : "them"}.`,
          [...at, "details"],
        ),
      );
};

/**
 * What is wrong with the lists a record is to have under it, held against every
 * resource of the project: each named at the place in the config it was written.
 *
 * A resource may be listed under itself, the cards a card is split into: its page
 * for one record draws no form of its own, so there is nothing for the list's to
 * be in the way of.
 *
 * `resources` are those that read as one. An entry whose schema did not is said by
 * its own refusal, and `whole` is then `false`: a list that names it is not told
 * that there is no such resource, since there may be.
 */
export const underProblems = (
  under: readonly UnderConfig[],
  parent: Resource,
  resources: readonly Resource[],
  project: Readonly<{
    app: boolean;
    ownRoutes: boolean;
    whole: boolean;
    /** The paths of the resources whose list is followed. */
    followed: readonly string[];
  }>,
  at: readonly string[],
): readonly Diagnostic[] => {
  // Said once, of the key: no change to one of the lists would mend it.
  const cannot = !project.app
    ? `"under" draws the page of one resource inside the page of another, and the module that does that is the one "app" under "web" names. This project has none. Set it (such as "src/web/pages.tsx", with "list" as "page"), or leave "under" out.`
    : !project.ownRoutes
      ? `"under" asks a list for the records that point at one, and this project calls routes that are somebody else's: which of their parameters narrows a list, and how, their description does not say. Leave "under" out.`
      : !(supports(parent, "list") && supports(parent, "read"))
        ? `${parent.name} has no page for one record, so there is nowhere to draw a list under one: that page takes the operations "list" and "read". Add ${[
            ...(supports(parent, "list") ? [] : ['"list"']),
            ...(supports(parent, "read") ? [] : ['"read"']),
          ].join(" and ")} to its operations, or leave "under" out.`
        : undefined;

  if (cannot !== undefined) return [invalid(cannot, at)];

  return under.flatMap(({ list, by, as }, place) => {
    const here = [...at, String(place)];
    const child = resources.find(({ slug }) => slug === list);

    if (child === undefined) {
      return project.whole
        ? [
            invalid(
              `"${list}" is the path of no resource in this config, so there is nothing to list. A resource is named here as its address is spelled. The resources: ${listed(resources.map(({ slug }) => slug))}.`,
              [...here, "list"],
            ),
          ]
        : [];
    }
    if (!supports(child, "list")) {
      return [
        invalid(
          `${child.name} cannot be listed, so there is no list of its records to draw under a ${parent.name}. Add "list" to its operations, or leave this out.`,
          [...here, "list"],
        ),
      ];
    }

    const pointing = child.references.filter(({ to }) => to.name === parent.name);

    if (!pointing.some(({ field }) => field === by)) {
      return [
        invalid(
          `"${by}" is not a field of ${child.name} that points at a ${parent.name}. ${
            child.references.some(({ field }) => field === by)
              ? "It points at another resource."
              : whyNot(
                  by,
                  child.fields,
                  `It is a field, and its schema does not say whose key it holds: "x-formation-references": "${parent.name}" says so.`,
                  child.name,
                  "Only a top-level field points at a record.",
                )
          } The fields that do: ${listed(pointing.map(({ field }) => field))}.`,
          [...here, "by"],
        ),
      ];
    }

    const narrowing = filterFields(child).map(({ name }) => name);

    if (!narrowing.includes(by)) {
      return [
        invalid(
          `The list of ${child.name} cannot be narrowed by "${by}", so it cannot be held to one ${parent.name}. A list is narrowed by a field a client sends, and not by one the server fills in or one named as something else the list is asked by. The fields that can be: ${listed(pointing.map(({ field }) => field).filter((field) => narrowing.includes(field)))}.`,
          [...here, "by"],
        ),
      ];
    }

    // Drawn without it, a stream would be the records there were when the page was
    // opened, with nothing on it to say that it had stopped there.
    return as !== "stream" || project.followed.includes(list)
      ? []
      : [
          invalid(
            `"stream" draws each ${child.name} as it is stored, which it is told of by following their list, and that list is not followed. Add "follow": true to the resource at "${list}", beside its "schema", or leave "as" out to have them as a list.`,
            [...here, "as"],
          ),
        ];
  });
};

const FORM_NEEDS =
  'no form was written for it: that takes "state" under "web", and a resource that can be created or updated. The layout does nothing.';

/**
 * The parts that lay out a thing and do nothing where it is not written. Not
 * `under`, which names another resource: where it cannot be drawn it is refused,
 * as any name that leads nowhere is (`underProblems`).
 */
type LayoutPart = Exclude<keyof ResourceLayout, "under">;

/** What is said of each part, of a resource by its name. A record, so that a new part has to say. */
const UNUSED: Readonly<Record<LayoutPart, (resource: string) => string>> = {
  form: (resource) => `"layout" lays out ${resource}'s form, and ${FORM_NEEDS}`,
  given: (resource) => `"layout" names what ${resource}'s form is given, and ${FORM_NEEDS}`,
  list: (resource) =>
    `"layout" names the columns of ${resource}'s table, and no table was written for it: that takes "list" under "web", and a resource that can be listed. The layout does nothing.`,
  details: (resource) =>
    `"layout" names what a record of ${resource} shows, and nothing that shows one was written for it: that takes "list" as "page" under "web", and a resource that can be listed. The layout does nothing.`,
  detailsBlank: (resource) =>
    `"layout" says what a record of ${resource} shows of a blank field, and nothing that shows one was written for it: that takes "list" as "page" under "web", and a resource that can be listed. The layout does nothing.`,
};

/**
 * What is said of a layout for something that was not written: a form's
 * sections where the resource got no form, a table's columns where it got no
 * table. Said and not refused, as a rule that covers no operation is: it is
 * what a layout looks like that was kept after `web` changed, and nothing is
 * wrong with what was generated.
 */
export const layoutUnused = (
  part: LayoutPart,
  resource: string,
  at: readonly string[],
): Diagnostic => ({
  severity: "warning",
  code: "project/config-invalid",
  message: UNUSED[part](resource),
  path: [...at, part],
});
