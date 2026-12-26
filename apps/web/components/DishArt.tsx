import { lookOf } from "@/lib/dishes";

/** Deterministic scatter inside a circle (sunflower layout), so the same dish always looks the same. */
const scatter = (n: number, r: number) =>
  Array.from({ length: n }, (_, i) => {
    const d = r * Math.sqrt((i + 0.5) / n), a = i * 2.39996;
    return { x: +(d * Math.cos(a)).toFixed(1), y: +(d * Math.sin(a)).toFixed(1), rot: Math.round((i * 67) % 180) };
  });
const GRAINS = scatter(90, 40);
const BITS = scatter(9, 32);
const HERBS = scatter(13, 35);

function Food({ name }: { name: string }) {
  const { kind, base, main, accent } = lookOf(name);
  const floor = <circle r={43} fill={base} />;
  switch (kind) {
    case "rice":
      return (
        <>{floor}
          {GRAINS.map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx={4.6} ry={1.5} fill={main} transform={`rotate(${p.rot} ${p.x} ${p.y})`} />)}
          {BITS.map((p, i) => <rect key={i} x={p.x - 4} y={p.y - 3} width={8} height={6} rx={2.5} fill={i % 3 ? accent : "#5e9f48"} transform={`rotate(${p.rot} ${p.x} ${p.y})`} />)}
        </>
      );
    case "dosa":
      return (
        <>{floor}
          <g transform="rotate(-28)">
            <rect x={-42} y={-15} width={84} height={27} rx={13} fill={main} />
            <path d="M-36-6H36M-34 3H34" stroke="#b56d14" strokeWidth={2.4} strokeLinecap="round" strokeDasharray="9 6" />
            <path d="M-38-11Q0-18 38-11" stroke="#f6c566" strokeWidth={3} fill="none" strokeLinecap="round" />
          </g>
          <circle cx={19} cy={25} r={10} fill="#fff" /><circle cx={19} cy={25} r={7.5} fill={accent} />
          <circle cx={-20} cy={-26} r={9} fill="#fff" /><circle cx={-20} cy={-26} r={6.8} fill="#cf4a26" />
        </>
      );
    case "noodles":
      return (
        <>{floor}
          {[8, 15, 22, 29, 36].map((r, i) => <circle key={r} r={r} cx={i % 2 ? 3 : -3} cy={i % 2 ? -2 : 3} fill="none" stroke={main} strokeWidth={4.6} strokeDasharray={`${r * 2.2} 5`} />)}
          {BITS.map((p, i) => <rect key={i} x={p.x - 6} y={p.y - 1.8} width={12} height={3.6} rx={1.8} fill={i % 2 ? accent : "#e2553c"} transform={`rotate(${p.rot} ${p.x} ${p.y})`} />)}
        </>
      );
    case "rounds":
      return (
        <>{floor}
          {[[-15, -14], [16, -10], [0, 17]].map(([x, y], i) => (
            <g key={i} transform={`translate(${x} ${y})`}><circle r={15.5} fill={accent} /><circle r={13.4} cx={-0.8} cy={-1} fill={main} /><path d="M-8-5Q-4-10 2-9.500" stroke="#fff" strokeOpacity={0.55} strokeWidth={2.4} fill="none" strokeLinecap="round" /></g>
          ))}
        </>
      );
    case "bread":
      return (
        <>{floor}
          <circle r={27} cx={-9} cy={-7} fill={main} /><circle r={21} cx={-9} cy={-7} fill={accent} fillOpacity={0.5} />
          {BITS.slice(0, 7).map((p, i) => <circle key={i} cx={p.x * 0.7 - 9} cy={p.y * 0.7 - 7} r={i % 2 ? 2.4 : 3.4} fill="#a3611d" fillOpacity={0.75} />)}
          <circle cx={24} cy={22} r={11} fill="#fff" /><circle cx={24} cy={22} r={8.500} fill="#5e9f48" />
        </>
      );
    case "salad":
      return (
        <>{floor}
          {scatter(16, 33).map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx={11} ry={5.5} fill={i % 3 ? main : "#8cc063"} transform={`rotate(${p.rot} ${p.x} ${p.y})`} />)}
          {BITS.map((p, i) => i % 2 ? <circle key={i} cx={p.x} cy={p.y} r={5} fill={accent} /> : <rect key={i} x={p.x - 4.5} y={p.y - 4.5} width={9} height={9} rx={2} fill="#fff3d3" transform={`rotate(${p.rot} ${p.x} ${p.y})`} />)}
        </>
      );
    case "roll":
      return (
        <>{floor}
          {[-13, 13].map((y, i) => (
            <g key={y} transform={`rotate(-24) translate(${i ? 4 : -4} ${y})`}><rect x={-33} y={-10} width={62} height={20} rx={10} fill={main} /><path d="M-24-3H8M-20 4H14" stroke="#b97a2d" strokeWidth={2.4} strokeLinecap="round" strokeDasharray="6 5" /><circle cx={27} r={9.500} fill={accent} /><circle cx={27} r={4} fill="#5e9f48" /></g>
          ))}
        </>
      );
    case "bars":
      return (
        <>{floor}
          {[[-16, -13, -8], [15, -9, 10], [-3, 18, -3]].map(([x, y, r], i) => (
            <g key={i} transform={`translate(${x} ${y}) rotate(${r})`}><rect x={-14} y={-11} width={28} height={22} rx={3} fill={main} /><path d="M-9-5H8M-8 2H9" stroke={accent} strokeWidth={3} strokeLinecap="round" strokeDasharray="5 5" /></g>
          ))}
        </>
      );
    case "fry":
      return (
        <>{floor}
          <path d="M-33 2C-20-20 12-20 24 0l12-11v24L24 4C12 23-20 23-33 2Z" fill={main} />
          <path d="M-14-9v19M-3-12v24M8-10v19" stroke="#7e2a17" strokeWidth={3} strokeLinecap="round" />
          <circle cx={16} cy={-26} r={9} fill={accent} /><circle cx={16} cy={-26} r={6} fill="#fbeea0" />
        </>
      );
    case "thali":
      return (
        <>{floor}
          {[[0, -22, "#d98f35"], [21, -4, "#5e9f48"], [13, 21, "#b03a1b"], [-13, 21, "#f4dc8c"], [-21, -4, "#7e2a17"]].map(([x, y, c]) => <g key={String(c)}><circle cx={+x!} cy={+y!} r={10.500} fill="#c7d0d5" /><circle cx={+x!} cy={+y!} r={8.500} fill={String(c)} /></g>)}
        </>
      );
    default:
      return (
        <>{floor}
          {BITS.slice(0, 7).map((p, i) => <rect key={i} x={p.x - 7} y={p.y - 6} width={14} height={12} rx={4} fill={main} transform={`rotate(${p.rot} ${p.x} ${p.y})`} />)}
          <path d="M-26 8C-14-14 2 22 14-4S28-12 31-4" stroke={accent} strokeWidth={3.2} fill="none" strokeLinecap="round" />
          {HERBS.map((p, i) => i % 2 ? <circle key={i} cx={p.x} cy={p.y} r={1.9} fill="#3f8f4f" /> : null)}
        </>
      );
  }
}

/** One steel katori with food in it, centred on 0,0 with radius 50. */
export function Katori({ name }: { name: string }) {
  return (
    <>
      <circle r={50} cy={4} fill="#2b1033" fillOpacity={0.16} />
      <circle r={50} fill="#eef2f4" /><circle r={46.500} fill="#aebbc2" />
      <Food name={name} />
      <path d="M-40-26A48 48 0 0 1-8-47.500" stroke="#fff" strokeWidth={3} fill="none" strokeLinecap="round" />
    </>
  );
}

export function DishIcon({ name, className }: { name: string; className?: string }) {
  return <svg viewBox="-54 -54 108 112" className={className} aria-hidden><Katori name={name} /></svg>;
}
