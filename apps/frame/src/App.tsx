import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppChatContext,
  AppView,
  AspectRatioKey,
  BestShotResult,
  CameraManualSettings,
  CustomPreset,
  DEFAULT_ADJUSTMENTS,
  DEFAULT_EDIT_STATE,
  PhotoEditState,
  PhotoRecord,
} from './types/photo';
import { CameraView } from './components/CameraView';
import { DevelopView } from './components/DevelopView';
import { LibraryView } from './components/LibraryView';
import { SupportChat } from './components/SupportChat';
import { FILM_LOOK_MAP } from './data/presets';
import { renderPreviewDataUrl } from './lib/imageEngine';
import {
  deletePhoto,
  loadCopiedEdits,
  loadCustomPresets,
  loadPreferences,
  saveCopiedEdits,
  saveCustomPresets,
  savePhoto,
  savePreferences,
  seedInitialLibraryIfEmpty,
} from './lib/storage';

export default function App() {
  const [view, setView] = useState<AppView>('camera');
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [prefs, setPrefs] = useState(() => loadPreferences());
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(() => loadCustomPresets());
  const [copiedEdits, setCopiedEdits] = useState<PhotoEditState | null>(() => loadCopiedEdits());
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const [chatOpen, setChatOpen] = useState(false);
  const [chatContext, setChatContext] = useState<AppChatContext>({
    view: 'camera',
    libraryCount: 0,
  });
  const snapshotGetterRef = useRef<(() => Promise<string | null>) | null>(null);

  const handleContextChange = useCallback((partial: Partial<AppChatContext>) => {
    setChatContext((prev) => ({
      ...prev,
      ...partial,
    }));
  }, []);

  const registerSnapshotGetter = useCallback(
    (getter: (() => Promise<string | null>) | null) => {
      snapshotGetterRef.current = getter;
    },
    []
  );

  const getCurrentImageSnapshot = useCallback(async () => {
    if (!snapshotGetterRef.current) return null;
    return snapshotGetterRef.current();
  }, []);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2800);
  }, []);

  useEffect(() => {
    let active = true;
    seedInitialLibraryIfEmpty()
      .then((records) => {
        if (!active) return;
        setPhotos(records);
      })
      .catch(() => {
        // Non-blocking: camera still works immediately
      });
    return () => {
      active = false;
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setChatContext((prev) => ({ ...prev, libraryCount: photos.length }));
  }, [photos.length]);

  const handleDismissCameraHint = useCallback(() => {
    setPrefs((prev) => {
      if (prev.hasSeenCameraHint) return prev;
      const next = { ...prev, hasSeenCameraHint: true };
      savePreferences(next);
      return next;
    });
  }, []);

  const handleCapturePhoto = useCallback(
    async (payload: {
      dataUrl: string;
      width: number;
      height: number;
      aspectRatio: AspectRatioKey;
      source: 'camera' | 'sample' | 'import';
      label: string;
      manualSettings: CameraManualSettings;
      initialEdits?: PhotoEditState;
    }) => {
      const id = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const now = Date.now();
      const initialEdits: PhotoEditState = payload.initialEdits
        ? {
            lookId: payload.initialEdits.lookId,
            lookStrength: payload.initialEdits.lookStrength,
            adjustments: { ...payload.initialEdits.adjustments },
            crop: payload.initialEdits.crop ? { ...payload.initialEdits.crop } : undefined,
          }
        : {
            ...DEFAULT_EDIT_STATE,
            adjustments: { ...DEFAULT_EDIT_STATE.adjustments },
          };
      const previewDataUrl = await renderPreviewDataUrl(payload.dataUrl, initialEdits, 540);

      const record: PhotoRecord = {
        id,
        label: payload.label,
        createdAt: now,
        updatedAt: now,
        aspectRatio: payload.aspectRatio,
        width: payload.width,
        height: payload.height,
        originalDataUrl: payload.dataUrl,
        previewDataUrl,
        edits: initialEdits,
        captureMeta: {
          source: payload.source,
          exposureEV: payload.manualSettings.exposureEV,
          iso: payload.manualSettings.iso,
          shutterSpeed: payload.manualSettings.shutterSpeed,
          lookAtCapture: initialEdits.lookId !== 'original' ? initialEdits.lookId : undefined,
          rawFormat: 'JPEG',
        },
      };

      await savePhoto(record);
      setPhotos((prev) => [record, ...prev]);
      setActivePhotoId(record.id);
      setView('develop');
      showNotice(
        payload.initialEdits
          ? `Captured with ${FILM_LOOK_MAP[initialEdits.lookId]?.name} · Original kept`
          : payload.source === 'import'
            ? 'Ready to develop'
            : 'Captured — ready to develop'
      );
    },
    [showNotice]
  );

  const handleImportToLibrary = useCallback(
    async (payload: {
      dataUrl: string;
      width: number;
      height: number;
      aspectRatio: AspectRatioKey;
      label: string;
    }) => {
      const id = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const now = Date.now();
      const previewDataUrl = await renderPreviewDataUrl(payload.dataUrl, DEFAULT_EDIT_STATE, 540);

      const record: PhotoRecord = {
        id,
        label: payload.label,
        createdAt: now,
        updatedAt: now,
        aspectRatio: payload.aspectRatio,
        width: payload.width,
        height: payload.height,
        originalDataUrl: payload.dataUrl,
        previewDataUrl,
        edits: {
          ...DEFAULT_EDIT_STATE,
          adjustments: { ...DEFAULT_EDIT_STATE.adjustments },
        },
        captureMeta: { source: 'import', rawFormat: 'JPEG' },
      };

      await savePhoto(record);
      setPhotos((prev) => [record, ...prev]);
      setActivePhotoId(record.id);
      setView('develop');
      showNotice('Photo imported to local library');
    },
    [showNotice]
  );

  const handleSaveEdits = useCallback(
    async (id: string, edits: PhotoEditState, previewDataUrl: string) => {
      const existing = photos.find((p) => p.id === id);
      if (!existing) return;
      const updated: PhotoRecord = {
        ...existing,
        edits,
        previewDataUrl,
        updatedAt: Date.now(),
      };
      await savePhoto(updated);
      setPhotos((prev) => prev.map((p) => (p.id === id ? updated : p)));
    },
    [photos]
  );

  const handleApplyBestShotToPhoto = useCallback(
    async (photo: PhotoRecord, result: BestShotResult) => {
      const edits: PhotoEditState = {
        lookId: result.suggestedLook,
        lookStrength: FILM_LOOK_MAP[result.suggestedLook]?.defaultStrength ?? 80,
        adjustments: {
          ...DEFAULT_ADJUSTMENTS,
          ...result.suggestedAdjustments,
        },
      };
      const previewDataUrl = await renderPreviewDataUrl(photo.originalDataUrl, edits, 540);
      const updated: PhotoRecord = {
        ...photo,
        edits,
        previewDataUrl,
        updatedAt: Date.now(),
      };
      await savePhoto(updated);
      setPhotos((prev) => prev.map((p) => (p.id === photo.id ? updated : p)));
      setActivePhotoId(photo.id);
      setView('develop');
      showNotice(`Best shot opened with ${FILM_LOOK_MAP[result.suggestedLook]?.name}`);
    },
    [showNotice]
  );

  const handleSaveCustomPreset = useCallback(
    (name: string, edits: PhotoEditState) => {
      const preset: CustomPreset = {
        id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        createdAt: Date.now(),
        lookId: edits.lookId,
        lookStrength: edits.lookStrength,
        adjustments: { ...edits.adjustments },
      };
      setCustomPresets((prev) => {
        const next = [preset, ...prev];
        saveCustomPresets(next);
        return next;
      });
      showNotice(`Saved preset "${name}"`);
    },
    [showNotice]
  );

  const handleDeleteCustomPreset = useCallback(
    (id: string) => {
      setCustomPresets((prev) => {
        const next = prev.filter((p) => p.id !== id);
        saveCustomPresets(next);
        return next;
      });
      showNotice('Removed preset');
    },
    [showNotice]
  );

  const handleCopyEdits = useCallback(
    (edits: PhotoEditState) => {
      const copied: PhotoEditState = {
        lookId: edits.lookId,
        lookStrength: edits.lookStrength,
        adjustments: { ...edits.adjustments },
      };
      saveCopiedEdits(copied);
      setCopiedEdits(copied);
      showNotice('Copied look & adjustments');
    },
    [showNotice]
  );

  const handlePasteEditsToPhoto = useCallback(
    async (photo: PhotoRecord) => {
      if (!copiedEdits) return;
      const nextEdits: PhotoEditState = {
        lookId: copiedEdits.lookId,
        lookStrength: copiedEdits.lookStrength,
        adjustments: { ...copiedEdits.adjustments },
        crop: photo.edits.crop ? { ...photo.edits.crop } : undefined,
      };
      const previewDataUrl = await renderPreviewDataUrl(photo.originalDataUrl, nextEdits, 540);
      const updated: PhotoRecord = {
        ...photo,
        edits: nextEdits,
        previewDataUrl,
        updatedAt: Date.now(),
      };
      await savePhoto(updated);
      setPhotos((prev) => prev.map((p) => (p.id === photo.id ? updated : p)));
      showNotice(`Pasted look onto "${photo.label}"`);
    },
    [copiedEdits, showNotice]
  );

  const handleDuplicatePhoto = useCallback(
    async (photo: PhotoRecord) => {
      const now = Date.now();
      const copy: PhotoRecord = {
        ...photo,
        id: `photo-${now}-${Math.random().toString(36).slice(2, 6)}`,
        label: `${photo.label} Copy`,
        createdAt: now,
        updatedAt: now,
        edits: {
          ...photo.edits,
          adjustments: { ...photo.edits.adjustments },
          crop: photo.edits.crop ? { ...photo.edits.crop } : undefined,
        },
      };
      await savePhoto(copy);
      setPhotos((prev) => [copy, ...prev]);
      showNotice('Created editable copy');
    },
    [showNotice]
  );

  const handleDeletePhoto = useCallback(
    async (id: string) => {
      await deletePhoto(id);
      setPhotos((prev) => prev.filter((p) => p.id !== id));
      if (activePhotoId === id) {
        setActivePhotoId(null);
        setView('library');
      }
      showNotice('Photo removed from local library');
    },
    [activePhotoId, showNotice]
  );

  const activePhoto = activePhotoId
    ? photos.find((p) => p.id === activePhotoId) ?? null
    : photos[0] ?? null;

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden bg-[#070709] text-zinc-100">
      {view === 'camera' && (
        <div key="view-camera" className="animate-view-camera">
          <CameraView
            libraryCount={photos.length}
            latestThumbnail={photos[0]?.previewDataUrl ?? null}
            onCapturePhoto={handleCapturePhoto}
            onOpenLibrary={() => setView('library')}
            onOpenChat={() => setChatOpen(true)}
            onContextChange={handleContextChange}
            registerSnapshotGetter={registerSnapshotGetter}
            onNotice={showNotice}
            hasSeenCameraHint={prefs.hasSeenCameraHint}
            onDismissCameraHint={handleDismissCameraHint}
          />
        </div>
      )}

      {view === 'develop' && activePhoto && (
        <div key={`view-develop-${activePhoto.id}`} className="animate-view-develop">
          <DevelopView
            photo={activePhoto}
            customPresets={customPresets}
            onSaveCustomPreset={handleSaveCustomPreset}
            onDeleteCustomPreset={handleDeleteCustomPreset}
            copiedEdits={copiedEdits}
            onCopyEdits={handleCopyEdits}
            onSaveEdits={handleSaveEdits}
            onBackToCamera={() => setView('camera')}
            onOpenLibrary={() => setView('library')}
            onOpenChat={() => setChatOpen(true)}
            onContextChange={handleContextChange}
            registerSnapshotGetter={registerSnapshotGetter}
            onNotice={showNotice}
          />
        </div>
      )}

      {view === 'develop' && !activePhoto && (
        <div key="view-develop-fallback" className="animate-view-library">
          <LibraryView
            photos={photos}
            copiedEdits={copiedEdits}
            onPasteEditsToPhoto={handlePasteEditsToPhoto}
            onOpenCamera={() => setView('camera')}
            onEditPhoto={(p) => {
              setActivePhotoId(p.id);
              setView('develop');
            }}
            onApplyBestShotToPhoto={handleApplyBestShotToPhoto}
            onImportPhoto={handleImportToLibrary}
            onDuplicatePhoto={handleDuplicatePhoto}
            onDeletePhoto={handleDeletePhoto}
            onOpenChat={() => setChatOpen(true)}
            onContextChange={handleContextChange}
            onNotice={showNotice}
          />
        </div>
      )}

      {view === 'library' && (
        <div key="view-library" className="animate-view-library">
          <LibraryView
            photos={photos}
            copiedEdits={copiedEdits}
            onPasteEditsToPhoto={handlePasteEditsToPhoto}
            onOpenCamera={() => setView('camera')}
            onEditPhoto={(p) => {
              setActivePhotoId(p.id);
              setView('develop');
            }}
            onApplyBestShotToPhoto={handleApplyBestShotToPhoto}
            onImportPhoto={handleImportToLibrary}
            onDuplicatePhoto={handleDuplicatePhoto}
            onDeletePhoto={handleDeletePhoto}
            onOpenChat={() => setChatOpen(true)}
            onContextChange={handleContextChange}
            onNotice={showNotice}
          />
        </div>
      )}

      {/* Persistent Context-Aware Support Chat */}
      <SupportChat
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        appContext={chatContext}
        getCurrentImageSnapshot={getCurrentImageSnapshot}
        onNotice={showNotice}
      />

      {/* Subtle floating glass confirmation notice */}
      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="animate-panel-rise pointer-events-none fixed left-1/2 top-16 z-50 -translate-x-1/2 glass-surface-strong rounded-full px-4 py-2 text-xs font-medium text-white shadow-xl whitespace-nowrap"
        >
          {notice}
        </div>
      )}
    </div>
  );
}
