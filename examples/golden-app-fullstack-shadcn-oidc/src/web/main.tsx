import { StrictMode } from "react";

import { nonce } from "@/lib/nonce";

import { App } from "./App";
import { mount } from "./mount";
import "./styles.css";
import { applyTheme } from "./theme";

// Where the browser starts: `index.html` loads this, and this puts the app on
// the page.

const container = document.getElementById("root");

if (container === null) {
  throw new Error('index.html has no element with the id "root" for the app to be put in.');
}

// The app's styles are a stylesheet the page links to, which its policy lets
// in as it does the script. One style is written as the app runs, by what
// keeps the page still behind an open dialog, and it asks for the page's
// number by the name bundlers have for it (see `src/lib/nonce.ts`).
Object.assign(globalThis, { __webpack_nonce__: nonce() });

// What the app looks like is `./styles.css`, and over it `./theme`, which is
// generated from "theme" under "web" in formation.config.json: its colour, its
// corners, light or dark. Change the tokens there and run `formation sync`.
// Before the app is drawn, so no page of it is seen in the other mode. The empty
// page is: the browser paints the stylesheet's light background while this file
// is on its way, and a dark app opens on a moment of white. What would prevent
// it is a script written into `index.html`, and the page's policy lets in none.
applyTheme(document.documentElement);

mount(
  container,
  <StrictMode>
    <App />
  </StrictMode>,
);
