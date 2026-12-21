import { SAMPLE_SCENES } from '../data/presets';
import { CustomPreset, DEFAULT_EDIT_STATE, PhotoEditState, PhotoRecord } from '../types/photo';
import { loadImage, renderPreviewDataUrl } from './imageEngine';

const DB_NAME = 'framed_studio_db';
const DB_VERSION = 1;
const STORE_NAME = 'photos';
const PREF_KEY = 'framed_studio_prefs_v1';
const PRESETS_KEY = 'frame_custom_presets_v1';
const COPIED_EDITS_KEY = 'frame_copied_edits_v1';

export interface AppPreferences {
  hasSeenWelcomeHint: boolean;
  hasSeenCameraHint: boolean;
}

export function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (!raw) return { hasSeenWelcomeHint: false, hasSeenCameraHint: false };
    const parsed = JSON.parse(raw);
    return {
      hasSeenWelcomeHint: Boolean(parsed.hasSeenWelcomeHint),
      hasSeenCameraHint: Boolean(parsed.hasSeenCameraHint),
    };
  } catch {
    return { hasSeenWelcomeHint: false, hasSeenCameraHint: false };
  }
}

export function savePreferences(prefs: AppPreferences): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota issues for small UI prefs
  }
}

export function loadCustomPresets(): CustomPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.adjustments
    );
  } catch {
    return [];
  }
}

export function saveCustomPresets(presets: CustomPreset[]): void {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets.slice(0, 24)));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadCopiedEdits(): PhotoEditState | null {
  try {
    const raw = localStorage.getItem(COPIED_EDITS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.lookId && parsed.adjustments) {
      return parsed as PhotoEditState;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCopiedEdits(edits: PhotoEditState): void {
  try {
    // Only copy look + tone adjustments, never another photo's crop coordinates
    localStorage.setItem(
      COPIED_EDITS_KEY,
      JSON.stringify({
        lookId: edits.lookId,
        lookStrength: edits.lookStrength,
        adjustments: { ...edits.adjustments },
      })
    );
  } catch {
    // Ignore storage quota issues
  }
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open local photo library.'));
  });
}

export async function getAllPhotos(): Promise<PhotoRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const list = (req.result as PhotoRecord[]) ?? [];
      list.sort((a, b) => b.createdAt - a.createdAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to read photos.'));
  });
}

export async function savePhoto(record: PhotoRecord): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save photo.'));
  });
}

export async function deletePhoto(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to delete photo.'));
  });
}

/**
 * Seeds the local library with two editable starter frames only on a brand-new
 * empty library so beginners can explore Develop Studio immediately.
 */
export async function seedInitialLibraryIfEmpty(): Promise<PhotoRecord[]> {
  const existing = await getAllPhotos();
  if (existing.length > 0) return existing;

  const seeds = SAMPLE_SCENES.slice(0, 3);
  const created: PhotoRecord[] = [];
  const now = Date.now();

  for (let i = 0; i < seeds.length; i++) {
    const scene = seeds[i];
    try {
      const img = await loadImage(scene.imageUrl);
      const canvas = document.createElement('canvas');
      const maxDim = 1200;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const originalDataUrl = canvas.toDataURL('image/jpeg', 0.9);

      const edits =
        i === 0
          ? {
              ...DEFAULT_EDIT_STATE,
              lookId: scene.defaultLook,
              lookStrength: 85,
            }
          : {
              ...DEFAULT_EDIT_STATE,
              adjustments: { ...DEFAULT_EDIT_STATE.adjustments },
            };

      const previewDataUrl = await renderPreviewDataUrl(originalDataUrl, edits, 480);

      const record: PhotoRecord = {
        id: `sample-${scene.id}`,
        label: scene.label,
        createdAt: now - (i + 1) * 3600_000,
        updatedAt: now - (i + 1) * 3600_000,
        aspectRatio: scene.defaultAspect,
        width: canvas.width,
        height: canvas.height,
        originalDataUrl,
        previewDataUrl,
        edits,
        isSample: true,
        captureMeta: {
          source: 'sample',
          rawFormat: 'JPEG',
        },
      };

      await savePhoto(record);
      created.push(record);
    } catch {
      // Skip individual seed if image fails to load
    }
  }

  return created.length > 0 ? created : existing;
}
