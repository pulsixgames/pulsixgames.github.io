import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BookmarkPlus,
  Check,
  ClipboardCopy,
  ClipboardPaste,
  Columns2,
  Crop,
  Download,
  Eye,
  Film,
  FlipHorizontal2,
  MessageCircle,
  Redo2,
  RotateCcw,
  RotateCw,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { ADJUSTMENT_CONTROLS, FILM_LOOKS, FILM_LOOK_MAP } from '../data/presets';
import {
  applyEditsToCanvas,
  computeTargetDimensions,
  dataUrlToBlob,
  EXPORT_RESOLUTION_PRESETS,
  loadImage,
  renderFullQualityBlob,
  renderPreviewDataUrl,
  shareImageBlob,
  triggerDownload,
} from '../lib/imageEngine';
import {
  AiUpscaleProfile,
  AppChatContext,
  BestShotResult,
  CropAspectPreset,
  CropSettings,
  CustomPreset,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_CROP,
  DEFAULT_EDIT_STATE,
  EditAdjustments,
  ExportFrameStyle,
  ExportResolutionId,
  ExportUpscaleMode,
  FilmLookId,
  isCropModified,
  isEditModified,
  PhotoEditState,
  PhotoRecord,
} from '../types/photo';
import { BestShotModal } from './BestShotModal';
import { CropOverlay } from './CropOverlay';

interface DevelopViewProps {
  photo: PhotoRecord;
  customPresets: CustomPreset[];
  onSaveCustomPreset: (name: string, edits: PhotoEditState) => void;
  onDeleteCustomPreset: (id: string) => void;
  copiedEdits: PhotoEditState | null;
  onCopyEdits: (edits: PhotoEditState) => void;
  onSaveEdits: (id: string, edits: PhotoEditState, previewDataUrl: string) => Promise<void>;
  onBackToCamera: () => void;
  onOpenLibrary: () => void;
  onOpenChat: () => void;
  onContextChange?: (partial: Partial<AppChatContext>) => void;
  registerSnapshotGetter?: (getter: (() => Promise<string | null>) | null) => void;
  onNotice: (message: string) => void;
}

type DevelopTab = 'looks' | 'adjust' | 'crop';

const CROP_PRESETS: Array<{ id: CropAspectPreset; label: string; ratio?: number }> = [
  { id: 'free', label: 'Free' },
  { id: '3:4', label: '3:4', ratio: 3 / 4 },
  { id: '4:5', label: '4:5', ratio: 4 / 5 },
  { id: '1:1', label: '1:1', ratio: 1 },
  { id: '9:16', label: '9:16', ratio: 9 / 16 },
  { id: '4:3', label: '4:3', ratio: 4 / 3 },
  { id: '16:9', label: '16:9', ratio: 16 / 9 },
];

function cloneCrop(crop?: CropSettings): CropSettings {
  return crop ? { ...crop } : { ...DEFAULT_CROP };
}

function cloneEdits(e: PhotoEditState): PhotoEditState {
  return {
    lookId: e.lookId,
    lookStrength: e.lookStrength,
    adjustments: { ...e.adjustments },
    crop: e.crop ? { ...e.crop } : undefined,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function fitAspectCrop(mediaAspect: number, preset: CropAspectPreset, current: CropSettings): CropSettings {
  if (preset === 'free' || mediaAspect <= 0) {
    return { ...current, aspectPreset: 'free' };
  }
  const targetRatio = CROP_PRESETS.find((p) => p.id === preset)?.ratio;
  if (!targetRatio) return { ...current, aspectPreset: 'free' };

  // Compute largest centered crop matching target aspect inside normalized 0..1 space
  const normRatio = targetRatio / mediaAspect; // (w_norm / h_norm)
  let w = 1;
  let h = w / normRatio;
  if (h > 1) {
    h = 1;
    w = h * normRatio;
  }
  const x = (1 - w) / 2;
  const y = (1 - h) / 2;
  return {
    ...current,
    x,
    y,
    width: w,
    height: h,
    aspectPreset: preset,
  };
}

export const DevelopView: React.FC<DevelopViewProps> = ({
  photo,
  customPresets,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  copiedEdits,
  onCopyEdits,
  onSaveEdits,
  onBackToCamera,
  onOpenLibrary,
  onOpenChat,
  onContextChange,
  registerSnapshotGetter,
  onNotice,
}) => {
  const mainCanvasRef = useRef<HTMLCanvasElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement>(null);
  const compareContainerRef = useRef<HTMLDivElement>(null);
  const sourceImgRef = useRef<HTMLImageElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const latestEditsRef = useRef<PhotoEditState>(cloneEdits(photo.edits));

  const [imgReady, setImgReady] = useState(false);
  const [mediaAspect, setMediaAspect] = useState(3 / 4);
  const [edits, setEdits] = useState<PhotoEditState>(() => cloneEdits(photo.edits));
  const [history, setHistory] = useState<PhotoEditState[]>(() => [cloneEdits(photo.edits)]);
  const [historyIdx, setHistoryIdx] = useState(0);

  const [activeTab, setActiveTab] = useState<DevelopTab>('looks');
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [splitCompare, setSplitCompare] = useState(false);
  const [splitPct, setSplitPct] = useState(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [isStraightening, setIsStraightening] = useState(false);

  const [isExporting, setIsExporting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);
  const [exportFrameStyle, setExportFrameStyle] = useState<ExportFrameStyle>('none');
  const [exportResolution, setExportResolution] = useState<ExportResolutionId>('original');
  const [exportUpscaleMode, setExportUpscaleMode] = useState<ExportUpscaleMode>('standard');
  const [aiUpscaleProfile, setAiUpscaleProfile] = useState<AiUpscaleProfile | null>(null);
  const [aiProfileLoading, setAiProfileLoading] = useState(false);
  const [aiProfileError, setAiProfileError] = useState<string | null>(null);
  const [exportCaption, setExportCaption] = useState(photo.label);
  const [exportIncludeMeta, setExportIncludeMeta] = useState(true);
  const [exportPreviewUrl, setExportPreviewUrl] = useState<string | null>(null);
  const [exportSourceSize, setExportSourceSize] = useState<{ w: number; h: number }>({
    w: photo.width,
    h: photo.height,
  });
  const [dirty, setDirty] = useState(false);

  const [presetFormOpen, setPresetFormOpen] = useState(false);
  const [presetName, setPresetName] = useState('');

  const [bestShotOpen, setBestShotOpen] = useState(false);
  const [bestShotLoading, setBestShotLoading] = useState(false);
  const [bestShotError, setBestShotError] = useState<string | null>(null);
  const [bestShotResult, setBestShotResult] = useState<BestShotResult | null>(null);

  const [lookThumbnails, setLookThumbnails] = useState<Record<string, string>>({});
  const [activeAdjKey, setActiveAdjKey] = useState<keyof EditAdjustments>('brightness');

  const currentCrop = useMemo(() => cloneCrop(edits.crop), [edits.crop]);

  // Reset editor state if user switches to a different photo
  useEffect(() => {
    const initial = cloneEdits(photo.edits);
    latestEditsRef.current = initial;
    setEdits(initial);
    setHistory([initial]);
    setHistoryIdx(0);
    setDirty(false);
    setCompareOriginal(false);
    setSplitCompare(false);
    setSplitPct(50);
    setExportCaption(photo.label);
    setExportResolution('original');
    setExportUpscaleMode('standard');
    setAiUpscaleProfile(null);
    setAiProfileError(null);
    setExportSourceSize({ w: photo.width, h: photo.height });
    setImgReady(false);

    let cancelled = false;
    loadImage(photo.originalDataUrl)
      .then((img) => {
        if (cancelled) return;
        sourceImgRef.current = img;
        setImgReady(true);

        // Build fast thumbnails for every film look using the user's ACTUAL photo
        const thumbs: Record<string, string> = {};
        const tCanvas = document.createElement('canvas');
        for (const look of FILM_LOOKS) {
          applyEditsToCanvas(
            img,
            tCanvas,
            {
              lookId: look.id,
              lookStrength: look.defaultStrength,
              adjustments: { ...DEFAULT_ADJUSTMENTS },
            },
            136
          );
          thumbs[look.id] = tCanvas.toDataURL('image/jpeg', 0.72);
        }
        if (!cancelled) {
          setLookThumbnails(thumbs);
        }
      })
      .catch(() => {
        if (!cancelled) onNotice('Could not load original photo data.');
      });

    return () => {
      cancelled = true;
    };
  }, [photo.id, photo.originalDataUrl, photo.label, onNotice]);

  // Render live canvas preview smoothly with rAF throttling
  useEffect(() => {
    if (!imgReady || !sourceImgRef.current || !mainCanvasRef.current) return;

    const skipCropBox = activeTab === 'crop';
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (!sourceImgRef.current || !mainCanvasRef.current) return;
      const stateToRender =
        compareOriginal && !splitCompare
          ? {
              ...DEFAULT_EDIT_STATE,
              crop: edits.crop,
            }
          : edits;
      applyEditsToCanvas(sourceImgRef.current, mainCanvasRef.current, stateToRender, 1080, {
        skipCropBox,
      });
      if (mainCanvasRef.current.height > 0) {
        setMediaAspect(mainCanvasRef.current.width / mainCanvasRef.current.height);
      }

      // Render aligned untouched original canvas for split-slider compare
      if (splitCompare && !skipCropBox && originalCanvasRef.current) {
        applyEditsToCanvas(
          sourceImgRef.current,
          originalCanvasRef.current,
          {
            ...DEFAULT_EDIT_STATE,
            crop: edits.crop,
          },
          1080
        );
      }
    });

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [imgReady, edits, compareOriginal, splitCompare, activeTab]);

  // Generate crisp live mini preview & measure exact cropped base dimensions inside Export sheet
  useEffect(() => {
    if (!exportSheetOpen || !imgReady || !sourceImgRef.current) return;
    const img = sourceImgRef.current;
    const baseW = img.naturalWidth || photo.width;
    const baseH = img.naturalHeight || photo.height;
    const crop = edits.crop ?? DEFAULT_CROP;
    const rot = ((crop.rotationDeg % 360) + 360) % 360;
    const swapped = rot === 90 || rot === 270;
    const orientedW = swapped ? baseH : baseW;
    const orientedH = swapped ? baseW : baseH;
    setExportSourceSize({
      w: Math.max(1, Math.round(orientedW * clamp(crop.width, 0.08, 1))),
      h: Math.max(1, Math.round(orientedH * clamp(crop.height, 0.08, 1))),
    });

    const c = document.createElement('canvas');
    applyEditsToCanvas(img, c, edits, 360);
    setExportPreviewUrl(c.toDataURL('image/jpeg', 0.85));
  }, [exportSheetOpen, imgReady, edits, exportFrameStyle, photo.width, photo.height]);

  // Helper to fetch AI-tuned edge-aware upscale parameters (cached per photo)
  const fetchAiUpscaleProfile = async (
    targetRes: ExportResolutionId
  ): Promise<AiUpscaleProfile | null> => {
    if (!sourceImgRef.current) return null;
    setAiProfileLoading(true);
    setAiProfileError(null);
    try {
      const c = document.createElement('canvas');
      applyEditsToCanvas(sourceImgRef.current, c, edits, 768);
      const previewBase64 = c.toDataURL('image/jpeg', 0.78);
      const res = await fetch('/api/upscale-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: previewBase64,
          mimeType: 'image/jpeg',
          targetResolution: targetRes,
          sourceWidth: exportSourceSize.w,
          sourceHeight: exportSourceSize.h,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not tune AI enhancement right now.');
      }
      const profile: AiUpscaleProfile = {
        sharpness: Number(data.sharpness ?? 48),
        microContrast: Number(data.microContrast ?? 24),
        denoise: Number(data.denoise ?? 28),
        chromaSmooth: Number(data.chromaSmooth ?? 32),
        highlightProtect: Number(data.highlightProtect ?? 70),
        summary: String(data.summary || 'Balanced edge crispness and clean shadows.'),
      };
      setAiUpscaleProfile(profile);
      return profile;
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Unable to tune AI enhancement right now.';
      setAiProfileError(msg);
      return null;
    } finally {
      setAiProfileLoading(false);
    }
  };

  const handleSelectUpscaleMode = async (mode: ExportUpscaleMode) => {
    setExportUpscaleMode(mode);
    setAiProfileError(null);
    if (mode === 'ai' && !aiUpscaleProfile) {
      await fetchAiUpscaleProfile(exportResolution);
    }
  };

  // Share live editing state with Frame Support chat
  useEffect(() => {
    const lookName = FILM_LOOK_MAP[edits.lookId]?.name || 'Original';
    onContextChange?.({
      view: 'develop',
      activePhotoLabel: photo.label,
      activePhotoLook: `${lookName} (${edits.lookStrength}%)`,
      activePhotoModified: isEditModified(edits),
      activePhotoAdjustments: edits.adjustments,
      aspectRatio: photo.aspectRatio,
    });
  }, [edits, onContextChange, photo.aspectRatio, photo.label]);

  // Register rendered canvas snapshot for Frame Support chat
  useEffect(() => {
    if (!registerSnapshotGetter) return;
    registerSnapshotGetter(async () => {
      if (mainCanvasRef.current && imgReady) {
        return mainCanvasRef.current.toDataURL('image/jpeg', 0.78);
      }
      return photo.previewDataUrl || null;
    });
    return () => registerSnapshotGetter(null);
  }, [imgReady, photo.previewDataUrl, registerSnapshotGetter]);

  const handleAnalyzeBestShot = async () => {
    setBestShotOpen(true);
    setBestShotLoading(true);
    setBestShotError(null);
    setBestShotResult(null);

    try {
      const dataUrl = mainCanvasRef.current
        ? mainCanvasRef.current.toDataURL('image/jpeg', 0.82)
        : photo.previewDataUrl;

      const response = await fetch('/api/best-shot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidates: [
            {
              id: photo.id,
              label: photo.label,
              imageBase64: dataUrl,
              mimeType: 'image/jpeg',
            },
          ],
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Could not analyze this photo right now.');
      }
      setBestShotResult(data as BestShotResult);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to evaluate this photo.';
      setBestShotError(msg);
      onNotice(msg);
    } finally {
      setBestShotLoading(false);
    }
  };

  const handleApplyRecommendedEdits = (res: BestShotResult) => {
    const next: PhotoEditState = {
      lookId: res.suggestedLook,
      lookStrength: FILM_LOOK_MAP[res.suggestedLook]?.defaultStrength ?? 80,
      adjustments: {
        ...DEFAULT_ADJUSTMENTS,
        ...res.suggestedAdjustments,
      },
      crop: edits.crop ? { ...edits.crop } : undefined,
    };
    commitEdits(next, true);
    setBestShotOpen(false);
    onNotice(`Applied ${FILM_LOOK_MAP[res.suggestedLook]?.name} — undo anytime`);
  };

  const commitEdits = (next: PhotoEditState, recordHistory = true) => {
    latestEditsRef.current = cloneEdits(next);
    setEdits(next);
    setDirty(true);
    if (recordHistory) {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIdx + 1);
        const updated = [...sliced, cloneEdits(next)];
        setHistoryIdx(updated.length - 1);
        return updated;
      });
    }
  };

  const pushSnapshot = () => {
    const snap = cloneEdits(latestEditsRef.current);
    setHistory((prev) => {
      const sliced = prev.slice(0, historyIdx + 1);
      const updated = [...sliced, snap];
      setHistoryIdx(updated.length - 1);
      return updated;
    });
  };

  const handleSelectLook = (lookId: FilmLookId) => {
    const def = FILM_LOOK_MAP[lookId];
    const next: PhotoEditState = {
      ...edits,
      lookId,
      lookStrength: lookId === 'original' ? 0 : def.defaultStrength,
    };
    commitEdits(next, true);
  };

  const handleApplyPreset = (preset: CustomPreset) => {
    commitEdits(
      {
        lookId: preset.lookId,
        lookStrength: preset.lookStrength,
        adjustments: { ...preset.adjustments },
        crop: edits.crop ? { ...edits.crop } : undefined,
      },
      true
    );
    onNotice(`Applied preset "${preset.name}"`);
  };

  const handleSavePresetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed) return;
    onSaveCustomPreset(trimmed, edits);
    setPresetName('');
    setPresetFormOpen(false);
  };

  const handleCopyEditsClick = () => {
    onCopyEdits(edits);
  };

  const handlePasteEditsClick = () => {
    if (!copiedEdits) return;
    commitEdits(
      {
        lookId: copiedEdits.lookId,
        lookStrength: copiedEdits.lookStrength,
        adjustments: { ...copiedEdits.adjustments },
        crop: edits.crop ? { ...edits.crop } : undefined,
      },
      true
    );
    onNotice('Pasted look and adjustments (crop preserved)');
  };

  const handleUpdateCrop = (nextCrop: CropSettings, recordHistory = false) => {
    commitEdits(
      {
        ...edits,
        crop: isCropModified(nextCrop) ? { ...nextCrop } : undefined,
      },
      recordHistory
    );
  };

  const handleRotate90 = () => {
    const nextRot = (currentCrop.rotationDeg + 90) % 360;
    // Reset crop box to full frame on 90-degree rotation so dimensions stay valid
    handleUpdateCrop(
      {
        ...DEFAULT_CROP,
        rotationDeg: nextRot,
        straightenDeg: currentCrop.straightenDeg,
        flipH: currentCrop.flipH,
      },
      true
    );
  };

  const handleFlipH = () => {
    handleUpdateCrop({ ...currentCrop, flipH: !currentCrop.flipH }, true);
  };

  const handleSelectCropPreset = (preset: CropAspectPreset) => {
    const next = fitAspectCrop(mediaAspect, preset, currentCrop);
    handleUpdateCrop(next, true);
  };

  const handleResetCrop = () => {
    commitEdits(
      {
        ...edits,
        crop: undefined,
      },
      true
    );
    onNotice('Crop and tilt reset');
  };

  const handleUndo = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    const nextState = cloneEdits(history[nextIdx]);
    latestEditsRef.current = nextState;
    setHistoryIdx(nextIdx);
    setEdits(nextState);
    setDirty(true);
  };

  const handleRedo = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    const nextState = cloneEdits(history[nextIdx]);
    latestEditsRef.current = nextState;
    setHistoryIdx(nextIdx);
    setEdits(nextState);
    setDirty(true);
  };

  const handleReset = () => {
    const reset = cloneEdits(DEFAULT_EDIT_STATE);
    commitEdits(reset, true);
    onNotice('Reverted to original — nothing lost');
  };

  const handleSaveToLibrary = async () => {
    setIsSaving(true);
    try {
      const preview = await renderPreviewDataUrl(photo.originalDataUrl, edits, 540);
      await onSaveEdits(photo.id, cloneEdits(edits), preview);
      setDirty(false);
      onNotice('Saved non-destructively to local library');
    } catch {
      onNotice('Could not save edits locally.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExport = async (mode: 'download-jpg' | 'download-png' | 'share' | 'original') => {
    setIsExporting(true);
    try {
      const baseName = photo.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'frame-photo';
      if (mode === 'original') {
        const blob = dataUrlToBlob(photo.originalDataUrl);
        triggerDownload(blob, `${baseName}-original.jpg`);
        onNotice('Saved untouched original');
        setExportSheetOpen(false);
        return;
      }

      // If AI Enhance is selected and not yet tuned, fetch tuning profile before rendering
      let activeAiProfile = aiUpscaleProfile;
      if (exportUpscaleMode === 'ai' && !activeAiProfile) {
        activeAiProfile = await fetchAiUpscaleProfile(exportResolution);
        if (!activeAiProfile) {
          setIsExporting(false);
          return;
        }
      }

      const format = mode === 'download-png' ? 'image/png' : 'image/jpeg';
      const ext = mode === 'download-png' ? 'png' : 'jpg';
      const blob = await renderFullQualityBlob(photo.originalDataUrl, edits, format, {
        style: exportFrameStyle,
        caption: exportCaption,
        includeMeta: exportIncludeMeta,
        upscale: {
          resolutionId: exportResolution,
          mode: exportUpscaleMode,
          aiProfile: activeAiProfile,
        },
      });
      const lookSuffix = edits.lookId === 'original' ? 'edited' : edits.lookId;
      const resSuffix = exportResolution !== 'original' ? `-${exportResolution}` : '';
      const aiSuffix = exportUpscaleMode === 'ai' ? '-ai' : '';
      const frameSuffix = exportFrameStyle !== 'none' ? `-${exportFrameStyle}` : '';
      const filename = `${baseName}-${lookSuffix}${resSuffix}${aiSuffix}${frameSuffix}.${ext}`;
      const labelDesc =
        exportResolution === 'original'
          ? exportUpscaleMode === 'ai'
            ? 'AI-enhanced photo'
            : `full-quality ${ext.toUpperCase()}`
          : `${exportResolution.toUpperCase()}${exportUpscaleMode === 'ai' ? ' AI-enhanced' : ''} ${ext.toUpperCase()}`;

      if (mode === 'share') {
        const outcome = await shareImageBlob(blob, filename, photo.label);
        if (outcome === 'shared') onNotice(`Shared ${labelDesc}`);
        else if (outcome === 'downloaded') onNotice(`Saved ${labelDesc}`);
      } else {
        triggerDownload(blob, filename);
        onNotice(`Saved ${labelDesc}`);
      }
      setExportSheetOpen(false);
    } catch {
      onNotice('Could not export photo at that resolution.');
    } finally {
      setIsExporting(false);
    }
  };

  const updateSplitFromClientX = (clientX: number) => {
    const rect = compareContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    setSplitPct(clamp(((clientX - rect.left) / rect.width) * 100, 4, 96));
  };

  // Keyboard Undo / Redo shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (e.key === 'Escape') {
        setExportSheetOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const activeLook = FILM_LOOK_MAP[edits.lookId];
  const modified = useMemo(() => isEditModified(edits), [edits]);
  const cropModified = useMemo(() => isCropModified(edits.crop), [edits.crop]);
  const activeControl =
    ADJUSTMENT_CONTROLS.find((c) => c.key === activeAdjKey) ?? ADJUSTMENT_CONTROLS[0];

  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;
  const inCropMode = activeTab === 'crop';

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#070709] text-zinc-100">
      {/* Top Bar — mathematically centered controls */}
      <header className="pt-safe relative z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-white/8 px-3 pb-2.5 sm:px-4 lg:px-7">
        <div className="justify-self-start flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToCamera}
            aria-label="Back to camera"
            className="glass-button flex h-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium text-white whitespace-nowrap shrink-0 sm:px-3.5"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Camera</span>
          </button>
          <button
            type="button"
            onClick={onOpenLibrary}
            className="hidden md:flex h-11 items-center justify-center px-3 text-xs font-medium text-zinc-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            Library
          </button>
        </div>

        {/* Center Undo / Redo / Reset / Copy / Paste */}
        <div className="justify-self-center flex items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo}
            aria-label="Undo edit"
            className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-30 sm:h-11 sm:w-11"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={!canRedo}
            aria-label="Redo edit"
            className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-30 sm:h-11 sm:w-11"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={!modified}
            aria-label="Reset edits to original"
            className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-30 sm:h-11 sm:w-11"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-white/15 sm:block" />
          <button
            type="button"
            onClick={handleCopyEditsClick}
            disabled={!modified}
            aria-label="Copy film look and adjustments"
            title="Copy edits"
            className="hidden sm:flex h-10 w-10 items-center justify-center rounded-full text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-30"
          >
            <ClipboardCopy className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handlePasteEditsClick}
            disabled={!copiedEdits}
            aria-label="Paste copied film look and adjustments"
            title="Paste edits"
            className="hidden sm:flex h-10 w-10 items-center justify-center rounded-full text-amber-200 transition-colors hover:bg-white/10 disabled:opacity-25"
          >
            <ClipboardPaste className="h-4 w-4" />
          </button>
        </div>

        {/* Right Save & Share */}
        <div className="justify-self-end flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleSaveToLibrary}
            disabled={isSaving || !dirty}
            className="glass-button flex h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-white disabled:opacity-45 whitespace-nowrap shrink-0 sm:px-3.5"
          >
            <Check className="h-4 w-4 text-emerald-300" />
            <span>{isSaving ? 'Saving…' : dirty ? 'Save' : 'Saved'}</span>
          </button>
          <button
            type="button"
            onClick={() => setExportSheetOpen(true)}
            aria-label="Save to device or share"
            className="glass-accent-button flex h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap shrink-0 sm:px-4"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>Export</span>
          </button>
        </div>
      </header>

      {/* Main Darkroom Area: Photo Preview + Controls */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Photo Canvas Area */}
        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center bg-[#070709] p-3 sm:p-4 lg:p-8">
          <div
            ref={compareContainerRef}
            onPointerMove={(e) => {
              if (isDraggingSplit && splitCompare) {
                updateSplitFromClientX(e.clientX);
              }
            }}
            onPointerUp={() => setIsDraggingSplit(false)}
            onPointerCancel={() => setIsDraggingSplit(false)}
            className="relative flex max-h-full max-w-full items-center justify-center select-none"
          >
            {!imgReady && (
              <div className="flex aspect-[3/4] h-72 items-center justify-center rounded-2xl bg-zinc-900 text-xs text-zinc-400">
                Loading negative…
              </div>
            )}
            <canvas
              ref={mainCanvasRef}
              className={`max-h-[48dvh] max-w-full rounded-2xl object-contain shadow-[0_24px_72px_rgba(0,0,0,0.7)] ring-1 ring-white/10 lg:max-h-[76dvh] ${
                imgReady ? 'block' : 'hidden'
              }`}
              aria-label={`Photo preview showing ${
                compareOriginal && !splitCompare ? 'original untouched photo' : activeLook.name
              }`}
            />

            {/* Clipped Original Canvas for Split-Slider Compare */}
            {imgReady && splitCompare && !inCropMode && (
              <>
                <canvas
                  ref={originalCanvasRef}
                  className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl object-contain"
                  style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                  aria-hidden="true"
                />
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Split before and after comparison slider"
                  aria-valuemin={4}
                  aria-valuemax={96}
                  aria-valuenow={Math.round(splitPct)}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setIsDraggingSplit(true);
                    updateSplitFromClientX(e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (!isDraggingSplit) return;
                    e.stopPropagation();
                    updateSplitFromClientX(e.clientX);
                  }}
                  onPointerUp={() => setIsDraggingSplit(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') setSplitPct((p) => clamp(p - 5, 4, 96));
                    if (e.key === 'ArrowRight') setSplitPct((p) => clamp(p + 5, 4, 96));
                  }}
                  className="absolute inset-y-0 z-20 flex w-9 -translate-x-1/2 cursor-ew-resize items-center justify-center touch-none focus:outline-none"
                  style={{ left: `${splitPct}%` }}
                >
                  <span className="h-full w-0.5 bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.65)]" />
                  <span className="glass-surface-strong absolute flex h-8 w-8 items-center justify-center rounded-full border border-white/80 shadow-xl">
                    <Columns2 className="h-3.5 w-3.5 text-white" />
                  </span>
                </div>
                <span className="pointer-events-none absolute left-3 top-3 z-20 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md">
                  Original
                </span>
                <span className="pointer-events-none absolute right-3 top-3 z-20 rounded-lg bg-black/55 px-2.5 py-1 text-[11px] font-medium text-amber-200 backdrop-blur-md">
                  {activeLook.name}
                </span>
              </>
            )}

            {/* Non-destructive Interactive Crop Overlay */}
            {imgReady && inCropMode && (
              <CropOverlay
                crop={currentCrop}
                onChange={(next) => handleUpdateCrop(next, false)}
                onCommit={pushSnapshot}
                mediaAspect={mediaAspect}
                showFineGrid={isStraightening}
              />
            )}

            {/* Standard Compare indicator badge */}
            {imgReady && !splitCompare && !inCropMode && (
              <div className="pointer-events-none absolute left-3 top-3 rounded-lg bg-black/55 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
                {compareOriginal
                  ? 'Original'
                  : modified
                    ? activeLook.name
                    : 'Original'}
              </div>
            )}
          </div>

          {/* Compare / Split / Best Shot / Support strip */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onPointerDown={() => {
                if (!splitCompare) setCompareOriginal(true);
              }}
              onPointerUp={() => setCompareOriginal(false)}
              onPointerLeave={() => setCompareOriginal(false)}
              onClick={() => {
                setSplitCompare(false);
                setCompareOriginal((c) => !c);
              }}
              disabled={!modified || inCropMode}
              className={`glass-button flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-xs font-medium disabled:opacity-35 ${
                compareOriginal && !splitCompare
                  ? 'border-amber-300/80 text-amber-200'
                  : 'text-zinc-200'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              <span>{compareOriginal && !splitCompare ? 'Original' : 'Compare'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCompareOriginal(false);
                setSplitCompare((s) => !s);
              }}
              disabled={!modified || inCropMode}
              aria-label="Toggle split-screen before and after comparison"
              className={`glass-button flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-xs font-medium disabled:opacity-35 ${
                splitCompare ? 'border-amber-300/80 text-amber-200' : 'text-zinc-200'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span>Split</span>
            </button>
            <button
              type="button"
              onClick={handleAnalyzeBestShot}
              disabled={bestShotLoading || !imgReady}
              className="glass-button flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-amber-200 disabled:opacity-45"
            >
              <Award className="h-3.5 w-3.5 text-amber-300" />
              <span>Best Shot</span>
            </button>
            <button
              type="button"
              onClick={onOpenChat}
              aria-label="Ask Frame Support about this photo"
              className="glass-button flex min-h-[38px] items-center gap-1.5 rounded-full px-3 text-xs font-medium text-zinc-200"
            >
              <MessageCircle className="h-3.5 w-3.5 text-amber-300" />
              <span className="hidden sm:inline">Ask Coach</span>
            </button>
          </div>
        </div>

        {/* Editing Controls Drawer / Right Studio Sidebar */}
        <aside className="glass-surface-strong flex shrink-0 flex-col border-t border-white/10 lg:w-[400px] lg:border-l lg:border-t-0">
          {/* Primary Tab Switcher: Film Looks | Adjust | Crop */}
          <div className="flex items-center gap-1 border-b border-white/10 p-3">
            <button
              type="button"
              onClick={() => setActiveTab('looks')}
              className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors ${
                activeTab === 'looks'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              <span>Looks</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('adjust')}
              className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors ${
                activeTab === 'adjust'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Adjust</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSplitCompare(false);
                setCompareOriginal(false);
                setActiveTab('crop');
              }}
              className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors ${
                activeTab === 'crop'
                  ? 'bg-white text-zinc-950'
                  : cropModified
                    ? 'text-amber-200 hover:bg-white/5'
                    : 'text-zinc-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Crop className="h-3.5 w-3.5" />
              <span>Crop</span>
            </button>
          </div>

          <div className="pb-safe max-h-[36dvh] flex-1 overflow-y-auto px-4 py-3.5 lg:max-h-none lg:py-4">
            {activeTab === 'looks' && (
              <div key="tab-looks" className="animate-tab-content space-y-5">
                {/* Curated Film Looks Preview Strip */}
                <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1 lg:grid lg:grid-cols-2 lg:overflow-visible">
                  {FILM_LOOKS.map((look) => {
                    const selected = edits.lookId === look.id;
                    const thumb = lookThumbnails[look.id];
                    return (
                      <button
                        key={look.id}
                        type="button"
                        onClick={() => handleSelectLook(look.id)}
                        className={`flex w-[84px] shrink-0 flex-col rounded-2xl p-1.5 text-left transition-all lg:w-full lg:flex-row lg:items-center lg:gap-3 lg:p-2 ${
                          selected
                            ? 'bg-amber-300/15 ring-1 ring-amber-300/90'
                            : 'bg-white/5 hover:bg-white/10 ring-1 ring-white/8'
                        }`}
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-zinc-900 lg:h-14 lg:w-12 lg:shrink-0">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={`${look.name} preview`}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div
                              className="h-full w-full"
                              style={{
                                background: `linear-gradient(135deg, ${look.swatch[0]}, ${look.swatch[1]}, ${look.swatch[2]})`,
                              }}
                            />
                          )}
                        </div>
                        <div className="mt-1.5 min-w-0 lg:mt-0">
                          <p className="truncate text-xs font-semibold text-white">{look.name}</p>
                          <p className="hidden text-[11px] leading-tight text-zinc-400 lg:block">
                            {look.tagline}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Strength slider */}
                {edits.lookId !== 'original' && (
                  <div className="space-y-1 border-t border-white/10 pt-4">
                    <div className="flex items-center justify-between">
                      <label htmlFor="look-strength" className="text-sm font-medium text-white">
                        {activeLook.name} Strength
                      </label>
                      <span className="font-mono-optical text-xs text-amber-200">
                        {edits.lookStrength}%
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400">
                      Blend softly with your original photo or push for the full film look.
                    </p>
                    <input
                      id="look-strength"
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={edits.lookStrength}
                      onChange={(e) =>
                        commitEdits({ ...edits, lookStrength: Number(e.target.value) }, false)
                      }
                      onPointerUp={pushSnapshot}
                      onKeyUp={pushSnapshot}
                      className="studio-slider"
                    />
                  </div>
                )}

                {/* Custom Saved Presets + Copy / Paste */}
                <div className="space-y-2.5 border-t border-white/10 pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-zinc-200">Your Presets</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyEditsClick}
                        disabled={!modified}
                        className="flex min-h-[30px] items-center gap-1 rounded-full bg-white/8 px-2.5 text-[11px] text-zinc-200 hover:bg-white/14 disabled:opacity-35 sm:hidden"
                      >
                        <ClipboardCopy className="h-3 w-3" />
                        <span>Copy</span>
                      </button>
                      {copiedEdits && (
                        <button
                          type="button"
                          onClick={handlePasteEditsClick}
                          className="flex min-h-[30px] items-center gap-1 rounded-full bg-amber-300/18 px-2.5 text-[11px] text-amber-200 sm:hidden"
                        >
                          <ClipboardPaste className="h-3 w-3" />
                          <span>Paste</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPresetFormOpen((o) => !o)}
                        disabled={!modified}
                        className="flex min-h-[30px] items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] font-medium text-amber-200 hover:bg-white/15 disabled:opacity-35"
                      >
                        <BookmarkPlus className="h-3 w-3" />
                        <span>Save Preset</span>
                      </button>
                    </div>
                  </div>

                  {presetFormOpen && (
                    <form onSubmit={handleSavePresetSubmit} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={presetName}
                        onChange={(e) => setPresetName(e.target.value)}
                        placeholder="e.g., Warm Window Portrait"
                        maxLength={32}
                        className="min-h-[40px] flex-1 rounded-xl bg-black/40 px-3 text-base text-white placeholder-zinc-500 ring-1 ring-white/15 focus:outline-none focus:ring-amber-300/80 sm:min-h-[38px] sm:text-xs"
                        autoFocus
                      />
                      <button
                        type="submit"
                        disabled={!presetName.trim()}
                        className="glass-accent-button min-h-[38px] rounded-xl px-3.5 text-xs font-semibold disabled:opacity-40"
                      >
                        Save
                      </button>
                    </form>
                  )}

                  {customPresets.length === 0 ? (
                    <p className="text-[11px] text-zinc-500">
                      Save your favorite film look + adjustments for one-tap reuse on any photo.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {customPresets.map((preset) => (
                        <div
                          key={preset.id}
                          className="flex items-center overflow-hidden rounded-full bg-white/8 ring-1 ring-white/10"
                        >
                          <button
                            type="button"
                            onClick={() => handleApplyPreset(preset)}
                            className="flex min-h-[32px] items-center gap-1.5 px-3 text-[11px] font-medium text-white hover:bg-white/10"
                          >
                            <span>{preset.name}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteCustomPreset(preset.id)}
                            aria-label={`Delete preset ${preset.name}`}
                            className="flex h-[32px] w-7 items-center justify-center text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'adjust' && (
              <div key="tab-adjust" className="animate-tab-content space-y-4">
                {/* Mobile quick selector for one slider at a time */}
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1 lg:hidden">
                  {ADJUSTMENT_CONTROLS.map((ctrl) => {
                    const val = edits.adjustments[ctrl.key];
                    const selected = activeAdjKey === ctrl.key;
                    return (
                      <button
                        key={ctrl.key}
                        type="button"
                        onClick={() => setActiveAdjKey(ctrl.key)}
                        className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                          selected
                            ? 'bg-amber-300 text-zinc-950'
                            : val !== 0
                              ? 'bg-white/15 text-amber-200'
                              : 'bg-white/7 text-zinc-300'
                        }`}
                      >
                        <span>{ctrl.label}</span>
                        {val !== 0 && (
                          <span className="font-mono-optical text-[10px]">
                            {val > 0 ? `+${val}` : val}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Active single slider on mobile */}
                <div className="space-y-1 lg:hidden">
                  <div className="flex items-center justify-between">
                    <label htmlFor="mobile-adj" className="text-sm font-medium text-white">
                      {activeControl.label}
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        commitEdits(
                          {
                            ...edits,
                            adjustments: { ...edits.adjustments, [activeControl.key]: 0 },
                          },
                          true
                        )
                      }
                      className="font-mono-optical text-xs text-amber-200"
                    >
                      {edits.adjustments[activeControl.key] > 0
                        ? `+${edits.adjustments[activeControl.key]}`
                        : edits.adjustments[activeControl.key]}
                    </button>
                  </div>
                  <p className="text-xs text-zinc-400">{activeControl.hint}</p>
                  <input
                    id="mobile-adj"
                    type="range"
                    min={activeControl.min}
                    max={activeControl.max}
                    step={activeControl.step}
                    value={edits.adjustments[activeControl.key]}
                    onChange={(e) =>
                      commitEdits(
                        {
                          ...edits,
                          adjustments: {
                            ...edits.adjustments,
                            [activeControl.key]: Number(e.target.value),
                          },
                        },
                        false
                      )
                    }
                    onPointerUp={pushSnapshot}
                    onKeyUp={pushSnapshot}
                    className="studio-slider"
                  />
                </div>

                {/* Full stacked sliders on desktop studio rail */}
                <div className="hidden lg:block lg:space-y-4">
                  {ADJUSTMENT_CONTROLS.map((ctrl) => {
                    const val = edits.adjustments[ctrl.key];
                    return (
                      <div key={ctrl.key} className="space-y-0.5">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor={`adj-${ctrl.key}`}
                            className="text-xs font-semibold text-zinc-100"
                          >
                            {ctrl.label}
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              commitEdits(
                                {
                                  ...edits,
                                  adjustments: { ...edits.adjustments, [ctrl.key]: 0 },
                                },
                                true
                              )
                            }
                            aria-label={`Reset ${ctrl.label}`}
                            className={`font-mono-optical text-xs ${
                              val !== 0 ? 'text-amber-200' : 'text-zinc-500'
                            }`}
                          >
                            {val > 0 ? `+${val}` : val}
                          </button>
                        </div>
                        <p className="text-[11px] text-zinc-400">{ctrl.hint}</p>
                        <input
                          id={`adj-${ctrl.key}`}
                          type="range"
                          min={ctrl.min}
                          max={ctrl.max}
                          step={ctrl.step}
                          value={val}
                          onChange={(e) =>
                            commitEdits(
                              {
                                ...edits,
                                adjustments: {
                                  ...edits.adjustments,
                                  [ctrl.key]: Number(e.target.value),
                                },
                              },
                              false
                            )
                          }
                          onPointerUp={pushSnapshot}
                          onKeyUp={pushSnapshot}
                          className="studio-slider"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === 'crop' && (
              <div key="tab-crop" className="animate-tab-content space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-zinc-200">Aspect Ratio</span>
                    {cropModified && (
                      <button
                        type="button"
                        onClick={handleResetCrop}
                        className="text-xs font-medium text-amber-300 hover:text-amber-200"
                      >
                        Reset Crop
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {CROP_PRESETS.map((p) => {
                      const active = currentCrop.aspectPreset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectCropPreset(p.id)}
                          className={`font-mono-optical min-h-[38px] rounded-xl px-3 text-xs font-medium transition-colors ${
                            active
                              ? 'bg-amber-300 text-zinc-950 font-semibold'
                              : 'bg-white/8 text-zinc-200 hover:bg-white/14'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-white/10 pt-4">
                  <div className="flex items-center justify-between">
                    <label htmlFor="straighten-slider" className="text-xs font-semibold text-zinc-200">
                      Straighten Horizon
                    </label>
                    <button
                      type="button"
                      onClick={() => handleUpdateCrop({ ...currentCrop, straightenDeg: 0 }, true)}
                      className="font-mono-optical text-xs text-amber-200"
                    >
                      {currentCrop.straightenDeg > 0
                        ? `+${currentCrop.straightenDeg.toFixed(1)}°`
                        : `${currentCrop.straightenDeg.toFixed(1)}°`}
                    </button>
                  </div>
                  <input
                    id="straighten-slider"
                    type="range"
                    min={-15}
                    max={15}
                    step={0.5}
                    value={currentCrop.straightenDeg}
                    onPointerDown={() => setIsStraightening(true)}
                    onChange={(e) =>
                      handleUpdateCrop(
                        { ...currentCrop, straightenDeg: Number(e.target.value) },
                        false
                      )
                    }
                    onPointerUp={() => {
                      setIsStraightening(false);
                      pushSnapshot();
                    }}
                    onKeyUp={() => {
                      setIsStraightening(false);
                      pushSnapshot();
                    }}
                    className="studio-slider"
                  />
                </div>

                <div className="flex items-center gap-2 border-t border-white/10 pt-4">
                  <button
                    type="button"
                    onClick={handleRotate90}
                    className="glass-button flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl text-xs font-medium text-white"
                  >
                    <RotateCw className="h-4 w-4 text-amber-300" />
                    <span>Rotate 90°</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleFlipH}
                    className={`glass-button flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl text-xs font-medium ${
                      currentCrop.flipH ? 'border-amber-300/70 text-amber-200' : 'text-white'
                    }`}
                  >
                    <FlipHorizontal2 className="h-4 w-4" />
                    <span>Flip</span>
                  </button>
                </div>

                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Drag the corners over the photo to reframe. Cropping is completely non-destructive — switch back to Looks or Adjust anytime to see the cropped result.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Save & Share Full-Quality Sheet with Gallery Mat / Polaroid Options */}
      {exportSheetOpen && (
        <div
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-sm lg:items-center lg:p-6"
          onClick={() => setExportSheetOpen(false)}
        >
          <div
            className="animate-panel-rise glass-surface-strong max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl p-5 pb-safe lg:rounded-3xl lg:p-6"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Save or share photo"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25 lg:hidden" />
            <div className="relative flex items-center justify-center text-center">
              <div>
                <h2 className="text-base font-semibold text-white">Save &amp; Share</h2>
                <p className="text-xs text-zinc-400">
                  Rendered fresh from your untouched original.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportSheetOpen(false)}
                aria-label="Close export sheet"
                className="absolute right-0 flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Archival Print Border Selector */}
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-white/8 p-1">
                {(
                  [
                    { id: 'none', label: 'Borderless' },
                    { id: 'gallery', label: 'Gallery Mat' },
                    { id: 'polaroid', label: 'Polaroid' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setExportFrameStyle(opt.id)}
                    className={`min-h-[36px] rounded-lg text-xs font-medium transition-colors ${
                      exportFrameStyle === opt.id
                        ? 'bg-white text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Live Framed Print Mini Preview */}
              {exportPreviewUrl && (
                <div className="flex justify-center rounded-2xl bg-black/40 p-4">
                  <div
                    className={`transition-all ${
                      exportFrameStyle === 'none'
                        ? ''
                        : exportFrameStyle === 'gallery'
                          ? 'bg-[#F8F7F4] p-3.5 pb-4 shadow-xl'
                          : 'bg-[#FAF8F4] p-2.5 pb-8 shadow-xl'
                    }`}
                  >
                    <img
                      src={exportPreviewUrl}
                      alt="Export print preview"
                      className="max-h-36 max-w-full rounded-[2px] object-contain"
                    />
                    {exportFrameStyle !== 'none' && (exportCaption.trim() || (exportFrameStyle === 'polaroid' && exportIncludeMeta)) && (
                      <div className="mt-2 text-center">
                        {exportCaption.trim() && (
                          <p className="text-[10px] font-medium text-[#2E2B26]">
                            {exportCaption}
                          </p>
                        )}
                        {exportIncludeMeta && (
                          <p className="font-mono-optical text-[8px] text-[#7D776D]">
                            {activeLook.name} · {new Date(photo.createdAt).toLocaleDateString()}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {exportFrameStyle !== 'none' && (
                <div className="animate-tab-content space-y-2">
                  <input
                    type="text"
                    value={exportCaption}
                    onChange={(e) => setExportCaption(e.target.value)}
                    placeholder="Optional caption below photo"
                    maxLength={48}
                    className="min-h-[42px] w-full rounded-xl bg-black/40 px-3 text-base text-white placeholder-zinc-500 ring-1 ring-white/15 focus:outline-none focus:ring-amber-300/80 sm:min-h-[38px] sm:text-xs"
                  />
                  <label className="flex items-center justify-between text-xs text-zinc-300 cursor-pointer">
                    <span>Include film look &amp; date stamp</span>
                    <input
                      type="checkbox"
                      checked={exportIncludeMeta}
                      onChange={(e) => setExportIncludeMeta(e.target.checked)}
                      className="h-4 w-4 accent-amber-300"
                    />
                  </label>
                </div>
              )}

              {/* Resolution & AI / Standard Upscale Section */}
              {(() => {
                const target = computeTargetDimensions(
                  exportSourceSize.w,
                  exportSourceSize.h,
                  exportResolution
                );
                const isUpscale = target.scaleFactor > 1.03;
                const isDownscale = target.scaleFactor < 0.97;
                const megapixels = ((target.width * target.height) / 1_000_000).toFixed(1);

                return (
                  <div className="space-y-2.5 border-t border-white/10 pt-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-200">
                        Resolution &amp; Upscale
                      </span>
                      <span className="font-mono-optical text-[11px] text-amber-200">
                        {target.width}×{target.height} px · {megapixels}MP
                        {isUpscale ? ` · ${target.scaleFactor.toFixed(1)}×` : ''}
                      </span>
                    </div>

                    {/* Resolution Presets */}
                    <div className="grid grid-cols-6 gap-1">
                      {EXPORT_RESOLUTION_PRESETS.map((preset) => {
                        const selected = exportResolution === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => setExportResolution(preset.id)}
                            title={`${preset.label} — ${preset.detail}`}
                            className={`font-mono-optical min-h-[38px] rounded-xl text-[11px] font-semibold transition-all duration-200 ${
                              selected
                                ? 'animate-toggle-pop bg-amber-300 text-zinc-950 shadow-[0_4px_14px_rgba(245,183,49,0.28)]'
                                : 'bg-white/7 text-zinc-200 hover:bg-white/14'
                            }`}
                          >
                            {preset.shortLabel}
                          </button>
                        );
                      })}
                    </div>

                    {/* Engine Toggle: Standard (No AI) vs AI Enhance (Free Gemini Tuning) */}
                    <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-white/6 p-1">
                      <button
                        type="button"
                        onClick={() => handleSelectUpscaleMode('standard')}
                        className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-all duration-200 ${
                          exportUpscaleMode === 'standard'
                            ? 'bg-white text-zinc-950 font-semibold shadow-sm'
                            : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        <span>Standard (No AI)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectUpscaleMode('ai')}
                        className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-all duration-200 ${
                          exportUpscaleMode === 'ai'
                            ? 'bg-amber-300 text-zinc-950 font-semibold shadow-sm'
                            : 'text-amber-200 hover:text-amber-100'
                        }`}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>AI Enhance</span>
                      </button>
                    </div>

                    {/* Live Status / Honest Description */}
                    {exportUpscaleMode === 'ai' ? (
                      <div className="animate-tab-content rounded-xl bg-amber-300/8 px-3 py-2 ring-1 ring-amber-300/20">
                        {aiProfileLoading ? (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-medium text-amber-200">
                              Analyzing sharpness, grain &amp; light…
                            </p>
                            <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/10">
                              <div className="animate-shimmer-bar h-full w-1/3 rounded-full bg-amber-300" />
                            </div>
                          </div>
                        ) : aiProfileError ? (
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] text-rose-200">{aiProfileError}</p>
                            <button
                              type="button"
                              onClick={() => fetchAiUpscaleProfile(exportResolution)}
                              className="shrink-0 text-[11px] font-semibold text-amber-200 hover:text-white"
                            >
                              Retry
                            </button>
                          </div>
                        ) : aiUpscaleProfile ? (
                          <div className="space-y-1">
                            <p className="text-[11px] leading-snug text-zinc-200">
                              {aiUpscaleProfile.summary}
                            </p>
                            <p className="font-mono-optical text-[10px] text-amber-200/85">
                              Sharp {aiUpscaleProfile.sharpness} · Denoise {aiUpscaleProfile.denoise} · Clarity {aiUpscaleProfile.microContrast}
                            </p>
                          </div>
                        ) : (
                          <p className="text-[11px] text-zinc-300">
                            Free AI-tuned edge sharpening, denoise &amp; detail recovery run directly on your device.
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-center text-[11px] text-zinc-400">
                        {isUpscale
                          ? 'Smooth multi-pass resize on your device — no AI processing.'
                          : isDownscale
                            ? 'Crisp downscale for smaller file size and faster sharing.'
                            : 'Clean native resolution export — no AI processing.'}
                      </p>
                    )}
                  </div>
                );
              })()}
            </div>

            {isExporting && (
              <div className="mt-3 space-y-1">
                <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/10">
                  <div className="animate-shimmer-bar h-full w-2/5 rounded-full bg-amber-300" />
                </div>
                <p className="text-center text-[11px] text-amber-200">
                  {exportUpscaleMode === 'ai'
                    ? `Enhancing & rendering ${exportResolution === 'original' ? 'full photo' : exportResolution.toUpperCase()}…`
                    : `Rendering ${exportResolution === 'original' ? 'full quality' : exportResolution.toUpperCase()}…`}
                </p>
              </div>
            )}

            <div className="mt-4 space-y-2">
              <button
                type="button"
                disabled={isExporting || aiProfileLoading}
                onClick={() => handleExport('share')}
                className="glass-accent-button flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold disabled:opacity-60"
              >
                <Share2 className="h-4 w-4" />
                <span>
                  {isExporting
                    ? 'Preparing…'
                    : exportResolution === 'original'
                      ? exportUpscaleMode === 'ai'
                        ? 'Share AI-Enhanced Photo'
                        : 'Share Photo'
                      : `Share ${exportResolution.toUpperCase()}${exportUpscaleMode === 'ai' ? ' · AI' : ''}`}
                </span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isExporting || aiProfileLoading}
                  onClick={() => handleExport('download-jpg')}
                  className="glass-button flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl text-xs font-semibold text-white disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Save JPEG</span>
                </button>
                <button
                  type="button"
                  disabled={isExporting || aiProfileLoading}
                  onClick={() => handleExport('download-png')}
                  className="glass-button flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-2xl text-xs font-semibold text-zinc-200 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Save PNG</span>
                </button>
              </div>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => handleExport('original')}
                className="flex min-h-[38px] w-full items-center justify-center rounded-2xl text-xs font-medium text-zinc-400 hover:text-white transition-colors"
              >
                Export untouched original separately
              </button>
            </div>
          </div>
        </div>
      )}

      <BestShotModal
        open={bestShotOpen}
        loading={bestShotLoading}
        error={bestShotError}
        result={bestShotResult}
        items={[{ id: photo.id, label: photo.label, imageUrl: photo.previewDataUrl }]}
        onClose={() => setBestShotOpen(false)}
        primaryActionLabel="Apply Recommended Look"
        onApplyWinner={handleApplyRecommendedEdits}
      />
    </div>
  );
};

