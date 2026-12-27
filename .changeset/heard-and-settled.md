---
"@formationjs/cli": minor
"@formationjs/mcp": minor
"@formationjs/project": patch
---

Three things a trial by somebody new to formation left open.

**Every tool of the MCP server refuses an argument it does not have**, before it runs or writes anything. It was dropped, and the tool ran without it: `create_project` with `dryRun: true` wrote the project and answered ok. The refusal is a result with problem `usage`, and it names the argument, lists the ones the tool has, and says which was likely meant (`write` for `dryRun`, and the near one for a misspelling). The schemas the server lists say `additionalProperties: false`.

**A conflict that was settled is not reported again by `formation upgrade`.** Where a file changed on both sides, the run puts the template's text in `.formation/upgrade/` and asks for that copy to be deleted once it is dealt with. The next upgrade then said the same and put the copy back, every time. Now a copy that is gone settles it. The next run says so once, and the file is not spoken of until the template changes it again. That change is then merged from the text that was shown, so that only what is new in it can conflict. While the copy is there it is still said, and so is a conflict in a project whose git ignores the copies and not the record of them, since a clone has no copy there whether or not anybody read it. The text that was shown is kept in `.formation/merged-from.json`: commit it. A conflict an earlier version reported is said once more before it can be settled.

**`formation create --dry-run` no longer prints what to do next.** There is no project to do it in. `next` is absent from the `--json` document of such a run too, and from one that was refused.
