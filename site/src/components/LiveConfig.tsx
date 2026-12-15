import { Alert, Paper, Stack, ThemeProvider, Typography } from "@mui/material";
import { useState } from "react";
import { ConfigForm } from "../generated/ConfigForm";
import type { ConfigData } from "../generated/ConfigForm/store";
import { usePageTheme } from "./page-theme";

/**
 * The form `formation generate` wrote from the schema of its own config file
 * (public/formation.config.schema.json), as it is. What it hands the page is
 * a `formation.config.json`, so that is what the page prints: the file, ready
 * to save.
 */
export const LiveConfig = () => {
  const theme = usePageTheme();
  const [config, setConfig] = useState<ConfigData | undefined>(undefined);

  return (
    <ThemeProvider theme={theme}>
      <Paper variant="outlined" sx={{ p: 3 }} className="not-content">
        <Stack spacing={3}>
          <ConfigForm onSubmit={(data) => setConfig(data)} submitLabel="Write the config" />
          {config !== undefined ? (
            <Alert severity="success">
              <Typography variant="body2" sx={{ mb: 1 }}>
                formation.config.json, checked against the schema the form was made from:
              </Typography>
              <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                {JSON.stringify(config, null, 2)}
              </pre>
            </Alert>
          ) : null}
        </Stack>
      </Paper>
    </ThemeProvider>
  );
};
