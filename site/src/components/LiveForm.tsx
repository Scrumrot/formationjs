import { Alert, Paper, Stack, ThemeProvider, Typography, createTheme } from "@mui/material";
import { useMemo, useState, useSyncExternalStore } from "react";
import { SignupForm } from "../generated/SignupForm";
import type { SignupData } from "../generated/SignupForm/store";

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
 * The form `formation generate` wrote from schemas/signup.json, as it is, with
 * the one thing a page has to give it: somewhere for the values to go. There
 * is no server behind this site, so they are printed back.
 */
export const LiveForm = () => {
  const mode = usePageMode();
  // The site's own accent (src/styles/theme.css), so the form sits in the page
  // it is on: ochre, lit as ember where the page is dark.
  const theme = useMemo(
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
  const [sent, setSent] = useState<SignupData | undefined>(undefined);

  return (
    <ThemeProvider theme={theme}>
      <Paper variant="outlined" sx={{ p: 3 }} className="not-content">
        <Stack spacing={3}>
          <SignupForm onSubmit={(data) => setSent(data)} submitLabel="Sign up" />
          {sent !== undefined ? (
            <Alert severity="success">
              <Typography variant="body2" sx={{ mb: 1 }}>
                The form handed these values to the page, parsed and checked against the schema:
              </Typography>
              <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                {JSON.stringify(sent, null, 2)}
              </pre>
            </Alert>
          ) : null}
        </Stack>
      </Paper>
    </ThemeProvider>
  );
};
