import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ChangedFactory, ChangedStory } from "./changed-stories.js";
import {
  CHANGED_SCHEMA,
  NAMED_CHANGES,
  anyChangedStory,
  keptChanges,
  toldChanges,
  wrongIn,
} from "./changed-stories.js";
import { holds } from "./kit.js";
import { SERVED, made } from "./made.js";
import { runnable } from "./stories.js";

// What somebody who follows a list and asks to be told of changes is promised, held
// for any order of writes. The rest of what a followed list promises is held in
// `following.test.ts`, and the stories told here are written beside its own
// (`changed-stories.ts`).
//
// A change is found as a new record is, by a second statement in another order. So
// there are two readings of one list on a connection, each of which can send a record
// the other did, and each of which can take it that the other will. The faults below
// are those: each is one line of what keeps the two apart, taken out.

const folder = mkdtempSync(join(tmpdir(), "formation-laws-changes-"));
const loaded = {} as { text: string; create: ChangedFactory };

const factoryFrom = async (name: string, text: string): Promise<ChangedFactory> => {
  const path = join(folder, `${name}.mjs`);

  writeFileSync(path, text);

  return ((await import(pathToFileURL(path).href)) as { createGaugeHandlers: ChangedFactory })
    .createGaugeHandlers;
};

const storyOf = (name: string): ChangedStory => {
  const found = NAMED_CHANGES.find((one) => one.name === name);

  if (found === undefined) throw new Error(`No story is called "${name}".`);

  return found.story;
};

const CHANGE_FAULTS: readonly Readonly<{
  fault: string;
  from: string;
  to: string;
  found: string;
  says: RegExp;
}>[] = [
  {
    fault: "a change is never told",
    from: "changeOf(record) !== stampOf(record) &&",
    to: "false &&",
    found: "tells of a record that was changed, once, as it is by then",
    says: /1 is known as 0 and is 3/,
  },
  {
    fault: "a creation is told a second time, as a change",
    from: "changeOf(record) !== stampOf(record) &&",
    to: "",
    found: "tells a creation once, and not a second time as a change",
    says: /1 at 0 twice/,
  },
  {
    fault: "what is told as new is not noted for the other order",
    from: "stamp !== made && stamp >= done)",
    to: "false)",
    found: "tells as new, and not again, what was changed just before the list was opened",
    says: /at 1 twice/,
  },
  {
    fault: "a change is told of a record that is still to be told as new",
    from: "(stampOf(record) < state.done || state.sent.has(key) || (state.start !== undefined && isReached(record, state.start)))",
    to: "true",
    found: "leaves to the new ones what was made and changed between the two statements of a turn",
    says: /2 at 1 twice[^]*2 is changed, and was never new/,
  },
  {
    fault: "a change is lost where a pass over the new ones stopped short",
    from: " || (state.start !== undefined && isReached(record, state.start))",
    to: "",
    found: "gets through more changes of one moment than it will remember, with room for 600",
    says: /is known as 0 and is 1/,
  },
  {
    fault: "a pass that stopped short begins again before it",
    from: "const short = full && last !== undefined && last.stamp < floor;",
    to: "const short = false;",
    found: "gets through more changes of one moment than it will remember, with room for 600",
    says: /581 is changed, and was never new/,
  },
];

beforeAll(async () => {
  const outcome = await made(CHANGED_SCHEMA, {
    server: SERVED,
    operations: ["list"],
    follow: true,
  });

  if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

  loaded.text = runnable(outcome.value.files);
  loaded.create = await factoryFrom("handlers", loaded.text);
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("following a list and what is changed in it", () => {
  it("leaves a client with every record as it is, and tells no version of one twice on a connection", async () => {
    await holds(
      anyChangedStory,
      async (story) => {
        await keptChanges(loaded.create, story);
      },
      200,
    );
  });

  it.each(NAMED_CHANGES)("$name", async ({ story, also }) => {
    const heard = await keptChanges(loaded.create, story);

    also?.(heard);
  });

  // What those stories are worth: each line that keeps the two readings apart is taken
  // out, and the story named for it has to go wrong in the way that is said. A fault
  // whose text is not in the handlers fails here.
  it.each(CHANGE_FAULTS.map((fault, index) => ({ ...fault, index })))(
    "is seen to break where $fault",
    async ({ from, to, found, says, index }) => {
      expect(loaded.text.split(from)).toHaveLength(2);

      const story = storyOf(found);
      const faulty = await factoryFrom(
        `faulty-${index}`,
        loaded.text.replace(from, () => to),
      );
      const wrong = wrongIn(story, await toldChanges(faulty, story));

      expect(wrong.join("\n")).toMatch(says);
      expect(wrongIn(story, await toldChanges(loaded.create, story))).toEqual([]);
    },
  );
});
