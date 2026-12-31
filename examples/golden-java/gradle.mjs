// Runs this project's own Gradle, which is a different file on Windows, with
// the arguments given. The wrapper downloads Gradle the first time, checked
// against the hash in gradle/wrapper/gradle-wrapper.properties.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const windows = process.platform === "win32";
const run = spawnSync(
  windows ? "cmd.exe" : "./gradlew",
  [...(windows ? ["/c", ".\\gradlew.bat"] : []), "--console=plain", ...process.argv.slice(2)],
  { cwd: fileURLToPath(new URL(".", import.meta.url)), stdio: "inherit" },
);

process.exitCode = run.status ?? 1;
