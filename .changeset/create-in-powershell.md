---
"create-formation": patch
---

`npm create formation my-app -- --template fullstack` typed into PowerShell reached this
package without its flags: PowerShell takes the `--`, and npm then keeps what followed
for itself. The run failed with "too many arguments", and one given `-- --dry-run` wrote
the project it was asked not to write. A run whose flags npm kept now says which, shows
the two spellings that work (`'--'` in quotes, or `npx create-formation`), and writes
nothing.
