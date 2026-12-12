// Writes the forms the site shows, with the released formation.
//
// Nothing under src/generated is committed. The build runs this first, so a
// form on the site is what `formation generate` writes today from the schema
// printed beside it, and cannot drift from either. The tool is the one npm
// has (package.json names it), not the checkout this folder sits in: the site
// is for somebody who installs formation, and shows what they would get.
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(site, "node_modules", "@formationjs", "cli", "dist", "bin.js");
const out = join(site, "src", "generated");

// Each form the site shows: the schema it is made from and the stack it is
// made for. src/content/docs/see-it-work.mdx prints the same command.
// The second is formation's own: the schema of formation.config.json, as the
// CLI publishes it (public/ holds the copy this site serves). It is named,
// since a form called after its title would be FormationConfigJsonForm.
const FORMS = [
  { schema: "schemas/signup.json", state: "zustand", ui: "mui", more: [] },
  {
    schema: "public/formation.config.schema.json",
    state: "zustand",
    ui: "mui",
    more: ["--name", "Config"],
  },
];

rmSync(out, { recursive: true, force: true });

const failed = FORMS.map(({ schema, state, ui, more }) =>
  spawnSync(
    process.execPath,
    [cli, "generate", schema, "--state", state, "--ui", ui, ...more, "--out", "src/generated"],
    { cwd: site, stdio: "inherit" },
  ),
).filter((run) => run.status !== 0);

// A form that was not written is a page that does not build, so say so here,
// where the reason is on the screen, and not three steps later.
if (failed.length > 0) {
  console.error(`formation generate failed for ${failed.length} of ${FORMS.length} forms.`);
  process.exit(1);
}
