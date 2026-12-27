"use client";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { MotionPathPlugin } from "gsap/MotionPathPlugin";

gsap.registerPlugin(useGSAP, MotionPathPlugin);

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Duration in seconds, or 0 when the user prefers reduced motion (state still changes, just without travel). */
export const secs = (s: number) => (reducedMotion() ? 0 : s);
/** Spread into tweens of a 0 to 1 strokeDashoffset: GSAP rounds px values to whole numbers, which would make the line all or nothing. */
export const FINE = { autoRound: false };
export { gsap, useGSAP };
