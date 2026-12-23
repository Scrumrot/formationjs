import type { ComponentType } from "react";

import type { Api } from "../pages";

// The kinds of answer this app has a form for, found and not listed. A kind is
// a resource whose record answers a question in a thread, so adding one is a
// schema and an entry in formation.config.json, and nothing in this folder.
//
// Formation gap: nothing generated says which resources there are together
// with each one's client, form and details, or which of them point at which.
// `src/web/pages.tsx` knows and does not export it. So the generated files are
// found by the names formation gives them, and their exports by how those names
// end. That ties this file to those names. The day `pages.tsx` says it, this
// file goes.

/** What every answer has, whatever its kind asks. The rest is the kind's own. */
export type Answer = Readonly<{
  id: string;
  threadId: string;
  questionId: string;
  author: string;
  createdAt: string;
}>;

/** The two fields of an answer that the screen knows and nobody should have to pick. */
export type Given = Pick<Answer, "threadId" | "questionId">;

type Issue = Readonly<{ path: string; message: string }>;

/** What a form's `onSubmit` may say went wrong, beside the fields it names. */
export type SubmitOutcome = readonly Issue[] | undefined;

/** Why a generated client has no answer to give: the kinds that are the same in every one. */
export type FailureKind =
  "unauthenticated" | "forbidden" | "too_large" | "unreachable" | "unexpected";

/** One read of a list, as every generated client answers it. */
export type ListReply<T> =
  | Readonly<{ kind: "ok"; page: Readonly<{ items: readonly T[]; next?: string }> }>
  | Readonly<{ kind: Exclude<FailureKind, "too_large"> | "invalid" }>;

export type AnswerClient = Readonly<{
  list: (
    query: Readonly<{
      limit: number;
      after?: string;
      filter: Readonly<{ threadId?: string }>;
    }>,
  ) => Promise<ListReply<Answer>>;
  create: (
    body: unknown,
  ) => Promise<
    | Readonly<{ kind: "created"; record: Answer }>
    | Readonly<{ kind: "invalid"; issues: readonly Issue[] }>
    | Readonly<{ kind: FailureKind }>
  >;
}>;

export type Kind = Readonly<{
  /** Where its answers are posted, which is what a question's `asks` holds: `spend-decisions`. */
  path: string;
  Form: ComponentType<
    Readonly<{
      onSubmit: (data: unknown) => Promise<SubmitOutcome>;
      submitLabel: string;
      given: Given;
    }>
  >;
  Details: ComponentType<Readonly<{ record: Answer }>>;
  /**
   * Makes its form blank. The form's values are in one store that outlives
   * whatever draws the form, and being given another question empties nothing.
   */
  reset: () => void;
  clientFor: (api: Api) => AnswerClient;
}>;

type Module = Readonly<Record<string, unknown>>;

// The files and never a resource's `index.ts`, which exports its server half
// as well and would bring that into the browser.
const forms = import.meta.glob<Module>("../../resources/*/*Form/index.ts", { eager: true });
const details = import.meta.glob<Module>("../../resources/*/*Details.tsx", { eager: true });
const clients = import.meta.glob<Module>("../../resources/*/client.ts", { eager: true });

/** The folder a resource's files are in, which is also its path in the API. */
const folderOf = (file: string): string => file.split("/resources/")[1]?.split("/")[0] ?? "";

const moduleIn = (modules: Readonly<Record<string, Module>>, folder: string): Module =>
  Object.entries(modules).find(([file]) => folderOf(file) === folder)?.[1] ?? {};

/**
 * An export, by what its name looks like. The one place a type is claimed and
 * not checked: a glob knows nothing of what is in the files it finds.
 */
const exported = <T>(module: Module, name: RegExp): T | undefined =>
  Object.entries(module).find(([key]) => name.test(key))?.[1] as T | undefined;

/**
 * What the form of an answer is given, and all it is given. A message is given
 * a thread and no question, and a pick-up an answer as well.
 */
const GIVEN = "questionId threadId";

type FormStore = Readonly<{ getState: () => Readonly<{ reset: () => void }> }>;

const kindIn = (folder: string, form: Module): readonly Kind[] => {
  const givenFrom = exported<(stored: object) => object>(form, /GivenFrom$/);
  const Form = exported<Kind["Form"]>(form, /^[A-Z]\w*Form$/);
  const store = exported<FormStore>(form, /^use\w+Store$/);
  const Details = exported<Kind["Details"]>(moduleIn(details, folder), /Details$/);
  const create = exported<(options: Api) => AnswerClient>(
    moduleIn(clients, folder),
    /^create\w+Client$/,
  );

  return givenFrom === undefined ||
    Object.keys(givenFrom({})).sort().join(" ") !== GIVEN ||
    Form === undefined ||
    store === undefined ||
    Details === undefined ||
    create === undefined
    ? []
    : [
        {
          path: folder,
          Form,
          Details,
          reset: () => store.getState().reset(),
          clientFor: (api) => create({ url: `${api.url}/${folder}`, fetch: api.fetch }),
        },
      ];
};

/** Every kind of answer this app has a form for, by the path a question asks for it by. */
export const kinds: ReadonlyMap<string, Kind> = new Map(
  Object.entries(forms)
    .flatMap(([file, form]) => kindIn(folderOf(file), form))
    .map((kind) => [kind.path, kind]),
);
