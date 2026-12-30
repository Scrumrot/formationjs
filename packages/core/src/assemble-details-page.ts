import type { DetailsPageBinding, UiAdapter } from "./adapters.js";
import type { ComponentIR, ComponentModule, Expr, ImportMap } from "./component-ir.js";
import {
  binary,
  call,
  element,
  exprNode,
  exprProp,
  isDefined,
  member,
  object,
  ref,
  when,
} from "./component-ir.js";

/**
 * A page for one record, at an address of its own: `/orders/42`.
 *
 * It is made of what was written already and of nothing of its own, as the
 * list's page is. The record is drawn by the component that draws one in the
 * list's dialog, and fetched by the client's own `read`; what this adds is
 * that the record is asked for by the key in an address, so that a record can
 * be linked to, opened in a tab of its own, and come back to.
 *
 * The page does not know what an address is. It is handed the key as text and
 * a link back to the list, by whoever knows how this app is routed, and that
 * is the only thing it takes from a router: no router is imported here, and
 * the page is the same under any of them.
 */

export type DetailsPageInput = Readonly<{
  /** The entity's name, which the component's is built on: `Order`. */
  name: string;
  /** One of them, as a heading: `Order`, `Purchase order`. */
  title: string;
  /** One of them, as it is said mid-sentence: `order`, `purchase order`. */
  noun: string;
  /** All of them, as the link back to their list is labelled: `Orders`. */
  listTitle: string;
  /** The generated client: the exported type of one, and its module. */
  client: Readonly<{ type: string; from: string }>;
  /** The component that draws one record: its name and its module. */
  details: Readonly<{ component: string; from: string }>;
  /**
   * Given for a page that may have something drawn under its record: the exported
   * type of that record, as the client's module has it. The page then takes
   * `drawUnder`, a function of the record. It is handed what draws a list and does
   * not import it: the list is another resource's, and the page knows of none.
   * Absent, it takes no such prop.
   */
  under?: Readonly<{ record: string }>;
  state: DetailsPageBinding;
}>;

export type AssembledDetailsPage = Readonly<{
  componentName: string;
  module: ComponentModule;
  imports: ImportMap;
}>;

/** Name the page's handle is bound to in the component. */
const PAGE = "page";

const BACK = "back";

const DRAW_UNDER = "drawUnder";

/** What the group of a record's moves is called: each button under it is a word to move the record to. */
const MOVES_LABEL = "Move to";

const handle = (name: string): Expr => member(ref(PAGE), name);

export const assembleDetailsPage = (
  input: DetailsPageInput,
  ui: UiAdapter,
): AssembledDetailsPage => {
  const componentName = `${input.name}DetailsPage`;
  const record = handle("record");
  const related = input.state.related;
  const moves = input.state.moves;
  const under = input.under;

  const root: ComponentIR = {
    name: componentName,
    doc: `One ${input.noun}, as a page of its own: asked for by its key, and drawn by ${input.details.component} once it arrives. Everything it does is in \`${input.state.hook}\`; this is what it looks like. It knows nothing of how the app is routed: whoever draws it hands it the key from the address, and a link back to the list.${
      moves === undefined
        ? ""
        : ` Under the ${input.noun} is a button for each move its state allows now, and what came of the last one pressed.`
    }`,
    props: [
      {
        name: "client",
        type: input.client.type,
        uses: [input.client.type],
        optional: false,
        doc: `The routes, called. Make it once, outside the component or in a \`useMemo\`: a new client is a reason to ask for the ${input.noun} again.`,
      },
      {
        name: "id",
        type: "string",
        optional: false,
        doc: `The key of the ${input.noun} to show, as an address holds it: text, already decoded.`,
      },
      {
        name: BACK,
        // `| undefined` spelled out: whoever draws this may or may not have a
        // list to go back to, and under `exactOptionalPropertyTypes` an
        // optional prop alone would refuse `back={maybe}`.
        type: "Readonly<{ href: string; onClick: (event: MouseEvent<HTMLElement>) => void }> | undefined",
        uses: ["MouseEvent"],
        optional: true,
        doc: "Given, a link back to the list is drawn over the page: where it leads, and what a click on it does (in an app that changes page without loading again, that). Left out, there is no link.",
      },
      ...(related === undefined
        ? []
        : [
            {
              name: "related",
              type: related.type,
              uses: [related.type],
              optional: true,
              doc: `For each field whose value is another record's key, that resource's client (and, where there is one, how to link to one of its records): the ${input.noun} then shows each record it points at by what it is called. Left out, every key is shown as it is.`,
            },
          ]),
      ...(moves === undefined
        ? []
        : [
            {
              name: "may",
              // `| undefined` spelled out, as for `back` and for its reason.
              type: `${moves.mayType} | undefined`,
              uses: [moves.mayType],
              optional: true,
              doc: `Which moves whoever is looking may make: a button is left out for one they may not. It decides which buttons are drawn and nothing else. The routes hold the rules, and a move they refuse is said on this page whatever this says. Left out, every move the ${input.noun}'s state allows is offered.`,
            },
          ]),
      ...(under === undefined
        ? []
        : [
            {
              name: DRAW_UNDER,
              type: `((record: ${under.record}) => ReactNode) | undefined`,
              uses: [under.record, "ReactNode"],
              optional: true,
              doc: `What is drawn under the ${input.noun}, called with it once it has arrived: the lists of the records that point at it. Left out, or where the ${input.noun} did not arrive, nothing is.`,
            },
          ]),
    ],
    setup: [
      {
        name: PAGE,
        init: call(ref(input.state.hook), [
          object({
            client: ref("client"),
            id: ref("id"),
            ...(related === undefined ? {} : { related: ref("related") }),
            ...(moves === undefined ? {} : { may: ref("may") }),
          }),
        ]),
      },
    ],
    root: ui.detailsPage({
      title: input.title,
      back: {
        label: input.listTitle,
        given: isDefined(ref(BACK)),
        href: member(ref(BACK), "href"),
        follow: member(ref(BACK), "onClick"),
      },
      loading: { shown: handle("loading"), label: `Loading ${input.noun}...` },
      problem: handle("problem"),
      reload: handle("reload"),
      // Nothing until it has arrived, and nothing where it did not.
      body: when(
        isDefined(record),
        element(input.details.component, [
          exprProp("record", record),
          ...(related === undefined ? [] : [exprProp("related", handle("related"))]),
        ]),
      ),
      ...(moves === undefined
        ? {}
        : {
            moves: {
              label: MOVES_LABEL,
              id: `${componentName.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}-moves`,
              items: handle("moves"),
              moving: handle("moving"),
              busy: handle("busy"),
              made: handle("moved"),
              refused: handle("unmoved"),
              said: handle("said"),
            },
          }),
      ...(under === undefined
        ? {}
        : {
            under: when(
              binary("&&", isDefined(record), isDefined(ref(DRAW_UNDER))),
              exprNode(call(ref(DRAW_UNDER), [record])),
            ),
          }),
    }),
  };

  return {
    componentName,
    module: { name: componentName, components: [root] },
    imports: {
      ...ui.imports,
      MouseEvent: { from: "react", typeOnly: true },
      [input.client.type]: { from: input.client.from, typeOnly: true },
      [input.details.component]: { from: input.details.from, typeOnly: false },
      [input.state.hook]: { from: `./${input.state.module}`, typeOnly: false },
      ...(related === undefined
        ? {}
        : { [related.type]: { from: `./${input.state.module}`, typeOnly: true } }),
      ...(moves === undefined
        ? {}
        : { [moves.mayType]: { from: `./${input.state.module}`, typeOnly: true } }),
      ...(under === undefined
        ? {}
        : {
            [under.record]: { from: input.client.from, typeOnly: true },
            ReactNode: { from: "react", typeOnly: true },
          }),
    },
  };
};
