import { useMemo, useState } from 'react';
import type { ClipId, FrameContactEntry, LabDataResponse } from '../lib/types';
import { computeContactDelta } from '../lib/labMetrics';

interface ContactAnalysisViewProps {
  labData: LabDataResponse;
  initialClip: ClipId;
  onJumpToFrame: (clipId: ClipId, frame: number) => void;
}

type ContactMetric = 'maxDepth' | 'penetratingVerts' | 'triPairs';

function extractMetric(entry: FrameContactEntry, metric: ContactMetric): number {
  if (metric === 'maxDepth') {
    return Math.max(entry.P1_in_P2.max_mm, entry.P2_in_P1.max_mm);
  }
  if (metric === 'penetratingVerts') {
    return entry.P1_in_P2.verts + entry.P2_in_P1.verts;
  }
  return entry.tri_pairs;
}

export function ContactAnalysisView({
  labData,
  initialClip,
  onJumpToFrame,
}: ContactAnalysisViewProps) {
  const [clipId, setClipId] = useState<ClipId>(initialClip);
  const [metric, setMetric] = useState<ContactMetric>('maxDepth');
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number>(0);

  const baselineReport = labData.contactBaseline;
  const h5Report = labData.contactH5;

  const delta = useMemo(() => {
    if (!baselineReport || !h5Report) return null;
    return computeContactDelta(baselineReport.before, h5Report.before);
  }, [baselineReport, h5Report]);

  const baseFrames = baselineReport?.before_detail[clipId] ?? [];
  const h5Frames = h5Report?.before_detail[clipId] ?? [];

  const safeIdx = Math.max(0, Math.min(h5Frames.length - 1, selectedFrameIdx));
  const activeBase = baseFrames[safeIdx] ?? null;
  const activeH5 = h5Frames[safeIdx] ?? null;

  // Compute SVG polyline coordinates
  const chartW = 880;
  const chartH = 260;
  const padL = 52;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;

  const { maxVal, basePoints, h5Points, yTicks } = useMemo(() => {
    const vals: number[] = [];
    for (const f of baseFrames) vals.push(extractMetric(f, metric));
    for (const f of h5Frames) vals.push(extractMetric(f, metric));
    const rawMax = Math.max(10, ...vals);
    const niceMax = Math.ceil(rawMax / 10) * 10;

    const toX = (i: number, len: number) =>
      len <= 1 ? padL : padL + (i / (len - 1)) * innerW;
    const toY = (v: number) => padT + innerH - (v / niceMax) * innerH;

    const bPts = baseFrames.map((f, i) => ({
      x: toX(i, baseFrames.length),
      y: toY(extractMetric(f, metric)),
      frame: f.frame,
      kf: f.kf,
      val: extractMetric(f, metric),
    }));
    const hPts = h5Frames.map((f, i) => ({
      x: toX(i, h5Frames.length),
      y: toY(extractMetric(f, metric)),
      frame: f.frame,
      kf: f.kf,
      val: extractMetric(f, metric),
    }));

    return {
      maxVal: niceMax,
      basePoints: bPts,
      h5Points: hPts,
      yTicks: [0, niceMax * 0.25, niceMax * 0.5, niceMax * 0.75, niceMax],
    };
  }, [baseFrames, h5Frames, metric, innerW, innerH]);

  const metricUnit =
    metric === 'maxDepth' ? 'mm' : metric === 'penetratingVerts' ? 'verts' : 'tri pairs';

  const peakFrame = useMemo(() => {
    let best = h5Frames[0] ?? null;
    let bestVal = -1;
    for (const f of h5Frames) {
      const v = extractMetric(f, metric);
      if (v > bestVal) {
        bestVal = v;
        best = f;
      }
    }
    return best;
  }, [h5Frames, metric]);

  return (
    <main className="flex-1 overflow-y-auto bg-[#0e1116]">
      <div className="mx-auto max-w-[1200px] px-6 py-8 space-y-10">
        {/* Heading */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight text-[#f3f5f8] text-balance">
              Contact Penetration &amp; Morph Headroom Analysis
            </h1>
            <p className="text-sm text-[#9ba5b4] max-w-2xl">
              Per-frame 3-ray parity penetration comparison between exp_g2 baseline and exp_h5
              sparse contact morphs, paired with Stage 4E bone-region headroom diagnostics.
            </p>
          </div>

          <div
            className="inline-flex items-center rounded-lg bg-[#161b22] p-1 border border-white/10"
            role="group"
            aria-label="Select clip"
          >
            {(
              [
                ['4607', '4607 · Pre-web'],
                ['4626', '4626 · Spider web'],
                ['4679', '4679 · Trap arm'],
              ] as Array<[ClipId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setClipId(id);
                  setSelectedFrameIdx(0);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  clipId === id ? 'bg-[#2563eb] text-white' : 'text-[#9ba5b4] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Delta Summary Cards */}
        {baselineReport && h5Report && delta && (
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-white/10 bg-[#161b22] p-5 space-y-1">
              <div className="text-xs text-[#9ba5b4]">Mean Penetrating Vertices</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-[#f3f5f8]">
                {h5Report.before.mean_penetrating_verts.toFixed(1)}
              </div>
              <div className="text-xs font-mono tabular-nums text-emerald-400">
                {delta.meanVertsDelta} ({delta.meanVertsPct}%) vs exp_g2
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#161b22] p-5 space-y-1">
              <div className="text-xs text-[#9ba5b4]">Max Penetration Depth</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-[#f3f5f8]">
                {h5Report.before.max_depth_mm.toFixed(1)} mm
              </div>
              <div className="text-xs font-mono tabular-nums text-emerald-400">
                {delta.maxDepthDeltaMm.toFixed(1)} mm ({delta.maxDepthPct}%) vs 76.3 mm
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#161b22] p-5 space-y-1">
              <div className="text-xs text-[#9ba5b4]">Cross-Player Tri Pairs (69f)</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-[#f3f5f8]">
                {h5Report.before.sum_tri_pairs.toLocaleString()}
              </div>
              <div className="text-xs font-mono tabular-nums text-emerald-400">
                {delta.sumTriPairsDelta.toLocaleString()} ({delta.sumTriPairsPct}%) vs exp_g2
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#161b22] p-5 space-y-1">
              <div className="text-xs text-[#9ba5b4]">Active Morph Budget Cap</div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-[#f3f5f8]">
                {h5Report.params.budget_mm.toFixed(1)} mm
              </div>
              <div className="text-xs font-mono tabular-nums text-[#8a94a6]">
                156 P1 / 154 P2 verts at &lt;0.5 mm room
              </div>
            </div>
          </section>
        )}

        {/* Interactive Frame-by-Frame Chart */}
        <section className="rounded-xl border border-white/10 bg-[#161b22] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-base font-semibold text-[#f3f5f8]">
                Clip {clipId} Frame Curve · Baseline (exp_g2) vs Contact Morphs (exp_h5)
              </h2>
              <div className="flex items-center gap-4 text-xs text-[#9ba5b4]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-4 bg-[#f59e0b]" aria-hidden="true" />
                  <span>exp_g2 baseline</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-0.5 w-4 bg-[#3b82f6]" aria-hidden="true" />
                  <span>exp_h5 contact morphs</span>
                </span>
              </div>
            </div>

            <div
              className="inline-flex items-center rounded-lg bg-[#0d1117] p-1 border border-white/10"
              role="group"
              aria-label="Chart metric"
            >
              {(
                [
                  ['maxDepth', 'Max Depth (mm)'],
                  ['penetratingVerts', 'Penetrating Verts'],
                  ['triPairs', 'Cross Tri Pairs'],
                ] as Array<[ContactMetric, string]>
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMetric(m)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    metric === m ? 'bg-[#263040] text-white' : 'text-[#9ba5b4] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full min-w-[620px] h-auto select-none"
              role="img"
              aria-label={`Contact comparison chart for clip ${clipId}`}
            >
              {/* Horizontal grid lines */}
              {yTicks.map((tick) => {
                const y = padT + innerH - (tick / maxVal) * innerH;
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      x2={chartW - padR}
                      y1={y}
                      y2={y}
                      stroke="rgba(255,255,255,0.08)"
                      strokeWidth={1}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fill="#8a94a6"
                      fontSize={11}
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      {Math.round(tick)}
                    </text>
                  </g>
                );
              })}

              {/* 22 mm morph budget threshold line when viewing Max Depth */}
              {metric === 'maxDepth' && maxVal >= 22 && (
                <g>
                  <line
                    x1={padL}
                    x2={chartW - padR}
                    y1={padT + innerH - (21.8 / maxVal) * innerH}
                    y2={padT + innerH - (21.8 / maxVal) * innerH}
                    stroke="rgba(244, 63, 94, 0.55)"
                    strokeDasharray="4 4"
                    strokeWidth={1.25}
                  />
                  <text
                    x={chartW - padR - 4}
                    y={padT + innerH - (21.8 / maxVal) * innerH - 5}
                    textAnchor="end"
                    fill="#fb7185"
                    fontSize={10}
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    21.8 mm morph cap
                  </text>
                </g>
              )}

              {/* Baseline polyline */}
              {basePoints.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  points={basePoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                />
              )}

              {/* H5 polyline */}
              {h5Points.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#3b82f6"
                  strokeWidth={2.5}
                  points={h5Points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                />
              )}

              {/* Interactive frame nodes & keyframe markers */}
              {h5Points.map((pt, i) => {
                const isSelected = i === safeIdx;
                return (
                  <g key={pt.frame}>
                    {pt.kf && (
                      <line
                        x1={pt.x}
                        x2={pt.x}
                        y1={padT}
                        y2={padT + innerH}
                        stroke="rgba(148,163,184,0.16)"
                        strokeWidth={1}
                      />
                    )}
                    {(pt.kf || i === h5Points.length - 1) && (
                      <text
                        x={pt.x}
                        y={chartH - 10}
                        textAnchor="middle"
                        fill={isSelected ? '#f3f5f8' : '#8a94a6'}
                        fontSize={11}
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        F{pt.frame}
                      </text>
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 5.5 : pt.kf ? 3.5 : 2.5}
                      fill={isSelected ? '#f3f5f8' : '#3b82f6'}
                      stroke={isSelected ? '#3b82f6' : 'none'}
                      strokeWidth={isSelected ? 2 : 0}
                      className="cursor-pointer"
                      onClick={() => setSelectedFrameIdx(i)}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Selected Frame Inspector Bar */}
          {activeH5 && activeBase && (
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-[#f3f5f8]">
                  Frame {activeH5.frame} {activeH5.kf ? '· Keyframe' : '· Subframe'}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-[#9ba5b4]">
                  <span>
                    exp_g2: {extractMetric(activeBase, metric).toFixed(1)} {metricUnit}
                  </span>
                  <span aria-hidden="true">→</span>
                  <span className="text-[#60a5fa]">
                    exp_h5: {extractMetric(activeH5, metric).toFixed(1)} {metricUnit}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    P1→P2 {activeH5.P1_in_P2.verts}v ({activeH5.P1_in_P2.max_mm.toFixed(1)} mm)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    P2→P1 {activeH5.P2_in_P1.verts}v ({activeH5.P2_in_P1.max_mm.toFixed(1)} mm)
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {peakFrame && peakFrame.frame !== activeH5.frame && (
                  <button
                    type="button"
                    onClick={() => {
                      const idx = h5Frames.findIndex((f) => f.frame === peakFrame.frame);
                      if (idx >= 0) setSelectedFrameIdx(idx);
                    }}
                    className="rounded-lg border border-white/12 bg-[#0d1117] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] hover:text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Select Peak (F{peakFrame.frame})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onJumpToFrame(clipId, activeH5.frame)}
                  className="rounded-lg bg-[#2563eb] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8] transition-colors whitespace-nowrap shrink-0"
                >
                  Inspect Frame {activeH5.frame} in 3D
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Stage 4E Bone-Region Bottleneck Table (from P1_vertices.json & P2_vertices.json) */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {(['P1', 'P2'] as const).map((athlete) => {
            const summary = labData.vertexSummaries[athlete];
            if (!summary) return null;
            return (
              <div key={athlete} className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-lg font-semibold text-[#f3f5f8]">
                    {athlete === 'P1' ? 'Athlete P1 (Blue)' : 'Athlete P2 (Red)'} Penetration
                    Hotspots
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-[#9ba5b4]">
                    {summary.penetratingVertices} pen · {summary.deepOver22mm} &gt;22 mm
                  </span>
                </div>

                <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#161b22]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-white/10 text-[#9ba5b4]">
                        <th className="px-4 py-2.5 font-medium">Dominant Bone</th>
                        <th className="px-4 py-2.5 font-medium">Pen Verts</th>
                        <th className="px-4 py-2.5 font-medium">0-Headroom</th>
                        <th className="px-4 py-2.5 font-medium">Max Depth</th>
                        <th className="px-4 py-2.5 font-medium">Mean Depth</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8 font-mono tabular-nums text-[#e2e8f0]">
                      {summary.topRegions.map((row) => (
                        <tr key={row.bone}>
                          <td className="px-4 py-2.5 text-[#f3f5f8]">{row.bone}</td>
                          <td className="px-4 py-2.5">{row.penetratingVerts}</td>
                          <td className="px-4 py-2.5 text-amber-400">{row.zeroHeadroomVerts}</td>
                          <td className="px-4 py-2.5 text-rose-400">{row.maxPenMm.toFixed(1)} mm</td>
                          <td className="px-4 py-2.5">{row.meanPenMm.toFixed(1)} mm</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </main>
  );
}
