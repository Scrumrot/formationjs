import type { DetailsPageBinding, GeneratedFile } from "@formationjs/core";

import type { ListPageCall } from "./list-page.js";
import { inOrder, quoted, sayingFor } from "./sayings.js";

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
}>;

export type DetailsPageState = Readonly<{
  binding: DetailsPageBinding;
  /** The hook's module, its path relative to the page's folder. Unformatted. */
  file: GeneratedFile;
}>;

const NOT_FOUND = "not_found";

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
  const { read, record, type: clientType } = input.client;
  const { noun } = input;
  const refused = inOrder(read.others);
  const numbered = input.key === "integer";
  const said = (kind: string): string =>
    kind === NOT_FOUND ? missing(noun) : sayingFor(kind, noun);

  const content = `import { useEffect, useState } from "react";
import type { ${clientType}, ${record} } from ${quoted(input.client.from)};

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
}>;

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

type View = Readonly<{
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

export const ${hook} = ({ client, id }: ${optionsType}) => {
  const [view, setView] = useState<View>(START);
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

  return {
    /** Whether the answer is still on its way. */
    loading: answer === undefined,
    /** The ${noun}, once it has arrived. */
    record: answer?.kind === "found" ? answer.record : undefined,
    /** What is said in place of the ${noun}, where it did not arrive. */
    problem: answer?.kind === "refused" ? answer.problem : undefined,
    /** Asks again. What there is to do about a problem. */
    reload: (): void =>
      setView((held) => ({ asked: { again: held.asked.again + 1 }, answered: undefined })),
  };
};
`;

  return {
    binding: { module: hook, hook },
    file: { path: `${hook}.ts`, content },
  };
};
