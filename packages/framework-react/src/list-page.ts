import type {
  ByRecord,
  GeneratedFile,
  ListPageBinding,
  ListPageRangeBinding,
  ListRangeKind,
} from "@formationjs/core";
import { LIST_RANGE_DAYS, ZOD_DATE, foldedListFilters } from "@formationjs/core";

import { RELATED_TYPES, keyOf, labelOf, owned, relatedOptionsType } from "./related.js";
import { inOrder, quoted, sayingFor, sayingForWrite } from "./sayings.js";

/**
 * What a list page *does*, written as a React hook: loading a page of the
 * list, paging, narrowing it to the records that hold what its controls say,
 * putting it in order of the column whose heading was pressed, holding one
 * record up to be read, opening the resource's form on nothing or on a
 * record, saving through the client, asking before a removal, and turning
 * every reply that is not the one a call was made for into something said to
 * the person looking.
 *
 * It is here, beside the printer, because it is React and nothing else is:
 * `useState` and `useEffect` are how this framework holds a page's state, and
 * another framework's page would hold the same state in its own way. The
 * markup that goes with it is not here. It is assembled in `@formationjs/core`
 * and drawn by a UI adapter, and reaches this module only through the names in
 * the binding this returns.
 *
 * The module is text and not a tree, as a state adapter's is. A tree buys
 * portability across template languages, and a hook has no template.
 */

/** One method of the generated client, as far as a page that calls it has to know it. */
export type ListPageCall = Readonly<{
  /** The method's name on the client: `remove`, for the operation `delete`. */
  name: string;
  /** The `kind` of the reply it was called for: `created`. */
  done: string;
  /** Every other `kind` it can answer with. */
  others: readonly string[];
}>;

/**
 * How what a control holds is read as what the routes compare a record with:
 * the text itself, true or false, or a whole number.
 *
 * A uuid is text as well, and is said apart because it is the one text a
 * control can hold wrongly. It has a control only where it is picked, by what
 * the record it points at is called. That control takes what is typed for the
 * key once a question of its own was refused, and what is typed is any text.
 */
export type ListPageFilterKind = "text" | "boolean" | "integer" | "uuid";

/**
 * How the routes read what is typed to narrow a list, a field's value or an
 * end of a range, and what they say of something they cannot read. The page
 * holds what a control holds to the same rule and refuses it in the same
 * words, beside the control, before anything is sent.
 *
 * Handed over, and not written here: the rules are the routes', and this
 * package depends on nothing that states them. Written here they would be a
 * second copy, which is right until the day the first one changes. So there
 * is no pattern for a number and no sentence about one anywhere in this
 * module: a page that checks a number at all is written with these. A day is
 * read by a pattern this package can reach for itself (`ZOD_DATE`, in
 * `@formationjs/core`), so it is not among these.
 */
export type ListPageFilterRules = Readonly<{
  /** The source of the pattern a whole number is spelled by. */
  whole: string;
  /** The source of the pattern a number that may have a fraction is spelled by. */
  decimal: string;
  /**
   * The source of the pattern a uuid is spelled by. Matched whatever the case
   * of its letters, which is how the routes match it. From 0.8.1.
   */
  uuid: string;
  /**
   * What is said of a control that holds no whole number, no number, no day
   * the list can be asked about, or no uuid. A point in time is picked as a
   * day, so it is a day that its control is told it must be.
   */
  said: Readonly<{ integer: string; number: string; day: string; uuid: string }>;
}>;

/**
 * A field of the page's records whose value is the key of another resource's
 * record, which the page asks that resource about: to show each record by
 * what it is called, and to offer the form every one there is to pick from.
 */
export type ListPageRelated = Readonly<{
  /** The field: top-level, as only those can point. */
  field: string;
  /** How a key is typed where the page has one: text (a UUID is text there) or a whole number. */
  key: RelatedKey;
  /** The other resource's records, as far as this page reads one. */
  to: RelatedTarget;
  /** Whether the form has the field, and is handed what to pick it from. */
  picked: boolean;
  /**
   * Whether the other resource is the page's own: a card blocked by a card.
   * The page then asks for them again after each write it makes. Asked once,
   * a card made on the page was not offered as what blocks the next one
   * until the page was opened again.
   */
  own: boolean;
}>;

/** How a key that points at another record is typed in a page: text, or a whole number. */
export type RelatedKey = "string" | "number";

/** The other resource of a field that points at its records, as a page reads one of them. */
export type RelatedTarget = Readonly<{
  /** One of its records, as it is said mid-sentence: `customer`. */
  noun: string;
  /** The property of one of its records that is its key. */
  key: string;
  /** The property it is known by, where it has one. Absent, a record is shown by its key. */
  label?: string;
  /**
   * The member of its client's list filter that asks for the records whose
   * label holds some text (\`name.contains\`), where its label can be asked
   * about that way. Given, a form's pick of one of more records than a list
   * gives at once asks it as somebody types. Absent, a key past those is typed.
   */
  contains?: string;
  /**
   * The field its client's list is put in order by for the order of what its
   * records are called (`name`), where its label has an order. Given, the
   * records a form picks from are asked for in it. Absent, they come in the
   * list's own order.
   */
  sort?: string;
}>;

export type ListPageStateInput = Readonly<{
  /** The entity's name: `Order`. */
  name: string;
  /** One of them, as it is said mid-sentence: `order`. */
  noun: string;
  /** The property of a record that is its key. */
  key: string;
  client: Readonly<{
    /** The client's module, as the page's file imports it: `./client`. */
    from: string;
    /** Exported type of the client. */
    type: string;
    /** Exported type of one record as the client hands it back. */
    record: string;
    /**
     * The methods the page may call. `list` is what makes it a page at all;
     * each of the others it has decides one thing the page can do.
     */
    calls: Readonly<{
      list: ListPageCall;
      /**
       * One record by its key. The page shows nothing with it: it is how an
       * edit learns which version of the record it is an edit of, where the
       * update can be held to one. A list does not say.
       */
      read?: ListPageCall;
      create?: ListPageCall;
      update?: ListPageCall;
      delete?: ListPageCall;
    }>;
  }>;
  /**
   * The resource's form, as its folder exports it. Absent, the page neither
   * creates nor edits, whatever the client can do.
   */
  form?: Readonly<{
    /** The form's folder, as the page's file imports it: `./OrderForm`. */
    from: string;
    /** The hook that returns the form's handle. */
    hook: string;
    /** The function that reads a stored record into the form's values. */
    valuesFrom: string;
    /** Type of what the form hands `onSubmit`. */
    dataType: string;
    /**
     * Set for a form that takes the values of fields it has no control for:
     * their type, and the function that reads them off a record. The page
     * then edits and does not create. A record it opens the form on has the
     * values; for a new one only a screen that knows them does.
     *
     * But for `start`, set where the one field the form is given is a
     * record's state, with the word a record starts as. The page then knows
     * the value a new record is given, so it creates too. The state is given
     * and not picked because a change of it is a move, which the page for
     * one record makes: a save from the form sends back the word the record
     * holds. Both texts are the schema's and are written as strings.
     */
    given?: Readonly<{
      type: string;
      from: string;
      start?: Readonly<{ field: string; word: string }>;
      /**
       * Set where the record the page may be drawn under is the one value a page of
       * the whole list lacks: the field of `under` that is given, with the record's
       * state beside it where the form is given that too. The page then creates while
       * it is held by that field, and at no other time.
       */
      under?: Readonly<{ field: string; start?: Readonly<{ field: string; word: string }> }>;
    }>;
    /** The form's values when it is blank, as its folder exports them. Needed where a field of `under` has `asked`. */
    initial?: string;
  }>;
  /**
   * What the client's list can be narrowed by: `list` takes a `filter`
   * beside `limit` and `offset`, an object with a value under each of these
   * names that it is narrowed by. Absent, or with no fields and no ranges, the
   * page asks for the whole list.
   */
  filter?: Readonly<{
    /** Exported type of that object: `OrderFilter`. */
    type: string;
    /** The module that exports it, as the page's file imports it. */
    from: string;
    /**
     * In the order their controls are drawn. `contains`, given for a field of
     * text, is the member of the client's filter that asks for the records
     * whose text there contains what was typed (`title.contains`), and is what
     * the field's control asks by in place of `name`: somebody who types
     * `milk` into Title wants the titles with milk in them. Taken as it is
     * given, as the ends of a range are, and for their reason. Left out, the
     * control asks for exactly what was typed.
     */
    fields: readonly Readonly<{
      name: string;
      kind: ListPageFilterKind;
      contains?: string;
      /**
       * Set for a field among `related` that is picked over the list by what the
       * record it points at is called. Its handle then has `from`: what there is to
       * pick from, or `undefined` where there is nothing.
       */
      picked?: true;
    }>[];
    /**
     * What a control that takes a number, a day or a uuid is held to, and what is
     * said beside one that breaks it. Asked for whatever the fields are, and
     * not only where one of them is a number: whoever hands a filter over
     * knows the routes it is a filter of, and a rule that was optional is one
     * this module would have to make up where it was left out.
     */
    rules: ListPageFilterRules;
    /**
     * The ranges of a field the list can be narrowed to, which the same
     * object holds the two ends of, each under a name of its own. Given, the
     * page holds two more controls' text for each, beside the fields' and in
     * the same place, and asks for them with the rest. In the order their
     * pairs of controls are drawn, after those of `fields`.
     *
     * The names of the ends are taken as they are given: each is the member
     * of the client's filter that holds it. A field's name is whatever its
     * schema called it, and what the routes call the ends of its range is
     * theirs to decide, so no name is put together here.
     */
    ranges?: readonly ListPageRangeBinding[];
  }>;
  /**
   * What the client's list can be put in order by: `list` takes a `sort`
   * beside `limit` and `offset`, an object that names one field as `by` and
   * says `descending` for it from the largest. Given, the page holds what
   * its list is in order of and hands out what a column's heading calls.
   *
   * Which fields `by` can name is not said here, and no field's name is
   * written into the hook: a heading hands over its own, typed as this type's
   * `by`. So give this only where the table has a heading that sorts. Absent,
   * the page asks for the list in its own order and holds nothing about any
   * other.
   */
  sort?: Readonly<{
    /** Exported type of that object: `OrderSort`. */
    type: string;
    /** The module that exports it, as the page's file imports it. */
    from: string;
  }>;
  /**
   * Set where the list is of an API that does not say how many records there
   * are, so that the page does not say a number either until it has seen the end.
   */
  uncounted?: boolean;
  /**
   * Whether the page holds one record up to be read on its own. Nothing is
   * fetched for it: it is the row the list already has.
   */
  details?: boolean;
  /**
   * The fields whose value is another resource's record's key, in the order
   * of the record's fields. Given and not empty, the page takes the other
   * resources (`related`) and asks each about what its rows point at: the
   * first page of its records, as many as a list gives at once (`limit`),
   * and then each key in view that was not among them.
   */
  related?: Readonly<{ fields: readonly ListPageRelated[]; limit: number }>;
  /**
   * The client's method that asks for the list as CSV, where it has one. It
   * takes what `list` takes, and its `done` reply carries `csv`, `rows` and
   * `total`. Given, the page has an Export button, which asks for the list as
   * it is narrowed and sorted in view, from its start and with no `limit`, and
   * hands the browser the file it is answered with to save as `filename`.
   * `plural` is what the records are called together, mid-sentence (`tasks`),
   * for what is said where the file holds fewer than the list has.
   */
  exported?: Readonly<{ call: ListPageCall; filename: string; plural: string }>;
  /**
   * The client's method that sends a file of records to the create, where it
   * has one. It takes the file, and its `done` reply carries `created`; among
   * its others, `invalid` carries `issues` (each with `row`, `path` and
   * `message`) and `total`, and `malformed` carries `row`. Given where the
   * page can create, the page has an Import button beside Export, which opens
   * the browser's file picker and sends the file picked as it is. `plural` is
   * what the records are called together, mid-sentence (`tasks`), for what is
   * said of how many were stored; `limit` is the most bytes the routes read
   * of a file, which one that is larger is refused by before it is sent.
   */
  imported?: Readonly<{ call: ListPageCall; plural: string; limit: number }>;
  /**
   * Set where who may edit or remove a record is said by the record itself.
   * What the page is told someone may do is then an answer for every record
   * or a question to ask of each, and the hook hands the table the question.
   */
  byRecord?: ByRecord;
  /**
   * The module the page reads and writes through, where the project keeps
   * what its routes answered in one cache for every page: where it is, as
   * the page's file imports it (`./queries`), the hook that holds a page of
   * the list, the one that hands back the client with its writes told to
   * the cache (absent where the client writes nothing), and the one that
   * hands it back with its reads asked through the cache. The names are the
   * module's own and whatever wrote it says them, so nothing here knows
   * which library the cache is.
   *
   * Given, the page asks for its list through the first, writes through the
   * second, and asks for the record an edit opens on through the third: the
   * routes are asked for it as they were, and what they answer is kept where
   * a page that shows that record finds it. What the cache held for the list
   * is drawn while the routes are asked and kept apart from the rows they
   * answer with, so that it never outlives their answer: a refusal leaves
   * the page the rows it was answered before, as it does without a cache.
   * Everything else it does is as it was: the rules for stepping back and
   * for a load that failed, and the file it exports, which is a file to
   * save and no answer a page keeps.
   * What it asks other resources it asks through the clients it is handed,
   * and whoever hands them says how those ask. Absent, the page asks the
   * client itself and keeps what came back, and its file is the one written
   * before there was a choice, to the letter.
   */
  data?: Readonly<{ from: string; list: string; writes?: string; reads: string }>;
  /**
   * The hook that follows the list, where the resource's list is followed: its
   * module as the page's file imports it (`./useOrderFollow`), its name, and
   * the exported type of how it stands. Given, the page counts what is told
   * since it last asked for its list, and its handle has `news`: what is said
   * of that, and what asks for the list again. Nothing is put in the table by
   * it. Absent, the page's file is the one written without it, to the letter.
   *
   * `change` is the field that says when a record was last changed, where the hook
   * can tell of that: the page counts those too, beside the new ones.
   */
  followed?: Readonly<{ from: string; hook: string; following: string; change?: string }>;
  /**
   * The fields the list may be held by, where another resource's page for one record
   * draws this page under that record: each points at one of those, and is a member of
   * the client's filter by its own name. Given and not empty, the page takes `under`,
   * the value of one of them, and asks for no list, no file and no news but of the
   * records that hold it, whatever the controls over the list say. `asked` is set for a
   * field the form has a control for: a new record's form is then opened with it filled in.
   */
  under?: readonly Readonly<{ field: string; key: RelatedKey; asked?: true }>[];
}>;

export type ListPageState = Readonly<{
  binding: ListPageBinding;
  /** The hook's module, its path relative to the page's folder. Unformatted. */
  file: GeneratedFile;
}>;

const INVALID = "invalid";

/**
 * What an edit knows as the form opens: nothing yet of its record's own
 * answer, and that no save has been made from it.
 */
const AFRESH = ", version: undefined, behind: false, answered: undefined, sent: false";

/** One more opening of the form's dialog than the last, as each way of opening it says. */
const OPENED_AGAIN = ", opening: held.editing.opening + 1";

/** What a write is told when the record is not the version it named. */
const CHANGED = "changed";

/**
 * What a create is told when its key is taken, and what a write over a
 * record is told when it could not be made as things stood. One kind and two
 * things to say (`sayingForWrite`).
 */
const CONFLICT = "conflict";

/**
 * What a file of records sent to the create can be told that has a sentence
 * of its own, and not the one any other call is told: its issues by row,
 * where it stopped being CSV, and that it is too large to be read.
 */
const OF_A_FILE: readonly string[] = [INVALID, "malformed", "too_large"];

/** How many of a file's issues the page shows. The rest are counted, and not listed. */
const ISSUES_SHOWN = 10;

/** `record.id`, or `record["order-id"]` where the key is not a name. */
const at = (object: string, key: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${object}.${key}` : `${object}[${quoted(key)}]`;

const when = (test: boolean, text: string): string => (test ? text : "");

/** A property's name as an object literal writes it: bare where it can be. */
const keyed = (name: string): string => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : quoted(name));

/** How each kind of control's text becomes a value, as the body of `(held) => ...`. */
const READING: Readonly<Record<ListPageFilterKind, string>> = {
  text: "held",
  boolean: 'held === "true"',
  integer: "Number(held)",
  // As it is held, in whatever case: the routes ask in lower case themselves.
  uuid: "held",
};

/** The constant each rule a control can be held to is written as, in the order they are written in. */
type Rule = "WHOLE" | "DECIMAL" | "DAY" | "UUID";

/** Every rule there is, in the order they are written in. */
const EVERY_RULE: readonly Rule[] = ["WHOLE", "DECIMAL", "DAY", "UUID"];

/**
 * The rule a field's control is held to, or none: any text is something to
 * look for, and true or false is picked from the two there are.
 */
// Exhaustive on purpose: a new kind of filter has to say whether it can be held wrongly.
const FIELD_RULES: Readonly<Record<ListPageFilterKind, Rule | undefined>> = {
  text: undefined,
  boolean: undefined,
  integer: "WHOLE",
  uuid: "UUID",
};

/** A field's rule as what its control is spread with: the rule, or nothing where it has none. */
const ruledAs = (kind: ListPageFilterKind): Readonly<{ rule?: Rule }> => {
  const rule = FIELD_RULES[kind];

  return rule === undefined ? {} : { rule };
};

/** The rule an end of each kind of range is held to. A point in time is picked as a day. */
const END_RULES: Readonly<Record<ListRangeKind, Rule>> = {
  integer: "WHOLE",
  number: "DECIMAL",
  date: "DAY",
  instant: "DAY",
};

/**
 * How what an end's control holds becomes what is asked for, as the body of
 * `(held) => ...`. `key` is the end's name as an object literal writes it,
 * and `end` which of the two it is.
 *
 * A number is read as a number, and was checked before it was asked for. A
 * day is sent as it is held, and a point in time as where that day starts or
 * ends (`instantOf`, in what is written).
 *
 * What a date control holds was checked before it was asked for as well, so
 * nothing that is no day gets this far. Both readings answer for one all the
 * same, with nothing: `READ` is typed for any text, and a function in a file
 * somebody will edit should not depend on who calls it for being right.
 */
const END_READING: Readonly<Record<ListRangeKind, (key: string, end: "from" | "to") => string>> = {
  integer: (key) => `({ ${key}: Number(held) })`,
  number: (key) => `({ ${key}: Number(held) })`,
  date: (key) => `(isDay(held) ? { ${key}: held } : {})`,
  instant: (key, end) => `{
    const at = instantOf(held, ${quoted(end)});

    return at === undefined ? {} : { ${key}: at };
  }`,
};

/**
 * What is said over the type of one request, for each thing a request can
 * carry beside where it starts. Written out four times and not put together
 * from parts: it is a sentence in somebody's file, and a sentence built from
 * halves reads like one.
 */
const ASKED: Readonly<
  Record<"whole" | "narrowed", Readonly<Record<"unsorted" | "sorted", string>>>
> = {
  whole: {
    unsorted: ` * One request for a page of the list. A new one is a new request even at the
 * same offset, which is how the page in view is fetched again.`,
    sorted: ` * One request for a page of the list: where it starts, and what the list is
 * in order of (\`undefined\` for its own order). A new one is a new request
 * even when it asks the same, which is how the page in view is fetched again.`,
  },
  narrowed: {
    unsorted: ` * One request for a page of the list: where it starts, and what the list is
 * narrowed to. A new one is a new request even when it asks the same, which
 * is how the page in view is fetched again.`,
    sorted: ` * One request for a page of the list: where it starts, what the list is
 * narrowed to, and what it is in order of (\`undefined\` for its own order). A
 * new one is a new request even when it asks the same, which is how the page
 * in view is fetched again.`,
  },
};

/**
 * The hook a list page asks another resource with, written once into a page
 * that has a field pointing at one and called once for each such field.
 * `limit` is the most records the routes give in one reply.
 */
export const useRelatedText = (limit: number, narrowing: boolean): string => `
/**
 * The most records a list gives in one reply, which is how many are asked for:
 * where there are no more than that, every record there is comes at once.
 */
const ALL_AT_ONCE = ${limit};

/**
 * How many records a pick asks for at a time, where it asks as somebody
 * types: a list to look down, and not a page of the table.
 */
const PICK_PAGE = 20;

/** One record a pick offers: its key, and what it is called. */
type RelatedChoice<Key> = Readonly<{ value: Key; label: string }>;

/**
 * Where a form's pick finds the records a field points at: what the form's
 * \`choices\` takes for the field (its \`PickFrom\`), said again here so that
 * the page imports nothing of the form's controls. Every record there is
 * (\`known\`), or a question asked as somebody types (\`asked\`).
 */
type RelatedPick<Key> =
  | Readonly<{ kind: "known"; choices: readonly RelatedChoice<Key>[] }>
  | Readonly<{
      kind: "asked";
      ask: (
        typed: string,
      ) => Promise<Readonly<{ choices: readonly RelatedChoice<Key>[]; total: number }> | undefined>;
      labelOf: (key: string) => string | undefined;
    }>;

/**
 * The order a list is asked for, as part of what it is asked: by the field
 * named, and nothing where none is, which is the list's own order.
 */
const ordered = <By extends string>(
  by: By | undefined,
): Readonly<{ sort?: Readonly<{ by: By }> }> => (by === undefined ? {} : { sort: { by } });

/**
 * What the page knows of the records one field points at. Kept beside the
 * client it is about (\`of\`): a client handed in later knows nothing yet.
 */
type Known<Key> = Readonly<{
  of: unknown;
  /** Whether the first page of them came: \`refused\` for an answer that was not the records. */
  listed: "asking" | "listed" | "refused";
  /** What each record that came is called, by its key as text. */
  labels: ReadonlyMap<string, string>;
  /** Every record there is, to pick from, where the first page held them all. */
  choices: readonly Readonly<{ value: Key; label: string }>[] | undefined;
  /** The keys already asked for one at a time, whatever came of it. */
  asked: ReadonlySet<string>;
}>;

const knowing = <Key>(of: unknown): Known<Key> => ({
  of,
  listed: "asking",
  labels: new Map(),
  choices: undefined,
  asked: new Set(),
});

/**
 * Asks another resource about the records one field points at: the first page
 * of them, as many as a list gives at once, and then each key in view that was
 * not on it, once. What comes of it is a label for any key (the key itself
 * until it is known, and where it cannot be), and where a form picks one,
 * where it is picked from: every record there is, where that page held them
 * all, and otherwise a question asked as somebody types, where the label can
 * be asked about (\`search\`). Where it cannot, the key is typed: a form that
 * offered the first page would hide the rest. The records are asked for in
 * the order of what they are called, where the list has that order (\`by\`):
 * a list to pick from is looked down for a name.
 *
 * Nothing here is said to the person looking. An answer that is not the
 * records (they may not list them, the server did not answer) leaves every key
 * as it is and the field typed, which is the page as it is without this.
 */
const useRelated = <Key extends string | number, Item, Filter = never, By extends string = never>(
  related: Related<Key, Item, Filter, By> | undefined,
  inView: readonly Key[],
  keyOf: (item: Item) => Key,
  labelOf: (item: Item) => string,
  // How a pick's typing narrows the list: the filter that asks for the
  // records whose label holds it. \`undefined\` where the field is not picked
  // or its label cannot be asked about.
  search: ((typed: string) => Filter) | undefined,
  // The field the records are put in order by: what they are called.
  // \`undefined\` where the list has no such order, and they come in its own.
  by: By | undefined,
  // How many times the page has written to the records asked about, where
  // they are its own: each write is a reason to ask again.
  written = 0,
) => {
  const client = related?.client;
  const [held, setHeld] = useState<Known<Key>>(() => knowing(client));
  const known = held.of === client ? held : knowing<Key>(client);

  useEffect(() => {
    if (client === undefined) return undefined;

    // Called off when the client is replaced and when the page goes away, as
    // the list's own question is.
    const question = new AbortController();

    void client.list({ limit: ALL_AT_ONCE, offset: 0, ...ordered(by) }).then(({ page }) => {
      if (question.signal.aborted) return;

      const items = page?.items ?? [];

      setHeld({
        of: client,
        listed: page === undefined ? "refused" : "listed",
        labels: new Map(items.map((item) => [String(keyOf(item)), labelOf(item)])),
        choices:
          page !== undefined && page.total <= items.length
            ? items.map((item) => ({ value: keyOf(item), label: labelOf(item) }))
            : undefined,
        asked: new Set(),
      });
    });

    return () => question.abort();
    // Not \`keyOf\` and \`labelOf\`: they read a record the same way every time,
    // and are made again on every render.
  }, [client, by, written]);

  // Each key in view that the first page did not hold and nobody has asked
  // for yet, once each. Not while the first page is on its way, which may
  // hold it, nor where it was refused, which this would be too.
  const read = client?.read;
  const missing =
    known.listed === "listed" && read !== undefined
      ? [...new Map(inView.map((key) => [String(key), key])).entries()].filter(
          ([text]) => !known.labels.has(text) && !known.asked.has(text),
        )
      : [];
  const wanted = missing.map(([text]) => text).join("\\n");

  useEffect(() => {
    if (read === undefined || missing.length === 0) return;

    setHeld((before) =>
      before.of === client
        ? { ...before, asked: new Set([...before.asked, ...missing.map(([text]) => text)]) }
        : before,
    );
    missing.forEach(([text, key]) => {
      void read(key).then(({ record }) => {
        if (record === undefined) return;

        setHeld((before) =>
          before.of === client
            ? { ...before, labels: new Map([...before.labels, [text, labelOf(record)]]) }
            : before,
        );
      });
    });
    // \`wanted\` is \`missing\` as text, which is the same from one render to
    // the next while the keys are.
  }, [client, read, wanted]);

  // What a pick asks as somebody types: the first records whose label holds
  // it, and how many hold it in all. With nothing typed, the first records,
  // asked for with no filter: one that asks for an empty text would leave out
  // the records with no label at all. Made once for each client, since a pick
  // takes a new \`ask\` for a new question.
  const searches = search !== undefined;
  const ask = useMemo(
    () =>
      client === undefined || search === undefined
        ? undefined
        : (typed: string) =>
            client
              .list(
                typed === ""
                  ? { limit: PICK_PAGE, offset: 0, ...ordered(by) }
                  : { limit: PICK_PAGE, offset: 0, filter: search(typed), ...ordered(by) },
              )
              .then(({ page }) =>
                page === undefined
                  ? undefined
                  : {
                      choices: page.items.map((item) => ({
                        value: keyOf(item),
                        label: labelOf(item),
                      })),
                      total: page.total,
                    },
              ),
    // Not \`search\`, \`keyOf\` and \`labelOf\`: they ask and read the same way
    // every time, and are made again on every render.
    [client, searches, by],
  );
  const choices: RelatedPick<Key> | undefined =
    known.choices !== undefined
      ? { kind: "known", choices: known.choices }
      : known.listed === "listed" && ask !== undefined
        ? { kind: "asked", ask, labelOf: (text: string) => known.labels.get(text) }
        : undefined;${when(
          narrowing,
          `
  // What a control over the list picks from. The same, and before the first page has
  // come as well, where the records can be asked about as somebody types: a control
  // that came in with the answer would move the ones beside it.
  const offers: RelatedPick<Key> | undefined =
    choices ??
    (known.listed === "asking" && ask !== undefined
      ? { kind: "asked", ask, labelOf: (text: string) => known.labels.get(text) }
      : undefined);`,
        )}

  return {
    shown: (key: Key): RelatedShown => ({
      label: known.labels.get(String(key)) ?? String(key),
      link: related?.linkTo?.(key),
    }),
    choices,${when(narrowing, "\n    offers,")}
  };
};
`;

/**
 * What the page holds of a list it follows, and the functions that say what
 * each thing that happens does to it. `following` is the type of how the
 * following stands. Its names are the page's file's own: none is one a
 * generated page has for something else.
 */
const newsHelpers = (noun: string, following: string, creates: boolean): string => `${mostTold}
/** What has been told of the list since it was last asked for. */
type News = Readonly<{
  /** Which following this is of. Another begins anew, from what there is then. */
  turn: number;
  /** What the list was narrowed to when these were told. */
  about: string;
  /**
   * Each ${noun} that was told, by its key. \`asked\` once the list has been
   * asked for since: its answer has them, wherever in the list they are.
   */
  told: readonly Readonly<{ key: string; asked: boolean }>[];${when(
    creates,
    `
  /** The ones made on this page, which are no news to whoever made them. */
  mine: readonly string[];`,
  )}
}>;

const NO_NEWS: News = { turn: 0, about: "", told: []${when(creates, ", mine: []")} };

/** Another ${noun} is told. */
${
  // A page that makes nothing has none of its own to leave out, and a function
  // nothing calls does not compile in a project that asks for none.
  creates
    ? `const withTold = (news: News, about: string, key: string): News =>
  news.mine.includes(key)
    ? news
    : {
        ...news,
        about,
        told: [...(news.about === about ? news.told : []), { key, asked: false }].slice(-MOST_TOLD),
      };

/** One was made on this page, which may be told before the answer to that is here. */
const withMine = (news: News, key: string): News => ({
  ...news,
  told: news.told.filter((one) => one.key !== key),
  mine: [...news.mine, key],
});`
    : `const withTold = (news: News, about: string, key: string): News => ({
  ...news,
  about,
  told: [...(news.about === about ? news.told : []), { key, asked: false }].slice(-MOST_TOLD),
});`
}

/** The list is asked for. */
const whileAsked = (news: News): News => ({
  ...news,
  told: news.told.map((one) => ({ ...one, asked: true })),
});

/**
 * It was answered: what had been told by the time it was asked for is no
 * longer news. Where the answer was not the list, it all still is.
 */
const onceAnswered = (news: News, listed: boolean): News => ({
  ...news,
  told: listed
    ? news.told.filter(({ asked }) => !asked)
    : news.told.map((one) => ({ ...one, asked: false })),
});

/** Followed from here on, with what there is now being no news. */
const anew = (news: News): News => ({ ...news, turn: news.turn + 1, told: [] });

/**
 * What the line over the table says. How many are new, and that nobody is
 * counting where that is so: a page that says nothing is otherwise taken to
 * say that there is nothing. Not for a first failure, which is most often a
 * service that is starting again and is over in a second. Short enough, with a
 * count before it, for one line of a phone: a second line would move the table.
 * \`more\` is that there are at least so many, and that the rest were not kept.
 */
const newsOf = (fresh: number, more: boolean, following: ${following}): string =>
  [
    ...(fresh === 0 ? [] : [\`\${fresh}\${more ? "+" : ""} new\`]),
    ...(following.kind === "waiting" && following.failures > 1
      ? ["Cannot check for new ones"]
      : following.kind === "ended"
        ? ["Stopped checking for new ones"]
        : []),
  ].join(". ");
`;

/**
 * The same for a list that is told of what was changed as well. What is told is then a
 * version of a record, its key and when it was last changed: the page's own writes are
 * left out by that, and so is what the rows in view have already.
 */
const changedNewsHelpers = (
  noun: string,
  following: string,
  /** Whether the page writes records, which are then no news to whoever wrote them. */
  writes: boolean,
  { record, key, change }: Readonly<{ record: string; key: string; change: string }>,
): string => `${mostTold}
/** A ${noun} as it was at one moment: its key, and when it had last been changed. */
type Version = Readonly<{ key: string; at: string }>;

/** What has been told of the list since it was last asked for. */
type News = Readonly<{
  /** Which following this is of. Another begins anew, from what there is then. */
  turn: number;
  /** What the list was narrowed to when these were told. */
  about: string;
  /**
   * Each ${noun} that was told, once however often it was, as it was told last.
   * \`asked\` once the list has been asked for since: its answer has them, wherever in
   * the list they are.
   */
  told: readonly (Version & Readonly<{ changed: boolean; asked: boolean }>)[];${when(
    writes,
    `
  /** The ones written on this page, which are no news to whoever wrote them. */
  mine: readonly Version[];`,
  )}
}>;

const NO_NEWS: News = { turn: 0, about: "", told: []${when(writes, ", mine: []")} };

const versionOf = (record: ${record}): Version => ({
  key: String(${at("record", key)}),
  at: String(${at("record", change)}),
});
${when(
  // Asked of what was written here, and of nothing else.
  writes,
  `
const isSame = (one: Version, other: Version): boolean =>
  one.key === other.key && one.at === other.at;
`,
)}
/** Another ${noun} is told, as new or as changed. */
const withTold = (news: News, about: string, record: ${record}, changed: boolean): News => {
  const version = versionOf(record);
  const told = news.about === about ? news.told : [];
  const before = told.find((one) => one.key === version.key && !one.asked);

  return ${when(
    writes,
    `news.mine.some((one) => isSame(one, version))
    ? news
    : `,
  )}{
        ...news,
        about,
        told: [
          ...told.filter((one) => one.key !== version.key),
          {
            ...version,
            // New until the list has been asked for, whatever becomes of it before then.${when(
              writes,
              `
            // And one that was made here is changed, if somebody has written to it since.`,
            )}
            changed: before?.changed ?? ${when(writes, "(")}changed${when(writes, " || news.mine.some((one) => one.key === version.key))")},
            asked: false,
          },
        ].slice(-MOST_TOLD),
      };
};
${when(
  writes,
  `
/** One was written on this page, which may be told before the answer to that is here. */
const withMine = (news: News, record: ${record}): News => {
  const version = versionOf(record);

  return {
    ...news,
    told: news.told.filter((one) => !isSame(one, version)),
    mine: [...news.mine, version],
  };
};
`,
)}
/** The list is asked for. */
const whileAsked = (news: News): News => ({
  ...news,
  told: news.told.map((one) => ({ ...one, asked: true })),
});

/**
 * It was answered: what had been told by the time it was asked for is no
 * longer news. Where the answer was not the list, it all still is.
 */
const onceAnswered = (news: News, listed: boolean): News => ({
  ...news,
  told: listed
    ? news.told.filter(({ asked }) => !asked)
    : news.told.map((one) => ({ ...one, asked: false })),
});

/** Followed from here on, with what there is now being no news. */
const anew = (news: News): News => ({ ...news, turn: news.turn + 1, told: [] });

/** \`more\` is that there are at least so many, and that the rest were not kept. */
type Counts = Readonly<{ fresh: number; changed: number; more: boolean }>;

/**
 * How many are new and how many were changed, less what the rows in view have
 * already: a ${noun} is told a moment after it is stored, and a list asked for in that
 * moment has it. One that is in view and was changed after it was told as new is a
 * change, to whoever looks at that row.
 */
const countsOf = (
  news: News,
  about: string,
  rows: readonly ${record}[],
): Counts => {
  const inView = new Map(rows.map((row) => [versionOf(row).key, versionOf(row).at]));
  const unseen = (news.about === about ? news.told : []).filter(({ key, at }) => {
    const shown = inView.get(key);

    return shown === undefined || Date.parse(shown) < Date.parse(at);
  });
  const changed = unseen.filter((one) => one.changed || inView.has(one.key)).length;

  return { fresh: unseen.length - changed, changed, more: news.told.length >= MOST_TOLD };
};

/**
 * What the line over the table says. How many are new and how many were changed, and
 * that nobody is counting where that is so: a page that says nothing is otherwise
 * taken to say that there is nothing. Not for a first failure, which is most often a
 * service that is starting again and is over in a second. Short enough, with the
 * counts before it, for one line of a phone: a second line would move the table.
 */
const newsOf = (
  { fresh, changed, more }: Counts,
  following: ${following},
): string =>
  [
    ...(fresh + changed === 0
      ? []
      : [
          [
            ...(fresh === 0 ? [] : [\`\${fresh}\${more ? "+" : ""} new\`]),
            ...(changed === 0 ? [] : [\`\${changed}\${more ? "+" : ""} changed\`]),
          ].join(", "),
        ]),
    ...(following.kind === "waiting" && following.failures > 1
      ? ["Cannot check for new ones"]
      : following.kind === "ended"
        ? ["Stopped checking for new ones"]
        : []),
  ].join(". ");
`;

/**
 * How many of what it was told a page keeps, told here for both kinds of page. Each is
 * gone over for each one that comes and each time the page is drawn, so a page nobody
 * refreshes on a busy list would be slower by the hour. Nobody counts past it: what is
 * said then is that there are more.
 */
const mostTold = `
/** How many of what was told are kept: the newest. Where there are as many, the line says that there are more. */
const MOST_TOLD = 1_000;
`;

export const emitListPageState = (input: ListPageStateInput): ListPageState => {
  const hook = `use${input.name}ListPage`;
  const mayType = `${input.name}ListPageMay`;
  const optionsType = `${input.name}ListPageOptions`;
  const relatedType = `${input.name}ListPageRelated`;
  const underType = `${input.name}ListPageUnder`;
  const underBy = input.under ?? [];
  const nested = underBy.length > 0;
  /** An expression that holds while `under` is not of this field: with one, that there is none. */
  const notUnder = (field: string): string =>
    underBy.length === 1
      ? "under === undefined"
      : `under === undefined || !(${quoted(field)} in under)`;
  const { calls, record, type: clientType } = input.client;
  const { form, noun } = input;
  // A page can only do what the client has a method for, and can only create
  // or edit where there is a form to do it in.
  const given = form?.given;
  // What a new record is given, where the page can say: the word its state
  // starts as.
  const start = given?.start;
  // Or what it can say only while it is under the record: that record's key.
  const givenUnder = start === undefined ? given?.under : undefined;
  const create =
    form === undefined || (given !== undefined && start === undefined && givenUnder === undefined)
      ? undefined
      : calls.create;
  // What the form is given while it is open on no record.
  const givenAfresh =
    given === undefined ? "" : start === undefined ? `${given.from}({})` : "NEW_GIVEN";
  const update = form === undefined ? undefined : calls.update;
  const remove = calls.delete;
  const givenOfRecord = given === undefined ? "" : `, given: ${given.from}(record)`;
  const exported = input.exported;
  // A file of records is records created: only where the page creates, and
  // withheld from whoever may not.
  // Nor where it creates only under another record: a file's rows say for
  // themselves what they point at, and cannot be given it.
  const imported = create === undefined || givenUnder !== undefined ? undefined : input.imported;
  const can = {
    create: create !== undefined,
    edit: update !== undefined,
    remove: remove !== undefined,
    // Whoever may see the list may have it as a file: the routes answer the
    // two alike, and refuse them alike.
    export: exported !== undefined,
    import: imported !== undefined,
  };
  // What a file can be told that it has a sentence of its own for, each by
  // its kind; the rest are said as any other call's refusal is.
  const ofAFile = (kind: string): boolean =>
    imported?.call.others.includes(kind) === true && OF_A_FILE.includes(kind);
  const edits = can.create || can.edit;
  const guarded = edits || can.remove;
  const asksEdit = can.edit && input.byRecord?.edit === true;
  const asksRemove = can.remove && input.byRecord?.remove === true;
  const mayOf = (asks: boolean): string =>
    asks ? `boolean | ((record: ${input.client.record}) => boolean)` : "boolean";
  const saves = [create, update].flatMap((call) => (call === undefined ? [] : [call]));
  // A save that was not valid is the form's to show, field by field, so it is
  // not among what this page has a sentence for.
  const told = saves.some((call) => call.others.includes(INVALID));
  const refused = inOrder([
    ...calls.list.others,
    ...(exported?.call.others ?? []),
    ...(imported?.call.others.filter((kind) => !ofAFile(kind)) ?? []),
    ...saves.flatMap((call) => call.others.filter((kind) => kind !== INVALID)),
    ...(remove?.others ?? []),
    // A save that asks for the record first can end as that read does.
    ...(given?.start !== undefined && update?.others.includes(CHANGED) === true
      ? (calls.read?.others ?? [])
      : []),
  ]);
  // A save is kept from undoing somebody else's where the update can be held
  // to a version and there is a way to learn which version a row is. Without
  // either, an edit writes over whatever is there, as every edit once did.
  const read = update?.others.includes(CHANGED) === true ? calls.read : undefined;
  const kept = read !== undefined;
  // Where the form is given the record's state, an edit saved before the
  // record's own answer arrived would send the word the list's row held. The
  // save then asks for the record first (`unread`, below).
  const readsFirst = read !== undefined && start !== undefined && update !== undefined;
  const version = when(kept, ", version, behind");
  // `conflict` from a create is a key that is taken. From anything that
  // writes over a record it is a write that could not be made as things
  // stood. Where a page can be told both, the second has a sentence of its
  // own and the lines that say it choose between them.
  const taken = create?.others.includes(CONFLICT) === true;
  const contends = (call: ListPageCall | undefined): boolean =>
    call?.others.includes(CONFLICT) === true;
  const twoConflicts = taken && (contends(update) || contends(remove));
  const said = (kind: string): string =>
    kind === CONFLICT && !taken ? sayingForWrite(kind, noun) : sayingFor(kind, noun);
  const saidOf = (call: ListPageCall | undefined, reply: string): string =>
    twoConflicts && contends(call)
      ? `${reply}.kind === ${quoted(CONFLICT)} ? CONTENDED : SAID[${reply}.kind]`
      : `SAID[${reply}.kind]`;
  const saved = saves.map((call) => `reply.kind === ${quoted(call.done)}`).join(" || ");
  const id = at("record", input.key);
  const { data, followed } = input;
  const follows = followed !== undefined;
  // What a write is made through: the client itself, or where there is a
  // cache, the client whose writes tell it. One name for every write the
  // page makes, so that none of them can be left going round the cache.
  const writer = data?.writes === undefined ? "client" : "writes";
  const rangedBy = input.filter?.ranges ?? [];
  const filter =
    input.filter !== undefined && (input.filter.fields.length > 0 || rangedBy.length > 0)
      ? input.filter
      : undefined;
  const narrowedBy = filter?.fields ?? [];
  const narrows = filter !== undefined;
  // A number can be held wrongly, and a uuid (`FIELD_RULES`): any other text
  // is something to look for, and a choice is picked from what there is.
  const numbers = narrowedBy.filter((field) => field.kind === "integer");
  // The two ends of each range, the least first, each a control of its own
  // by the name it was given. Every one of them can be held wrongly.
  const ends = rangedBy.flatMap((range) =>
    (["from", "to"] as const).map((end) => ({ name: range[end], kind: range.kind, end })),
  );
  const days = ends.some((end) => END_RULES[end.kind] === "DAY");
  const instants = ends.some((end) => end.kind === "instant");
  // Every control, in the order they are drawn: the fields, then the ranges.
  const controls: readonly Readonly<{
    name: string;
    reading: string;
    rule?: Rule;
    picked?: true;
  }>[] = [
    ...narrowedBy.map((field) => ({
      name: field.name,
      ...(field.picked === undefined ? {} : { picked: field.picked }),
      reading: `({ ${keyed(field.kind === "text" ? (field.contains ?? field.name) : field.name)}: ${READING[field.kind]} })`,
      ...ruledAs(field.kind),
    })),
    ...ends.map((end) => ({
      name: end.name,
      reading: END_READING[end.kind](keyed(end.name), end.end),
      rule: END_RULES[end.kind],
    })),
  ];
  const checked = controls.some((control) => control.rule !== undefined);
  // Which controls are folded away behind a button, by the names they are
  // kept under. The rule is the page's (`foldedListFilters`) and is asked
  // here, since the state is what holds whether they are drawn; the binding
  // then says what was folded to whoever draws them.
  const foldedAway = foldedListFilters(
    narrowedBy.map((field) => field.name),
    rangedBy,
  );
  const folds = foldedAway.length > 0;
  // What a refusal leaves: the view as it was, but for controls that are
  // folded away while one of them is what is wrong. They are drawn then,
  // since a control says what is wrong with it only where it can be seen.
  const refusedAs = folds
    ? "FOLDED.some((name) => wrongIn(narrowed, name) !== undefined) && !held.more\n          ? { ...held, more: true }\n          : held"
    : "held";
  const ruled = (rule: Rule): boolean => controls.some((control) => control.rule === rule);
  const views = input.details === true;
  const { sort, uncounted } = input;
  const sorts = sort !== undefined;
  // One statement for each module a type comes from, the client's first: the
  // filter's and the sort's are among the client's where that is where they
  // are, and share a statement of their own where they share another module.
  const typed: readonly Readonly<{ type: string; from: string }>[] = [
    { type: clientType, from: input.client.from },
    { type: record, from: input.client.from },
    ...(filter === undefined ? [] : [{ type: filter.type, from: filter.from }]),
    ...(sort === undefined ? [] : [{ type: sort.type, from: sort.from }]),
  ];
  const typeImports = typed
    .map(({ from }) => from)
    .filter((from, at, all) => all.indexOf(from) === at)
    .map(
      (from) =>
        `import type { ${typed
          .filter((entry) => entry.from === from)
          .map((entry) => entry.type)
          .join(", ")} } from ${quoted(from)};`,
    )
    .join("\n");

  // Where somebody else's change came in while this one was being typed over
  // the record as it was, nothing is sent (\`behind\`, set as the record's own
  // answer arrives). Sent with no version it would write over theirs, and
  // with the version that answer named it would write over theirs as well:
  // what was typed was typed over what they replaced.
  const unsent = `// Somebody else's change came in while this was being typed over the
    // record as it was. Sent, what was typed would undo theirs, whatever
    // version it named: so it is not, and the form says why.
    if (${when(create !== undefined, "record !== undefined && ")}behind) {
      return [{ path: "", message: SAID.${CHANGED} }];
    }

    `;
  const sent = (call: string): string =>
    readsFirst
      ? `(version === undefined ? unread(record, data) : ${writer}.${call}(${id}, data, version))`
      : `${writer}.${call}(${id}, data${when(kept, ", version")})`;
  // A save is noted before its answer, in the page's own state and not read
  // off the form's "submitting": it is beside the record's own answer there,
  // so the two are read together, it is one thing under every state library,
  // and it outlasts the save's answer, so that the two answers come to the
  // same in either order.
  const noted = `// Noted for the record's own answer, where that is still to come: what
    // the form holds has been sent, and is not to be replaced under it.
    setView((held) => ({ ...held, editing: { ...held.editing, sent: true } }));

    `;
  const save =
    create !== undefined && update !== undefined
      ? `const { record, opening${version} } = view.editing;
${when(
  kept,
  `
    ${unsent}${noted}`,
)}${when(!kept, "    ")}const reply =
      record === undefined
        ? await ${writer}.${create.name}(data)
        : await ${sent(update.name)};`
      : create !== undefined
        ? `const { opening } = view.editing;
    const reply = await ${writer}.${create.name}(data);`
        : `const { record, opening${version} } = view.editing;

    // Opened by \`edit\` and by nothing else, so there is one. Said for the
    // compiler, which sees a dialog that starts shut.
    if (record === undefined) return undefined;

    ${when(kept, `${unsent}${noted}`)}const reply = await ${sent(update?.name ?? "update")};`;
  // What a save that did not go through says. Only an edit can be told the
  // second kind of conflict, and with a create beside it \`record\` is what
  // says which of the two this save was.
  const saidOfSave =
    twoConflicts && contends(update)
      ? `${when(create !== undefined, "record !== undefined && ")}reply.kind === ${quoted(CONFLICT)} ? CONTENDED : SAID[reply.kind]`
      : "SAID[reply.kind]";

  // What the effect says of a question that is called off, which lists what
  // can replace one. The first is the text as it was before a list could be
  // put in order, kept to the letter so that a page with nothing to sort by
  // is the file it was. With an order among what replaces a question the
  // list no longer fits the line it was on, so those two are set again.
  const calledOff = !sorts
    ? `    // Called off when this question is replaced by another (a different page,
    // a different size, a different client${when(narrows, ", a list narrowed differently")}) and when the page goes away. Two
    // questions asked one after the other can be answered in either order,
    // and the answer to one that was called off is dropped. The request is
    // not stopped, since the client takes no signal: it is its answer that is
    // not listened to. A flag would do, and this is the platform's own.`
    : narrows
      ? `    // Called off when this question is replaced by another (a different page,
    // a different size, a different client, a list narrowed differently, a
    // list in another order) and when the page goes away. Two questions asked
    // one after the other can be answered in either order, and the answer to
    // one that was called off is dropped. The request is not stopped, since
    // the client takes no signal: it is its answer that is not listened to. A
    // flag would do, and this is the platform's own.`
      : `    // Called off when this question is replaced by another (a different page,
    // a different size, a different client, a list in another order) and when
    // the page goes away. Two questions asked one after the other can be
    // answered in either order, and the answer to one that was called off is
    // dropped. The request is not stopped, since the client takes no signal:
    // it is its answer that is not listened to. A flag would do, and this is
    // the platform's own.`;

  // What is said over the list of what narrows the list. The first is the
  // text as it was before a list could be narrowed to a range, kept to the
  // letter so that a page with no range is the file it was.
  const narrowedDoc =
    ends.length === 0
      ? "/** The fields this list can be narrowed by, in the order their controls are drawn. */"
      : narrowedBy.length === 0
        ? `/**
 * What this list can be narrowed by, in the order the controls are drawn: the
 * two ends of each range of a field, the least a record may hold and then the
 * most, by the names the routes take them by.
 */`
        : `/**
 * What this list can be narrowed by, in the order the controls are drawn, each
 * by the name the routes take it by: the fields, for the records that hold
 * exactly a value, and then the two ends of each range of a field, the least
 * a record may hold and then the most.
 */`;

  // What a date control's text is read with, for a page that has one.
  const dayReading = when(
    days,
    `
/**
 * A day a calendar has, as \`YYYY-MM-DD\`: the 30th of February is not one. It
 * is what a date control holds, whatever it shows, and it is the pattern the
 * routes read a day by.
 */
const ISO_DAY = /${ZOD_DATE}/;

/**
 * Whether text is a day the list can be asked about: one a calendar has, and
 * not in the year 0000. ISO text can spell that year and no calendar a
 * database keeps has it, so the routes refuse it.
 *
 * What a date control holds is not always one. A browser lets the year run
 * to six digits unless it is told the last day there is, which is advice it
 * may not take; and where a browser has no date control the box is one of
 * text, and holds whatever was typed.
 */
const isDay = (held: string): boolean => ISO_DAY.test(held) && !held.startsWith("0000-");
${when(
  instants,
  `
/** The first point in time a record can hold, and the last, as the routes spell one. */
const FIRST_INSTANT = ${quoted(`${LIST_RANGE_DAYS.first}T00:00:00.000Z`)};
const LAST_INSTANT = ${quoted(`${LIST_RANGE_DAYS.last}T23:59:59.999Z`)};

/**
 * A day, as the point in time one end of a range is asked at: where the day
 * starts (\`from\`), or its last millisecond (\`to\`), spelled in UTC as the
 * routes take one. Both ends of a range are in it, so the last millisecond of
 * a day is the last thing "to that day" takes in. \`undefined\` for text that
 * is no day the list can be asked about (\`isDay\`), whoever hands it over:
 * there is no point in time to give for one, and none is made up.
 *
 * A day, and not a time of day: a list is narrowed to what was made since
 * Monday, or up to the end of March. A control that also asked for the hour
 * would ask everybody for something almost nobody means.
 *
 * The day of whoever is looking, and not UTC's. It is their calendar the day
 * was picked from, and their clock the table under these controls writes a
 * time by. Read as UTC's, "from the 4th" would leave out what the table shows
 * at one in the morning on the 4th to anyone east of Greenwich, and bring in
 * the evening of the 3rd for anyone west.
 *
 * The end of a day is the start of the next less a millisecond, and not its
 * own 23:59:59.999. Where clocks go back at midnight exactly, the last hour
 * of a day comes twice, and a time of day names only the first of the two. A
 * day with no midnight, because clocks went forward over it, starts where
 * they landed.
 *
 * Not covered: clocks that go back over midnight from just after it, so
 * that a day's last hour comes again once the next day has begun. The next
 * day is taken to start at the first of its two midnights. St. John's and
 * Goose Bay went back that way, from a minute past midnight, on the autumn
 * days of 1987 to 2010: there "to" the day before ends an hour early (two,
 * in 1988), and what was made in the hour between is in the range "from"
 * the day after. Nothing is in both and nothing in neither, and neither
 * place does so now. Clocks that go back to midnight from later in the
 * night are not this case: the hour that comes twice is all the new day's.
 * A day a place had twice or not at all when it moved across the date line
 * (Juneau, 18 October 1867) is out by that day.
 *
 * An end that falls outside the years a record can hold, as the start of
 * year 1 does east of Greenwich, stays at the first point in time there is,
 * or the last. No record holds anything beyond either, so the range is the
 * same one, and the routes are sent no year they would refuse.
 */
const instantOf = (day: string, end: "from" | "to"): string | undefined => {
  // Asked first, of whatever this was handed. Everything under it is of a
  // day a calendar has, in a year of four digits, and none of it can fail.
  if (!isDay(day)) return undefined;

  // The day after, by the calendar: counted in UTC, where every day is as
  // long as every other.
  const after = new Date(Date.parse(\`\${day}T00:00:00.000Z\`) + 86_400_000).toISOString();
  // ISO text with no zone on it is read in the zone of whoever is looking.
  const spelled = new Date(
    end === "from"
      ? Date.parse(\`\${day}T00:00:00.000\`)
      : Date.parse(\`\${after.slice(0, after.indexOf("T"))}T00:00:00.000\`) - 1,
  ).toISOString();

  // Only the first day there is can start in the year before it, and only
  // the last can end in the year after: that one is spelled with a sign and
  // two digits more than the twenty-four characters of any other.
  return end === "from"
    ? spelled.startsWith("0000-")
      ? FIRST_INSTANT
      : spelled
    : spelled.length === 24
      ? spelled
      : LAST_INSTANT;
};
`,
)}`,
  );

  const readDoc = days
    ? `/**
 * What one control holds, read as what the routes compare a record with.
 * Asked only of a control that holds something. What a date control holds
 * that is no day is refused before anything is asked (\`wrongIn\`). Read here
 * all the same, it narrows nothing.
 */`
    : `/**
 * What one control holds, read as what the routes compare a record with.
 * Asked only of a control that holds something.
 */`;

  // The routes' rule for a whole number, as an expression of `held`: written
  // into both forms of the checking below, from the one pattern handed over.
  const wholeHolds = `/${filter?.rules.whole ?? ""}/.test(held) && Number.isSafeInteger(Number(held))`;

  // What holds a control to what can be asked for. With no range and no
  // uuid it is the text as it was, to the letter: one list of the controls
  // that take a whole number. With either there is more than one way to hold
  // something wrongly, so each control that can is given the rule it is held to.
  const rules: Readonly<Record<Rule, string>> = {
    WHOLE: `/**
 * A whole number, as the routes read one: digits, with a minus sign or
 * without, and none that a number cannot hold exactly.
 */
const WHOLE: Rule = {
  holds: (held) => ${wholeHolds},
  says: ${quoted(filter?.rules.said.integer ?? "")},
};`,
    DECIMAL: `/**
 * A number, as the routes read one: digits, with a minus sign, a fraction or
 * an exponent, or without. What the pattern takes may still be past what a
 * number is (\`1e999\`), and is then no finite one.
 */
const DECIMAL: Rule = {
  holds: (held) =>
    /${filter?.rules.decimal ?? ""}/.test(held) && Number.isFinite(Number(held)),
  says: ${quoted(filter?.rules.said.number ?? "")},
};`,
    DAY: `/**
 * A day the list can be asked about (\`isDay\`), and nothing else a date
 * control can come to hold: a year of more than four digits, the year 0000,
 * or text where the browser drew a plain box. Said beside the control like a
 * wrong number, and for the same reason. Left unsaid, the list would be
 * asked for as if the control were empty while it still showed a date.
 */
const DAY: Rule = {
  holds: isDay,
  says: ${quoted(filter?.rules.said.day ?? "")},
};`,
    UUID: `/**
 * A uuid, as the routes read one, in either case. The control that holds one
 * picks a record and holds its key, and takes what is typed for the key once
 * a question of its own was refused. What is typed there may be part of a
 * name, which sent as it is the routes refuse of the whole request.
 */
const UUID: Rule = {
  holds: (held) => /${filter?.rules.uuid ?? ""}/i.test(held),
  says: ${quoted(filter?.rules.said.uuid ?? "")},
};`,
  };
  const checking =
    ends.length === 0 && !ruled("UUID")
      ? when(
          numbers.length > 0,
          `
/** The controls that take a number, which is all a control here can hold wrongly. */
const NUMBERS: readonly Narrowed[] = [${numbers.map((field) => quoted(field.name)).join(", ")}];

/**
 * What is wrong with what one control holds, or \`undefined\`. The routes
 * would refuse the same thing in the same words, of the whole request; said
 * here it is said beside the control, and nothing is sent.
 */
const wrongIn = (narrowing: Narrowing, name: Narrowed): string | undefined => {
  const held = narrowing[name].trim();

  return !NUMBERS.includes(name) ||
    held === "" ||
    (${wholeHolds})
    ? undefined
    : ${quoted(filter?.rules.said.integer ?? "")};
};
`,
        )
      : `
/**
 * What a control that can hold something wrongly has to hold, and what is
 * said beside it where it does not: the routes' own rule for that kind of
 * value, and their own words for one that breaks it.
 */
type Rule = Readonly<{ holds: (held: string) => boolean; says: string }>;

${EVERY_RULE.filter(ruled)
  .map((rule) => rules[rule])
  .join("\n\n")}

/**
 * The controls that can hold something that cannot be asked for, each with
 * the rule it is held to. One that is not here takes whatever it holds: any
 * ${when(ruled("UUID"), "other ")}text is something to look for, and a choice is picked from what there is.
 */
const RULES: Readonly<Partial<Record<Narrowed, Rule>>> = {
${controls
  .flatMap((control) =>
    control.rule === undefined ? [] : [`  ${keyed(control.name)}: ${control.rule},`],
  )
  .join("\n")}
};

/**
 * What is wrong with what one control holds, or \`undefined\`. The routes
 * would refuse the same thing in the same words, of the whole request; said
 * here it is said beside the control, and nothing is sent.
 */
const wrongIn = (narrowing: Narrowing, name: Narrowed): string | undefined => {
  const held = narrowing[name].trim();
  // Its own, and not one every object has: a field can be called
  // \`constructor\` or \`toString\`, and what an object answers for a name like
  // that when it was given no such member is no rule.
  const rule = Object.hasOwn(RULES, name) ? RULES[name] : undefined;

  return rule === undefined || held === "" || rule.holds(held) ? undefined : rule.says;
};
`;

  const pointing = input.related?.fields ?? [];
  const relates = pointing.length > 0;
  // The fields that are picked over the list by what they point at.
  const over = narrowedBy.flatMap(({ name, picked }) => (picked === true ? [name] : []));
  // Where the rows on screen are read from. A page that asks the client
  // itself draws the last page it was answered with. One that reads through
  // a cache draws what the cache held for the question while the routes are
  // asked it, and that is kept apart from what they answered (`drawn`).
  const inView = input.data === undefined ? "view" : "drawn";
  const picks = edits ? pointing.filter((related) => related.picked) : [];
  // Whether any field points at the page's own records, and the page can
  // write one: only then is there a count of its writes to keep.
  const counts = (edits || can.remove) && pointing.some((related) => related.own);
  // Each field's own: which other resource it asks, and with which keys. The
  // keys are the ones on the page in view, where the rows are.
  const asking = pointing
    .map(
      (related) => `    ${keyed(related.field)}: useRelated(
      ${at("related", related.field)},
      ${inView}.rows.flatMap((row) =>
        ${at("row", related.field)} === undefined || ${at("row", related.field)} === null ? [] : [${at("row", related.field)}],
      ),
      (item) => ${keyOf(related)},
      (item) => ${labelOf(related)},
      ${
        // Asked as somebody types only where the form or a control over the
        // list picks it and its label can be asked about.
        related.to.contains !== undefined &&
        (picks.includes(related) || over.includes(related.field))
          ? `(typed) => ({ ${keyed(related.to.contains)}: typed })`
          : "undefined"
      },
      ${
        // In the order of what they are called, where their list has it.
        related.to.sort === undefined ? "undefined" : JSON.stringify(related.to.sort)
      },${when(related.own, "\n      view.written,")}
    ),`,
    )
    .join("\n");

  // What a page that takes in a file of records says of one, and how it reads
  // the client's answer. Each kind of answer a file has a sentence of its own
  // for has an arm, where the client can give it; the rest are a subset left
  // to `default`, which says them as the page says them anywhere else.
  const limit = imported?.limit ?? 0;
  const largest = `${Number((limit / 1024 / 1024).toFixed(2))} MiB`;
  const plural = imported?.plural ?? "";
  const counted = (kind: string, arm: string): string => when(ofAFile(kind), arm);
  const importHelpers = `/**
 * What came of a file of records, as the page says it: whether any were
 * stored (a notice, and not an error), a sentence, and a line for each issue
 * shown, in the order the routes gave them.
 */
type Imported = Readonly<{ stored: boolean; said: string; issues: readonly string[] }>;

/** What the client answers a file with. */
type ImportReply = Awaited<ReturnType<${clientType}[${quoted(imported?.call.name ?? "")}]>>;

/**
 * The most bytes a file may hold. The routes read no more of one, and refuse
 * it unread: one that is larger is said to be here, and is not sent at all.
 */
const MOST_BYTES = ${limit};

/** What is said of a file larger than that, by the page or by the routes. */
const TOO_LARGE: Imported = {
  stored: false,
  said: ${quoted(`Nothing was stored: the file is larger than ${largest}, which is the most one import takes. Split it into smaller files and import each.`)},
  issues: [],
};
${counted(
  INVALID,
  `
/** How many of a file's issues are listed. The rest are counted, and not listed. */
const ISSUES_SHOWN = ${ISSUES_SHOWN};

/**
 * One issue of a file, as a line: its row, counted as the routes count them
 * (the row that names the columns is row 1), its column where it is about
 * one, and what is wrong.
 */
const issueLine = (issue: Readonly<{ row: number; path: string; message: string }>): string =>
  \`Row \${issue.row}\${issue.path === "" ? "" : \`, \${issue.path}\`}: \${issue.message}\`;
`,
)}
/** What came of a file, from the client's answer to it. */
const importedFrom = (reply: ImportReply): Imported => {
  switch (reply.kind) {
    case ${quoted(imported?.call.done ?? "")}:
      return {
        stored: true,
        said: \`Stored \${reply.created} \${reply.created === 1 ? ${quoted(noun)} : ${quoted(plural)}}.\`,
        issues: [],
      };${counted(
        INVALID,
        `
    case ${quoted(INVALID)}: {
      const shown = reply.issues.slice(0, ISSUES_SHOWN);
      const problems = reply.total === 1 ? "1 problem" : \`\${reply.total} problems\`;

      return {
        stored: false,
        said:
          reply.total > shown.length
            ? \`Nothing was stored: the file has \${problems}, and these are the first \${shown.length}. Row 1 is the one that names the columns.\`
            : \`Nothing was stored: the file has \${problems}. Row 1 is the one that names the columns.\`,
        issues: shown.map(issueLine),
      };
    }`,
      )}${counted(
        "malformed",
        `
    case "malformed":
      return {
        stored: false,
        said: \`Nothing was stored: at row \${reply.row} the file stops being CSV, or stops being UTF-8. Row 1 is the one that names the columns.\`,
        issues: [],
      };`,
      )}${counted(
        "too_large",
        `
    case "too_large":
      return TOO_LARGE;`,
      )}
    // Every other way a file can be refused, which any call here can be:
    // said as the page says it wherever else it meets it.
    default:
      return { stored: false, said: SAID[reply.kind], issues: [] };
  }
};

`;
  // What the list is narrowed to, of the controls as `held` has them. A page that
  // may be under another record adds that, last: nothing a control says is over it.
  const filterFor = (held: string): string =>
    !nested ? `filterOf(${held})` : narrows ? `asksFor(${held})` : "under ?? {}";
  // What a page of the list is asked for, as the client's list takes it.
  const question = `{ limit: pageSize, offset: asked.offset${when(narrows || nested, `, filter: ${filterFor("asked.narrowed")}`)}${when(
    sorts,
    // Left out, and not sent as `undefined`: under
    // `exactOptionalPropertyTypes` the client takes a sort or no `sort`.
    ", ...(asked.sorted === undefined ? {} : { sort: asked.sorted })",
  )} }`;
  // What an answer comes to, once the routes have given one. One text for a
  // page that asks the client itself and for one that reads through a cache:
  // the rules for stepping back and for a load that failed are the page's
  // own, and are the same rules whoever held the answer.
  //
  // Where there is a cache, what a load failed with is kept in a field of its
  // own (`failed`) and not in `problem`. A page that asks the client itself
  // loads only when something on it asked, and whatever asks clears `problem`
  // first, so a sentence there never outlives the load it was about. A cache
  // also asks when another page wrote, and nothing on this page clears
  // anything then: left in `problem`, "could not be reached" stayed over rows
  // that had since arrived, until somebody pressed something. Setting
  // `problem` to nothing when a load succeeds is not the answer: a removal
  // that was refused says so in `problem` and then loads the list again, and
  // that sentence has to be there when the list is. Nor is comparing
  // sentences: a refused removal and a failed load can say the same one.
  const folded = `setView((held) =>
            reply.kind !== ${quoted(calls.list.done)}
              ? ${
                data === undefined
                  ? "{ ...held, loading: false, problem: SAID[reply.kind] }"
                  : `// In place of whatever was said before, as a load that failed
                // always was, and apart from it: the next load to succeed
                // takes this back, whoever began it. And what the cache held
                // for the question goes: the routes have answered it, and
                // not with those rows.
                {
                    ...held,
                    loading: false,
                    problem: undefined,
                    failed: SAID[reply.kind],
                    meanwhile: undefined,
                  }`
              }
              : // Past the end, which is where removing a page's last record
                // leaves it: ask for the page that is last now. Only ever
                // backwards, so it cannot go round.
                reply.page.items.length === 0 &&
                  lastOffset(reply.page.total, pageSize) < asked.offset
                ? {
                    ...held,
                    asked: { ...held.asked, offset: lastOffset(reply.page.total, pageSize) },${when(
                      data !== undefined,
                      `
                    // Said, since it may not be already: a page that asks the
                    // client itself is here only at the end of a load it
                    // began, and this one also when somebody else's write
                    // emptied the page it was showing.
                    loading: true,
                    meanwhile: undefined,`,
                    )}
                  }
                : {
                    ...held,
                    loading: false,
                    rows: reply.page.items,
                    offset: asked.offset,
                    total: reply.page.total,
                    answered: asked,${when(
                      data !== undefined,
                      `
                    // Whatever the load before this one failed with is no
                    // longer so. Not \`problem\`: that is not a load's to take
                    // back.
                    failed: undefined,
                    meanwhile: undefined,`,
                    )}
                  },
          )`;
  // What is new, beside what the list is asked for. Told apart from the page's
  // other state, since it changes when somebody else writes and nothing the
  // page holds does.
  //
  // What was told before a request left is in the answer to it, so an answer
  // takes that off the count and leaves what was told since. Counted from the
  // answer alone, a record stored while it was on its way would be neither
  // shown nor said.
  const beganAsking = when(follows, "    setNews(whileAsked);\n");
  const cameBack = when(
    follows,
    `setNews((held) => onceAnswered(held, reply.kind === ${quoted(calls.list.done)}));\n`,
  );
  // One text for every page that is followed: with nothing to narrow by, the
  // one question there is.
  const followsList = when(
    follows,
    `
  // What the count is of. Narrowed another way it is another list, and what was
  // told of the last one is no news of this.
  const about = ${nested ? `JSON.stringify(${filterFor("asked.narrowed")})` : narrows ? "JSON.stringify(asked.narrowed)" : '""'};
  const [news, setNews] = useState<News>(NO_NEWS);
  // Before the list is asked for, so that this finds out what there is no later
  // than the list does: what is stored between the two is then said to be new
  // where it is also in the rows, and never left out of both.
  const following = ${followed?.hook ?? ""}({
    client,${when(narrows || nested, `\n    filter: ${filterFor("asked.narrowed")},`)}
    turn: news.turn,
${
  followed?.change === undefined
    ? `    onRecord: (record) => setNews((held) => withTold(held, about, String(${at("record", input.key)}))),
  });
  // Less the ones in view: a record is told a moment after it is stored, and a
  // list asked for in that moment has it already.
  const fresh =
    news.about === about
      ? news.told.filter(({ key }) => !${inView}.rows.some((row) => String(${at("row", input.key)}) === key))
      : [];`
    : `    onRecord: (record) => setNews((held) => withTold(held, about, record, false)),
    onChanged: (record) => setNews((held) => withTold(held, about, record, true)),
  });
  const counts = countsOf(news, about, ${inView}.rows);`
}
`,
  );
  // The page asking the client itself, and keeping what came back.
  const asksItself = `  useEffect(() => {
${calledOff}
    const question = new AbortController();

${when(follows, `    // What has been told by now is in the answer to this.\n${beganAsking}`)}    void client.${calls.list.name}(${question}).then((reply) =>${
    follows
      ? ` {
      if (question.signal.aborted) return;

      ${cameBack}      ${folded};
    });`
      : `
      question.signal.aborted
        ? undefined
        : ${folded},
    );`
  }

    return () => question.abort();
  }, [client, pageSize, asked${when(nested, ", heldAt")}]);
`;
  // The page reading through the app's cache. What it is asked for and what
  // an answer comes to are the two texts above. What differs is who asks, and
  // that there may be an answer already when the question is put.
  const asksCache = `${when(
    data?.writes !== undefined,
    `  // The client, with every write made through it told to the app's cache:
  // each answer a page is showing is then asked for again.
  const writes = ${data?.writes ?? ""}(client);
`,
  )}  // What the cache holds for the page asked for: what the routes last
  // answered that question with, where they have, and whether they are being
  // asked again.
  const listed = ${data?.list ?? ""}(client, ${question});

  // Each request the page makes is made of the routes, also where the cache
  // holds an answer to the same question: a new \`asked\` is a new request
  // even when it asks the same, as it is without a cache, and so is a new
  // client. Where the question is a new one, the cache is asking it already
  // and this joins that request.
  useEffect(() => {
${when(
  follows,
  `    // What has been told by now is in the answer to this. Said here as well as
    // where the asking is seen: an answer that comes at once is never seen
    // asked for. Not where the routes are being asked already, which this
    // joins: that question left before what has been told since.
    if (!listed.asking) setNews(whileAsked);
`,
)}    listed.again();
    // Not \`listed\`: it is made again on every render, and asks the same way
    // every time.
  }, [client, asked]);

  useEffect(() => {
    const { reply, asking } = listed;

    if (reply === undefined || asking) {
${when(
  follows,
  `      // What has been told by now is in the answer they are being asked for,
      // whoever asked: another page that shows this list may have.
      if (asking) setNews(whileAsked);

`,
)}      // The routes have not answered what was asked. What the cache holds
      // for it is drawn meanwhile, where that is rows: beside the rows the
      // routes answered this page with, and never in their place
      // (\`meanwhile\`). Whether the page says it is loading is left as it
      // is: it says so where it asked, and not where another page's write
      // is why. Nothing else is taken from what is held: a refusal that is
      // being asked about again is not said again, and a page that was empty
      // does not step the list back before the routes have said it still is.
      //
      // Nothing held and nothing asked is a cache that was told to drop what
      // it held. The page keeps what the routes answered it, and no more.
      const page =
        reply?.kind === ${quoted(calls.list.done)} && reply.page.items.length > 0
          ? reply.page
          : undefined;

      setView((held) =>
        // Nothing to draw meanwhile where nothing is held, nor where what
        // is held is the answer this page's rows are already from: the same
        // question asked again, by this page or because another wrote.
        // Those rows are the routes' own answer to this page, and what
        // acts on a row is not withheld from them (\`held\`, at the foot).
        page === undefined || page.items === held.rows
          ? held.meanwhile === undefined
            ? held
            : { ...held, meanwhile: undefined }
          : {
              ...held,
              meanwhile: { rows: page.items, offset: asked.offset, total: page.total },
            },
      );

      return;
    }

    ${cameBack}${when(follows, "    ")}${folded};
    // Only what the cache holds: it is acted on as it changes, with the
    // question as it is then. A question put again in the same words changes
    // nothing here until the routes have answered it, so that what was held
    // for it is not taken for the answer.
  }, [listed.reply, listed.asking]);
`;
  // The fields a new record's form opens with filled in, while the page is under
  // the record they point at: those it has a control for. The control stays, so
  // what is sent is what is shown. None where it creates only under the record it is
  // given: held by any other field, it has no form to open.
  const filled =
    create === undefined || givenUnder !== undefined
      ? []
      : underBy.filter((field) => field.asked === true);
  const prefills = filled.length > 0;
  const [firstUnder] = underBy;
  const filledIn = filled.map(({ field }) =>
    underBy.length === 1
      ? `${keyed(field)}: ${at("under", field)}`
      : `...(${quoted(field)} in under ? { ${keyed(field)}: ${at("under", field)} } : {})`,
  );
  const blankForm = !prefills
    ? `    // Blank, whatever the form was last open on.
    form.reset();`
    : `    // Blank, whatever the form was last open on, but for the record the list is
    // under. That is filled in where the form asks for it, for whoever looks to see.
    form.reset(
      under === undefined ? undefined : { ...${form?.initial ?? ""}, ${filledIn.join(", ")} },
    );`;
  // What a new record is given that no control asks for.
  const newGiven =
    givenUnder === undefined
      ? when(start !== undefined, ", given: NEW_GIVEN")
      : `, given: { ${keyed(givenUnder.field)}: ${at("under", givenUnder.field)}${
          givenUnder.start === undefined
            ? ""
            : `, ${owned(givenUnder.start.field)}: ${quoted(givenUnder.start.word)}`
        } }`;
  // React's own types, where the page has a handler typed by one.
  const reactTypes = [...(can.import ? ["ChangeEvent"] : []), ...(relates ? ["MouseEvent"] : [])];

  const content = `import { useEffect, ${when(relates, "useMemo, ")}${when(can.import, "useRef, ")}useState } from "react";
${when(reactTypes.length > 0, `import type { ${reactTypes.join(", ")} } from "react";\n`)}${typeImports}${
    data === undefined
      ? ""
      : `\nimport { ${[data.list, ...(data.writes === undefined ? [] : [data.writes]), ...(kept ? [data.reads] : [])].join(", ")} } from ${quoted(data.from)};`
  }${when(follows, `\nimport { ${followed?.hook ?? ""} } from ${quoted(followed?.from ?? "")};\nimport type { ${followed?.following ?? ""} } from ${quoted(followed?.from ?? "")};`)}
${when(
  form !== undefined && edits,
  `import { type ${form?.dataType ?? ""}, ${given === undefined ? "" : `type ${given.type}, ${given.from}, `}${prefills ? `${form?.initial ?? ""}, ` : ""}${can.edit ? `${form?.valuesFrom ?? ""}, ` : ""}${form?.hook ?? ""} } from ${quoted(form?.from ?? "")};`,
)}

// What the ${noun} page does. What it looks like is ${input.name}ListPage's, which calls
// the hook at the foot of this file and draws what it returns. Nothing here
// knows which UI kit that is.
${when(
  guarded,
  `
/**
 * What whoever is looking may do here. Each is allowed unless it says \`false\`.
 *
 * It decides which buttons are drawn, and nothing else. It is not what keeps
 * anyone out: the routes' own rules do that, and someone they refuse is told
 * so on this page whatever this says.
 */
export type ${mayType} = Readonly<{
${when(can.create, "  create?: boolean;\n")}${when(
    asksEdit || asksRemove,
    "  // A function where it turns on whose the record is: asked of each one.\n",
  )}${when(can.edit, `  edit?: ${mayOf(asksEdit)};\n`)}${when(can.remove, `  remove?: ${mayOf(asksRemove)};\n`)}}>;
`,
)}
export type ${optionsType} = Readonly<{
  /**
   * The routes, called. Make it once, outside the component or in a
   * \`useMemo\`: a new client is a reason to load the list again, so one made
   * on every render loads on every render.
   */
  client: ${clientType};
  /** How many records are asked for at a time. */
  pageSize: number;
${when(guarded, `  may: ${mayType};\n`)}${when(
    relates,
    `  /**
   * The other resources the ${noun}'s fields point at, for the table and the
   * record in view to show each record by what it is called, and the form to
   * offer what there is to pick. Left out, each key is shown and typed as it is.
   */
  related?: ${relatedType} | undefined;
`,
  )}${when(
    nested,
    `  /**
   * The one record this list is under, on that record's own page. Given, the list
   * is always of the ${input.exported?.plural ?? "records"} that point at it. The controls narrow that further
   * and never widen it. Left out, the list is of all there are.
   */
  under?: ${underType} | undefined;
`,
  )}}>;
${when(
  nested,
  `
/**
 * The record a list is under, by the field of a ${noun} that holds its key${when(underBy.length > 1, ":\n * one of these, and not several")}.
 */
export type ${underType} = ${underBy
    .map(({ field, key }) => `Readonly<{ ${keyed(field)}: ${key} }>`)
    .join(" | ")};
`,
)}${when(
    follows,
    followed?.change === undefined
      ? newsHelpers(noun, followed?.following ?? "", can.create)
      : changedNewsHelpers(noun, followed.following, edits, {
          record,
          key: input.key,
          change: followed.change,
        }),
  )}${when(relates, `${RELATED_TYPES}\n${relatedOptionsType(relatedType, noun, pointing)}${useRelatedText(input.related?.limit ?? 0, over.length > 0)}`)}
/** Every way a call made here can end other than with what it was made for. */
type Refused = ${refused.map(quoted).join(" | ")};

/**
 * What is said for each. In one place, so that the same refusal reads the
 * same whichever button met it. The type is what keeps it whole: a kind of
 * reply the client gains later is not a key of this, and the line that looks
 * it up stops compiling until it is given something to say.
 */
const SAID: Readonly<Record<Refused, string>> = {
${refused.map((kind) => `  ${kind}: ${quoted(said(kind))},`).join("\n")}
};
${when(
  twoConflicts,
  `
/**
 * What \`conflict\` means from anything but a create, which is told by it that
 * its key is taken: the record was written to while this was on its way.
 */
const CONTENDED = ${quoted(sayingForWrite(CONFLICT, noun))};
`,
)}
${when(
  narrows,
  `${narrowedDoc}
const NARROWED = [${controls.map((control) => quoted(control.name)).join(", ")}] as const;

type Narrowed = (typeof NARROWED)[number];

/**
 * What the controls over the list hold: text, as a control holds it, and ""
 * in one the list is not narrowed by.
 */
type Narrowing = Readonly<Record<Narrowed, string>>;

const UNNARROWED: Narrowing = { ${controls.map((control) => `${keyed(control.name)}: ""`).join(", ")} };
${when(
  folds,
  `
/**
 * The controls that are folded away behind a button, the last of them: more
 * than a row of them pushed the list down the page. They narrow the list
 * like any other, drawn or not.
 */
const FOLDED: readonly Narrowed[] = [${foldedAway.map(quoted).join(", ")}];
`,
)}${dayReading}
${readDoc}
const READ: Readonly<Record<Narrowed, (held: string) => ${filter?.type ?? ""}>> = {
${controls.map((control) => `  ${keyed(control.name)}: (held) => ${control.reading},`).join("\n")}
};

/** What the controls hold, as the list is asked for it: one that holds nothing narrows nothing. */
const filterOf = (narrowing: Narrowing): ${filter?.type ?? ""} =>
  NARROWED.reduce<${filter?.type ?? ""}>(
    (filter, name) =>
      narrowing[name] === "" ? filter : { ...filter, ...READ[name](narrowing[name]) },
    {},
  );

/**
 * What the controls hold with the space around it taken off, which is what is
 * asked for. A value pasted in often brings some, and the routes look for
 * exactly what they are sent.
 */
const trimmed = (narrowing: Narrowing): Narrowing =>
  NARROWED.reduce<Narrowing>(
    (held, name) => ({ ...held, [name]: narrowing[name].trim() }),
    UNNARROWED,
  );
${checking}
`,
)}${when(
    sorts,
    `/**
 * What the list is in order of once a column's heading is pressed, given what
 * it was in order of before. One field at a time, as the routes take one, and
 * round three: from the smallest where the list was not in order of this
 * field, from the largest where it was from the smallest, and back to the
 * list's own order (\`undefined\`, and no \`sort\` sent) where it was from the
 * largest.
 */
const sortedAfter = (
  sorted: ${sort?.type ?? ""} | undefined,
  by: ${sort?.type ?? ""}["by"],
): ${sort?.type ?? ""} | undefined =>
  sorted === undefined || sorted.by !== by
    ? { by }
    : sorted.descending === true
      ? undefined
      : { by, descending: true };

`,
  )}/**
${ASKED[narrows ? "narrowed" : "whole"][sorts ? "sorted" : "unsorted"]}
 */
type Asked = Readonly<{ offset: number${when(narrows, "; narrowed: Narrowing")}${when(sorts, `; sorted: ${sort?.type ?? ""} | undefined`)} }>;

type View = Readonly<{
  asked: Asked;
  /** Whether the answer to \`asked\` is still on its way. */
  loading: boolean;
  /** The last page that arrived. It stays in view while the next is on its way. */
  rows: readonly ${record}[];
  /** Where \`rows\` starts in the whole list. */
  offset: number;
  /** How many records there are in all, as of that page. */
  total: number;
${when(
  counts,
  `  /**
   * How many times the page has written to its own records. A field that
   * points at one of them is told, and asks again what there is to pick.
   */
  written: number;
`,
)}  /**
   * The question \`rows\` is the answer to. It is \`asked\` once an answer has
   * arrived, and after a load that failed it is still the one before: the
   * rows in view are a page of that list, and not of the one last asked for.
   * Nothing until a first answer arrives.
   */
  answered: Asked | undefined;
${
  data === undefined
    ? `  /**
   * What went wrong with the last load${when(can.remove, " or removal")}, said over the list.${when(edits, " A save that\n   * fails says so in the form, which is what is in front of the list then.")}
   */
  problem: string | undefined;`
    : `  /**
   * What went wrong with something the page did other than load its list${when(can.remove, ",\n   * a removal among them")}, said over the list.${when(edits, " A save that fails says so in the\n   * form, which is what is in front of the list then.")}
   */
  problem: string | undefined;
  /**
   * What the last load failed with, and nothing once a load has succeeded.
   *
   * Apart from \`problem\`, because the cache has the list loaded when
   * another page wrote, and nothing on this page is pressed then. A press
   * clears \`problem\` before it asks. A load nobody here began clears
   * nothing, so it has to take back what the load before it said, and may
   * take back only that: what a removal was refused with is still so when
   * the list comes back.
   *
   * It is said where \`problem\` is not, and not while an answer is on its
   * way (the hook's \`problem\`, at its foot).
   */
  failed: string | undefined;
  /**
   * What the cache held for \`asked\` when it was asked, drawn while the
   * routes are asked: a page that is opened again shows at once what it last
   * showed. Nothing once they have answered, whatever they said, and nothing
   * where what is held is the answer \`rows\` are from.
   *
   * While there is any, what acts on a row is withheld (\`held\`, at the
   * hook's foot): a record or a form opened from such a row would copy it,
   * and stay open with it after the routes refused.
   *
   * Apart from \`rows\`, which are only ever what the routes answered this
   * page with. So a refusal leaves a page the rows it was answered before,
   * as it leaves a page that asks the client itself, and leaves a page that
   * was opened anew none: what was held was given to whoever asked then, and
   * the routes have just said what whoever asks now is given.
   */
  meanwhile: Readonly<{ rows: readonly ${record}[]; offset: number; total: number }> | undefined;`
}
${when(
  narrows,
  `  /**
   * What the controls hold now. The list is not narrowed to it until it is
   * asked for, and \`asked\` is what says what it was last asked for.
   */
  narrowing: Narrowing;
${when(folds, "  /** Whether the controls that are folded away are drawn. */\n  more: boolean;\n")}`,
)}${when(
    views,
    `  /**
   * The record held up to be read on its own, as the list had it when it was
   * opened: nothing is fetched for it. \`record\` outlives \`open\`, so that a
   * dialog on its way shut still shows what it was opened on.
   */
  viewing: Readonly<{ open: boolean; record: ${record} | undefined }>;
`,
  )}${when(
    edits,
    `  /**
   * The form's dialog. \`record\` outlives \`open\`, so that a dialog on its way
   * shut still says what it was opened on. \`opening\` counts the times it has
   * been opened: a save notes which it was made in, and one answered after
   * the dialog was opened again shuts nothing.${when(kept, "\n   *\n   * `version` is which version of the record the form was filled from, once\n   * the record's own answer has said: a save names it, and is refused where\n   * the record is no longer that one. Until then, and where the answer never\n   * comes, a save names none and writes over whatever is there.\n   *\n   * `answered` is that answer, from when it arrives until it has been acted\n   * on. `sent` is whether a save has been made from this opening. `behind`\n   * holds where the answer said the row was out of date and the form was\n   * somebody's by then: they had typed in it, or pressed Save on it. What it\n   * holds is kept, and nothing more is sent from it.")}${when(
     given !== undefined,
     "\n   *\n   * `given` is the values of the fields the form has no control for, read off\n   * the same record the form was filled from.",
   )}${when(start !== undefined, " For a new one it is `NEW_GIVEN`.")}${when(givenUnder !== undefined, "\n   * For a new one, the record the list is under.")}
   */
  editing: Readonly<{ open: boolean; record: ${record} | undefined; opening: number${given === undefined ? "" : `; given: ${given.type}`}${when(kept, `; version: string | undefined; behind: boolean; answered: Readonly<{ record: ${record}; version: string | undefined }> | undefined; sent: boolean`)} }>;
`,
  )}${when(
    can.remove,
    `  /** The record whose removal is being asked about. */
  removing: ${record} | undefined;
`,
  )}${when(
    can.import,
    `  /** Whether a file of records is on its way. A second is not sent while it is. */
  importing: boolean;
  /** What came of the last file, until it is dismissed or another is picked. */
  imported: Imported | undefined;
`,
  )}}>;

${when(
  can.export,
  `/** What the file of the list is saved as. */
const FILENAME = ${quoted(exported?.filename ?? "")};

/**
 * Hands the browser a file to save: a link to it, made, pressed and let go
 * of. Here, at the edge, and never while the page is drawn: it is the one
 * thing the page does to the document itself.
 *
 * What the link points at is let go of a while after it is pressed, and not
 * at once: a browser may start reading it only after the press has returned,
 * and one let go of by then is a download of nothing.
 */
const saveFile = (text: string, name: string): void => {
  const address = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));

  Object.assign(document.createElement("a"), { href: address, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(address), 10_000);
};

`,
)}${when(can.import, importHelpers)}${when(
    given !== undefined && start !== undefined,
    `/**
 * What a new ${noun} is given: the word its state starts as. The routes store
 * that word for a new ${noun} and refuse any other, and no control of the form
 * picks one. A ${noun} is moved from it on the page for one ${noun}.
 */
const NEW_GIVEN: ${given?.type ?? ""} = { ${owned(start?.field ?? "")}: ${quoted(start?.word ?? "")} };

`,
  )}const START: View = {
  asked: { offset: 0${when(narrows, ", narrowed: UNNARROWED")}${when(sorts, ", sorted: undefined")} },
  loading: true,
  rows: [],
  offset: 0,
  total: 0,
${when(counts, "  written: 0,\n")}  answered: undefined,
  problem: undefined,
${when(data !== undefined, "  failed: undefined,\n  meanwhile: undefined,\n")}${when(narrows, "  narrowing: UNNARROWED,\n")}${when(folds, "  more: false,\n")}${when(views, "  viewing: { open: false, record: undefined },\n")}${when(edits, `  editing: { open: false, record: undefined, opening: 0${given === undefined ? "" : `, given: ${givenAfresh}`}${when(kept, AFRESH)} },\n`)}${when(can.remove, "  removing: undefined,\n")}${when(can.import, "  importing: false,\n  imported: undefined,\n")}};

/** Where the last page starts. */
const lastOffset = (total: number, pageSize: number): number =>
  Math.max(0, Math.ceil(total / pageSize) - 1) * pageSize;

/**
 * The list the page is showing: the one asked for while its answer is on the
 * way, so that a press is answered at once, and the one the rows in view are
 * a page of once nothing is on the way. Those are one list unless a load
 * failed. Then they are two, and what is pressed next is pressed by someone
 * looking at the second: another page is another page of it, and not a later
 * page of a list whose first page never arrived.
 */
const shown = (view: View): Asked =>
  view.loading ? view.asked : (view.answered ?? view.asked);

export const ${hook} = ({ client, pageSize${when(guarded, ", may")}${when(relates, ", related = {}")}${when(nested, ", under")} }: ${optionsType}) => {
${when(edits, `  const form = ${form?.hook ?? ""}();\n`)}  const [view, setView] = useState<View>(START);
  const { asked } = view;${when(
    nested,
    `
  // The field this list is held by, while it is under another record.
  const heldBy = ${
    underBy.length === 1
      ? `under === undefined ? undefined : (${quoted(firstUnder?.field ?? "")} as const)`
      : `under === undefined ? undefined : ${underBy
          .map(({ field }, index) =>
            index === underBy.length - 1
              ? `(${quoted(field)} as const)`
              : `${quoted(field)} in under ? (${quoted(field)} as const) : `,
          )
          .join("")}`
  };${when(
    narrows,
    `
  // What the list is asked for: what the controls hold, and over all of it the
  // record it is under. Put in here and not among what the controls hold, so that
  // nothing that empties or changes those can let the list go.
  const asksFor = (narrowing: Narrowing): ${filter?.type ?? ""} => ({
    ...filterOf(narrowing),
    ...under,
  });`,
  )}${when(
    data === undefined,
    `
  // As text: \`under\` is most often made on every render, and is the same one.
  const heldAt = JSON.stringify(under ?? {});`,
  )}`,
  )}${when(
    data !== undefined,
    `
  // The rows on screen, with where they start and how many there are in
  // all: what the cache held for the question while the routes are asked it,
  // and otherwise the last page they answered this page with.
  const drawn = view.meanwhile ?? view;`,
  )}${when(
    relates,
    `
  // What is known of the records the rows point at, one field at a time.
  const pointed = {
${asking}
  };`,
  )}${when(
    asksEdit || asksRemove,
    `
  // Whose a record is, asked of each: \`undefined\` where every one is answered alike.
`,
  )}${when(asksEdit, '  const mayEdit = typeof may.edit === "function" ? may.edit : undefined;\n')}${when(
    asksRemove,
    '  const mayRemove = typeof may.remove === "function" ? may.remove : undefined;\n',
  )}
${followsList}  const change = (changes: Partial<View>): void => setView((held) => ({ ...held, ...changes }));
  /** Asks for another page of the list the page is showing (\`shown\`). */
  const ask = (offset: number): void =>
    setView((held) => ({
      ...held,
      asked: { ...shown(held), offset },
      loading: true,
      problem: undefined,
    }));

${data === undefined ? asksItself : asksCache}${when(
    kept,
    `
  // The record an edit is open on. A new one has no version to learn, and a
  // dialog that is shut asks nothing.
  const opened = view.editing.open ? view.editing.record : undefined;
${when(
  data !== undefined,
  `  // The client, with what it reads asked of the routes through the app's
  // cache: asked every time, and the answer kept where a page that shows
  // the record finds it.
  const reads = ${data?.reads ?? ""}(client);
`,
)}
  useEffect(() => {
    if (opened === undefined) return undefined;

    const question = new AbortController();

    // The list does not say which version a row is. The record's own answer
    // does, so it is asked for as the form opens, and the form does not wait
    // for it: a save made first names no version, as does one where this was
    // refused or never arrived.
    void ${data === undefined ? "client" : "reads"}.${read?.name ?? "read"}(${at("opened", input.key)}).then((reply) => {
      if (question.signal.aborted || reply.kind !== ${quoted(read?.done ?? "")}) return;

      setView((held) => ({
        ...held,
        editing: {
          ...held.editing,
          answered: { record: reply.record, version: reply.version },
        },
      }));
    });

    return () => question.abort();
  }, [${data === undefined ? "client" : "reads"}, opened]);

  // What the record's own answer comes to, once it is here. Decided here and
  // not where it arrives, because whether somebody has started typing is the
  // form's to say as it is now, and not as it was when the question was asked.
  const { answered, sent } = view.editing;

  useEffect(() => {
    if (answered === undefined || opened === undefined) return;

    // The row was behind: the record was written to after the list was
    // fetched. Compared as text: both are what one server wrote, a moment
    // apart.
    const behind = JSON.stringify(answered.record) !== JSON.stringify(opened);
    // Whether what the form holds is somebody's by now: they have typed in
    // it, or pressed Save on it as it was. A save counts as typing does. Put
    // on the newer record while one is out, the form would have left what was
    // sent, and a refusal of it would be dropped as late and never said. Put
    // there after one was refused, it would lose what it had just been told.
    const theirs = form.edited || sent;

    // Nobody's yet, so the form is put on what is there now: a version
    // beside values somebody has since replaced would let the save undo
    // their work, which is the thing a version is there to stop. Where it is
    // somebody's, what it holds is not taken from under them, and the next
    // save is refused instead (\`behind\`).
    if (behind && !theirs) form.reset(${form?.valuesFrom ?? ""}(answered.record));

    setView((held) => ({
      ...held,
      editing: {
        ...held.editing,
        version: answered.version,
        behind: behind && theirs,
        answered: undefined,${
          given === undefined
            ? ""
            : `
        // With the form's own values, and never without them: what the row
        // held may be what somebody has since replaced.
        ...(behind && !theirs ? { given: ${given.from}(answered.record) } : {}),`
        }
      },
    }));
    // Only \`answered\`: it is acted on once, as it arrives, with the form and
    // the record the dialog is open on as they are then.
  }, [answered]);
`,
  )}${when(
    narrows,
    `
  const hold = (name: Narrowed, value: string): void =>
    setView((held) => ({ ...held, narrowing: { ...held.narrowing, [name]: value } }));

  /**
   * Asks for the list as the controls now stand, from its start: a place in
   * the list as it was is not a place in the list as it will be. It is what
   * the controls' form does when it is submitted, so it is handed that event
   * and keeps the browser from sending the form anywhere.${when(checked, "\n   *\n   * Nothing is asked while a control holds something that cannot be asked\n   * for. The control says so itself.")}
   */
  const narrow = (event?: Readonly<{ preventDefault: () => void }>): void => {
    event?.preventDefault();
    setView((held) => {
      const narrowed = trimmed(held.narrowing);

      return ${when(checked, `NARROWED.some((name) => wrongIn(narrowed, name) !== undefined)\n        ? ${refusedAs}\n        : `)}{
            ...held,
            narrowing: narrowed,
            asked: { ${when(sorts, "...shown(held), ")}offset: 0, narrowed },
            loading: true,
            problem: undefined,
          };
    });
  };

${
  sorts
    ? `  /** Empties every control and asks for the whole list, in the order it was in. */
  const showAll = (): void =>
    setView((held) => ({
      ...held,
      narrowing: UNNARROWED,
      asked: { ...shown(held), offset: 0, narrowed: UNNARROWED },
      loading: true,
      problem: undefined,
    }));`
    : `  /** Empties every control and asks for the whole list. */
  const showAll = (): void =>
    change({
      narrowing: UNNARROWED,
      asked: { offset: 0, narrowed: UNNARROWED },
      loading: true,
      problem: undefined,
    });`
}
`,
  )}${when(
    sorts,
    `
  /**
   * What a column's heading calls with its field's name: the list in order of
   * that field, the other way on a second press, and in its own order on a
   * third (\`sortedAfter\`). From its start each time: a place in the list in
   * one order is not a place in it in another.
   *
   * Counted from what the heading says (\`shown\`), which after a load that
   * failed is the order the rows in view are in: a press on a heading that
   * says nothing asks for the smallest first, whatever was asked for and
   * never arrived.
   */
  const sortBy = (by: ${sort?.type ?? ""}["by"]): void =>
    setView((held) => ({
      ...held,
      asked: { ...shown(held), offset: 0, sorted: sortedAfter(shown(held).sorted, by) },
      loading: true,
      problem: undefined,
    }));
`,
  )}${when(
    views,
    `
  const show = (record: ${record}): void => change({ viewing: { open: true, record } });

  const closeDetails = (): void =>
    setView((held) => ({ ...held, viewing: { ...held.viewing, open: false } }));
`,
  )}${when(
    can.create,
    `
  const create = (): void => {
${when(
  givenUnder !== undefined,
  `    // Offered only under the record the form is given, so there is one. Said for
    // the compiler.
    if (${notUnder(givenUnder?.field ?? "")}) return;

`,
)}${blankForm}
    setView((held) => ({
      ...held,
      editing: { open: true, record: undefined${OPENED_AGAIN}${newGiven}${when(kept, AFRESH)} },
    }));
  };
`,
  )}${when(
    can.edit,
    `
  const edit = (record: ${record}): void => {
    form.reset(${form?.valuesFrom ?? ""}(record));
${
  views
    ? `    // The form goes over the list, and not over the record it was opened from.
    setView((held) => ({
      ...held,
      editing: { open: true, record${OPENED_AGAIN}${givenOfRecord}${when(kept, AFRESH)} },
      viewing: { ...held.viewing, open: false },
    }));`
    : `    setView((held) => ({
      ...held,
      editing: { open: true, record${OPENED_AGAIN}${givenOfRecord}${when(kept, AFRESH)} },
    }));`
}
  };
`,
  )}${when(
    readsFirst,
    `
  /**
   * Saves an edit made before the ${noun}'s own answer arrived, or where it
   * never did. The form is given the ${noun}'s state from the record it was
   * filled from, and that is then the list's row, which may be behind. Its
   * word sent back with no version could move the ${noun}, or be refused as
   * a move nobody asked for. So the ${noun} is asked for first. Where it is
   * as the row was, the save is sent under the version it has now. Where it
   * is not, the save is not sent, as for any change that came in while the
   * form was open.
   */
  const unread = async (record: ${record}, data: ${form?.dataType ?? ""}) => {
    const now = await client.${read?.name ?? ""}(${id});

    if (now.kind !== ${quoted(read?.done ?? "")}) return now;

    // Compared as text, as the row is with the record's own answer above.
    return JSON.stringify(now.record) === JSON.stringify(record)
      ? ${writer}.${update?.name ?? ""}(${id}, data, now.version)
      : { kind: ${quoted(CHANGED)} as const };
  };
`,
  )}${when(
    edits,
    `
  const close = (): void =>
    setView((held) => ({ ...held, editing: { ...held.editing, open: false } }));

  /**
   * What the form calls with values that passed its own checks. It answers
   * with what the form should then say: nothing where the ${noun} was saved${when(told, `,\n   * the routes' own issues where it was not valid (the form puts each beside\n   * its field)`)}, and anything else as the form's own error. An issue at
   * the path "" is one about the form as a whole, and the form is where it has
   * to be said: the list's banner is behind the dialog.
   */
  const save = async (data: ${form?.dataType ?? ""}) => {
    ${save}

    if (${saved}) {
${when(
  follows && (create !== undefined || followed?.change !== undefined),
  followed?.change === undefined
    ? `      // Their own, which they know of: it is not news when it is told.
      ${update === undefined ? "" : `if (reply.kind === ${quoted(create?.done ?? "")}) `}{
        const { record: made } = reply;

        setNews((held) => withMine(held, String(${at("made", input.key)})));
      }

`
    : `      // Their own, made or changed, which they know of: it is not news when it is told.
      const { record: written } = reply;

      setNews((held) => withMine(held, written));

`,
)}      // The page in view is fetched again: the record may be on it. And the
      // dialog is shut, where it is still the opening this save was made in.
      // One answered late, after that was cancelled and the form opened on
      // another record, would shut it over whatever had been typed there.
      setView((held) => ({
        ...held,
        editing:
          held.editing.opening === opening ? { ...held.editing, open: false } : held.editing,
        asked: { ...held.asked },
        loading: true,
        problem: undefined,${when(counts, "\n        written: held.written + 1,")}
      }));

      return undefined;
    }

    return ${when(told, `reply.kind === ${quoted(INVALID)} ? reply.issues : `)}[{ path: "", message: ${saidOfSave} }];
  };
`,
  )}${when(
    remove !== undefined,
    `
  const remove = (record: ${record}): void => change({ removing: record });

  const keep = (): void => change({ removing: undefined });

  const confirmRemove = (): void => {
    const record = view.removing;

    if (record === undefined) return;

    change({ removing: undefined, loading: true });
    void ${writer}.${remove?.name ?? ""}(${id}).then((reply) =>
      // Fetched again either way. Removed, its row has to go; refused, the
      // list may be what is out of date.
      setView((held) => ({
        ...held,
        asked: { ...held.asked },
        loading: true,
        problem: reply.kind === ${quoted(remove?.done ?? "")} ? undefined : ${saidOf(remove, "reply")},${when(counts, "\n        written: held.written + 1,")}
      })),
    );
  };
`,
  )}${when(
    can.export,
    `
  /**
   * Asks for the list as it is in view, narrowed and in the order it is in, as
   * CSV: from its start, and with no \`limit\`, so that it is as much of the
   * list as the routes give at once. The browser is handed the file to save.
   * Where it holds fewer records than the list has, the page says so with the
   * numbers, over the list; a refusal is said there as a failed load is.
   */
  const exportList = (): void => {
    const now = shown(view);

    void client.${exported?.call.name ?? ""}(${when(
      narrows || nested || sorts,
      `{${when(narrows || nested, ` filter: ${filterFor("now.narrowed")}`)}${when((narrows || nested) && sorts, ",")}${when(
        sorts,
        // Left out, and not sent as `undefined`, as with the list itself.
        " ...(now.sorted === undefined ? {} : { sort: now.sorted })",
      )} }`,
    )}).then((reply) => {
      if (reply.kind !== ${quoted(exported?.call.done ?? "")}) {
        change({ problem: SAID[reply.kind] });

        return;
      }

      saveFile(reply.csv, FILENAME);
      change({
        problem:
          reply.rows < reply.total
            ? \`The file holds the first \${reply.rows} of the \${reply.total} ${exported?.plural ?? ""}. Narrow the list to have the rest.\`
            : undefined,
      });
    });
  };
`,
  )}${when(
    can.import,
    `
  /**
   * The browser's own file picker, which is never drawn: the Import button
   * opens it, and a file picked in it is sent (\`picked\`).
   */
  const picker = useRef<HTMLInputElement>(null);

  const importFile = (): void => picker.current?.click();

  /**
   * Sends the file that was picked, as it is: its bytes, which the routes
   * read as UTF-8 and refuse at the row they stop being so. Read as text
   * here, a byte the browser could not read would become a stand-in
   * character, and be stored. A file larger than the routes read is not
   * sent, and the page says so as they would. Nothing is sent while a file
   * is on its way, and whatever came of the last one goes as this one is
   * sent. Stored, the list is asked for again from its start, as it is
   * narrowed and in the order it is in, so that the new records are in it.
   */
  const picked = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0];

    // Emptied, so that the same file picked again is a change, and is sent
    // again: a browser says nothing of a pick that changed nothing.
    event.currentTarget.value = "";

    if (file === undefined || view.importing) return;

    if (file.size > MOST_BYTES) {
      change({ imported: TOO_LARGE });

      return;
    }

    change({ importing: true, imported: undefined });
    void ${writer}.${imported?.call.name ?? ""}(file).then((reply) => ${when(
      follows,
      `{
      // Their own, and as many as the file held, which are not named: counted
      // from here, which begins the following anew.
      if (reply.kind === ${quoted(imported?.call.done ?? "")}) setNews(anew);

`,
    )}
      setView((held) => ({
        ...held,
        importing: false,
        imported: importedFrom(reply),
        ...(reply.kind === ${quoted(imported?.call.done ?? "")}
          ? {
              asked: { ...shown(held), offset: 0 },
              loading: true,
              problem: undefined,${when(counts, "\n              written: held.written + 1,")}
            }
          : {}),
      }))${follows ? ";\n    });" : ",\n    );"}
  };

  const dismissImport = (): void => change({ imported: undefined });
`,
  )}${when(
    views && can.edit,
    `
  const { record: viewed } = view.viewing;
`,
  )}${when(
    folds,
    `
  // How many of the controls that are folded away hold something, or narrow
  // the list as it was last asked for.
  const inUse = FOLDED.filter(
    (name) => view.narrowing[name] !== "" || asked.narrowed[name] !== "",
  ).length;
`,
  )}
  return {
    rows: ${inView}.rows,${when(
      relates,
      `
    /**
     * What each field that points at another record shows for a key: the
     * record's label, and a link to it where the page was given one. For the
     * table, and the record in view.
     */
    related: {
${pointing.map((related) => `      ${keyed(related.field)}: ${at("pointed", related.field)}.shown,`).join("\n")}
    },`,
    )}${when(
      picks.length > 0,
      `
    /**
     * Where the form picks each such field from: every record there is, where
     * they all came at once; a question asked as somebody types, where there
     * are more and their label can be asked about; and otherwise nothing, so
     * that the key is typed and every record stays within reach.
     */
    choices: {
${picks.map((related) => `      ${keyed(related.field)}: ${at("pointed", related.field)}.choices,`).join("\n")}
    },`,
    )}
    loading: view.loading,
${when(
  data !== undefined,
  `    /**
     * Whether the rows are what the cache held and not yet what the routes
     * answered this page with. For the table, which then disables what acts
     * on a row: View, Edit and Remove. Each would copy a record the routes
     * may be about to refuse, into a dialog that outlives the refusal. It
     * holds from the page being drawn with such rows until the routes answer,
     * with rows or with a refusal, the request comes to nothing, or the
     * cache drops what it held.
     */
    held: view.meanwhile !== undefined,
`,
)}${
    data === undefined
      ? "    problem: view.problem,"
      : `    // What something pressed here came to, and otherwise what the last load
    // failed with. Not that while an answer is on its way: whatever asks
    // clears \`problem\` and leaves \`failed\` to the load it began, which says
    // what came of it when it ends.
    problem: view.problem ?? (view.loading ? undefined : view.failed),`
  }
${when(
  narrows,
  `    /** One handle for each control over the list: what it holds, and what to call when that changes. */
    narrowing: {
${controls
  .map(
    (control) => `      ${keyed(control.name)}: {
        value: ${at("view.narrowing", control.name)},
        setValue: (value: string): void => hold(${quoted(control.name)}, value),${when(control.rule !== undefined, `\n        error: wrongIn(view.narrowing, ${quoted(control.name)}),`)}${when(
          control.picked === true,
          `
        // What it is picked from, and \`undefined\` where there is nothing to pick from.
        from: ${at("pointed", control.name)}.offers,`,
        )}
      },`,
  )
  .join("\n")}
    },
    narrow,
    // \`undefined\` while no control holds anything and the list is not narrowed:
    // there is nothing to clear.
    showAll: NARROWED.some((name) => view.narrowing[name] !== "" || asked.narrowed[name] !== "")
      ? showAll
      : undefined,
    /** Whether the list was asked for narrowed. One that then comes back empty is empty for that reason. */
    narrowed: NARROWED.some((name) => asked.narrowed[name] !== ""),
${when(
  folds,
  `    /**
     * The controls that are folded away: whether they are drawn, what the
     * button beside the others calls, and what it says. Folded, it says how
     * many of them hold something or narrow the list as it stands, so that a
     * list is never narrowed by what nothing on the page admits to.
     */
    more: {
      open: view.more,
      toggle: (): void => setView((held) => ({ ...held, more: !held.more })),
      label: view.more
        ? "Fewer filters"
        : inUse === 0
          ? "More filters"
          : \`More filters (\${inUse})\`,
    },
`,
)}`,
)}${when(
    sorts,
    `    /**
     * What the list is in order of, for the heading of that column to say:
     * \`undefined\` while it is in its own order. As it was asked for while the
     * answer is on its way, so that a heading answers the press and does not
     * wait on the reply. Once an answer has come, as the rows in view are:
     * after a load that failed, a heading does not say an order they are not in.
     */
    sort: shown(view).sorted,
    sortBy,
`,
  )}${when(
    views,
    `    viewing: view.viewing,
    view: show,
    closeDetails,
${when(
  can.edit,
  `    /** Opens the form on the record in view. \`undefined\` for someone who may not edit, and while no record is in view. */
    editViewed:
      may.edit === false || viewed === undefined${when(asksEdit, " || mayEdit?.(viewed) === false")} ? undefined : (): void => edit(viewed),
`,
)}`,
  )}    /** Where the rows in view are in the whole list: "26 to 50 of 312". Empty while there are none. */
    range:
      ${inView}.rows.length === 0
        ? ""
        : \`\${${inView}.offset + 1} to \${${inView}.offset + ${inView}.rows.length}${
          uncounted === true
            ? `\${${inView}.offset + ${inView}.rows.length < ${inView}.total ? "" : \` of \${${inView}.total}\`}`
            : ` of \${${inView}.total}`
        }\`,
    /**
     * What was last asked for, asked again: the page in view, or after a load
     * that failed, the one that did not arrive. What there is to do about a
     * problem.
     */
    reload: (): void =>
      setView((held) => ({
        ...held,
        asked: { ...held.asked },
        loading: true,
        problem: undefined,
      })),
${when(
  follows,
  `    /**
     * What there is that is not in view, from being told of it as it is
     * stored. Nothing is put among the rows by itself: a list that moves under
     * whoever is reading it is worse than one that is a moment behind.
     */
    news: {
      /** In words, for the line over the table. Empty while there is nothing to say. */
      said: newsOf(${followed?.change === undefined ? "fresh.length, news.told.length >= MOST_TOLD" : "counts"}, following),
      /**
       * The list, asked for as the page is asking for it now. And followed
       * again, where that had ended.
       */
      again: (): void => {
        if (following.kind === "ended") setNews(anew);

        setView((held) => ({
          ...held,
          asked: { ...held.asked },
          loading: true,
          problem: undefined,
        }));
      },
    },
`,
)}    // Each is \`undefined\` where there is no such page, and while one is on its
    // way: a second press would ask for the page after the one not yet seen.
    previous:
      view.loading || view.offset === 0
        ? undefined
        : (): void => ask(Math.max(0, view.offset - pageSize)),
    next:
      view.loading || view.offset + view.rows.length >= view.total
        ? undefined
        : (): void => ask(view.offset + view.rows.length),
${when(
  can.export,
  // Whoever may see the list may have it as a file: `may` does not withhold it.
  "    /** Asks for the list in view as a file, and hands it to the browser to save. */\n    exportList,\n",
)}${when(
    can.import,
    `    /**
     * Opens the browser's file picker, for a file of records to take in.
     * \`undefined\` for someone who may not create: a file of records is
     * records created.${when(nested, "\n     * And under another record: each of a file's rows says for itself what it\n     * points at, and the list there would not show what pointed elsewhere.")}
     */
    importFile: ${when(nested, "heldBy !== undefined || ")}may.create === false ? undefined : importFile,
    /** For the file input the picker is, which is never drawn. */
    picker,
    /** What that input calls with its change event: sends the file picked. */
    picked,
    /** Whether a file is on its way. The button is disabled while it is. */
    importing: view.importing,
    /** What came of the last file, until it is dismissed or another is picked. */
    imported: view.imported,
    dismissImport,
`,
  )}${when(
    guarded,
    `    // \`undefined\` for someone who may not, which is how a button is left out.
`,
  )}${when(can.create, `    create: ${when(givenUnder !== undefined, `heldBy !== ${quoted(givenUnder?.field ?? "")} || `)}may.create === false ? undefined : create,\n`)}${when(can.edit, "    edit: may.edit === false ? undefined : edit,\n")}${when(asksEdit, "    mayEdit,\n")}${when(can.remove, "    remove: may.remove === false ? undefined : remove,\n")}${when(asksRemove, "    mayRemove,\n")}${when(edits, "    editing: view.editing,\n    close,\n    save,\n")}${when(can.remove, "    removing: view.removing,\n    keep,\n    confirmRemove,\n")}${when(
    nested,
    `    /**
     * The field the list is held by, while it is under the record that field points
     * at, and \`undefined\` otherwise. It is the same on every row, so the page then
     * draws no column and no control for it.
     */
    heldBy,
`,
  )}  };
};
`;

  return {
    binding: {
      module: hook,
      hook,
      ...(guarded ? { mayType } : {}),
      ...(asksEdit || asksRemove
        ? {
            byRecord: {
              ...(asksEdit ? { edit: true as const } : {}),
              ...(asksRemove ? { remove: true as const } : {}),
            },
          }
        : {}),
      can,
      filters: narrowedBy.map((field) => field.name),
      ranges: filter === undefined ? [] : rangedBy,
      ...(folds ? { folded: foldedAway } : {}),
      sorts,
      details: views,
      ...(data === undefined ? {} : { held: true as const }),
      ...(follows ? { news: true as const } : {}),
      ...(relates ? { related: { type: relatedType, choices: picks.length > 0 } } : {}),
      ...(nested ? { under: { type: underType, fields: underBy.map(({ field }) => field) } } : {}),
      ...(givenUnder === undefined ? {} : { createsUnder: true as const }),
    },
    file: { path: `${hook}.ts`, content },
  };
};
