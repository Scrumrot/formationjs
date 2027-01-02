import type { Resource } from "@formationjs/resource";
import { narrowsList, supports } from "@formationjs/resource";

import { issueType, refusesRequests } from "./emit-handlers.js";
import { takesCsv } from "./emit-import.js";
import type { PageRoutes } from "./emit-repository.js";
import { filterType, pageType, sortType } from "./emit-repository.js";
import type { ServerNames } from "./names.js";
import { MODEL_MODULE } from "./names.js";

/**
 * The types module: what a list is asked for and what it answers with, and
 * what a refused request says, declared with nothing that runs beside them.
 *
 * Beside TypeScript routes these are declared where they are used: the filter,
 * the sort and the page by the repository module, an issue by the handlers
 * module. A client imports them from there as types, which costs a browser
 * nothing. Beside routes in another language neither module is written, and
 * neither should be: an in-memory repository and handlers nobody mounts are a
 * second server in the folder a front end is built from. This module is what
 * a client is typed by there.
 *
 * It writes no declaration of its own. Each is the text the repository's and
 * the handlers' emitters write, from the functions they write it with, so
 * that what a client is compiled against is the same whichever language its
 * routes are in, and a change to one is a change to both.
 *
 * The list query is not here. It is what a repository is handed, the limit
 * and the offset among it, and nothing a browser is sent names it.
 */

/** The types the module declares for this resource, in the order it declares them. */
export const typesExports = (resource: Resource, names: ServerNames): readonly string[] => [
  ...(narrowsList(resource) ? [names.filterType] : []),
  ...(supports(resource, "list") ? [names.sortType, names.pageType] : []),
  ...(refusesRequests(resource) ? [names.issueType] : []),
  ...(takesCsv(resource) ? [names.rowIssueType] : []),
];

/**
 * The module's text, or `undefined` for a resource that has none of them to
 * declare: one that is only read by key and removed lists nothing and is sent
 * nothing it could refuse. No file is written for that one, since an empty
 * module is a file somebody opens to find out why it is there.
 *
 * `routes` says whose routes the page is answered by, which is what the
 * page's declaration turns on (`pageType`).
 */
export const emitTypes = (
  resource: Resource,
  names: ServerNames,
  routes: PageRoutes,
): string | undefined =>
  typesExports(resource, names).length === 0
    ? undefined
    : [
        // For the page, which is of records. An issue is of nothing but text.
        ...(supports(resource, "list")
          ? [
              `import type { ${names.recordType} } from "./${MODEL_MODULE}";`,
              "",
              ...filterType(resource, names),
              ...sortType(resource, names),
              ...pageType(resource, names, routes),
            ]
          : []),
        ...issueType(resource, names),
      ].join("\n");
