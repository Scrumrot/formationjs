import type { ImportMap, ModuleText } from "@formationjs/core";

/**
 * What a pick does, whatever kit draws it: the code written once at the head
 * of a form's `controls` module where the form picks a record, and called by
 * each pick in it.
 *
 * A pick is a combobox: a box that shows the record held, takes typing, and
 * drops a list of records that narrows as somebody types. Which records the
 * list holds, what is said of them, what the box shows and what a choice does
 * to the field are the same under every kit, so they are decided here once
 * (`usePick`) and each kit only draws the handle it answers. MUI hands most of
 * the drawing and all of the keyboard to its `Autocomplete`; shadcn, which has
 * no combobox without `cmdk`, draws its own and reads the keyboard from here.
 *
 * Text and not a tree, as a page's hook is: a hook has no markup, and this one
 * is React's own (`useState`, `useEffect`) wherever it is written.
 */

/** The hook every pick calls, bound beside the field's handle (`pickSetup`). */
export const USE_PICK = "usePick";

/** What the shared code reaches for from React, for a kit to add to its import map. */
export const PICK_IMPORTS: ImportMap = {
  useEffect: { from: "react", typeOnly: false },
  useState: { from: "react", typeOnly: false },
  KeyboardEvent: { from: "react", typeOnly: true },
};

/**
 * How long, in milliseconds, what is typed has to stand before it is asked
 * about: long enough that a word typed at speed is one question and not one
 * for each letter, short enough that nobody waits for it.
 */
export const PICK_WAIT = 250;

/**
 * The words a pick says. Three full stops and not the one character that
 * looks like them: the laws refuse that character in what is written (see
 * `laws/characters.test.ts`), and a screen reader reads the two alike.
 */
export const PICK_SAYS = {
  asking: "Searching...",
  more: "Type to narrow it.",
} as const;

const code = `/** One record a pick offers: its key, and what it is called. */
export type PickChoice<Key> = Readonly<{ value: Key; label: string }>;

/**
 * What a question about the records a pick offers is answered with: the ones
 * whose label holds what was typed, no more than were asked for, and how many
 * hold it in all (\`total\`), which is how the pick knows it shows only some.
 */
export type PickAnswer<Key> = Readonly<{ choices: readonly PickChoice<Key>[]; total: number }>;

/**
 * Where a pick's records come from. Two places, and the person picking cannot
 * tell which: the box and the list are the same.
 *
 * - \`known\`: every record there is. What is typed narrows them here, by the
 *   rule the server narrows a list by (\`pickHolds\`).
 * - \`asked\`: more than can be handed over. What is typed is asked of \`ask\`
 *   once it has stood for ${PICK_WAIT} ms, and with nothing typed the first
 *   records are. \`ask\` answers \`undefined\` where it was not answered with
 *   the records (refused, or no answer): the pick then takes a key typed, so
 *   that a list that would not load locks nobody out of the field. Hand the
 *   same \`ask\` from one render to the next: a new one is a new question.
 *   \`labelOf\` says what a key is called where that is known, for a record
 *   held that no answer listed; \`undefined\` shows the key.
 */
export type PickFrom<Key> =
  | Readonly<{ kind: "known"; choices: readonly PickChoice<Key>[] }>
  | Readonly<{
      kind: "asked";
      ask: (typed: string) => Promise<PickAnswer<Key> | undefined>;
      labelOf: (key: string) => string | undefined;
    }>;

/** How long what is typed has to stand before it is asked about, in milliseconds. */
const PICK_WAIT = ${PICK_WAIT};

/** The letters A to Z made small, and nothing else. */
const smallAToZ = (text: string): string =>
  text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * Whether a record's label holds what was typed: the rule a list's
 * \`.contains\` is held to on the server, here for the records the browser
 * already has. The letters A to Z match in either case, nothing else is
 * folded (an accented capital does not match its small letter), and the text
 * may be anywhere in the label. Its own and not a kit's matching, which folds
 * more, and would offer records here that the server would not.
 */
export const pickHolds = (label: string, typed: string): boolean =>
  smallAToZ(label).includes(smallAToZ(typed));

/** What an \`asked\` pick heard, and to which question: the records, or that they were refused. */
type PickHeard<Key> = Readonly<{ question: string; answer: PickAnswer<Key> | "refused" }>;

/**
 * Everything a pick does, apart from how it looks: what the box shows, which
 * records the list offers and which of them the keyboard is on, what is said
 * of them, and what typing, a choice, a key or leaving does.
 *
 * \`held\` is the key the field holds, as text ("" for none), and \`hold\` what
 * makes it hold another. Nothing is held while somebody types: the box shows
 * what they typed until they choose, and what is held again once they leave
 * without choosing, or press Escape.
 */
const usePick = <Key extends string | number>(
  from: PickFrom<Key>,
  held: string,
  hold: (text: string) => void,
  noun: string,
) => {
  const [open, setOpen] = useState(false);
  // What has been typed since the box last showed what it holds, and
  // \`undefined\` while it shows that.
  const [typed, setTyped] = useState<string | undefined>(undefined);
  // The option the keyboard is on, by its place in the list: -1 for none.
  const [active, setActive] = useState(-1);
  // What each record chosen here is called: an answer that listed it may
  // since have been replaced by one that does not.
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [heard, setHeard] = useState<PickHeard<Key> | undefined>(undefined);
  const ask = from.kind === "asked" ? from.ask : undefined;
  // Once refused, for as long as the pick is there: asking again on every
  // keystroke would ask what has just been refused.
  const refused = heard?.answer === "refused";
  const question = typed ?? "";
  // A list opened on nothing typed is asked for at once: there is nothing to
  // wait for somebody to finish.
  const wait = typed === undefined ? 0 : PICK_WAIT;

  useEffect(() => {
    if (ask === undefined || !open || refused) return undefined;

    // Called off when the question changes, the list closes or the pick goes
    // away. An answer that comes after that is to a question nobody is
    // asking, and is dropped: shown, it would put the records for "mi" under
    // a box that says "milk".
    const asking = new AbortController();
    const timer = setTimeout(() => {
      void ask(question)
        .catch(() => undefined)
        .then((answer) => {
          if (asking.signal.aborted) return;

          setHeard({ question, answer: answer ?? "refused" });
        });
    }, wait);

    return () => {
      asking.abort();
      clearTimeout(timer);
    };
  }, [ask, open, refused, question, wait]);

  // The answer to the question now asked, and only that one: one heard for
  // another is not what the box says.
  const answer =
    heard !== undefined && heard.question === question && heard.answer !== "refused"
      ? heard.answer
      : undefined;
  const choices: readonly PickChoice<Key>[] =
    from.kind === "known" ? from.choices : (answer?.choices ?? []);
  const labelOf = (key: string): string =>
    picked.get(key) ??
    choices.find((choice) => String(choice.value) === key)?.label ??
    (from.kind === "asked" ? from.labelOf(key) : undefined) ??
    key;
  // A key held that is none of every record there is: offered as itself, so
  // that a record a form was opened on is not changed by being opened.
  const apart =
    from.kind === "known" &&
    held !== "" &&
    !from.choices.some((choice) => String(choice.value) === held);
  const listed: readonly PickChoice<Key>[] =
    from.kind === "known"
      ? from.choices.filter((choice) => typed === undefined || pickHolds(choice.label, typed))
      : (answer?.choices ?? []);
  const offered: readonly PickChoice<string>[] = refused
    ? []
    : [
        ...(apart && typed === undefined ? [{ value: held, label: held }] : []),
        ...listed.map((choice) => ({ value: String(choice.value), label: choice.label })),
      ];
  const shown = open && !refused;
  const asking = shown && ask !== undefined && answer === undefined;
  const more =
    shown && answer !== undefined && answer.choices.length < answer.total
      ? \`Showing \${answer.choices.length} of \${answer.total}. ${PICK_SAYS.more}\`
      : undefined;
  const none = \`No \${noun} found.\`;
  const chosen = held === "" || refused ? null : { value: held, label: labelOf(held) };
  // Kept inside the list as it narrows under the keyboard.
  const current = active < offered.length ? active : -1;

  const leave = (): void => {
    setOpen(false);
    setTyped(undefined);
    setActive(-1);
  };
  const show = (): void => {
    if (!refused) setOpen(true);
  };
  const type = (text: string): void => {
    // Refused, what is typed is the key, as it is where nothing is picked.
    if (refused) {
      hold(text);

      return;
    }

    setTyped(text);
    setOpen(true);
    setActive(-1);
  };
  const choose = (option: PickChoice<string> | null): void => {
    if (option !== null) setPicked((before) => new Map([...before, [option.value, option.label]]));

    hold(option === null ? "" : option.value);
    leave();
  };
  const move = (by: number): void => {
    if (!shown) {
      show();

      return;
    }

    setActive(Math.min(Math.max(current + by, 0), offered.length - 1));
  };
  /**
   * The keys of the combobox pattern, for a kit that reads its own: Down and
   * Up move through the list (and Down opens it), Enter chooses the option
   * the keyboard is on, and Escape closes the list and goes back to what is
   * held. Enter with nothing to choose is left alone, so it still submits.
   */
  const keyDown = (event: KeyboardEvent<HTMLElement>): void => {
    const option = shown ? offered[current] : undefined;

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(1);

        return;
      case "ArrowUp":
        event.preventDefault();
        move(-1);

        return;
      case "Enter":
        if (option === undefined) return;

        event.preventDefault();
        choose(option);

        return;
      case "Escape":
        if (!shown && typed === undefined) return;

        event.preventDefault();
        leave();

        return;
      default:
        return;
    }
  };

  return {
    /** Whether the list is drawn. Never once refused: there is nothing to list. */
    open: shown,
    refused,
    /** What the box shows: what was typed, else the label of what is held, else the key where refused. */
    text: refused ? held : (typed ?? (held === "" ? "" : labelOf(held))),
    /** What is held, as an option, for a kit that is handed the value as one. */
    chosen,
    /** Every option a kit may be asked to know of: the ones listed, and what is held. */
    known:
      chosen === null || offered.some((option) => option.value === chosen.value)
        ? offered
        : [chosen, ...offered],
    /** The options the list draws, in order. */
    offered,
    /** The option the keyboard is on, by its place in \`offered\`: -1 for none. */
    active: current,
    asking,
    /** What is said where nothing matches. */
    none,
    /** The line the list ends with where it shows only some, and \`undefined\` where it shows all. */
    more,
    /** What the polite live region says: searching, nothing found, or showing some. */
    status: !shown
      ? undefined
      : asking
        ? "${PICK_SAYS.asking}"
        : offered.length === 0
          ? none
          : more,
    type,
    choose,
    show,
    leave,
    keyDown,
  };
};`;

/**
 * The shared code itself, for `UiAdapter.pickShared`: the types a pick is
 * handed its records by (`PickFrom`, which the form's `choices` prop is typed
 * with), the rule what is typed is held to (`pickHolds`), and `usePick`.
 */
export const PICK_SHARED: ModuleText = {
  code,
  uses: Object.keys(PICK_IMPORTS),
};
