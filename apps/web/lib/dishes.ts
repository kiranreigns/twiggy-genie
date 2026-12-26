/** Maps a dish name to a drawing recipe. The dataset has no photos, so each dish gets a top-down illustration. */
export type Look = { kind: "gravy" | "rice" | "dosa" | "noodles" | "rounds" | "bread" | "salad" | "roll" | "bars" | "fry" | "thali"; base: string; main: string; accent: string };

const RULES: [RegExp, Look][] = [
  [/veg thali/i, { kind: "thali", base: "#f3f6f4", main: "#e0a321", accent: "#1f7a4d" }],
  [/dosa/i, { kind: "dosa", base: "#e4f0dc", main: "#dd9328", accent: "#5e9f48" }],
  [/idli/i, { kind: "rounds", base: "#d9772b", main: "#fffdf6", accent: "#e9e3d2" }],
  [/vada pav|dabeli|pav bhaji/i, { kind: "bread", base: "#c8401f", main: "#e2a04a", accent: "#f7dd9b" }],
  [/vada/i, { kind: "rounds", base: "#e9efe2", main: "#b8702a", accent: "#8c4f19" }],
  [/schezwan/i, { kind: "rice", base: "#d8522a", main: "#f2a75c", accent: "#3f8f4f" }],
  [/lemon rice/i, { kind: "rice", base: "#f2c531", main: "#fff0a3", accent: "#3f8f4f" }],
  [/jeera rice|upma/i, { kind: "rice", base: "#efe8d3", main: "#fffdf5", accent: "#8a6234" }],
  [/khichdi/i, { kind: "rice", base: "#d9a93a", main: "#f4dc8c", accent: "#3f8f4f" }],
  [/fried rice/i, { kind: "rice", base: "#e5bd6a", main: "#fdf0cd", accent: "#d8522a" }],
  [/biryani/i, { kind: "rice", base: "#d98a24", main: "#ffe6ad", accent: "#a5311c" }],
  [/noodles/i, { kind: "noodles", base: "#b9671f", main: "#f3c665", accent: "#4c9a4f" }],
  [/salad|sprouts|bowl/i, { kind: "salad", base: "#dcebc9", main: "#5ba04a", accent: "#e2553c" }],
  [/gulab jamun/i, { kind: "rounds", base: "#d98f35", main: "#7b3014", accent: "#a5502a" }],
  [/rasmalai/i, { kind: "rounds", base: "#fbeebc", main: "#fffbea", accent: "#e3c25c" }],
  [/pani puri/i, { kind: "rounds", base: "#7ba447", main: "#e6b566", accent: "#c08a35" }],
  [/manchurian/i, { kind: "rounds", base: "#6d2412", main: "#a4471d", accent: "#d47a35" }],
  [/custard/i, { kind: "gravy", base: "#f8dc78", main: "#e2553c", accent: "#fff4c9" }],
  [/brownie|chikki/i, { kind: "bars", base: "#f6e6c8", main: "#5b2c17", accent: "#8a4a26" }],
  [/bhel/i, { kind: "rice", base: "#cf9a43", main: "#f4dda6", accent: "#d8522a" }],
  [/kathi roll/i, { kind: "roll", base: "#e4f0dc", main: "#e7b76b", accent: "#c14a28" }],
  [/paratha|bhature/i, { kind: "bread", base: "#9c5a22", main: "#e6b466", accent: "#f8e2b0" }],
  [/fish fry/i, { kind: "fry", base: "#e4f0dc", main: "#c9591f", accent: "#f0d13e" }],
  [/makhani|rogan|chettinad/i, { kind: "gravy", base: "#7e2a17", main: "#a8492a", accent: "#f6dcb5" }],
  [/prawn/i, { kind: "gravy", base: "#eab02f", main: "#f0795a", accent: "#fff2d6" }],
  [/crab/i, { kind: "gravy", base: "#8c3b1c", main: "#e8552d", accent: "#f2b84b" }],
  [/kadai|chilli|kung pao/i, { kind: "gravy", base: "#b03a1b", main: "#f8e9c9", accent: "#4c9a4f" }],
];
const DEFAULT: Look = { kind: "gravy", base: "#df6a21", main: "#f9dfb0", accent: "#fff2d6" };

export const lookOf = (name: string): Look => RULES.find(([re]) => re.test(name))?.[1] ?? DEFAULT;
