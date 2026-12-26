import type { Access, ExampleBodies, Grant, Operation, Resource } from "@formationjs/resource";
import { exampleOf, operations, refusedOf, rolesNamed, supports } from "@formationjs/resource";
import { CALLER_PATH } from "@formationjs/server-kit";

/**
 * What a project says of itself, for a run that goes through its app in a
 * browser: its resources, an example of each, who may do what.
 *
 * A service in TypeScript publishes all of this from its app module
 * (`emit-app.ts` in `@formationjs/server-kit`), and a run imports it. A Rust
 * one publishes the same from its own (`src/app.rs`), where nothing in a
 * browser's run can import it. So a Rust project's run asks here, and is
 * answered from the config and the schemas both halves were generated from.
 * The names and the shapes are the TypeScript module's, so that one set of
 * tests reads either; a test holds the two equal.
 *
 * Not written into the project by a sync: it would be a module of test data
 * in every Rust project with an app, the ones with no such run included.
 */

export type PublishedGrant = "anyone" | "signed-in" | readonly string[];

export type PublishedExample = Readonly<{
  /** The path the resource is served under: one of `resources`. */
  resource: string;
  key: string;
  operations: readonly Operation[];
  bodies: ExampleBodies;
  refused: readonly Readonly<{ field: string; that: string; value?: unknown }>[];
}>;

export type Published = Readonly<{
  resources: readonly string[];
  /** The ones whose list can be read. */
  listable: readonly string[];
  /** Every example that can be sent as it stands. */
  examples: readonly PublishedExample[];
  /** And every one that needs another resource's record first. */
  linked: readonly (PublishedExample &
    Readonly<{ needs: readonly Readonly<{ field: string; of: string }>[] }>)[];
  authentication: string | undefined;
  callerPath: string | undefined;
  grants: Readonly<
    Record<string, Readonly<Partial<Record<Operation, PublishedGrant>>> | undefined>
  >;
  roles: readonly string[];
}>;

const grantSaid = (grant: Grant): PublishedGrant =>
  grant.kind === "roles" ? grant.roles : grant.kind;

/** One resource's example with what it needs of the others, or nothing where none could be made. */
const exampled = (resource: Resource, served: readonly string[]): Published["linked"] => {
  // As the Rust emitter asks, which has no validator to try an example on.
  const example =
    supports(resource, "create") || supports(resource, "update") ? exampleOf(resource) : undefined;

  return example?.kind !== "made"
    ? []
    : [
        {
          resource: resource.slug,
          key: resource.key.name,
          operations: resource.operations,
          bodies: example.bodies,
          refused: refusedOf(resource, example.bodies),
          needs: example.needs
            .filter((need) => served.includes(need.to.slug))
            .map((need) => ({ field: need.field, of: need.to.slug })),
        },
      ];
};

/** All of it, from the resources as read and who may do what to each. */
export const publishedFrom = (
  stated: readonly Readonly<{ resource: Resource; access?: Access }>[],
  auth: string | undefined,
): Published => {
  const resources = stated.map(({ resource }) => resource.slug);
  const examples = stated.flatMap(({ resource }) => exampled(resource, resources));

  return {
    resources,
    listable: stated.flatMap(({ resource }) => (supports(resource, "list") ? [resource.slug] : [])),
    examples: examples.flatMap(({ needs, ...example }) => (needs.length === 0 ? [example] : [])),
    linked: examples.filter(({ needs }) => needs.length > 0),
    authentication: auth,
    callerPath: auth === undefined ? undefined : CALLER_PATH,
    grants: Object.fromEntries(
      stated.flatMap(({ resource, access }) =>
        access === undefined
          ? []
          : [
              [
                resource.slug,
                Object.fromEntries(
                  operations.flatMap((operation) => {
                    const grant = access[operation];

                    return grant === undefined ? [] : [[operation, grantSaid(grant)]];
                  }),
                ),
              ],
            ],
      ),
    ),
    roles: [
      ...new Set(stated.flatMap(({ access }) => (access === undefined ? [] : rolesNamed(access)))),
    ].sort(),
  };
};
