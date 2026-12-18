import type {
  Meeting,
  MeetingCreateReply,
  MeetingListReply,
  MeetingReadReply,
  MeetingUpdateReply,
  MeetingWire,
} from "./generated/meetings";
import type { Order, OrderWire } from "./generated/orders";
import type { Product, ProductClient, ProductFilter, ProductWire } from "./generated/products";

// Never run. Like `./clients`, this file exists to be typechecked: the
// generated client claims to type a reply as what arrives, which is JSON, and
// not as what the server held, and each line below is that claim stated to the
// compiler. Reading the client's source would show that a mapped type is
// *there*; only the compiler can say that it maps what it should and nothing
// else, on the types a real schema infers.
//
// It is here because of what the other typing allowed. A meeting's `startsAt`
// is a `Date` on the server and ISO text in a reply. Typed as the server's
// record, `reply.record.startsAt.getTime()` compiled, and threw when it ran.

/**
 * `true` only when the two are one type. Assignable both ways is not enough:
 * `any` is assignable both ways to everything, and a mapping that had lost its
 * way would pass.
 */
type Same<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** The record a reply of one kind carries. */
type Carried<Reply, Kind> =
  Extract<Reply, { kind: Kind }> extends { record: infer Held } ? Held : never;

// ---- A list is narrowed by its own fields, and by nothing else -----------------

// By a value: the text, the whole number and the choice among words; not the
// fraction, the list, the date or the stamps. And to a range, under the name
// of each end's own parameter: the whole number and the fraction as numbers,
// the day and the stamps as the text a query carries; not the text, the choice
// or the list. And what the text contains, for the text a person types: not
// the choice among words. A filter the routes would refuse as "not something
// this list can be narrowed by" is one a caller cannot write.
export const filterIsTheFieldsThatHaveAPlainEqualAndTheEndsOfEachRange: Same<
  ProductFilter,
  {
    readonly sku?: string;
    readonly name?: string;
    readonly stock?: number;
    readonly status?: string;
    readonly "price.from"?: number;
    readonly "price.to"?: number;
    readonly "stock.from"?: number;
    readonly "stock.to"?: number;
    readonly "releasedOn.from"?: string;
    readonly "releasedOn.to"?: string;
    readonly "createdAt.from"?: string;
    readonly "createdAt.to"?: string;
    readonly "updatedAt.from"?: string;
    readonly "updatedAt.to"?: string;
    readonly "sku.contains"?: string;
    readonly "name.contains"?: string;
  }
> = true;

/** What the client's `list` takes. */
type ListQuery = NonNullable<Parameters<ProductClient["list"]>[0]>;

export const clientTakesThatFilter: Same<ListQuery["filter"], ProductFilter | undefined> = true;

// ---- A Date arrives as text ---------------------------------------------------

// The premise: on the server these are Dates, coerced, plain and stamped alike.
export const serverHoldsDates: Same<
  Pick<Meeting, "startsAt" | "createdAt" | "updatedAt">,
  { startsAt: Date; createdAt: Date; updatedAt: Date }
> = true;

export const everyDateArrivesAsText: Same<
  Pick<MeetingWire, "startsAt" | "createdAt" | "updatedAt">,
  { startsAt: string; createdAt: string; updatedAt: string }
> = true;

// An optional one stays optional: text when it is there, and not `undefined`
// in a key that is there, which `exactOptionalPropertyTypes` tells apart.
export const optionalDateStaysOptional: Same<
  Pick<MeetingWire, "endsAt" | "remindAt">,
  { endsAt?: string; remindAt?: string }
> = true;

// ---- Nothing else moves -------------------------------------------------------

type MeetingDates = "startsAt" | "endsAt" | "remindAt" | "createdAt" | "updatedAt";

// The key the server adds, the defaults it fills in, and null where null is
// the blank: each as the server types it.
export const theRestIsAsHeld: Same<
  Omit<MeetingWire, MeetingDates>,
  { [Key in Exclude<keyof Meeting, MeetingDates>]: Meeting[Key] }
> = true;

// A record with no Date in it is the same record on both sides: a nested
// object, a list of them and an added key (an order), a text array and
// defaults (a product). Stated both ways, since `Same` would also object to a
// type that is merely written differently.
export const orderArrivesAsHeld = (held: Order): OrderWire => held;
export const orderIsHeldAsItArrives = (arrived: OrderWire): Order => arrived;
export const productArrivesAsHeld = (held: Product): ProductWire => held;
export const productIsHeldAsItArrives = (arrived: ProductWire): Product => arrived;

// ---- Every reply that carries a record ------------------------------------------

export const readCarriesIt: Same<Carried<MeetingReadReply, "found">, MeetingWire> = true;
export const createCarriesIt: Same<Carried<MeetingCreateReply, "created">, MeetingWire> = true;
export const replaceCarriesIt: Same<Carried<MeetingUpdateReply, "replaced">, MeetingWire> = true;

// The page too, whose own type is the server's: through an object, a readonly
// array, and into each record.
type Listed = Extract<MeetingListReply, { kind: "ok" }>["page"];

export const pageCarriesIt: Same<Listed["items"], readonly MeetingWire[]> = true;
export const pageKeepsItsCount: Same<Listed["total"], number> = true;

// ---- The call that used to compile ----------------------------------------------

export const dateIsReadAsText = (record: MeetingWire): string => record.startsAt.slice(0, 10);

export const dateIsRevivedByTheCaller = (record: MeetingWire): Date => new Date(record.startsAt);

export const dateHasNoDateMethods = (record: MeetingWire): unknown =>
  // If this line ever compiles again, a reply is being typed as the server's
  // record, and the directive below fails the build for having nothing to do.
  // @ts-expect-error `getTime` is a Date's method, and what arrived is text.
  record.startsAt.getTime();
