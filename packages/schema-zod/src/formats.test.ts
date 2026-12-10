import type { FieldNode, StringFormat } from "@formationjs/core";
import {
  ZOD_DATE,
  ZOD_DATE_TIME,
  ZOD_EMAIL,
  ZOD_UUID,
  isCalendarDay,
  keptAs,
} from "@formationjs/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { FORMAT_VALIDATORS } from "./emit-zod-schema.js";
import { zodSchemaOf } from "./zod-schema.js";

// `@formationjs/core` says what text each format accepts without having Zod to
// ask: an example or a default is checked there, below every emitter, and a
// service in another language is written from the same patterns. Zod is the
// definition all the same. This package is the one that has both, so this is
// where the copy is held to what it copies: pattern by pattern against the
// installed Zod, and answer by answer against the schema this generator
// builds. A Zod release that changes one fails here, by name.

describe("the patterns core keeps are Zod's own", () => {
  it("for a calendar day", () => {
    expect(ZOD_DATE).toBe(z.core.regexes.date.source);
  });

  it("for an instant, as the generated schema asks for one: in UTC, with any precision", () => {
    expect(ZOD_DATE_TIME).toBe(z.core.regexes.datetime({}).source);
    expect(ZOD_DATE_TIME).toBe(z.iso.datetime()._zod.def.pattern?.source);
  });

  it("for an email address", () => {
    expect(ZOD_EMAIL).toBe(z.core.regexes.email.source);
  });

  it("for a uuid of any version", () => {
    expect(ZOD_UUID).toBe(z.core.regexes.uuid().source);
  });
});

const FORMATS = Object.keys(FORMAT_VALIDATORS) as readonly StringFormat[];

/** What the generated validator keeps of a text sent for a field of a format, or nothing where it refuses. */
const validated = (format: StringFormat, text: string): string | undefined => {
  const field: FieldNode = {
    path: ["it"],
    label: "It",
    optional: false,
    nullable: false,
    shape: { kind: "string", format },
  };
  const parsed = zodSchemaOf([field]).safeParse({ it: text });

  return parsed.success ? (parsed.data["it"] as string) : undefined;
};

// Texts on each side of every checked format, and the ones a looser test
// than Zod's gets wrong: a host with no scheme, a name beside an address, a
// uuid of no version, a URL with whitespace around it and inside it.
const TEXTS = [
  "",
  "plain text",
  "jane@example.com",
  "first.o'neil+tag@mail.example.org",
  "Jane Doe <jane@example.com>",
  "jane@localhost",
  "jane@example.com ",
  "https://example.com/docs",
  "www.example.com",
  "example.com/path",
  "mailto:jane@example.com",
  "http:example.com",
  " https://example.com/docs ",
  "https://exa\nmple.com/\tdocs",
  "https://",
  "0123abcd-4567-489a-9bcd-ef0123456789",
  "0123ABCD-4567-489A-9BCD-EF0123456789",
  "11111111-1111-1111-1111-111111111111",
  "00000000-0000-0000-0000-000000000000",
  "0123abcd4567489a9bcdef0123456789",
  "{0123abcd-4567-489a-9bcd-ef0123456789}",
] as const;

describe("what core says a format keeps is what the generated validator keeps", () => {
  it.each(FORMATS)("for %s", (format) => {
    expect(TEXTS.map((text) => [text, keptAs(format, text)])).toEqual(
      TEXTS.map((text) => [text, validated(format, text)]),
    );
  });

  it("checks exactly the formats the written validator checks", () => {
    // A format this package validates and core lets any text through, or the
    // other way about, is an example the service refuses or a good one passed
    // over. The empty text is of no checked format, which is what tells them apart.
    const checkedByCore = FORMATS.filter((format) => keptAs(format, "") === undefined);
    const checkedHere = FORMATS.filter((format) => FORMAT_VALIDATORS[format] !== undefined);

    expect(checkedByCore).toEqual(checkedHere);
  });
});

describe("what core calls a calendar day is what the generated validator takes for a date", () => {
  it.each([
    "2024-02-29",
    "2023-02-29",
    "2024-02-30",
    "2024-04-31",
    "2024-12-31",
    "1900-02-29",
    "2000-02-29",
    "2024-13-01",
    "2024-1-5",
    "2024-01-15T00:00:00Z",
    "",
  ])("%s", (text) => {
    expect(isCalendarDay(text)).toBe(z.iso.date().safeParse(text).success);
  });
});
