import { describe, expect, it } from "vitest";

import { MUI_THEME_EXPORT, emitMuiTheme } from "./theme.js";

// A project's theme tokens, written as a Material UI theme.
//
// What is asserted here is the text: which option of `createTheme` each
// token becomes, and that a token left out writes nothing. That the module
// compiles against MUI is shown where MUI is installed (the app examples,
// whose entry imports it), and not here, where it is not.

/** The one expression the module exports: what `createTheme` is handed. */
const options = (tokens: Parameters<typeof emitMuiTheme>[0]): string => {
  const source = emitMuiTheme(tokens);
  const start = "export const theme = createTheme(";
  const from = source.indexOf(start);

  expect(from).toBeGreaterThan(-1);
  expect(source.endsWith(");\n")).toBe(true);
  return source.slice(from + start.length, -");\n".length);
};

describe("a theme for Material UI", () => {
  it("is one module that imports createTheme and exports the theme by one name", () => {
    const source = emitMuiTheme({ mode: "light" });

    expect(MUI_THEME_EXPORT).toBe("theme");
    expect(source.startsWith('import { createTheme } from "@mui/material";\n')).toBe(true);
    expect(source.match(/^export /gm)).toEqual(["export "]);
    expect(source.match(/^import /gm)).toEqual(["import "]);
    // It says where it came from, since the answer to "how do I change this"
    // is a different file.
    expect(source).toContain('"theme" under "web" in formation.config.json');
  });

  it("writes nothing for a token left out: no tokens is MUI's own theme", () => {
    expect(options({})).toBe("{  }");
    expect(options({ density: "comfortable" })).toBe("{  }");
  });

  it("writes light and dark as the palette's mode, with the colours beside it", () => {
    expect(options({ mode: "light" })).toBe('{ palette: { mode: "light" } }');
    // A colour that already reads on a dark page is written as it was asked for.
    expect(options({ mode: "dark", primary: "#90CAF9" })).toBe(
      '{ palette: { mode: "dark", primary: { main: "#90CAF9" } } }',
    );
    expect(options({ primary: "#0b5fff", secondary: "#7a2e8e" })).toBe(
      '{ palette: { primary: { main: "#0b5fff" }, secondary: { main: "#7a2e8e" } } }',
    );
  });

  it("writes system as both schemes, for the provider to choose between by what the system asks", () => {
    expect(options({ mode: "system" })).toBe("{ colorSchemes: { light: true, dark: true } }");
    expect(options({ mode: "system", primary: "#0b5fff" })).toBe(
      '{ colorSchemes: { light: { palette: { primary: { main: "#0b5fff" } } }, dark: { palette: { primary: { main: "#79a7ff" } } } } }',
    );
    // And no mode of its own, which would pin the one the system is to pick.
    expect(options({ mode: "system", primary: "#0b5fff" })).not.toContain("mode:");
  });

  it("writes a corner, a font and compact as the options MUI has for each", () => {
    expect(options({ radius: 0 })).toBe("{ shape: { borderRadius: 0 } }");
    expect(options({ radius: 12 })).toBe("{ shape: { borderRadius: 12 } }");
    expect(options({ font: "Inter, system-ui, sans-serif" })).toBe(
      '{ typography: { fontFamily: "Inter, system-ui, sans-serif" } }',
    );

    const compact = options({ density: "compact" });

    expect(compact).toContain("spacing: 6");
    // Every control a generated page draws that has a smaller size.
    ["MuiAutocomplete", "MuiButton", "MuiSwitch", "MuiTable", "MuiTextField"].forEach((name) =>
      expect(compact).toContain(`${name}: { defaultProps: { size: "small" } }`),
    );
    expect(compact).toContain('MuiToolbar: { defaultProps: { variant: "dense" } }');
  });

  it("writes a font with quotes in it as text, whichever quotes they are", () => {
    // What the config's reader allows: a family's name quoted either way.
    expect(options({ font: '"Segoe UI", sans-serif' })).toBe(
      `{ typography: { fontFamily: ${JSON.stringify('"Segoe UI", sans-serif')} } }`,
    );
    expect(options({ font: "'Noto Sans', sans-serif" })).toBe(
      `{ typography: { fontFamily: "'Noto Sans', sans-serif" } }`,
    );
  });

  // Seen in a browser, and in no test until then: a brand's deep green as the
  // colour of every text button on a dark page, at three to one.
  describe("on a dark page", () => {
    // The measure, written out again here and not borrowed from what is
    // under test: WCAG 2's relative luminance and contrast ratio.
    const luminance = (hex: string): number => {
      const [red, green, blue] = [1, 3, 5].map((at) => {
        const share = parseInt(hex.slice(at, at + 2), 16) / 255;

        return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];

      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const onDialog = (hex: string): number =>
      (luminance(hex) + 0.05) / (luminance("#393939") + 0.05);
    const mains = (source: string): readonly string[] =>
      [...source.matchAll(/main: "(#[0-9a-f]{6})"/g)].map(([, hex]) => hex ?? "");

    it.each(["#0b6e4f", "#0b5fff", "#7a2e8e", "#c2410c", "#000000", "#1a1a2e"])(
      "writes %s as a lighter one that text can be read in",
      (asked) => {
        const [written] = mains(emitMuiTheme({ mode: "dark", primary: asked }));

        expect(written).toBeDefined();
        expect(written).not.toBe(asked);
        expect(onDialog(written ?? "")).toBeGreaterThanOrEqual(4.5);
        // And it was changed because it had to be: as asked for, it did not read.
        expect(onDialog(asked)).toBeLessThan(4.5);
      },
    );

    it("leaves the light scheme the colour that was asked for", () => {
      expect(mains(emitMuiTheme({ mode: "system", primary: "#0b6e4f" }))).toEqual([
        "#0b6e4f",
        "#79af9e",
      ]);
      expect(emitMuiTheme({ mode: "light", primary: "#0b6e4f" })).toContain('main: "#0b6e4f"');
      expect(emitMuiTheme({ primary: "#0b6e4f" })).toContain('main: "#0b6e4f"');
    });

    it("says in the module that it did, and only where there is a dark page", () => {
      expect(emitMuiTheme({ mode: "system" })).toContain("On a dark page");
      expect(emitMuiTheme({ mode: "dark" })).toContain("On a dark page");
      expect(emitMuiTheme({ mode: "light" })).not.toContain("On a dark page");
      expect(emitMuiTheme({})).not.toContain("On a dark page");
    });

    it("reads a colour written in three digits", () => {
      expect(mains(emitMuiTheme({ mode: "dark", primary: "#063" }))).toEqual(
        mains(emitMuiTheme({ mode: "dark", primary: "#006633" })),
      );
    });
  });

  it("writes every token together, each in its own option", () => {
    expect(
      options({
        mode: "dark",
        primary: "#0b5fff",
        secondary: "#7a2e8e",
        radius: 10,
        density: "comfortable",
        font: "Georgia, serif",
      }),
    ).toBe(
      '{ palette: { mode: "dark", primary: { main: "#79a7ff" }, secondary: { main: "#bd97c7" } }, shape: { borderRadius: 10 }, typography: { fontFamily: "Georgia, serif" } }',
    );
  });
});
