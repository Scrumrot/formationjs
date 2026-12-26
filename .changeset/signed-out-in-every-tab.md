---
"@formationjs/project": patch
---

Signing out of an app created with `--auth oidc` signs out its other tabs in the same browser. Each tab holds a token of its own, and the others went on showing their pages until theirs ran out. Now a tab that is loaded is told. One that is at the provider, or on its way there or back, reads when the sign-out was and does not finish a sign-in begun before it. The app keeps that moment in `localStorage`, and nothing of who signed out. A token itself is still good at the service until it runs out. To have this in a project that exists, run `formation upgrade`.

The development sign-in page offers the roles that a resource's `moves` name, beside the ones its `access` names, and `npm run dev` in an app that goes by a certificate gives them to whoever is developing.

A long name in the bar of an app drawn with MUI, such as a certificate's subject, takes as many lines as it needs. It made the page wider than a phone.
