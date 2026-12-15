import type { Theme } from "@mui/material";
import { createTheme } from "@mui/material";
import { useMemo, useSyncExternalStore } from "react";

type Mode = "light" | "dark";

// Starlight says which theme the reader chose on the <html> element, and
// changes it there when they flip the switch. The form is MUI's, which knows
// nothing of that, so it is told: a light form on a dark page is the first
// thing anybody would see.
const modeOfPage = (): Mode =>
  document.documentElement.dataset["theme"] === "dark" ? "dark" : "light";

const watchPage = (changed: () => void): (() => void) => {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
};

const usePageMode = (): Mode => useSyncExternalStore(watchPage, modeOfPage, () => "light");

/**
 * MUI's theme for a form drawn in a page of this site, in the mode the reader
 * chose. One hook for every live form, so that two of them cannot come to
 * stand on two surfaces.
 */
export const usePageTheme = (): Theme => {
  const mode = usePageMode();
  // The site's own accent (src/styles/theme.css), so the form sits in the page
  // it is on: ochre, lit as ember where the page is dark.

  return useMemo(
    () =>
      createTheme({
        palette: {
          mode,
          primary: { main: mode === "dark" ? "#f0763a" : "#b4441a" },
          // MUI's own dark surface is a neutral near-black, which on a page
          // of basalt is a hole in it. The form stands on the page's own
          // raised surface in the dark, and on white in the light.
          background: { paper: mode === "dark" ? "#262019" : "#ffffff" },
        },
        shape: { borderRadius: 6 },
      }),
    [mode],
  );
};
