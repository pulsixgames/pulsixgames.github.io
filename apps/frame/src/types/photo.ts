export type AppView = 'camera' | 'develop' | 'library';

export type AspectRatioKey = '3:4' | '4:5' | '1:1' | '9:16';

export type GridMode = 'thirds' | 'golden' | 'center' | 'off';

export type FlashMode = 'off' | 'on' | 'auto';

export type TimerSeconds = 0 | 3 | 10;

export type FilmLookId =
  | 'original'
  | 'portra'
  | 'fuji'
  | 'trix'
  | 'cinestill'
  | 'gold'
  | 'polar'
  | 'noir';

export interface EditAdjustments {
  brightness: number; // -100 to 100
  contrast: number; // -100 to 100
  highlights: number; // -100 to 100
  shadows: number; // -100 to 100
  warmth: number; // -100 to 100
  tint: number; // -100 to 100 (negative = green, positive = magenta)
  color: number; // -100 to 100 (saturation/vibrance)
  grain: number; // 0 to 100
  fade: number; // 0 to 100 (matte lifted blacks)
  vignette: number; // 0 to 100
}

export type CropAspectPreset = 'free' | '3:4' | '4:5' | '1:1' | '9:16' | '4:3' | '16:9';

export interface CropSettings {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  rotationDeg: number; // 0, 90, 180, 270
  straightenDeg: number; // -15 to +15
  flipH: boolean;
  aspectPreset: CropAspectPreset;
}

export const DEFAULT_CROP: CropSettings = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  rotationDeg: 0,
  straightenDeg: 0,
  flipH: false,
  aspectPreset: 'free',
};

export interface PhotoEditState {
  lookId: FilmLookId;
  lookStrength: number; // 0 to 100
  adjustments: EditAdjustments;
  crop?: CropSettings;
}

export interface CustomPreset {
  id: string;
  name: string;
  createdAt: number;
  lookId: FilmLookId;
  lookStrength: number;
  adjustments: EditAdjustments;
}

export type ExportFrameStyle = 'none' | 'gallery' | 'polaroid';

export type ExportResolutionId = 'original' | '720p' | '1080p' | '1440p' | '4k' | '5k';

export type ExportUpscaleMode = 'standard' | 'ai';

export interface AiUpscaleProfile {
  sharpness: number; // 0 to 100
  microContrast: number; // 0 to 100
  denoise: number; // 0 to 100
  chromaSmooth: number; // 0 to 100
  highlightProtect: number; // 0 to 100
  summary: string;
}

export interface ExportUpscaleOptions {
  resolutionId: ExportResolutionId;
  mode: ExportUpscaleMode;
  aiProfile?: AiUpscaleProfile | null;
}

export interface ExportFrameOptions {
  style: ExportFrameStyle;
  caption?: string;
  includeMeta?: boolean;
  upscale?: ExportUpscaleOptions;
}

export interface FilmLookDefinition {
  id: FilmLookId;
  name: string;
  tagline: string;
  swatch: [string, string, string];
  baseAdjustments: EditAdjustments;
  // Color grading matrices for subtle authentic film character
  grayscale?: boolean;
  shadowTint?: [number, number, number]; // additive RGB offset in shadows
  highlightTint?: [number, number, number]; // additive RGB offset in highlights
  halation?: number; // subtle warm glow in bright highlights
  defaultStrength: number;
}

export interface NormalizedFrame {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
}

export interface ShotSuggestion {
  frame: NormalizedFrame;
  prompt: string;
  secondaryTip: string;
  subject: string;
  alignment: 'ready' | 'adjust';
  idealPoseCategory: 'portrait' | 'selfie' | 'none';
  horizonHint: 'level' | 'tilt_left' | 'tilt_right';
  suggestedLook: FilmLookId;
  timestamp: number;
}

export type PoseCategory = 'portrait' | 'selfie';

export interface PoseGuide {
  id: string;
  category: PoseCategory;
  name: string;
  tip: string;
  framingNote: string;
  svgKey:
    | 'over-shoulder'
    | 'window-lean'
    | 'walking-candid'
    | 'seated-relaxed'
    | 'three-quarter'
    | 'soft-chin'
    | 'side-profile'
    | 'mirror-casual';
}

export interface CameraManualSettings {
  exposureEV: number; // -2.0 to +2.0
  iso: number; // 50 to 3200
  shutterSpeed: string; // '1/1000', '1/500', '1/250', '1/125', '1/60', '1/30', '1/15'
  whiteBalanceK: number; // 3200 to 7500
  focusMode: 'auto' | 'locked';
  rawRequested: boolean;
}

export interface PhotoRecord {
  id: string;
  label: string;
  createdAt: number;
  updatedAt: number;
  aspectRatio: AspectRatioKey;
  width: number;
  height: number;
  originalDataUrl: string; // Immutable original — never modified
  previewDataUrl: string; // Cached rendered thumbnail for fast library grid
  edits: PhotoEditState;
  isSample?: boolean;
  captureMeta?: {
    source: 'camera' | 'sample' | 'import';
    exposureEV?: number;
    iso?: number;
    shutterSpeed?: string;
    lookAtCapture?: FilmLookId;
    rawFormat?: 'JPEG' | 'DNG';
  };
}

export interface SampleScene {
  id: string;
  label: string;
  sceneHint: string;
  imageUrl: string;
  defaultAspect: AspectRatioKey;
  defaultLook: FilmLookId;
  suggestedPose?: string;
}

export const DEFAULT_ADJUSTMENTS: EditAdjustments = {
  brightness: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  warmth: 0,
  tint: 0,
  color: 0,
  grain: 0,
  fade: 0,
  vignette: 0,
};

export const DEFAULT_EDIT_STATE: PhotoEditState = {
  lookId: 'original',
  lookStrength: 100,
  adjustments: { ...DEFAULT_ADJUSTMENTS },
};

export const DEFAULT_MANUAL_SETTINGS: CameraManualSettings = {
  exposureEV: 0,
  iso: 100,
  shutterSpeed: '1/250',
  whiteBalanceK: 5500,
  focusMode: 'auto',
  rawRequested: false,
};

export const SHUTTER_SPEED_OPTIONS = [
  '1/1000',
  '1/500',
  '1/250',
  '1/125',
  '1/60',
  '1/30',
  '1/15',
];

export const ISO_OPTIONS = [50, 100, 200, 400, 800, 1600, 3200];

export const ASPECT_RATIO_META: Record<
  AspectRatioKey,
  { label: string; ratio: number; description: string }
> = {
  '3:4': { label: '3:4', ratio: 3 / 4, description: 'Classic camera portrait' },
  '4:5': { label: '4:5', ratio: 4 / 5, description: 'Editorial vertical post' },
  '1:1': { label: '1:1', ratio: 1, description: 'Balanced square frame' },
  '9:16': { label: '9:16', ratio: 9 / 16, description: 'Full-height story frame' },
};

export function isCropModified(crop?: CropSettings): boolean {
  if (!crop) return false;
  return (
    Math.abs(crop.x) > 0.002 ||
    Math.abs(crop.y) > 0.002 ||
    Math.abs(crop.width - 1) > 0.002 ||
    Math.abs(crop.height - 1) > 0.002 ||
    crop.rotationDeg !== 0 ||
    Math.abs(crop.straightenDeg) > 0.05 ||
    crop.flipH
  );
}

export function isEditModified(edits: PhotoEditState): boolean {
  if (edits.lookId !== 'original' && edits.lookStrength > 0) {
    return true;
  }
  if (isCropModified(edits.crop)) {
    return true;
  }
  const adj = edits.adjustments;
  return (
    adj.brightness !== 0 ||
    adj.contrast !== 0 ||
    adj.highlights !== 0 ||
    adj.shadows !== 0 ||
    adj.warmth !== 0 ||
    adj.tint !== 0 ||
    adj.color !== 0 ||
    adj.grain !== 0 ||
    adj.fade !== 0 ||
    adj.vignette !== 0
  );
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  hasImage?: boolean;
  contextLabel?: string;
}

export interface AppChatContext {
  view: AppView;
  libraryCount: number;
  cameraActive?: boolean;
  aspectRatio?: AspectRatioKey;
  gridMode?: GridMode;
  exposureEV?: number;
  iso?: number;
  shutterSpeed?: string;
  whiteBalanceK?: number;
  activeSceneLabel?: string;
  activePoseName?: string;
  lastSuggestionPrompt?: string;
  activePhotoLabel?: string;
  activePhotoLook?: string;
  activePhotoModified?: boolean;
  activePhotoAdjustments?: Partial<EditAdjustments>;
}

export interface BestShotScoreBreakdown {
  lighting: number; // 0..100
  angle: number; // 0..100
  composition: number; // 0..100
  sharpness: number; // 0..100
  color: number; // 0..100
}

export interface BestShotCandidateResult {
  id: string;
  label: string;
  overallScore: number;
  scores: BestShotScoreBreakdown;
  strengths: string;
  improvementTip: string;
  suggestedLook: FilmLookId;
  frame: NormalizedFrame;
  angleNote: string;
  lightingNote: string;
  adjustmentsHint?: Partial<EditAdjustments>;
}

export interface BestShotResult {
  winnerId: string;
  winnerLabel: string;
  headline: string;
  whyItWins: string;
  lightingSummary: string;
  angleSummary: string;
  nextShotTip: string;
  suggestedLook: FilmLookId;
  suggestedAdjustments: Partial<EditAdjustments>;
  candidates: BestShotCandidateResult[];
  analyzedAt: number;
}

