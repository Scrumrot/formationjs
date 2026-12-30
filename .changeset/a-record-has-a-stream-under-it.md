---
"@formationjs/core": patch
"@formationjs/cli": patch
"@formationjs/framework-react": patch
"@formationjs/project": patch
"@formationjs/ui-mui": patch
"@formationjs/ui-shadcn": patch
---

What points at a record can be drawn on its page as a stream: the messages of a room, the comments on a ticket. An app with such a screen had to write it by hand, on the hook that follows the list.

```json
{
  "schema": "schemas/room.json",
  "layout": { "under": [{ "list": "messages", "by": "roomId", "as": "stream" }] }
}
```

- **As they come.** Oldest first and the newest at the bottom. A record that somebody else stores is there with no click, and one that is changed is changed where it stands. The page begins with the newest twenty, and a button asks for the ones before them.
- **Who and when** is over each one, and the viewer's own are set apart, where the schema says who made it (`"x-formation-caller": "creator"`).
- **The form is under it**, always open, where a list there would have New. What is sent is in the stream at once, the form is empty again, and the keyboard is left in it for the next one.
- **Whoever is reading is left alone.** The box stays at the end for whoever is there, and does not pull down whoever has scrolled up.

The other resource needs `"follow": true`, and is refused without it. `"as": "list"` is what `under` drew before and draws with `as` left out. With no stream in a config every generated file is as it was.

The browser's run of a new project goes through each stream its config has. A project that already has the run keeps the one it was created with.
