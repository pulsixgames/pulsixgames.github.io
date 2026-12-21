import React from 'react';
import { Award, Check, SlidersHorizontal, Sun, X } from 'lucide-react';
import { FILM_LOOK_MAP } from '../data/presets';
import { BestShotResult } from '../types/photo';

export interface BestShotPreviewItem {
  id: string;
  label: string;
  imageUrl: string;
}

interface BestShotModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  result: BestShotResult | null;
  items: BestShotPreviewItem[];
  onClose: () => void;
  primaryActionLabel?: string;
  onApplyWinner?: (result: BestShotResult) => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: (result: BestShotResult) => void;
}

const SCORE_METRICS = [
  { key: 'lighting', label: 'Lighting' },
  { key: 'angle', label: 'Angle' },
  { key: 'composition', label: 'Framing' },
  { key: 'sharpness', label: 'Clarity' },
  { key: 'color', label: 'Color' },
] as const;

export const BestShotModal: React.FC<BestShotModalProps> = ({
  open,
  loading,
  error,
  result,
  items,
  onClose,
  primaryActionLabel = 'Use Best Shot',
  onApplyWinner,
  secondaryActionLabel,
  onSecondaryAction,
}) => {
  if (!open) return null;

  const winnerCandidate = result
    ? result.candidates.find((c) => c.id === result.winnerId) ?? result.candidates[0]
    : null;
  const winnerItem = result
    ? items.find((i) => i.id === result.winnerId) ?? items[0]
    : null;

  const ranked = result
    ? [...result.candidates].sort((a, b) => b.overallScore - a.overallScore)
    : [];

  const recommendedLook = result ? FILM_LOOK_MAP[result.suggestedLook] : null;

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-sm sm:items-center sm:p-5"
      onClick={onClose}
    >
      <div
        className="animate-panel-rise glass-surface-strong flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Best Shot Finder results"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-300/15 text-amber-300">
              <Award className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Best Shot Finder</h2>
              <p className="text-xs text-zinc-400">
                Scoring lighting, angles, framing, clarity, and color
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Best Shot Finder"
            className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="mb-5 flex items-center justify-center gap-2">
                {items.slice(0, 4).map((item, idx) => (
                  <div
                    key={item.id}
                    className="h-24 w-18 overflow-hidden rounded-xl ring-1 ring-white/15 animate-pulse"
                    style={{ animationDelay: `${idx * 140}ms` }}
                  >
                    <img
                      src={item.imageUrl}
                      alt={item.label}
                      className="h-full w-full object-cover"
                    />
                  </div>
                ))}
              </div>
              <p className="text-sm font-medium text-white">
                {items.length > 1
                  ? `Comparing ${items.length} shots for light, angle, and balance…`
                  : 'Evaluating lighting, camera angle, and framing…'}
              </p>
              <p className="mt-1 text-xs text-zinc-400">This usually takes a couple of seconds.</p>
            </div>
          ) : error ? (
            <div className="rounded-2xl bg-rose-500/12 p-5 text-center ring-1 ring-rose-400/25">
              <p className="text-sm font-medium text-rose-200">{error}</p>
            </div>
          ) : result && winnerCandidate ? (
            <div className="space-y-5">
              {/* Winner Spotlight */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                {winnerItem && (
                  <div className="relative overflow-hidden rounded-2xl bg-zinc-900 ring-1 ring-amber-300/60 sm:col-span-5">
                    <img
                      src={winnerItem.imageUrl}
                      alt={winnerItem.label}
                      className="aspect-[3/4] h-full w-full object-cover"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/80 to-transparent" />
                    <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between">
                      <div>
                        <span className="text-[11px] font-semibold text-amber-300">
                          Best Shot
                        </span>
                        <p className="truncate text-sm font-semibold text-white">
                          {result.winnerLabel}
                        </p>
                      </div>
                      <span className="font-mono-optical text-xl font-semibold text-white">
                        {winnerCandidate.overallScore}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex flex-col justify-between space-y-4 sm:col-span-7">
                  <div>
                    <h3 className="text-lg font-semibold leading-snug text-white">
                      {result.headline}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">
                      {result.whyItWins}
                    </p>
                  </div>

                  {/* Score Bars */}
                  <div className="space-y-2.5 border-t border-white/10 pt-3">
                    {SCORE_METRICS.map(({ key, label }) => {
                      const val = winnerCandidate.scores[key];
                      return (
                        <div key={key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-300">{label}</span>
                            <span className="font-mono-optical text-zinc-200">{val}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-300 to-emerald-300 transition-all duration-500"
                              style={{ width: `${val}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Practical Breakdown */}
              <div className="grid grid-cols-1 gap-3 border-t border-white/10 pt-4 sm:grid-cols-2">
                <div className="rounded-2xl bg-white/5 p-3.5 ring-1 ring-white/8">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                    <Sun className="h-3.5 w-3.5" />
                    <span>Lighting</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                    {result.lightingSummary}
                  </p>
                </div>
                <div className="rounded-2xl bg-white/5 p-3.5 ring-1 ring-white/8">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    <span>Angle &amp; Perspective</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                    {result.angleSummary}
                  </p>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-zinc-400">
                <span className="font-semibold text-zinc-200">Next shot tip:</span>{' '}
                {result.nextShotTip}
                {recommendedLook && (
                  <>
                    {' '}
                    · Recommended look:{' '}
                    <span className="font-semibold text-amber-200">{recommendedLook.name}</span>
                  </>
                )}
              </p>

              {/* All Candidate Rankings (when comparing multiple shots) */}
              {ranked.length > 1 && (
                <div className="border-t border-white/10 pt-4">
                  <h4 className="mb-2.5 text-xs font-semibold text-zinc-300">
                    All Compared Shots
                  </h4>
                  <div className="space-y-2">
                    {ranked.map((cand, idx) => {
                      const preview = items.find((i) => i.id === cand.id);
                      const isWinner = cand.id === result.winnerId;
                      return (
                        <div
                          key={cand.id}
                          className={`flex items-center gap-3 rounded-2xl p-2.5 ${
                            isWinner
                              ? 'bg-amber-300/10 ring-1 ring-amber-300/50'
                              : 'bg-white/4 ring-1 ring-white/8'
                          }`}
                        >
                          <span className="font-mono-optical w-5 text-center text-xs text-zinc-400">
                            #{idx + 1}
                          </span>
                          {preview && (
                            <img
                              src={preview.imageUrl}
                              alt={cand.label}
                              className="h-12 w-9 shrink-0 rounded-lg object-cover"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-white">
                              {cand.label}
                              {isWinner && (
                                <span className="ml-1.5 text-[11px] font-medium text-amber-300">
                                  · Winner
                                </span>
                              )}
                            </p>
                            <p className="truncate text-[11px] text-zinc-400">
                              {cand.lightingNote} · {cand.angleNote}
                            </p>
                          </div>
                          <span className="font-mono-optical text-sm font-semibold text-white">
                            {cand.overallScore}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Footer Actions */}
        {!loading && !error && result && (onApplyWinner || onSecondaryAction) && (
          <div className="pb-safe flex flex-col gap-2 border-t border-white/10 px-5 py-3.5 sm:flex-row sm:justify-end">
            {onSecondaryAction && secondaryActionLabel && (
              <button
                type="button"
                onClick={() => onSecondaryAction(result)}
                className="glass-button flex min-h-[44px] items-center justify-center rounded-2xl px-4 text-xs font-semibold text-white"
              >
                {secondaryActionLabel}
              </button>
            )}
            {onApplyWinner && (
              <button
                type="button"
                onClick={() => onApplyWinner(result)}
                className="glass-accent-button flex min-h-[44px] items-center justify-center gap-2 rounded-2xl px-5 text-xs font-semibold"
              >
                <Check className="h-4 w-4" />
                <span>{primaryActionLabel}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
