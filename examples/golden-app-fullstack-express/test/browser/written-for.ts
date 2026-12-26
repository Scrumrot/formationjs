import { WRITTEN_FOR } from "./callers";

/** How formation.config.json says it, for the one there is and for the one there should be. */
const said = (auth: string | undefined): string => `"auth": "${auth ?? "none"}"`;

/** Ends this process, with a sentence, where the project has come to ask who is calling some other way than this run knows. */
export const heldTo = (authentication: string | undefined): void => {
  if (authentication !== WRITTEN_FOR) {
    console.error(
      `formation.config.json says ${said(authentication)}, and this run was written for a project that says ${said(WRITTEN_FOR)}: it would find a page it does not know how to get past. A project created with --auth ${authentication ?? "none"} --tests playwright has the run for this one, in test/browser.`,
    );
    process.exit(1);
  }
};
