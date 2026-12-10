import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { gzipSync } from "node:zlib";

// The second half of `npm run build`: a compressed copy beside each file of
// the built app that is worth one, `app.js.gz` beside `app.js`.
//
// The program that serves the app once it is deployed is the service itself
// (`../src/web.rs`), and it compresses nothing: it reads the built app once,
// when it starts, and sends a file's compressed copy to whoever says they
// read gzip, where there is one. Making the copy is this script's, here,
// where it is done once for every deploy the build goes to, with what Node
// already has (`node:zlib`). Done in the program it would be a crate more in
// what is deployed.
//
// `npm run dev` uses none of this: Vite serves the app there, from source.

/** Where `vite build` leaves the app (`outDir`, in `vite.config.ts`). */
const BUILT = "dist/web";

/** What a compressed copy is called: the file's name, and this. Also in `../src/web.rs`. */
const ZIPPED = ".gz";

/**
 * The kinds of file that are text, which compresses to a fraction of itself.
 * Pictures and fonts already are compressed. The page is not here: it is
 * written again for each answer, with what the app is told, and is small.
 */
const WORTH = [".js", ".mjs", ".css", ".json", ".map", ".txt", ".svg", ".webmanifest"];

if (!existsSync(BUILT)) {
  console.error(`There is no ${BUILT} to compress. Build the app first: npm run build:web`);
  process.exit(1);
}

const copies = readdirSync(BUILT, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && WORTH.includes(extname(entry.name).toLowerCase()))
  .map((entry) => join(entry.parentPath, entry.name))
  .map((file) => {
    const body = readFileSync(file);

    return { file, body, zipped: gzipSync(body, { level: 9 }) };
  })
  // A copy that is no smaller is not kept: sending it would cost the browser
  // the work of opening it, for nothing.
  .filter(({ body, zipped }) => zipped.length < body.length);

copies.forEach(({ file, zipped }) => writeFileSync(`${file}${ZIPPED}`, zipped));

const kilobytes = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;
const total = (of) => copies.reduce((sum, copy) => sum + copy[of].length, 0);

console.log(
  `Compressed ${copies.length} file${copies.length === 1 ? "" : "s"} of the built app: ${kilobytes(total("body"))} is ${kilobytes(total("zipped"))} to a browser that reads gzip.`,
);
