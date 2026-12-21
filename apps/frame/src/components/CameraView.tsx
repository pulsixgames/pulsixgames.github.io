import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Award,
  Camera,
  Check,
  ChevronDown,
  Compass,
  Crosshair,
  Film,
  FlipHorizontal,
  Grid3x3,
  ImagePlus,
  Layers,
  MessageCircle,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Scan,
  SlidersHorizontal,
  Timer,
  UserRound,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import {
  FILM_LOOKS,
  FILM_LOOK_MAP,
  FILM_LOOK_VIEWFINDER_CSS,
  POSE_GUIDES,
  SAMPLE_SCENES,
} from '../data/presets';
import {
  captureElementToDataUrl,
  computeHistogramFromElement,
  HistogramStats,
  importFileToDataUrl,
} from '../lib/imageEngine';
import {
  AppChatContext,
  AspectRatioKey,
  ASPECT_RATIO_META,
  BestShotResult,
  CameraManualSettings,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_MANUAL_SETTINGS,
  FilmLookId,
  FlashMode,
  GridMode,
  ISO_OPTIONS,
  NormalizedFrame,
  PhotoEditState,
  PoseCategory,
  SHUTTER_SPEED_OPTIONS,
  ShotSuggestion,
  TimerSeconds,
} from '../types/photo';
import { BestShotModal, BestShotPreviewItem } from './BestShotModal';
import { FrameOverlay } from './FrameOverlay';
import { HistogramOverlay } from './HistogramOverlay';
import { PoseSilhouette } from './PoseSilhouette';

interface CameraViewProps {
  libraryCount: number;
  latestThumbnail: string | null;
  onCapturePhoto: (payload: {
    dataUrl: string;
    width: number;
    height: number;
    aspectRatio: AspectRatioKey;
    source: 'camera' | 'sample' | 'import';
    label: string;
    manualSettings: CameraManualSettings;
    initialEdits?: PhotoEditState;
  }) => Promise<void>;
  onOpenLibrary: () => void;
  onOpenChat: () => void;
  onContextChange?: (partial: Partial<AppChatContext>) => void;
  registerSnapshotGetter?: (getter: (() => Promise<string | null>) | null) => void;
  onNotice: (message: string) => void;
  hasSeenCameraHint: boolean;
  onDismissCameraHint: () => void;
}

const ASPECT_KEYS: AspectRatioKey[] = ['3:4', '4:5', '1:1', '9:16'];
const FLASH_CYCLE: FlashMode[] = ['off', 'auto', 'on'];

export const CameraView: React.FC<CameraViewProps> = ({
  libraryCount,
  latestThumbnail,
  onCapturePhoto,
  onOpenLibrary,
  onOpenChat,
  onContextChange,
  registerSnapshotGetter,
  onNotice,
  hasSeenCameraHint,
  onDismissCameraHint,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const sampleImgRef = useRef<HTMLImageElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [rawSupported, setRawSupported] = useState(false);

  const [sampleIndex, setSampleIndex] = useState(0);
  const activeSample = SAMPLE_SCENES[sampleIndex];

  const [aspectRatio, setAspectRatio] = useState<AspectRatioKey>('3:4');
  const [gridMode, setGridMode] = useState<GridMode>('thirds');
  const [flashMode, setFlashMode] = useState<FlashMode>('off');
  const [timerSec, setTimerSec] = useState<TimerSeconds>(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [showFlashPulse, setShowFlashPulse] = useState(false);
  const [isCapturingKick, setIsCapturingKick] = useState(false);
  const [thumbPopKey, setThumbPopKey] = useState(0);

  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState<CameraManualSettings>({ ...DEFAULT_MANUAL_SETTINGS });

  const [poseDrawerOpen, setPoseDrawerOpen] = useState(false);
  const [poseCategory, setPoseCategory] = useState<PoseCategory>('portrait');
  const [activePoseId, setActivePoseId] = useState<string | null>(null);
  const [poseMirrored, setPoseMirrored] = useState(false);

  const [suggestedFrame, setSuggestedFrame] = useState<NormalizedFrame | null>(null);
  const [suggestion, setSuggestion] = useState<ShotSuggestion | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [cropToFrame, setCropToFrame] = useState(false);

  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number; key: number } | null>(null);
  const focusTimerRef = useRef<number | null>(null);

  const [levelEnabled, setLevelEnabled] = useState(false);
  const [horizonAngle, setHorizonAngle] = useState<number | null>(null);

  const [cameraLookId, setCameraLookId] = useState<FilmLookId>('original');
  const [showLooksStrip, setShowLooksStrip] = useState(false);
  const [showHistogram, setShowHistogram] = useState(false);
  const [histogramStats, setHistogramStats] = useState<HistogramStats | null>(null);

  const [showSceneStrip, setShowSceneStrip] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [showPermissionPrompt, setShowPermissionPrompt] = useState(false);

  const [bestShotOpen, setBestShotOpen] = useState(false);
  const [bestShotLoading, setBestShotLoading] = useState(false);
  const [bestShotError, setBestShotError] = useState<string | null>(null);
  const [bestShotResult, setBestShotResult] = useState<BestShotResult | null>(null);
  const [bestShotItems, setBestShotItems] = useState<BestShotPreviewItem[]>([]);
  const bestShotDataUrlsRef = useRef<Record<string, { dataUrl: string; width: number; height: number }>>({});

  const activePose = activePoseId ? POSE_GUIDES.find((p) => p.id === activePoseId) ?? null : null;

  // Report live viewfinder context to Frame Support chat
  useEffect(() => {
    onContextChange?.({
      view: 'camera',
      cameraActive,
      aspectRatio,
      gridMode,
      exposureEV: manual.exposureEV,
      iso: manual.iso,
      shutterSpeed: manual.shutterSpeed,
      whiteBalanceK: manual.whiteBalanceK,
      activeSceneLabel: cameraActive ? undefined : activeSample.label,
      activePoseName: activePose?.name,
      lastSuggestionPrompt: suggestion?.prompt,
    });
  }, [
    activePose?.name,
    activeSample.label,
    aspectRatio,
    cameraActive,
    gridMode,
    manual.exposureEV,
    manual.iso,
    manual.shutterSpeed,
    manual.whiteBalanceK,
    onContextChange,
    suggestion?.prompt,
  ]);

  // Register live snapshot getter for optional photo attachment in chat
  useEffect(() => {
    if (!registerSnapshotGetter) return;
    registerSnapshotGetter(async () => {
      const sourceEl = cameraActive ? videoRef.current : sampleImgRef.current;
      if (!sourceEl) return null;
      try {
        const snap = captureElementToDataUrl(sourceEl, aspectRatio, {
          mirror: cameraActive && facingMode === 'user',
          maxDimension: 820,
          quality: 0.78,
        });
        return snap.dataUrl;
      } catch {
        return null;
      }
    });
    return () => registerSnapshotGetter(null);
  }, [aspectRatio, cameraActive, facingMode, registerSnapshotGetter]);

  const handleFindBestShot = async () => {
    const sourceEl = cameraActive ? videoRef.current : sampleImgRef.current;
    if (!sourceEl) return;

    setBestShotOpen(true);
    setBestShotLoading(true);
    setBestShotError(null);
    setBestShotResult(null);
    bestShotDataUrlsRef.current = {};

    try {
      const capturedItems: Array<{
        id: string;
        label: string;
        dataUrl: string;
        width: number;
        height: number;
      }> = [];

      if (cameraActive) {
        // Capture a quick 3-frame live burst so Frame picks the sharpest light & moment
        for (let i = 0; i < 3; i++) {
          const snap = captureElementToDataUrl(sourceEl, aspectRatio, {
            mirror: facingMode === 'user',
            exposureEV: manual.exposureEV,
            warmthK: manual.whiteBalanceK,
            maxDimension: 960,
            quality: 0.8,
          });
          capturedItems.push({
            id: `burst-${i + 1}`,
            label: `Frame ${i + 1}`,
            dataUrl: snap.dataUrl,
            width: snap.width,
            height: snap.height,
          });
          if (i < 2) {
            await new Promise((r) => window.setTimeout(r, 240));
          }
        }
      } else {
        // Deep single-shot analysis of the current viewfinder scene
        const snap = captureElementToDataUrl(sourceEl, aspectRatio, {
          exposureEV: manual.exposureEV,
          warmthK: manual.whiteBalanceK,
          maxDimension: 960,
          quality: 0.82,
        });
        capturedItems.push({
          id: activeSample.id,
          label: activeSample.label,
          dataUrl: snap.dataUrl,
          width: snap.width,
          height: snap.height,
        });
      }

      const previewItems: BestShotPreviewItem[] = [];
      for (const item of capturedItems) {
        bestShotDataUrlsRef.current[item.id] = {
          dataUrl: item.dataUrl,
          width: item.width,
          height: item.height,
        };
        previewItems.push({
          id: item.id,
          label: item.label,
          imageUrl: item.dataUrl,
        });
      }
      setBestShotItems(previewItems);

      const response = await fetch('/api/best-shot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidates: capturedItems.map((c) => ({
            id: c.id,
            label: c.label,
            imageBase64: c.dataUrl,
            mimeType: 'image/jpeg',
          })),
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Could not evaluate this shot right now.');
      }
      setBestShotResult(data as BestShotResult);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to evaluate lighting and angle.';
      setBestShotError(msg);
      onNotice(msg);
    } finally {
      setBestShotLoading(false);
    }
  };

  const handleApplyBestShot = async (res: BestShotResult) => {
    const winData = bestShotDataUrlsRef.current[res.winnerId];
    if (!winData) return;

    const initialEdits: PhotoEditState = {
      lookId: res.suggestedLook,
      lookStrength: 80,
      adjustments: {
        ...DEFAULT_ADJUSTMENTS,
        ...res.suggestedAdjustments,
      },
    };

    setBestShotOpen(false);
    await onCapturePhoto({
      dataUrl: winData.dataUrl,
      width: winData.width,
      height: winData.height,
      aspectRatio,
      source: cameraActive ? 'camera' : 'sample',
      label: res.winnerLabel,
      manualSettings: manual,
      initialEdits,
    });
  };

  const handleApplyBestFrameOnly = (res: BestShotResult) => {
    const winner = res.candidates.find((c) => c.id === res.winnerId) ?? res.candidates[0];
    if (winner?.frame) {
      setSuggestedFrame(winner.frame);
      setSuggestion({
        frame: winner.frame,
        prompt: res.headline,
        secondaryTip: res.nextShotTip,
        subject: res.winnerLabel,
        alignment: winner.overallScore >= 80 ? 'ready' : 'adjust',
        idealPoseCategory: 'none',
        horizonHint: 'level',
        suggestedLook: res.suggestedLook,
        timestamp: Date.now(),
      });
    }
    setBestShotOpen(false);
    onNotice('Applied suggested framing to viewfinder');
  };

  // Detect real browser/device RAW capture capability honestly
  useEffect(() => {
    const canImageCapture = typeof window !== 'undefined' && 'ImageCapture' in window;
    setRawSupported(false);
    if (canImageCapture && streamRef.current) {
      const track = streamRef.current.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() as Record<string, unknown> | undefined;
      if (caps && Array.isArray(caps.formats) && caps.formats.includes('raw')) {
        setRawSupported(true);
      }
    }
  }, [cameraActive]);

  // Stop live tracks cleanly on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (focusTimerRef.current) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  // Optional DeviceOrientation horizon level
  useEffect(() => {
    if (!levelEnabled) {
      setHorizonAngle(null);
      return;
    }
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.gamma === 'number') {
        setHorizonAngle(e.gamma);
      }
    };
    window.addEventListener('deviceorientation', handleOrientation);
    return () => window.removeEventListener('deviceorientation', handleOrientation);
  }, [levelEnabled]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Live camera access is not available in this browser. You can still frame the sample scenes or import any photo.');
        setShowPermissionPrompt(false);
        return;
      }

      setCameraBusy(true);
      setCameraError(null);
      try {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1920 },
            height: { ideal: 1440 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setFacingMode(mode);
        setCameraActive(true);
        setShowPermissionPrompt(false);
        onDismissCameraHint();
        onNotice(mode === 'user' ? 'Front camera ready' : 'Rear camera ready');
      } catch (err: unknown) {
        const domErr = err as { name?: string };
        if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was declined. Allow access in your browser settings whenever you want live capture, or import photos anytime.'
          );
        } else {
          setCameraError(
            'No camera was detected here. You can explore every composition tool with the sample scenes or import your own photo.'
          );
        }
        setCameraActive(false);
        setShowPermissionPrompt(false);
      } finally {
        setCameraBusy(false);
      }
    },
    [facingMode, onDismissCameraHint, onNotice]
  );

  const handleFlipCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (cameraActive) {
      startCamera(next);
    } else {
      onNotice(next === 'user' ? 'Selfie angle selected' : 'Rear lens selected');
    }
  };

  const handleToggleLevel = async () => {
    if (levelEnabled) {
      setLevelEnabled(false);
      return;
    }
    const devOri = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOri?.requestPermission === 'function') {
      try {
        const perm = await devOri.requestPermission();
        if (perm !== 'granted') {
          onNotice('Motion access is needed for the level indicator.');
          return;
        }
      } catch {
        onNotice('Level indicator is not available on this device.');
        return;
      }
    }
    setLevelEnabled(true);
    setHorizonAngle(0);
    onNotice('Horizon level on');
  };

  const handleTapFocus = (nx: number, ny: number) => {
    if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
    setFocusPoint({ x: nx, y: ny, key: Date.now() });
    focusTimerRef.current = window.setTimeout(() => {
      setFocusPoint(null);
    }, 3400);
  };

  const handleFindShot = async () => {
    const sourceEl = cameraActive ? videoRef.current : sampleImgRef.current;
    if (!sourceEl) return;

    setIsScanning(true);
    setScanError(null);
    setDrawMode(false);

    try {
      const snap = captureElementToDataUrl(sourceEl, aspectRatio, {
        mirror: cameraActive && facingMode === 'user',
        maxDimension: 960,
        quality: 0.78,
      });

      const response = await fetch('/api/find-shot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: snap.dataUrl,
          mimeType: 'image/jpeg',
          aspectRatio,
          sceneHint: cameraActive ? undefined : activeSample.sceneHint,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Could not scan this scene right now.');
      }

      const nextSuggestion: ShotSuggestion = {
        frame: data.frame,
        prompt: data.prompt,
        secondaryTip: data.secondaryTip,
        subject: data.subject,
        alignment: data.alignment,
        idealPoseCategory: data.idealPoseCategory,
        horizonHint: data.horizonHint,
        suggestedLook: data.suggestedLook,
        timestamp: Date.now(),
      };

      setSuggestedFrame(nextSuggestion.frame);
      setSuggestion(nextSuggestion);
      setCropToFrame(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to analyze this scene.';
      setScanError(msg);
      onNotice(msg);
    } finally {
      setIsScanning(false);
    }
  };

  const performCapture = useCallback(async () => {
    const sourceEl = cameraActive ? videoRef.current : sampleImgRef.current;
    if (!sourceEl) return;

    // Tactile optical shutter blink + subtle viewfinder squeeze + library thumbnail pop
    setShowFlashPulse(true);
    setIsCapturingKick(true);
    setThumbPopKey((k) => k + 1);
    window.setTimeout(() => setShowFlashPulse(false), flashMode === 'on' ? 340 : 280);
    window.setTimeout(() => setIsCapturingKick(false), 400);

    try {
      const captured = captureElementToDataUrl(sourceEl, aspectRatio, {
        mirror: cameraActive && facingMode === 'user',
        exposureEV: manual.exposureEV,
        warmthK: manual.whiteBalanceK,
        cropFrame: cropToFrame ? suggestedFrame : null,
        maxDimension: 1800,
        quality: 0.94,
      });

      const initialEdits: PhotoEditState | undefined =
        cameraLookId !== 'original'
          ? {
              lookId: cameraLookId,
              lookStrength: FILM_LOOK_MAP[cameraLookId]?.defaultStrength ?? 80,
              adjustments: { ...DEFAULT_ADJUSTMENTS },
            }
          : undefined;

      // Brief tactile beat so the shutter flash & squeeze register smoothly before gliding to Develop
      await new Promise((r) => window.setTimeout(r, 220));

      await onCapturePhoto({
        dataUrl: captured.dataUrl,
        width: captured.width,
        height: captured.height,
        aspectRatio,
        source: cameraActive ? 'camera' : 'sample',
        label: suggestion?.subject || (cameraActive ? 'New Capture' : activeSample.label),
        manualSettings: manual,
        initialEdits,
      });
    } catch (err: unknown) {
      onNotice(err instanceof Error ? err.message : 'Could not take photo.');
    }
  }, [
    activeSample.label,
    aspectRatio,
    cameraActive,
    cameraLookId,
    cropToFrame,
    facingMode,
    flashMode,
    manual,
    onCapturePhoto,
    onNotice,
    suggestedFrame,
    suggestion?.subject,
  ]);

  const handleShutterClick = () => {
    if (countdown !== null) {
      setCountdown(null);
      return;
    }
    if (timerSec === 0) {
      performCapture();
      return;
    }
    setCountdown(timerSec);
  };

  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      setCountdown(null);
      performCapture();
      return;
    }
    const id = window.setTimeout(() => setCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(id);
  }, [countdown, performCapture]);

  // Keyboard shortcut: Space triggers shutter when in camera view
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space' && !showPermissionPrompt) {
        e.preventDefault();
        handleShutterClick();
      } else if (e.key === 'Escape') {
        setManualOpen(false);
        setPoseDrawerOpen(false);
        setShowSceneStrip(false);
        setOptionsOpen(false);
        setDrawMode(false);
        setShowPermissionPrompt(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const imported = await importFileToDataUrl(file);
      await onCapturePhoto({
        dataUrl: imported.dataUrl,
        width: imported.width,
        height: imported.height,
        aspectRatio: imported.aspectRatio,
        source: 'import',
        label: file.name.replace(/\.[^.]+$/, '') || 'Imported Photo',
        manualSettings: DEFAULT_MANUAL_SETTINGS,
      });
    } catch {
      onNotice('Could not open that image file. Try a JPEG, PNG, or HEIC photo.');
    }
  };

  const isManualActive =
    manual.exposureEV !== 0 ||
    manual.iso !== 100 ||
    manual.shutterSpeed !== '1/250' ||
    manual.whiteBalanceK !== 5500 ||
    manual.focusMode !== 'auto';

  const baseExposureFilter = `brightness(${(1 + manual.exposureEV * 0.22).toFixed(3)})${
    Math.abs(manual.whiteBalanceK - 5500) > 250
      ? manual.whiteBalanceK > 5500
        ? ` sepia(${Math.min(0.28, (manual.whiteBalanceK - 5500) / 8000).toFixed(3)})`
        : ` hue-rotate(-6deg) saturate(0.95)`
      : ''
  }`;
  const lookCss = FILM_LOOK_VIEWFINDER_CSS[cameraLookId];
  const previewFilter =
    lookCss && lookCss !== 'none' ? `${baseExposureFilter} ${lookCss}` : baseExposureFilter;

  // Poll live luminance histogram & exposure balance for shot-ready feedback
  useEffect(() => {
    const sampleHistogram = () => {
      const el = cameraActive ? videoRef.current : sampleImgRef.current;
      if (!el) return;
      const stats = computeHistogramFromElement(el, previewFilter);
      if (stats) setHistogramStats(stats);
    };
    sampleHistogram();
    const intervalMs = showHistogram ? 160 : 480;
    const id = window.setInterval(sampleHistogram, intervalMs);
    return () => window.clearInterval(id);
  }, [cameraActive, previewFilter, sampleIndex, showHistogram]);

  const isBalancedExposure = !histogramStats || histogramStats.status === 'balanced';
  const isHorizonReady = horizonAngle === null || Math.abs(horizonAngle) < 2;
  const isShotReady =
    countdown === null &&
    !isScanning &&
    isBalancedExposure &&
    isHorizonReady &&
    suggestion?.alignment !== 'adjust';

  const ratioValue = ASPECT_RATIO_META[aspectRatio].ratio;
  const posesForCategory = POSE_GUIDES.filter((p) => p.category === poseCategory);

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#070709] text-zinc-100">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={handleImportFile}
      />

      {/* Hidden background ambience for desktop widescreen studio elegance */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-25 blur-3xl transition-all duration-700"
        style={{
          backgroundImage: cameraActive ? undefined : `url(${activeSample.imageUrl})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }}
      />

      {/* Top Glass Header — perfectly centered 3-zone grid */}
      <header className="pt-safe relative z-30 grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 pb-2 lg:px-7">
        <div className="justify-self-start flex items-center">
          {!cameraActive ? (
            <button
              type="button"
              onClick={() => setShowPermissionPrompt(true)}
              disabled={cameraBusy}
              className="glass-button flex h-10 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium text-white whitespace-nowrap shrink-0"
              aria-label="Enable live camera preview"
            >
              <Camera className="h-3.5 w-3.5 text-amber-300" />
              <span>{cameraBusy ? 'Starting…' : 'Live'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopCamera}
              className="glass-button flex h-10 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium text-zinc-200 whitespace-nowrap shrink-0"
              aria-label="Pause live camera"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
              <span>Live</span>
            </button>
          )}
        </div>

        <span className="justify-self-center text-lg font-semibold tracking-tight text-white whitespace-nowrap select-none">
          Frame
        </span>

        {/* Right optical strip — strictly 3 crisp buttons */}
        <div className="justify-self-end flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = FLASH_CYCLE[(FLASH_CYCLE.indexOf(flashMode) + 1) % FLASH_CYCLE.length];
              setFlashMode(next);
            }}
            aria-label={`Flash mode ${flashMode}`}
            className={`glass-button flex h-10 w-10 items-center justify-center rounded-full shrink-0 sm:h-11 sm:w-11 ${
              flashMode !== 'off' ? 'text-amber-300' : 'text-zinc-200'
            }`}
          >
            {flashMode === 'off' ? (
              <ZapOff className="h-4 w-4" />
            ) : (
              <Zap className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = ASPECT_KEYS[(ASPECT_KEYS.indexOf(aspectRatio) + 1) % ASPECT_KEYS.length];
              setAspectRatio(next);
            }}
            aria-label={`Aspect ratio ${aspectRatio}`}
            className="glass-button font-mono-optical flex h-10 min-w-[46px] items-center justify-center rounded-full px-2.5 text-xs font-medium text-white shrink-0 sm:h-11 sm:min-w-[52px] sm:px-3"
          >
            {aspectRatio}
          </button>

          <button
            type="button"
            onClick={() => setOptionsOpen(true)}
            aria-label="Camera options and tools"
            className={`glass-button flex h-10 w-10 items-center justify-center rounded-full shrink-0 sm:h-11 sm:w-11 ${
              levelEnabled || showHistogram || timerSec > 0 || drawMode || isManualActive
                ? 'border-amber-300/60 text-amber-300'
                : 'text-zinc-200'
            }`}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Studio Stage — mathematically centered 3-column grid so viewfinder aligns with Frame & Shutter */}
      <main className="relative z-10 flex min-h-0 flex-1 items-center justify-center px-3 py-1 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-8 lg:px-8 lg:py-3 xl:gap-12">
        {/* Desktop left rail — symmetric right-aligned inside left track, centered items */}
        <aside className="hidden lg:flex lg:justify-self-end lg:w-44 lg:flex-col lg:items-center lg:gap-2.5">
          {!cameraActive && (
            <>
              {SAMPLE_SCENES.map((scene, idx) => (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => {
                    setSampleIndex(idx);
                    setSuggestedFrame(null);
                    setSuggestion(null);
                    setScanError(null);
                  }}
                  aria-label={`Preview ${scene.label}`}
                  title={scene.label}
                  className={`relative h-16 w-12 overflow-hidden rounded-xl transition-all duration-200 ${
                    idx === sampleIndex
                      ? 'animate-toggle-pop ring-2 ring-amber-300 ring-offset-2 ring-offset-[#070709] opacity-100'
                      : 'opacity-50 hover:opacity-90'
                  }`}
                >
                  <img
                    src={scene.imageUrl}
                    alt={scene.label}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Import photo from device"
                title="Import photo"
                className="glass-button mt-1 flex h-11 w-11 items-center justify-center rounded-full text-zinc-200 hover:text-white"
              >
                <ImagePlus className="h-4 w-4" />
              </button>
            </>
          )}
        </aside>

        {/* Central Viewfinder Canvas — dead-center on exact 50% optical axis */}
        <div className="relative flex h-full w-full min-h-0 max-w-[540px] flex-col items-center justify-center lg:justify-self-center">
          <div
            className={`relative overflow-hidden rounded-[28px] bg-zinc-950 shadow-[0_24px_80px_rgba(0,0,0,0.65)] ring-1 ring-white/12 transition-[aspect-ratio,box-shadow] duration-300 ease-out ${
              isCapturingKick ? 'animate-viewfinder-kick' : ''
            }`}
            style={{
              aspectRatio: `${ratioValue}`,
              maxHeight: '100%',
              maxWidth: '100%',
              height: ratioValue < 1 ? '100%' : 'auto',
              width: ratioValue >= 1 ? '100%' : 'auto',
            }}
          >
            {/* Live Video Stream */}
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`h-full w-full object-cover transition-opacity duration-300 ${
                cameraActive ? 'opacity-100' : 'opacity-0 pointer-events-none absolute inset-0'
              } ${facingMode === 'user' ? '-scale-x-100' : ''}`}
              style={{ filter: previewFilter }}
            />

            {/* Practice Viewfinder Image (when live camera isn't enabled) */}
            {!cameraActive && (
              <img
                ref={sampleImgRef}
                src={activeSample.imageUrl}
                alt={activeSample.sceneHint}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover transition-all duration-300"
                style={{ filter: previewFilter }}
              />
            )}

            {/* Top & Bottom subtle legibility scrims */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/55 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/65 to-transparent" />

            {/* Pose Guide Silhouette Overlay */}
            {activePose && (
              <div
                className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6 transition-transform duration-200 ${
                  poseMirrored ? '-scale-x-100' : ''
                }`}
              >
                <PoseSilhouette
                  svgKey={activePose.svgKey}
                  className="h-[88%] w-[88%] drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]"
                  strokeOpacity={0.82}
                />
              </div>
            )}

            {/* Interactive Frame Overlay (drag / resize / draw / grid / tap-focus) */}
            <FrameOverlay
              frame={suggestedFrame}
              onChangeFrame={setSuggestedFrame}
              gridMode={gridMode}
              drawMode={drawMode}
              onExitDrawMode={() => setDrawMode(false)}
              alignment={suggestion?.alignment ?? null}
              isScanning={isScanning}
              horizonAngleDeg={horizonAngle}
              onTapFocus={handleTapFocus}
              focusPoint={focusPoint}
              exposureEV={manual.exposureEV}
              onChangeExposureEV={(v) => setManual((prev) => ({ ...prev, exposureEV: v }))}
            />

            {/* Live Luminance Histogram Overlay */}
            {showHistogram && histogramStats && (
              <div
                className={`pointer-events-none absolute left-3 z-20 ${
                  suggestion || drawMode || isScanning || scanError ? 'bottom-3' : 'top-3'
                }`}
              >
                <HistogramOverlay
                  stats={histogramStats}
                  onClose={() => setShowHistogram(false)}
                />
              </div>
            )}

            {/* Active live film-look indicator when selected */}
            {cameraLookId !== 'original' && !suggestion && !drawMode && !isScanning && !scanError && (
              <div className="pointer-events-none absolute right-3 top-3 z-20 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-medium text-amber-200 backdrop-blur-md">
                {FILM_LOOK_MAP[cameraLookId]?.name}
              </div>
            )}

            {/* Coaching Prompt Banner floating lightly inside top edge */}
            {(suggestion || drawMode || isScanning || scanError) && (
              <div className="animate-panel-rise pointer-events-auto absolute left-3 right-3 top-3 z-20 flex flex-col items-center gap-2">
                <div className="glass-surface-strong flex w-full max-w-sm items-start justify-between gap-3 rounded-2xl px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    {isScanning ? (
                      <p className="text-sm font-medium text-amber-200">
                        Reading light and framing…
                      </p>
                    ) : drawMode ? (
                      <p className="text-sm font-medium text-amber-200">
                        Drag across the preview to draw your frame
                      </p>
                    ) : scanError ? (
                      <p className="text-xs leading-snug text-rose-200">{scanError}</p>
                    ) : suggestion ? (
                      <>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-semibold ${
                              suggestion.alignment === 'ready'
                                ? 'text-emerald-300'
                                : 'text-amber-300'
                            }`}
                          >
                            {suggestion.alignment === 'ready' ? 'Aligned' : 'Adjust'}
                          </span>
                          <span aria-hidden="true" className="text-zinc-500">·</span>
                          <span className="truncate text-xs text-zinc-300">
                            {suggestion.subject}
                          </span>
                        </div>
                        <p className="mt-0.5 text-sm font-semibold text-white">
                          {suggestion.prompt}
                        </p>
                        <p className="mt-0.5 text-xs text-zinc-300/90">
                          {suggestion.secondaryTip}
                        </p>
                      </>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSuggestion(null);
                      setSuggestedFrame(null);
                      setScanError(null);
                      setDrawMode(false);
                      setCropToFrame(false);
                    }}
                    aria-label="Dismiss composition guide"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Quick contextual actions when frame is visible */}
                {suggestedFrame && !drawMode && !isScanning && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCropToFrame((c) => !c)}
                      className={`glass-button flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-xs font-medium ${
                        cropToFrame ? 'border-amber-300/70 text-amber-200' : 'text-zinc-100'
                      }`}
                    >
                      {cropToFrame && <Check className="h-3.5 w-3.5" />}
                      <span>{cropToFrame ? 'Capture inside frame' : 'Full view capture'}</span>
                    </button>
                    {suggestion && suggestion.idealPoseCategory !== 'none' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPoseCategory(
                            suggestion.idealPoseCategory === 'selfie' ? 'selfie' : 'portrait'
                          );
                          setPoseDrawerOpen(true);
                        }}
                        className="glass-button flex min-h-[34px] items-center gap-1.5 rounded-full px-3 text-xs font-medium text-zinc-100"
                      >
                        <UserRound className="h-3.5 w-3.5 text-amber-300" />
                        <span>Pose tip</span>
                      </button>
                    )}
                    {suggestion?.suggestedLook && (
                      <span className="text-[11px] text-zinc-300/90 drop-shadow">
                        Try {FILM_LOOK_MAP[suggestion.suggestedLook]?.name}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Active Pose subtle bottom note inside viewfinder */}
            {activePose && !suggestion && !drawMode && (
              <div className="animate-panel-rise pointer-events-auto absolute bottom-3 left-3 right-3 z-20 flex items-center justify-between gap-2 glass-surface-strong rounded-2xl px-3.5 py-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-amber-200">{activePose.name}</p>
                  <p className="truncate text-xs text-zinc-200">{activePose.tip}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPoseMirrored((m) => !m)}
                    aria-label="Flip pose guide horizontally"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-200 hover:bg-white/10"
                  >
                    <FlipHorizontal className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePoseId(null)}
                    aria-label="Hide pose guide"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-zinc-200 hover:bg-white/10"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Gentle inline first-run tip (easy to dismiss, never blocks) */}
            {!hasSeenCameraHint && !suggestion && !activePose && !cameraError && (
              <div className="pointer-events-auto absolute bottom-3 left-3 right-3 z-20 glass-surface flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5">
                <p className="text-xs leading-snug text-zinc-100">
                  Tap <span className="font-semibold text-amber-300">Find a Shot</span> to get framing tips, or tap the preview to focus.
                </p>
                <button
                  type="button"
                  onClick={onDismissCameraHint}
                  aria-label="Dismiss tip"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Camera Error subtle inline bar */}
            {cameraError && (
              <div className="pointer-events-auto absolute inset-x-3 bottom-3 z-20 glass-surface-strong flex items-start justify-between gap-3 rounded-2xl px-3.5 py-3">
                <p className="text-xs leading-relaxed text-zinc-100">{cameraError}</p>
                <button
                  type="button"
                  onClick={() => setCameraError(null)}
                  aria-label="Dismiss message"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Countdown overlay */}
            {countdown !== null && (
              <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-black/30">
                <span className="font-mono-optical text-8xl font-semibold text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.8)]">
                  {countdown}
                </span>
              </div>
            )}

            {/* Shutter Flash Pulse */}
            {showFlashPulse && (
              <div className="animate-shutter-flash pointer-events-none absolute inset-0 z-40 bg-white" />
            )}

            {/* Small viewfinder quick-tool corner strip for Draw Frame & Scenes (mobile) */}
            <div className="pointer-events-auto absolute right-3 bottom-3 z-20 flex flex-col gap-2 lg:hidden">
              {!suggestion && !activePose && !cameraActive && (
                <button
                  type="button"
                  onClick={() => setShowSceneStrip((s) => !s)}
                  aria-label="Switch sample scene"
                  className="glass-button flex h-10 w-10 items-center justify-center rounded-full text-zinc-100"
                >
                  <Layers className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Right Control Column — symmetric left-aligned inside right track, centered items */}
        <aside className="hidden lg:flex lg:justify-self-start lg:w-44 lg:flex-col lg:items-center lg:gap-2.5">
          <button
            type="button"
            onClick={handleFindShot}
            disabled={isScanning}
            className="glass-accent-button flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-semibold"
          >
            <Scan className="h-4 w-4 shrink-0" />
            <span>{isScanning ? 'Scanning…' : 'Find a Shot'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLooksStrip((s) => !s)}
            className={`glass-button flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl px-3.5 text-xs font-medium ${
              showLooksStrip || cameraLookId !== 'original'
                ? 'border-amber-300/70 text-amber-200'
                : 'text-zinc-100'
            }`}
          >
            <Film className="h-4 w-4 shrink-0" />
            <span className="truncate">
              {cameraLookId !== 'original' ? FILM_LOOK_MAP[cameraLookId]?.name : 'Film Looks'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPoseDrawerOpen((o) => !o)}
            className={`glass-button flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl px-3.5 text-xs font-medium ${
              activePose ? 'border-amber-300/70 text-amber-200' : 'text-zinc-100'
            }`}
          >
            <UserRound className="h-4 w-4 shrink-0" />
            <span className="truncate">{activePose ? activePose.name : 'Pose Guide'}</span>
          </button>

          <button
            type="button"
            onClick={handleFindBestShot}
            disabled={bestShotLoading}
            className="glass-button flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl px-3.5 text-xs font-medium text-zinc-100"
          >
            <Award className="h-4 w-4 shrink-0 text-amber-300" />
            <span>Best Shot</span>
          </button>

          <button
            type="button"
            onClick={() => setManualOpen((o) => !o)}
            className={`glass-button flex min-h-[42px] w-full items-center justify-center gap-2 rounded-2xl px-3.5 text-xs font-medium ${
              isManualActive || manualOpen ? 'border-amber-300/70 text-amber-200' : 'text-zinc-100'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4 shrink-0" />
            <span>{isManualActive ? 'Manual On' : 'Controls'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenChat}
            className="mt-1 flex min-h-[38px] w-full items-center justify-center gap-2 rounded-2xl px-3.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-white/6 hover:text-white"
          >
            <MessageCircle className="h-4 w-4 shrink-0 text-amber-300/90" />
            <span>Support</span>
          </button>
        </aside>
      </main>

      {/* Mobile collapsible scene picker strip */}
      {showSceneStrip && !cameraActive && (
        <div className="animate-panel-rise relative z-30 mx-4 mb-2 glass-surface-strong rounded-2xl p-3 lg:hidden">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-200">Practice Scenes</span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-xs font-medium text-amber-300"
            >
              Import Photo
            </button>
          </div>
          <div className="flex gap-2 overflow-x-auto no-scrollbar">
            {SAMPLE_SCENES.map((scene, idx) => (
              <button
                key={scene.id}
                type="button"
                onClick={() => {
                  setSampleIndex(idx);
                  setSuggestedFrame(null);
                  setSuggestion(null);
                  setShowSceneStrip(false);
                }}
                className={`relative h-16 w-12 shrink-0 overflow-hidden rounded-lg ${
                  idx === sampleIndex ? 'ring-2 ring-amber-300' : 'opacity-70'
                }`}
              >
                <img
                  src={scene.imageUrl}
                  alt={scene.label}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible live film-look swatch bar (mobile & desktop) */}
      {showLooksStrip && (
        <div className="animate-panel-rise relative z-30 mx-auto mb-2 w-full max-w-lg px-4">
          <div className="glass-surface-strong rounded-2xl p-2.5">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {FILM_LOOKS.map((look) => {
                const selected = cameraLookId === look.id;
                return (
                  <button
                    key={look.id}
                    type="button"
                    onClick={() => setCameraLookId(look.id)}
                    className={`flex shrink-0 flex-col items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] transition-all ${
                      selected
                        ? 'bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/80 font-semibold'
                        : 'text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    <span
                      className="h-6 w-6 rounded-full ring-1 ring-white/25"
                      style={{
                        background: `linear-gradient(135deg, ${look.swatch[0]}, ${look.swatch[1]}, ${look.swatch[2]})`,
                      }}
                    />
                    <span className="whitespace-nowrap">{look.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Thumb-Zone Camera Deck */}
      <footer className="pb-safe relative z-30 px-4 pt-1 lg:px-8 lg:pb-5">
        {/* Mobile floating quick action bar — calm 4-button row */}
        <div className="mb-3 flex items-center justify-center gap-2 lg:hidden">
          <button
            type="button"
            onClick={handleFindShot}
            disabled={isScanning}
            className="glass-accent-button flex min-h-[42px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Scan className="h-4 w-4" />
            <span>{isScanning ? 'Scanning…' : 'Find Shot'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLooksStrip((s) => !s)}
            aria-label="Toggle live film looks"
            className={`glass-button flex h-[42px] w-[42px] items-center justify-center rounded-full shrink-0 ${
              showLooksStrip || cameraLookId !== 'original'
                ? 'border-amber-300/70 text-amber-200'
                : 'text-white'
            }`}
          >
            <Film className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setPoseDrawerOpen((o) => !o)}
            aria-label="Toggle pose guide"
            className={`glass-button flex h-[42px] w-[42px] items-center justify-center rounded-full shrink-0 ${
              activePose ? 'border-amber-300/70 text-amber-200' : 'text-white'
            }`}
          >
            <UserRound className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={handleFindBestShot}
            disabled={bestShotLoading}
            aria-label="Find best shot"
            className="glass-button flex h-[42px] w-[42px] items-center justify-center rounded-full text-amber-200 shrink-0"
          >
            <Award className="h-4 w-4 text-amber-300" />
          </button>
        </div>

        {/* Main shutter row — mathematically centered shutter via 3-column grid */}
        <div className="mx-auto grid max-w-sm grid-cols-[1fr_auto_1fr] items-center px-4">
          {/* Local Library Thumbnail */}
          <button
            key={`thumb-${thumbPopKey}`}
            type="button"
            onClick={onOpenLibrary}
            aria-label={`Open local library (${libraryCount} photos)`}
            className={`justify-self-start glass-button relative h-12 w-12 overflow-hidden rounded-2xl p-0.5 shrink-0 ${
              thumbPopKey > 0 ? 'animate-thumb-pop' : ''
            }`}
          >
            {latestThumbnail ? (
              <img
                src={latestThumbnail}
                alt="Latest photo"
                className="h-full w-full rounded-[13px] object-cover"
              />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-xs text-zinc-300">
                <Layers className="h-5 w-5" />
              </span>
            )}
          </button>

          {/* Primary Shutter Button with smooth breathing Shot-Ready Glow */}
          <div className="justify-self-center relative flex flex-col items-center">
            <button
              type="button"
              onClick={handleShutterClick}
              aria-label={
                countdown !== null
                  ? 'Cancel timer capture'
                  : isShotReady
                    ? 'Take photo — scene ready'
                    : 'Take photo'
              }
              className={`group relative flex h-20 w-20 items-center justify-center rounded-full border-[3px] p-1.5 transition-all duration-300 ease-out active:scale-90 focus-visible:ring-2 focus-visible:ring-amber-300 ${
                isShotReady
                  ? 'animate-shutter-ready border-emerald-300/95 bg-emerald-300/12'
                  : countdown !== null
                    ? 'border-amber-300 bg-amber-300/15 shadow-[0_0_24px_rgba(245,183,49,0.45)]'
                    : 'border-amber-200/80 bg-white/10 shadow-[0_0_20px_rgba(245,183,49,0.22),0_12px_32px_rgba(0,0,0,0.45)]'
              }`}
            >
              <span
                className={`block h-full w-full rounded-full transition-all duration-200 ease-out ${
                  isCapturingKick
                    ? 'scale-75 bg-amber-100'
                    : isShotReady
                      ? 'bg-emerald-100 group-hover:bg-white'
                      : countdown !== null
                        ? 'bg-amber-300'
                        : 'bg-white group-hover:bg-zinc-100'
                }`}
              />
            </button>
            <span
              className={`mt-1 text-[10px] font-medium tracking-wide transition-colors duration-200 ${
                countdown !== null
                  ? 'text-amber-300'
                  : isShotReady
                    ? 'text-emerald-300'
                    : 'text-amber-200/90'
              }`}
            >
              {countdown !== null ? `Timer ${countdown}s` : isShotReady ? 'Ready' : 'Adjust'}
            </span>
          </div>

          {/* Flip Camera button */}
          <button
            type="button"
            onClick={handleFlipCamera}
            aria-label="Switch front and rear camera"
            className="justify-self-end glass-button flex h-12 w-12 items-center justify-center rounded-full text-zinc-100 shrink-0"
          >
            <RefreshCw className="h-5 w-5" />
          </button>
        </div>
      </footer>

      {/* Optional Pose Guide Sheet */}
      {poseDrawerOpen && (
        <div
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] lg:items-center lg:p-6"
          onClick={() => setPoseDrawerOpen(false)}
        >
          <div
            className="animate-panel-rise glass-surface-strong w-full max-w-xl rounded-t-3xl px-5 pt-4 pb-6 pb-safe lg:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Pose Guide"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25 lg:hidden" />
            <div className="relative flex items-center justify-center text-center">
              <div className="px-10">
                <h2 className="text-base font-semibold text-white">Pose Guide</h2>
                <p className="text-xs text-zinc-400">
                  Optional outline over your preview — easy to dismiss anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPoseDrawerOpen(false)}
                aria-label="Close pose guide"
                className="absolute right-0 flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Category Tabs */}
            <div className="mt-4 flex items-center gap-1 rounded-xl bg-white/8 p-1">
              {(['portrait', 'selfie'] as PoseCategory[]).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setPoseCategory(cat)}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold capitalize transition-colors ${
                    poseCategory === cat
                      ? 'bg-white text-zinc-950'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {cat === 'portrait' ? 'Portraits' : 'Selfies'}
                </button>
              ))}
            </div>

            {/* Visual Pose Cards */}
            <div key={poseCategory} className="animate-tab-content mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {posesForCategory.map((pose) => {
                const selected = activePoseId === pose.id;
                return (
                  <button
                    key={pose.id}
                    type="button"
                    onClick={() => {
                      setActivePoseId(selected ? null : pose.id);
                      setPoseDrawerOpen(false);
                    }}
                    className={`flex flex-col items-center rounded-2xl p-2.5 text-left transition-all ${
                      selected
                        ? 'bg-amber-300/15 ring-1 ring-amber-300/80'
                        : 'bg-white/5 hover:bg-white/10 ring-1 ring-white/10'
                    }`}
                  >
                    <div className="aspect-[3/4] w-full rounded-xl bg-black/35 p-2">
                      <PoseSilhouette svgKey={pose.svgKey} strokeOpacity={0.92} />
                    </div>
                    <span className="mt-2 w-full truncate text-xs font-semibold text-white">
                      {pose.name}
                    </span>
                    <span className="mt-0.5 w-full line-clamp-2 text-[11px] leading-tight text-zinc-400">
                      {pose.framingNote}
                    </span>
                  </button>
                );
              })}
            </div>

            {activePose && (
              <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
                <button
                  type="button"
                  onClick={() => setPoseMirrored((m) => !m)}
                  className="glass-button flex min-h-[40px] items-center gap-2 rounded-full px-4 text-xs font-medium text-white"
                >
                  <FlipHorizontal className="h-4 w-4" />
                  <span>Flip outline</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActivePoseId(null);
                    setPoseDrawerOpen(false);
                  }}
                  className="text-xs font-medium text-zinc-300 hover:text-white"
                >
                  Remove guide
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Optional Plain-Language Manual Controls Sheet */}
      {manualOpen && (
        <div
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] lg:items-center lg:p-6"
          onClick={() => setManualOpen(false)}
        >
          <div
            className="animate-panel-rise glass-surface-strong max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl px-5 pt-4 pb-6 pb-safe lg:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Optional manual camera controls"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25 lg:hidden" />
            <div className="relative flex items-center justify-center text-center">
              <div className="px-10">
                <h2 className="text-base font-semibold text-white">Optional Controls</h2>
                <p className="text-xs text-zinc-400">
                  Leave on Automatic anytime, or fine-tune how light is captured.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                aria-label="Close manual controls"
                className="absolute right-0 flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5 space-y-5">
              {/* Exposure EV */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label htmlFor="manual-ev" className="text-sm font-medium text-white">
                    Exposure
                  </label>
                  <span className="font-mono-optical text-xs text-amber-200">
                    {manual.exposureEV > 0 ? `+${manual.exposureEV.toFixed(1)}` : manual.exposureEV.toFixed(1)} EV
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Brightens or darkens the scene before you press the shutter.
                </p>
                <input
                  id="manual-ev"
                  type="range"
                  min={-2}
                  max={2}
                  step={0.1}
                  value={manual.exposureEV}
                  onChange={(e) => setManual((p) => ({ ...p, exposureEV: Number(e.target.value) }))}
                  className="studio-slider"
                />
              </div>

              {/* Shutter Speed */}
              <div className="space-y-2 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-white">Shutter Speed</span>
                  <span className="font-mono-optical text-xs text-amber-200">
                    {manual.shutterSpeed}s
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Faster speeds freeze moving people; slower speeds let in more light and gentle motion blur.
                </p>
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {SHUTTER_SPEED_OPTIONS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setManual((p) => ({ ...p, shutterSpeed: sp }))}
                      className={`font-mono-optical min-h-[40px] shrink-0 rounded-xl px-3 text-xs font-medium transition-colors ${
                        manual.shutterSpeed === sp
                          ? 'bg-amber-300 text-zinc-950'
                          : 'bg-white/8 text-zinc-200 hover:bg-white/15'
                      }`}
                    >
                      {sp}
                    </button>
                  ))}
                </div>
              </div>

              {/* ISO */}
              <div className="space-y-2 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-white">ISO Sensitivity</span>
                  <span className="font-mono-optical text-xs text-amber-200">{manual.iso}</span>
                </div>
                <p className="text-xs text-zinc-400">
                  Lower numbers stay clean in daylight. Higher numbers brighten dim rooms with more film grain.
                </p>
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                  {ISO_OPTIONS.map((iso) => (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => setManual((p) => ({ ...p, iso }))}
                      className={`font-mono-optical min-h-[40px] shrink-0 rounded-xl px-3 text-xs font-medium transition-colors ${
                        manual.iso === iso
                          ? 'bg-amber-300 text-zinc-950'
                          : 'bg-white/8 text-zinc-200 hover:bg-white/15'
                      }`}
                    >
                      {iso}
                    </button>
                  ))}
                </div>
              </div>

              {/* White Balance */}
              <div className="space-y-1 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between">
                  <label htmlFor="manual-wb" className="text-sm font-medium text-white">
                    White Balance
                  </label>
                  <span className="font-mono-optical text-xs text-amber-200">
                    {manual.whiteBalanceK}K
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Keeps whites natural — slide cooler for sunny shade or warmer for indoor bulbs.
                </p>
                <input
                  id="manual-wb"
                  type="range"
                  min={3200}
                  max={7500}
                  step={100}
                  value={manual.whiteBalanceK}
                  onChange={(e) =>
                    setManual((p) => ({ ...p, whiteBalanceK: Number(e.target.value) }))
                  }
                  className="studio-slider"
                />
              </div>

              {/* Focus Mode */}
              <div className="flex items-center justify-between border-t border-white/10 pt-4">
                <div className="pr-4">
                  <span className="text-sm font-medium text-white">Focus Lock</span>
                  <p className="text-xs text-zinc-400">
                    Keep sharpness locked where you tapped instead of auto-adjusting.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setManual((p) => ({
                      ...p,
                      focusMode: p.focusMode === 'auto' ? 'locked' : 'auto',
                    }))
                  }
                  className={`flex min-h-[40px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold shrink-0 transition-colors ${
                    manual.focusMode === 'locked'
                      ? 'bg-amber-300 text-zinc-950'
                      : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  <Crosshair className="h-3.5 w-3.5" />
                  <span>{manual.focusMode === 'locked' ? 'Locked' : 'Auto'}</span>
                </button>
              </div>

              {/* RAW honesty row */}
              <div className="flex items-center justify-between border-t border-white/10 pt-4">
                <div className="pr-4">
                  <span className="text-sm font-medium text-white">RAW Capture (DNG)</span>
                  <p className="text-xs text-zinc-400">
                    {rawSupported
                      ? 'Supported by this camera sensor for extra highlight and shadow flexibility.'
                      : 'Only available on supported Pro iPhone cameras and native hardware access. Photos save at high-quality JPEG here.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!rawSupported}
                  onClick={() => setManual((p) => ({ ...p, rawRequested: !p.rawRequested }))}
                  className={`min-h-[40px] shrink-0 rounded-full px-4 text-xs font-semibold transition-colors ${
                    !rawSupported
                      ? 'bg-white/5 text-zinc-500 cursor-not-allowed'
                      : manual.rawRequested
                        ? 'bg-amber-300 text-zinc-950'
                        : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  {rawSupported ? (manual.rawRequested ? 'On' : 'Off') : 'Unavailable'}
                </button>
              </div>

              {/* One-tap Return to Auto */}
              <button
                type="button"
                onClick={() => {
                  setManual({ ...DEFAULT_MANUAL_SETTINGS });
                  onNotice('Returned to automatic settings');
                }}
                className="glass-button flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl text-sm font-semibold text-white"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Return to Automatic</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Just-in-time Camera Permission Explanation */}
      {showPermissionPrompt && (
        <div
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm"
          onClick={() => setShowPermissionPrompt(false)}
        >
          <div
            className="animate-panel-rise glass-surface-strong w-full max-w-sm rounded-3xl p-6 text-center"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Camera access permission"
          >
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-300/15 text-amber-300">
              <Camera className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-semibold text-white">Allow Camera Access</h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-300">
              Frame uses your camera only to show the live viewfinder, suggest framing, and take photos. Everything stays right on your device — no account or cloud upload.
            </p>
            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => startCamera(facingMode)}
                className="glass-accent-button flex min-h-[48px] w-full items-center justify-center rounded-2xl text-sm font-semibold"
              >
                Enable Live Camera
              </button>
              <button
                type="button"
                onClick={() => setShowPermissionPrompt(false)}
                className="min-h-[44px] w-full rounded-2xl text-sm font-medium text-zinc-300 hover:text-white"
              >
                Keep Using Sample Scenes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean Camera Options Sheet — centered title & centered menu items */}
      {optionsOpen && (
        <div
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-[2px] lg:items-center lg:p-6"
          onClick={() => setOptionsOpen(false)}
        >
          <div
            className="animate-panel-rise glass-surface-strong w-full max-w-sm rounded-t-3xl px-5 pt-4 pb-6 pb-safe lg:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Camera options"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/25 lg:hidden" />
            <div className="relative flex items-center justify-center">
              <h2 className="text-base font-semibold text-white">Camera Options</h2>
              <button
                type="button"
                onClick={() => setOptionsOpen(false)}
                aria-label="Close camera options"
                className="absolute right-0 flex h-10 w-10 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Timer & Grid simple dropdowns */}
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="camera-opt-timer"
                  className="flex items-center gap-2 text-sm font-medium text-zinc-200"
                >
                  <Timer className="h-4 w-4 text-amber-300" />
                  <span>Timer</span>
                </label>
                <div className="relative w-36">
                  <select
                    id="camera-opt-timer"
                    value={timerSec}
                    onChange={(e) => setTimerSec(Number(e.target.value) as TimerSeconds)}
                    className={`w-full appearance-none rounded-xl bg-white/8 py-2.5 pl-3.5 pr-9 text-base font-medium outline-none ring-1 transition-all duration-200 focus:ring-amber-300/80 sm:py-2 sm:text-xs ${
                      timerSec > 0
                        ? 'text-amber-200 ring-amber-300/60'
                        : 'text-white ring-white/14 hover:bg-white/12'
                    }`}
                  >
                    <option value={0} className="bg-zinc-900 text-white">Off</option>
                    <option value={3} className="bg-zinc-900 text-white">3 seconds</option>
                    <option value={10} className="bg-zinc-900 text-white">10 seconds</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="camera-opt-grid"
                  className="flex items-center gap-2 text-sm font-medium text-zinc-200"
                >
                  <Grid3x3 className="h-4 w-4 text-amber-300" />
                  <span>Grid</span>
                </label>
                <div className="relative w-36">
                  <select
                    id="camera-opt-grid"
                    value={gridMode}
                    onChange={(e) => setGridMode(e.target.value as GridMode)}
                    className={`w-full appearance-none rounded-xl bg-white/8 py-2.5 pl-3.5 pr-9 text-base font-medium outline-none ring-1 transition-all duration-200 focus:ring-amber-300/80 sm:py-2 sm:text-xs ${
                      gridMode !== 'off'
                        ? 'text-amber-200 ring-amber-300/60'
                        : 'text-white ring-white/14 hover:bg-white/12'
                    }`}
                  >
                    <option value="thirds" className="bg-zinc-900 text-white">Thirds</option>
                    <option value="golden" className="bg-zinc-900 text-white">Golden Ratio</option>
                    <option value="center" className="bg-zinc-900 text-white">Center</option>
                    <option value="off" className="bg-zinc-900 text-white">Off</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                </div>
              </div>

              {/* Level & Light clean toggles */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleToggleLevel()}
                  className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl text-xs font-semibold transition-all duration-200 ${
                    levelEnabled
                      ? 'animate-toggle-pop bg-emerald-300/20 text-emerald-200 ring-1 ring-emerald-300/60'
                      : 'bg-white/7 text-zinc-200 ring-1 ring-white/10 hover:bg-white/12'
                  }`}
                >
                  <Compass className="h-4 w-4" />
                  <span>Level</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowHistogram((h) => !h)}
                  className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl text-xs font-semibold transition-all duration-200 ${
                    showHistogram
                      ? 'animate-toggle-pop bg-amber-300/20 text-amber-200 ring-1 ring-amber-300/60'
                      : 'bg-white/7 text-zinc-200 ring-1 ring-white/10 hover:bg-white/12'
                  }`}
                >
                  <Activity className="h-4 w-4" />
                  <span>Light</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <BestShotModal
        open={bestShotOpen}
        loading={bestShotLoading}
        error={bestShotError}
        result={bestShotResult}
        items={bestShotItems}
        onClose={() => setBestShotOpen(false)}
        primaryActionLabel="Develop Best Shot"
        onApplyWinner={handleApplyBestShot}
        secondaryActionLabel="Apply Frame Only"
        onSecondaryAction={handleApplyBestFrameOnly}
      />
    </div>
  );
};
