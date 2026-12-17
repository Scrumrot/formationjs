---
"@formationjs/core": minor
"@formationjs/resource": minor
"@formationjs/ui-kit": minor
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/state-kit": minor
"@formationjs/state-zustand": minor
"@formationjs/state-react-hook-form": minor
"@formationjs/state-tanstack-form": minor
"@formationjs/state-formstand": minor
"@formationjs/framework-react": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

A record that points at another is shown, and picked, by what that record is called. A
resource's entry in `formation.config.json` may name its `label`: the top-level field, text or
a number, that a record is known by where another points at it. Left out, it is the first of
`name`, `title`, `label` and `displayName` that is required text, and with none of those the
key is shown. A `label` that names no such field stops the run (`resource/label-unusable`).

In a project's web app, `src/web/pages.tsx` hands each list page and page for one record the
clients of the resources its records point at, as `related`, with a link to each record's own
page where there is one. A page asks each of those for its first 200 records, and for any key
in view that was not among them, and shows the label in place of the key, linked. Where those
200 were every record there is, the list page hands its form `choices`, and the form draws a
select: blank where the field may be empty, and keeping the record it holds even where that is
not among them. Otherwise, and on a page that is handed nothing, the key is typed as before.
There is no searching picker yet.

An edit opened on a row that somebody else had changed is no longer put back under the person
typing: what they typed is kept, and the save is answered with the form's `changed` sentence
without being sent. Where nothing has been typed, the form takes the record as it is now, as
before.

What changes for code written against the generated output: every generated form's hook
returns `edited` beside `submitting` (whether anything has been typed since it was opened or
reset), and a zustand store holds `opened` beside `values`. The form takes an optional
`choices` where a field holds another record's key; a table, a record, a list page and a page
for one record take an optional `related` where their records point; the list page's hook
returns `related` and `choices` for those. The list page's hook of a resource whose writes
name a version holds `behind` and `answered` in what it says is being edited. A page whose
records point at nothing takes nothing new.
