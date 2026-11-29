import { useState } from "react";
import { formatDate } from "../lib/format";

const W = 640;
const H = 180;
const PAD = { top: 12, right: 12, bottom: 24, left: 40 };

export interface ChartPoint {
    id: string;
    finishedAt: string;
    buildNumber: string | null;
}

interface LineChartProps<P extends ChartPoint> {
    points: readonly P[];
    label: string;
    value: (point: P) => number;
    format: (value: number) => string;
    /** Fixed y range (e.g. 0-100 for percentages); defaults to 0..max. */
    domain?: [number, number];
}

/** Single-series SVG line chart with a hover tooltip and an equivalent table for screen readers. */
export function LineChart<P extends ChartPoint>({ points, label, value, format, domain }: LineChartProps<P>) {
    const [hover, setHover] = useState<number>();
    const values = points.map(value);
    const [min, max] = domain ?? [0, Math.max(1, ...values)];
    const innerW = W - PAD.left - PAD.right;
    const innerH = H - PAD.top - PAD.bottom;
    const x = (i: number) => PAD.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
    const y = (v: number) => PAD.top + innerH - ((v - min) / (max - min || 1)) * innerH;
    const path = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const active = hover === undefined ? undefined : points[hover];

    return (
        <figure className="chart panel">
            <figcaption>{label}</figcaption>
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} across ${points.length} runs`}>
                {[min, (min + max) / 2, max].map((tick) => (
                    <g key={tick}>
                        <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} />
                        <text className="axis" x={PAD.left - 6} y={y(tick) + 4} textAnchor="end">
                            {format(tick)}
                        </text>
                    </g>
                ))}
                <path className="line" d={path} fill="none" />
                {points.map((point, i) => (
                    <g key={point.id}>
                        <circle className="dot" cx={x(i)} cy={y(values[i])} r={hover === i ? 5 : 3.5} />
                        <rect
                            x={x(i) - 14}
                            y={PAD.top}
                            width={28}
                            height={innerH}
                            fill="transparent"
                            onMouseEnter={() => setHover(i)}
                            onMouseLeave={() => setHover(undefined)}
                        />
                    </g>
                ))}
                {active && hover !== undefined && (
                    <g className="tooltip" transform={`translate(${Math.min(x(hover), W - 150)},${PAD.top})`}>
                        <rect width={146} height={40} rx={4} />
                        <text x={8} y={16}>{`#${active.buildNumber ?? "—"} · ${format(values[hover])}`}</text>
                        <text x={8} y={31} className="axis">
                            {formatDate(active.finishedAt)}
                        </text>
                    </g>
                )}
            </svg>
            <details>
                <summary>Show as table</summary>
                <table className="data">
                    <thead>
                        <tr>
                            <th>Build</th>
                            <th>Finished</th>
                            <th>{label}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {points.map((point, i) => (
                            <tr key={point.id}>
                                <td>#{point.buildNumber ?? "—"}</td>
                                <td>{formatDate(point.finishedAt)}</td>
                                <td>{format(values[i])}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </details>
        </figure>
    );
}
