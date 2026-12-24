import type { Api } from "../pages";
import { readAll } from "./follow";
import type { Read } from "./follow";
import { kinds } from "./kinds";
import type { KindedAnswer } from "./timeline";

// The answers of every kind, which are a list for each: one read of all of
// those that were asked for.
//
// Formation gap: no list spans resources. That is also why these are read and
// not followed: a stream for each kind would soon be more connections than a
// browser has.

/** `asked` is the paths questions ask for. One this app has no form for has no list to read. */
export const readAnswers = async (
  api: Api,
  asked: readonly string[],
  where: Readonly<{ threadId?: string }>,
): Promise<Read<KindedAnswer>> => {
  const reads = await Promise.all(
    [...new Set(asked)].flatMap((path) => {
      const kind = kinds.get(path);

      return kind === undefined
        ? []
        : [
            readAll(kind.clientFor(api).list, where).then((read): Read<KindedAnswer> =>
              read.kind === "read"
                ? { kind: "read", records: read.records.map((record) => ({ path, record })) }
                : read,
            ),
          ];
    }),
  );

  return (
    reads.find((read) => read.kind === "failed") ?? {
      kind: "read",
      records: reads.flatMap((read) => (read.kind === "read" ? read.records : [])),
    }
  );
};
