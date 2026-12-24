import type { ThemeTokens } from "@formationjs/core";
import { tsString } from "@formationjs/core";

/**
 * A project's theme tokens as a Material UI theme: one module that exports
 * `theme`, for the app's entry to hand to MUI's `ThemeProvider`.
 *
 * Everything written here is an option `createTheme` has taken since MUI 7
 * and takes in 9 by the same name, so there is one module for both majors and
 * nothing is depended on that an app drawn with MUI does not already have. A
 * token left out writes nothing, and MUI's own default stands: no tokens at
 * all is `createTheme({})`, which is the theme an app has with no
 * `ThemeProvider` round it.
 *
 * One thing is written that no token asks for: the red of an error on a dark
 * page (`DARK_ERROR`). What is written by default is held to what text is
 * read at (WCAG 2, level AA), and MUI's own red there is not.
 *
 * The values are trusted to be what the tokens' own patterns allow (a hex
 * colour, a font family with nothing in it that ends a declaration). Whoever
 * reads the tokens from a file holds them to that before this is asked.
 */

/** The name the module exports its theme by. */
export const MUI_THEME_EXPORT = "theme";

/** A value of the options, as this module writes one: text, a number, a flag, or more of the same by name. */
type Option = string | number | boolean | Readonly<{ [name: string]: Option }>;

type Options = Readonly<Record<string, Option>>;

/**
 * The options as source. Every name here is one this file wrote (an option
 * of MUI's, a component's name), so each is an identifier and is written
 * bare; text is whatever a token held, and goes through the one function
 * that writes text into TypeScript.
 */
const printed = (option: Option): string =>
  typeof option === "string"
    ? tsString(option)
    : typeof option === "object"
      ? `{ ${Object.entries(option)
          .map(([name, value]) => `${name}: ${printed(value)}`)
          .join(", ")} }`
      : String(option);

type Rgb = readonly [number, number, number];

/**
 * The lightest thing MUI's dark palette draws text on: a dialog, which is its
 * page (`#121212`) under the white it lays over a surface raised as far as
 * one goes (16.5% at elevation 24). Measured against that and not the page,
 * because a dialog is where an app's forms are, and a colour that reads on
 * the page at 4.5 to 1 is under 3 to 1 on a "Cancel" there.
 */
const DARK_SURFACE: Rgb = [0x39, 0x39, 0x39];

/** The least contrast text is read at (WCAG 2, level AA), as a ratio to one. */
const READABLE = 4.5;

/** A colour's three channels. Its text is a token's, held to `#rgb` or `#rrggbb` before this is asked. */
const channelsOf = (hex: string): Rgb => {
  const digits = hex.slice(1);
  const six = digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits;
  const at = (from: number): number => parseInt(six.slice(from, from + 2), 16);

  return [at(0), at(2), at(4)];
};

/** How light a colour is, as WCAG measures it for contrast: 0 is black and 1 is white. */
const luminance = ([red, green, blue]: Rgb): number => {
  const linear = (channel: number): number => {
    const share = channel / 255;

    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

const contrast = (one: Rgb, other: Rgb): number => {
  const [darker, lighter] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [
    number,
    number,
  ];

  return (lighter + 0.05) / (darker + 0.05);
};

/** A colour with a share of white mixed in. */
const whitened = (colour: Rgb, share: number): Rgb =>
  colour.map((channel) => Math.round(channel + (255 - channel) * share)) as unknown as Rgb;

const hexOf = (colour: Rgb): string =>
  `#${colour.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

/** White by twentieths: fine enough that the step taken is not seen as a jump past the colour asked for. */
const SHARES: readonly number[] = Array.from({ length: 21 }, (_, step) => step / 20);

/**
 * A colour as a dark page shows it: itself where text in it can be read
 * there, and otherwise the least whitened step of it that can.
 *
 * A token is one colour, and it is chosen against a light page. MUI writes
 * its links, its outlined and text buttons and a focused field's label in
 * the colour itself, so a brand's deep green or navy on a dark page is text
 * at three to one. Seen in a browser before this was written: every "Edit"
 * in a table was there and could not be read. MUI's own palette does the
 * same thing for its own blue, which is a lighter one under dark.
 *
 * Worked out here and written as a plain colour, and not left to a function
 * the app calls: what the app is drawn in is then in the file to be read.
 */
const onDark = (hex: string): string => {
  const asked = channelsOf(hex);
  // White itself reads on any dark page, so one of the shares always does.
  const share = SHARES.find((one) => contrast(whitened(asked, one), DARK_SURFACE) >= READABLE) ?? 1;

  // As it was written where nothing was mixed in, short form and capitals and all.
  return share === 0 ? hex : hexOf(whitened(asked, share));
};

/** The red MUI's dark palette calls an error (`error.main` there). */
const STOCK_DARK_ERROR = "#f44336";

/**
 * The red of an error on a dark page. No token says it, so it was MUI's own,
 * and MUI's own could not be read in two places, each measured in a browser:
 *
 * - `#f44336` on a dialog (`#393939`) is 3.13 to 1. That is the line under a
 *   field that says what is wrong with it, the field's label and its mark.
 * - White on `#f44336` is 3.68 to 1. That is the word on "Remove", the one
 *   button filled with it.
 *
 * `main` is the stock red held to what a token's colour is held to (`onDark`),
 * so the two cannot come apart: `#f8857c`, 4.74 to 1 on a dialog. MUI writes
 * on a red that light in black, at 7.5 to 1.
 *
 * `dark` is what the filled button turns under a pointer. MUI works it out
 * from `main` where it is not given, and from the lighter `main` it is a red
 * the black word reads on at 4.1 to 1. Given as the stock red, it is 5.18.
 *
 * The light palette's red is left as it comes: `#d32f2f` on white is 4.98
 * to 1, and so is white on it.
 */
const DARK_ERROR: Options = {
  error: { main: onDark(STOCK_DARK_ERROR), dark: STOCK_DARK_ERROR },
};

/** The two colours, as a palette holds them. MUI works out the lighter, the darker and the text over each. */
const coloursOf = (
  tokens: ThemeTokens,
  shown: (hex: string) => string = (hex) => hex,
): Options => ({
  ...(tokens.primary === undefined ? {} : { primary: { main: shown(tokens.primary) } }),
  ...(tokens.secondary === undefined ? {} : { secondary: { main: shown(tokens.secondary) } }),
});

/**
 * Light or dark, or both for a reader's system to choose between.
 *
 * `system` is MUI's `colorSchemes`: a palette for each, and the provider
 * picks by what the system prefers and follows it when that changes. Left
 * out, nothing is said of a mode, and MUI's is light.
 *
 * The colours are the tokens' on a light page, and on a dark one whatever of
 * them can be read there (`onDark`). A dark page also has a red of its own
 * for an error (`DARK_ERROR`), whatever the tokens are: so `system` always
 * says what its dark scheme is, and its light one only where a token does.
 */
const paletteOf = (tokens: ThemeTokens): Options => {
  const colours = coloursOf(tokens);
  const dark = { ...coloursOf(tokens, onDark), ...DARK_ERROR };
  const some = Object.keys(colours).length > 0;

  const { mode } = tokens;

  if (mode === undefined) return some ? { palette: colours } : {};

  // No `default`: a new mode has to say here what MUI is told.
  switch (mode) {
    case "light":
      return { palette: { mode, ...colours } };
    case "dark":
      return { palette: { mode, ...dark } };
    case "system":
      return {
        colorSchemes: { light: some ? { palette: colours } : true, dark: { palette: dark } },
      };
  }
};

/**
 * Less room for everything: MUI has no one switch for it, so it is the small
 * size of each control an app here draws, a dense toolbar, and three quarters
 * of the space between things. `comfortable` is MUI as it comes, and writes
 * nothing.
 */
const COMPACT: Options = {
  spacing: 6,
  components: {
    MuiAutocomplete: { defaultProps: { size: "small" } },
    MuiButton: { defaultProps: { size: "small" } },
    MuiSwitch: { defaultProps: { size: "small" } },
    MuiTable: { defaultProps: { size: "small" } },
    MuiTextField: { defaultProps: { size: "small" } },
    MuiToolbar: { defaultProps: { variant: "dense" } },
  },
};

const optionsOf = (tokens: ThemeTokens): Options => ({
  ...paletteOf(tokens),
  ...(tokens.radius === undefined ? {} : { shape: { borderRadius: tokens.radius } }),
  ...(tokens.font === undefined ? {} : { typography: { fontFamily: tokens.font } }),
  ...(tokens.density === "compact" ? COMPACT : {}),
});

/** The module, as source. Not yet formatted, and with no header: both are the caller's. */
export const emitMuiTheme = (tokens: ThemeTokens): string =>
  [
    'import { createTheme } from "@mui/material";',
    "",
    '// The app\'s theme, made from "theme" under "web" in formation.config.json.',
    "// Generated: change the tokens there and run `formation sync`, which writes",
    "// this file again. For what the tokens do not reach, make a theme of your own",
    "// over this one, in a file of yours: `createTheme(theme, { ... })`.",
    ...(tokens.mode === "dark" || tokens.mode === "system"
      ? [
          "//",
          "// On a dark page a colour is the one asked for where text in it can be read",
          "// there (4.5 to 1), and otherwise the nearest lighter one that can. The red",
          "// of an error is MUI's own held to the same: as it comes it is 3.13 to 1 on",
          "// a dialog, where a form says what is wrong with a field.",
        ]
      : []),
    "",
    `export const ${MUI_THEME_EXPORT} = createTheme(${printed(optionsOf(tokens))});`,
    "",
  ].join("\n");
