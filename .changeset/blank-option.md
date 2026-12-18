---
"@formationjs/core": patch
"@formationjs/cli": patch
---

A choice one of whose options is the empty text (`"enum": ["", "v1"]`) is warned about
when its form is written (`emit/blank-option`). Every kit holds nothing chosen as the
empty text, so that option, picked, is stored and sent as itself and the control shows
nothing picked. The form is written as before; the warning says to give the option a value
of its own if somebody is to choose it.
