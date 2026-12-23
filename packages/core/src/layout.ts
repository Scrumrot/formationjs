import type { FieldNode } from "./form-ir.js";

/**
 * Layout as data: where a form's fields go, said by whoever shapes the app and
 * not by the order a schema happens to list them in.
 *
 * It is structure and never position. A form is sections, a section is a
 * number of columns and the fields in it, in order, and that is all there is
 * to say: nothing here holds a pixel, a row number or a coordinate. So a
 * layout written for one UI kit is the layout under another, and a field
 * added to the schema later has somewhere to go without anybody touching it
 * (`laidOut`, which never drops one).
 *
 * Only a record's own, top-level fields are placed. A group, a list or a
 * union is one unit, placed by its name and laid out inside as it always was:
 * a layout that reached into one would have to be rewritten each time the
 * schema's nesting changed.
 */

/** How many columns a section may have. Three, since a fourth leaves a control too narrow to type in. */
export type LayoutColumns = 1 | 2 | 3;

export const LAYOUT_COLUMNS: readonly LayoutColumns[] = [1, 2, 3];

/** One section of a form, as its layout says it. */
export type FormSectionLayout = Readonly<{
  /** What stands over the section. Left out, nothing does. */
  title?: string;
  columns: LayoutColumns;
  /** The top-level fields in it, by name, in the order they are drawn. */
  fields: readonly string[];
  /**
   * Those of `fields` that take a whole row of the section, whatever its
   * columns: a paragraph of notes, or a list whose rows need the room.
   */
  wide: readonly string[];
}>;

export type FormLayout = Readonly<{ sections: readonly FormSectionLayout[] }>;

/** One section with its fields found: what a form, or a record read on its own, is drawn from. */
export type LaidOutSection = Readonly<{
  title?: string;
  columns: LayoutColumns;
  cells: readonly Readonly<{ field: FieldNode; wide: boolean }>[];
}>;

export type LaidOut = Readonly<{
  /**
   * The layout's sections, each with its fields, then one more where the
   * layout left fields out: untitled, one column, those fields in the
   * schema's order.
   */
  sections: readonly LaidOutSection[];
  /** The fields no section named, in the schema's order: the last section's. */
  unplaced: readonly FieldNode[];
}>;

const nameOf = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/**
 * A form's fields as its layout places them.
 *
 * A field the layout does not name is never dropped. It goes after the
 * sections, in a last one of its own kind (no title, one column), so that a
 * field added to the schema shows up in the form the next time it is
 * generated, and the layout is then changed to move it or is not.
 *
 * A name that is no field's places nothing here. Whoever reads a layout from
 * a file refuses such a name before this is asked, with the names there are;
 * this only has to be safe to call.
 */
export const laidOut = (fields: readonly FieldNode[], layout: FormLayout): LaidOut => {
  const named = layout.sections.flatMap((section) => section.fields);
  const unplaced = fields.filter((field) => !named.includes(nameOf(field)));

  return {
    sections: [
      ...layout.sections.map((section): LaidOutSection => ({
        ...(section.title === undefined ? {} : { title: section.title }),
        columns: section.columns,
        cells: section.fields.flatMap((name) =>
          fields
            .filter((field) => nameOf(field) === name)
            .map((field) => ({ field, wide: section.wide.includes(name) })),
        ),
      })),
      ...(unplaced.length === 0
        ? []
        : [{ columns: 1 as const, cells: unplaced.map((field) => ({ field, wide: false })) }]),
    ],
    unplaced,
  };
};

/** The most columns any section of a layout has: how wide whatever the form is drawn in has to be. */
export const widestOf = (layout: FormLayout): LayoutColumns =>
  layout.sections.reduce<LayoutColumns>(
    (most, section) => (section.columns > most ? section.columns : most),
    1,
  );
