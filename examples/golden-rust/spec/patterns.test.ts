import { ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID } from "@formationjs/api-axum";
import { describe, expect, it } from "vitest";
import { z } from "zod";

// The generated Rust tests a date, a date-time, an email address and a uuid
// against the patterns Zod tests them against, copied into the emitter as
// text. A copy can fall behind what it copies. This is the tripwire: each is
// compared here with the pattern the installed Zod builds, so a Zod release
// that changes one fails this case, by name, and not a service's answers a
// few thousand requests into the agreement spec.

describe("the patterns the Rust model carries are Zod's own", () => {
  it("for a calendar day", () => {
    expect(ZOD_DATE).toBe(z.core.regexes.date.source);
  });

  it("for an instant, as the generated schema asks for one: in UTC, with any precision", () => {
    expect(ZOD_DATE_TIME).toBe(z.core.regexes.datetime({}).source);
    // And that is the pattern a `z.iso.datetime()` with no options holds.
    expect(ZOD_DATE_TIME).toBe(z.iso.datetime()._zod.def.pattern?.source);
  });

  it("for an email address", () => {
    expect(ZOD_EMAIL).toBe(z.core.regexes.email.source);
  });

  it("for a uuid of any version", () => {
    expect(ZOD_UUID).toBe(z.core.regexes.uuid().source);
  });
});
