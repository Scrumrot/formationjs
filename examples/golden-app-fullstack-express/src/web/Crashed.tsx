import { Alert, AlertTitle, Button, Container } from "@mui/material";

// What is drawn when the app itself failed: something threw while a page was
// being drawn, and nothing caught it. Not for a request that failed. A page
// says that itself, over its own list, and goes on working.

export type CrashedProps = Readonly<{
  /** Whatever was thrown, which need not be an `Error`. */
  error: unknown;
}>;

export const Crashed = ({ error }: CrashedProps) => (
  <Container component="main" sx={{ py: 3 }}>
    <Alert
      severity="error"
      action={
        <Button color="inherit" size="small" onClick={() => window.location.reload()}>
          Load it again
        </Button>
      }
    >
      <AlertTitle>The app has stopped</AlertTitle>
      Something went wrong while this page was being drawn, and it could not go on. What was saved
      before this is still saved.
      {/* Said as it was thrown: it is for whoever is asked what happened. */}
      <pre style={{ margin: "8px 0 0", whiteSpace: "pre-wrap" }}>
        {error instanceof Error ? error.message : String(error)}
      </pre>
    </Alert>
  </Container>
);
