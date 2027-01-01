import type { Operation, RecordScopes, Resource } from "@formationjs/resource";
import { closedWhereUnstated, isGuarded, managedWith, supports } from "@formationjs/resource";
import type { Guard, Kept } from "@formationjs/server-kit";
import { namesCaller } from "@formationjs/server-kit";

/** A resource with the rules its project states for it, as far as it states any. */
export type Ruled<G extends Pick<Guard, "access"> = Pick<Guard, "access">> = Readonly<{
  resource: Resource;
  access?: G | undefined;
  records?: RecordScopes | undefined;
}>;

const listed = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ");

/** The rules as they are generated: with a grant for every operation there is, or none at all. */
export const guardOf = <G extends Pick<Guard, "access">>({
  resource,
  access,
}: Ruled<G>): G | undefined => {
  if (access === undefined) return undefined;

  const closed = closedWhereUnstated(access.access, resource.operations);

  return isGuarded(closed) ? { ...access, access: closed } : undefined;
};

/**
 * What needs the name of whoever is calling, in an operation that asks nobody
 * for theirs. The CLI refuses each where it reads the config, and an emitter
 * called without it is handed whatever it is handed. What was generated would
 * answer such a request 403, whoever sent it.
 */
export const unasked = (
  { resource, records }: Ruled,
  guard: Pick<Guard, "access"> | undefined,
  kept: Kept | undefined,
): readonly string[] => {
  const named = namesCaller(kept);
  const open = (["list", "read", "create", "update", "delete"] as const).filter(
    (operation: Operation) =>
      supports(resource, operation) &&
      named[operation] &&
      (guard === undefined || guard.access[operation]?.kind === "anyone"),
  );
  const stamped = managedWith(resource, "created-by").map((entry) => entry.name);

  return open.length === 0
    ? []
    : [
        `"${resource.name}" goes by who is calling (${[
          ...(records === undefined ? [] : ['"records"']),
          ...(stamped.length === 0 ? [] : [`${listed(stamped)}, "x-formation-caller"`]),
        ].join(
          " and ",
        )}), and nobody is asked who they are to ${open.join(", ")}. Say who may under "access": "signed-in", or a list of roles.`,
      ];
};
