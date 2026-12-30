import type { StreamBinding, UiAdapter } from "./adapters.js";
import { assembleDetails, detailFields, heldIn } from "./assemble-details.js";
import { cellOf, dateFormatSetup, lastSegment } from "./cell.js";
import type { ComponentIR, ComponentModule, Expr, ImportMap } from "./component-ir.js";
import {
  binary,
  call,
  cond,
  element,
  exprProp,
  isDefined,
  lit,
  member,
  object,
  ref,
  staticProp,
} from "./component-ir.js";
import type { FieldNode } from "./form-ir.js";

/**
 * The records that point at one other, drawn as a stream: a conversation, a log. Oldest
 * first, each new one under the last as it comes, and the form they are made with under
 * them.
 *
 * What it does is a hook's, as a page's is. What is decided here is what one record
 * says: a line of who and when, where the schema tells of both, then its own words,
 * then whatever else it holds, each under its name.
 *
 * It is not the component a record is read in on its own (`<Name>Details`). That one
 * names every field and says of each blank that it is blank, which is right for a record
 * somebody opened. Of twenty under one another it is twenty times "Body" and twenty
 * times "Urgent: No". The rest of the record is drawn by the same walk of the same
 * fields all the same (`assembleDetails`, with `among`), so a value reads as it does
 * anywhere else.
 */

export type StreamInput = Readonly<{
  /** The entity's name, which the component's is built on: `Message`. */
  name: string;
  /** What its records are called, as a heading: `Messages`. */
  title: string;
  /** One of them, and many, as they are said mid-sentence. */
  noun: string;
  plural: string;
  fields: readonly FieldNode[];
  record: Readonly<{ type: string; from: string }>;
  /** The property of a record that is its key. */
  key: string;
  /** The field that says when a record was made, which the stream is in the order of. */
  stamp: string;
  /** The field that says when one was last changed, where there is one. */
  change?: string;
  /** The field the server writes who made a record into, where there is one. */
  creator?: string;
  /** The fields the stream may be under a record by: one of them is the same on every record. */
  by: readonly string[];
  /** The fields a layout chose for a record read on its own, in order. Absent where none did. */
  shown?: readonly string[];
  /** The fields that point at another resource's record, which the hook asks about. */
  related?: readonly string[];
  client: Readonly<{ type: string; from: string }>;
  /** The form a record is made with, where one is made here. `given` as for a list page's. */
  form?: Readonly<{ component: string; from: string; given?: true }>;
  state: StreamBinding;
}>;

export type AssembledStream = Readonly<{
  componentName: string;
  module: ComponentModule;
  imports: ImportMap;
}>;

const STREAM = "stream";
const RECORD = "record";
const ME = "me";

const handle = (name: string): Expr => member(ref(STREAM), name);

/** The key, where the service makes it: 36 characters that say nothing to anybody. */
const madeKey = (field: FieldNode, key: string): boolean =>
  lastSegment(field) === key &&
  field.readOnly === true &&
  field.shape.kind === "string" &&
  field.shape.format === "uuid";

/**
 * The fields a record says beside who and when, by name, in order. A layout's choice of
 * them is kept. With none, every one there is but for what the service keeps for itself.
 */
export const streamFields = (
  input: Pick<StreamInput, "fields" | "key" | "stamp" | "change" | "creator" | "by" | "shown">,
): readonly string[] => {
  // On the line over it already, or the same on all of them.
  const said = [
    input.stamp,
    ...(input.creator === undefined ? [] : [input.creator]),
    ...(input.by.length === 1 ? input.by : []),
  ];

  return (
    input.shown ??
    input.fields
      .filter((field) => !madeKey(field, input.key) && lastSegment(field) !== input.change)
      .map(lastSegment)
  ).filter((name) => !said.includes(name));
};

/** Whether a field is a record's own words: text somebody wrote, and not an address or a key. */
const isWords = (field: FieldNode, related: readonly string[]): boolean =>
  field.shape.kind === "string" &&
  field.shape.format === undefined &&
  !related.includes(lastSegment(field));

export const assembleStream = (input: StreamInput, ui: UiAdapter): AssembledStream => {
  const componentName = `${input.name}Stream`;
  const { state, creator, form } = input;
  const related = input.related ?? [];
  const record = ref(RECORD);
  const fieldOf = (name: string): FieldNode | undefined =>
    input.fields.find((field) => lastSegment(field) === name);
  const drawable = detailFields(input.fields, true, true);
  const names = streamFields(input).filter((name) => drawable.includes(name));
  const lead = names
    .flatMap((name) => input.fields.filter((field) => lastSegment(field) === name))
    .find((field) => isWords(field, related) && !input.by.includes(lastSegment(field)));
  const rest = names.filter((name) => lead === undefined || name !== lastSegment(lead));
  const details =
    rest.length === 0
      ? undefined
      : assembleDetails(
          {
            name: componentName,
            noun: input.noun,
            fields: input.fields,
            record: { ...input.record, wire: true },
            shown: rest,
            ...(related.length === 0 ? {} : { related }),
            among: { without: input.by.length > 1 ? input.by : [] },
          },
          ui,
        );
  const stamp = fieldOf(input.stamp);
  const madeAt = member(record, input.stamp);
  const when = stamp === undefined ? undefined : cellOf(stamp, madeAt, true);
  const words = lead === undefined ? undefined : member(record, lastSegment(lead));
  const mine =
    creator === undefined
      ? undefined
      : binary("&&", isDefined(ref(ME)), binary("===", member(record, creator), ref(ME)));
  const leadHeld = lead === undefined || words === undefined ? undefined : heldIn(lead, words);
  const takesRelated = details !== undefined && details.related.length > 0;
  const several = input.by.length > 1 && rest.some((name) => input.by.includes(name));

  const root: ComponentIR = {
    name: componentName,
    doc: `The ${input.plural} that point at one record, as a stream: oldest first, and each new one under the last as it is stored, by whoever.${
      form === undefined
        ? ""
        : ` Under them, always open, is the form a ${input.noun} is made with.`
    } Everything it does is in \`${state.hook}\`; this is what it looks like. It is a part of that record's page and has no \`h1\`.`,
    props: [
      {
        name: "client",
        type: input.client.type,
        uses: [input.client.type],
        optional: false,
        doc: "The routes, called. Make it once, outside the component or in a `useMemo`: a new client begins anew.",
      },
      {
        name: "under",
        type: state.underType,
        uses: [state.underType],
        optional: false,
        doc: `The record the ${input.plural} are of. Another one begins anew.`,
      },
      ...(creator === undefined
        ? []
        : [
            {
              name: ME,
              type: "string | undefined",
              optional: true,
              doc: `Who is looking, as the service writes them into a ${input.noun}: their own are set apart. Left out, none is.`,
            },
          ]),
      ...(state.mayType === undefined
        ? []
        : [
            {
              name: "may",
              type: state.mayType,
              uses: [state.mayType],
              optional: true,
              defaultValue: object({}),
              doc: "What whoever is looking may do: the form is left out for somebody who may not create. It decides what is drawn and nothing else, and the routes hold the rules. Left out, the form is drawn.",
            },
          ]),
      ...(state.related === undefined
        ? []
        : [
            {
              name: "related",
              type: state.related.type,
              uses: [state.related.type],
              optional: true,
              doc: `For each field whose value is another record's key, that resource's client (and, where there is one, how to link to one of its records): each ${input.noun} then shows what it points at by what that is called. Left out, every key is shown as it is.`,
            },
          ]),
    ],
    setup: [
      {
        name: STREAM,
        init: call(ref(state.hook), [
          object({
            client: ref("client"),
            under: ref("under"),
            ...(state.mayType === undefined ? {} : { may: ref("may") }),
            ...(state.related === undefined ? {} : { related: ref("related") }),
          }),
        ]),
      },
      ...dateFormatSetup([when?.format]),
    ],
    root: ui.stream({
      title: input.title,
      standing: { said: handle("standing"), again: handle("goOn"), label: "Go on" },
      problem: handle("problem"),
      reload: handle("retry"),
      earlier: {
        handler: handle("earlier"),
        label: cond(
          handle("asking"),
          lit(`Loading earlier ${input.plural}...`),
          lit(`Earlier ${input.plural}`),
        ),
      },
      loading: { shown: handle("loading"), label: `Loading ${input.plural}...` },
      empty: { shown: handle("empty"), words: `No ${input.plural} yet.` },
      log: { box: handle("box"), scrolled: handle("scrolled"), busy: handle("asking") },
      records: handle("records"),
      record: RECORD,
      key: member(record, input.key),
      ...(mine === undefined ? {} : { mine }),
      ...(mine === undefined || creator === undefined
        ? {}
        : { who: cond(mine, lit("You"), member(record, creator)) }),
      when: { stored: madeAt, shown: when?.cell ?? madeAt },
      ...(words === undefined
        ? {}
        : {
            lead: { text: words, ...(leadHeld === undefined ? {} : { present: leadHeld }) },
          }),
      ...(details === undefined
        ? {}
        : {
            body: element(details.componentName, [
              exprProp(RECORD, record),
              ...(takesRelated ? [exprProp("related", handle("related"))] : []),
              ...(several ? [exprProp("without", handle("heldBy"))] : []),
            ]),
          }),
      ...(form === undefined
        ? {}
        : {
            form: {
              given:
                state.sometimes === true
                  ? binary("&&", isDefined(handle("given")), isDefined(handle("send")))
                  : isDefined(handle("send")),
              label: `New ${input.noun}`,
              box: handle("maker"),
              body: element(form.component, [
                ...(form.given === true ? [exprProp("given", handle("given"))] : []),
                exprProp("onSubmit", handle("send")),
                staticProp("submitLabel", "Send"),
                ...(state.related?.choices === true
                  ? [exprProp("choices", handle("choices"))]
                  : []),
              ]),
            },
          }),
    }),
  };
  const local = { from: `./${state.module}`, typeOnly: true };

  return {
    componentName,
    module: { name: componentName, components: [...(details?.module.components ?? []), root] },
    imports: {
      ...ui.imports,
      ...(details?.imports ?? {}),
      [input.client.type]: { from: input.client.from, typeOnly: true },
      [state.hook]: { from: `./${state.module}`, typeOnly: false },
      [state.underType]: local,
      ...(state.mayType === undefined ? {} : { [state.mayType]: local }),
      ...(state.related === undefined ? {} : { [state.related.type]: local }),
      ...(form === undefined ? {} : { [form.component]: { from: form.from, typeOnly: false } }),
    },
  };
};
