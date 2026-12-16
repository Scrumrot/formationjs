import type { RemoteList, RemotePaging, RemoteRecord, RemoteRoutes } from "@formationjs/core";
import { tsString } from "@formationjs/core";
import type { Operation } from "@formationjs/resource";

/**
 * The parts of a client that differ where the routes are somebody else's.
 *
 * What a caller is handed does not: the same methods and the same kinds of
 * reply, so that a page cannot tell whose API it is drawn from. Everything
 * here turns one API's way of paging, wrapping and refusing into those.
 */

/** How an answer is told from a refusal: by the statuses the document gives it. */
const isNot = (statuses: readonly number[]): string =>
  statuses.length === 1
    ? `reply.response.status !== ${String(statuses[0])}`
    : `![${statuses.join(", ")}].includes(reply.response.status)`;

/** A member of a decoded answer, or the answer itself. */
const held = (value: string, at: string | undefined): string =>
  at === undefined ? value : `(isObject(${value}) ? ${value}[${tsString(at)}] : undefined)`;

/**
 * Whether a list says how many records there are: the answer counts them, or
 * it is all of them and they can be counted.
 */
export const countsItself = (list: RemoteList): boolean =>
  list.total !== undefined || list.paging.kind === "whole";

/**
 * How many records a page is asked for. No more than the API gives at once:
 * asked for more, many answer with fewer and say nothing, and a short page is
 * what the end of a list looks like.
 */
const limitLine = (paging: RemotePaging): readonly string[] =>
  paging.kind === "whole"
    ? []
    : [
        paging.most === undefined
          ? "const limit = query.limit;"
          : `const limit = query.limit === undefined ? undefined : Math.min(query.limit, ${paging.most});`,
      ];

const pagingParameters = (paging: RemotePaging): readonly string[] => {
  switch (paging.kind) {
    case "whole":
      return [];
    case "offset":
      return [
        `...(limit === undefined ? [] : [[${tsString(paging.limit)}, String(limit)]]),`,
        `...(query.offset === undefined ? [] : [[${tsString(paging.offset)}, String(query.offset)]]),`,
      ];
    case "page":
      return [
        // Without a limit there is no telling which page an offset is on.
        "...(limit === undefined",
        "  ? []",
        "  : [",
        `[${tsString(paging.size)}, String(limit)],`,
        `[${tsString(paging.page)}, String(Math.floor((query.offset ?? 0) / limit)${
          paging.first === 0 ? "" : ` + ${paging.first}`
        })],`,
        "]),",
      ];
  }
};

const listMethod = (list: RemoteList): readonly string[] => [
  "list: async (query = {}) => {",
  ...(list.paging.kind === "whole"
    ? [`const reply = await call(() => collection, "GET");`]
    : [
        ...limitLine(list.paging),
        "const params = new URLSearchParams([",
        ...pagingParameters(list.paging),
        "]).toString();",
        'const reply = await call(() => (params === "" ? collection : `${collection}?${params}`), "GET");',
      ]),
  "",
  `if (reply.kind === "unreachable") return reply;`,
  ...REFUSED,
  `if (${isNot(list.statuses)}) return unexpected(reply.response);`,
  "",
  `const page = await pageIn(reply.response${
    list.paging.kind === "whole"
      ? ", query"
      : countsItself(list)
        ? ""
        : ", { limit, offset: query.offset }"
  });`,
  "",
  `return page === UNDECODED ? unexpected(reply.response) : { kind: "ok", page };`,
  "},",
];

// Whether an API asks who is calling is not always in its document, and a
// page that had no word for a 401 would call it a fault of the network.
const REFUSED: readonly string[] = [
  `if (reply.response.status === 401) return { kind: "unauthenticated" };`,
  `if (reply.response.status === 403) return { kind: "forbidden" };`,
];

const BODY_REFUSED: readonly string[] = [
  `if (reply.response.status === 413) return { kind: "too_large" };`,
  "if (reply.response.status === 400 || reply.response.status === 422) {",
  `return { kind: "invalid", issues: await issuesIn(reply.response) };`,
  "}",
];

const NOT_FOUND = `if (reply.response.status === 404) return { kind: "not_found" };`;

const answered = (route: RemoteRecord, kind: string): readonly string[] => [
  `if (${isNot(route.statuses)}) return unexpected(reply.response);`,
  "",
  // The member is said at each call, since one operation of an API may wrap
  // its record and the next not.
  `const record = await recordIn(reply.response${
    route.record === undefined ? "" : `, ${tsString(route.record)}`
  });`,
  "",
  `return record === UNDECODED ? unexpected(reply.response) : { kind: "${kind}", record };`,
  "},",
];

export const remoteMethods = (
  routes: RemoteRoutes,
  keyGuard: readonly string[],
): Readonly<Record<Operation, readonly string[]>> => ({
  list: routes.list === undefined ? [] : listMethod(routes.list),
  read:
    routes.read === undefined
      ? []
      : [
          "read: async (id) => {",
          ...keyGuard,
          `const reply = await call(() => one(id), "GET");`,
          "",
          `if (reply.kind === "unreachable") return reply;`,
          ...REFUSED,
          NOT_FOUND,
          ...answered(routes.read, "found"),
        ],
  create:
    routes.create === undefined
      ? []
      : [
          "create: async (body) => {",
          `const reply = await call(() => collection, "POST", body);`,
          "",
          `if (reply.kind === "unreachable") return reply;`,
          ...REFUSED,
          ...BODY_REFUSED,
          `if (reply.response.status === 409) return { kind: "conflict" };`,
          ...answered(routes.create, "created"),
        ],
  update:
    routes.update === undefined
      ? []
      : [
          "update: async (id, body) => {",
          ...keyGuard,
          `const reply = await call(() => one(id), "${routes.update.method}", body);`,
          "",
          `if (reply.kind === "unreachable") return reply;`,
          ...REFUSED,
          ...BODY_REFUSED,
          NOT_FOUND,
          `if (reply.response.status === 409) return { kind: "conflict" };`,
          ...answered(routes.update, "replaced"),
        ],
  delete:
    routes.delete === undefined
      ? []
      : [
          "remove: async (id) => {",
          ...keyGuard,
          `const reply = await call(() => one(id), "DELETE");`,
          "",
          `if (reply.kind === "unreachable") return reply;`,
          ...REFUSED,
          NOT_FOUND,
          "",
          `return ${isNot(routes.delete.statuses)} ? unexpected(reply.response) : { kind: "removed" };`,
          "},",
        ],
});

/** The readers those methods call, beside `decode` and `isObject`, which every client has. */
export const remoteReaders = (
  routes: RemoteRoutes,
  types: Readonly<{ wire: string; page: string; issue: string }>,
): Readonly<{ record: readonly string[]; page: readonly string[]; issues: readonly string[] }> => {
  const list = routes.list;
  const whole = list?.paging.kind === "whole";
  const counted = list === undefined || countsItself(list);

  return {
    record: [
      "/**",
      " * A record out of a response, from the member that holds it where one does, or",
      " * `UNDECODED` when what came back is not one. That it is an object is all that is",
      " * asked: whether its fields are what the document says is not looked at here.",
      " */",
      `const recordIn = async (response: Response, at?: string): Promise<${types.wire} | typeof UNDECODED> => {`,
      "const answer = await decode(response);",
      "const value = at === undefined ? answer : isObject(answer) ? answer[at] : undefined;",
      "",
      `return isObject(value) ? typed<${types.wire}>(value) : UNDECODED;`,
      "};",
      "",
    ],
    page:
      list === undefined
        ? []
        : [
            "/**",
            ...(whole
              ? [
                  " * A page out of a response. This API answers with every record there is and",
                  " * cannot be asked for some of them, so the page is cut out of them here.",
                ]
              : counted
                ? [" * A page out of a response: a list of objects, and how many there are in all."]
                : [
                    " * A page out of a response. This API does not say how many records there are. A",
                    " * page with room left in it is the last one, and they are then counted. After a",
                    " * full one there may be more, so `total` is one more than has been seen.",
                  ]),
            " */",
            "const pageIn = async (",
            "response: Response,",
            ...(whole || !counted
              ? [
                  "{ limit, offset = 0 }: Readonly<{ limit?: number | undefined; offset?: number | undefined }>,",
                ]
              : []),
            `): Promise<OnTheWire<${types.page}> | typeof UNDECODED> => {`,
            "const answer = await decode(response);",
            `const items = ${held("answer", list.items)};`,
            ...(whole
              ? [
                  "",
                  "return Array.isArray(items) && items.every(isObject)",
                  `? typed<OnTheWire<${types.page}>>({`,
                  "items: items.slice(offset, limit === undefined ? undefined : offset + limit),",
                  "total: items.length,",
                  "})",
                  ": UNDECODED;",
                ]
              : !counted
                ? [
                    "",
                    "if (!Array.isArray(items) || !items.every(isObject)) return UNDECODED;",
                    "",
                    "const seen = offset + items.length;",
                    "const full = limit !== undefined && items.length >= limit;",
                    "",
                    `return typed<OnTheWire<${types.page}>>({ items, total: full ? seen + 1 : seen });`,
                  ]
                : [
                    `const total = ${held("answer", list.total)};`,
                    "",
                    `return Array.isArray(items) && items.every(isObject) && typeof total === "number"`,
                    `? typed<OnTheWire<${types.page}>>({ items, total })`,
                    ": UNDECODED;",
                  ]),
            "};",
            "",
          ],
    issues: [
      "/**",
      " * What an API that is not ours says is wrong with a body. Every API says it in a",
      " * shape of its own, so it is one issue about the whole, in the API's own words",
      " * where they are in one of the usual places.",
      " */",
      `const issuesIn = async (response: Response): Promise<readonly ${types.issue}[]> => {`,
      "const value = await decode(response);",
      `const said = ["detail", "message", "error", "title"].flatMap((name) => {`,
      "const words = isObject(value) ? value[name] : undefined;",
      "",
      `return typeof words === "string" && words !== "" ? [words] : [];`,
      "});",
      "",
      `return [{ path: "", message: said[0] ?? "The API did not accept this." }];`,
      "};",
      "",
    ],
  };
};
