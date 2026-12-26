<!-- formation:blocks -->

<!-- formation:block browser-run-callers -->

The run signs somebody in, so it starts the development provider too, on a port of its own.
Every test presses the app's own Sign in button and answers the provider's page, as
somebody who holds every role your rules name. No test writes a token anywhere. Beside
what is above (`web/test/browser/signing-in.spec.ts`):

- Before anybody has signed in, no page address shows a page, a record or the names of the
  pages, and the service answers a read with 401.
- After Sign out the app shows nothing and asks for nothing, in its other tabs too, and the
  provider asks who it is again. A tab that was at the provider's page meanwhile comes back
  signed out.

That a sign-in which has run out is said to have is not in this run: the provider gives
every token of a run the same life. `web/test/sign-in.test.tsx` holds it.

The run goes by what `web/test/browser/callers.ts` says and by no `OIDC_` setting of your
terminal or of an env file, so it never reaches your real provider.

<!-- formation:end -->
