import type { FieldNode, FieldShape } from "@formationjs/core";
import { constraintsFrom, foreignKeyFields } from "@formationjs/db-postgres";
import type { Resource, ResourceOptions } from "@formationjs/resource";
import { referenceTarget, referrersAmong, resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { composeAxumApp } from "./emit-app.js";
import type { AxumOutput } from "./index.js";
import { emitAxumResource } from "./index.js";

// One record that points at another, as the Rust text that keeps it. Whether
// that text compiles and answers as the TypeScript service does is asked
// where a compiler and both services are: examples/golden-rust's linked
// project, and the linked variant of scripts/golden-app-rust.mjs.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "nullable" | "references">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const whole: FieldShape = { kind: "number", integer: true };

const derived = (
  name: string,
  fields: readonly FieldNode[],
  options: ResourceOptions,
): Resource => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((entry) => entry.message).join("\n"));
  }

  return outcome.value;
};

// The golden linked project's four: a team with a key the server mints, a
// badge with a text key and a desk with a whole-number key the client
// chooses, and a member that points at each and at another member.
const teamFields = [field("name", text)];
const badgeFields = [field("code", text), field("colour", text, { optional: true })];
const deskFields = [field("number", whole), field("floor", whole, { optional: true })];
const memberFields = [
  field("name", text),
  field("teamId", uuid, { references: { resource: "Team" } }),
  field("mentorId", uuid, { nullable: true, references: { resource: "Member" } }),
  field("badgeCode", text, { optional: true, references: { resource: "Badge" } }),
  field("deskNumber", whole, { optional: true, nullable: true, references: { resource: "Desk" } }),
];

const team0 = derived("Team", teamFields, {});
const badge0 = derived("Badge", badgeFields, { key: "code" });
const desk0 = derived("Desk", deskFields, { key: "number" });
const others = [team0, badge0, desk0].map(referenceTarget);
const member0 = derived("Member", memberFields, { others });
const pointing = referrersAmong([member0]);
const referrersOf = (name: string) =>
  pointing.filter((one) => one.to === name).map((one) => one.referrer);

const team = derived("Team", teamFields, { others, referrers: referrersOf("Team") });
const badge = derived("Badge", badgeFields, {
  key: "code",
  others,
  referrers: referrersOf("Badge"),
});
const desk = derived("Desk", deskFields, {
  key: "number",
  others,
  referrers: referrersOf("Desk"),
});
const member = derived("Member", memberFields, { others: [...others, referenceTarget(member0)] });

const emitted = (resource: Resource): AxumOutput =>
  emitAxumResource({
    resource,
    schemaOrigin: "generated",
    database: "postgres",
    library: true,
    openapi: true,
  });

const fileOf = (output: AxumOutput, path: string): string =>
  output.files.find((file) => file.path === path)?.content ?? "";

describe("a resource that points at nothing", () => {
  const output = emitted(derived("Note", [field("body", text)], {}));
  const repository = fileOf(output, "repository.rs");

  it("has the trait it always had, and an in-memory repository whose copy is the same records", () => {
    expect(repository).toContain(
      "fn update(&self, key: NoteKey, input: NoteInput) -> impl Future<Output = Result<Option<Note>, NoteStorageError>> + Send;",
    );
    expect(repository).toContain(
      "fn remove(&self, key: NoteKey) -> impl Future<Output = Result<bool, NoteStorageError>> + Send;",
    );
    expect(repository).toContain(
      "#[derive(Debug, Default, Clone)]\npub struct MemoryNoteRepository {\nheld: std::sync::Arc<Mutex<Held>>,\n}",
    );
    expect(repository).not.toMatch(/Dangling|Referenced|NoteAsks|gate|fn has|fn pointing/);
  });

  it("is told nothing by the app and needs nothing first", () => {
    expect(output.mount?.asks).toBeUndefined();
    expect(output.mount?.shared).toBeUndefined();
    expect(output.mount?.example?.needs).toBeUndefined();
  });
});

describe("a resource whose records point at others", () => {
  const output = emitted(member);
  const repository = fileOf(output, "repository.rs");
  const handlers = fileOf(output, "handlers.rs");
  const postgres = fileOf(output, "postgres.rs");

  it("names each field that points, in the schema's order", () => {
    expect(repository).toContain(
      'pub enum MemberReference {\n/// "teamId", which holds a team\'s key.\nTeamId,\n/// "mentorId", which holds a member\'s key.\nMentorId,\n/// "badgeCode", which holds a badge\'s key.\nBadgeCode,\n/// "deskNumber", which holds a desk\'s key.\nDeskNumber,\n}',
    );
  });

  it("ends a create, a replace and a revise that point at nothing as `Dangling`", () => {
    expect(repository).toContain(
      "pub enum MemberCreated {\nCreated(Member),\nDangling(MemberReference),\n}",
    );
    expect(repository).toContain(
      "pub enum MemberUpdated {\nUpdated(Member),\nMissing,\nDangling(MemberReference),\n}",
    );
    expect(repository).toContain(
      "pub enum MemberRevised<E> {\nRevised(Member),\nRefused(E),\nMissing,\nDangling(MemberReference),\n}",
    );
    expect(repository).toContain(
      "fn update(&self, key: MemberKey, input: MemberInput) -> impl Future<Output = Result<MemberUpdated, MemberStorageError>> + Send;",
    );
  });

  it("asks the app's other repositories about each field of theirs, and itself about its own", () => {
    expect(repository).toContain(
      'pub struct MemberHolds {\n/// Whether there is a team with this key, for "teamId".\npub team_id: Option<std::sync::Arc<MemberHasText>>,',
    );
    expect(repository).toContain("pub desk_number: Option<std::sync::Arc<MemberHasNumber>>,");
    // Named, because written out they are more than clippy lets a type be.
    expect(repository).toContain("pub type MemberHasText = dyn Fn(&str) -> bool + Send + Sync;");
    expect(repository).toContain("pub type MemberHasNumber = dyn Fn(i64) -> bool + Send + Sync;");
    expect(repository).toContain(
      "fn dangling(input: &MemberInput, held: &Held, holds: &MemberHolds) -> Option<MemberReference> {\nif !present(Some(input.team_id.as_str()), |key| holds.team_id.as_ref().is_none_or(|holds| holds(key))) {\nSome(MemberReference::TeamId)\n} else if !present(input.mentor_id.as_deref(), |key| held.records.contains_key(&key.to_ascii_lowercase())) {\nSome(MemberReference::MentorId)\n} else if !present(input.badge_code.as_deref(), |key| holds.badge_code.as_ref().is_none_or(|holds| holds(key))) {\nSome(MemberReference::BadgeCode)\n} else if !present(input.desk_number, |key| holds.desk_number.as_ref().is_none_or(|holds| holds(key))) {\nSome(MemberReference::DeskNumber)\n} else {\nNone\n}\n}",
    );
  });

  it("takes the app's gate before its own records, in every write that asks another", () => {
    expect(repository).toContain(
      "async fn create(&self, input: MemberInput) -> Result<MemberCreated, MemberStorageError> {\nlet _gate = self.gate();\nlet mut held = self.held();",
    );
    // A create, a file of them, a replace and a revise.
    expect(repository.match(/let _gate = self\.gate\(\);/g)).toHaveLength(4);
    // Pointed at by its own kind alone: a remove asks nobody else, and takes no gate.
    expect(repository).toContain(
      "async fn remove<E: Send>(&self, key: MemberKey) -> Result<MemberRemoved<E>, MemberStorageError> {\nlet mut held = self.held();",
    );
  });

  it("is the same records in a copy, which another repository asks", () => {
    expect(repository).toContain(
      "#[derive(Debug, Default, Clone)]\npub struct MemoryMemberRepository {\nheld: std::sync::Arc<Mutex<Held>>,\nasks: MemberAsks,\n}",
    );
    expect(repository).toContain(
      "pub fn pointing(&self, field: &str, key: &serde_json::Value) -> bool {",
    );
    expect(repository).not.toContain("pub fn has(");
  });

  it("is not removed while another member points at it, and is when only itself does", () => {
    expect(repository).toContain(
      ".any(|record| record.mentor_id.as_ref() == Some(key) && record.id != *key)",
    );
    expect(repository).toContain('Some(MemberReferrer { resource: "Member", field: "mentorId" })');
  });

  it("answers a field that names nothing with a 422, in the TypeScript handlers' words", () => {
    expect(handlers).toContain(
      'MemberReference::TeamId => ("teamId", "There is no team with this key"),',
    );
    expect(handlers).toContain(
      'MemberReference::DeskNumber => ("deskNumber", "There is no desk with this key"),',
    );
    expect(handlers).toContain("MemberCreated::Dangling(field) => astray(field),");
    expect(handlers).toContain("MemberUpdated::Dangling(field) => astray(field),");
    expect(handlers).toContain("MemberRevised::Dangling(field) => astray(field),");
  });

  it("lays a write a foreign key refused at the field the key is on, by the key's name", () => {
    const named = foreignKeyFields(member).map(
      (key) => `(${JSON.stringify(key.name)}, MemberReference::`,
    );

    expect(named).toHaveLength(4);
    named.forEach((entry) => expect(postgres).toContain(entry));
    expect(postgres).toContain('matches!(said.code().as_deref(), Some("23503" | "23001"))');
    expect(postgres).toContain("Err(error) => MemberCreated::Dangling(dangling(error)?),");
    expect(postgres).toContain("Err(error) => MemberUpdated::Dangling(dangling(error)?),");
    expect(postgres).toContain(
      "Err(error) => return Ok(MemberRevised::Dangling(dangling(error)?)),",
    );
  });

  it("says which records its example needs made first", () => {
    expect(output.mount?.example?.needs).toEqual([{ field: "teamId", of: "teams" }]);
    expect(output.mount?.asks?.holds?.fields).toEqual([
      { ident: "team_id", of: "teams", integer: false },
      { ident: "badge_code", of: "badges", integer: false },
      { ident: "desk_number", of: "desks", integer: true },
    ]);
  });
});

describe("a resource whose records another points at", () => {
  const output = emitted(team);
  const repository = fileOf(output, "repository.rs");
  const handlers = fileOf(output, "handlers.rs");
  const postgres = fileOf(output, "postgres.rs");

  it("ends a remove of a record that is pointed at as `Referenced`, with what points", () => {
    expect(repository).toContain(
      "pub enum TeamRemoved<E> {\nRemoved,\nRefused(E),\nMissing,\n/// Another record still points at it, and it is still there: what points.\nReferenced(TeamReferrer),\n}",
    );
    expect(repository).toContain(
      "fn remove<E: Send>(&self, key: TeamKey) -> impl Future<Output = Result<TeamRemoved<E>, TeamStorageError>> + Send;",
    );
    // No record of a team points at a team: its own records are not asked.
    expect(repository).toContain(
      "fn referrer(asks: &TeamAsks, key: &TeamKey) -> Option<TeamReferrer> {\nasks.pointed_at.as_ref().and_then(|pointed_at| pointed_at(key))\n}",
    );
  });

  it("asks it last, after the version a remove names", () => {
    const removeIf = repository.slice(repository.indexOf("async fn remove_if"));

    expect(removeIf.indexOf("parting(existing)")).toBeLessThan(removeIf.indexOf("referrer("));
  });

  it("tells another repository whether it has a record, in whatever case its uuid is", () => {
    expect(repository).toContain(
      "pub fn has(&self, key: &str) -> bool {\nself.held().records.contains_key(&key.to_ascii_lowercase())\n}",
    );
  });

  it("answers a remove that is refused with a 409 that says what points", () => {
    expect(handlers).toContain("Referenced { by: TeamReferrer },");
    expect(handlers).toContain("TeamAnswer::Refused(TeamProblem::Referenced { .. }) => 409,");
    expect(handlers).toContain(
      "TeamRemoved::Referenced(by) => TeamAnswer::Refused(TeamProblem::Referenced { by }),",
    );
    expect(handlers).toContain("return Ok(removed_as(repository.remove(key).await?));");
    expect(handlers).not.toContain("astray");
  });

  it("knows every name the foreign key from a member may have", () => {
    const names = referrersOf("Team").flatMap(constraintsFrom);

    expect(names.length).toBeGreaterThan(0);
    names.forEach((name) =>
      expect(postgres).toContain(
        `(${JSON.stringify(name)}, TeamReferrer { resource: "Member", field: "teamId" }),`,
      ),
    );
    // Made again where the database ended it for another remove's sake: each of the
    // three writes that hold a row and ask for another is.
    expect(postgres).toContain(
      [
        "Err(error) => referenced(error).map(TeamRemoved::Referenced),",
        "};",
        "",
        "match answered {",
        "Err(error) if left > 0 && ended(&error) => left -= 1,",
      ].join("\n"),
    );
    expect(postgres.split("let mut left = AGAIN;")).toHaveLength(4);
    expect(postgres).toContain("return Ok(TeamRemoved::Referenced(referenced(error)?));");
  });

  it("describes the 409, and what is in its body", () => {
    const openapi = fileOf(output, "openapi.rs");

    expect(openapi).toContain("Another record still points at the team, which was not deleted.");
    expect(openapi).toMatch(/"const": ?"referenced"/);
  });

  it("is told by the app what of the others to ask", () => {
    expect(output.mount?.shared).toBe(true);
    expect(output.mount?.asks).toEqual({
      type: "TeamAsks",
      pointedAt: {
        referrer: "TeamReferrer",
        key: "TeamKey",
        integer: false,
        by: [{ by: "members", resource: "Member", field: "teamId" }],
      },
    });
  });
});

describe("whole-number and text keys", () => {
  it("are asked about as what they are", () => {
    expect(fileOf(emitted(desk), "repository.rs")).toContain(
      "pub fn has(&self, key: i64) -> bool {\nself.held().records.contains_key(&key)\n}",
    );
    expect(fileOf(emitted(badge), "repository.rs")).toContain(
      "pub fn has(&self, key: &str) -> bool {\nself.held().records.contains_key(key)\n}",
    );
  });
});

describe("a record that points at one of its own kind, alone", () => {
  // What `formation resource` can generate: a schema read alone may point at
  // its own kind, and at nothing else.
  const node = derived(
    "Node",
    [
      field("slug", text),
      field("parent", text, { nullable: true, references: { resource: "Node" } }),
    ],
    { key: "slug" },
  );
  const output = emitted(node);
  const repository = fileOf(output, "repository.rs");

  it("finds the record a create names among its own, the one being made included", () => {
    expect(repository).toContain(
      "fn dangling(input: &NodeInput, held: &Held, own: Option<&NodeKey>) -> Option<NodeReference> {\nif !present(input.parent.as_deref(), |key| own.is_some_and(|own| own == key) || held.records.contains_key(key)) {",
    );
    expect(repository).toContain("if let Some(field) = dangling(&input, &held, Some(&key)) {");
    expect(repository).toContain("if let Some(field) = dangling(&input, &held, None) {");
  });

  it("asks no other repository, and is told nothing by the app", () => {
    expect(repository).not.toMatch(/NodeAsks|gate/);
    expect(output.mount?.asks).toBeUndefined();
    expect(output.mount?.shared).toBeUndefined();
  });
});

describe("the app of resources that point at each other", () => {
  const mounted = [team, badge, desk, member].flatMap((resource) => {
    const mount = emitted(resource).mount;

    return mount === undefined ? [] : [mount];
  });
  const app = composeAxumApp(mounted, { resources: "crate::resources", database: true });

  it("hands each in-memory repository copies of the others to ask", () => {
    expect(app).toContain("pub fn memory_repositories() -> MemoryRepositories {");
    expect(app).toContain("let repositories = memory_repositories();");
    expect(app).toContain("crate::resources::teams::routes::team_routes(repositories.teams,");
    expect(app).toContain(
      "team_id: Some(std::sync::Arc::new({\nlet other = made.teams.clone();\n\nmove |key: &str| other.has(key)\n})),",
    );
    expect(app).toContain("move |key: i64| other.has(key)");
    expect(app).toContain(
      'if by_1.pointing("teamId", &key) {\nSome(crate::resources::teams::repository::TeamReferrer { resource: "Member", field: "teamId" })',
    );
    // The one gate, handed to every repository that asks, the last one moved.
    expect(app.match(/gate: gate\.clone\(\),/g)).toHaveLength(3);
    expect(app).toContain("gate,\n}),");
  });

  it("lists the example that needs a team apart, with what it needs", () => {
    const examples = app.slice(
      app.indexOf("pub fn examples()"),
      app.indexOf("pub struct ExampleNeed"),
    );

    expect(examples).not.toContain("member_example");
    expect(app).toContain('needs: &[ExampleNeed { field: "teamId", of: "teams" }],');
  });

  it("declares the list of them in an app of resources that point at nothing, empty", () => {
    // The first of them alone, with what it asks of the others left out and
    // that its records are shared: left out, which is how a resource that
    // points at nothing is mounted.
    const plain = composeAxumApp(
      mounted.slice(0, 1).map(({ asks: _asks, shared: _shared, ...alone }) => alone),
      { resources: "crate::resources", database: true },
    );

    expect(plain).toContain("pub fn linked() -> Vec<LinkedExample> {\nVec::new()\n}");
    expect(plain).not.toContain("memory_repositories");
    expect(plain).toContain("crate::resources::teams::repository::MemoryTeamRepository::new()");
  });
});
