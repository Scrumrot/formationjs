import { rustString } from "./rust.js";

/**
 * How a generated route says why it answered 500.
 *
 * The answer itself says nothing: what went wrong (storage that failed, a
 * caller who could not be identified) is the operator's to read and not the
 * client's. So it is said somewhere else, and where is the crate's to choose,
 * because each way needs something of the crate.
 *
 * - `stderr`: a line on standard error (`eprintln!`). It needs nothing, and
 *   is what is written when nobody chose, so a module generated on its own
 *   compiles in any crate and what it has to say is always said.
 * - `tracing`: an event of the `tracing` crate at the error level, so that it
 *   comes out in whatever shape the program's subscriber writes (a line of
 *   JSON, say). It needs two things of the crate, and the generator can see
 *   neither: `tracing` among its dependencies, without which the module does
 *   not compile, and a subscriber set up when the program starts, without
 *   which the event is said to nobody. That is why it is asked for and never
 *   assumed: a crate that was written before this choice existed has neither,
 *   and regenerated with events it would stop compiling, or compile again
 *   once the dependency was added and from then on answer 500 in silence.
 */
export const AXUM_LOGS = ["stderr", "tracing"] as const;

export type AxumLogs = (typeof AXUM_LOGS)[number];

/** What is written when nobody chose. */
export const DEFAULT_AXUM_LOGS: AxumLogs = "stderr";

/** Whether a name is one of the ways: what a flag or a config key is held to. */
export const isAxumLogs = (value: string): value is AxumLogs =>
  AXUM_LOGS.some((known) => known === value);

/** The macro each way is said with. Both take what `format!` takes. */
const MACROS: Readonly<Record<AxumLogs, string>> = {
  stderr: "eprintln!",
  tracing: "tracing::error!",
};

/** The statement that says it: `text` is a format string, read as `format!` reads one. */
export const sayFailed = (logs: AxumLogs, text: string): string =>
  `${MACROS[logs]}(${rustString(text)});`;
