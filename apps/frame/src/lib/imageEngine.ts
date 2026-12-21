import { FILM_LOOK_MAP } from '../data/presets';
import {
  AiUpscaleProfile,
  AspectRatioKey,
  ASPECT_RATIO_META,
  DEFAULT_CROP,
  EditAdjustments,
  ExportFrameOptions,
  ExportResolutionId,
  NormalizedFrame,
  PhotoEditState,
} from '../types/photo';

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

function clamp(n: number, min: number, max: number): number {
  return n < min ? min : n > max ? max : n;
}

export function combineAdjustments(edits: PhotoEditState): {
  merged: EditAdjustments;
  strengthRatio: number;
  look: (typeof FILM_LOOK_MAP)[keyof typeof FILM_LOOK_MAP];
} {
  const look = FILM_LOOK_MAP[edits.lookId] ?? FILM_LOOK_MAP.original;
  const s = clamp(edits.lookStrength, 0, 100) / 100;
  const user = edits.adjustments;
  const base = look.baseAdjustments;

  return {
    look,
    strengthRatio: s,
    merged: {
      brightness: clamp(base.brightness * s + user.brightness, -120, 120),
      contrast: clamp(base.contrast * s + user.contrast, -120, 120),
      highlights: clamp(base.highlights * s + user.highlights, -120, 120),
      shadows: clamp(base.shadows * s + user.shadows, -120, 120),
      warmth: clamp(base.warmth * s + user.warmth, -120, 120),
      tint: clamp(base.tint * s + user.tint, -120, 120),
      color: clamp(base.color * s + user.color, -120, 120),
      grain: clamp(base.grain * s + user.grain, 0, 100),
      fade: clamp(base.fade * s + user.fade, 0, 100),
      vignette: clamp(base.vignette * s + user.vignette, 0, 100),
    },
  };
}

/** Fast deterministic hash for repeatable organic film grain across renders */
function grainNoise(idx: number): number {
  let x = (idx * 374761393 + 668265263) | 0;
  x = (x ^ (x >>> 13)) * 1274126177;
  return (((x ^ (x >>> 16)) >>> 0) / 4294967295) * 2 - 1;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image data.'));
    img.src = src;
  });
}

/**
 * Pixel-accurate non-destructive rendering engine.
 * Works identically for live preview canvases and full-resolution exports.
 */
export function applyEditsToCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  target: HTMLCanvasElement,
  edits: PhotoEditState,
  maxDimension?: number,
  options?: { skipCropBox?: boolean }
): void {
  const srcW =
    source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH =
    source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;

  if (!srcW || !srcH) return;

  const crop = edits.crop ?? DEFAULT_CROP;
  const rot = ((crop.rotationDeg % 360) + 360) % 360;
  const swapped = rot === 90 || rot === 270;
  const baseW = swapped ? srcH : srcW;
  const baseH = swapped ? srcW : srcH;

  // Stage 1: render rotated / straightened / flipped image onto an intermediate canvas if needed
  const needsTransform =
    rot !== 0 || Math.abs(crop.straightenDeg) > 0.05 || crop.flipH;

  let transformed: HTMLImageElement | HTMLCanvasElement = source;
  let transW = srcW;
  let transH = srcH;

  if (needsTransform) {
    const tmp = document.createElement('canvas');
    // Limit intermediate working canvas gracefully when previewing
    let workScale = 1;
    if (maxDimension && Math.max(baseW, baseH) > maxDimension * 1.35) {
      workScale = (maxDimension * 1.35) / Math.max(baseW, baseH);
    }
    transW = Math.max(1, Math.round(baseW * workScale));
    transH = Math.max(1, Math.round(baseH * workScale));
    tmp.width = transW;
    tmp.height = transH;
    const tCtx = tmp.getContext('2d');
    if (tCtx) {
      tCtx.save();
      tCtx.translate(transW / 2, transH / 2);
      if (crop.flipH) tCtx.scale(-1, 1);

      const angleRad = ((rot + crop.straightenDeg) * Math.PI) / 180;
      tCtx.rotate(angleRad);

      // Zoom slightly during straighten so rotated corners never expose dark empty wedges
      const sRad = Math.abs(crop.straightenDeg) * (Math.PI / 180);
      const zoom =
        sRad > 0.0005
          ? Math.max(
              (transW * Math.cos(sRad) + transH * Math.sin(sRad)) / transW,
              (transW * Math.sin(sRad) + transH * Math.cos(sRad)) / transH
            )
          : 1;

      const drawW = (swapped ? transH : transW) * zoom;
      const drawH = (swapped ? transW : transH) * zoom;
      tCtx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
      tCtx.restore();
      transformed = tmp;
    }
  }

  // Stage 2: apply normalized crop box (unless Crop Editor is currently showing the full canvas)
  let sx = 0;
  let sy = 0;
  let sw = transW;
  let sh = transH;

  if (!options?.skipCropBox && crop) {
    const cx = clamp(crop.x, 0, 0.92);
    const cy = clamp(crop.y, 0, 0.92);
    const cw = clamp(crop.width, 0.08, 1 - cx);
    const ch = clamp(crop.height, 0.08, 1 - cy);
    sx = Math.round(cx * transW);
    sy = Math.round(cy * transH);
    sw = Math.max(1, Math.round(cw * transW));
    sh = Math.max(1, Math.round(ch * transH));
  }

  let outW = sw;
  let outH = sh;
  if (maxDimension && Math.max(sw, sh) > maxDimension) {
    const scale = maxDimension / Math.max(sw, sh);
    outW = Math.max(1, Math.round(sw * scale));
    outH = Math.max(1, Math.round(sh * scale));
  }

  target.width = outW;
  target.height = outH;
  const ctx = target.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  ctx.drawImage(transformed, sx, sy, sw, sh, 0, 0, outW, outH);

  const { merged, look, strengthRatio } = combineAdjustments(edits);

  const isNeutral =
    edits.lookId === 'original' &&
    merged.brightness === 0 &&
    merged.contrast === 0 &&
    merged.highlights === 0 &&
    merged.shadows === 0 &&
    merged.warmth === 0 &&
    merged.tint === 0 &&
    merged.color === 0 &&
    merged.grain === 0 &&
    merged.fade === 0 &&
    merged.vignette === 0;

  if (isNeutral) return;

  const imgData = ctx.getImageData(0, 0, outW, outH);
  const data = imgData.data;

  const brightOffset = (merged.brightness / 100) * 62;
  const contrastFactor = Math.pow((100 + merged.contrast * 0.78) / 100, 1.35);
  const highlightsAmt = (merged.highlights / 100) * 58;
  const shadowsAmt = (merged.shadows / 100) * 62;
  const warmthAmt = (merged.warmth / 100) * 34;
  const tintAmt = (merged.tint / 100) * 26;
  const satFactor = merged.color <= -99 ? 0 : Math.max(0, 1 + merged.color / 100);
  const fadeLift = (merged.fade / 100) * 42;
  const grainAmt = (merged.grain / 100) * 26;
  const vigAmt = (merged.vignette / 100) * 0.72;
  const halationAmt = (look.halation ?? 0) * strengthRatio * 0.65;

  const grayMix = look.grayscale ? strengthRatio : 0;
  const shadowTint = look.shadowTint ?? [0, 0, 0];
  const highlightTint = look.highlightTint ?? [0, 0, 0];

  const halfW = outW / 2;
  const halfH = outH / 2;
  const maxDistSq = halfW * halfW + halfH * halfH;

  for (let y = 0; y < outH; y++) {
    const dy = y - halfH;
    const dySq = dy * dy;
    const rowOffset = y * outW;

    for (let x = 0; x < outW; x++) {
      const pIdx = (rowOffset + x) << 2;
      let r = data[pIdx];
      let g = data[pIdx + 1];
      let b = data[pIdx + 2];

      // Brightness
      if (brightOffset !== 0) {
        r += brightOffset;
        g += brightOffset;
        b += brightOffset;
      }

      // Luminance for selective tonal controls
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const lumClamped = lum < 0 ? 0 : lum > 1 ? 1 : lum;

      // Shadows & highlights recovery / boost
      if (shadowsAmt !== 0) {
        const w = (1 - lumClamped) * (1 - lumClamped);
        const delta = shadowsAmt * w;
        r += delta;
        g += delta;
        b += delta;
      }
      if (highlightsAmt !== 0) {
        const w = lumClamped * lumClamped;
        const delta = highlightsAmt * w;
        r += delta;
        g += delta;
        b += delta;
      }

      // Contrast pivot around mid-grey
      if (contrastFactor !== 1) {
        r = (r - 128) * contrastFactor + 128;
        g = (g - 128) * contrastFactor + 128;
        b = (b - 128) * contrastFactor + 128;
      }

      // White balance warmth & tint
      if (warmthAmt !== 0 || tintAmt !== 0) {
        r += warmthAmt + tintAmt * 0.65;
        g += -tintAmt * 0.55;
        b += -warmthAmt + tintAmt * 0.5;
      }

      // Subtle film split-toning
      if (strengthRatio > 0) {
        const sWeight = (1 - lumClamped) * (1 - lumClamped) * strengthRatio;
        const hWeight = lumClamped * lumClamped * strengthRatio;
        r += shadowTint[0] * sWeight + highlightTint[0] * hWeight;
        g += shadowTint[1] * sWeight + highlightTint[1] * hWeight;
        b += shadowTint[2] * sWeight + highlightTint[2] * hWeight;
      }

      // Subtle CineStill warm highlight glow (halation approximation)
      if (halationAmt > 0 && lumClamped > 0.72) {
        const hw = (lumClamped - 0.72) / 0.28;
        r += halationAmt * hw;
        g += halationAmt * hw * 0.25;
      }

      // Color saturation & optional monochrome mix
      const postLum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (satFactor !== 1) {
        r = postLum + (r - postLum) * satFactor;
        g = postLum + (g - postLum) * satFactor;
        b = postLum + (b - postLum) * satFactor;
      }
      if (grayMix > 0) {
        // Gentle red-weighted B&W for flattering skin tones
        const silverLum = 0.34 * r + 0.56 * g + 0.1 * b;
        r = r * (1 - grayMix) + silverLum * grayMix;
        g = g * (1 - grayMix) + silverLum * grayMix;
        b = b * (1 - grayMix) + silverLum * grayMix;
      }

      // Matte print fade (lifts blacks gently, softens peak white)
      if (fadeLift > 0) {
        const t = fadeLift / 255;
        r = r * (1 - t * 0.9) + fadeLift;
        g = g * (1 - t * 0.9) + fadeLift;
        b = b * (1 - t * 0.9) + fadeLift;
      }

      // Vignette
      if (vigAmt > 0) {
        const dx = x - halfW;
        const distNorm = (dx * dx + dySq) / maxDistSq;
        const vigFactor = 1 - vigAmt * Math.pow(distNorm, 1.35);
        r *= vigFactor;
        g *= vigFactor;
        b *= vigFactor;
      }

      // Fine analog film grain
      if (grainAmt > 0) {
        const n = grainNoise(rowOffset + x) * grainAmt;
        // Slightly stronger grain in midtones, gentler in deep shadows/highlights
        const midWeight = 0.45 + 0.55 * (1 - Math.abs(lumClamped - 0.5) * 2);
        const gn = n * midWeight;
        r += gn;
        g += gn;
        b += gn;
      }

      data[pIdx] = clampByte(r);
      data[pIdx + 1] = clampByte(g);
      data[pIdx + 2] = clampByte(b);
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/** Generate a compressed JPEG preview for fast local library display */
export async function renderPreviewDataUrl(
  originalDataUrl: string,
  edits: PhotoEditState,
  maxDimension = 540
): Promise<string> {
  const img = await loadImage(originalDataUrl);
  const canvas = document.createElement('canvas');
  applyEditsToCanvas(img, canvas, edits, maxDimension);
  return canvas.toDataURL('image/jpeg', 0.84);
}

export interface ResolutionPresetMeta {
  id: ExportResolutionId;
  label: string;
  shortLabel: string;
  longEdge: number | null;
  detail: string;
}

export const EXPORT_RESOLUTION_PRESETS: ResolutionPresetMeta[] = [
  { id: 'original', label: 'Original', shortLabel: 'Orig', longEdge: null, detail: 'Native size' },
  { id: '720p', label: '720p HD', shortLabel: '720p', longEdge: 1280, detail: 'Fast share' },
  { id: '1080p', label: '1080p FHD', shortLabel: '1080p', longEdge: 1920, detail: 'Crisp social' },
  { id: '1440p', label: '1440p 2K', shortLabel: '2K', longEdge: 2560, detail: 'Retina display' },
  { id: '4k', label: '4K UHD', shortLabel: '4K', longEdge: 3840, detail: 'Large print' },
  { id: '5k', label: '5K Ultra', shortLabel: '5K', longEdge: 5120, detail: 'Max detail' },
];

export function computeTargetDimensions(
  srcW: number,
  srcH: number,
  resolutionId: ExportResolutionId
): { width: number; height: number; scaleFactor: number } {
  if (!srcW || !srcH) return { width: srcW, height: srcH, scaleFactor: 1 };
  const preset = EXPORT_RESOLUTION_PRESETS.find((p) => p.id === resolutionId);
  if (!preset || preset.longEdge === null) {
    return { width: Math.round(srcW), height: Math.round(srcH), scaleFactor: 1 };
  }
  const currentLong = Math.max(srcW, srcH);
  const scaleFactor = preset.longEdge / currentLong;
  return {
    width: Math.max(1, Math.round(srcW * scaleFactor)),
    height: Math.max(1, Math.round(srcH * scaleFactor)),
    scaleFactor,
  };
}

/**
 * Multi-pass progressive high-quality canvas resize.
 * Stepping gradually yields far sharper, cleaner edges than a single jump.
 */
function progressiveResizeCanvas(
  source: HTMLCanvasElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  if (source.width === targetW && source.height === targetH) return source;

  let current: HTMLCanvasElement = source;
  let curW = source.width;
  let curH = source.height;

  const isUpscaling = targetW > curW || targetH > curH;

  if (isUpscaling) {
    while (curW * 1.65 < targetW || curH * 1.65 < targetH) {
      const nextW = Math.min(targetW, Math.round(curW * 1.6));
      const nextH = Math.min(targetH, Math.round(curH * 1.6));
      const step = document.createElement('canvas');
      step.width = nextW;
      step.height = nextH;
      const sCtx = step.getContext('2d');
      if (!sCtx) break;
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = 'high';
      sCtx.drawImage(current, 0, 0, curW, curH, 0, 0, nextW, nextH);
      current = step;
      curW = nextW;
      curH = nextH;
    }
  } else {
    while (curW * 0.55 > targetW || curH * 0.55 > targetH) {
      const nextW = Math.max(targetW, Math.round(curW * 0.55));
      const nextH = Math.max(targetH, Math.round(curH * 0.55));
      const step = document.createElement('canvas');
      step.width = nextW;
      step.height = nextH;
      const sCtx = step.getContext('2d');
      if (!sCtx) break;
      sCtx.imageSmoothingEnabled = true;
      sCtx.imageSmoothingQuality = 'high';
      sCtx.drawImage(current, 0, 0, curW, curH, 0, 0, nextW, nextH);
      current = step;
      curW = nextW;
      curH = nextH;
    }
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = targetW;
  finalCanvas.height = targetH;
  const fCtx = finalCanvas.getContext('2d');
  if (!fCtx) return current;
  fCtx.imageSmoothingEnabled = true;
  fCtx.imageSmoothingQuality = 'high';
  fCtx.drawImage(current, 0, 0, curW, curH, 0, 0, targetW, targetH);
  return finalCanvas;
}

/**
 * Edge-aware luminance unsharp mask + flat-region denoise + chroma smoothing + midtone clarity.
 * Tuned directly by the AI analysis profile returned from /api/upscale-profile.
 */
function applySmartUpscaleEnhance(
  canvas: HTMLCanvasElement,
  profile: AiUpscaleProfile,
  scaleFactor: number
): void {
  const w = canvas.width;
  const h = canvas.height;
  if (w < 4 || h < 4) return;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const src = imgData.data;
  const out = new Uint8ClampedArray(src);

  // Scale strength softly with enlargement factor so 720p doesn't look crunchy and 4K/5K look crisp
  const scaleBoost = clamp(0.62 + (Math.max(1, scaleFactor) - 1) * 0.28, 0.55, 1.18);
  const sharpAmt = (clamp(profile.sharpness, 0, 100) / 100) * 1.15 * scaleBoost;
  const microAmt = (clamp(profile.microContrast, 0, 100) / 100) * 0.22;
  const denoiseAmt = (clamp(profile.denoise, 0, 100) / 100) * 0.45;
  const chromaAmt = (clamp(profile.chromaSmooth, 0, 100) / 100) * 0.42;
  const hiProtect = clamp(profile.highlightProtect, 0, 100) / 100;

  // Threshold separating flat noise from real edges (0..255 luma scale)
  const edgeThreshold = 4 + (denoiseAmt * 18);
  const rowStride = w * 4;

  // Process interior pixels cleanly; border pixels copy straight through
  for (let y = 1; y < h - 1; y++) {
    const row = y * rowStride;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x * 4;
      const r0 = src[i];
      const g0 = src[i + 1];
      const b0 = src[i + 2];

      // 4-neighbor cross + center weighted average (fast cache-friendly 3×3 approximation)
      const iL = i - 4;
      const iR = i + 4;
      const iU = i - rowStride;
      const iD = i + rowStride;

      const avgR = (src[iL] + src[iR] + src[iU] + src[iD]) * 0.25;
      const avgG = (src[iL + 1] + src[iR + 1] + src[iU + 1] + src[iD + 1]) * 0.25;
      const avgB = (src[iL + 2] + src[iR + 2] + src[iU + 2] + src[iD + 2]) * 0.25;

      const lum0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      const lumAvg = 0.299 * avgR + 0.587 * avgG + 0.114 * avgB;
      const detail = lum0 - lumAvg;
      const absDetail = Math.abs(detail);

      // Edge-preserving luminance delta
      let lumDelta = 0;
      if (absDetail < edgeThreshold) {
        // Flat region: gently suppress noise/banding
        lumDelta = -detail * denoiseAmt;
      } else {
        // Real edge / texture: apply adaptive halo-free luminance sharpening
        const normLum = lum0 / 255;
        const hiMask = normLum > 0.72 ? 1 - ((normLum - 0.72) / 0.28) * hiProtect : 1;
        // Soft roll-off prevents harsh white halos on extreme high-contrast edges
        const clampedDetail = clamp(detail, -28, 28);
        lumDelta = clampedDetail * sharpAmt * hiMask;
      }

      // Subtle midtone clarity / micro-contrast lift
      if (microAmt > 0) {
        const nl = lum0 / 255;
        const midWeight = 4 * nl * (1 - nl); // peaks at 0.5 midtone, 0 at black/white
        lumDelta += (nl - 0.5) * 48 * microAmt * midWeight;
      }

      // Optional flat-region chroma noise smoothing (keeps edges vibrant!)
      let r = r0 + lumDelta;
      let g = g0 + lumDelta;
      let b = b0 + lumDelta;

      if (chromaAmt > 0 && absDetail < edgeThreshold * 1.4) {
        const cBlend = chromaAmt * (1 - absDetail / (edgeThreshold * 1.4));
        const cb0 = b0 - lum0;
        const cr0 = r0 - lum0;
        const cbAvg = avgB - lumAvg;
        const crAvg = avgR - lumAvg;
        const dCb = (cbAvg - cb0) * cBlend;
        const dCr = (crAvg - cr0) * cBlend;
        r += dCr;
        b += dCb;
        g -= dCr * 0.5 + dCb * 0.19;
      }

      out[i] = clampByte(r);
      out[i + 1] = clampByte(g);
      out[i + 2] = clampByte(b);
    }
  }

  imgData.data.set(out);
  ctx.putImageData(imgData, 0, 0);
}

/** Export full-quality Blob from the untouched original + current non-destructive edits + optional resolution upscale & Gallery Mat / Polaroid border */
export async function renderFullQualityBlob(
  originalDataUrl: string,
  edits: PhotoEditState,
  format: 'image/jpeg' | 'image/png' = 'image/jpeg',
  frameOptions?: ExportFrameOptions
): Promise<Blob> {
  const img = await loadImage(originalDataUrl);
  const baseCanvas = document.createElement('canvas');
  applyEditsToCanvas(img, baseCanvas, edits);

  let photoCanvas: HTMLCanvasElement = baseCanvas;
  const upscale = frameOptions?.upscale;

  if (upscale && upscale.resolutionId !== 'original') {
    const target = computeTargetDimensions(baseCanvas.width, baseCanvas.height, upscale.resolutionId);
    photoCanvas = progressiveResizeCanvas(baseCanvas, target.width, target.height);

    if (upscale.mode === 'ai' && upscale.aiProfile) {
      applySmartUpscaleEnhance(photoCanvas, upscale.aiProfile, target.scaleFactor);
    }
  } else if (upscale && upscale.mode === 'ai' && upscale.aiProfile) {
    // Allow AI detail enhancement even at native Original resolution
    applySmartUpscaleEnhance(photoCanvas, upscale.aiProfile, 1);
  }

  let exportCanvas: HTMLCanvasElement = photoCanvas;

  if (frameOptions && frameOptions.style !== 'none') {
    const pW = photoCanvas.width;
    const pH = photoCanvas.height;
    const baseSide = Math.max(pW, pH);

    const isPolaroid = frameOptions.style === 'polaroid';
    const sidePad = Math.round(baseSide * (isPolaroid ? 0.065 : 0.085));
    const topPad = Math.round(baseSide * (isPolaroid ? 0.065 : 0.085));
    const bottomPad = Math.round(baseSide * (isPolaroid ? 0.21 : frameOptions.caption ? 0.13 : 0.085));

    const framed = document.createElement('canvas');
    framed.width = pW + sidePad * 2;
    framed.height = pH + topPad + bottomPad;
    const fCtx = framed.getContext('2d');
    if (fCtx) {
      // Soft archival paper tone
      fCtx.fillStyle = isPolaroid ? '#FAF8F4' : '#F8F7F4';
      fCtx.fillRect(0, 0, framed.width, framed.height);

      // Subtle hairline print recess shadow
      fCtx.save();
      fCtx.shadowColor = 'rgba(0, 0, 0, 0.08)';
      fCtx.shadowBlur = Math.max(4, Math.round(baseSide * 0.006));
      fCtx.shadowOffsetY = Math.round(baseSide * 0.002);
      fCtx.drawImage(photoCanvas, sidePad, topPad, pW, pH);
      fCtx.restore();

      // Optional caption / look label printed cleanly below photo
      const caption = frameOptions.caption?.trim();
      const lookDef = FILM_LOOK_MAP[edits.lookId];
      const showMeta = frameOptions.includeMeta !== false;

      if (caption || (isPolaroid && showMeta)) {
        fCtx.fillStyle = isPolaroid ? '#2E2B26' : '#4B4740';
        fCtx.textAlign = 'center';
        fCtx.textBaseline = 'middle';

        const centerY = topPad + pH + bottomPad / 2;
        if (caption) {
          const titleSize = Math.max(16, Math.round(baseSide * (isPolaroid ? 0.032 : 0.022)));
          fCtx.font = `500 ${titleSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
          fCtx.fillText(
            caption,
            framed.width / 2,
            showMeta && lookDef && edits.lookId !== 'original'
              ? centerY - titleSize * 0.55
              : centerY
          );
        }

        if (showMeta && lookDef && (edits.lookId !== 'original' || !caption)) {
          const metaSize = Math.max(12, Math.round(baseSide * 0.015));
          fCtx.fillStyle = '#878177';
          fCtx.font = `500 ${metaSize}px "JetBrains Mono", ui-monospace, monospace`;
          const dateStr = new Intl.DateTimeFormat(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }).format(Date.now());
          const metaLine =
            edits.lookId !== 'original'
              ? `${lookDef.name.toUpperCase()}  ·  ${dateStr.toUpperCase()}`
              : `FRAME  ·  ${dateStr.toUpperCase()}`;
          fCtx.fillText(
            metaLine,
            framed.width / 2,
            caption ? centerY + metaSize * 1.15 : centerY
          );
        }
      }

      exportCanvas = framed;
    }
  }

  return new Promise((resolve, reject) => {
    exportCanvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not export image file.'));
      },
      format,
      0.95
    );
  });
}

export interface HistogramStats {
  bins: number[]; // 64 normalized 0..1 luminance bins
  highlightClipPct: number; // % pixels >= 248
  shadowClipPct: number; // % pixels <= 8
  meanLuminance: number; // 0..1
  status: 'balanced' | 'bright' | 'dark' | 'high-contrast';
  label: string;
}

const histCanvas =
  typeof document !== 'undefined' ? document.createElement('canvas') : null;

export function computeHistogramFromElement(
  element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  filterCss?: string
): HistogramStats | null {
  if (!histCanvas) return null;
  const w = 96;
  const h = 72;
  histCanvas.width = w;
  histCanvas.height = h;
  const ctx = histCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  try {
    ctx.filter = filterCss && filterCss.trim() ? filterCss : 'none';
    ctx.drawImage(element, 0, 0, w, h);
    ctx.filter = 'none';
    const data = ctx.getImageData(0, 0, w, h).data;
    const bins = new Array<number>(64).fill(0);
    let hiClip = 0;
    let shClip = 0;
    let sum = 0;
    const total = w * h;

    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const bin = Math.min(63, Math.max(0, Math.floor((lum / 255) * 63)));
      bins[bin]++;
      sum += lum;
      if (lum >= 248) hiClip++;
      if (lum <= 8) shClip++;
    }

    const maxBin = Math.max(1, ...bins);
    const normBins = bins.map((c) => c / maxBin);
    const highlightClipPct = (hiClip / total) * 100;
    const shadowClipPct = (shClip / total) * 100;
    const meanLuminance = sum / (total * 255);

    let status: HistogramStats['status'] = 'balanced';
    let label = 'Balanced light';
    if (highlightClipPct > 5.5 && shadowClipPct > 8) {
      status = 'high-contrast';
      label = 'High contrast';
    } else if (highlightClipPct > 5.5 || meanLuminance > 0.72) {
      status = 'bright';
      label = 'Highlights bright';
    } else if (shadowClipPct > 12 || meanLuminance < 0.22) {
      status = 'dark';
      label = 'Shadows dark';
    }

    return {
      bins: normBins,
      highlightClipPct,
      shadowClipPct,
      meanLuminance,
      status,
      label,
    };
  } catch {
    return null;
  }
}

/**
 * Capture an image from a <video> or <img> element, cropped accurately to
 * either the selected aspect ratio or a user-adjusted normalized frame.
 */
export function captureElementToDataUrl(
  element: HTMLVideoElement | HTMLImageElement,
  aspectRatio: AspectRatioKey,
  options?: {
    mirror?: boolean;
    exposureEV?: number;
    warmthK?: number;
    cropFrame?: NormalizedFrame | null;
    maxDimension?: number;
    quality?: number;
  }
): { dataUrl: string; width: number; height: number } {
  const isVideo = element instanceof HTMLVideoElement;
  const srcW = isVideo ? element.videoWidth : element.naturalWidth || element.width;
  const srcH = isVideo ? element.videoHeight : element.naturalHeight || element.height;

  if (!srcW || !srcH) {
    throw new Error('Camera preview is not ready yet.');
  }

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;

  // First compute the visible cover crop matching aspectRatio
  const targetRatio = ASPECT_RATIO_META[aspectRatio].ratio;
  const srcRatio = srcW / srcH;

  if (srcRatio > targetRatio) {
    sw = srcH * targetRatio;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / targetRatio;
    sy = (srcH - sh) / 2;
  }

  // If user has an active Find-a-Shot frame and wants cropped capture, apply it safely
  if (options?.cropFrame) {
    const f = options.cropFrame;
    const fx = clamp(f.x, 0, 0.9);
    const fy = clamp(f.y, 0, 0.9);
    const fw = clamp(f.width, 0.1, 1 - fx);
    const fh = clamp(f.height, 0.1, 1 - fy);
    sx = sx + fx * sw;
    sy = sy + fy * sh;
    sw = fw * sw;
    sh = fh * sh;
  }

  const maxDim = options?.maxDimension ?? 1600;
  let outW = Math.round(sw);
  let outH = Math.round(sh);
  if (Math.max(outW, outH) > maxDim) {
    const scale = maxDim / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * scale));
    outH = Math.max(1, Math.round(outH * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to prepare capture canvas.');

  const brightness = options?.exposureEV ? 1 + options.exposureEV * 0.24 : 1;
  const warmthFilter =
    options?.warmthK && Math.abs(options.warmthK - 5500) > 250
      ? options.warmthK > 5500
        ? ` sepia(${Math.min(0.28, (options.warmthK - 5500) / 8000).toFixed(3)})`
        : ''
      : '';
  ctx.filter = `brightness(${brightness.toFixed(3)})${warmthFilter}`;

  if (options?.mirror) {
    ctx.translate(outW, 0);
    ctx.scale(-1, 1);
  }

  ctx.drawImage(element, sx, sy, sw, sh, 0, 0, outW, outH);
  ctx.filter = 'none';

  return {
    dataUrl: canvas.toDataURL('image/jpeg', options?.quality ?? 0.93),
    width: outW,
    height: outH,
  };
}

/** Downscale any imported image file into a fast local-library JPEG DataURL */
export async function importFileToDataUrl(file: File, maxDimension = 1800): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  aspectRatio: AspectRatioKey;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    let outW = img.naturalWidth || img.width;
    let outH = img.naturalHeight || img.height;
    if (Math.max(outW, outH) > maxDimension) {
      const scale = maxDimension / Math.max(outW, outH);
      outW = Math.max(1, Math.round(outW * scale));
      outH = Math.max(1, Math.round(outH * scale));
    }
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to read image.');
    ctx.drawImage(img, 0, 0, outW, outH);

    const ratio = outW / outH;
    let aspectRatio: AspectRatioKey = '3:4';
    if (ratio > 0.9) aspectRatio = '1:1';
    else if (ratio > 0.77) aspectRatio = '4:5';
    else if (ratio < 0.65) aspectRatio = '9:16';

    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.92),
      width: outW,
      height: outH,
      aspectRatio,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareImageBlob(
  blob: Blob,
  filename: string,
  title: string
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], filename, { type: blob.type || 'image/jpeg' });
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
  };

  if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        title,
        files: [file],
      });
      return 'shared';
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to direct download
    }
  }

  triggerDownload(blob, filename);
  return 'downloaded';
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, data] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] || 'image/jpeg';
  const binary = atob(data);
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    arr[i] = binary.charCodeAt(i);
  }
  return new Blob([arr], { type: mime });
}

export function formatCapturedDate(ts: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(ts);
}
