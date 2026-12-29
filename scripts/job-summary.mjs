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

/**
 * What failed, with the end of what was said about it: the end is where a
 * command that ran too long, or a build that broke, says so.
 */
export const failureNoted = (step, words, page) => {
  const said = String(words);
  const kept = said.length > MOST ? `(the last ${MOST} characters)\n${said.slice(-MOST)}` : said;

  // Four backticks: what a command printed may hold three.
  summarised(`\n**FAILED** ${step}\n\n\`\`\`\`text\n${kept}\n\`\`\`\`\n`, page);
};
