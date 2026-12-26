// Who calls the project in this run, as far as the processes it starts have
// to be told. Here nobody is asked who they are, so there is nothing to tell
// and nothing to start beside the service and the app.

/** Something the run starts beside those two, and the line it prints once it can be asked. */
export type Started = Readonly<{
  name: string;
  command: string;
  wait: Readonly<{ stdout: RegExp }>;
}>;

/** What `"auth"` in formation.config.json has to say for this run to be the one for it. */
export const WRITTEN_FOR: string | undefined = undefined;

export const STARTED: readonly Started[] = [];

/** What the service is told, by the name of the setting. */
export const TOLD_SERVICE: Readonly<Record<string, string>> = {};

/** What builds the app and serves it is told. */
export const TOLD_APP: Readonly<Record<string, string>> = {};

export { APP as PAGES } from "./addresses";
