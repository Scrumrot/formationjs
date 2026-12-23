/**
 * Theme as data: what an app looks like, said as a handful of tokens and not
 * as a file of a UI library's own options.
 *
 * The set is small and closed on purpose. Each token is something every UI
 * kit has a place for (a colour, a corner, a density, a font), so the same
 * tokens can be turned into Material UI's theme today and another kit's
 * tomorrow, and a tool that edits them needs to know six keys and no library.
 * What a kit can do beyond them is the project's to write, in its own file,
 * over the theme these make.
 *
 * Every token is optional. One left out is the kit's own default, which is
 * what an app looked like before there were tokens.
 */

/** Light, dark, or whichever of the two the reader's system asks for. */
export const THEME_MODES = ["light", "dark", "system"] as const;

export type ThemeMode = (typeof THEME_MODES)[number];

/** How much room controls take: the kit's own, or less of it. */
export const THEME_DENSITIES = ["comfortable", "compact"] as const;

export type ThemeDensity = (typeof THEME_DENSITIES)[number];

/** The largest corner radius there is to ask for, in pixels. Past it a button is a pill whatever is asked. */
export const THEME_RADIUS_MAX = 32;

/**
 * A colour as `#rgb` or `#rrggbb`. No name and no function: a name is one
 * browser's list, and `rgb()` is text a generator would have to parse to know
 * it was a colour at all.
 */
export const THEME_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * A font family as CSS writes one: names, quoted or not, with commas between.
 * Letters and digits of any script, spaces, and `, ' " - _ .` and nothing
 * else, so that what is written here cannot end the declaration it is put in.
 * At least one letter, which every family's name has: commas and quotes alone
 * name nothing.
 *
 * One pattern with the whole rule in it, and not a pattern and a second
 * check beside it: the config's JSON Schema is written from this, and says
 * what the reader enforces only if this is all the reader asks.
 */
export const THEME_FONT = /^(?=.*\p{L})[\p{L}\p{N} ,'"_.-]+$/u;

export type ThemeTokens = Readonly<{
  mode?: ThemeMode;
  /** The colour of what is pressed and what is on. */
  primary?: string;
  /** The colour of what stands beside the primary one. */
  secondary?: string;
  /** How round a corner is, in pixels. */
  radius?: number;
  density?: ThemeDensity;
  /** No font is fetched or bundled for it: it names what the reader's machine has. */
  font?: string;
}>;

/** Every token, in the order a config is written back in. */
export const THEME_KEYS = ["mode", "primary", "secondary", "radius", "density", "font"] as const;
