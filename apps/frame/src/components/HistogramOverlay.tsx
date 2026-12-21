import React from 'react';
import { HistogramStats } from '../lib/imageEngine';

interface HistogramOverlayProps {
  stats: HistogramStats | null;
  onClose?: () => void;
}

export const HistogramOverlay: React.FC<HistogramOverlayProps> = ({ stats, onClose }) => {
  if (!stats) return null;

  const width = 128;
  const height = 42;
  const step = width / (stats.bins.length - 1);

  const pathPoints = stats.bins.map((val, idx) => {
    const x = (idx * step).toFixed(1);
    const y = (height - Math.max(1, val * (height - 4))).toFixed(1);
    return `${x},${y}`;
  });
  const areaD = `M 0,${height} L ${pathPoints.join(' L ')} L ${width},${height} Z`;
  const lineD = `M ${pathPoints.join(' L ')}`;

  const hiAlert = stats.highlightClipPct > 5.5;
  const shAlert = stats.shadowClipPct > 12;

  return (
    <div
      onClick={onClose}
      role="status"
      aria-label={`Brightness histogram: ${stats.label}`}
      className="glass-surface-strong pointer-events-auto cursor-pointer rounded-2xl px-3 py-2 shadow-xl"
    >
      <div className="mb-1 flex items-center justify-between gap-3">
        <span
          className={`text-[10px] font-semibold tracking-tight ${
            stats.status === 'balanced'
              ? 'text-emerald-300'
              : stats.status === 'bright'
                ? 'text-amber-300'
                : 'text-zinc-200'
          }`}
        >
          {stats.label}
        </span>
        {(hiAlert || shAlert) && (
          <span className="font-mono-optical text-[9px] text-rose-300">
            {hiAlert ? 'CLIP+' : 'DARK'}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-9 w-32 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="histFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(255,255,255,0.62)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0.08)" />
          </linearGradient>
        </defs>

        {/* Quarter tonal grid */}
        <line x1={width * 0.25} y1="0" x2={width * 0.25} y2={height} stroke="rgba(255,255,255,0.10)" strokeWidth="0.6" />
        <line x1={width * 0.5} y1="0" x2={width * 0.5} y2={height} stroke="rgba(255,255,255,0.14)" strokeWidth="0.6" />
        <line x1={width * 0.75} y1="0" x2={width * 0.75} y2={height} stroke="rgba(255,255,255,0.10)" strokeWidth="0.6" />

        <path d={areaD} fill="url(#histFill)" />
        <path d={lineD} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="1" strokeLinejoin="round" />

        {/* Shadow & highlight clipping indicators */}
        {shAlert && (
          <rect x="0" y="0" width="3" height={height} fill="rgba(147,197,253,0.85)" rx="1" />
        )}
        {hiAlert && (
          <rect x={width - 3} y="0" width="3" height={height} fill="rgba(251,191,36,0.92)" rx="1" />
        )}
      </svg>
    </div>
  );
};
