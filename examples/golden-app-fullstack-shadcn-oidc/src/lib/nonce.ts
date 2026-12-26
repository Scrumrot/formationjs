import { served } from "../web/served";

/**
 * The number this page was sent with, which a style written into it has to
 * carry: a deployed page lets in no other (the Content-Security-Policy of
 * whatever serves it). `undefined` under `npm run dev`, where there is no
 * number and no policy.
 *
 * The app's own styles are a stylesheet the page links to and need none. Two
 * of the kit's parts write a `<style>` as they are opened: a list of choices,
 * which is handed this (`components/ui/select.tsx`), and what keeps the page
 * from scrolling behind a dialog, which looks for it where `web/main.tsx`
 * puts it.
 *
 * Asked when it is needed and not as this file is read: the project's tests
 * read the pages in Node, where there is no page to ask.
 */
export const nonce = (): string | undefined => served("csp-nonce");
