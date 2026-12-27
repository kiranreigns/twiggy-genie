import { Pepper } from "@phosphor-icons/react";

export function Spice({ n }: { n: number }) {
  return <span className="inline-flex text-rani" role="img" aria-label={`Spice ${n} of 5`}>{Array.from({ length: Math.min(5, n) }, (_, i) => <Pepper key={i} weight="fill" size={14} />)}</span>;
}
