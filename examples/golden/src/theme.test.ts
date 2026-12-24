import { createTheme, getOverlayAlpha } from "@mui/material/styles";
import { major as major9 } from "@mui/material/version";
import { major as major7 } from "mui7/version";
import { describe, expect, it, vi } from "vitest";

import { theme as theme9 } from "./generated/zustand-mui9/app/web/theme";

// The theme an app has before anybody chose a colour
// (`"theme": { "mode": "system" }`, as `generate.mjs` gives the small app under
// each MUI target), made into MUI's own theme by MUI itself, and held to what
// text is read at: 4.5 to 1 (WCAG 2, level AA), in light and in dark.
//
// The other specs here render a page and press its buttons. None of them can
// say what a colour looks like: jsdom lays nothing out and paints nothing. Two
// faults were seen in a browser that no test had held. In dark, the line under
// a field that says what is wrong with it was MUI's own red on a dialog, at
// 3.13 to 1, and the word on "Remove" was white on that red, at 3.68. So the
// pairs are worked out here, from the palette MUI makes of the module
// formation wrote: the colours text is drawn in, over the surfaces it is drawn
// on. A release of MUI that changes its palette, or a change to what the
// theme's module says, fails here and not in front of somebody.
//
// What is held is what a generated page draws without being asked. The
// palette's `secondary`, `warning`, `info` and `success` are drawn nowhere by
// default, and a disabled control is exempt from the rule (WCAG 1.4.3). An
// alert's two colours are worked out by MUI inside the component and are not
// in the palette: those were measured in a browser, and are 14 to 1.
//
// The surface an app template draws its page on is held where the templates
// are (`project.test.ts` in `packages/project`): it is the theme's own, so
// what is held here is what is seen.

/** A palette's colours, as far as a generated page draws text in them or on them. */
type Filled = Readonly<{ main: string; dark: string; contrastText: string }>;

type Palette = Readonly<{
  primary: Filled;
  error: Filled;
  text: Readonly<{ primary: string; secondary: string }>;
  background: Readonly<{ default: string; paper: string }>;
}>;

type Scheme = "light" | "dark";

/**
 * What `createTheme` answers with where it was told of both schemes: a
 * palette for each. MUI's own type for a theme says nothing of it unless the
 * theme is written as CSS variables, so a theme is taken here as any object
 * and read as this. One that holds no such palette is said to hold none, by
 * the test that asked, and is not taken for one that can be read.
 */
type Themed = Readonly<{
  colorSchemes?: Readonly<Partial<Record<Scheme, Readonly<{ palette?: Palette }>>>>;
}>;

/** Red, green, blue and how much of it there is, from 0 to 1. */
type Colour = readonly [number, number, number, number];

/**
 * A colour as MUI's palette writes one: `#rgb`, `#rrggbb`, `rgb()` or
 * `rgba()`. Anything else is not a colour this can measure, and the test that
 * asked fails on it by name.
 */
const colourOf = (written: string): Colour => {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(written)?.[1];

  if (hex !== undefined) {
    const six = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const at = (from: number): number => parseInt(six.slice(from, from + 2), 16);

    return [at(0), at(2), at(4), 1];
  }

  const [red, green, blue, share = 1] = (/^rgba?\(([^)]+)\)$/.exec(written)?.[1] ?? "")
    .split(/[,\s/]+/)
    .filter((part) => part !== "")
    .map(Number);

  if (red === undefined || green === undefined || blue === undefined) {
    throw new Error(`${JSON.stringify(written)} is not a colour as MUI's palette writes one.`);
  }

  return [red, green, blue, share];
};

/** One colour laid over another, which is what is seen of one that is not all there. */
const over = ([red, green, blue, share]: Colour, [r, g, b]: Colour): Colour => [
  red * share + r * (1 - share),
  green * share + g * (1 - share),
  blue * share + b * (1 - share),
  1,
];

/** How light a colour is, as WCAG measures it for contrast: 0 is black and 1 is white. */
const luminance = ([red, green, blue]: Colour): number => {
  const linear = (channel: number): number => {
    const share = channel / 255;

    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

/** Text in one colour on a surface of another, as a ratio to one. */
const contrast = (text: string, surface: string): number => {
  const under = colourOf(surface);
  const [darker = 0, lighter = 0] = [luminance(over(colourOf(text), under)), luminance(under)].sort(
    (a, b) => a - b,
  );

  return (lighter + 0.05) / (darker + 0.05);
};

const READABLE = 4.5;

/** How far a dialog is raised: MUI's own number for it, and the furthest anything is. */
const DIALOG = 24;

const WHITE = "rgb(255, 255, 255)";

/**
 * Every pair a generated page draws in one scheme, each with what it measures.
 *
 * `raised` is a dialog. In light it is paper. In dark MUI lays white over
 * paper, more of it the further a surface is raised, so a dialog is the
 * lightest surface a dark app has and the hardest one to read a colour on.
 * How much white is MUI's own function, asked and not copied.
 */
const pairsIn = (
  palette: Palette,
  scheme: Scheme,
  overlay: (elevation: number) => number,
): readonly Readonly<{ pair: string; ratio: number }>[] => {
  const [red, green, blue] = over(
    [255, 255, 255, scheme === "dark" ? overlay(DIALOG) : 0],
    colourOf(palette.background.paper),
  );
  const surfaces = {
    page: palette.background.default,
    paper: palette.background.paper,
    dialog: `rgb(${red}, ${green}, ${blue})`,
  };
  // What is written straight onto a surface: words, quieter words, a link or
  // a button that is not filled, and what is wrong with a field.
  const written = {
    "text.primary": palette.text.primary,
    "text.secondary": palette.text.secondary,
    "primary.main": palette.primary.main,
    "error.main": palette.error.main,
  };
  // A filled button, at rest and under a pointer: New and Save, and Remove.
  const filled = { primary: palette.primary, error: palette.error };

  return [
    ...Object.entries(written).flatMap(([name, text]) =>
      Object.entries(surfaces).map(([where, surface]) => ({
        pair: `${name} on the ${where}`,
        ratio: contrast(text, surface),
      })),
    ),
    ...Object.entries(filled).flatMap(([name, { main, dark, contrastText }]) => [
      { pair: `${name}.contrastText on ${name}.main`, ratio: contrast(contrastText, main) },
      { pair: `${name}.contrastText on ${name}.dark`, ratio: contrast(contrastText, dark) },
    ]),
  ];
};

/** The pairs of a scheme that cannot be read, each with what it measured. */
const unreadable = (
  theme: object,
  scheme: Scheme,
  overlay: (elevation: number) => number,
): readonly string[] => {
  const palette = (theme as Themed).colorSchemes?.[scheme]?.palette;

  if (palette === undefined) return [`the theme has no ${scheme} palette`];

  return pairsIn(palette, scheme, overlay)
    .filter(({ ratio }) => ratio < READABLE)
    .map(({ pair, ratio }) => `${pair}: ${ratio.toFixed(2)} to 1`);
};

describe("the theme an app has before anybody chose a colour", () => {
  it("measures what a browser measured, so that what is held here is what is seen", () => {
    expect(contrast("#000", "#fff").toFixed(2)).toBe("21.00");
    // Read off a page in a browser: the word on "Remove" in dark, as MUI comes.
    expect(contrast(WHITE, "#f44336").toFixed(2)).toBe("3.68");
    // And a colour that is not all there is the colour seen through it: a
    // heading on a light page, which is black at 87%.
    expect(contrast("rgba(0, 0, 0, 0.87)", "#ffffff").toFixed(2)).toBe("16.07");
  });

  it("has a palette for each of the two, and says so of a theme that has not", () => {
    expect(unreadable({}, "dark", getOverlayAlpha)).toEqual(["the theme has no dark palette"]);
    expect(unreadable(createTheme({}), "dark", getOverlayAlpha)).toEqual([
      "the theme has no dark palette",
    ]);
  });

  it("can be read under MUI 9, in light and in dark", () => {
    expect(major9).toBe(9);
    expect(unreadable(theme9, "light", getOverlayAlpha)).toEqual([]);
    expect(unreadable(theme9, "dark", getOverlayAlpha)).toEqual([]);
  });

  // MUI 7 is loaded whole, and for the first time in this run: longer than
  // a test is given by default on a machine that is doing something else.
  it("can be read under MUI 7, in light and in dark", { timeout: 30_000 }, async () => {
    // The module formation wrote for MUI 7 is the same text as the one for 9,
    // and imports `@mui/material`, which is MUI 9 here. MUI 7 is installed
    // beside it under another name, so the module is handed that in its
    // place, and what makes the theme is counted: an alias that led nowhere
    // would otherwise be a second run under MUI 9 that says it is 7.
    const mui7 = await import("mui7");
    const createTheme = vi.fn(mui7.createTheme);

    vi.doMock("@mui/material", () => ({ ...mui7, createTheme }));

    const { theme: theme7 } = await import("./generated/zustand-mui7/app/web/theme");

    vi.doUnmock("@mui/material");

    expect(major7).toBe(7);
    expect(createTheme).toHaveBeenCalledTimes(1);
    expect(unreadable(theme7, "light", mui7.getOverlayAlpha)).toEqual([]);
    expect(unreadable(theme7, "dark", mui7.getOverlayAlpha)).toEqual([]);
  });

  it("is not MUI's own for a dark page, which cannot: the check is one that fails", () => {
    // Both schemes with nothing said of either, which is what formation wrote
    // for this app until the two were seen. By the same measure it is those
    // two pairs, as the browser had them, and nothing else a page draws.
    const stock = createTheme({ colorSchemes: { light: true, dark: true } });

    expect(unreadable(stock, "light", getOverlayAlpha)).toEqual([]);
    expect(unreadable(stock, "dark", getOverlayAlpha)).toEqual([
      "error.main on the dialog: 3.13 to 1",
      "error.contrastText on error.main: 3.68 to 1",
    ]);
  });
});
