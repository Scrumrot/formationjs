/**
 * How far one colour stands out from another, as WCAG 2 measures it.
 *
 * Here and not in a UI adapter because every kit's theme asks it of the same
 * tokens: a brand's colour is chosen once, and each kit draws text in it, or
 * on it, on a light page and a dark one.
 */

/** A colour's red, green and blue, each from 0 to 255. */
export type Rgb = readonly [number, number, number];

/** The least contrast text is read at (WCAG 2, level AA), as a ratio to one. */
export const READABLE = 4.5;

/** A colour's three channels. Its text is a token's, held to `#rgb` or `#rrggbb` before this is asked. */
export const channelsOf = (hex: string): Rgb => {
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

export const contrast = (one: Rgb, other: Rgb): number => {
  const [darker, lighter] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [
    number,
    number,
  ];

  return (lighter + 0.05) / (darker + 0.05);
};

/** A colour with a share of another mixed in, channel by channel. */
export const mixed = (colour: Rgb, other: Rgb, share: number): Rgb => {
  const [red, green, blue] = colour;
  const between = (from: number, to: number): number => Math.round(from + (to - from) * share);

  return [between(red, other[0]), between(green, other[1]), between(blue, other[2])];
};

export const BLACK: Rgb = [0, 0, 0];
export const WHITE: Rgb = [255, 255, 255];

export const hexOf = (colour: Rgb): string =>
  `#${colour.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

/** By twentieths: fine enough that the step taken is not seen as a jump past the colour asked for. */
const SHARES: readonly number[] = Array.from({ length: 21 }, (_, step) => step / 20);

/**
 * A colour as it can be seen on a surface: itself where it stands out there
 * by `least`, and otherwise the smallest step of it towards `end` that does.
 * `end` is white on a dark surface and black on a light one.
 *
 * As it was written where nothing was mixed in, short form and capitals and
 * all, so that a token that needed no help is found again by its own text.
 */
export const seenOn = (hex: string, surface: Rgb, end: Rgb, least: number = READABLE): string => {
  const asked = channelsOf(hex);
  // The end itself stands out on any such surface, so one of the shares always does.
  const share = SHARES.find((one) => contrast(mixed(asked, end, one), surface) >= least) ?? 1;

  return share === 0 ? hex : hexOf(mixed(asked, end, share));
};
