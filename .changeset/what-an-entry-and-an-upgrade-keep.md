---
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/mcp": patch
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
  Run the upgrade once more after deleting a copy, and commit what it writes, to have the
  conflict settled in every clone. One settled under 0.8.0 whose copy no commit has is asked
  about once more. A copy that still lies there is named by every run, also when
  the conflict is over or the template no longer has the file.
- The text a merge starts from is found where only the commits of a merged branch have it, too.
- A file the template dropped that could not be removed is tried again by the next upgrade.
- A long value of `package.json` that changed at its end is shown where it changed.
- `formation generate` says which fields it leaves out in a run that is refused, too.
- A resource whose folder would be the migrations directory is refused, at its `plural`, and so
  is a migrations directory that is or holds the one the resources are written in. A project
  0.8.0 wrote so keeps its tables by moving its migrations and not by another `plural`, and the
  refusal says how.
- A word under `server` that is not known is reported at its own key, such as `server.mcp`, and
  the message names keys of the config and no flags.
- Where `add` refuses a new resource for a key it has no flag for, such as `records`, it says
  that nothing was written and gives the entry to write by hand.
