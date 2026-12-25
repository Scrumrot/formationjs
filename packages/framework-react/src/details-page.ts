import type { DetailsPageBinding, GeneratedFile } from "@formationjs/core";

import type { ListPageCall } from "./list-page.js";
import type { RelatedField } from "./related.js";
import { RELATED_TYPES, at, keyed, labelOf, relatedOptionsType } from "./related.js";
import { inOrder, quoted, sayingFor } from "./sayings.js";

/**
 * The hook the page for one record asks another resource with: for the one
 * record the shown record points at, by its key. Not the first page of them,
 * as a list's page asks: there is one key to know and nothing to pick.
 */
const USE_RELATED = `
/**
 * Asks another resource for the record one field points at, by its key, and
 * answers for that key with what the record is called: the key itself until
 * it is known, and where it cannot be. Nothing here is said to the person
 * looking. An answer that is not the record leaves the key as it is, which is
 * the page as it is without this.
 */
const useRelated = <Key extends string | number, Item>(
  related: Related<Key, Item> | undefined,
  key: Key | undefined,
  labelOf: (item: Item) => string,
) => {
  const client = related?.client;
  const read = client?.read;
  // What came, with the client and the key it is about: an answer about
  // another record is not this one's.
  const [held, setHeld] = useState<
    Readonly<{ of: unknown; key: string; label: string }> | undefined
  >(undefined);

  useEffect(() => {
    if (read === undefined || key === undefined) return undefined;

    const question = new AbortController();

    void read(key).then(({ record }) => {
      if (question.signal.aborted || record === undefined) return;

      setHeld({ of: client, key: String(key), label: labelOf(record) });
    });

    return () => question.abort();
    // Not \`labelOf\`: it reads a record the same way every time, and is made
    // again on every render.
  }, [client, read, key]);

  return (shown: Key): RelatedShown => ({
    label:
      held !== undefined && held.of === client && held.key === String(shown)
        ? held.label
        : String(shown),
    link: related?.linkTo?.(shown),
  });
};
`;

/**
 * What the page for one record *does*, written as a React hook: asking the
 * routes for the record whose key is in the page's address, and turning every
 * reply that is not the record into something said to the person looking.
 *
 * It is the list page's hook with almost everything taken out, and it is a
 * module of its own for that reason: a page somebody was sent the address of
 * loads this and nothing of the list. What it shares with that hook is the
 * split (what a page does is here, what it looks like is a UI adapter's) and
 * the sentences, which are in `sayings.ts` so that the two pages say the same
 * thing about the same refusal.
 */

/**
 * How a record's key is typed, which decides how the text in an address is
 * read as one. The three a resource's key can be.
 */
export type DetailsPageKey = "string" | "uuid" | "integer";

export type DetailsPageStateInput = Readonly<{
  /** The entity's name: `Order`. */
  name: string;
  /** One of them, as it is said mid-sentence: `order`. */
  noun: string;
  /** How the record's key is typed. */
  key: DetailsPageKey;
  client: Readonly<{
    /** The client's module, as the page's file imports it: `./client`. */
    from: string;
    /** Exported type of the client. */
    type: string;
    /** Exported type of one record as the client hands it back. */
    record: string;
    /** The method that answers with one record, and what else it can answer. */
    read: ListPageCall;
  }>;
  /**
   * The fields whose value is another resource's record's key. Given and not
   * empty, the page takes the other resources (`related`) and asks each for
   * the one record the shown record points at, to show it by what it is called.
   */
  related?: readonly RelatedField[];
  /**
   * The module the page reads through, where the project keeps what its
   * routes answered in one cache for every page: where it is, as the page's
   * file imports it (`./queries`), and the hook that holds one record by
   * its key. As for the list's page (`ListPageStateInput.data`): the names
   * are the module's own, and nothing here knows which library the cache is.
   *
   * Given, the page asks through that hook. It holds the last answer the
   * hook handed it and nothing else, for a cache that drops what it holds
   * while the page is drawn. Absent, its file is the one written before
   * there was a choice, to the letter.
   */
  data?: Readonly<{ from: string; record: string }>;
}>;

export type DetailsPageState = Readonly<{
  binding: DetailsPageBinding;
  /** The hook's module, its path relative to the page's folder. Unformatted. */
  file: GeneratedFile;
}>;

const NOT_FOUND = "not_found";

const when = (test: boolean, text: string): string => (test ? text : "");

/**
 * What is said where there is no such record. Not the list page's sentence
 * for the same reply: there, a row was in view a moment ago and is gone, and
 * here somebody followed an address, which may never have led anywhere.
 */
const missing = (noun: string): string =>
  `There is no ${noun} here. It may have been removed, or the address may be wrong.`;

/**
 * The text of an address as the key the routes take, for a key that is a
 * number. The routes' own rule for the same text, so that an address they
 * would answer 404 for is not asked for at all.
 */
const INTEGER_KEY = `
/**
 * The key in the page's address, as the number the routes take, or
 * \`undefined\` for text that is not one. The routes hold the same rule, so
 * what is not a key here is what they would answer "not found" for.
 */
const keyOf = (id: string): number | undefined => {
  const parsed = /^\\d+$/.test(id) ? Number(id) : Number.NaN;

  return Number.isSafeInteger(parsed) ? parsed : undefined;
};
`;

export const emitDetailsPageState = (input: DetailsPageStateInput): DetailsPageState => {
  const hook = `use${input.name}DetailsPage`;
  const optionsType = `${input.name}DetailsPageOptions`;
  const relatedType = `${input.name}DetailsPageRelated`;
  const pointing = input.related ?? [];
  const relates = pointing.length > 0;
  const { read, record, type: clientType } = input.client;
  const { noun } = input;
  const refused = inOrder(read.others);
  const numbered = input.key === "integer";
  const said = (kind: string): string =>
    kind === NOT_FOUND ? missing(noun) : sayingFor(kind, noun);
  const { data } = input;
  // What the page holds of its own where it asks the client itself: the
  // request it made, and the answer beside the key it is an answer about.
  const view = `type View = Readonly<{
  /**
   * One request. A new one is a new request even for the same key, which is
   * how the ${noun} is fetched again.
   */
  asked: Readonly<{ again: number }>;
  /**
   * The last answer, with the key it is an answer about. Kept beside its key
   * because the address can change under the page: an answer about another
   * ${noun} is not shown as this one.
   */
  answered: Readonly<{ id: string; answer: Answer }> | undefined;
}>;

const START: View = { asked: { again: 0 }, answered: undefined };

`;
  // The page asking the client itself, and keeping what came back.
  const asksItself = `  const [view, setView] = useState<View>(START);
  const { asked } = view;
${numbered ? "  const key = keyOf(id);\n" : ""}
  useEffect(() => {
${
  numbered
    ? `    // Not a key, so there is nothing to ask for. What is said of it is
    // decided below, where the answer is read.
    if (key === undefined) return undefined;
`
    : ""
}
    // Called off when this question is replaced by another (a different key,
    // a different client, the same one asked again) and when the page goes
    // away. The answer to a question that was called off is dropped. The
    // request is not stopped, since the client takes no signal: it is its
    // answer that is not listened to.
    const question = new AbortController();

    void client.${read.name}(${numbered ? "key" : "id"}).then((reply) =>
      question.signal.aborted
        ? undefined
        : setView((held) => ({
            ...held,
            answered: {
              id,
              answer:
                reply.kind === ${quoted(read.done)}
                  ? { kind: "found", record: reply.record }
                  : { kind: "refused", problem: SAID[reply.kind] },
            },
          })),
    );

    return () => question.abort();
  }, [client, id, ${numbered ? "key, " : ""}asked]);

  const answer: Answer | undefined =
${
  numbered
    ? `    key === undefined
      ? { kind: "refused", problem: ${quoted(missing(noun))} }
      : `
    : "    "
}view.answered?.id === id
        ? view.answered.answer
        : undefined;
`;
  // The page reading through the app's cache, which holds what the page
  // would otherwise have held. The cache keeps an answer by its key, so one
  // about another ${noun} is never this one's. The page keeps one thing of
  // its own: the last answer it drew from, for when the cache is told to
  // drop what it holds while the page is on screen.
  const asksCache = `${numbered ? "  const key = keyOf(id);\n" : ""}  // What the cache holds for this ${noun}: what the routes last answered,
  // where they have, and whether they are being asked again.${when(
    numbered,
    `
  // Text that is not a key is no question: nothing is asked for it, and what
  // is said of it is decided below.`,
  )}
  const held = ${data?.record ?? ""}(client, ${numbered ? "key" : "id"});
  // The last answer the cache held while this page was drawn, with the key
  // it is an answer about. Kept for one case. A reply that says the routes
  // do not know who is asking, to any page, has the cache drop what it
  // holds, and this page's can then be gone from under it with nothing asked.
  // The page goes on showing what it showed, as a page that asks the client
  // itself does when another page is refused, and a page opened after it
  // finds nothing held.
  const [last, setLast] = useState<Readonly<{ id: string; reply: Reply }> | undefined>(undefined);

  // Noted as this render finds it, which is how React has a component
  // remember what it was last handed.
  if (held.reply !== undefined && (last?.id !== id || last.reply !== held.reply)) {
    setLast({ id, reply: held.reply });
  }

  // What the page draws from: what the cache holds, and where it holds
  // nothing and asks nothing, what it held last for this key.
  const reply = held.reply ?? (held.asking || last?.id !== id ? undefined : last.reply);

  // The ${noun} stays drawn while it is asked for again. A refusal does not:
  // while the routes are being asked again, what they said before is not
  // said again, and the page waits as it does for a first answer.
  const answer: Answer | undefined =
${
  numbered
    ? `    key === undefined
      ? { kind: "refused", problem: ${quoted(missing(noun))} }
      : `
    : "    "
}reply === undefined
        ? undefined
        : reply.kind === ${quoted(read.done)}
          ? { kind: "found", record: reply.record }
          : held.asking
            ? undefined
            : { kind: "refused", problem: SAID[reply.kind] };
`;
  // React's own, by what the hook holds: its own answer where it asks the
  // client itself, the last one it drew from where it reads through a cache,
  // and what it knows of the records its record points at either way.
  const react =
    data === undefined || relates
      ? 'import { useEffect, useState } from "react";\n'
      : 'import { useState } from "react";\n';

  const content = `${react}${when(relates, 'import type { MouseEvent } from "react";\n')}import type { ${clientType}, ${record} } from ${quoted(input.client.from)};${
    data === undefined ? "" : `\nimport { ${data.record} } from ${quoted(data.from)};`
  }

// What the page for one ${noun} does: asks the routes for the ${noun} whose key
// is in the page's address, and says what came of it. What it looks like is
// ${input.name}DetailsPage's, which calls the hook at the foot of this file and draws
// what it returns. Nothing here knows which UI kit that is.

export type ${optionsType} = Readonly<{
  /**
   * The routes, called. Make it once, outside the component or in a
   * \`useMemo\`: a new client is a reason to ask again, so one made on every
   * render asks on every render.
   */
  client: ${clientType};
  /** The key of the ${noun} to show, as an address holds it: text. */
  id: string;
${when(
  relates,
  `  /**
   * The other resources the ${noun}'s fields point at, to show each record by
   * what it is called. Left out, each key is shown as it is.
   */
  related?: ${relatedType} | undefined;
`,
)}}>;
${when(relates, `${RELATED_TYPES}\n${relatedOptionsType(relatedType, noun, pointing)}${USE_RELATED}`)}
/** Every way the call made here can end other than with the ${noun}. */
type Refused = ${refused.map(quoted).join(" | ")};

/**
 * What is said for each. The type is what keeps it whole: a kind of reply the
 * client gains later is not a key of this, and the line that looks it up
 * stops compiling until it is given something to say.
 */
const SAID: Readonly<Record<Refused, string>> = {
${refused.map((kind) => `  ${kind}: ${quoted(said(kind))},`).join("\n")}
};
${numbered ? INTEGER_KEY : ""}
/** What came of asking: the ${noun}, or what is said in place of it. */
type Answer =
  | Readonly<{ kind: "found"; record: ${record} }>
  | Readonly<{ kind: "refused"; problem: string }>;

${
  data === undefined
    ? view
    : `/** What the client answers when it is asked for the ${noun}. */
type Reply = Awaited<ReturnType<${clientType}[${quoted(read.name)}]>>;

`
}export const ${hook} = ({ client, id${when(relates, ", related = {}")} }: ${optionsType}) => {
${data === undefined ? asksItself : asksCache}${when(
    relates,
    `  const shown = answer?.kind === "found" ? answer.record : undefined;
  // What is known of the records it points at, one field at a time.
  const pointed = {
${pointing
  .map(
    (related) => `    ${keyed(related.field)}: useRelated(
      ${at("related", related.field)},
      shown === undefined ? undefined : (${at("shown", related.field)} ?? undefined),
      (item) => ${labelOf(related)},
    ),`,
  )
  .join("\n")}
  };
`,
  )}
  return {
    /** Whether the answer is still on its way. */
    loading: answer === undefined,
    /** The ${noun}, once it has arrived. */
    record: answer?.kind === "found" ? answer.record : undefined,
    /** What is said in place of the ${noun}, where it did not arrive. */
    problem: answer?.kind === "refused" ? answer.problem : undefined,
    /** Asks again. What there is to do about a problem. */
    reload: (): void =>
      ${
        data === undefined
          ? "setView((held) => ({ asked: { again: held.asked.again + 1 }, answered: undefined }))"
          : "held.again()"
      },${when(
        relates,
        `
    /**
     * What each field that points at another record shows for a key: the
     * record's label, and a link to it where the page was given one.
     */
    related: {
${pointing.map((related) => `      ${keyed(related.field)}: ${at("pointed", related.field)},`).join("\n")}
    },`,
      )}
  };
};
`;

  return {
    binding: { module: hook, hook, ...(relates ? { related: { type: relatedType } } : {}) },
    file: { path: `${hook}.ts`, content },
  };
};
