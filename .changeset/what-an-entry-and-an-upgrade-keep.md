---
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/project": patch
"@formationjs/registry": patch
---

What `add` and `upgrade` keep, and what a refusal says.

- `formation add` of a schema the config has already changes the options its flags name and
  keeps the rest of the entry: its `plural`, `name`, `key`, `label` and `operations` too. A
  `plural` that was not given again used to be dropped, and the next migration dropped the
  table. The run says what it kept (`project/entry-kept`).
- `formation upgrade` counts a conflict as settled only where the template's copy was deleted.
  In a clone the copy was never committed to, the conflict is open, and the copy is put back.
  A copy that still lies there is named by every run, also when the conflict is over.
- A file the template dropped that could not be removed is tried again by the next upgrade.
- A long value of `package.json` that changed at its end is shown where it changed.
- `formation generate` says which fields it leaves out in a run that is refused, too.
- A resource whose folder would be the migrations directory is refused, at its `plural`, and so
  is a migrations directory that is or holds the one the resources are written in.
- A word under `server` that is not known is reported at its own key, such as `server.mcp`, and
  the message names keys of the config and no flags.
- Where `add` refuses a new resource for a key it has no flag for, such as `records`, it says
  that nothing was written and gives the entry to write by hand.
