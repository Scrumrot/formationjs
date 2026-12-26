import type { Rgb, ThemeTokens } from "@formationjs/core";
import { READABLE, WHITE, channelsOf, contrast } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { SHADCN_THEME_EXPORT, UNUSED_THEME_TOKENS, emitShadcnTheme } from "./theme.js";

// A project's theme tokens, written as what they set of shadcn/ui's variables.
//
// Held as text, and what the colours come to is worked out here again. That
// the module compiles and draws the page as it says is the full-stack golden
// app's (`examples/golden-app-fullstack-shadcn`), whose entry calls it.

/** The variables one of the two lists sets, by name. */
const listed = (tokens: ThemeTokens, list: "LIGHT" | "DARK"): Readonly<Record<string, string>> => {
  const body =
    new RegExp(`const ${list}: [^{]*\\{\\n([^}]*)\\};`).exec(emitShadcnTheme(tokens))?.[1] ?? "";

  return Object.fromEntries(
    [...body.matchAll(/"(--[a-z-]+)": ("(?:[^"\\]|\\.)*"),/g)].map(([, name, value]) => [
      name ?? "",
      JSON.parse(value ?? '""') as string,
    ]),
  );
};

/** Brand colours at the ends and in the middle, each hard for one page or the other. */
const COLOURS = [
  ...["#1e3a8a", "#facc15", "#0b5fff", "#777777", "#000", "#ffffff", "#e11d48"],
  // Darkened under a pointer by a tenth it is 2.5 to 1 on a dark row.
  "#d80078",
];

/** And colours all over the cube, for what has to be true of any: 216 of them, each step a fifth. */
const FIFTHS = ["00", "33", "66", "99", "cc", "ff"];
const EVERYWHERE = FIFTHS.flatMap((red) =>
  FIFTHS.flatMap((green) => FIFTHS.map((blue) => `#${red}${green}${blue}`)),
);

/** The surfaces the kit draws a word on: the page, a card, and a row under a pointer. */
const LIGHT: readonly Rgb[] = [WHITE, channelsOf("#f5f5f5")];
const DARK: readonly Rgb[] = [channelsOf("#0a0a0a"), channelsOf("#171717"), channelsOf("#262626")];

describe("a theme for shadcn/ui", () => {
  it("exports one function by one name, imports nothing, and says where to change it", () => {
    const source = emitShadcnTheme({ mode: "light" });

    expect(SHADCN_THEME_EXPORT).toBe("applyTheme");
    expect(source).toContain("export const applyTheme = (root: HTMLElement): void => {");
    expect(source.match(/^export /gm)).toEqual(["export "]);
    expect(source).not.toMatch(/^import /m);
    expect(source).toContain('"theme" under "web" in formation.config.json');
  });

  it("puts the page in the mode asked for, and follows the reader's system where that is what is asked", () => {
    expect(emitShadcnTheme({ mode: "light" })).toContain("  draw(root, false);\n};");
    expect(emitShadcnTheme({ mode: "dark" })).toContain("  draw(root, true);\n};");
    // Said of no mode, it is the kit as it comes.
    expect(emitShadcnTheme({})).toBe(emitShadcnTheme({ mode: "light" }));

    const system = emitShadcnTheme({ mode: "system" });

    expect(system).toContain('window.matchMedia("(prefers-color-scheme: dark)")');
    expect(system).toContain('dark.addEventListener("change"');
  });

  it("sets no variable where no token decides one: the stylesheet is the project's", () => {
    expect(emitShadcnTheme({ mode: "system" })).not.toMatch(/--|setProperty/);
    expect(emitShadcnTheme({ mode: "dark", density: "comfortable" })).not.toMatch(/--/);
  });

  it("writes a corner, a density and a font as the variables the kit counts in, the same in both", () => {
    const tokens: ThemeTokens = { radius: 0, density: "compact", font: '"Source Sans 3", serif' };

    expect(listed(tokens, "LIGHT")).toEqual({
      "--radius": "0px",
      "--spacing": "0.21rem",
      "--font-family": '"Source Sans 3", serif',
    });
    expect(listed(tokens, "DARK")).toEqual(listed(tokens, "LIGHT"));
  });

  it.each(COLOURS)("can be read on %s, and in it, on every surface of both pages", (primary) => {
    const [light, dark] = [listed({ primary }, "LIGHT"), listed({ primary }, "DARK")];
    const of = (list: typeof light, name: string): Rgb => channelsOf(list[name] ?? "");

    // The same names in both, or a page that turned dark would keep one of the other's.
    expect(Object.keys(dark)).toEqual(Object.keys(light));

    [light, dark].forEach((list) =>
      ["--primary", "--primary-hover"].forEach((fill) =>
        expect(contrast(of(list, "--primary-foreground"), of(list, fill))).toBeGreaterThanOrEqual(
          READABLE,
        ),
      ),
    );
    (
      [
        [light, LIGHT],
        [dark, DARK],
      ] as const
    ).forEach(([list, surfaces]) =>
      surfaces.forEach((surface) => {
        expect(contrast(of(list, "--link"), surface)).toBeGreaterThanOrEqual(READABLE);
        // A button nobody can see the edges of is none, and nor is one that
        // loses them under a pointer.
        expect(contrast(of(list, "--primary"), surface)).toBeGreaterThanOrEqual(3);
        expect(contrast(of(list, "--primary-hover"), surface)).toBeGreaterThanOrEqual(3);
      }),
    );
  });

  it("fills a button with the colour as it was asked for, wherever that can be seen", () => {
    expect(listed({ primary: "#1e3a8a" }, "LIGHT")["--primary"]).toBe("#1e3a8a");
    expect(listed({ primary: "#facc15" }, "DARK")["--primary"]).toBe("#facc15");
    // 1.5 to 1 on a white page, and 1.5 on a dark row.
    expect(listed({ primary: "#facc15" }, "LIGHT")["--primary"]).not.toBe("#facc15");
    expect(listed({ primary: "#1e3a8a" }, "DARK")["--primary"]).not.toBe("#1e3a8a");
  });

  it("shows a pointer on a button of any colour, and keeps its words and its edge there", () => {
    const poor = EVERYWHERE.flatMap((primary) =>
      (
        [
          ["LIGHT", LIGHT],
          ["DARK", DARK],
        ] as const
      )
        .filter(([list, surfaces]) => {
          const { "--primary": fill = "", ...rest } = listed({ primary }, list);
          const hover = channelsOf(rest["--primary-hover"] ?? "");

          return (
            hover.join() === channelsOf(fill).join() ||
            contrast(channelsOf(rest["--primary-foreground"] ?? ""), hover) < READABLE ||
            surfaces.some((surface) => contrast(hover, surface) < 3)
          );
        })
        .map(([list]) => `${list} ${primary}`),
    );

    expect(poor).toEqual([]);
  });

  it("writes nothing for a second brand colour, and has the reason to give", () => {
    expect(emitShadcnTheme({ mode: "light", secondary: "#ffcc00" })).toBe(
      emitShadcnTheme({ mode: "light" }),
    );
    expect(Object.keys(UNUSED_THEME_TOKENS)).toEqual(["secondary"]);
  });
});
