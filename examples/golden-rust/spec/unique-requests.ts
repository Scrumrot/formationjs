// What a service is asked of its unique constraints ("x-formation-unique"), in
// order, each request beside the status it is answered with and, for a refusal,
// the whole body. The project is `examples/golden-api/unique`, and
// `src/unique.test.ts` there sends these to the TypeScript services, in memory
// and over Postgres.
//
// No service in another language keeps a unique constraint yet. The bodies are
// written out, so that one can be held to them with no TypeScript service beside
// it.
//
// It is one story and not a list of cases that stand alone: a value is only
// taken where something before it took it. `<maths>` and the like stand for the
// key of the record a step stored under that name (`keeps`).

/** One request, and what it is answered with. */
export type UniqueRequest = Readonly<{
  said: string;
  /** Who asks, by the subject they are identified by. None of them holds a role. */
  as: "ada" | "bo";
  method: "POST" | "PUT" | "PATCH" | "DELETE" | "GET";
  path: string;
  body?: unknown;
  /** The version the record is said to have been read at (`If-Match`). */
  ifMatch?: string;
  due: number;
  /** The whole body of the answer, where it is a refusal. */
  answered?: unknown;
  /** Members of the record that is answered, where it is one. */
  holds?: Readonly<Record<string, unknown>>;
  /** The name the record's key is kept under. */
  keeps?: string;
}>;

/** What a value another record has is told at the field that says it is unique. */
const ALONE = "Is already taken: send another value";

const within = (field: string): string =>
  `Is already taken for the same ${field}: send another value`;

const refused = (path: string, message: string) => ({
  due: 422,
  answered: { error: "invalid", issues: [{ path, message }] },
});

const NO_FOLDER = refused("folderId", "There is no folder with this key");

const NO_CLUB = refused("clubId", "There is no club with this key");

const CHANGED = { due: 412, answered: { error: "changed" } };

const STAYS = refused("folderId", "Cannot be changed: it says who this record is for");

const NOT_THERE = "00000000-0000-4000-8000-000000000000";

export const UNIQUE_REQUESTS: readonly UniqueRequest[] = [
  // A value unique alone, and one a record may lack.
  {
    said: "a first record takes its value",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "Maths", code: "M-1" },
    due: 201,
    keeps: "maths",
  },
  {
    said: "a create with a value that is taken is a 422 at the field",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "Maths", code: "M-2" },
    ...refused("title", ALONE),
  },
  {
    said: "and so for whoever else asks",
    as: "bo",
    method: "POST",
    path: "/courses",
    body: { title: "Physics", code: "M-1" },
    ...refused("code", ALONE),
  },
  {
    said: "text is compared letter for letter",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "maths" },
    due: 201,
    keeps: "small",
  },
  {
    said: "a second record may lack an optional one",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "Art" },
    due: 201,
    keeps: "art",
  },
  {
    said: "and a null is a value it lacks",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "Music", code: null },
    due: 201,
    keeps: "music",
  },
  {
    said: "a value that is there and empty is a value",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "Dance", code: "" },
    due: 201,
  },
  {
    said: "and so can be taken",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "Drama", code: "" },
    ...refused("code", ALONE),
  },
  {
    said: "a replace keeps the record's own value",
    as: "ada",
    method: "PUT",
    path: "/courses/<maths>",
    body: { title: "Maths", code: "M-1" },
    due: 200,
    holds: { title: "Maths", code: "M-1" },
  },
  {
    said: "and so does a revise of another field",
    as: "ada",
    method: "PATCH",
    path: "/courses/<maths>",
    body: { status: "open" },
    due: 200,
    holds: { title: "Maths", code: "M-1", status: "open" },
  },
  {
    said: "a replace with a value that is taken is the create's 422",
    as: "ada",
    method: "PUT",
    path: "/courses/<art>",
    body: { title: "Maths" },
    ...refused("title", ALONE),
  },
  {
    said: "and so is a revise",
    as: "ada",
    method: "PATCH",
    path: "/courses/<art>",
    body: { code: "M-1" },
    ...refused("code", ALONE),
  },
  {
    said: "a move the state has not is told first",
    as: "ada",
    method: "PATCH",
    path: "/courses/<art>",
    body: { code: "M-1", status: "closed" },
    due: 409,
    answered: { error: "not_a_move", field: "status", from: "draft", moves: ["open"] },
  },
  {
    said: "a version that is not the record's is told before a value that is taken",
    as: "ada",
    method: "PATCH",
    path: "/courses/<art>",
    body: { code: "M-1" },
    ifMatch: '"read-before"',
    ...CHANGED,
  },
  {
    said: "and so by a replace",
    as: "ada",
    method: "PUT",
    path: "/courses/<art>",
    body: { title: "Maths" },
    ifMatch: '"read-before"',
    ...CHANGED,
  },
  {
    said: "what was refused is as it was",
    as: "ada",
    method: "GET",
    path: "/courses/<art>",
    due: 200,
    holds: { title: "Art", status: "draft" },
  },
  {
    said: "a value is given up when it is changed",
    as: "ada",
    method: "PATCH",
    path: "/courses/<maths>",
    body: { code: "M-9" },
    due: 200,
  },
  {
    said: "and is free to another",
    as: "ada",
    method: "PATCH",
    path: "/courses/<art>",
    body: { code: "M-1" },
    due: 200,
    holds: { code: "M-1" },
  },
  {
    said: "a record that goes gives up its own",
    as: "ada",
    method: "DELETE",
    path: "/courses/<music>",
    due: 204,
  },
  {
    said: "which is then free",
    as: "ada",
    method: "POST",
    path: "/courses",
    body: { title: "Music" },
    due: 201,
  },

  // A value unique within a reference, and one within a field of its own.
  {
    said: "a name within one course",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: "<maths>", name: "A", room: "R1", startsAt: "2030-01-01T09:00:00Z" },
    due: 201,
    keeps: "first",
  },
  {
    said: "is free within another",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: "<art>", name: "A" },
    due: 201,
    keeps: "second",
  },
  {
    said: "and taken within that one",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: "<maths>", name: "A" },
    ...refused("name", within("courseId")),
  },
  {
    said: "a revise of the field it is unique within is held to it, at the field that says so",
    as: "ada",
    method: "PATCH",
    path: "/sections/<second>",
    body: { courseId: "<maths>" },
    ...refused("name", within("courseId")),
  },
  {
    said: "a moment is one moment however it is spelled",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: "<maths>", name: "B", room: "R1", startsAt: "2030-01-01T09:00:00.000Z" },
    ...refused("startsAt", within("room")),
  },
  {
    said: "and is compared as a record shows it, to the millisecond",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: "<maths>", name: "B", room: "R1", startsAt: "2030-01-01T09:00:00.0004Z" },
    ...refused("startsAt", within("room")),
  },
  {
    said: "by a revise as by a create",
    as: "ada",
    method: "PATCH",
    path: "/sections/<second>",
    body: { room: "R1", startsAt: "2030-01-01T09:00:00.0004Z" },
    ...refused("startsAt", within("room")),
  },
  {
    said: "and by a replace",
    as: "ada",
    method: "PUT",
    path: "/sections/<second>",
    body: { courseId: "<art>", name: "A", room: "R1", startsAt: "2030-01-01T09:00:00.0004Z" },
    ...refused("startsAt", within("room")),
  },
  {
    said: "a record with nothing in a field it is unique within is held apart from none",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: "<maths>", name: "B", startsAt: "2030-01-01T09:00:00Z" },
    due: 201,
  },
  {
    said: "nor from another like it",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: "<maths>", name: "C", startsAt: "2030-01-01T09:00:00Z" },
    due: 201,
  },
  {
    said: "of two that are taken the first the schema states is told",
    as: "ada",
    method: "PUT",
    path: "/sections/<second>",
    body: { courseId: "<maths>", name: "A", room: "R1", startsAt: "2030-01-01T09:00:00Z" },
    ...refused("name", within("courseId")),
  },
  {
    said: "a value that is taken is told before a record that is not there",
    as: "ada",
    method: "POST",
    path: "/sections",
    body: { courseId: NOT_THERE, name: "A", room: "R1", startsAt: "2030-01-01T09:00:00Z" },
    ...refused("startsAt", within("room")),
  },

  // A key its maker chooses, which is still a 409.
  {
    said: "a locker under its number",
    as: "ada",
    method: "POST",
    path: "/lockers",
    body: { number: 1, label: "Blue" },
    due: 201,
  },
  {
    said: "a label that is taken is a 422",
    as: "ada",
    method: "POST",
    path: "/lockers",
    body: { number: 2, label: "Blue" },
    ...refused("label", ALONE),
  },
  {
    said: "a number that is taken is a 409, as it always was",
    as: "ada",
    method: "POST",
    path: "/lockers",
    body: { number: 1, label: "Red" },
    due: 409,
    answered: { error: "conflict" },
  },
  {
    said: "and is what is told where both are",
    as: "ada",
    method: "POST",
    path: "/lockers",
    body: { number: 1, label: "Blue" },
    due: 409,
    answered: { error: "conflict" },
  },

  // Records not every caller is given.
  {
    said: "a folder of hers",
    as: "ada",
    method: "POST",
    path: "/folders",
    body: { name: "Plans" },
    due: 201,
    keeps: "plans",
  },
  {
    said: "its name is taken among hers",
    as: "ada",
    method: "POST",
    path: "/folders",
    body: { name: "Plans" },
    ...refused("name", within("owner")),
  },
  {
    said: "and another caller, who is not given it, is told nothing of it",
    as: "bo",
    method: "POST",
    path: "/folders",
    body: { name: "Plans" },
    due: 201,
    keeps: "his",
  },
  {
    said: "a paper in her folder",
    as: "ada",
    method: "POST",
    path: "/papers",
    body: { folderId: "<plans>", label: "Budget" },
    due: 201,
    keeps: "budget",
  },
  {
    said: "its label is taken within that folder",
    as: "ada",
    method: "POST",
    path: "/papers",
    body: { folderId: "<plans>", label: "Budget" },
    ...refused("label", within("folderId")),
  },
  {
    said: "one in his",
    as: "bo",
    method: "POST",
    path: "/papers",
    body: { folderId: "<his>", label: "Budget" },
    due: 201,
    keeps: "other",
  },
  {
    said: "whoever is not given the folder is told there is none, and not that the label is taken",
    as: "bo",
    method: "POST",
    path: "/papers",
    body: { folderId: "<plans>", label: "Budget" },
    ...NO_FOLDER,
  },
  {
    said: "in the words of a label that is free",
    as: "bo",
    method: "POST",
    path: "/papers",
    body: { folderId: "<plans>", label: "Free" },
    ...NO_FOLDER,
  },
  {
    said: "and of a folder there is not",
    as: "bo",
    method: "POST",
    path: "/papers",
    body: { folderId: NOT_THERE, label: "Budget" },
    ...NO_FOLDER,
  },
  {
    said: "a paper stays in the folder it is seen through, so none is revised into it",
    as: "bo",
    method: "PATCH",
    path: "/papers/<other>",
    body: { folderId: "<plans>" },
    ...STAYS,
  },
  {
    said: "nor replaced, whether or not its label is taken there",
    as: "bo",
    method: "PUT",
    path: "/papers/<other>",
    body: { folderId: "<plans>", label: "Budget" },
    ...STAYS,
  },
  {
    said: "a second paper in his",
    as: "bo",
    method: "POST",
    path: "/papers",
    body: { folderId: "<his>", label: "Notes" },
    due: 201,
    keeps: "notes",
  },
  {
    said: "a revise that names a folder he is not given is told of that, and not of the label beside it",
    as: "bo",
    method: "PATCH",
    path: "/papers/<notes>",
    body: { copyIn: "<plans>", label: "Budget" },
    ...refused("copyIn", "There is no folder with this key"),
  },
  {
    said: "and so is a replace",
    as: "bo",
    method: "PUT",
    path: "/papers/<notes>",
    body: { folderId: "<his>", copyIn: "<plans>", label: "Budget" },
    ...refused("copyIn", "There is no folder with this key"),
  },

  // Records several callers are given, and only their makers change.
  {
    said: "a club of two",
    as: "ada",
    method: "POST",
    path: "/clubs",
    body: { name: "Chess", members: ["ada", "bo"] },
    due: 201,
    keeps: "chess",
  },
  {
    said: "a poster of hers in it",
    as: "ada",
    method: "POST",
    path: "/posters",
    body: { clubId: "<chess>", title: "Spring" },
    due: 201,
    keeps: "spring",
  },
  {
    said: "and one of his",
    as: "bo",
    method: "POST",
    path: "/posters",
    body: { clubId: "<chess>", title: "Summer" },
    due: 201,
    keeps: "summer",
  },
  {
    said: "a title another's poster has is told to him, who is given that poster",
    as: "bo",
    method: "PATCH",
    path: "/posters/<summer>",
    body: { title: "Spring" },
    ...refused("title", within("clubId")),
  },
  {
    said: "a poster that is not his to change is told before a title that is taken",
    as: "bo",
    method: "PATCH",
    path: "/posters/<spring>",
    body: { title: "Summer" },
    due: 403,
    answered: { error: "forbidden" },
  },
  {
    said: "he is taken out of the club",
    as: "ada",
    method: "PATCH",
    path: "/clubs/<chess>",
    body: { members: ["ada"] },
    due: 200,
  },
  {
    said: "and is told there is no such club, and not that the title is taken in it",
    as: "bo",
    method: "POST",
    path: "/posters",
    body: { clubId: "<chess>", title: "Spring" },
    ...NO_CLUB,
  },
  {
    said: "his own poster there is one he is no longer given, whatever he sends",
    as: "bo",
    method: "PATCH",
    path: "/posters/<summer>",
    body: { title: "Spring" },
    due: 404,
    answered: { error: "not_found" },
  },
  {
    said: "by a replace too",
    as: "bo",
    method: "PUT",
    path: "/posters/<summer>",
    body: { clubId: "<chess>", title: "Spring" },
    due: 404,
    answered: { error: "not_found" },
  },
];
