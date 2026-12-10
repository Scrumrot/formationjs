import createCache from "@emotion/cache";
import { CacheProvider } from "@emotion/react";
import { CssBaseline } from "@mui/material";
import { StrictMode } from "react";

import { App } from "./App";
import { mount } from "./mount";
import { served } from "./served";

// Where the browser starts: `index.html` loads this, and this puts the app on
// the page.

const container = document.getElementById("root");

if (container === null) {
  throw new Error('index.html has no element with the id "root" for the app to be put in.');
}

// The app's styles are written into the page as it runs, and a deployed page
// lets in only the styles that carry the number it was sent with (the
// Content-Security-Policy of whatever serves it). This is where they are
// given it. Under `npm run dev` there is no number and no policy, and they
// are written as they always were.
const nonce = served("csp-nonce");
const styles = createCache({ key: "css", ...(nonce === undefined ? {} : { nonce }) });

mount(
  container,
  <StrictMode>
    <CacheProvider value={styles}>
      <CssBaseline />
      <App />
    </CacheProvider>
  </StrictMode>,
);
