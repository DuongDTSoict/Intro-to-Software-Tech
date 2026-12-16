import { useEffect, useMemo, useRef, useState } from 'react';

interface Props {
  data: { label: string; value: number; tip?: string }[];
  format: (n: number) => string;
  height?: number;
  color?: string;
  /** Dữ liệu đếm (lượt, người): vạch chia chỉ là số nguyên. */
  integer?: boolean;
}

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
};
const compact = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}tr` : n >= 10_000 ? `${Math.round(n / 1000)}K` : n.toLocaleString('vi-VN'));

/** Biểu đồ cột một chuỗi: cột ≤ 24px, đầu bo 4px, lưới mảnh, tooltip theo từng cột. */
export default function ColumnChart({ data, format, height = 220, color = '#0d9488', integer }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Vẽ theo đúng chiều rộng thật để chữ trên trục giữ cỡ 11px.
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pad = { l: 44, r: 8, t: 12, b: 28 };
  const raw = Math.max(0, ...data.map((d) => d.value));
  const max = useMemo(() => (integer ? Math.max(4, Math.ceil(raw / 4) * 4) : niceMax(raw)), [raw, integer]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const band = (W - pad.l - pad.r) / Math.max(1, data.length);
  const barW = Math.min(24, band * 0.6);
  const y = (v: number) => pad.t + (height - pad.t - pad.b) * (1 - v / max);
  const labelEvery = Math.ceil(data.length / Math.max(2, Math.floor(W / 56)));

  return (
    <div ref={wrap} style={{ position: 'relative' }}>
      <svg width={W} height={height} style={{ display: 'block' }} role="img" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#eceff1" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="rgba(0,0,0,.5)">
              {compact(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = pad.l + band * i + (band - barW) / 2;
          const top = y(d.value);
          const h = Math.max(0, height - pad.b - top);
          const r = Math.min(4, h);
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + band * i} y={pad.t} width={band} height={height - pad.t - pad.b} fill="transparent" />
              {h > 0 && (
                <path
                  d={`M${x},${height - pad.b} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${height - pad.b} Z`}
                  fill={color}
                  opacity={hover === null || hover === i ? 1 : 0.45}
                />
              )}
              {i % labelEvery === 0 && (
                <text x={pad.l + band * i + band / 2} y={height - 8} textAnchor="middle" fontSize={11} fill="rgba(0,0,0,.5)">
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={height - pad.b} y2={height - pad.b} stroke="#cfd8dc" strokeWidth={1} />
      </svg>
      {hover !== null && data[hover] && (
        <div
          style={{
            position: 'absolute',
            left: `${((pad.l + band * hover + band / 2) / W) * 100}%`,
            top: 0,
            transform: 'translateX(-50%)',
            background: '#1f2933',
            color: '#fff',
            padding: '6px 10px',
            borderRadius: 6,
            fontSize: 12,
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          <div style={{ opacity: 0.75 }}>{data[hover].tip ?? data[hover].label}</div>
          <b>{format(data[hover].value)}</b>
        </div>
      )}
    </div>
  );
}
