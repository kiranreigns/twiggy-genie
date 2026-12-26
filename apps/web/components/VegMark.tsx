/** India's standard food mark: green dot veg, brown dot egg, red triangle non-veg. */
export function VegMark({ type }: { type: string }) {
  const c = type === "veg" ? "#1f7a4d" : type === "egg" ? "#9a6412" : "#a3211b";
  return (
    <svg viewBox="0 0 16 16" className="mt-1 size-3.5 shrink-0" role="img" aria-label={type === "veg" ? "Vegetarian" : type === "egg" ? "Contains egg" : "Non-vegetarian"}>
      <rect x={1} y={1} width={14} height={14} rx={2} fill="#fff" stroke={c} strokeWidth={1.8} />
      {type === "veg" || type === "egg" ? <circle cx={8} cy={8} r={3.6} fill={c} /> : <path d="M8 4l4.200 7.500H3.800z" fill={c} />}
    </svg>
  );
}
