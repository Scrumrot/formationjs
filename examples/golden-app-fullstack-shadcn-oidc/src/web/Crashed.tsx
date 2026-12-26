import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

// What is drawn when the app itself failed: something threw while a page was
// being drawn, and nothing caught it. Not for a request that failed. A page
// says that itself, over its own list, and goes on working.

export type CrashedProps = Readonly<{
  /** Whatever was thrown, which need not be an `Error`. */
  error: unknown;
}>;

export const Crashed = ({ error }: CrashedProps) => (
  <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>The app has stopped</AlertTitle>
      <AlertDescription>
        <p>
          Something went wrong while this page was being drawn, and it could not go on. What was
          saved before this is still saved.
        </p>
        {/* Said as it was thrown: it is for whoever is asked what happened. */}
        <pre className="font-mono whitespace-pre-wrap">
          {error instanceof Error ? error.message : String(error)}
        </pre>
        <Button
          variant="outline"
          size="sm"
          className="mt-2 text-foreground"
          onClick={() => window.location.reload()}
        >
          Load it again
        </Button>
      </AlertDescription>
    </Alert>
  </main>
);
