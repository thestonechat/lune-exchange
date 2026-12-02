import { useMemo } from "react";
import { encode, QrCodeDataType } from "uqr";
import { cn } from "@/lib/format";
import { OrbitMark } from "./brand";

const BORDER = 2;
/** Fraction of the code covered by the mark. ECC "H" recovers 30%, so the covered modules stay readable. */
const MARK = 0.22;

/** QR as SVG: round dots, rounded finder eyes and the Lune mark in the middle. Always dark on white, so every camera reads it. */
export function QrCode({ value, label, className }: { value: string; label: string; className?: string }) {
  const { size, dots, eyes } = useMemo(() => {
    const { data, types, size } = encode(value, { ecc: "H", border: BORDER });
    const hole = (size * MARK) / 2 + 0.5;
    const middle = size / 2;
    let dots = "";
    data.forEach((row, y) => {
      row.forEach((on, x) => {
        const covered = Math.abs(x + 0.5 - middle) < hole && Math.abs(y + 0.5 - middle) < hole;
        if (on && types[y]?.[x] !== QrCodeDataType.Position && !covered) dots += `M${x + 0.5} ${y + 0.05}a.45 .45 0 1 1 0 .9a.45 .45 0 1 1 0-.9z`;
      });
    });
    const far = size - BORDER - 7;
    const corners: [number, number][] = [
      [BORDER, BORDER],
      [far, BORDER],
      [BORDER, far],
    ];
    return { size, dots, eyes: corners };
  }, [value]);

  const mark = size * MARK;
  return (
    <div className={cn("relative aspect-square", className)}>
      <svg viewBox={`0 0 ${size} ${size}`} className="block size-full" role="img" aria-label={label}>
        <rect width={size} height={size} rx={2.4} fill="#ffffff" />
        <path d={dots} fill="#0f1a2b" />
        {eyes.map(([x, y]) => (
          <g key={`${x}-${y}`} fill="none">
            <rect x={x + 0.5} y={y + 0.5} width={6} height={6} rx={1.4} stroke="#0f1a2b" strokeWidth={1} />
            <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.6} fill="#3d5d8c" />
          </g>
        ))}
        <rect x={(size - mark) / 2} y={(size - mark) / 2} width={mark} height={mark} rx={mark * 0.3} fill="#ffffff" />
      </svg>
      <span aria-hidden className="absolute inset-0 flex items-center justify-center">
        <span className="flex items-center justify-center rounded-[28%] bg-[#4e72a6] text-white" style={{ width: `${MARK * 80}%`, height: `${MARK * 80}%` }}>
          <OrbitMark className="size-[78%]" />
        </span>
      </span>
    </div>
  );
}
