import { resolve } from "node:path";

import type { Diagnostic } from "@formationjs/core";
import { resourceFromForm } from "@formationjs/resource";

import { inferSchemaLibrary } from "./generate.js";
import { ingestSchema } from "./ingest.js";
import type { AskJev, JevFailure, JevOutcome } from "./jev.js";
import { JEV_ENDPOINT, JEV_MODEL, askJevWith, isSendableKey } from "./jev.js";
import { checkSchemaLibrary } from "./resource.js";
import type { RunProblem, RunResult } from "./run.js";
import { failedRun } from "./run.js";
import type { JevAnswers, Subject } from "./suggest-questions.js";
import { requestsFor, suggestionsFrom, unsettledIn } from "./suggest-questions.js";

/**
 * `formation suggest <schema>`: what a schema's names seem to mean that its
 * keywords do not say, as flags to pass and keywords to write.
 *
 * The one command that asks a service anything, and it is apart from the
 * rest on purpose. It reads a schema the way `resource` does, asks TypeSafe's
 * Jev the questions in `suggest-questions.ts`, and prints what the answers
 * come to. It writes no file and changes no config, and no generator reads
 * what it says: a suggestion is taken by passing `--key` or editing the
 * schema, after which the project is generated as it always is, from the
 * schema and the flags alone, on a machine with or without a network.
 *
 * What it sends is said in its help, carried by every run that sent
 * anything (`suggested.requests`, whether or not it was answered), and
 * available before any is made: `--dry-run` prints the request and sends
 * nothing, and needs no key.
 */

/** The environment variable the key is read from. Never a flag: a flag is in a shell's history. */
export const KEY_VARIABLE = "TYPESAFE_API_KEY";

export type SuggestOptions = Readonly<{
  schema?: string;
  select?: string;
  exportName?: string;
  name?: string;
  /** The key, where the caller has settled it: then it is not asked about. */
  key?: string;
  /** The plural, likewise. */
  plural?: string;
  /** Which version of the model answers. Default `JEV_MODEL`. */
  model?: string;
  /** Print what would be asked, and ask nothing. */
  dryRun: boolean;
}>;

/**
 * Who answers. The process's own environment and the real service, unless a
 * test says otherwise: one can then run the whole command with no network.
 */
export type SuggestService = Readonly<{
  key: string | undefined;
  asking: (key: string) => AskJev;
}>;

const fromEnvironment = (): SuggestService => ({
  key: process.env[KEY_VARIABLE],
  asking: askJevWith,
});

const usage = (code: Diagnostic["code"], message: string): Diagnostic => ({
  severity: "error",
  code,
  message,
});

/** The key to ask with, or what is wrong with the one there is. */
const keyOf = (
  service: SuggestService,
): Readonly<{ kind: "key"; key: string }> | Readonly<{ kind: "none"; problem: Diagnostic }> => {
  const key = service.key?.trim() ?? "";

  return key === ""
    ? {
        kind: "none",
        problem: usage(
          "suggest/no-key",
          `suggest asks TypeSafe's Jev, and needs a key for it in the environment variable ${KEY_VARIABLE}. Nothing was sent. With --dry-run it prints what it would ask, and needs no key.`,
        ),
      }
    : isSendableKey(key)
      ? { kind: "key", key }
      : {
          kind: "none",
          // Said without the value, which is the one thing this may not print.
          problem: usage(
            "suggest/no-key",
            `What is in the environment variable ${KEY_VARIABLE} is not a key: it holds a space, a line break or a character no key has. Nothing was sent.`,
          ),
        };
};

const WHOSE: Readonly<Record<JevFailure, string>> = {
  refused: `it did not accept the key in ${KEY_VARIABLE}`,
  rejected: "it would not take the request",
  limited: "the account is over its rate or out of credit",
  unavailable: "it, or the network on the way to it, is not there; try again",
  unreadable: "what it sent back is not an answer to every question",
};

/**
 * Whose a failure is to fix. A request the service will not take is the
 * caller's where the caller named the model, since an unknown model is what
 * it most often is; with the model formation chose, the request is
 * formation's own and its being refused is a bug.
 */
const problemOf = (reason: JevFailure, options: SuggestOptions): RunProblem => {
  // No `default` arm: a new way of not being answered has to say whose it is.
  switch (reason) {
    case "refused":
      return "usage";
    case "rejected":
      return options.model === undefined ? "bug" : "usage";
    case "limited":
    case "unavailable":
    case "unreadable":
      return "io";
  }
};

const unanswered = (reason: JevFailure, detail: string, options: SuggestOptions): Diagnostic => ({
  severity: "error",
  code: "suggest/unanswered",
  message: `TypeSafe did not answer: ${WHOSE[reason]}${
    reason === "rejected" && options.model !== undefined ? ` (check --model ${options.model})` : ""
  }. Nothing is suggested, since a question that was not answered has not been answered "no". It said: ${detail}`,
});

type Answered = Extract<JevOutcome, { kind: "answered" }>;

const answeredAmong = (outcomes: readonly JevOutcome[]): readonly Answered[] =>
  outcomes.flatMap((outcome) => (outcome.kind === "answered" ? [outcome] : []));

export const executeSuggest = async (
  schemaArgument: string,
  options: SuggestOptions,
  cwd: string = process.cwd(),
  service: SuggestService = fromEnvironment(),
): Promise<RunResult> => {
  const command = "suggest" as const;
  const schemaPath = resolve(cwd, schemaArgument);
  const schemaLibrary = checkSchemaLibrary(
    options.schema ?? (await inferSchemaLibrary(schemaPath)),
    schemaArgument,
  );

  if (schemaLibrary.kind !== "ok") return failedRun({ command }, "usage", [schemaLibrary.problem]);

  const ingested = await ingestSchema({
    schemaPath,
    schemaLibrary: schemaLibrary.value,
    ...(options.select === undefined ? {} : { select: options.select }),
    ...(options.exportName === undefined ? {} : { exportName: options.exportName }),
    ...(options.name === undefined ? {} : { name: options.name }),
  });

  if (ingested.kind === "failed") return failedRun({ command }, "input", ingested.diagnostics);

  const settled = {
    ...(options.key === undefined ? {} : { key: options.key }),
    ...(options.plural === undefined ? {} : { plural: options.plural }),
  };
  const read = resourceFromForm(ingested.value.form, settled);

  if (read.kind === "failed") return failedRun({ command }, "input", read.diagnostics);

  const subject: Subject = {
    form: ingested.value.form,
    resource: read.value,
    options: settled,
    spelling: ingested.value.origin === "authored" ? "zod" : "document",
  };
  const model = options.model ?? JEV_MODEL;
  const requests = requestsFor(subject, model);
  const questions = requests.reduce(
    (sum, request) => sum + Object.keys(request.questions).length,
    0,
  );
  // What the run says either way: what was asked, of whom, word for word.
  // The warnings a schema's reading raised are left out. They are about
  // generating from it, `resource --dry-run` prints them, and here they
  // would stand between the reader and the few lines this command is for.
  const asked = { endpoint: JEV_ENDPOINT, model, requests, questions };
  const nothing = { unsettled: [], inputTokens: 0, suggestions: [] };
  const identity = { command, name: read.value.name };

  if (options.dryRun || requests.length === 0) {
    return {
      ...identity,
      ok: true,
      files: [],
      diagnostics: [],
      suggested: { ...asked, ...nothing, sent: false },
    };
  }

  const key = keyOf(service);

  if (key.kind === "none") return failedRun(identity, "usage", [key.problem]);

  const outcomes = await Promise.all(requests.map(service.asking(key.key)));
  const answered = answeredAmong(outcomes);
  const failed = outcomes.find(
    (outcome): outcome is Extract<JevOutcome, { kind: "failed" }> => outcome.kind === "failed",
  );
  const inputTokens = answered.reduce((sum, outcome) => sum + outcome.inputTokens, 0);

  if (failed !== undefined) {
    return {
      ...failedRun(identity, problemOf(failed.reason, options), [
        unanswered(failed.reason, failed.detail, options),
      ]),
      // The requests left the machine whether or not they were answered, and
      // some of several may have been: what was sent is said all the same.
      suggested: { ...asked, ...nothing, sent: true, inputTokens },
    };
  }

  const answers: JevAnswers = Object.fromEntries(
    answered.flatMap((outcome) => Object.entries(outcome.answers)),
  );

  return {
    ...identity,
    ok: true,
    files: [],
    diagnostics: [],
    suggested: {
      ...asked,
      // The version that answered, which is what a later reader will want to
      // know. One request's word for it: they were all asked for the same.
      model: answered[0]?.model ?? model,
      sent: true,
      unsettled: unsettledIn(answers),
      inputTokens,
      suggestions: suggestionsFrom(subject, answers),
    },
  };
};
