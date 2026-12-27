import mark from "./logo.svg";

/** The smoke genie. Decorative: it always sits beside the name in text. */
export function Logo({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- a small static SVG gains nothing from the image optimiser
  return <img src={mark.src} alt="" width={402} height={466} className={`w-auto shrink-0 ${className ?? ""}`} />;
}
