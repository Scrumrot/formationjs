import { Alert, Paper, Stack, ThemeProvider, Typography } from "@mui/material";
import { useState } from "react";
import { SignupForm } from "../generated/SignupForm";
import type { SignupData } from "../generated/SignupForm/store";
import { usePageTheme } from "./page-theme";

/**
 * The form `formation generate` wrote from schemas/signup.json, as it is, with
 * the one thing a page has to give it: somewhere for the values to go. There
 * is no server behind this site, so they are printed back.
 */
export const LiveForm = () => {
  const theme = usePageTheme();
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
