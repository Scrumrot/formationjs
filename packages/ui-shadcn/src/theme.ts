import type { Rgb, ThemeTokens } from "@formationjs/core";
import {
  BLACK,
  READABLE,
  WHITE,
  channelsOf,
  contrast,
  hexOf,
  mixed,
  seenOn,
  tsString,
} from "@formationjs/core";

/**
 * A project's theme tokens for shadcn/ui: one module that exports
 * `applyTheme`, for the app's entry to call before it draws.
 *
 * The kit's theme is CSS variables, and the variables are in the app's own
 * stylesheet, a file the app owns. So the tokens are not written into it. The
 * module sets the few variables a token decides on the page's root, over the
 * stylesheet's, and puts the kit's `dark` class there or takes it off. What
 * no token says stays as the stylesheet has it.
 *
 * A module and not a second stylesheet, for two reasons. Following the
 * reader's system from a stylesheet means writing the dark palette twice, in
 * a class and in a media query, and the palette is in the project's file and
 * not in this one. And Tailwind reads a stylesheet that another imports from
 * the disk, past the bundler, so the browser's run could not put a theme that
 * follows the browser in the place of the project's (`themeAs`, in the CLI).
 *
 * Set through the style object and not as an attribute, which a policy that
 * lets in no inline style lets through.
 */

/** The name the module exports its theme by. */
export const SHADCN_THEME_EXPORT = "applyTheme";

/**
 * The tokens this writes nothing for, each with why. Read by whoever reads the
 * config, to say so (`project/theme-unused`).
 */
export const UNUSED_THEME_TOKENS = {
  // The kit has a variable of the same name, and it is another thing: a quiet
  // grey behind a button that is not the main one. A brand's second colour
  // put there would be the loudest thing on the page.
  secondary:
    "the kit has no second brand colour, and what it calls secondary is the quiet grey of a lesser button",
} as const satisfies Readonly<Partial<Record<keyof ThemeTokens, string>>>;

type Variables = Readonly<Record<string, string>>;

/**
 * What the kit's palette draws on, light and dark, at the end that is hardest
 * to stand out from: the lightest surface of the dark one (a card, a menu)
 * and the darkest of the light one (a row under a pointer). The stylesheet
 * the full-stack template gives a project holds the same colours.
 */
const LIGHT_SURFACE: Rgb = [0xf5, 0xf5, 0xf5];
const DARK_SURFACE: Rgb = [0x26, 0x26, 0x26];

/** The least a shape has to stand out by to be seen as one (WCAG 2, level AA): a filled button's edge. */
const SEEN = 3;

/** By hundredths, up to the tenth that the kit itself changes a button by under a pointer. */
const STEPS: readonly number[] = Array.from({ length: 10 }, (_, step) => (step + 1) / 100);

/**
 * A fill under a pointer: the step towards black or white, of a tenth at
 * most, that is seen best, among those that still leave a button. Its words
 * can be read, and its edge stands out from the page.
 *
 * Both are asked of every step and neither follows from the other. Away from
 * the words is towards the page as often as not: a pink that white is read on
 * goes under 3 to 1 on a dark page when it is darkened by a tenth, and a
 * yellow goes under it on a light page when it is lightened.
 */
const underPointer = (fill: Rgb, words: Rgb, surface: Rgb): Rgb =>
  STEPS.flatMap((share) => [mixed(fill, BLACK, share), mixed(fill, WHITE, share)])
    .filter((step) => contrast(step, words) >= READABLE && contrast(step, surface) >= SEEN)
    .reduce(
      (best, step) => (contrast(step, fill) > contrast(best, fill) ? step : best),
      // Itself, where no step will do. There is always one: see the test.
      fill,
    );

/**
 * The variables of one brand colour that fills a button, on a page of one
 * mode: itself where it stands out there, and otherwise the nearest colour
 * towards `end` that does. A yellow on a white page is a button nobody can
 * see the edges of, and a navy is one on a page that is nearly black.
 *
 * What is written on it is black or white, whichever can be read, since a
 * token may be a navy or a yellow. One of the two always can: where white is
 * under 4.5 to 1 on a colour, black is over it.
 */
const filled = (primary: string, surface: Rgb, end: Rgb): Variables => {
  const fill = seenOn(primary, surface, end, SEEN);
  const words = contrast(WHITE, channelsOf(fill)) >= READABLE ? WHITE : BLACK;

  return {
    "--primary": fill,
    "--primary-foreground": hexOf(words),
    "--primary-hover": hexOf(underPointer(channelsOf(fill), words, surface)),
  };
};

/** A brand colour on a light page. A word written in it is the nearest darker one that can be read. */
const onLight = (primary: string): Variables => ({
  ...filled(primary, LIGHT_SURFACE, BLACK),
  "--link": seenOn(primary, LIGHT_SURFACE, BLACK),
});

/** And on a dark one, where both go the other way. */
const onDark = (primary: string): Variables => ({
  ...filled(primary, DARK_SURFACE, WHITE),
  "--link": seenOn(primary, DARK_SURFACE, WHITE),
});

/**
 * Tailwind's one step of space, which every height, gap and padding of the
 * kit is a number of. 0.25rem is its own. A button is then 30 pixels high and
 * not 36, and the smallest one here is 27: over the 24 that WCAG 2.2 asks of
 * a thing to press.
 */
const COMPACT_STEP = "0.21rem";

/** What is the same whichever way the page is drawn. */
const always = (tokens: ThemeTokens): Variables => ({
  ...(tokens.radius === undefined ? {} : { "--radius": `${tokens.radius}px` }),
  ...(tokens.density === "compact" ? { "--spacing": COMPACT_STEP } : {}),
  ...(tokens.font === undefined ? {} : { "--font-family": tokens.font }),
});

const printed = (name: string, variables: Variables): readonly string[] => [
  `const ${name}: Readonly<Record<string, string>> = {`,
  ...Object.entries(variables).map(([key, value]) => `  ${tsString(key)}: ${tsString(value)},`),
  "};",
  "",
];

/** The lines that put the page in the mode asked for. No `default`: a new mode has to say here what the page is told. */
const applied = (mode: NonNullable<ThemeTokens["mode"]>): readonly string[] => {
  switch (mode) {
    case "light":
      return ["draw(root, false);"];
    case "dark":
      return ["draw(root, true);"];
    case "system":
      return [
        'const dark = window.matchMedia("(prefers-color-scheme: dark)");',
        "",
        "draw(root, dark.matches);",
        "// Followed, and not only read: a system may turn dark in the evening.",
        'dark.addEventListener("change", (now) => draw(root, now.matches));',
      ];
  }
};

/** The module, as source. Not yet formatted, and with no header: both are the caller's. */
export const emitShadcnTheme = (tokens: ThemeTokens): string => {
  const both = always(tokens);
  const { primary } = tokens;
  const light = { ...both, ...(primary === undefined ? {} : onLight(primary)) };
  const dark = { ...both, ...(primary === undefined ? {} : onDark(primary)) };
  // A project whose theme says a mode and nothing else, as one is created,
  // is written with no empty list of variables and no loop over it.
  const some = Object.keys(light).length > 0;

  return [
    '// The app\'s theme, made from "theme" under "web" in formation.config.json.',
    "// Generated: change the tokens there and run `formation sync`, which writes",
    "// this file again. The variables it sets are the stylesheet's, and it sets no",
    "// others: what the tokens do not reach is changed there.",
    ...(primary === undefined
      ? []
      : [
          "//",
          '// "primary" fills a button, as the nearest colour to it that stands out from',
          "// the page (3 to 1). What is written on it is black or white, whichever can be",
          "// read (4.5 to 1), and a word written in the colour itself is the nearest one to",
          "// it that can.",
        ]),
    "",
    ...(some ? [...printed("LIGHT", light), ...printed("DARK", dark)] : []),
    some
      ? "/** Puts one of the two on the page. Both name the same variables, so neither leaves any behind. */"
      : "/** Puts the page in the stylesheet's dark colours, or takes it out of them. */",
    "const draw = (root: HTMLElement, dark: boolean): void => {",
    '  root.classList.toggle("dark", dark);',
    ...(some
      ? [
          "  Object.entries(dark ? DARK : LIGHT).forEach(([name, value]) =>",
          "    root.style.setProperty(name, value),",
          "  );",
        ]
      : []),
    "};",
    "",
    `export const ${SHADCN_THEME_EXPORT} = (root: HTMLElement): void => {`,
    // Nothing said of a mode is the kit as it comes, which is light.
    ...applied(tokens.mode ?? "light").map((line) => (line === "" ? "" : `  ${line}`)),
    "};",
    "",
  ].join("\n");
};
