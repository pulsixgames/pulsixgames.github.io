import React, { useRef, useState } from 'react';
import { CropAspectPreset, CropSettings } from '../types/photo';

interface CropOverlayProps {
  crop: CropSettings;
  onChange: (next: CropSettings) => void;
  onCommit: () => void;
  mediaAspect: number; // width / height of full canvas being cropped
  showFineGrid?: boolean;
}

const ASPECT_RATIO_VALUES: Record<Exclude<CropAspectPreset, 'free'>, number> = {
  '3:4': 3 / 4,
  '4:5': 4 / 5,
  '1:1': 1,
  '9:16': 9 / 16,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
};

type DragState =
  | { type: 'move'; startX: number; startY: number; origin: CropSettings }
  | {
      type: 'resize';
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startX: number;
      startY: number;
      origin: CropSettings;
    };

const MIN_DIM = 0.16;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export const CropOverlay: React.FC<CropOverlayProps> = ({
  crop,
  onChange,
  onCommit,
  mediaAspect,
  showFineGrid = false,
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);

  const toNorm = (clientX: number, clientY: number) => {
    const r = boxRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) return { x: 0.5, y: 0.5 };
    return {
      x: clamp((clientX - r.left) / r.width, 0, 1),
      y: clamp((clientY - r.top) / r.height, 0, 1),
    };
  };

  const handleMoveStart = (e: React.PointerEvent) => {
    e.stopPropagation();
    const p = toNorm(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ type: 'move', startX: p.x, startY: p.y, origin: { ...crop } });
  };

  const handleResizeStart = (e: React.PointerEvent, corner: 'nw' | 'ne' | 'sw' | 'se') => {
    e.stopPropagation();
    const p = toNorm(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ type: 'resize', corner, startX: p.x, startY: p.y, origin: { ...crop } });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    e.stopPropagation();
    const p = toNorm(e.clientX, e.clientY);

    if (drag.type === 'move') {
      const dx = p.x - drag.startX;
      const dy = p.y - drag.startY;
      onChange({
        ...drag.origin,
        x: clamp(drag.origin.x + dx, 0, 1 - drag.origin.width),
        y: clamp(drag.origin.y + dy, 0, 1 - drag.origin.height),
      });
      return;
    }

    const o = drag.origin;
    let left = o.x;
    let top = o.y;
    let right = o.x + o.width;
    let bottom = o.y + o.height;

    if (drag.corner.includes('w')) left = clamp(p.x, 0, right - MIN_DIM);
    if (drag.corner.includes('e')) right = clamp(p.x, left + MIN_DIM, 1);
    if (drag.corner.includes('n')) top = clamp(p.y, 0, bottom - MIN_DIM);
    if (drag.corner.includes('s')) bottom = clamp(p.y, top + MIN_DIM, 1);

    let nextW = right - left;
    let nextH = bottom - top;

    if (crop.aspectPreset !== 'free' && mediaAspect > 0) {
      const targetNormRatio = ASPECT_RATIO_VALUES[crop.aspectPreset] / mediaAspect;
      // Preserve locked aspect ratio inside bounds
      const candidateH = nextW / targetNormRatio;
      if (candidateH <= 1 - (drag.corner.includes('n') ? 0 : top) && candidateH >= MIN_DIM) {
        nextH = candidateH;
        if (drag.corner.includes('n')) top = bottom - nextH;
      } else {
        const candidateW = nextH * targetNormRatio;
        if (candidateW >= MIN_DIM && candidateW <= 1) {
          nextW = candidateW;
          if (drag.corner.includes('w')) left = right - nextW;
        }
      }
      left = clamp(left, 0, 1 - nextW);
      top = clamp(top, 0, 1 - nextH);
    }

    onChange({
      ...crop,
      x: left,
      y: top,
      width: clamp(nextW, MIN_DIM, 1 - left),
      height: clamp(nextH, MIN_DIM, 1 - top),
    });
  };

  const handlePointerUp = () => {
    if (!drag) return;
    setDrag(null);
    onCommit();
  };

  return (
    <div
      ref={boxRef}
      className="absolute inset-0 z-20 touch-none select-none overflow-hidden rounded-2xl"
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div
        className="absolute"
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.width * 100}%`,
          height: `${crop.height * 100}%`,
          boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.56)',
        }}
      >
        <div
          onPointerDown={handleMoveStart}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="absolute inset-0 cursor-grab border border-white/85 active:cursor-grabbing"
        >
          {/* Rule of thirds */}
          <div className="pointer-events-none absolute inset-0 opacity-65">
            <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/55" />
            <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/55" />
            <div className="absolute top-1/3 left-0 right-0 h-px bg-white/55" />
            <div className="absolute top-2/3 left-0 right-0 h-px bg-white/55" />
          </div>

          {/* Extra straighten alignment grid while straightening */}
          {showFineGrid && (
            <div className="pointer-events-none absolute inset-0 opacity-45">
              {[20, 40, 60, 80].map((pct) => (
                <React.Fragment key={pct}>
                  <div
                    className="absolute top-0 bottom-0 w-px bg-amber-200/70"
                    style={{ left: `${pct}%` }}
                  />
                  <div
                    className="absolute left-0 right-0 h-px bg-amber-200/70"
                    style={{ top: `${pct}%` }}
                  />
                </React.Fragment>
              ))}
            </div>
          )}
        </div>

        {/* 4 Corner Handles */}
        {(
          [
            { key: 'nw', pos: '-left-3 -top-3', border: 'border-l-[3px] border-t-[3px]', inner: 'left-3 top-3' },
            { key: 'ne', pos: '-right-3 -top-3', border: 'border-r-[3px] border-t-[3px]', inner: 'right-3 top-3' },
            { key: 'sw', pos: '-left-3 -bottom-3', border: 'border-l-[3px] border-b-[3px]', inner: 'left-3 bottom-3' },
            { key: 'se', pos: '-right-3 -bottom-3', border: 'border-r-[3px] border-b-[3px]', inner: 'right-3 bottom-3' },
          ] as const
        ).map(({ key, pos, border, inner }) => (
          <button
            key={key}
            type="button"
            onPointerDown={(e) => handleResizeStart(e, key)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            aria-label={`Resize crop ${key.toUpperCase()} corner`}
            className={`absolute ${pos} z-30 flex h-10 w-10 items-center justify-center touch-none focus:outline-none`}
            style={{
              cursor: key === 'nw' || key === 'se' ? 'nwse-resize' : 'nesw-resize',
            }}
          >
            <span
              className={`pointer-events-none absolute ${inner} h-5 w-5 border-amber-300 ${border}`}
            />
          </button>
        ))}
      </div>
    </div>
  );
};
