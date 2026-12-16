---
"@formationjs/cli": patch
---

`formation adopt` asks for formstand 0.26.4 or later, the first release in which a field whose
schema ends in a transform can be cleared. A generated formstand form leaves what a blank field
holds to formstand, so before that release such a field kept its last value.
