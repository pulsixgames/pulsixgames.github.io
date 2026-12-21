import React, { useRef, useState } from 'react';
import { GridMode, NormalizedFrame } from '../types/photo';

interface FrameOverlayProps {
  frame: NormalizedFrame | null;
  onChangeFrame: (next: NormalizedFrame) => void;
  gridMode: GridMode;
  drawMode: boolean;
  onExitDrawMode: () => void;
  alignment: 'ready' | 'adjust' | null;
  isScanning: boolean;
  horizonAngleDeg: number | null;
  onTapFocus: (normX: number, normY: number) => void;
  focusPoint: { x: number; y: number; key: number } | null;
  exposureEV: number;
  onChangeExposureEV: (next: number) => void;
}

type DragAction =
  | { type: 'move'; startX: number; startY: number; origin: NormalizedFrame }
  | {
      type: 'resize';
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startX: number;
      startY: number;
      origin: NormalizedFrame;
    }
  | { type: 'draw'; startX: number; startY: number };

const MIN_SIZE = 0.16;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const FrameOverlay: React.FC<FrameOverlayProps> = ({
  frame,
  onChangeFrame,
  gridMode,
  drawMode,
  onExitDrawMode,
  alignment,
  isScanning,
  horizonAngleDeg,
  onTapFocus,
  focusPoint,
  exposureEV,
  onChangeExposureEV,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragAction, setDragAction] = useState<DragAction | null>(null);
  const movedRef = useRef(false);

  const toNormalized = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((clientX - rect.left) / rect.width, 0, 1),
      y: clamp((clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const p = toNormalized(e.clientX, e.clientY);
    movedRef.current = false;

    if (drawMode) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragAction({ type: 'draw', startX: p.x, startY: p.y });
      onChangeFrame({ x: p.x, y: p.y, width: 0.02, height: 0.02 });
      return;
    }

    onTapFocus(p.x, p.y);
  };

  const handleFrameMoveStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!frame || drawMode) return;
    e.stopPropagation();
    const p = toNormalized(e.clientX, e.clientY);
    movedRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragAction({ type: 'move', startX: p.x, startY: p.y, origin: { ...frame } });
  };

  const handleResizeStart = (
    e: React.PointerEvent<HTMLButtonElement>,
    corner: 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    if (!frame) return;
    e.stopPropagation();
    const p = toNormalized(e.clientX, e.clientY);
    movedRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragAction({ type: 'resize', corner, startX: p.x, startY: p.y, origin: { ...frame } });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragAction) return;
    e.stopPropagation();
    const p = toNormalized(e.clientX, e.clientY);

    if (dragAction.type === 'move') {
      const dx = p.x - dragAction.startX;
      const dy = p.y - dragAction.startY;
      if (Math.abs(dx) > 0.004 || Math.abs(dy) > 0.004) movedRef.current = true;
      const nextX = clamp(dragAction.origin.x + dx, 0, 1 - dragAction.origin.width);
      const nextY = clamp(dragAction.origin.y + dy, 0, 1 - dragAction.origin.height);
      onChangeFrame({ ...dragAction.origin, x: nextX, y: nextY });
      return;
    }

    if (dragAction.type === 'draw') {
      movedRef.current = true;
      const x = Math.min(dragAction.startX, p.x);
      const y = Math.min(dragAction.startY, p.y);
      const width = Math.max(0.05, Math.abs(p.x - dragAction.startX));
      const height = Math.max(0.05, Math.abs(p.y - dragAction.startY));
      onChangeFrame({
        x: clamp(x, 0, 0.95),
        y: clamp(y, 0, 0.95),
        width: clamp(width, 0.05, 1 - x),
        height: clamp(height, 0.05, 1 - y),
      });
      return;
    }

    if (dragAction.type === 'resize') {
      const o = dragAction.origin;
      let left = o.x;
      let top = o.y;
      let right = o.x + o.width;
      let bottom = o.y + o.height;

      if (dragAction.corner.includes('w')) left = clamp(p.x, 0, right - MIN_SIZE);
      if (dragAction.corner.includes('e')) right = clamp(p.x, left + MIN_SIZE, 1);
      if (dragAction.corner.includes('n')) top = clamp(p.y, 0, bottom - MIN_SIZE);
      if (dragAction.corner.includes('s')) bottom = clamp(p.y, top + MIN_SIZE, 1);

      onChangeFrame({ x: left, y: top, width: right - left, height: bottom - top });
    }
  };

  const handlePointerUp = () => {
    if (!dragAction) return;
    if (dragAction.type === 'draw' && frame) {
      if (frame.width < MIN_SIZE || frame.height < MIN_SIZE) {
        const w = Math.max(0.45, frame.width);
        const h = Math.max(0.45, frame.height);
        onChangeFrame({
          x: clamp(frame.x, 0.04, 0.96 - w),
          y: clamp(frame.y, 0.04, 0.96 - h),
          width: w,
          height: h,
        });
      }
      onExitDrawMode();
    }
    setDragAction(null);
  };

  const isAligned = alignment === 'ready';
  const frameColor = isAligned ? '#6EE7B7' : '#F5B731';
  const isLevel = horizonAngleDeg !== null && Math.abs(horizonAngleDeg) < 1.5;

  return (
    <div
      ref={containerRef}
      className={`absolute inset-0 z-10 touch-none select-none ${
        drawMode ? 'cursor-crosshair' : 'cursor-pointer'
      }`}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      aria-label="Viewfinder frame area. Tap to focus or adjust composition."
    >
      {/* Composition grid */}
      {gridMode === 'thirds' && (
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/24" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/24" />
          <div className="absolute top-1/3 left-0 right-0 h-px bg-white/24" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-white/24" />
        </div>
      )}

      {gridMode === 'golden' && (
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute left-[38.2%] top-0 bottom-0 w-px bg-amber-200/30" />
          <div className="absolute left-[61.8%] top-0 bottom-0 w-px bg-amber-200/30" />
          <div className="absolute top-[38.2%] left-0 right-0 h-px bg-amber-200/30" />
          <div className="absolute top-[61.8%] left-0 right-0 h-px bg-amber-200/30" />
        </div>
      )}

      {gridMode === 'center' && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="relative h-8 w-8">
            <div className="absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 bg-white/45" />
            <div className="absolute top-1/2 left-0 right-0 h-px -translate-y-1/2 bg-white/45" />
          </div>
        </div>
      )}

      {/* Horizon Level Bar */}
      {horizonAngleDeg !== null && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 flex-col items-center justify-center gap-2">
          <div className="relative flex w-44 items-center justify-between">
            <span
              className={`h-px w-10 transition-colors ${isLevel ? 'bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,0.75)]' : 'bg-white/45'}`}
            />
            <span
              className={`h-0.5 w-16 rounded-full transition-transform duration-75 ${
                isLevel ? 'bg-emerald-300 shadow-[0_0_10px_rgba(110,231,183,0.8)]' : 'bg-amber-300/95'
              }`}
              style={{ transform: `rotate(${clamp(-horizonAngleDeg, -22, 22)}deg)` }}
            />
            <span
              className={`h-px w-10 transition-colors ${isLevel ? 'bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,0.75)]' : 'bg-white/45'}`}
            />
          </div>
          <span
            className={`font-mono-optical rounded-full bg-black/50 px-2.5 py-0.5 text-[10px] font-medium backdrop-blur-md transition-colors ${
              isLevel ? 'text-emerald-300' : 'text-amber-200'
            }`}
          >
            {isLevel
              ? 'Level · 0.0°'
              : `${horizonAngleDeg > 0 ? '↻' : '↺'} ${Math.abs(horizonAngleDeg).toFixed(1)}°`}
          </span>
        </div>
      )}

      {/* Subtle scanning shimmer while Find a Shot analyzes */}
      {isScanning && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div
            className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-transparent via-amber-300/90 to-transparent shadow-[0_0_24px_rgba(245,183,49,0.9)]"
            style={{
              animation: 'scanSweep 1.25s cubic-bezier(0.4, 0, 0.2, 1) infinite',
            }}
          />
          <style>{`
            @keyframes scanSweep {
              0% { transform: translateY(4vh); opacity: 0.2; }
              50% { opacity: 1; }
              100% { transform: translateY(72vh); opacity: 0.2; }
            }
          `}</style>
        </div>
      )}

      {/* Suggested / User-drawn Composition Frame */}
      {frame && (
        <div
          className="absolute"
          style={{
            left: `${frame.x * 100}%`,
            top: `${frame.y * 100}%`,
            width: `${frame.width * 100}%`,
            height: `${frame.height * 100}%`,
            boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.36)',
          }}
        >
          {/* Draggable interior */}
          <div
            onPointerDown={handleFrameMoveStart}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            className={`absolute inset-0 cursor-grab active:cursor-grabbing border transition-colors ${
              isAligned ? 'border-emerald-300/75' : 'border-amber-300/80'
            }`}
          >
            {/* Subtle interior rule-of-thirds guides */}
            <div className="pointer-events-none absolute inset-0 opacity-45">
              <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/40" />
              <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/40" />
              <div className="absolute top-1/3 left-0 right-0 h-px bg-white/40" />
              <div className="absolute top-2/3 left-0 right-0 h-px bg-white/40" />
            </div>
          </div>

          {/* Four generous touch-friendly corner resize brackets */}
          {(
            [
              { key: 'nw', pos: '-left-4 -top-4', border: 'border-l-[3px] border-t-[3px] rounded-tl-md', inner: 'left-4 top-4' },
              { key: 'ne', pos: '-right-4 -top-4', border: 'border-r-[3px] border-t-[3px] rounded-tr-md', inner: 'right-4 top-4' },
              { key: 'sw', pos: '-left-4 -bottom-4', border: 'border-l-[3px] border-b-[3px] rounded-bl-md', inner: 'left-4 bottom-4' },
              { key: 'se', pos: '-right-4 -bottom-4', border: 'border-r-[3px] border-b-[3px] rounded-br-md', inner: 'right-4 bottom-4' },
            ] as const
          ).map(({ key, pos, border, inner }) => (
            <button
              key={key}
              type="button"
              onPointerDown={(e) => handleResizeStart(e, key)}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              aria-label={`Resize composition frame ${key.toUpperCase()} corner`}
              className={`absolute ${pos} z-20 flex h-11 w-11 items-center justify-center touch-none cursor-nwse-resize focus:outline-none`}
              style={{
                cursor:
                  key === 'nw' || key === 'se' ? 'nwse-resize' : 'nesw-resize',
              }}
            >
              <span
                className={`pointer-events-none absolute ${inner} h-5 w-5 ${border}`}
                style={{ borderColor: frameColor }}
              />
            </button>
          ))}
        </div>
      )}

      {/* Tap-to-focus optical reticle with exposure adjustment */}
      {focusPoint && !drawMode && (
        <div
          key={focusPoint.key}
          className="animate-focus-reticle pointer-events-auto absolute z-20"
          style={{
            left: `${clamp(focusPoint.x, 0.12, 0.84) * 100}%`,
            top: `${clamp(focusPoint.y, 0.14, 0.82) * 100}%`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="relative flex items-center gap-3">
            <div className="h-16 w-16 rounded-md border border-amber-300/95 shadow-[0_0_16px_rgba(245,183,49,0.3)]">
              <span className="absolute left-1/2 top-0 h-2 w-px -translate-x-1/2 bg-amber-300" />
              <span className="absolute left-1/2 bottom-0 h-2 w-px -translate-x-1/2 bg-amber-300" />
              <span className="absolute top-1/2 left-0 h-px w-2 -translate-y-1/2 bg-amber-300" />
              <span className="absolute top-1/2 right-0 h-px w-2 -translate-y-1/2 bg-amber-300" />
            </div>
            <div className="glass-surface flex flex-col items-center rounded-xl px-2 py-2.5">
              <input
                type="range"
                min={-2}
                max={2}
                step={0.1}
                value={exposureEV}
                onChange={(e) => onChangeExposureEV(Number(e.target.value))}
                aria-label="Exposure brightness"
                className="studio-slider h-20 w-7"
                style={{
                  writingMode: 'vertical-lr',
                  direction: 'rtl',
                }}
              />
              <span className="font-mono-optical mt-1 text-[10px] text-amber-200">
                {exposureEV > 0 ? `+${exposureEV.toFixed(1)}` : exposureEV.toFixed(1)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
