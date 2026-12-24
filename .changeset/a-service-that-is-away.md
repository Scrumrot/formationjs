---
"@formationjs/project": minor
---

Full-stack apps that ask who is calling: when the service answers 500 or more, or not at all, to the question of who somebody is, the app says it is waiting for the service and asks again for up to twenty seconds. It used to put a signed-in viewer back at Sign in whenever the service restarted. A 401 or a 403 is still an answer, and nobody is taken to be anybody meanwhile.

The sign-in provider a project develops against gives a script a token of its own (the client-credentials grant), for the clients the project's `dev.env` names in `DEV_CLIENTS`. It names none as created. The provider is also no longer started by `npm run dev:identity` where `OIDC_ISSUER` names a real one.
