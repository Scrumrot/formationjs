import { bookingForm, bookingInitialValues } from "@generated/BookingForm";
import type { BookingValues } from "@generated/BookingForm";
import { consentForm, consentInitialValues } from "@generated/ConsentForm";
import type { ConsentValues } from "@generated/ConsentForm";
import { deliveryForm, deliveryInitialValues } from "@generated/DeliveryForm";
import type { DeliveryValues } from "@generated/DeliveryForm";
import { newPetForm, newPetInitialValues } from "@generated/NewPetForm";
import type { NewPetValues } from "@generated/NewPetForm";
import { orderForm, orderInitialValues } from "@generated/OrderForm";
import type { OrderValues } from "@generated/OrderForm";
import { profileForm, profileInitialValues } from "@generated/ProfileForm";
import { sharingForm, sharingInitialValues } from "@generated/SharingForm";
import type { SharingValues } from "@generated/SharingForm";
import { visitForm, visitInitialValues } from "@generated/VisitForm";
import type { VisitValues } from "@generated/VisitForm";
import type { ProfilePath, ProfileValues } from "@generated/ProfileForm";

/**
 * How the specs reach a form's state when TanStack Form holds it. Same shape
 * as the zustand harness; see that file for why this layer exists.
 */

/**
 * What a field that is both optional and nullable holds while blank. TanStack
 * Form has no rule of its own, so the generator's applies: `null`.
 */
export const blanks = { optionalNullable: null } as const;

// The slice of a TanStack Form `FormApi` the harness uses, with the values
// type as the only thing that varies.
type FormOf<Values> = Readonly<{
  state: Readonly<{ values: Values }>;
  reset: (values?: Values) => void;
}>;

const stateOf = <Values>(form: FormOf<Values>, blank: Values) => ({
  values: (): Values => form.state.values,
  // TanStack Form's `reset(next)` also makes `next` the new default, so a bare
  // `reset()` after a seeded test would return to the seed. Every reset here
  // names where it is going.
  reset: (values: Values = blank): void => form.reset(values),
});

export const order = stateOf<OrderValues>(orderForm, orderInitialValues);

export const profile = {
  ...stateOf<ProfileValues>(profileForm, profileInitialValues),
  /** An error only the server knows, e.g. "email already registered". */
  setFieldError: (path: ProfilePath, message: string): void => {
    // TanStack Form's own channel for it. Typed by the form's values, whose
    // paths stop at a union where `ProfilePath` reaches inside one; hence the
    // plain-string view, like the generated hooks'.
    const untyped = profileForm as unknown as Readonly<{
      setErrorMap: (
        errors: Readonly<{ onServer: Readonly<{ fields: Readonly<Record<string, string>> }> }>,
      ) => void;
    }>;

    untyped.setErrorMap({ onServer: { fields: { [path]: message } } });
  },
};

export const newPet = stateOf<NewPetValues>(newPetForm, newPetInitialValues);

export const booking = stateOf<BookingValues>(bookingForm, bookingInitialValues);

export const consent = stateOf<ConsentValues>(consentForm, consentInitialValues);

export const delivery = stateOf<DeliveryValues>(deliveryForm, deliveryInitialValues);

export const sharing = stateOf<SharingValues>(sharingForm, sharingInitialValues);

export const visit = stateOf<VisitValues>(visitForm, visitInitialValues);
