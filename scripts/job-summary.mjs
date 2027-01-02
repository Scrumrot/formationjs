// A second record of a journey, for when its log is lost.
//
// A journey prints each step as it passes and says what failed. On CI that is
// the job's log, and twice a Rust clean-room job that hung left none: the job
// ran to its end, and the log was not there to read (`BlobNotFound`). What
// was running was never known.
//
// A workflow also gives a job a summary page: a file named by
// GITHUB_STEP_SUMMARY, kept apart from the log and shown on the run's own
// page. So each step is written there as it begins, and how it ended after
// it. A journey that is stopped from outside leaves a last line with no end
// to it, which names the step that never finished.
//
// Anywhere else there is no such file and nothing is written.
//
// A third record, since the page has been lost with the log (five Rust
// clean-room jobs in five days, each ended by its own step with exit code 1
// and nothing else to read): a failure is also printed as a workflow command,
// `::error`, which the runner reads off the output as it comes and keeps with
// the job as an annotation. One the runner made itself ("Process completed
// with exit code 1") was still there each time. With it goes how full the disk
// is, which is the first thing to rule out where a runner could write neither
// a log nor a page.

import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

/** The most of a failure's own words that is kept: a page takes a mebibyte, and a build can print more. */
const MOST = 20_000;

/**
 * Adds to the job's summary page, where there is one. Best effort: a page
 * that cannot be written is not what failed, and must not become it.
 */
export const summarised = (text, page = process.env.GITHUB_STEP_SUMMARY) => {
  if (page === undefined || page === "") return;

  try {
    appendFileSync(page, text);
  } catch {
    // Said nowhere: the log has everything this would have had.
  }
};

/** A step that has begun, as the start of a line that `stepEnded` finishes. */
export const stepBegun = (title, page) => summarised(`- ${title}`, page);

/** How the step begun last ended: `ok (1.2s)`, `skipped`, `FAILED`. */
export const stepEnded = (how, page) => summarised(`: ${how}\n`, page);

/** The most of a failure that an annotation holds, before it is written for one line. */
const MOST_ANNOTATED = 1_000;

/** Text as a workflow command carries it: the runner reads these three back. */
const inCommand = (text) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/** The same for a property of a command, which a colon or a comma would end. */
const inProperty = (text) => inCommand(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

/**
 * A failure as the one line a runner keeps as an annotation of the job: the
 * step, how full the disk is where that is known, and the end of what was
 * said, which is where a failure says why.
 */
export const annotationOf = (step, words, disk) =>
  `::error title=${inProperty(`FAILED ${step}`)}::${inCommand(
    `${disk === "" ? "" : `Disk: ${disk}\n`}${String(words).slice(-MOST_ANNOTATED)}`,
  )}`;

/**
 * How full the disk is, as `df` says it in one line, or nothing where there
 * is no `df` or it does not answer. Best effort, as the page is.
 */
const diskLeft = () => {
  const { status, stdout } = spawnSync("df", ["-h", "/"], {
    encoding: "utf8",
    timeout: 5_000,
    killSignal: "SIGKILL",
  });

  return status === 0 ? (stdout.trim().split("\n").at(-1) ?? "").replace(/\s+/g, " ") : "";
};

/**
 * What failed, with the end of what was said about it: the end is where a
 * command that ran too long, or a build that broke, says so. On a runner it
 * is an annotation of the job as well, which a test of this says it is not:
 * run on a runner, it would annotate its own job with failures that were none.
 */
export const failureNoted = (
  step,
  words,
  page,
  onRunner = process.env.GITHUB_ACTIONS === "true",
) => {
  const said = String(words);
  const kept = said.length > MOST ? `(the last ${MOST} characters)\n${said.slice(-MOST)}` : said;

  // Four backticks: what a command printed may hold three.
  summarised(`\n**FAILED** ${step}\n\n\`\`\`\`text\n${kept}\n\`\`\`\`\n`, page);

  if (onRunner) console.log(annotationOf(step, said, diskLeft()));
};
