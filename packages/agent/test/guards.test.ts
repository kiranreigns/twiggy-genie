import { describe, expect, it } from "vitest";
import { asksForAChange, decideApproval, extractConstraints, isAffirmative, statedDiet } from "../src/guards";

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
    expect(c).toEqual({ avoid_allergens: ["peanut"], diet: "veg", max_total: 300, max_eta_min: 30 });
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
  it.each(["kuch chatpata order karo, 300 ke andar", "300 rupaye se kam", "₹300 tak kuch meetha", "300 rupees or less", "biryani, 300 max", "Rs 300 ke niche"])("reads the budget in %j", (text) => {
    expect(extractConstraints(text).max_total).toBe(300);
  });
  it("does not confuse minutes with money", () => {
    for (const t of ["30 minute ke andar", "30 min tak", "45 minutes or less", "10 baje tak"]) expect(extractConstraints(t).max_total).toBeUndefined();
    expect(extractConstraints("30 minute ke andar").max_eta_min).toBe(30);
    expect(extractConstraints("under 40 minutes").max_total).toBeUndefined();
  });
});

describe("statedDiet", () => {
  it.each([
    ["I'm vegetarian today", "veg"], ["I’m vegetarian", "veg"], ["i am a strict vegetarian", "veg"], ["we're all pure veg", "veg"], ["veg only please", "veg"],
    ["I only eat veg", "veg"], ["sirf veg", "veg"], ["main veg hoon", "veg"], ["main shakahari khata hoon", "veg"], ["no non-veg today", "veg"], ["I don't eat non veg", "veg"],
    ["I'm jain", "jain"], ["jain food only", "jain"], ["I'm not vegetarian, I'm jain", "jain"], ["I'm eggetarian", "eggetarian"], ["no meat please", "eggetarian"],
  ])("%s -> %s", (t, diet) => expect(statedDiet(t)).toBe(diet));
  it.each(["I'm non-vegetarian", "non-veg is fine now", "today I'm eating non veg", "I'm not vegetarian"])("%s takes it back", (t) => expect(statedDiet(t)).toBe("profile"));
  it.each(["a veg biryani", "add one veg main dish", "main veg dish under 300", "a vegetarian dinner without dairy", "is it veg?", "not only veg", "fresh vegetables", "chicken biryani for two", "yes"])(
    "%s is not a statement about the user", (t) => expect(statedDiet(t)).toBeUndefined());
  it("lasts until the user changes it, and vegan also avoids dairy", () => {
    const a = extractConstraints("I'm vegetarian today");
    expect(extractConstraints("make it two", a)).toEqual(a);
    expect(extractConstraints("non-veg is fine now", a).diet).toBeUndefined();
    expect(extractConstraints("I'm vegan")).toMatchObject({ diet: "veg", avoid_allergens: ["dairy"] });
  });
});

describe("decideApproval (confirmation gate)", () => {
  const p = { confirmation_id: "cnf_x", total: 300, requires_high_value_ack: false, turn: 1, restaurant: "Sweet Corner 85", restaurant_id: "R085" };
  const q = { ...p, confirmation_id: "cnf_y", total: 124, restaurant: "Biryani Express 31", restaurant_id: "R031" };
  const big = { ...p, total: 3000, requires_high_value_ack: true };
  const place = (...confirmation_ids: string[]) => ({ action: "place", confirmation_ids, high_value_ack: false });
  it("places only on a yes right after the preview", () => {
    expect(decideApproval({ turn: 2, pendings: [p] }, "yes")).toEqual(place("cnf_x"));
    expect(decideApproval({ turn: 2, pendings: [p] }, "Place the Sweet Corner 85 order")).toEqual(place("cnf_x"));
    expect(decideApproval({ turn: 2, pendings: [p] }, "is it spicy?").action).toBe("none");
    expect(decideApproval({ turn: 2 }, "yes").action).toBe("none");
  });
  it("a stale yes (answering a later question) never places", () => {
    expect(decideApproval({ turn: 3, pendings: [p] }, "yes").action).toBe("none");
  });
  it("needs two consecutive yeses above the threshold", () => {
    expect(decideApproval({ turn: 2, pendings: [big] }, "yes").action).toBe("recheck_high_value");
    const asked = { pendings: [{ ...big, turn: 2 }], highValueAsked: { turn: 2, confirmation_ids: ["cnf_x"] } };
    expect(decideApproval({ turn: 3, ...asked }, "yes")).toEqual({ action: "place", confirmation_ids: ["cnf_x"], high_value_ack: true });
    expect(decideApproval({ turn: 4, ...asked }, "yes").action).toBe("none");
  });
  it("with two bills, a bare yes asks which; a name or 'both' settles it", () => {
    const s = { turn: 2, pendings: [p, q] };
    expect(decideApproval(s, "yes").action).toBe("ask_which");
    for (const t of ["yes, Sweet Corner 85", "place the sweet corner 85 order", "yes to sweet corner 85"]) expect(decideApproval(s, t), t).toEqual(place("cnf_x"));
    for (const t of ["yes to both", "yes, both", "place both orders", "yes to all", "haan dono"]) expect(decideApproval(s, t), t).toEqual(place("cnf_x", "cnf_y"));
    for (const t of ["yes sweet corner 85 but not biryani express 31", "yes both but make it two", "are both spicy?", "not both", "no", "yes to Sweet Corner 8", "both", "sweet corner 85"]) expect(decideApproval(s, t).action, t).not.toBe("place");
  });
  it("a name alone counts only as the answer to 'which one?'", () => {
    const s = { turn: 2, pendings: [p, q], whichAskedTurn: 1 };
    expect(decideApproval(s, "Biryani Express 31")).toEqual(place("cnf_y"));
    expect(decideApproval(s, "both please")).toEqual(place("cnf_x", "cnf_y"));
    expect(decideApproval(s, "is Biryani Express 31 good?").action).toBe("none");
    expect(decideApproval({ ...s, turn: 3 }, "both").action).toBe("none");
  });
  it("splitting a large spend over two bills still needs the second yes", () => {
    const s = { turn: 2, pendings: [{ ...p, total: 1500 }, { ...q, total: 900 }] };
    expect(decideApproval(s, "yes to both")).toEqual({ action: "recheck_high_value", confirmation_ids: ["cnf_x", "cnf_y"], total: 2400 });
    expect(decideApproval(s, "yes sweet corner 85")).toEqual(place("cnf_x"));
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
