// Where an agent finds the service and the provider, and whom it writes to.
// Each has an answer for `npm run dev` with nothing set.

export type AgentSettings = Readonly<{
  /** The service itself and not the web app's `/api`: an agent has no browser. */
  api: string;
  issuer: string;
  /** Who is asked: the name they sign in by. */
  person: string;
}>;

export const settingsFrom = (env: Readonly<Record<string, string | undefined>>): AgentSettings => ({
  api: env["API_URL"] ?? `http://localhost:${env["PORT"] ?? 3000}`,
  issuer: env["OIDC_ISSUER"] ?? `http://localhost:${env["IDENTITY_PORT"] ?? 9090}`,
  // The name the development sign-in page is already filled in with.
  person: env["PERSON"] ?? "developer",
});
