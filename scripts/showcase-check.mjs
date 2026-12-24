// Holds the showcase app to the formation in this checkout:
// `pnpm showcase:check`, after `pnpm build`.
//
// Unlike the projects in examples/, this one is never created again. It was
// created once and has hand-written files beside the generated ones, so what
// is asked is that a sync has nothing to write, and that both halves still
// compile, pass their tests and build.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("../showcase/bellpull/", import.meta.url));
const cli = fileURLToPath(new URL("../packages/cli/dist/bin.js", import.meta.url));

const fail = (said) => {
  console.error(said);
  process.exit(1);
};

/** Whether a sync would leave every file as it is. Looked at and not written, so a failed check leaves the tree alone. */
const synced = () => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [cli, "sync", "--dry-run", "--json"],
    { cwd: project, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );

  if (status !== 0) fail(`Sync refused the showcase.\n${stdout}${stderr}`);

  const { files } = JSON.parse(stdout);
  const stale = files.filter((file) => file.status !== "unchanged");

  if (stale.length > 0) {
    fail(
      [
        "The showcase is not what formation writes today:",
        ...stale.map((file) => `  ${file.path} (${file.status})`),
        "In showcase/bellpull, run `npm run sync`, and commit what it writes.",
      ].join("\n"),
    );
  }

  console.log(`Sync has nothing to write: ${files.length} files are as formation writes them.`);
};

// The names are from this list and nowhere else, so they are safe in a shell,
// which `npm` needs on Windows.
const ran = (script) => {
  console.log(`\n${script}`);

  const { status } = spawnSync(`npm run --silent ${script}`, {
    cwd: project,
    stdio: "inherit",
    shell: true,
  });

  if (status !== 0) fail(`The showcase's ${script} failed.`);
};

synced();
["typecheck", "test", "build"].forEach(ran);
