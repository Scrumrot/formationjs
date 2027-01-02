// Everything CI holds a change to that can be run on one machine, in one
// command, by one run at a time.
//
// The suites were run by hand, one `pnpm` line after another, and nothing
// stopped two runs from sharing a checkout. Two did: a run that had been
// stopped left its children going, a second was started beside it, and both
// regenerated the same example projects. Six tests failed with a formatter
// that "could not start", which read as a fault in the change and was two
// runs taking each other's files. So this holds a lock for as long as it
// runs, and names what a refused run has to wait for.
//
//   pnpm verify                          every step below
//   pnpm verify --only golden:server     one step (repeat --only for more)
//   pnpm verify --no-rust                all but the three steps that need cargo
//   pnpm verify --force                  take the lock from a run known to be gone
//
// `golden:java`, `golden:app:java` and `golden:supergraph` need a JDK, 17 or newer. Where there is
// none they are left out, and the run says so at its start and again beside
// each step at its end.
//
// `GOLDEN_DATABASE_URL` is passed on as it is. Without it the suites that
// have a Postgres half skip that half, and this says so; on CI it is always
// set. The clean-room suites are CI's alone: each builds images and takes as
// long as everything here together.
//
// One thing CI asks cannot be asked here in the same words. CI regenerates
// the examples and fails where they differ from the commit. Here the change
// is usually not committed yet, so what differs is listed at the end, as
// what has to be committed for CI to pass, and is not counted a failure.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));

// The build first, and then as CI's jobs have them. CI checks the formatting
// before it builds, since that fails soonest. Here the build leads because
// every step after the formatting check runs the built CLI, and a build that
// fails makes each of them fail for a reason that is not its own.
//
// `check:images` is the one step here that CI holds no pull request to: CI
// asks it once a week (.github/workflows/ci.yml says why). It is asked here
// as `check:advisories` is, which needs the network in the same way and can
// fail in the same way with no change in the checkout: before a push there
// is somebody to read the answer, and to decide whether the mend belongs to
// this change or to one of its own.
//
// `typecheck:tests` is before the tests it reads, as CI has it: it takes
// seconds where they take minutes, and neither the build nor vitest reads a
// test's types (tsconfig.tests.json says what went unseen for that).
const STEPS = [
  "build",
  "format:check",
  "typecheck:tests",
  "test",
  "check:packages",
  "check:advisories",
  "check:images",
  "golden:forms",
  "golden:server",
  "golden:app",
  "showcase:check",
];

/** The steps that compile Rust, which `--no-rust` leaves out for a machine with no cargo. */
const RUST_STEPS = ["golden:app:rust", "golden:rust", "golden:supergraph"];

/**
 * The steps that compile Java, which need a JDK of this release or a newer one.
 * In this order: the second builds offline, from what the first fetched. The third
 * compiles Rust too and is in both lists: it puts a service in each language behind
 * one gateway.
 */
const JAVA_STEPS = ["golden:java", "golden:app:java", "golden:supergraph"];
const OLDEST_JAVA = 17;

// What each step writes that is committed: the paths CI's "are up to date"
// checks name, by the step that regenerates them. A step that is not here
// writes nothing that is kept: `showcase:check` looks at what a sync would
// write and does not write it, so there it is a failure and not a listing.
const GENERATED = {
  "golden:forms": ["examples/golden/src/generated"],
  "golden:server": [
    "examples/golden-api/src/generated",
    "examples/golden-api/src/express",
    "examples/golden-api/src/fastify",
    "examples/golden-api/followed",
    "examples/golden-api/guarded",
    "examples/golden-api/joined",
  ],
  "golden:app": [
    "examples/golden-app",
    "examples/golden-app-express",
    "examples/golden-app-fastify",
    "examples/golden-app-oidc",
    "examples/golden-app-fullstack",
    "examples/golden-app-fullstack-shadcn",
    "examples/golden-app-fullstack-oidc",
    "examples/golden-app-fullstack-client-certificate",
    "examples/golden-app-fullstack-shadcn-oidc",
    "examples/golden-app-fullstack-express",
    "examples/golden-app-fullstack-fastify",
  ],
  "golden:app:rust": [
    "examples/golden-app-axum",
    "examples/golden-app-axum-client-certificate",
    "examples/golden-app-axum-oidc",
    "examples/golden-app-axum-fullstack",
    "examples/golden-app-axum-fullstack-oidc",
    "examples/golden-app-axum-fullstack-client-certificate",
    "examples/golden-app-axum-single",
    "examples/golden-app-axum-single-oidc",
    "examples/golden-app-axum-single-client-certificate",
  ],
  "golden:rust": [
    "examples/golden-rust/src",
    "examples/golden-rust/linked",
    "examples/golden-rust/followed",
    "examples/golden-rust/guarded",
    "examples/golden-rust/joined",
    "examples/golden-rust/typescript",
    "examples/golden-rust/web",
    // Written by that example's generate and kept in the forms example,
    // where there is a React to typecheck it with.
    "examples/golden/src/generated/zustand-mui9-axum",
    "examples/golden-rust/Cargo.lock",
  ],
  // Hand-written files among them, as CI compares it: the whole folder.
  "golden:java": ["examples/golden-java"],
  "golden:app:java": [
    "examples/golden-app-spring",
    "examples/golden-app-spring-client-certificate",
    "examples/golden-app-spring-oidc",
  ],
};

// Under node_modules, which every checkout has and git never sees, so that a
// worktree has a lock of its own and nothing is left to commit by mistake.
const LOCK = join(root, "node_modules", ".formation-verify.lock");

// ---- The command line -------------------------------------------------------------

/**
 * What was asked for. A flag this does not have is refused by `parseArgs`,
 * and that matters more than it looks: read loosely, `--only=golden:server`
 * was no flag at all and ran everything, and a misspelt `--no-rust` ran the
 * steps it was meant to leave out and failed on them.
 *
 * The steps come out in the order above whatever order they were asked for
 * in, and once each: a build named last would otherwise run after the steps
 * that need what it builds.
 */
const asked = () => {
  const { values } = parseArgs({
    options: {
      only: { type: "string", multiple: true },
      "no-rust": { type: "boolean" },
      force: { type: "boolean" },
    },
  });
  const known = [...new Set([...STEPS, ...RUST_STEPS, ...JAVA_STEPS])];
  const only = values.only ?? [];
  const unknown = only.filter((step) => !known.includes(step));

  // Operator error at the process boundary: nothing has run, and there is
  // nothing to report but the mistake. It is also what keeps a step's name
  // safe to hand to a shell below: only a name from the list gets that far.
  if (unknown.length > 0) {
    throw new Error(
      `No step is called ${unknown.map((step) => `"${step}"`).join(" or ")}. The steps: ${known.join(", ")}.`,
    );
  }

  const steps = known
    .filter((step) => only.length === 0 || only.includes(step))
    .filter((step) => values["no-rust"] !== true || !RUST_STEPS.includes(step));

  if (steps.length === 0) {
    throw new Error("--no-rust leaves out every step --only named, so there is nothing to run.");
  }

  return { steps, force: values.force === true };
};

// ---- Which processes are there ----------------------------------------------------

// A process's number is handed out again once it is gone, and on Windows
// soon. So nothing here asks whether a number is in use. It asks whether the
// process with that number began no later than the moment the lock wrote the
// number down, which only the process that was written down can have.
// The clocks are read by different programs, one of them to the second.
//
// Anywhere but Windows the allowance is minutes. `ps` works out when a
// process began from when the machine started, and on a machine that has
// been up for weeks, or asleep, that reading wanders by more than seconds:
// held to two of them, a run still going read as a later program with its
// number, and its lock was taken. Numbers there are handed out in turn, so
// one given again within minutes, to a program still running, is the rarer
// mistake, and it errs to refusing.
const SLACK = process.platform === "win32" ? 2000 : 5 * 60 * 1000;

// One line a process: its number, its parent's, its group's, and when it
// began. A process the system will not date is one of its own and is left
// out. Windows has no groups, and says 0.
const WINDOWS_LISTING =
  "Get-CimInstance Win32_Process | Where-Object { $_.CreationDate } | ForEach-Object { '{0} {1} 0 {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToUniversalTime().ToString('o') }";

/**
 * Every process on the machine, or undefined where the machine will not say.
 * Not being told is not the same as there being none, and is kept apart: a
 * lock is not taken from a run nobody could look for.
 */
const processes = () => {
  const listed =
    process.platform === "win32"
      ? spawnSync("powershell", ["-NoProfile", "-Command", WINDOWS_LISTING], { encoding: "utf8" })
      : // A column at a time: after `=` the rest of an argument is that
        // column's heading, commas and all, to every ps but Linux's.
        spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "pgid=", "-o", "lstart="], {
          encoding: "utf8",
          // The date in English, whatever the machine speaks, since it is parsed.
          env: { ...process.env, LC_ALL: "C" },
        });

  if (listed.error !== undefined || listed.status !== 0) return undefined;

  const rows = listed.stdout
    .split(/\r?\n/)
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line))
    .flatMap((match) =>
      match === null
        ? []
        : [
            {
              pid: Number(match[1]),
              parent: Number(match[2]),
              group: Number(match[3]),
              began: Date.parse(match[4]),
            },
          ],
    )
    .filter((row) => !Number.isNaN(row.began));

  // A listing with nothing in it is a listing that went wrong: this process
  // is on the machine, at the least.
  return rows.length === 0 ? undefined : rows;
};

/** The process a lock wrote down, if it is still there: that number, begun by then. */
const recorded = (rows, pid, at) =>
  rows.find((row) => row.pid === pid && row.began <= Date.parse(at ?? "") + SLACK);

/**
 * What a step started that is still going, the step itself aside.
 *
 * This is the case the lock exists for. Killed on Windows, a run takes the
 * shell it started with it, and what that shell started (`pnpm`, and the tool
 * `pnpm` ran) goes on with nobody above it: tried, the lock's two processes
 * were gone and prettier was still at work in the checkout. So the processes
 * are followed down from the step's by their parents, which Windows keeps on
 * record after a parent is gone. A child is one that began no earlier than
 * its parent, and where the parent's number has since been given to another
 * program, before that program did: its own children are not ours.
 *
 * Not seen: a process whose parent is gone and was not the step's own, since
 * nothing then joins it to the run. It takes killing the run and, apart from
 * it, the `pnpm` between it and its tool.
 *
 * Seen that is not there: where the step's number went to a program that
 * started another and ended, that other reads as the step's for as long as
 * it runs, and the lock is refused. It is named in the refusal, and `--force`
 * is for it.
 *
 * Elsewhere a child forgets a parent that dies, and the step is started as
 * the leader of a group instead: whatever is in that group is the step's,
 * unless the group's number has since gone to a program that began later.
 */
const leftBy = (rows, holder) => {
  const since = Date.parse(holder.stepStarted ?? "");

  if (typeof holder.stepPid !== "number" || Number.isNaN(since)) return [];

  const step = recorded(rows, holder.stepPid, holder.stepStarted);
  const usurper = rows.find((row) => row.pid === holder.stepPid && row !== step);

  if (process.platform !== "win32") {
    return usurper !== undefined
      ? []
      : rows.filter((row) => row.group === holder.stepPid && row !== step);
  }

  // The step as it was, standing in for it where it is gone, so that what it
  // started can still be told by when that began.
  const top = step ?? { pid: holder.stepPid, began: since - SLACK };
  // The step's own children began before a program that has its number
  // now. Only they are held to that: what one of them started later is
  // still the run's, however long after the number changed hands.
  const before = usurper === undefined ? Infinity : usurper.began;
  const startedBy = (parent, row) =>
    row.parent === parent.pid &&
    row.began >= parent.began - SLACK &&
    (parent !== top || row.began < before);
  const under = (parents) => {
    const next = rows.filter(
      (row) =>
        row !== usurper &&
        !parents.includes(row) &&
        parents.some((parent) => startedBy(parent, row)),
    );

    return next.length === 0 ? parents : under([...parents, ...next]);
  };

  return under([top]).filter((row) => row !== top);
};

// ---- The lock ---------------------------------------------------------------------
//
// Three files, each written in a way that cannot be half done or shared:
//
//   the lock      made once, by creating a file that must not exist, and never
//                 written again. It says whose it is.
//   the step      which step that run is on, in a file of the run's own, put
//                 in place by a rename. The lock is not rewritten for it: a
//                 lock rewritten at every step is, for a moment at every
//                 step, an empty file, and a run killed in that moment left
//                 one behind that nobody could read or take.
//   the hold      had for an instant by whoever removes a lock, so that a lock
//                 is looked at and removed with nothing changing in between.
//
// The lock was once taken over by renaming it aside, reading it there, and
// putting it back if it was not the one judged gone. That moved a running
// run's lock out of its place for a moment, and a third run starting in that
// moment claimed the checkout beside it. A lock in use now stays where it is.

/** Where a run writes down the step it is on. Named for the run, so that no other run's is written over. */
const stepFile = (pid) => `${LOCK}.${pid}.step`;

const HOLD = `${LOCK}.taking`;

// A hold is had for as long as it takes to read one file and remove another.
// One this old was left by a run killed while it had it.
const ABANDONED = 10000;

const written = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** How long ago a file was written, or undefined where there is none. */
const ageOf = (file) => {
  try {
    return Date.now() - statSync(file).mtimeMs;
  } catch {
    return undefined;
  }
};

/** Wait where it stands. Nothing else of this run is going on that the wait could hold up. */
const pause = (milliseconds) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
};

/**
 * Make the lock, if there is none. Creating a file that must not exist is the
 * one step of this that cannot be shared: of two runs that try at once, one
 * is refused.
 */
const claim = (owner) => {
  try {
    writeFileSync(LOCK, written(owner), { flag: "wx" });

    return true;
  } catch (cause) {
    if (cause.code === "EEXIST") return false;

    // Operator error: a checkout nothing was installed in, where no step
    // could run either.
    if (cause.code === "ENOENT") {
      throw new Error(
        `There is no node_modules in ${root}, where the lock is kept and the steps' tools are. Run pnpm install first.`,
      );
    }

    throw cause;
  }
};

/** A lock or step file as it reads: the run it names, nothing there, or something that names none. */
const read = (file) => {
  try {
    const holder = JSON.parse(readFileSync(file, "utf8"));

    return typeof holder === "object" && holder !== null && typeof holder.pid === "number"
      ? { kind: "held", holder }
      : { kind: "unreadable" };
  } catch (cause) {
    return cause.code === "ENOENT" ? { kind: "absent" } : { kind: "unreadable" };
  }
};

const sameRun = (one, other) => one.pid === other.pid && one.started === other.started;

/**
 * Do this with the hold had, so that no other run removes a lock meanwhile.
 * Undefined where the hold could not be had in a second, which is a thousand
 * times as long as it is ever had for.
 *
 * Not closed: a hold left by a run killed in the instant it had it is removed
 * once it is old, and two runs that find it old at once can each remove what
 * they found, the second removing the first's new one. It takes that kill and
 * then that race.
 */
const alone = (act, tries = 40) => {
  try {
    writeFileSync(HOLD, `${process.pid}\n`, { flag: "wx" });
  } catch (cause) {
    if (cause.code !== "EEXIST") throw cause;

    if (tries === 0) return undefined;

    if ((ageOf(HOLD) ?? 0) > ABANDONED) {
      rmSync(HOLD, { force: true });
    } else {
      pause(25);
    }

    return alone(act, tries - 1);
  }

  try {
    return act();
  } finally {
    rmSync(HOLD, { force: true });
  }
};

/**
 * Take the lock from the run that was judged gone, and from no other.
 *
 * Two runs that find the same abandoned lock both judge it gone. With the
 * hold had, the lock is read again: if it is no longer the one that was
 * judged, a quicker run has taken that one's place, and its lock is left
 * exactly where it is. With no `judged`, whatever is there is taken, which is
 * what `--force` asks for.
 */
const takeOver = (owner, judged) =>
  alone(() => {
    const now = read(LOCK);
    const asJudged =
      judged === undefined ||
      (now.kind === judged.kind &&
        (now.kind !== "held" || judged.kind !== "held" || sameRun(now.holder, judged.holder)));

    // Let go since it was judged: there is nothing to take, only to make.
    if (now.kind !== "absent" && !asJudged) return "changed";

    rmSync(LOCK, { force: true });

    if (now.kind === "held") rmSync(stepFile(now.holder.pid), { force: true });

    // A run starting at this moment may make its lock first. Then it has it.
    return claim(owner) ? "taken" : "changed";
  }) ?? "busy";

/** What a lock that could not be taken over is waiting for, by why it could not. */
const NOT_TAKEN = {
  changed: "a run that took the lock just now",
  busy: `a run that is removing a lock at this moment. If none is, one was killed while it was, and this clears ${ABANDONED / 1000} seconds after`,
};

/** A lock's run, with the step it wrote down beside the lock, if that step file is its own. */
const withStep = (holder) => {
  const step = read(stepFile(holder.pid));

  return step.kind === "held" && sameRun(step.holder, holder) ? step.holder : holder;
};

/** What of a lock's run is still going, in words. Nothing, where all of it has ended. */
const stillGoing = (found) => {
  switch (found.kind) {
    case "unreadable":
      // A lock is empty for the moment between being made and being written.
      // One that has been unreadable for longer was cut off there.
      return (ageOf(LOCK) ?? 0) > ABANDONED
        ? []
        : ["a run whose lock is being written at this moment"];
    case "held": {
      const rows = processes();

      if (rows === undefined) {
        return [
          "nobody can say: this machine would not list its processes, so the run that holds the lock could not be looked for",
        ];
      }

      const holder = withStep(found.holder);
      const run = recorded(rows, holder.pid, holder.started);
      const step = recorded(rows, holder.stepPid, holder.stepStarted);
      const left = leftBy(rows, holder).map((row) => row.pid);

      return [
        ...(run === undefined ? [] : [`the run itself (process ${holder.pid})`]),
        ...(step === undefined ? [] : [`its step "${holder.step}" (process ${holder.stepPid})`]),
        ...(left.length === 0
          ? []
          : [
              `what its step "${holder.step}" started (process${left.length === 1 ? "" : "es"} ${left.join(", ")})`,
            ]),
      ];
    }
  }
};

const refusal = (running, started) => ({ kind: "refused", running, started });

/**
 * Take the lock, or say why not.
 *
 * A lock whose run is gone is taken over, and "gone" means all of it is: the
 * run itself, the step it had started, and whatever that step started.
 */
const acquire = (owner, force, tries = 3) => {
  if (claim(owner)) return { kind: "held" };

  const found = read(LOCK);

  // Let go between the two lines above: there is nothing to wait for.
  if (found.kind === "absent") {
    return tries > 0
      ? acquire(owner, force, tries - 1)
      : refusal(["runs that keep taking the lock and letting it go"]);
  }

  const going = force ? [] : stillGoing(found);

  if (going.length > 0) {
    return refusal(going, found.kind === "held" ? found.holder.started : undefined);
  }

  const took = takeOver(owner, force ? undefined : found);

  return took === "taken" ? { kind: "held" } : refusal([NOT_TAKEN[took]]);
};

/**
 * Whether the lock is still this run's. It stops being so when another run
 * takes it with `--force`, and from then on this run starts no step and
 * leaves the lock alone.
 */
const ours = (owner) => {
  const found = read(LOCK);

  return found.kind === "held" && sameRun(found.holder, owner);
};

/**
 * Let the lock go, if it is still this run's. With the hold had, like any
 * other removal: looked at and removed with a `--force` able to come between
 * the two, this would remove the lock of the run that forced.
 */
const release = (owner) => {
  rmSync(stepFile(owner.pid), { force: true });
  alone(() => {
    if (ours(owner)) rmSync(LOCK, { force: true });

    return true;
  });
};

// ---- Running a step ---------------------------------------------------------------

/**
 * End a step and everything it started. `pnpm` starts the tool that does the
 * work, and ending `pnpm` alone leaves that tool running, which is how a
 * stopped run came to be still running.
 */
const endTree = (child, signal = "SIGTERM") => {
  if (child.pid === undefined) return;

  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      // Started as the leader of a group of its own, so the group is the tree.
      process.kill(-child.pid, signal);
    } catch {
      // Already gone.
    }
  }
};

/**
 * Whether everything a step started has ended. The shell at the top of it
 * ending is not that: a tool below it may take a moment longer to stop, and
 * is still writing while it does.
 */
const treeEnded = (child) => {
  // Ended by force and waited for, in `endTree`.
  if (process.platform === "win32" || child.pid === undefined) return true;

  try {
    // Asks, and sends nothing. It throws where the group has nobody in it.
    process.kill(-child.pid, 0);

    return false;
  } catch (cause) {
    return cause.code === "ESRCH";
  }
};

// Asked to stop, told to stop, and the terminal closed. The last is not left
// out: a step is in a group of its own, which a closing terminal does not
// reach, so the run would end and its step go on in the checkout.
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];

const run = (step, owner) =>
  new Promise((resolve) => {
    const began = Date.now();
    // Through a shell, as one string: pnpm is a .cmd file on Windows, which
    // only a shell runs, and a list of arguments beside a shell is what Node
    // warns against. The step is a name from the list above and nothing else.
    const child = spawn(`pnpm ${step}`, {
      cwd: root,
      // No step reads what is typed, and one in a group of its own that
      // tried would be stopped by the terminal it no longer has.
      stdio: ["ignore", "inherit", "inherit"],
      shell: true,
      detached: process.platform !== "win32",
    });
    const stop = (signal) => {
      // As a shell says a program ended by a signal: 130 for an interrupt.
      const code = 128 + (constants.signals[signal] ?? 2);

      // Asked again while it stops, it goes on stopping. Left to what a
      // signal does by default, a second Ctrl+C would end this run on the
      // spot and leave the step it was stopping to go on.
      SIGNALS.forEach((again) => {
        process.off(again, stop);
        process.on(again, () => {});
      });
      // The lock is let go when the step's tree has ended and not before: a
      // step still writing in a checkout nothing holds is the collision this
      // is here to prevent.
      child.removeAllListeners("close");
      child.once("close", () => {
        if (!treeEnded(child)) return;

        release(owner);
        process.exit(code);
      });
      endTree(child);
      // A tree that will not end is ended harder, and the lock is left where
      // it is for the next run to judge by what is still going. Sooner than
      // the ten seconds Windows gives a program whose window was closed.
      setTimeout(() => {
        endTree(child, "SIGKILL");
        process.exit(code);
      }, 8000);
    };
    // However the step ends, the run stops listening for it: a listener left
    // from a step that never started would wait on a process there never was.
    const ended = (code) => {
      SIGNALS.forEach((signal) => process.off(signal, stop));
      resolve({ step, code, seconds: Math.round((Date.now() - began) / 1000) });
    };

    SIGNALS.forEach((signal) => process.on(signal, stop));
    child.once("error", (cause) => {
      console.error(`${step} could not be started: ${cause.message}`);
      ended(1);
    });
    child.once("close", (code) => ended(code ?? 1));

    if (child.pid === undefined) return;

    // Who to ask about if this run is killed and the step outlives it.
    // Written whole beside its place and renamed into it, so that what is
    // there is always a step that was written down in full.
    try {
      const file = stepFile(owner.pid);

      writeFileSync(
        `${file}.new`,
        written({ ...owner, step, stepPid: child.pid, stepStarted: new Date().toISOString() }),
      );
      renameSync(`${file}.new`, file);
    } catch (cause) {
      // A step nobody could be asked about is not left running: were this
      // run killed, the next would start beside it.
      console.error(
        `The step could not be written down (${cause.message}), so ${step} was stopped.`,
      );
      endTree(child);
    }
  });

/**
 * Each step after the one before. None after a build that failed, and none
 * once the lock is another run's: a run that went on without it would be the
 * second run in the checkout that the lock is there to refuse.
 */
const runAll = (steps, owner) =>
  steps.reduce(async (before, step) => {
    const results = await before;
    const why = results.some(
      (result) => result.step === "build" && result.code !== undefined && result.code !== 0,
    )
      ? "the build failed"
      : !ours(owner)
        ? "another run took the lock with --force"
        : undefined;

    if (why !== undefined) return [...results, { step, code: undefined, seconds: 0, why }];

    console.log(`\n##### ${step}`);

    return [...results, await run(step, owner)];
  }, Promise.resolve([]));

const verdictOf = (result) =>
  result.code === undefined
    ? `not run: ${result.why}`
    : result.code === 0
      ? "passed"
      : `FAILED (exit ${result.code})`;

/**
 * What the steps that passed wrote that is not committed, as git lists it,
 * or undefined where git would not say. CI asks this of the commit and fails
 * on it. Asked here it is a list of what to commit, since a change is run
 * through this before it is committed more often than after.
 */
const uncommitted = (results) => {
  const paths = results
    .filter((result) => result.code === 0)
    .flatMap((result) => GENERATED[result.step] ?? []);

  if (paths.length === 0) return [];

  const status = spawnSync(
    "git",
    // A folder nothing of which is committed is otherwise one line, and
    // forty new files are counted as one.
    ["status", "--porcelain", "--untracked-files=all", "--", ...paths],
    { cwd: root, encoding: "utf8" },
  );

  return status.error !== undefined || status.status !== 0
    ? undefined
    : status.stdout.split(/\r?\n/).filter((line) => line.trim() !== "");
};

/** At most this many files are listed: a template change can rewrite hundreds. */
const LISTED = 15;

const committing = (files) =>
  files === undefined
    ? [
        "",
        "git would not say whether the generated examples are committed. CI fails where they are not.",
      ]
    : files.length === 0
      ? []
      : [
          "",
          `Not yet what CI will see: ${files.length} generated file${files.length === 1 ? " is" : "s are"} not committed.`,
          ...files.slice(0, LISTED).map((line) => `  ${line}`),
          ...(files.length > LISTED ? [`  and ${files.length - LISTED} more`] : []),
          "CI regenerates the examples and fails where they differ from the commit. Commit these with the change.",
        ];

// ---- The run ----------------------------------------------------------------------

/**
 * Why there is no Java to compile with, or undefined where there is. Asked of
 * the `java` Gradle's wrapper would run: the one JAVA_HOME names, and else the
 * one on the path. A `java` of 8 answers `1.8.0`, and is the usual one to find
 * on a machine nobody set up for this.
 */
const noJava = () => {
  const home = process.env.JAVA_HOME;
  const asked = spawnSync(
    home === undefined || home === "" ? "java" : join(home, "bin", "java"),
    ["-version"],
    { encoding: "utf8" },
  );
  // It answers on standard error, and has since the first one.
  const version = /version "(?:1\.)?(\d+)/.exec(`${asked.stderr ?? ""}${asked.stdout ?? ""}`)?.[1];
  const from = home === undefined || home === "" ? "the java on the path" : `JAVA_HOME (${home})`;

  return asked.error !== undefined || asked.status !== 0 || version === undefined
    ? `${from} does not answer`
    : Number(version) < OLDEST_JAVA
      ? `${from} is Java ${version}`
      : undefined;
};

const refused = (lock) => {
  console.error(
    [
      `Another verify run holds this checkout${lock.started === undefined ? "" : `, started ${lock.started}`}.`,
      `Still going: ${lock.running.join(", and ")}.`,
      "Two runs in one checkout rewrite the same generated files, and each fails for what the other did.",
      "Wait for it, or stop those processes. --force takes the lock without stopping them: a run it is taken from finishes the step it is on and starts no other.",
    ].join("\n"),
  );

  return 1;
};

const verified = async (steps, owner) => {
  if (process.env.GOLDEN_DATABASE_URL === undefined) {
    console.log(
      "GOLDEN_DATABASE_URL is not set: the suites with a Postgres half skip that half. CI sets it.",
    );
  }

  // Said before twenty minutes of other steps, and not skipped: a step left
  // out without a word reads as a step that passed.
  if (
    steps.some((step) => RUST_STEPS.includes(step)) &&
    spawnSync("cargo", ["--version"], { stdio: "ignore" }).status !== 0
  ) {
    console.log(
      `cargo does not answer, and ${RUST_STEPS.join(" and ")} need it: they will fail. --no-rust leaves them out.`,
    );
  }

  const java = steps.filter((step) => JAVA_STEPS.includes(step));
  const why = java.length > 0 ? noJava() : undefined;

  // Left out and not left to fail, unlike the Rust steps: nobody has to have
  // Java to work here, and CI goes through it on three.
  if (why !== undefined) {
    console.log(
      `${java.join(" and ")} left out: a JDK is needed, ${OLDEST_JAVA} or newer, and ${why}. CI runs it.`,
    );
  }

  const ran = await runAll(
    steps.filter((step) => why === undefined || !JAVA_STEPS.includes(step)),
    owner,
  ).finally(() => release(owner));
  const results =
    why === undefined
      ? ran
      : [...ran, ...java.map((step) => ({ step, code: undefined, seconds: 0, why }))];
  const width = Math.max(...results.map((result) => result.step.length));

  console.log(
    [
      "",
      "##### verify",
      ...results.map(
        (result) => `  ${result.step.padEnd(width)}  ${verdictOf(result)}  ${result.seconds}s`,
      ),
      ...committing(uncommitted(results)),
    ].join("\n"),
  );

  // A step left out for want of a JDK is said to be, and is no failure.
  return ran.every((result) => result.code === 0) ? 0 : 1;
};

const { steps, force } = asked();
const owner = { pid: process.pid, started: new Date().toISOString() };
const lock = acquire(owner, force);

// Set, and the process left to end by itself: `process.exit` does not wait
// for what was printed to be written, and the table at the end is the one
// thing printed here that has to arrive.
switch (lock.kind) {
  case "refused":
    process.exitCode = refused(lock);
    break;
  case "held":
    process.exitCode = await verified(steps, owner);
    break;
}
