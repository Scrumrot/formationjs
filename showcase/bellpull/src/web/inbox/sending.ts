import type { FailureKind, SubmitOutcome } from "./kinds";
import { notSent } from "./words";

/** What a generated client's `create` answers. */
export type CreateReply<T> =
  | Readonly<{ kind: "created"; record: T }>
  | Readonly<{ kind: "invalid"; issues: NonNullable<SubmitOutcome> }>
  | Readonly<{ kind: FailureKind }>;

/**
 * What a client's `create` came to, as a generated form's `onSubmit` is to say it.
 *
 * Formation gap: the form and the client are both generated, and that the reply
 * of one is what the other wants is left to each screen that puts them together.
 */
export const outcomeOf = <T>(
  reply: CreateReply<T>,
  forbidden: string,
  onCreated: (record: T) => void,
): SubmitOutcome => {
  switch (reply.kind) {
    case "created":
      onCreated(reply.record);
      return undefined;
    case "invalid":
      // The form puts each beside the field it is about.
      return reply.issues;
    case "forbidden":
    case "unauthenticated":
    case "too_large":
    case "unreachable":
    case "unexpected":
      // About no field, so under the form as a whole.
      return [{ path: "", message: notSent(reply.kind, forbidden) }];
  }
};
