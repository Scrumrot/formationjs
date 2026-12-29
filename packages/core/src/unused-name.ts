/**
 * A name for something a generated module declares or imports, which nothing
 * else in that module has: `wanted` where it is free, and otherwise the first
 * of `otherwise(wanted)`, `otherwise(otherwise(wanted))` and so on that is.
 *
 * A module that is about every resource at once (the app, the pages) puts
 * names from many places in one scope: what each resource exports, what a
 * library exports, and what the module declares itself. Each is made from a
 * resource's name by a rule of its own, so two can come out alike: the page
 * of a `TaskList` and the list page of a `Task` are both `TaskListPage`, and a
 * resource called `Graph` exports the `createGraphRoutes` the graph's own
 * module exports. Two imports of one name, or an import and a declaration, is
 * a module that does not compile.
 *
 * A name that is the resource's own is not changed to step round another:
 * what a resource's folder exports is what an app's own files import. So the
 * one that gives way is the name nobody outside the module can see: a local,
 * or what an import is called here (`import { a as b }`). Asked of every such
 * name, with everything else in scope as `taken`, the module cannot say one
 * name twice whatever a resource is called.
 *
 * `otherwise` is expected to make a new name each time. One that hands back
 * a name already tried would go round for good, so from there on the name is
 * given an underscore instead, which ends it: `taken` is a list with an end.
 */
export const unusedName = (
  wanted: string,
  taken: readonly string[],
  otherwise: (name: string) => string,
): string => untried(wanted, taken, otherwise, []);

const untried = (
  wanted: string,
  taken: readonly string[],
  otherwise: (name: string) => string,
  tried: readonly string[],
): string => {
  if (!taken.includes(wanted)) return wanted;

  const next = otherwise(wanted);

  return untried(next === wanted || tried.includes(next) ? `${wanted}_` : next, taken, otherwise, [
    ...tried,
    wanted,
  ]);
};
