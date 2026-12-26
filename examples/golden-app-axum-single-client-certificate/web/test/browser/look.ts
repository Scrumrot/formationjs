import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

// How a page looks, as far as that can be measured: nothing runs off the
// screen sideways, all text stands out from what it is on, and every control
// has a name to be called by. Each has been wrong in an app whose other tests
// all passed, because those draw a page nowhere.

/**
 * How far text has to stand out from what is behind it: the ratio WCAG 2.2
 * asks of text at level AA. It lets large text off with 3, and this does not:
 * a heading that only just passes is a heading to look at.
 */
const LEAST = 4.5;

/** What is wrong with a page, each as a line that says where, and how many texts were measured to say so. */
type Looked = Readonly<{ faint: readonly string[]; off: readonly string[]; measured: number }>;

/**
 * Measures the page as it is now, in the browser. Everything it uses is
 * inside it: the browser is handed this function's text and nothing around it.
 *
 * Text: every run of it that is drawn, what a field holds, and a field's
 * hint while it is showing. Its colour is laid over what is behind it, and
 * that over what is behind that, out to the page itself. Each ancestor's own
 * opacity fades all that is in it, so one that fades a box which lets nothing
 * through still lets what is further out show.
 *
 * What it cannot see, and says nothing about (a page where it could measure
 * no text at all is a failure, and not a page with nothing wrong):
 *
 * - text over a picture or over a gradient of two colours. (One colour given
 *   as a gradient that fills its box, which is how some kits lighten a dark
 *   surface, is laid on like any other. One that fills a part of it, as an
 *   underline drawn that way does, is not measured.)
 * - what a closed box of choices holds, where the box is the browser's own
 *   (`<select>`): its words are in choices that are drawn nowhere.
 * - a filter, a blend of colours, or a text whose fill is not its colour.
 * - text over something that is not one of its ancestors: a box moved under it.
 * - text inside a picture, a canvas or an SVG, and anything a style draws
 *   before or after an element.
 * - what the browser itself writes in an empty date field ("mm/dd/yyyy").
 * - a state nobody has put the page in: a pointer over a button, say.
 * - a control that is switched off, which WCAG asks nothing of.
 */
const measure = (least: number): Looked => {
  type Colour = readonly [red: number, green: number, blue: number, alpha: number];

  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });

  /** Any colour a computed style holds. The usual way of writing one is read exactly, the rest by painting it. */
  const colourOf = (written: string): Colour => {
    const [red, green, blue, alpha = 1] = /^rgba?\(/.test(written)
      ? (written.match(/[\d.]+/g) ?? []).map(Number)
      : [];

    if (red !== undefined && green !== undefined && blue !== undefined) {
      return [red, green, blue, alpha];
    }
    if (pixel === null) return [0, 0, 0, 0];

    pixel.clearRect(0, 0, 1, 1);
    Object.assign(pixel, { fillStyle: written });
    pixel.fillRect(0, 0, 1, 1);

    const [r = 0, g = 0, b = 0, a = 0] = pixel.getImageData(0, 0, 1, 1).data;

    return [r, g, b, a / 255];
  };

  /** One colour laid over another. */
  const over = (top: Colour, under: Colour): Colour => {
    const alpha = top[3] + under[3] * (1 - top[3]);
    const mixed = (one: number, other: number): number =>
      alpha === 0 ? 0 : (one * top[3] + other * under[3] * (1 - top[3])) / alpha;

    return [mixed(top[0], under[0]), mixed(top[1], under[1]), mixed(top[2], under[2]), alpha];
  };

  const luminance = ([red, green, blue]: Colour): number => {
    const [r = 0, g = 0, b = 0] = [red, green, blue]
      .map((part) => part / 255)
      .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));

    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  const contrast = (one: Colour, other: Colour): number => {
    const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);

    return (light + 0.05) / (dark + 0.05);
  };

  const ancestry = (element: Element): readonly Element[] => [
    element,
    ...(element.parentElement === null ? [] : ancestry(element.parentElement)),
  ];

  /** What an element paints behind what is in it, topmost first, or nothing where that is no one colour. */
  const painted = (element: Element): readonly Colour[] | undefined => {
    const { backgroundColor, backgroundImage, backgroundSize, backgroundRepeat } =
      getComputedStyle(element);
    const own = colourOf(backgroundColor);

    if (backgroundImage === "none") return [own];

    const stops = [
      ...new Set(
        /^linear-gradient\((?:[^()]|\([^()]*\))*\)$/.test(backgroundImage)
          ? (backgroundImage.match(/(?:rgba?|color|oklch|oklab|lab|lch)\([^()]*\)/g) ?? [])
          : [],
      ),
    ];
    const [only] = stops;

    // One colour over the whole box. Sized or laid once, it is a line or a
    // patch, and where the text is against it is not known here.
    const fills = backgroundSize === "auto" && backgroundRepeat === "repeat";

    return only === undefined || stops.length > 1 || !fills ? undefined : [colourOf(only), own];
  };

  /**
   * The text's colour and the one behind it, as they reach the screen. An
   * element's opacity fades all that is in it at once, text and background,
   * so the walk is from the text outward, and both are carried.
   */
  const seen = (
    text: Colour,
    from: Element,
  ): Readonly<{ text: Colour; behind: Colour }> | undefined => {
    const clear: Colour = [0, 0, 0, 0];

    return [...ancestry(from), undefined].reduce<
      Readonly<{ text: Colour; behind: Colour }> | undefined
    >(
      (held, element) => {
        if (held === undefined) return held;

        // Past the root is the canvas, which is the browser's own.
        const layers = element === undefined ? [canvas] : painted(element);
        const hidden = held.behind[3] === 1;

        // A picture behind what lets nothing through is not seen, so it is
        // only one that shows which cannot be measured.
        if (layers === undefined && !hidden) return undefined;

        // The walk does not end at the first box that lets nothing through.
        // One further out may fade it, text and all, and that has been 21 to
        // 1 here on a page where it was 2.
        const opacity = element === undefined ? 1 : Number(getComputedStyle(element).opacity);
        const laid = (layers ?? []).reduce(
          (above, layer) => ({
            text: over(above.text, layer),
            behind: over(above.behind, layer),
          }),
          held,
        );
        const faded = ([r, g, b, a]: Colour): Colour => [r, g, b, a * opacity];

        return { text: faded(laid.text), behind: faded(laid.behind) };
      },
      { text, behind: clear },
    );
  };

  const canvas = colourOf("Canvas");

  const drawn = (element: Element): boolean => {
    const { width, height } = element.getBoundingClientRect();

    // One pixel is how text is kept for a screen reader and off the screen.
    return (
      width > 1 &&
      height > 1 &&
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  };

  const off = (element: Element): boolean =>
    element.closest("[disabled], [aria-disabled='true'], [inert]") !== null;

  const called = (element: Element, words: string): string =>
    `<${element.tagName.toLowerCase()}> "${words.trim().replace(/\s+/g, " ").slice(0, 60)}"`;

  const inView = [...document.body.querySelectorAll("*")].filter(drawn);

  const texts = inView.flatMap((element) => {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      const hint = element.value === "";
      const words = hint ? element.placeholder : element.value;
      const untyped =
        element instanceof HTMLInputElement &&
        ["checkbox", "radio", "range", "color", "file", "hidden"].includes(element.type);
      const { color, opacity } = getComputedStyle(element, hint ? "::placeholder" : undefined);
      const [r, g, b, a] = colourOf(color);

      return words === "" || untyped
        ? []
        : // A field's own opacity is met on the way up; a hint has one more.
          [{ element, words, colour: [r, g, b, hint ? a * Number(opacity) : a] as Colour }];
    }

    const words = [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? "")
      .join(" ");

    return words.trim() === "" || element.closest("svg") !== null
      ? []
      : [{ element, words, colour: colourOf(getComputedStyle(element).color) }];
  });

  const ratios = texts.flatMap(({ element, words, colour }) => {
    const reached = off(element) || colour[3] === 0 ? undefined : seen(colour, element);

    return reached === undefined
      ? []
      : [{ element, words, ratio: contrast(reached.text, reached.behind) }];
  });
  const faint = ratios
    .filter(({ ratio }) => ratio < least)
    .map(
      ({ element, words, ratio }) =>
        `${called(element, words)} is ${ratio.toFixed(2)} to 1 (${getComputedStyle(element).color})`,
    );

  // Wider than the screen is one thing for the page, which then slides about
  // under a thumb, and another for a box that scrolls by itself: a wide table
  // in one is how a table is put on a phone. A dialog is not such a box.
  const width = document.documentElement.clientWidth;
  const scrolls = (element: Element): boolean =>
    ancestry(element)
      .slice(1)
      .some(
        (box) =>
          box !== document.documentElement &&
          box !== document.body &&
          box.scrollWidth > box.clientWidth &&
          ["auto", "scroll"].includes(getComputedStyle(box).overflowX) &&
          box.closest("[role='dialog']") === null,
      );
  const beyond = inView
    .filter((element) => {
      const { left, right } = element.getBoundingClientRect();

      return (right > width + 1 || left < -1) && !scrolls(element);
    })
    .map((element) => {
      const { left, right } = element.getBoundingClientRect();

      return `${called(element, element.textContent ?? "")} is from ${Math.round(left)} to ${Math.round(right)} of ${width} pixels`;
    });

  return {
    faint,
    measured: ratios.length,
    off: [
      ...(document.documentElement.scrollWidth > width
        ? [
            `the page is ${document.documentElement.scrollWidth} pixels wide on a screen of ${width}`,
          ]
        : []),
      // The outermost says it. What is inside it is as far off.
      ...beyond.slice(0, 5),
    ],
  };
};

/** What a person presses, types in or picks from. */
const CONTROLS = [
  "button",
  "link",
  "textbox",
  "searchbox",
  "spinbutton",
  "combobox",
  "checkbox",
  "switch",
  "radio",
  "tab",
] as const;

/** Holds the page as it stands to all three, once it has stopped moving. */
export const looksRight = async (page: Page, where: string): Promise<void> => {
  // A dialog on its way in is half there, and half its colour. An animation
  // that never ends (a spinner) is not waited for.
  await page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((one) => Number.isFinite(one.effect?.getComputedTiming().endTime ?? 0))
        .map((one) => one.finished),
    ).then(() => undefined),
  );

  const looked = await page.evaluate(measure, LEAST);

  expect.soft(looked.off, `${where}: what runs off the screen sideways`).toEqual([]);
  expect.soft(looked.faint, `${where}: text under ${LEAST} to 1`).toEqual([]);
  // Every page here has words on it. None measured is a page whose text is
  // all over something this cannot see through, and that is not a pass.
  expect
    .soft(looked.measured, `${where}: texts whose colours could be measured`)
    .toBeGreaterThan(0);

  const nameless = await Promise.all(
    CONTROLS.map(async (role) => ({
      role,
      nameless:
        (await page.getByRole(role).count()) - (await page.getByRole(role, { name: /\S/ }).count()),
    })),
  );

  expect
    .soft(
      nameless.filter((one) => one.nameless > 0),
      `${where}: controls with no name, which a screen reader can only call "button"`,
    )
    .toEqual([]);
};

/**
 * Holds every button of a list's row to being where it can be pressed: all of
 * it in sight, with the box the table scrolls in as it is when the list is
 * opened. A wide table scrolls sideways on a phone and nothing says so, so a
 * button past the edge is one nobody knows of. `looksRight` lets it by, since
 * a box that scrolls is how a wide table is put there.
 */
export const buttonsInSight = async (row: Locator, where: string): Promise<void> => {
  const buttons = await row.getByRole("button").evaluateAll((found) =>
    found.map((button) => {
      const ancestry = (element: Element): readonly Element[] =>
        element.parentElement === null
          ? []
          : [element.parentElement, ...ancestry(element.parentElement)];
      const boxes = ancestry(button).filter(
        (box) =>
          box !== document.documentElement &&
          box !== document.body &&
          getComputedStyle(box).overflowX !== "visible",
      );

      // As it is when the list is opened, whatever was pressed since.
      boxes.forEach((box) => box.scrollTo({ left: 0, behavior: "instant" }));

      const { left, right } = button.getBoundingClientRect();
      const edges = boxes.map((box) => box.getBoundingClientRect());
      const from = Math.max(0, ...edges.map((edge) => edge.left));
      const to = Math.min(document.documentElement.clientWidth, ...edges.map((edge) => edge.right));

      return {
        name: button.getAttribute("aria-label") ?? button.textContent ?? "",
        // Half a pixel is a width that did not come out whole.
        past: left < from - 0.5 || right > to + 0.5,
        at: `from ${Math.round(left)} to ${Math.round(right)}, of ${Math.round(from)} to ${Math.round(to)} in sight`,
      };
    }),
  );

  expect(buttons.length, `${where}: buttons in a row`).toBeGreaterThan(0);
  expect
    .soft(
      buttons.filter(({ past }) => past).map(({ name, at }) => `"${name}" is ${at}`),
      `${where}: buttons of a row that are past the edge of what is in sight`,
    )
    .toEqual([]);
};

/**
 * Whether the page is as a browser draws one that has no styles: in the font a
 * text has when nothing gives it one, inside the margin a browser puts round a
 * page. Both, since an app may keep either on purpose. Black on white can be
 * read and its controls have names, so nothing above says a word about it.
 */
export const isBare = (page: Page): Promise<boolean> =>
  page.evaluate(() => {
    const { fontFamily, marginTop, marginLeft } = getComputedStyle(document.body);
    const untouched = document.createElement("span");

    // Asked of the browser and not written here: what it falls back on is its own.
    untouched.style.setProperty("all", "initial");
    document.body.append(untouched);

    const fallback = getComputedStyle(untouched).fontFamily;

    untouched.remove();

    return fontFamily === fallback && marginTop === "8px" && marginLeft === "8px";
  });

/** How light what the page is on is, from 0 (black) to 255. */
export const lightness = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const [red = 0, green = 0, blue = 0] = (
      getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) ?? []
    ).map(Number);

    return (red + green + blue) / 3;
  });
