import type { GeneratedFile } from "@formationjs/core";
import { camelCase } from "@formationjs/core";

import type { ListPageCall } from "./list-page.js";
import { inOrder, quoted, sayingFor, sayingForWrite } from "./sayings.js";

/**
 * What a resource's client answered, as its form's `onSubmit` is to say it.
 *
 * The page a resource's list is managed on does this for itself. A form drawn
 * anywhere else is put beside the client by whoever draws it, and each screen
 * that did so wrote the same thing: the issues to the fields they are about,
 * and a sentence under the form for the rest.
 *
 * A function the resource exports, and not a form that takes a reply. A form
 * is used without a client too, and one that took a reply would have to know
 * what every kind of it is called and hold a sentence for each. It would also
 * save the caller nothing: a caller has to look at the reply itself, since
 * the record that was made is in it.
 */

export type OutcomeInput = Readonly<{
  /** `Answer`. */
  name: string;
  /** What one record is called in a sentence: `answer`. */
  noun: string;
  client: Readonly<{
    /** The client's module, relative to this one, without extension. */
    from: string;
    type: string;
    /** The two a form's values are sent by, each where the client has it. One of them is there. */
    create?: ListPageCall;
    update?: ListPageCall;
  }>;
}>;

export type EmittedOutcome = Readonly<{
  /** The exported function: `answerOutcome`. */
  name: string;
  /** The module it is in, without extension. */
  module: string;
  file: GeneratedFile;
}>;

/** The kind that carries what is wrong with each field, which is said beside the field. */
const INVALID = "invalid";

/** The one kind that means two things: see `sayingForWrite`. */
const CONFLICT = "conflict";

const MODULE = "outcome";

/**
 * The sentence for a kind. A function that is handed the reply to either call
 * cannot tell whose `conflict` it holds, so where both can answer one it says
 * what is true of both.
 */
const saidOf = (kind: string, { noun, client }: OutcomeInput): string => {
  const taken = client.create?.others.includes(CONFLICT) === true;
  const contended = client.update?.others.includes(CONFLICT) === true;

  return kind !== CONFLICT || !contended
    ? sayingFor(kind, noun)
    : taken
      ? `That ${noun} was not saved: another one has its key, or it was changed while this was on its way.`
      : sayingForWrite(kind, noun);
};

export const emitOutcome = (input: OutcomeInput): EmittedOutcome => {
  const { name, noun, client } = input;
  const calls = [client.create, client.update].flatMap((call) =>
    call === undefined ? [] : [call],
  );
  const called = `${camelCase(name)}Outcome`;
  const reply = `${name}SaveReply`;
  const refused = `${name}Refused`;
  const outcome = `${name}Outcome`;
  const others = inOrder(calls.flatMap((call) => call.others));
  const said = others.filter((kind) => kind !== INVALID);
  const checked = others.includes(INVALID);
  const done = calls.map((call) => call.done);
  const example = calls[0];

  return {
    name: called,
    module: MODULE,
    file: {
      path: `${MODULE}.ts`,
      content: `import type { ${client.type} } from ${quoted(client.from)};

/** What the client answers a save with. */
export type ${reply} = ${calls
        .map((call) => `Awaited<ReturnType<${client.type}[${quoted(call.name)}]>>`)
        .join(" | ")};

/** The answers that are about no one field. */
export type ${refused} = Exclude<${reply}["kind"], ${[...done, ...(checked ? [INVALID] : [])]
        .map(quoted)
        .join(" | ")}>;

/** What the form's \`onSubmit\` answers: nothing where it was saved, or what is wrong and where. */
export type ${outcome} = readonly Readonly<{ path: string; message: string }>[] | undefined;

// The sentences the resource's own pages say.
const SAID: Readonly<Record<${refused}, string>> = {
${said.map((kind) => `  ${kind}: ${quoted(saidOf(kind, input))},`).join("\n")}
};

/**
 * What a save came to, as the form is to show it: ${
   checked
     ? "each thing the server found wrong\n * beside its field, and anything else"
     : "anything but a save is said"
 } under the form as a whole.
 *
 *     onSubmit={async (data) => ${called}(await client.${example?.name ?? ""}(${
   client.create === undefined ? `${noun.replace(/\s+/g, "")}Id, ` : ""
 }data))}
 *
 * A caller with something to do with the record looks at the reply first: it
 * is \`reply.record\` where \`reply.kind\` is ${done.map(quoted).join(" or ")}. \`said\` is for a
 * screen with a better sentence than the resource's own for one of the kinds.
 */
export const ${called} = (
  reply: ${reply},
  said: Readonly<Partial<Record<${refused}, string>>> = {},
): ${outcome} => {
  switch (reply.kind) {
${done.map((kind) => `    case ${quoted(kind)}:`).join("\n")}
      return undefined;
${checked ? `    case ${quoted(INVALID)}:\n      return reply.issues;\n` : ""}    default:
      // Every kind that is left is a key of \`SAID\`: a new one does not compile.
      return [{ path: "", message: said[reply.kind] ?? SAID[reply.kind] }];
  }
};
`,
    },
  };
};
