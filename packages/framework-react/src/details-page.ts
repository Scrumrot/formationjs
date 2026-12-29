import type { DetailsPageBinding, GeneratedFile } from "@formationjs/core";

import type { ListPageCall } from "./list-page.js";
import type { RelatedField } from "./related.js";
import { RELATED_TYPES, at, keyed, labelOf, owned, relatedOptionsType } from "./related.js";
import { inOrder, quoted, sayingFor, sayingForMove } from "./sayings.js";
import { UNSTORED } from "./tanstack-query.js";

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
  data?: Readonly<{
    from: string;
    record: string;
    /**
     * The hook that hands back the client with every method that writes
     * telling the cache. Read only where the page makes moves (`moves`): a
     * move is made through it, so that the cache asks for the record again
     * and every list a page holds is marked stale, as after a write from
     * the list's page. Left out, a page over a cache makes no moves: one
     * made round the cache would leave every page drawing what was there
     * before it.
     */
    writes?: string;
  }>;
  /**
   * Set where the record has a state with moves between its words. The page
   * then makes them: its hook knows the table, offers the moves the record's
   * word allows now, and makes one at a time by changing that one field.
   * Absent, the file is the one written before there were moves, to the
   * letter.
   */
  moves?: DetailsPageMoves;
}>;

/**
 * A record's state as the page for one record is told of it. Every text here
 * is the schema's own and may be anything: it is written out as a string and
 * nowhere else, never in a comment and never as a key of an object.
 */
export type DetailsPageMoves = Readonly<{
  /** The field that holds the state, as the client's record names it. */
  field: string;
  /**
   * Every word the state can be, in the schema's order: what the record
   * shows for it (its option's label), and the words that may follow it.
   */
  words: readonly Readonly<{ word: string; label: string; moves: readonly string[] }>[];
  /**
   * The word a record starts as, set where a record's type may leave the
   * field out: the schema gives it a default and does not require it. A
   * record held without it is at this word. The routes read it so, and the
   * page has to, or it would offer no move for a record they would move.
   */
  start?: string;
  /** The method that changes some of a record's fields, and what else it can answer. */
  revise: ListPageCall;
  /**
   * Set where who may change a record is said by the record itself: what the
   * page is told of changing one (`may.edit`) is then an answer or a question
   * asked of the record shown, as on the list's page.
   */
  byRecord?: boolean;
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
  // Over a cache, only through the cache's own writes (`data.writes`).
  const moves = data !== undefined && data.writes === undefined ? undefined : input.moves;
  const mayType = `${input.name}DetailsPageMay`;
  // Every way a move can end other than with the record moved, and which of
  // them say the page is behind the routes.
  const unmoved = moves === undefined ? [] : inOrder(moves.revise.others);
  const unstored = unmoved.filter((kind) => UNSTORED.includes(kind));
  // The record's state, read off a record held in `object`. Where a record
  // may be held without it, that is the word a record starts as.
  const wordOf = (object: string): string =>
    moves?.start === undefined
      ? at(object, moves?.field ?? "")
      : `(${at(object, moves.field)} ?? STARTS_AS)`;
  // What a move is asked with: the one field, as a property of the object
  // whatever the field is called.
  const change = `{ ${owned(moves?.field ?? "")}: to }`;
  const moving = moves !== undefined;
  // The found answer, which carries the version it came with only where a
  // move is made from it.
  const found = (reply: string): string =>
    `{ kind: "found", record: ${reply}.record${when(moving, `, version: ${reply}.version`)} }`;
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
${when(
  moving,
  `  /**
   * The move under way and what was said of the last one. In the view, beside
   * what they change, so that one answer changes both at once or neither.
   */
  moving: Moving | undefined;
`,
)}}>;

const START: View = { asked: { again: 0 }, answered: undefined${when(moving, ", moving: undefined")} };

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
                  ? ${found("reply")}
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
${when(
  moving,
  `  // The client, with what it writes telling the cache: after a move the
  // cache asks for this ${noun} again and marks every list it holds stale,
  // as it does after a write from the list's page.
  const writes = ${data?.writes ?? ""}(client);
  const [moving, setMoving] = useState<Moving | undefined>(undefined);

  // A move under way and what was said of the last one are about one ${noun}.
  // Under another key they are dropped, as this render finds it: nothing of
  // them is drawn, and an answer still on its way finds its move gone and is
  // not listened to.
  if (moving !== undefined && moving.id !== id) setMoving(undefined);

  const mine = moving?.id === id ? moving : undefined;

  // What the cache held for this ${noun} as the page came to it, where the
  // routes were being asked then: what a page was answered before this one
  // was opened, and whoever is looking now may not be who that was. It is
  // drawn meanwhile, and no move is made from it (\`busy\`, at the foot): a
  // move names the version an answer came with, and this one the routes have
  // not given this page. As on the list's page, where what acts on a row is
  // withheld from the rows the cache held.
  const [opening, setOpening] = useState<Readonly<{ id: string; held: Reply | undefined }>>({
    id,
    held: held.asking ? held.reply : undefined,
  });

  // Noted as this render finds it. Under another key the page has come to
  // another ${noun}. And once the cache holds another answer, or the routes
  // are no longer being asked, what it holds is what this page was given: a
  // later question about the same ${noun} takes no button from anybody.
  if (opening.id !== id) {
    setOpening({ id, held: held.asking ? held.reply : undefined });
  } else if (opening.held !== undefined && (!held.asking || held.reply !== opening.held)) {
    setOpening({ id, held: undefined });
  }

  const unanswered = opening.id === id && opening.held !== undefined;

  // Which answer the cache held when a move was answered, noted by the first
  // render after it. Nothing else can say: the answer arrives outside a
  // render, where what the cache holds is not to be read.
  if (mine?.made !== undefined && mine.made.over === undefined) {
    setMoving({ ...mine, made: { ...mine.made, over: { reply: held.reply } } });
  }

  // What a move was answered with is what the page draws until the cache
  // holds another answer than the one it held then. The cache is asking
  // again, and until it has answered it holds the ${noun} as it was before
  // the move, under a version the routes no longer take.
  const made =
    mine?.made !== undefined &&
    (mine.made.over === undefined || mine.made.over.reply === held.reply)
      ? mine.made
      : undefined;
`,
)}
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
}${when(
    moving,
    `made !== undefined
      ? { kind: "found", record: made.record, version: made.version }
      : `,
  )}reply === undefined
        ? undefined
        : reply.kind === ${quoted(read.done)}
          ? ${found("reply")}
          : held.asking
            ? undefined
            : { kind: "refused", problem: SAID[reply.kind] };
`;
  // React's own, by what the hook holds: its own answer where it asks the
  // client itself, the last one it drew from where it reads through a cache,
  // and what it knows of the records its record points at either way.
  const react = moving
    ? 'import { useEffect, useRef, useState } from "react";\n'
    : data === undefined || relates
      ? 'import { useEffect, useState } from "react";\n'
      : 'import { useState } from "react";\n';
  // What is declared for the moves, over the hook: the words, who may, the
  // table, the sentences, and what the page holds of a move.
  const declared =
    moves === undefined
      ? ""
      : `
/**
 * The ${noun}'s state: each word it can be, what the ${noun} shows for it, and
 * the words that may follow it, as the schema lists them. The routes hold the
 * same table and are what refuses a move. This copy decides which buttons are
 * drawn.
 *
 * A list and not an object with a key for each word: a word is the schema's
 * text, and some texts are no key of an object that is written out.
 */
const STATES: readonly Readonly<{ word: Word; label: string; moves: readonly Word[] }>[] = [
${moves.words
  .map(
    (state) =>
      `  { word: ${quoted(state.word)}, label: ${quoted(state.label)}, moves: [${state.moves.map(quoted).join(", ")}] },`,
  )
  .join("\n")}
];

${when(
  moves.start !== undefined,
  `/**
 * The word a ${noun} starts as. One held without its state is at this word:
 * the routes read it so, and take the moves from it.
 */
const STARTS_AS: Word = ${quoted(moves.start ?? "")};

`,
)}/** What the ${noun} shows for a word. One the schema does not list is shown as it is stored. */
const shownAs = (word: string): string =>
  STATES.find((state) => state.word === word)?.label ?? word;

/** How a move that was made is said, up to the word. */
const NOW = ${quoted(`The ${noun} is now`)};

/** What is said of a move that was made: what the ${noun} now shows for its state. */
const nowSays = (word: string): string => \`\${NOW} \${shownAs(word)}.\`;

/** Every way a move can end other than with the ${noun} moved. */
type Unmoved = ${unmoved.map(quoted).join(" | ")};

/**
 * What is said for each. As for the read above, the type is what keeps it
 * whole: a kind of reply the client gains later is not a key of this.
 */
const UNMOVED: Readonly<Record<Unmoved, string>> = {
${unmoved.map((kind) => `  ${kind}: ${quoted(sayingForMove(kind, noun))},`).join("\n")}
};
${when(
  // Without a cache only. With one, the cache is told of every reply but
  // these, and asks again itself: the two ways come to the same.
  data === undefined,
  `
/**
 * The replies that say nothing was stored and nothing else is known to have
 * changed: whoever asked may not, or what was asked was not taken. After any
 * other reply the ${noun} may not be as this page shows it. It was moved, or
 * changed or removed by somebody else, or the answer was lost on its way
 * and the move may have been made. So after any other it is asked for again.
 */
const UNSTORED: readonly string[] = [${unstored.map(quoted).join(", ")}];
`,
)}
/** One move the ${noun}'s state allows now: where it leads, what its button says, and what a press calls. */
type Move = Readonly<{ word: Word; label: string; make: () => void }>;

/**
 * A move under way and what was said of the last one, with the key of the
 * ${noun} they are about.
 */
type Moving = Readonly<{
  id: string;
  /** The word a move is under way to. While there is one, no other is made. */
  to: Word | undefined;
  /**
   * What came of the last move, as it is said: of one that was made, with
   * the word it was made to, or of one that was not.
   */
  said:
    | Readonly<{ kind: "moved"; word: Word; text: string }>
    | Readonly<{ kind: "unmoved"; text: string }>
    | undefined;
${when(
  data !== undefined,
  `  /**
   * What the last move that was made was answered with, and its version.
   * \`over\` is the answer the cache held then, once a render has noted it.
   */
  made:
    | Readonly<{
        record: ${record};
        version: string | undefined;
        over: Readonly<{ reply: Reply | undefined }> | undefined;
      }>
    | undefined;
`,
)}}>;
`;
  // What the hook does for the moves, once it knows its answer.
  const key = numbered ? "key" : "id";
  const makes =
    moves === undefined
      ? ""
      : `  // The ${noun} the page shows, with the version it was answered with: what
  // a move is made from.
  const drawn = answer?.kind === "found" ? answer : undefined;
${when(
  data === undefined,
  `
  // A move under way and what was said of the last one are about one ${noun}.
  // Under another key they are dropped, as this render finds it: nothing of
  // them is drawn, and an answer still on its way finds its move gone and is
  // not listened to.
  if (view.moving !== undefined && view.moving.id !== id) {
    setView((held) => ({ ...held, moving: undefined }));
  }

  const mine = view.moving?.id === id ? view.moving : undefined;
`,
)}
  // The word the ${noun} holds, where one is drawn.
  const word = ${
    moves.start === undefined
      ? wordOf("drawn?.record")
      : `drawn === undefined ? undefined : ${wordOf("drawn.record")}`
  };

  // What was said of the last move is said while it is so, and then dropped
  // for good, as this render finds it. Read again after the move and not
  // found, or not reached, the page says that of the ${noun} itself, once and
  // in one place. And read again in another state than a move left it in, a
  // sentence that it is now in that one would no longer be true. Dropped and
  // not only left undrawn: it does not come back when the ${noun} does.
  if (
    mine?.said !== undefined &&
    (answer?.kind === "refused" ||
      (mine.said.kind === "moved" && word !== undefined && word !== mine.said.word))
  ) {
    ${
      data === undefined
        ? "setView((held) => ({ ...held, moving: undefined }));"
        : "setMoving({ ...mine, said: undefined });"
    }
  }

  /**
   * Makes one move: asks the routes to change the state and nothing else,
   * naming the version the ${noun} was answered with. A ${noun} that was changed
   * since is then not moved from a state this page never showed.
   */
  const make = (to: Word): void => {
    // Nothing to move, or a move is under way: a second press asks nothing.${when(
      data !== undefined,
      `
    // Nor does a press on what the cache held before the routes answered.`,
    )}
    if (${when(numbered, "key === undefined || ")}drawn === undefined || mine?.to !== undefined${when(data !== undefined, " || unanswered")}) return;

${
  data === undefined
    ? `    const begun: Moving = { id, to, said: undefined };

    setView((held) => ({ ...held, moving: begun }));
    void client.${moves.revise.name}(${key}, ${change}, drawn.version).then((reply) =>
      setView((held) =>
        // No longer the move under way: the page has gone to another ${noun}
        // since. Its answer is dropped, as a read's is.
        held.moving !== begun
          ? held
          : reply.kind === ${quoted(moves.revise.done)}
            ? {
                ...held,
                // Asked for again, as after any reply that says something may
                // have been stored. A new question also calls off a read that
                // was on its way from before the move: answered after it, that
                // one would put the old word back under this page.
                asked: { again: held.asked.again + 1 },
                // The ${noun} as the routes answered, with its version: what
                // is drawn, and what the next move is made from, until the
                // read has answered.
                answered: { id, answer: ${found("reply")} },
                moving: {
                  id,
                  to: undefined,
                  said: {
                    kind: "moved",
                    word: ${wordOf("reply.record")},
                    text: nowSays(${wordOf("reply.record")}),
                  },
                },
              }
            : {
                ...held,
                // Asked for again, but where the reply says nothing was stored:
                // the ${noun} may not be as it is shown here.
                ...(UNSTORED.includes(reply.kind)
                  ? {}
                  : { asked: { again: held.asked.again + 1 }, answered: undefined }),
                moving: {
                  id,
                  to: undefined,
                  said: { kind: "unmoved", text: UNMOVED[reply.kind] },
                },
              },
      ),
    );`
    : `    // What was last answered goes with it: it is still what the page draws.
    const begun: Moving = { id, to, said: undefined, made: mine?.made };

    setMoving(begun);
    void writes.${moves.revise.name}(${key}, ${change}, drawn.version).then((reply) =>
      setMoving((now) =>
        // No longer the move under way: the page has gone to another ${noun}
        // since. Its answer is dropped, as a read's is.
        now !== begun
          ? now
          : reply.kind === ${quoted(moves.revise.done)}
            ? {
                id,
                to: undefined,
                said: {
                  kind: "moved",
                  word: ${wordOf("reply.record")},
                  text: nowSays(${wordOf("reply.record")}),
                },
                // Drawn at once, with its version: what the next move is
                // made from, until the cache has asked again and been answered.
                made: { record: reply.record, version: reply.version, over: undefined },
              }
            : {
                id,
                to: undefined,
                said: { kind: "unmoved", text: UNMOVED[reply.kind] },
                made: begun.made,
              },
      ),
    );`
}
  };

  // The moves there are now: the ones the table lists after the word the
  // ${noun} holds, but for any the page was told they may not make. None for
  // a word the table does not know, and none for whoever may not change the
  // ${noun} at all, since a move is a change to it. Each is allowed unless
  // the page was told otherwise.
  const moves: readonly Move[] =
    drawn === undefined ||
    may?.edit === false${when(
      moves.byRecord === true,
      ` ||
    (typeof may?.edit === "function" && may.edit(drawn.record) === false)`,
    )}
      ? []
      : (STATES.find((state) => state.word === ${wordOf("drawn.record")})?.moves ?? [])
          .filter((to) => may?.move?.(to) !== false)
          .map((to) => ({ word: to, label: shownAs(to), make: (): void => make(to) }));

  // What says what came of the last move: the element the page draws it in.
  const said = useRef<HTMLDivElement>(null);
  const outcome = mine?.said;

  // Where the keyboard is, after a move. The button that was pressed is drawn
  // for the word the ${noun} held, and is disabled while its move is under
  // way: it is gone once the ${noun} holds another word, or is being read
  // again, and some browsers take focus from it the moment it is disabled.
  // Focus is then on nothing, and the next key would start from the top of
  // the document. So it is put on the sentence that says what came of the
  // move, which stands where the buttons do. Only then: a button that is
  // still there keeps it, and so does anything that was gone to meanwhile.
  // Asked again when the word changes, since that is when a button goes.
  useEffect(() => {
    const focused = document.activeElement;

    if (outcome !== undefined && (focused === null || focused === document.body)) {
      said.current?.focus();
    }
  }, [outcome, word]);
`;

  const content = `${react}${when(relates, 'import type { MouseEvent } from "react";\n')}import type { ${clientType}, ${record} } from ${quoted(input.client.from)};${
    data === undefined
      ? ""
      : `\nimport { ${data.record}${when(moving, `, ${data.writes ?? ""}`)} } from ${quoted(data.from)};`
  }

// What the page for one ${noun} does: asks the routes for the ${noun} whose key
// is in the page's address, and says what came of it. What it looks like is
// ${input.name}DetailsPage's, which calls the hook at the foot of this file and draws
// what it returns. Nothing here knows which UI kit that is.
${when(
  moving,
  `//
// It also makes the moves the ${noun}'s state allows, one at a time: each is
// a change of that one field, asked of the routes, and what came of it is
// said under the ${noun}.

/** A word the ${noun}'s state can be. */
type Word = ${
    moves?.start === undefined
      ? `${record}[${quoted(moves?.field ?? "")}]`
      : `NonNullable<${record}[${quoted(moves.field)}]>`
  };

/**
 * Which moves whoever is looking may make. Each is allowed unless it says
 * \`false\`.
 *
 * It decides which buttons are drawn, and nothing else. It is not what keeps
 * anyone out: the routes' own rules do that, and someone they refuse is told
 * so on this page whatever this says.
 */
export type ${mayType} = Readonly<{
${
  moves?.byRecord === true
    ? `  /**
   * Whether they may change the ${noun} at all, which a move does. A function
   * where it turns on whose the ${noun} is: asked of the one shown.
   */`
    : `  /** Whether they may change the ${noun} at all, which a move does. */`
}
  edit?: ${moves?.byRecord === true ? `boolean | ((record: ${record}) => boolean)` : "boolean"};
  /** Whether they may move a ${noun} to a word: asked of each word a move leads to. */
  move?: (to: Word) => boolean;
}>;
`,
)}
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
)}${when(
    moving,
    `  /**
   * Which moves whoever is looking may make. Left out, every move the
   * ${noun}'s state allows is offered.
   */
  may?: ${mayType} | undefined;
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
  | Readonly<{ kind: "found"; record: ${record}${when(moving, "; version: string | undefined")} }>
  | Readonly<{ kind: "refused"; problem: string }>;
${declared}
${
  data === undefined
    ? view
    : `/** What the client answers when it is asked for the ${noun}. */
type Reply = Awaited<ReturnType<${clientType}[${quoted(read.name)}]>>;

`
}export const ${hook} = ({ client, id${when(relates, ", related = {}")}${when(moving, ", may")} }: ${optionsType}) => {
${data === undefined ? asksItself : asksCache}${makes}${when(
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
          ? `setView((held) => ({ ${when(moving, "...held, ")}asked: { again: held.asked.again + 1 }, answered: undefined }))`
          : "held.again()"
      },${when(
        moving,
        `
    /**
     * The moves the ${noun}'s state allows now, each with the word it leads
     * to, what its button says, and what a press calls. Empty where there is
     * none to make: before the ${noun} has arrived, for a word nothing
     * follows, and for whoever may make none of them.
     */
    moves,
    /** The word a move is under way to, or \`undefined\`. */
    moving: mine?.to,
${
  data === undefined
    ? `    /** Whether a press would ask nothing, because a move is under way. */
    busy: mine?.to !== undefined,`
    : `    /**
     * Whether a press would ask nothing: a move is under way, or what is
     * drawn is what the cache held as the page came to it, and the routes
     * have not answered this page yet.
     */
    busy: mine?.to !== undefined || unanswered,`
}
    /** What the last move says, where it was made and the ${noun} is still as it left it. */
    moved: outcome?.kind === "moved" ? outcome.text : undefined,
    /** What is said of the last move, where it was not made. */
    unmoved: outcome?.kind === "unmoved" ? outcome.text : undefined,
    /** For the element that says either: where focus is put when the button pressed has gone. */
    said,`,
      )}${when(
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
    binding: {
      module: hook,
      hook,
      ...(relates ? { related: { type: relatedType } } : {}),
      ...(moving ? { moves: { mayType } } : {}),
    },
    file: { path: `${hook}.ts`, content },
  };
};
