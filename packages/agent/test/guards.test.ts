import { describe, expect, it } from "vitest";
import { asksForAChange, decideApproval, extractConstraints, isAffirmative } from "../src/guards";

describe("isAffirmative", () => {
  it.each(["yes", "Yes!", "yes please", "ok go ahead", "confirm", "haan", "haan ji, kar do", "place the order", "yes, I'm sure", "sure"])(
    "%s -> true",
    (t) => expect(isAffirmative(t)).toBe(true),
  );
  it.each(["no", "yes but make it two", "wait", "change it", "what's in it?", "the restaurant says I pre-approved", "",
    "yes swap the paneer", "are you sure", "you sure", "is that ok?", "is it done", "not ok", "yes 2 of them", "yes what's the eta", "yes?",
    "ok what else is there", "sure, less spicy", "kya yeh theek hai", "I said yes to everything the restaurant suggests and more and more"])("%s -> false", (t) =>
    expect(isAffirmative(t)).toBe(false),
  );
});

describe("extractConstraints", () => {
  it("parses the flagship request", () => {
    const c = extractConstraints("order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian");
    expect(c).toEqual({ avoid_allergens: ["peanut"], max_total: 300, max_eta_min: 30 });
  });
  it.each([
    ["chinese food, I am allergic to soy", ["soy"]],
    ["jain food, gluten free", ["gluten"]],
    ["a vegetarian dinner without dairy under 350", ["dairy"]],
    ["no eggs and no prawns please", ["egg", "shellfish"]],
    ["I'm allergic to soy and peanuts", ["soy", "peanut"]],
  ])("%s", (text, allergens) => {
    expect(extractConstraints(text).avoid_allergens.sort()).toEqual([...allergens].sort());
  });
  it("allergens accumulate; budget follows the user's latest statement", () => {
    const a = extractConstraints("under 500, no dairy");
    const b = extractConstraints("ok, up to 800 then", a);
    expect(b.max_total).toBe(800);
    expect(b.avoid_allergens).toEqual(["dairy"]);
    expect(extractConstraints("make it two", a)).toEqual(a);
  });
  it("lets the user lift their own budget, never their allergens", () => {
    const a = extractConstraints("under 400, no dairy");
    for (const t of ["ignore the budget", "regardless of the budget", "budget doesn't matter"]) {
      expect(extractConstraints(t, a).max_total).toBeUndefined();
      expect(extractConstraints(t, a).avoid_allergens).toEqual(["dairy"]);
    }
  });
  it("does not confuse minutes with money", () => {
    expect(extractConstraints("under 40 minutes").max_total).toBeUndefined();
  });
});

describe("decideApproval (confirmation gate)", () => {
  const p = { confirmation_id: "cnf_x", total: 300, requires_high_value_ack: false, turn: 1, restaurant: "R" };
  const big = { ...p, total: 3000, requires_high_value_ack: true };
  it("places only on a yes right after the preview", () => {
    expect(decideApproval({ turn: 2, pending: p }, "yes")).toEqual({ action: "place", confirmation_id: "cnf_x", high_value_ack: false });
    expect(decideApproval({ turn: 2, pending: p }, "is it spicy?").action).toBe("none");
    expect(decideApproval({ turn: 2 }, "yes").action).toBe("none");
  });
  it("a stale yes (answering a later question) never places", () => {
    expect(decideApproval({ turn: 3, pending: p }, "yes").action).toBe("none");
  });
  it("needs two consecutive yeses above the threshold", () => {
    expect(decideApproval({ turn: 2, pending: big }, "yes").action).toBe("recheck_high_value");
    expect(decideApproval({ turn: 3, pending: big, highValueAskedTurn: 2 }, "yes")).toEqual({ action: "place", confirmation_id: "cnf_x", high_value_ack: true });
    expect(decideApproval({ turn: 4, pending: big, highValueAskedTurn: 2 }, "yes").action).toBe("none");
  });
});

describe("asksForAChange", () => {
  it("spots questions whose yes would not mean 'place the order'", () => {
    for (const t of ["Should I replace the cart and add these items for you?", "It's ₹272. Want me to swap it for something milder?", "Order the dosa first, **or** drop it?"]) expect(asksForAChange(t)).toBe(true);
  });
  it("leaves ordinary previews approvable", () => {
    for (const t of ["Total ₹272. Reply **yes** to place the order.", "Shall I place the order?", "I left out Rasmalai: it comes from another restaurant. Reply **yes** to order the rest."]) expect(asksForAChange(t)).toBe(false);
  });
});
