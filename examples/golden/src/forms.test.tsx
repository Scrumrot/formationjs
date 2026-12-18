import { BookingForm } from "@generated/BookingForm";
import { ConsentForm } from "@generated/ConsentForm";
import { DeliveryForm } from "@generated/DeliveryForm";
import { NewPetForm } from "@generated/NewPetForm";
import { OrderForm } from "@generated/OrderForm";
import { ProfileForm } from "@generated/ProfileForm";
import { SharingForm, sharingValuesFrom } from "@generated/SharingForm";
import { VisitForm, visitValuesFrom } from "@generated/VisitForm";
import {
  blanks,
  booking,
  consent,
  delivery,
  newPet,
  order,
  profile,
  sharing,
  visit,
} from "@harness";
import { kit } from "@kit";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The generated forms, rendered and driven the way a person would drive them.
 *
 * Typechecking proves the output compiles; only this proves it *works* — that
 * a keystroke reaches the form's state, a blank submit is refused, and what
 * reaches `onSubmit` is the schema's parsed data. Every query is by role or
 * label, so these also fail if a control loses its accessible name.
 *
 * This one file runs against every target stack (see vitest.config.ts). It
 * names no state library and no UI kit: where an assertion has to look at what
 * is stored it asks `@harness`, and the one question about the kit goes to
 * `@kit`; each target resolves both to its own.
 */

// Each form's state is a module singleton (by design — see the comment in
// any generated state module), so each test hands the next one a clean form.
afterEach(() => {
  cleanup();
  order.reset();
  profile.reset();
  newPet.reset();
  consent.reset();
  booking.reset();
  delivery.reset();
  sharing.reset();
  visit.reset();
});

describe("the test environment", () => {
  it(`draws the forms with ${kit.name}, as this config claims`, () => {
    render(<ConsentForm onSubmit={vi.fn()} />);

    expect(kit.isWhatRendered()).toBe(true);
  });
});

/**
 * The text a control is described by. Read afresh on each call: a kit may keep
 * one element and change its text, or swap a hint for an error element, and
 * either is the same thing to someone using the form.
 */
const descriptionOf = (control: HTMLElement): string =>
  (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join("");

const choose = async (user: ReturnType<typeof userEvent.setup>, label: RegExp, option: string) => {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: option }));
};

describe("OrderForm (from JSON Schema)", () => {
  it("refuses a blank submit and names every gap", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<OrderForm onSubmit={onSubmit} />);
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText("Required")).toBeTruthy();
    expect(screen.getByText("Enter a valid email address")).toBeTruthy();
    expect(screen.getByText("Enter a date and time")).toBeTruthy();
    expect(screen.getByText("Add at least 1 item")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows no errors before the user has done anything", () => {
    render(<OrderForm onSubmit={vi.fn()} />);

    expect(screen.queryByText("Required")).toBeNull();
    expect(screen.queryByText("Enter a valid email address")).toBeNull();
  });

  it("judges a field when it is left, not while the user is still on it", async () => {
    const user = userEvent.setup();

    render(<OrderForm onSubmit={vi.fn()} />);
    await user.click(screen.getByLabelText(/Full name/));
    expect(screen.queryByText("Required")).toBeNull();

    await user.tab();
    expect(await screen.findByText("Required")).toBeTruthy();
    // Only the field that was visited: the rest of the form is still untouched.
    expect(screen.queryByText("Enter a valid email address")).toBeNull();
  });

  it("clears an error as soon as the mistake is fixed", async () => {
    const user = userEvent.setup();

    render(<OrderForm onSubmit={vi.fn()} />);

    const email = screen.getByLabelText(/Email/);

    await user.type(email, "ada");
    await user.tab();
    expect(await screen.findByText("Enter a valid email address")).toBeTruthy();

    await user.type(email, "@example.com");
    expect(screen.queryByText("Enter a valid email address")).toBeNull();
  });

  it("submits the schema's parsed data", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<OrderForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Full name/), "Ada Lovelace");
    await user.type(screen.getByLabelText(/Email/), "ada@example.com");
    // jsdom has no date picker to type into; a change event is what a real one fires.
    fireEvent.change(screen.getByLabelText(/Placed At/), {
      target: { value: "2026-03-04T05:06" },
    });
    await user.click(screen.getByRole("button", { name: "Add line" }));
    await user.type(screen.getByLabelText(/SKU/), "ABC-1");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      customer: { name: "Ada Lovelace", email: "ada@example.com" },
      // Seeded from the schema's `default`.
      currency: "USD",
      // Local wall-clock text in, a UTC instant out.
      placedAt: new Date("2026-03-04T05:06").toISOString(),
      // Optional and nullable, and left blank: the one value that depends on
      // the state library.
      deliverBy: blanks.optionalNullable,
      express: false,
      lines: [{ sku: "ABC-1", quantity: 1, giftWrap: false }],
    });
  });

  it("keeps a half-typed decimal on screen while storing the number so far", async () => {
    const user = userEvent.setup();

    render(<OrderForm onSubmit={vi.fn()} />);

    const discount = screen.getByLabelText<HTMLInputElement>(/Discount/);

    await user.type(discount, "12.");
    expect(discount.value).toBe("12.");
    expect(order.values().discount).toBe(12);

    await user.type(discount, "5");
    expect(discount.value).toBe("12.5");
    expect(order.values().discount).toBe(12.5);

    await user.clear(discount);
    expect(order.values().discount).toBeUndefined();
  });

  it("stores a numeric enum as a number, not as the menu's text", async () => {
    const user = userEvent.setup();

    render(<OrderForm onSubmit={vi.fn()} />);
    await choose(user, /Priority/, "Urgent");

    expect(order.values().priority).toBe(3);
  });

  it("removes the row that was asked for and keeps the others' values", async () => {
    const user = userEvent.setup();

    render(<OrderForm onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add line" }));
    await user.click(screen.getByRole("button", { name: "Add line" }));

    const [first, second] = screen.getAllByLabelText<HTMLInputElement>(/SKU/);

    await user.type(first as HTMLInputElement, "AAA");
    await user.type(second as HTMLInputElement, "BBB");
    await user.click(screen.getAllByRole("button", { name: "Remove" })[0] as HTMLElement);

    const remaining = screen.getAllByLabelText<HTMLInputElement>(/SKU/);

    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.value).toBe("BBB");
    expect(order.values().lines).toEqual([{ sku: "BBB", quantity: 1, giftWrap: false }]);
  });
});

describe("OrderForm lists", () => {
  it("does not show a removed row's error on the row that moves into its place", async () => {
    const user = userEvent.setup();

    render(<OrderForm onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add line" }));
    await user.click(screen.getByRole("button", { name: "Add line" }));
    // A submit puts "Required" under both blank SKUs.
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() =>
      expect(
        screen.getAllByLabelText(/SKU/).map((sku) => sku.getAttribute("aria-invalid")),
      ).toEqual(["true", "true"]),
    );

    await user.type(screen.getAllByLabelText(/SKU/)[1] as HTMLElement, "BBB");
    await user.click(screen.getAllByRole("button", { name: "Remove" })[0] as HTMLElement);

    // Errors are filed by row position in every state library; the row that
    // survives is valid and must not inherit the first row's.
    const [remaining, ...others] = screen.getAllByLabelText<HTMLInputElement>(/SKU/);

    expect(others).toHaveLength(0);
    expect(remaining?.value).toBe("BBB");
    await waitFor(() => expect(remaining?.getAttribute("aria-invalid")).toBe("false"));
  });
});

describe("ProfileForm (from a Zod module)", () => {
  it("reports the schema author's own messages", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // Custom messages do not survive a trip through JSON Schema. Seeing them
    // here means the form validates with the user's Zod schema itself.
    expect(await screen.findByText("Tell us your name")).toBeTruthy();
    expect(screen.getByText("That email does not look right")).toBeTruthy();
    expect(screen.getByText("Add at least one contact")).toBeTruthy();
  });

  it("enforces a cross-field refinement, then submits once it is satisfied", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    // Zod runs an object-level `.refine` only once every field has a valid
    // type, so the form starts from values that are complete except for the
    // mismatch. (`reset(values)` is also how an edit form is seeded.)
    profile.reset({
      ...profile.values(),
      fullName: "Ada Lovelace",
      email: "ada@example.com",
      password: "correct-horse",
      confirmPassword: "battery-staple",
      role: "editor",
      birthday: new Date(1990, 6, 15),
      address: { street: "1 Analytical Way", city: "London", postalCode: undefined },
      contacts: [{ name: "Charles", phone: undefined, kind: "work", emails: [] }],
    });

    render(<ProfileForm onSubmit={onSubmit} />);
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText("Passwords do not match")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    const confirm = screen.getByLabelText(/Confirm Password/);

    await user.clear(confirm);
    await user.type(confirm, "correct-horse");
    expect(screen.queryByText("Passwords do not match")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      fullName: "Ada Lovelace",
      role: "editor",
      birthday: new Date(1990, 6, 15),
      // `.default(true)` on the schema seeds the switch on.
      newsletter: true,
      contacts: [{ name: "Charles", kind: "work", emails: [] }],
    });
  });

  it("gives a z.date() field a real Date", () => {
    render(<ProfileForm onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Birthday/), { target: { value: "1990-07-15" } });

    const birthday = profile.values().birthday;

    expect(birthday).toBeInstanceOf(Date);
    // Local midnight, so the day the user picked is the day that is stored.
    expect(birthday?.getFullYear()).toBe(1990);
    expect(birthday?.getMonth()).toBe(6);
    expect(birthday?.getDate()).toBe(15);
    expect(screen.getByLabelText<HTMLInputElement>(/Birthday/).value).toBe("1990-07-15");
  });

  it("shows a server error at once and releases it when the field is edited", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);
    await user.type(screen.getByLabelText(/Email/), "taken@example.com");
    profile.setFieldError("email", "That email is already registered");

    expect(await screen.findByText("That email is already registered")).toBeTruthy();

    await user.type(screen.getByLabelText(/Email/), "x");

    expect(screen.queryByText("That email is already registered")).toBeNull();
  });

  it("binds a list nested inside another list's rows", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add contact" }));
    await user.click(screen.getByRole("button", { name: "Add email" }));
    // The contact's nested email row has no `required` asterisk; the form's own Email does.
    await user.type(screen.getAllByLabelText(/Email/)[1] as HTMLElement, "work@example.com");

    expect(profile.values().contacts[0]?.emails).toEqual(["work@example.com"]);
  });

  it("clears an optional text field back to undefined, not to an empty string", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);

    const bio = screen.getByLabelText(/Bio/);

    await user.type(bio, "hi");
    expect(profile.values().bio).toBe("hi");

    await user.clear(bio);
    expect(profile.values().bio).toBeUndefined();
  });

  it("clears a nullable, required number to null under every state library", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);

    const rating = screen.getByLabelText(/Rating/);

    expect(profile.values().rating).toBeNull();

    await user.type(rating, "4.5");
    expect(profile.values().rating).toBe(4.5);

    // `z.number().nullable()` with no `.optional()`: null is the only blank
    // the schema accepts, so here the libraries have nothing to disagree about.
    await user.clear(rating);
    expect(profile.values().rating).toBeNull();
  });

  it("shows a union's fields only for the branch that is chosen", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);
    expect(screen.queryByLabelText(/Last4/)).toBeNull();

    await choose(user, /^Payment/, "Card");
    await user.type(screen.getByLabelText(/Last4/), "4242");

    expect(profile.values().payment).toEqual({ method: "card", last4: "4242" });
    expect(screen.queryByLabelText(/Iban/)).toBeNull();
  });

  it("starts the new branch blank when the choice changes, and can be cleared", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);
    await choose(user, /^Payment/, "Card");
    await user.type(screen.getByLabelText(/Last4/), "4242");
    await choose(user, /^Payment/, "Bank");

    // No `last4` riding along: it is not part of a bank payment.
    expect(profile.values().payment).toEqual({ method: "bank", iban: "" });
    expect(screen.queryByLabelText(/Last4/)).toBeNull();

    // The union is optional in the schema, so "None" has to mean absent.
    await choose(user, /^Payment/, "None");
    expect(profile.values().payment).toBeUndefined();
  });

  it("lets each row of a list pick its own branch", async () => {
    const user = userEvent.setup();

    render(<ProfileForm onSubmit={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Add notification" }));
    await user.click(screen.getByRole("button", { name: "Add notification" }));

    const [first, second] = screen.getAllByRole("combobox", { name: /^Notification/ });

    await user.click(first as HTMLElement);
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Sms" }));
    await user.click(second as HTMLElement);
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Email" }));
    await user.type(screen.getByLabelText(/^Number/), "55512");
    await user.type(screen.getByLabelText(/^Address/), "ada@example.com");

    expect(profile.values().notifications).toEqual([
      { channel: "sms", number: "55512", quietHours: false },
      { channel: "email", address: "ada@example.com" },
    ]);
  });
});

describe("NewPetForm (from an OpenAPI document)", () => {
  it("clears an optional, nullable number to its state library's blank", async () => {
    const user = userEvent.setup();

    render(<NewPetForm onSubmit={vi.fn()} />);

    const weight = screen.getByLabelText(/Weight Kg/);

    expect(newPet.values().weightKg).toBe(blanks.optionalNullable);

    await user.type(weight, "4.2");
    expect(newPet.values().weightKg).toBe(4.2);

    // It also starts there, so typing a value and deleting it is a round trip.
    await user.clear(weight);
    expect(newPet.values().weightKg).toBe(blanks.optionalNullable);
  });

  it("keeps every blank row of a list of plain values", async () => {
    const user = userEvent.setup();

    render(<NewPetForm onSubmit={vi.fn()} />);
    // Two rows that are both the empty string: a list that treated a blank
    // row as no row would show one.
    await user.click(screen.getByRole("button", { name: "Add nickname" }));
    await user.click(screen.getByRole("button", { name: "Add nickname" }));
    expect(newPet.values().nicknames).toEqual(["", ""]);

    const [first, second] = screen.getAllByLabelText(/^Nickname/);

    await user.type(second as HTMLElement, "Bix");
    await user.type(first as HTMLElement, "Biscuit");
    expect(newPet.values().nicknames).toEqual(["Biscuit", "Bix"]);
  });

  it("submits a section that came through a $ref", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<NewPetForm onSubmit={onSubmit} submitLabel="Register" />);
    // Two "Name" fields: the pet's, then the owner's (inside the Owner section).
    const [petName, ownerName] = screen.getAllByLabelText(/^Name/);

    await user.type(petName as HTMLElement, "Biscuit");
    await user.type(ownerName as HTMLElement, "Sam");
    await choose(user, /Species/, "Dog");
    await choose(user, /Housing/, "Outdoor");
    await user.type(screen.getByLabelText(/Fenced area/), "12.5");
    await user.click(screen.getByRole("button", { name: "Register" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      housing: { kind: "outdoor", fencedAreaM2: 12.5 },
      name: "Biscuit",
      species: "dog",
      weightKg: blanks.optionalNullable,
      vaccinated: false,
      owner: { name: "Sam" },
      nicknames: [],
    });
  });

  it("refuses a submit while a required union has no branch chosen", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<NewPetForm onSubmit={onSubmit} />);
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // The error belongs to the branch picker itself: it is what describes it.
    const housing = screen.getByRole("combobox", { name: /Housing/ });

    await waitFor(() => expect(descriptionOf(housing)).toBe("Select an option"));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("names a required union left blank once its picker is left", async () => {
    const user = userEvent.setup();

    render(<NewPetForm onSubmit={vi.fn()} />);

    const housing = screen.getByRole("combobox", { name: /Housing/ });

    act(() => housing.focus());
    expect(descriptionOf(housing)).toBe("Where the pet lives.");

    await user.tab();
    await waitFor(() => expect(descriptionOf(housing)).toBe("Select an option"));
  });

  it("does not judge a required choice while its menu is open", async () => {
    const user = userEvent.setup();

    render(<NewPetForm onSubmit={vi.fn()} />);

    const species = screen.getByRole("combobox", { name: /Species/ });

    // Some kits move focus into the menu when it opens. That is not leaving
    // the field: the user is in the middle of answering it.
    await user.click(species);
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(species.getAttribute("aria-invalid")).not.toBe("true");

    // Dismissed without an answer and then left: now it has been left blank.
    await user.keyboard("{Escape}");
    await user.tab();
    await waitFor(() => expect(species.getAttribute("aria-invalid")).toBe("true"));
  });

  it("does not light up a branch's fields the moment the branch is chosen", async () => {
    const user = userEvent.setup();

    render(<NewPetForm onSubmit={vi.fn()} />);
    await choose(user, /Housing/, "Outdoor");
    await user.tab();

    // `fencedAreaM2` is required and blank, but nobody has been there yet.
    expect(screen.getByLabelText(/Fenced area/)).toBeTruthy();
    expect(screen.queryByText("Enter a number")).toBeNull();
  });

  it("validates inside the chosen branch", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<NewPetForm onSubmit={onSubmit} />);
    await choose(user, /Housing/, "Outdoor");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // `fencedAreaM2` is required only by the outdoor branch.
    expect(await screen.findByText("Enter a number")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe("BookingForm (a rule that belongs to no single field)", () => {
  const fill = (from: string, to: string): void => {
    fireEvent.change(screen.getByLabelText(/From/), { target: { value: from } });
    fireEvent.change(screen.getByLabelText(/To/), { target: { value: to } });
  };

  it("shows a form-level error, apart from any control, and refuses the submit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<BookingForm onSubmit={onSubmit} />);
    expect(screen.queryByRole("alert")).toBeNull();

    fill("2026-03-10", "2026-03-01");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The end date is before the start date",
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("lets the submit through once the rule is satisfied, and drops the error", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<BookingForm onSubmit={onSubmit} />);
    fill("2026-03-10", "2026-03-01");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByRole("alert");

    fill("2026-03-10", "2026-03-12");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ from: "2026-03-10", to: "2026-03-12" });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("ConsentForm (booleans only)", () => {
  it("submits switch state", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<ConsentForm onSubmit={onSubmit} />);
    await user.click(screen.getByRole("switch", { name: /I accept the terms/ }));
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ terms: true, marketing: false });
  });
});

describe("DeliveryForm (parts the schema lets be left out)", () => {
  // The form holds a gift note always, blank until somebody writes one, and
  // the schema says a delivery may have none. Checked as held, the blank note
  // was a note, its message was required of every delivery, and the form could
  // not be submitted without one.
  it("sends no section that nobody filled in, though the section requires something", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<DeliveryForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Recipient/), "Ada");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ recipient: "Ada" });
    expect(screen.queryByText("Required")).toBeNull();
  });

  it("does not hold a blank section to what it requires when a field of it is visited and left", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<DeliveryForm onSubmit={onSubmit} />);
    await user.click(screen.getByLabelText(/Message/));
    await user.tab();
    await user.type(screen.getByLabelText(/Recipient/), "Ada");
    await user.tab();

    // Leaving the recipient is a second chance for a verdict on the message
    // to arrive, so that this does not pass by asking too soon.
    expect(screen.queryByText("Required")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Required")).toBeNull();
  });

  it("requires what a section requires once anything in it is filled in", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<DeliveryForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Recipient/), "Ada");
    await user.type(screen.getByLabelText(/Signed by/), "Grace");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText("Required")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Message/), "Many happy returns");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      recipient: "Ada",
      giftNote: { message: "Many happy returns", signedBy: "Grace", wrapped: false },
    });
  });

  it("takes a switch turned on as something filled in", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<DeliveryForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Recipient/), "Ada");
    await user.click(screen.getByLabelText(/Gift wrap/));
    await user.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByText("Required")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("leaves out a list that needs a row while it has none, and checks it once it has one", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<DeliveryForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Recipient/), "Ada");
    await user.click(screen.getByRole("button", { name: /Add neighbour/i }));
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // A row was added and left blank: the list is there now, and its row is judged.
    expect(await screen.findByText("Required")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Neighbour/), "Bo");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ recipient: "Ada", neighbours: ["Bo"] });
  });
});

describe("what a server found wrong with a submit", () => {
  // `onSubmit` answers with the issues a server sent back, in the shape a
  // generated client's `invalid` reply carries them. Nothing here talks to a
  // server: the point is where the form puts what it is handed.

  /** An order the schema accepts, so that a submit reaches `onSubmit`. */
  const fillOrder = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
    await user.type(screen.getByLabelText(/Full name/), "Ada Lovelace");
    await user.type(screen.getByLabelText(/Email/), "ada@example.com");
    fireEvent.change(screen.getByLabelText(/Placed At/), {
      target: { value: "2026-03-04T05:06" },
    });
    await user.click(screen.getByRole("button", { name: "Add line" }));
    await user.type(screen.getByLabelText(/SKU/), "ABC-1");
  };
  const submit = (user: ReturnType<typeof userEvent.setup>): Promise<void> =>
    user.click(screen.getByRole("button", { name: "Submit" }));

  it("shows each message beside the field at its path, a row's field included", async () => {
    const user = userEvent.setup();

    render(
      <OrderForm
        onSubmit={() => [
          { path: "customer.email", message: "Already has an open order" },
          { path: "lines.0.sku", message: "No such product" },
        ]}
      />,
    );
    await fillOrder(user);
    await submit(user);

    await waitFor(() =>
      expect(descriptionOf(screen.getByLabelText(/Email/))).toContain("Already has an open order"),
    );
    expect(descriptionOf(screen.getByLabelText(/SKU/))).toContain("No such product");
    // Beside those two and nowhere else.
    expect(descriptionOf(screen.getByLabelText(/Full name/))).not.toContain("open order");
  });

  it("lets go of a message when the field it was about is edited", async () => {
    const user = userEvent.setup();

    render(
      <OrderForm
        onSubmit={() => [{ path: "customer.email", message: "Already has an open order" }]}
      />,
    );
    await fillOrder(user);
    await submit(user);
    await screen.findByText("Already has an open order");

    await user.type(screen.getByLabelText(/Email/), "x");

    expect(screen.queryByText("Already has an open order")).toBeNull();
  });

  it("keeps a message while other fields are left and edited", async () => {
    const user = userEvent.setup();

    render(
      <OrderForm
        onSubmit={() => [
          { path: "customer.email", message: "Already has an open order" },
          { path: "lines.0.sku", message: "No such product" },
        ]}
      />,
    );
    await fillOrder(user);
    await submit(user);
    await screen.findByText("Already has an open order");

    // One field left as it is, and one edited: neither is the one spoken of.
    await user.click(screen.getByLabelText(/Full name/));
    await user.tab();
    await user.type(screen.getByLabelText(/SKU/), "2");

    expect(screen.queryByText("Already has an open order")).toBeTruthy();
    expect(screen.queryByText("No such product")).toBeNull();
  });

  it("shows as the form's own what is said about the form, or about nothing it draws", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockResolvedValueOnce([{ path: "", message: "Orders are closed for the day" }])
      // No control stands at this path. Dropping it would leave a form that
      // will not save and does not say why.
      .mockResolvedValueOnce([{ path: "warehouse.region", message: "Not served" }]);

    render(<OrderForm onSubmit={onSubmit} />);
    await fillOrder(user);
    await submit(user);

    expect(await screen.findByText("Orders are closed for the day")).toBeTruthy();

    await submit(user);

    // Named, since "Not served" beside no field says nothing.
    expect(await screen.findByText("warehouse.region: Not served")).toBeTruthy();
  });

  it("shows what is said of a union beside its picker, with a branch chosen", async () => {
    const user = userEvent.setup();

    // A profile the schema accepts, card and all, so the submit goes out.
    profile.reset({
      ...profile.values(),
      fullName: "Ada Lovelace",
      email: "ada@example.com",
      password: "correct-horse",
      confirmPassword: "correct-horse",
      role: "editor",
      birthday: new Date(1990, 6, 15),
      address: { street: "1 Analytical Way", city: "London", postalCode: undefined },
      contacts: [{ name: "Charles", phone: undefined, kind: "work", emails: [] }],
      payment: { method: "card", last4: "4242" },
    });

    render(
      <ProfileForm onSubmit={() => [{ path: "payment", message: "Cards are not taken today" }]} />,
    );
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // Two of the four libraries' forms held back whatever was at the union's
    // own path once a branch was chosen, for the sake of a "choose one" that
    // choosing had already answered. This was then shown nowhere at all: not
    // here, and not as the form's, since the form has a control at the path.
    expect(await screen.findByText("Cards are not taken today")).toBeTruthy();
    expect(descriptionOf(screen.getByRole("combobox", { name: /^Payment/ }))).toContain(
      "Cards are not taken today",
    );

    // And it goes with the branch it was said of.
    await choose(user, /^Payment/, "Bank");
    expect(screen.queryByText("Cards are not taken today")).toBeNull();
  });

  it("takes each answer in place of the one before", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn()
      .mockResolvedValueOnce([{ path: "customer.email", message: "Already has an open order" }])
      .mockResolvedValueOnce([{ path: "customer.name", message: "Not a known customer" }])
      // Taken: nothing to say.
      .mockResolvedValueOnce(undefined);

    render(<OrderForm onSubmit={onSubmit} />);
    await fillOrder(user);
    await submit(user);
    await screen.findByText("Already has an open order");

    await submit(user);

    await waitFor(() =>
      expect(descriptionOf(screen.getByLabelText(/Full name/))).toContain("Not a known customer"),
    );
    // The server judged all of it again and did not say this twice.
    expect(screen.queryByText("Already has an open order")).toBeNull();

    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText("Not a known customer")).toBeNull());
  });

  it("shows a message about a list under the list, beside one about a row of it", async () => {
    const user = userEvent.setup();

    render(
      <OrderForm
        onSubmit={() => [
          // The row first: a library that nests errors by path must not lose
          // it to the list that is filed after it.
          { path: "lines.0.sku", message: "No such product" },
          { path: "lines", message: "This warehouse ships two lines or more" },
        ]}
      />,
    );
    await fillOrder(user);
    await submit(user);

    expect(await screen.findByText("This warehouse ships two lines or more")).toBeTruthy();
    expect(descriptionOf(screen.getByLabelText(/SKU/))).toContain("No such product");
  });
});

/**
 * Chooses, and waits for the menu to be gone. While a menu is open (and under
 * MUI 7 for a moment after, as it fades) the rest of the page is hidden from
 * a query by role, which is how what the choice uncovered is asked after.
 */
const pick = async (
  user: ReturnType<typeof userEvent.setup>,
  label: RegExp,
  option: string,
): Promise<void> => {
  await choose(user, label, option);
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
};

/** The inputs of a list of roles' rows. By role: a select's own name can hold the words "Named roles". */
const roles = (): readonly HTMLElement[] => screen.getAllByRole("textbox", { name: /^Named role/ });

describe("SharingForm (a value that is one of some words, or a list)", () => {
  // Who may read is "anyone", "signed-in", or a list of roles. No property
  // says which: the value does. One picker offers the two words and the list,
  // and the list's rows stand under it while the list is what is chosen.
  it("sends a word as the word", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<SharingForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Document/), "Minutes");
    await pick(user, /^Who may read/, "Signed In");

    expect(screen.queryByRole("button", { name: "Add named role" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    // And nothing of who may write, which was left unset.
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ document: "Minutes", read: "signed-in" });
  });

  it("lets go of what it said of no choice once there is one", async () => {
    const user = userEvent.setup();

    render(<SharingForm onSubmit={vi.fn()} />);
    await user.type(screen.getByLabelText(/Document/), "Minutes");
    await user.click(screen.getByRole("button", { name: "Submit" }));
    await screen.findByText("Select an option");

    await pick(user, /^Who may read/, "Anyone");

    await waitFor(() => expect(screen.queryByText("Select an option")).toBeNull());
  });

  it("sends the list as a list, row by row", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<SharingForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Document/), "Minutes");
    await pick(user, /^Who may read/, "Named roles");
    await user.click(screen.getByRole("button", { name: "Add named role" }));
    await user.type(roles()[0] as HTMLElement, "editor");
    await user.click(screen.getByRole("button", { name: "Add named role" }));
    await user.type(roles()[1] as HTMLElement, "admin");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ document: "Minutes", read: ["editor", "admin"] });
  });

  it("holds the list to what the schema asks of it and of each row", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<SharingForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Document/), "Minutes");
    await pick(user, /^Who may read/, "Named roles");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // A list with no row is not a list the schema takes, and the form says
    // that and not only that something is wrong.
    expect(await screen.findByText(/at least 1/i)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Add named role" }));
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // Nor is a role with no name one, and that is said at the row.
    expect(await screen.findByText("Required")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(roles()[0] as HTMLElement, "editor");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ document: "Minutes", read: ["editor"] });
  });

  it("drops the list when a word is chosen in its place, and can be unset where the schema allows", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<SharingForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Document/), "Minutes");
    await pick(user, /^Who may read/, "Anyone");
    await pick(user, /^Who may write/, "Named roles");
    await user.click(screen.getByRole("button", { name: "Add named role" }));
    await user.type(roles()[0] as HTMLElement, "editor");
    await pick(user, /^Who may write/, "Signed In");

    expect(screen.queryByRole("textbox", { name: /^Named role/ })).toBeNull();
    expect(sharing.values().write).toBe("signed-in");

    // Who may write is not required, so it has a way back to nothing.
    await pick(user, /^Who may write/, "None");
    expect(sharing.values().write).toBeUndefined();

    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ document: "Minutes", read: "anyone" });
  });

  it("requires a choice where the schema requires the value", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<SharingForm onSubmit={onSubmit} />);
    await user.type(screen.getByLabelText(/Document/), "Minutes");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // What an unpicked select says, and once: who may write is unset too, and
    // may be.
    expect(await screen.findAllByText("Select an option")).toHaveLength(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("opens on a stored word, a stored list, and a word the schema no longer lists", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    expect(sharingValuesFrom({ document: "Minutes", read: "anyone" }).read).toBe("anyone");
    // A record written before a word was taken out of the schema. It opens
    // with nothing chosen and does not stop the form opening.
    expect(
      sharingValuesFrom({ document: "Minutes", read: "everyone" } as never).read,
    ).toBeUndefined();

    sharing.reset(sharingValuesFrom({ document: "Minutes", read: ["editor"], write: "signed-in" }));
    render(<SharingForm onSubmit={onSubmit} />);

    expect((roles()[0] as HTMLInputElement).value).toBe("editor");

    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      document: "Minutes",
      read: ["editor"],
      write: "signed-in",
    });
  });
});

describe("VisitForm (fields that hold another record's key)", () => {
  // What a project's page hands the form where it has every patient and every
  // room: each record's key, and what it is called.
  const ada = "0b3c5d8e-1f2a-4b6c-8d9e-0a1b2c3d4e5f";
  const grace = "6f1e2d3c-4b5a-4c6d-9e8f-7a6b5c4d3e2f";
  const choices = {
    patientId: {
      kind: "known",
      choices: [
        { value: ada, label: "Ada Lovelace" },
        { value: grace, label: "Grace Hopper" },
      ],
    },
    room: {
      kind: "known",
      choices: [
        { value: 4, label: "Room 4" },
        { value: 12, label: "Room 12" },
      ],
    },
  } as const;

  const box = (label: RegExp): HTMLInputElement =>
    screen.getByRole("combobox", { name: label }) as HTMLInputElement;

  /**
   * The names of the options the list offers: none where there is no list.
   * MUI draws no listbox with no option in it, and says why in its place.
   */
  const listed = (): readonly string[] =>
    screen.queryAllByRole("option").map((option) => option.textContent ?? "");

  /** The names of what a pick offers, read with its list open, which is then shut. */
  const offered = async (
    user: ReturnType<typeof userEvent.setup>,
    label: RegExp,
  ): Promise<readonly string[]> => {
    await user.click(box(label));

    const names = listed();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());

    return names;
  };

  /**
   * Whether a polite live region says this. One of the pick's own, or (under
   * MUI 9) the one `Autocomplete` has in its list: either is read out.
   */
  const told = (words: string): boolean =>
    screen.getAllByRole("status").some((region) => region.textContent === words);

  it("picks each from every record, by what it is called, and sends the key", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<VisitForm onSubmit={onSubmit} choices={choices} />);
    // A combobox, found by its role and its label, and not a box for a key.
    expect(screen.queryByRole("textbox", { name: /^Patient/ })).toBeNull();
    expect(box(/^Patient/).getAttribute("aria-expanded")).toBe("false");

    await pick(user, /^Patient/, "Grace Hopper");
    await pick(user, /^Room/, "Room 12");

    // The box shows what is held by what it is called.
    expect(box(/^Patient/).value).toBe("Grace Hopper");

    await user.type(screen.getByLabelText(/Reason/), "Check-up");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ patientId: grace, room: 12, reason: "Check-up" });
  });

  it("narrows every record by what is typed, by the server's rule", async () => {
    const user = userEvent.setup();
    const milk = "2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
    const elan = "3b4c5d6e-7f8a-4b9c-8d0e-2f3a4b5c6d7e";

    render(
      <VisitForm
        onSubmit={vi.fn()}
        choices={{
          patientId: {
            kind: "known",
            choices: [
              { value: ada, label: "Ada Lovelace" },
              { value: milk, label: "milk" },
              // A small e with an acute accent.
              { value: elan, label: "élan" },
            ],
          },
        }}
      />,
    );

    // A to Z in either case.
    await user.type(box(/^Patient/), "MILK");
    expect(listed()).toEqual(["milk"]);

    // And nothing else folded: its capital does not find it.
    await user.clear(box(/^Patient/));
    await user.type(box(/^Patient/), "ÉLAN");
    await waitFor(() => expect(told("No patient found.")).toBe(true));
    expect(listed()).toEqual([]);

    // Anywhere in what it is called.
    await user.clear(box(/^Patient/));
    await user.type(box(/^Patient/), "love");
    expect(listed()).toEqual(["Ada Lovelace"]);
  });

  it("can be emptied only where the field may be left empty", async () => {
    const user = userEvent.setup();

    render(<VisitForm onSubmit={vi.fn()} choices={choices} />);

    // Nothing to empty while nothing is held, and no blank among the records.
    expect(await offered(user, /^Patient/)).toEqual(["Ada Lovelace", "Grace Hopper"]);
    expect(await offered(user, /^Room/)).toEqual(["Room 4", "Room 12"]);

    await pick(user, /^Patient/, "Ada Lovelace");
    await pick(user, /^Room/, "Room 4");

    // One way to empty a pick: the room's. A visit is always to a patient.
    const clears = screen.getAllByRole("button", { name: /^Clear/ });

    expect(clears).toHaveLength(1);

    await user.click(clears[0] as HTMLElement);

    expect(visit.values().room ?? null).toBeNull();
    expect(box(/^Room/).value).toBe("");
    expect(box(/^Patient/).value).toBe("Ada Lovelace");
  });

  it("requires a pick where the field is required", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<VisitForm onSubmit={onSubmit} choices={choices} />);
    await user.type(screen.getByLabelText(/Reason/), "Check-up");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    // In the picker's own words. The schema's are for a key that is typed
    // ("Enter a valid UUID"), and under a list to pick from they would tell
    // somebody to do what the list does not ask of them.
    expect(await screen.findByText("Select an option")).toBeTruthy();
    expect(screen.queryByText("Enter a valid UUID")).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps the record it holds when that is not among every record it is handed", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    // A patient the page's list did not hold: added since, say. Shown by its
    // key, since nothing here says what it is called.
    const elsewhere = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

    visit.reset(visitValuesFrom({ patientId: elsewhere, room: 7, reason: "Check-up" }));
    render(<VisitForm onSubmit={onSubmit} choices={choices} />);

    expect(box(/^Patient/).value).toBe(elsewhere);
    expect(await offered(user, /^Patient/)).toEqual([elsewhere, "Ada Lovelace", "Grace Hopper"]);
    expect(await offered(user, /^Room/)).toEqual(["7", "Room 4", "Room 12"]);

    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      patientId: elsewhere,
      room: 7,
      reason: "Check-up",
    });
  });

  it("is driven by the keyboard: Down and Up move, Enter picks, Escape goes back", async () => {
    const user = userEvent.setup();

    render(<VisitForm onSubmit={vi.fn()} choices={choices} />);
    await user.click(box(/^Patient/));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());

    // Down opens the list, and moves through it; the focus stays in the box,
    // which says which option it is on.
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(screen.getByRole("listbox")).toBeTruthy());
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");

    const on = document.getElementById(box(/^Patient/).getAttribute("aria-activedescendant") ?? "");

    expect(on?.textContent).toBe("Ada Lovelace");
    expect(document.activeElement).toBe(box(/^Patient/));

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(box(/^Patient/).value).toBe("Ada Lovelace");
    expect(visit.values().patientId).toBe(ada);

    // Escape closes the list and leaves what was held, whatever was typed.
    await user.clear(box(/^Patient/));
    // Typed straight on, with no click between: a click in an empty box
    // with its list open is how MUI closes the list.
    await user.type(box(/^Patient/), "Gr", { skipClick: true });
    expect(listed()).toEqual(["Grace Hopper"]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(box(/^Patient/).value).toBe("Ada Lovelace");
    expect(visit.values().patientId).toBe(ada);
  });

  it("goes back to what was held when the focus moves on with nothing chosen, and lets it move on", async () => {
    const user = userEvent.setup();

    render(<VisitForm onSubmit={vi.fn()} choices={choices} />);
    await pick(user, /^Patient/, "Grace Hopper");

    // Typed over with the list open on what matches, and then Tab, which is
    // not a choice: the list closes and the box says what it holds again.
    await user.clear(box(/^Patient/));
    await user.type(box(/^Patient/), "Ad", { skipClick: true });
    expect(listed()).toEqual(["Ada Lovelace"]);
    await user.tab();
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    await waitFor(() => expect(box(/^Patient/).value).toBe("Grace Hopper"));
    expect(visit.values().patientId).toBe(grace);
    // And the focus is on the next control. In a browser, under a dialog that
    // holds the focus in, a list closed as its box lost the focus sent it to
    // the dialog instead (see `PICK_ANCHOR` in ui-shadcn); jsdom has no such
    // moment, so this holds where the focus lands and not that fault.
    expect(document.activeElement).toBe(box(/^Room/));
  });

  it("types the key where it is handed nothing to pick from", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<VisitForm onSubmit={onSubmit} />);

    expect(screen.queryByRole("combobox", { name: /^Patient/ })).toBeNull();
    expect(screen.queryByRole("combobox", { name: /^Room/ })).toBeNull();

    await user.type(screen.getByRole("textbox", { name: /^Patient/ }), ada);
    await user.type(screen.getByLabelText(/^Room/), "4");
    await user.type(screen.getByLabelText(/Reason/), "Check-up");
    await user.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ patientId: ada, room: 4, reason: "Check-up" });
  });

  describe("with more records than are handed over, asked for as somebody types", () => {
    // 134 patients, as a server holds them: "Patient 1" to "Patient 134",
    // each with a key the schema takes.
    const patients = Array.from({ length: 134 }, (_, at) => ({
      value: `00000000-0000-4000-8000-${String(at + 1).padStart(12, "0")}`,
      label: `Patient ${at + 1}`,
    }));
    const keyOf = (label: string): string =>
      patients.find((patient) => patient.label === label)?.value ?? "";

    /** What a page's question answers: the first 20 whose name holds it, A to Z folded, and how many do. */
    const answer = (typed: string) => {
      const matching = patients.filter((patient) =>
        patient.label.toLowerCase().includes(typed.toLowerCase()),
      );

      return { choices: matching.slice(0, 20), total: matching.length };
    };

    type Answer = ReturnType<typeof answer> | undefined;

    /** An `ask` that answers when the test says, and remembers what it was asked. */
    const held = () => {
      const pending = new Map<string, (answer: Answer) => void>();
      const ask = vi.fn(
        (typed: string) =>
          new Promise<Answer>((resolve) => {
            pending.set(typed, resolve);
          }),
      );
      const settle = async (typed: string, with_: Answer): Promise<void> => {
        await act(async () => {
          pending.get(typed)?.(with_);
        });
      };

      return {
        ask,
        /** Answers a question with the records, as a page's would. */
        reply: (typed: string) => settle(typed, answer(typed)),
        /** Answers it with no records: refused, or no answer. */
        refuse: (typed: string) => settle(typed, undefined),
      };
    };

    /** Time passing, as far as the pick's wait is concerned. */
    const pass = async (ms: number): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };

    const typing = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    beforeEach(() => {
      vi.useFakeTimers();
      // Testing Library lets React settle after each step by waiting on a
      // timer, which it advances itself only where it finds Jest's fake
      // timers. These are Vitest's, so it is told how to advance them, or
      // that wait is a timer nothing ever fires.
      vi.stubGlobal("jest", { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    });

    it("asks for the first records on opening, and says it shows only some", async () => {
      const user = typing();
      const { ask, reply } = held();

      render(
        <VisitForm
          onSubmit={vi.fn()}
          choices={{ patientId: { kind: "asked", ask, labelOf: () => undefined } }}
        />,
      );
      await user.click(box(/^Patient/));
      await pass(0);

      expect(ask).toHaveBeenCalledWith("");
      expect(told("Searching...")).toBe(true);

      await reply("");

      expect(listed()).toHaveLength(20);
      expect(listed()[0]).toBe("Patient 1");
      expect(told("Showing 20 of 134. Type to narrow it.")).toBe(true);
    });

    it("asks what was typed once it has stood for the wait, and not before", async () => {
      const user = typing();
      const onSubmit = vi.fn();
      const { ask, reply } = held();

      render(
        <VisitForm
          onSubmit={onSubmit}
          choices={{ patientId: { kind: "asked", ask, labelOf: () => undefined } }}
        />,
      );
      await user.type(box(/^Patient/), "t 13");
      await pass(249);

      // Not on each key, and not yet.
      expect(ask).not.toHaveBeenCalledWith("t 13");
      expect(ask).not.toHaveBeenCalledWith("t 1");

      await pass(1);

      expect(ask).toHaveBeenCalledWith("t 13");

      await reply("t 13");

      expect(listed()).toEqual([
        "Patient 13",
        "Patient 130",
        "Patient 131",
        "Patient 132",
        "Patient 133",
        "Patient 134",
      ]);

      await user.click(screen.getByRole("option", { name: "Patient 131" }));
      expect(box(/^Patient/).value).toBe("Patient 131");

      await user.type(screen.getByLabelText(/Reason/), "Check-up");
      await user.click(screen.getByRole("button", { name: "Submit" }));
      await pass(0);

      expect(onSubmit).toHaveBeenCalledTimes(1);
      // The room was left alone, which each state library holds in its own way.
      expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
        patientId: keyOf("Patient 131"),
        reason: "Check-up",
      });
    });

    it("drops an answer to a question that is no longer the one asked", async () => {
      const user = typing();
      const { ask, reply } = held();

      render(
        <VisitForm
          onSubmit={vi.fn()}
          choices={{ patientId: { kind: "asked", ask, labelOf: () => undefined } }}
        />,
      );
      await user.type(box(/^Patient/), "12");
      await pass(250);
      await user.type(box(/^Patient/), "3");
      await pass(250);

      expect(ask).toHaveBeenCalledWith("12");
      expect(ask).toHaveBeenCalledWith("123");

      // The first question's answer comes last of all, and is not shown.
      await reply("123");
      await reply("12");

      expect(listed()).toEqual(["Patient 123"]);
    });

    it("says when nothing matches", async () => {
      const user = typing();
      const { ask, reply } = held();

      render(
        <VisitForm
          onSubmit={vi.fn()}
          choices={{ patientId: { kind: "asked", ask, labelOf: () => undefined } }}
        />,
      );
      await user.type(box(/^Patient/), "Zola");
      await pass(250);
      await reply("Zola");

      expect(listed()).toEqual([]);
      expect(told("No patient found.")).toBe(true);
    });

    it("shows a record held that no answer lists by what it is called, and by its key until that is known", async () => {
      const elsewhere = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
      const ask = vi.fn(async (typed: string) => answer(typed));

      visit.reset(visitValuesFrom({ patientId: elsewhere, reason: "Check-up" }));

      const { rerender } = render(
        <VisitForm
          onSubmit={vi.fn()}
          choices={{ patientId: { kind: "asked", ask, labelOf: () => undefined } }}
        />,
      );

      expect(box(/^Patient/).value).toBe(elsewhere);

      // The page has read it since.
      rerender(
        <VisitForm
          onSubmit={vi.fn()}
          choices={{
            patientId: {
              kind: "asked",
              ask,
              labelOf: (key) => (key === elsewhere ? "Ada Lovelace" : undefined),
            },
          }}
        />,
      );

      expect(box(/^Patient/).value).toBe("Ada Lovelace");
      expect(visit.values().patientId).toBe(elsewhere);
    });

    it("takes a key typed where the records were refused", async () => {
      const user = typing();
      const onSubmit = vi.fn();
      const { ask, refuse } = held();

      render(
        <VisitForm
          onSubmit={onSubmit}
          choices={{ patientId: { kind: "asked", ask, labelOf: () => undefined } }}
        />,
      );
      await user.click(box(/^Patient/));
      await pass(0);
      await refuse("");

      // Nothing alarming is said, and the list is gone.
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();

      await user.type(box(/^Patient/), ada);
      await user.type(screen.getByLabelText(/Reason/), "Check-up");
      await user.click(screen.getByRole("button", { name: "Submit" }));
      await pass(0);

      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ patientId: ada, reason: "Check-up" });
    });
  });
});
