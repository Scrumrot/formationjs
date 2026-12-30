import type { GeneratedFile, StreamBinding } from "@formationjs/core";

import { followEndings } from "./follow.js";
import type { ListPageCall, ListPageRelated, RelatedKey } from "./list-page.js";
import { useRelatedText } from "./list-page.js";
import { RELATED_TYPES, at, keyOf, keyed, labelOf, owned, relatedOptionsType } from "./related.js";
import { inOrder, quoted, sayingFor } from "./sayings.js";

/**
 * What a stream *does*, written as a React hook: the records that point at one other,
 * oldest first, each held once however it was learnt of (a page of the list, the list
 * followed, the answer to the form under it).
 *
 * It is written for a resource whose list is followed, and is built on the hook that
 * follows it, which sees to connections and to never telling one record twice. What is
 * here is the rest: which page is asked for and when, where a record that is told goes
 * among those held, and where the reader is left in the box they scroll.
 *
 * Text and not a tree, for the reason a page's hook is.
 */

export type StreamStateInput = Readonly<{
  /** The entity's name: `Message`. */
  name: string;
  /** One of them, and many, as they are said mid-sentence. */
  noun: string;
  plural: string;
  /** The property of a record that is its key. */
  key: string;
  /** The field that says when a record was made, which the list is followed by. */
  stamp: string;
  /** The field that says when one was last changed, where the follow tells of that. */
  change?: string;
  client: Readonly<{
    from: string;
    type: string;
    record: string;
    list: ListPageCall;
    follow: ListPageCall;
    create?: ListPageCall;
  }>;
  /** The hook that follows the list, and the types its module exports. */
  followed: Readonly<{ from: string; hook: string; following: string }>;
  /**
   * The fields the stream may be held by, one at a time: each points at the record it is
   * under. `asked` where the form has a control for it, which is then filled in.
   */
  by: readonly Readonly<{ field: string; key: RelatedKey; asked?: true }>[];
  /**
   * The form a record is made with here, where one can be. `given` is what it is handed
   * and does not ask for: the field of `by` it is held by, a state with the word a
   * record starts as, or both.
   */
  form?: Readonly<{
    from: string;
    hook: string;
    initial: string;
    dataType: string;
    given?: Readonly<{
      type: string;
      field?: string;
      start?: Readonly<{ field: string; word: string }>;
    }>;
  }>;
  /** As for a list page: the fields whose value is another record's key. */
  related?: Readonly<{ fields: readonly ListPageRelated[]; limit: number }>;
  /** The module of hooks the pages read through, where the project keeps a cache. */
  data?: Readonly<{ from: string; heard: string; writes?: string }>;
}>;

export type StreamState = Readonly<{
  binding: StreamBinding;
  /** The hook's module, its path relative to the resource's folder. Unformatted. */
  file: GeneratedFile;
}>;

const INVALID = "invalid";

/** The endings with a sentence of their own. The rest are one thing to whoever is reading. */
const ABOUT_THE_CALLER: readonly string[] = ["unauthenticated", "forbidden"];

const when = (test: boolean, text: string): string => (test ? text : "");

/** What a stream of a resource is called, for whatever imports it. */
export const streamHook = (name: string): string => `use${name}Stream`;

export const emitStreamState = (input: StreamStateInput): StreamState => {
  const { name, noun, plural, stamp, change, by, form, data, followed } = input;
  // What the routes are asked through: the client, or the cache in front of it.
  const asks = data === undefined ? "client" : "asks";
  const { type: clientType, record, list, create } = input.client;
  const hook = streamHook(name);
  const underType = `${name}StreamUnder`;
  const mayType = `${name}StreamMay`;
  const optionsType = `${name}StreamOptions`;
  const relatedType = `${name}StreamRelated`;
  const creates = form !== undefined && create !== undefined;
  const pointing = input.related?.fields ?? [];
  const relates = pointing.length > 0;
  const picks = creates ? pointing.filter(({ picked }) => picked) : [];
  const counts = creates && pointing.some(({ own }) => own);
  const several = by.length > 1;
  const given = creates ? form.given : undefined;
  // Held by one of several fields, the form is handed only one of them: under the
  // others there is nothing to hand it, and no form.
  const sometimes = several && given?.field !== undefined;
  const filled = creates ? by.filter(({ asked }) => asked === true) : [];
  const refused = inOrder([...list.others, ...(creates ? create.others : [])]);
  const endings = followEndings(input.client.follow, list);
  const holds = (field: string): string => `${quoted(field)} in under`;

  const givenText = (): string => {
    const start =
      given?.start === undefined ? "" : `${owned(given.start.field)}: ${quoted(given.start.word)}`;
    const held =
      given?.field === undefined
        ? ""
        : `${owned(given.field)}: ${at("under", given.field)}${when(start !== "", ", ")}`;

    return sometimes && given?.field !== undefined
      ? `${holds(given.field)} ? { ${held}${start} } : undefined`
      : `{ ${held}${start} }`;
  };
  const blankText =
    filled.length === 0
      ? ""
      : `{ ...${form?.initial ?? ""}, ${filled
          .map(({ field }) =>
            several
              ? `...(${holds(field)} ? { ${owned(field)}: ${at("under", field)} } : {})`
              : `${owned(field)}: ${at("under", field)}`,
          )
          .join(", ")} }`;
  const isUnder = by.reduceRight<string>(
    (rest, { field }) =>
      rest === ""
        ? `${at("record", field)} === ${at("under", field)}`
        : `${holds(field)} ? ${at("record", field)} === ${at("under", field)} : ${rest}`,
    "",
  );
  const asking = pointing
    .map(
      (related) => `    ${keyed(related.field)}: useRelated(
      ${at("related", related.field)},
      held.records.flatMap((row) =>
        ${at("row", related.field)} === undefined || ${at("row", related.field)} === null ? [] : [${at("row", related.field)}],
      ),
      (item) => ${keyOf(related)},
      (item) => ${labelOf(related)},
      ${
        related.to.contains !== undefined && picks.includes(related)
          ? `(typed) => ({ ${keyed(related.to.contains)}: typed })`
          : "undefined"
      },
      ${related.to.sort === undefined ? "undefined" : JSON.stringify(related.to.sort)},${when(related.own && counts, "\n      written,")}
    ),`,
    )
    .join("\n");
  // Each name once, from the module that has it.
  const fromData =
    data === undefined
      ? []
      : [data.heard, ...(creates && data.writes !== undefined ? [data.writes] : [])];

  const content = `import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
${when(relates, 'import type { MouseEvent } from "react";\n')}import type { ${clientType}, ${record} } from ${quoted(input.client.from)};
${when(fromData.length > 0, `import { ${fromData.join(", ")} } from ${quoted(data?.from ?? "")};\n`)}import { ${followed.hook} } from ${quoted(followed.from)};
import type { ${name}FollowEnded, ${followed.following} } from ${quoted(followed.from)};
${when(creates, `import { type ${form?.dataType ?? ""}, ${given === undefined ? "" : `type ${given.type}, `}${when(filled.length > 0, `${form?.initial ?? ""}, `)}${form?.hook ?? ""} } from ${quoted(form?.from ?? "")};\n`)}
// What a stream of ${plural} does: those that point at one record, oldest first, with
// each new one under the last as it is stored. What it looks like is ${name}Stream's,
// which calls the hook at the foot of this file. Nothing here knows which UI kit that is.

/**
 * The record the ${plural} are of, by the field of a ${noun} that holds its key${when(several, ":\n * one of these, and not several")}.
 */
export type ${underType} = ${by
    .map(({ field, key }) => `Readonly<{ ${keyed(field)}: ${key} }>`)
    .join(" | ")};
${when(
  creates,
  `
/**
 * What whoever is looking may do here. It decides whether the form is drawn, and nothing
 * else: the routes hold the rules, and someone they refuse is told so in the form.
 */
export type ${mayType} = Readonly<{ create?: boolean }>;
`,
)}
export type ${optionsType} = Readonly<{
  /**
   * The routes, called. Make it once, outside the component or in a \`useMemo\`: a new
   * client begins anew, so one made on every render never gets anywhere.
   */
  client: ${clientType};
  /** The record they are of. Another one begins anew. */
  under: ${underType};
${when(creates, `  may: ${mayType};\n`)}${when(
    relates,
    `  /**
   * The other resources the ${noun}'s fields point at, to show each record by what it is
   * called${when(picks.length > 0, " and to offer the form what there is to pick")}. Left out, each key is shown as it is.
   */
  related?: ${relatedType} | undefined;
`,
  )}}>;
${when(relates, `${RELATED_TYPES}\n${relatedOptionsType(relatedType, noun, pointing)}${useRelatedText(input.related?.limit ?? 0, false)}`)}
/** Every way a call made here can end other than with what it was made for. */
type Refused = ${refused.map(quoted).join(" | ")};

/** What is said for each. A kind the client gains later does not compile until it is here. */
const SAID: Readonly<Record<Refused, string>> = {
${refused.map((kind) => `  ${kind}: ${quoted(sayingFor(kind, noun))},`).join("\n")}
};

/** What is said once nothing more will be told, for each reason there is. */
const STOPPED: Readonly<Record<${name}FollowEnded, string>> = {
${endings
  .map(
    (kind) =>
      `  ${kind}: ${quoted(
        ABOUT_THE_CALLER.includes(kind)
          ? sayingFor(kind, noun)
          : `New ${plural} are not shown here any more as they come.`,
      )},`,
  )
  .join("\n")}
};

/**
 * Why nothing new is shown just now, and what to call to go on where it is over until
 * somebody asks. Nothing while there is nothing to say: one connection that was lost is
 * most often a service starting again.
 */
const standingOf = (
  following: ${followed.following},
): Readonly<{ said: string; again?: () => void }> | undefined => {
  // No \`default\`: a new way of standing has to be given its words here.
  switch (following.kind) {
    case "off":
    case "hidden":
    case "starting":
    case "following":
      return undefined;
    case "waiting":
      return following.failures > 1
        ? { said: ${quoted(`Reconnecting. New ${plural} show when it is back.`)} }
        : undefined;
    case "ended":
      return { said: STOPPED[following.because], again: following.again };
  }
};

/** How many are asked for at a time: the newest first, and then that many before them. */
const PAGE = 20;

/** The order they are asked for in. What comes is turned round, to be read downwards. */
const NEWEST_FIRST = { by: ${quoted(stamp)}, descending: true } as const;

${when(
  creates,
  `/** The kinds of control nothing is typed in. */
const NOT_TYPED: readonly string[] = ["hidden", "checkbox", "radio", "button", "submit", "reset"];

/**
 * Whether a control of the form is one that is typed in: not one a kit hides beside the
 * one it draws, as it does under a box that grows and under a list that is picked from.
 */
const isTyped = (one: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): boolean =>
  !one.disabled &&
  one.getAttribute("aria-hidden") !== "true" &&
  !NOT_TYPED.includes(one.type) &&
  !(one instanceof HTMLSelectElement ? false : one.readOnly);

`,
)}/** How near the foot of the box counts as at it, in pixels: a part of a line is no reading back. */
const NEAR = 24;

/** What is held, of the ${plural} of one record. */
type Held = Readonly<{
  /** Whose they are. Of another record's, nothing is drawn. */
  of: unknown;
  /** Oldest first, each once. */
  records: readonly ${record}[];
  /** Where the page before the first of them starts, while there is one. */
  earlier: string | undefined;
  /** Whether the newest came. */
  answered: boolean;
  /** Whether the page before is on its way. */
  asking: boolean;
  /**
   * What was told while a page was on its way that may be on it: as it was before, where
   * it was changed since.
   */
  late: readonly ${record}[];
  /**
   * What could not be read, and which of the two it was: asking again asks for that one.
   * The newest can fail with a page before them still to ask for.
   */
  problem: Readonly<{ said: string; of: "newest" | "earlier" }> | undefined;
}>;

const nothingOf = (of: unknown): Held => ({
  of,
  records: [],
  earlier: undefined,
  answered: false,
  asking: false,
  late: [],
  problem: undefined,
});

const madeAt = (record: ${record}): number => Date.parse(${at("record", stamp)});
${when(
  change !== undefined,
  `
/** Of two answers about one ${noun}, the later: the answer to a save can come after what was changed since. */
const laterOf = (one: ${record}, other: ${record}): ${record} =>
  Date.parse(String(${at("one", change ?? "")})) > Date.parse(String(${at("other", change ?? "")})) ? one : other;
`,
)}
/** What is held once one more is told, wherever that came from: in its place, and once. */
const withRecord = (held: Held, record: ${record}): Held => {
  const [first] = held.records;
  const before = first !== undefined && madeAt(record) < madeAt(first);

  if (held.records.some((one) => ${at("one", input.key)} === ${at("record", input.key)})) {
    return {
      ...held,
      records: held.records.map((one) => (${at("one", input.key)} === ${at("record", input.key)} ? ${change === undefined ? "record" : "laterOf(one, record)"} : one)),
    };
  }

  if (!held.answered || (held.asking && before)) return { ...held, late: [...held.late, record] };

  // Older than the first, with more before it that were not asked for: on its own over
  // the first it would hide that there are any between them. It comes with its page.
  if (before && held.earlier !== undefined) return held;

  const after = held.records.filter((one) => madeAt(one) > madeAt(record));

  return {
    ...held,
    records: [...held.records.slice(0, held.records.length - after.length), record, ...after],
  };
};

/** What is held once a page came, the newest of it first: over what is held, less what that has already. */
const withPage = (
  held: Held,
  page: Readonly<{ items: readonly ${record}[]; next?: string }>,
): Held =>
  held.late.reduce(withRecord, {
    ...held,
    records: [
      ...page.items
        .filter((record) => !held.records.some((one) => ${at("one", input.key)} === ${at("record", input.key)}))
        .reverse(),
      ...held.records,
    ],
    earlier: page.next,
    answered: true,
    asking: false,
    late: [],
    problem: undefined,
  });

/**
 * What is held once the newest came. They can come twice (React draws a component twice
 * while developing), and what is held by then is not under them: each goes in its place.
 */
const withNewest = (held: Held, page: Parameters<typeof withPage>[1]): Held =>
  held.answered
    ? { ...[...page.items].reverse().reduce(withRecord, held), problem: undefined }
    : withPage(held, page);

/**
 * The ${plural} of one record, as they come.
 *
 * The list is followed first, and the newest page asked for once the follow knows from
 * where. So one that is stored in between is in the page, or is told, or both, and is
 * held once by its key.
 */
export const ${hook} = ({ client, under${when(creates, ", may")}${when(relates, ", related = {}")} }: ${optionsType}) => {
  // As text, so that a record's key in a new object is the same record.
  const about = JSON.stringify(under);
${when(creates, `  const form = ${form?.hook ?? ""}();\n`)}${
    data === undefined
      ? ""
      : `  // Told to the app's cache as well: what is written, and that something new came.
  const asks = ${data.heard}(client);
${when(creates, `  const writes = ${data.writes === undefined ? "client" : `${data.writes}(client)`};\n`)}`
  }  const [begun, setBegun] = useState<Readonly<{ of: unknown }>>();
  // Whose ${plural} these are, and the client they are followed with: the same one, which
  // says when it was answered where "now" is.
  const mine = useMemo(() => {
    const of = {};
    const ${list.name}: ${clientType}[${quoted(list.name)}] = async (question) => {
      const reply = await ${asks}.${list.name}(question);

      if (reply.kind === ${quoted(list.done)}) setBegun({ of });

      return reply;
    };

    return { of, client: { ...${asks}, ${list.name} } };
  }, [${asks}, about]);
  const [view, setView] = useState<Held>(() => nothingOf(mine.of));
  const held = view.of === mine.of ? view : nothingOf(mine.of);
  const current = useRef<unknown>(mine.of);
${when(counts, "  // How many were made here, for the pick of a field that points at its own kind.\n  const [written, setWritten] = useState(0);\n")}
  useEffect(() => {
    current.current = mine.of;
  });

  /** Changes what is held, unless it is of another record by now: an answer that came too late. */
  const hold = (change: (held: Held) => Held): void => {
    if (current.current === mine.of) {
      setView((before) => change(before.of === mine.of ? before : nothingOf(mine.of)));
    }
  };
  const take = (record: ${record}): void => hold((before) => withRecord(before, record));
  const following = ${followed.hook}({
    client: mine.client,
    filter: under,
    onRecord: take,${when(change !== undefined, "\n    onChanged: take,")}
  });
  const standing = standingOf(following);

  useEffect(() => {
    if (begun?.of !== mine.of) return undefined;

    const question = new AbortController();

    void ${asks}
      .${list.name}({ limit: PAGE, filter: under, sort: NEWEST_FIRST })
      .then((reply) =>
        question.signal.aborted
          ? undefined
          : hold((before) =>
              reply.kind === ${quoted(list.done)}
                ? withNewest(before, reply.page)
                : { ...before, problem: { said: SAID[reply.kind], of: "newest" } },
            ),
      );

    return () => question.abort();
    // \`begun\` is a new object each time they are to be asked for.
  }, [begun, mine]);

  /** The box they are in, which scrolls. */
  const box = useRef<HTMLDivElement>(null);
  // Whether whoever is reading is at the foot of it. Not state: nothing is drawn by it.
  const atEnd = useRef(true);
  // How the box stood before a page was put over what is in it.
  const stoodAt = useRef<Readonly<{ height: number; top: number }> | undefined>(undefined);

  // On every render, before it is painted: what a record holds can also grow without a
  // new one, as where a key is replaced by what it is called.
  useLayoutEffect(() => {
    const element = box.current;

    if (element === null) return;

    const stood = stoodAt.current;

    stoodAt.current = undefined;

    if (stood !== undefined) {
      // As far from the foot as it was, so that what was being read has not moved.
      element.scrollTop = element.scrollHeight - stood.height + stood.top;

      // The button that asked for the page goes with the last one, and the keyboard's
      // place on the page with the button.
      if (held.earlier === undefined && document.activeElement === document.body) {
        element.focus({ preventScroll: true });
      }
    } else if (atEnd.current) {
      element.scrollTop = element.scrollHeight;
    }
  });

  const scrolled = (): void => {
    const element = box.current;

    if (element !== null) {
      atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight <= NEAR;
    }
  };

  const askEarlier = (after: string): void => {
    if (held.asking) return;

    hold((now) => ({ ...now, asking: true, problem: undefined }));
    void ${asks}
      .${list.name}({ limit: PAGE, after, filter: under, sort: NEWEST_FIRST })
      .then((reply) => {
        const element = box.current;

        if (reply.kind === ${quoted(list.done)} && element !== null && current.current === mine.of) {
          stoodAt.current = { height: element.scrollHeight, top: element.scrollTop };
        }

        hold((now) =>
          reply.kind === ${quoted(list.done)}
            ? withPage(now, reply.page)
            : // What was told meanwhile and is older than the first is on that page still.
              {
                ...now,
                asking: false,
                late: [],
                problem: { said: SAID[reply.kind], of: "earlier" },
              },
        );
      });
  };
  const { earlier } = held;
${when(
  creates,
  `${given === undefined ? "" : `  // What the form is handed and does not ask for.\n  const given: ${given.type}${when(sometimes, " | undefined")} = ${givenText()};\n`}  const emptied = (): void => form.reset(${blankText});

  // Blank for each record, whatever it was last left on: what was typed under another is
  // not for this one.${when(filled.length > 0, " But for the record itself, where the form asks for it.")}
  useEffect(emptied, [about]);

  /** What the form is in. */
  const maker = useRef<HTMLDivElement>(null);
  // A new object each time one was sent: whether it was stored, and so the form emptied.
  const [sent, setSent] = useState<Readonly<{ stored: boolean }>>();

  // The keyboard, back in the form. The button that sends is disabled while what it
  // sent is on its way, and a browser takes the keyboard off a disabled button and
  // puts it nowhere: what is typed next would go nowhere, until the form was clicked or
  // tabbed back to. In an effect, and so after the form is drawn empty.
  useEffect(() => {
    const element = maker.current;
    const at = document.activeElement;

    // Not from somebody who has gone elsewhere meanwhile.
    if (
      sent === undefined ||
      element === null ||
      !(
        at === null ||
        at === document.body ||
        (at instanceof HTMLButtonElement && element.contains(at))
      )
    ) {
      return;
    }

    const typed = [
      ...element.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        "input, textarea, select",
      ),
    ].filter(isTyped);
    // The first that holds nothing, once it was stored: one that is filled in again each
    // time, as the record they are of is, is not what is typed next.
    const next = (sent.stored ? typed.find((one) => one.value === "") : undefined) ?? typed[0];

    // With nothing to type in, what is pressed: the form is still where they are.
    (next ?? element.querySelector<HTMLElement>('button:not(:disabled), [role="combobox"]'))?.focus();
  }, [sent]);

  /**
   * What the form calls with values that passed its own checks. It answers with what the
   * form should then say: nothing where the ${noun} was stored, and what was wrong where it
   * was not. What was typed is then still there.
   */
  const send = async (data: ${form?.dataType ?? ""}, still: () => boolean) => {
    const reply = await ${data === undefined ? "client" : "writes"}.${create?.name ?? ""}(data);

    if (reply.kind === ${quoted(create?.done ?? "")}) {
      const { record } = reply;

      // Here at once, and once: the list is followed, and tells of it too. ${when(filled.length > 0, "Not where\n      // another was picked in the form.")}
      if (${isUnder}) {
        // To the foot, wherever they were reading: it is their own.
        atEnd.current = true;
        take(record);
      }
${when(counts, "      setWritten((times) => times + 1);\n")}
      // Only what was sent. Somebody may have typed on.
      if (still()) emptied();
      setSent({ stored: true });

      return undefined;
    }

    setSent({ stored: false });

    return ${create?.others.includes(INVALID) === true ? `reply.kind === ${quoted(INVALID)} ? reply.issues : ` : ""}[{ path: "", message: SAID[reply.kind] }];
  };
`,
)}${when(
    relates,
    `  const pointed = {
${asking}
  };
`,
  )}
  return {
    records: held.records,
    loading: !held.answered && held.problem === undefined && following.kind !== "ended",
    empty: held.answered && held.records.length === 0,
    /** Asks for the ones before the first. \`undefined\` where there are none. */
    earlier: earlier === undefined ? undefined : () => askEarlier(earlier),
    asking: held.asking,
    problem: held.problem?.said,
    /** Asks again for what \`problem\` is about: the ones before the first, or the newest. */
    retry: (): void => {
      if (held.problem?.of === "earlier" && earlier !== undefined) {
        askEarlier(earlier);
      } else {
        hold((now) => ({ ...now, problem: undefined }));
        setBegun({ of: mine.of });
      }
    },
    /** Why nothing new is shown just now, where there is something to say of it. */
    standing: standing?.said,
    /** Goes on after it was over. \`undefined\` where it is not. */
    goOn: standing?.again,
    box,
    scrolled,${when(
      several,
      `
    /** The field the stream is held by: the same on every record. */
    heldBy: ${by.reduceRight<string>(
      (rest, { field }) =>
        rest === ""
          ? `(${quoted(field)} as const)`
          : `${holds(field)} ? (${quoted(field)} as const) : ${rest}`,
      "",
    )},`,
    )}${when(
      relates,
      `
    /** What each field that points at another record shows for a key. */
    related: {
${pointing.map((related) => `      ${keyed(related.field)}: ${at("pointed", related.field)}.shown,`).join("\n")}
    },`,
    )}${when(
      picks.length > 0,
      `
    /** Where the form picks each such field from. */
    choices: {
${picks.map((related) => `      ${keyed(related.field)}: ${at("pointed", related.field)}.choices,`).join("\n")}
    },`,
    )}${when(given !== undefined, "\n    given,")}${when(
      creates,
      `
    maker,
    /** What the form sends with. \`undefined\` for somebody who may not, which is how it is left out. */
    send: may.create === false ? undefined : send,`,
    )}
  };
};
`;

  return {
    binding: {
      module: hook,
      hook,
      underType,
      ...(creates ? { mayType } : {}),
      ...(relates ? { related: { type: relatedType, choices: picks.length > 0 } } : {}),
      ...(several ? { heldBy: true as const } : {}),
      ...(sometimes ? { sometimes: true as const } : {}),
    },
    file: { path: `${hook}.ts`, content },
  };
};
