import React, { useRef, useState } from 'react';
import {
  Award,
  Camera,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  ImagePlus,
  MessageCircle,
  Share2,
  Trash2,
} from 'lucide-react';
import { FILM_LOOK_MAP } from '../data/presets';
import {
  formatCapturedDate,
  importFileToDataUrl,
  renderFullQualityBlob,
  shareImageBlob,
  triggerDownload,
} from '../lib/imageEngine';
import {
  AppChatContext,
  BestShotResult,
  isEditModified,
  PhotoEditState,
  PhotoRecord,
} from '../types/photo';
import { BestShotModal, BestShotPreviewItem } from './BestShotModal';

interface LibraryViewProps {
  photos: PhotoRecord[];
  copiedEdits?: PhotoEditState | null;
  onPasteEditsToPhoto?: (photo: PhotoRecord) => Promise<void>;
  onOpenCamera: () => void;
  onEditPhoto: (photo: PhotoRecord) => void;
  onApplyBestShotToPhoto: (photo: PhotoRecord, result: BestShotResult) => Promise<void>;
  onImportPhoto: (payload: {
    dataUrl: string;
    width: number;
    height: number;
    aspectRatio: PhotoRecord['aspectRatio'];
    label: string;
  }) => Promise<void>;
  onDuplicatePhoto: (photo: PhotoRecord) => Promise<void>;
  onDeletePhoto: (id: string) => Promise<void>;
  onOpenChat: () => void;
  onContextChange?: (partial: Partial<AppChatContext>) => void;
  onNotice: (message: string) => void;
}

type LibraryFilter = 'all' | 'edited' | 'originals';

export const LibraryView: React.FC<LibraryViewProps> = ({
  photos,
  copiedEdits,
  onPasteEditsToPhoto,
  onOpenCamera,
  onEditPhoto,
  onApplyBestShotToPhoto,
  onImportPhoto,
  onDuplicatePhoto,
  onDeletePhoto,
  onOpenChat,
  onContextChange,
  onNotice,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [bestShotOpen, setBestShotOpen] = useState(false);
  const [bestShotLoading, setBestShotLoading] = useState(false);
  const [bestShotError, setBestShotError] = useState<string | null>(null);
  const [bestShotResult, setBestShotResult] = useState<BestShotResult | null>(null);
  const [bestShotItems, setBestShotItems] = useState<BestShotPreviewItem[]>([]);

  React.useEffect(() => {
    onContextChange?.({
      view: 'library',
      libraryCount: photos.length,
    });
  }, [onContextChange, photos.length]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 6) {
        onNotice('Compare up to 6 photos at once.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleRunBestShot = async () => {
    const pool =
      selectMode && selectedIds.length > 0
        ? photos.filter((p) => selectedIds.includes(p.id))
        : filteredPhotos.slice(0, 6);

    if (pool.length === 0) {
      onNotice('Add a photo first to find the best shot.');
      return;
    }

    setBestShotOpen(true);
    setBestShotLoading(true);
    setBestShotError(null);
    setBestShotResult(null);
    setBestShotItems(
      pool.map((p) => ({
        id: p.id,
        label: p.label,
        imageUrl: p.previewDataUrl,
      }))
    );

    try {
      const response = await fetch('/api/best-shot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidates: pool.map((p) => ({
            id: p.id,
            label: p.label,
            imageBase64: p.previewDataUrl,
            mimeType: 'image/jpeg',
          })),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Could not compare these photos right now.');
      }
      setBestShotResult(data as BestShotResult);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to evaluate photos.';
      setBestShotError(msg);
      onNotice(msg);
    } finally {
      setBestShotLoading(false);
    }
  };

  const filteredPhotos = photos.filter((photo) => {
    const edited = isEditModified(photo.edits);
    if (filter === 'edited') return edited;
    if (filter === 'originals') return !edited;
    return true;
  });

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const imported = await importFileToDataUrl(file);
      await onImportPhoto({
        dataUrl: imported.dataUrl,
        width: imported.width,
        height: imported.height,
        aspectRatio: imported.aspectRatio,
        label: file.name.replace(/\.[^.]+$/, '') || 'Imported Photo',
      });
    } catch {
      onNotice('Could not import that image. Try a JPEG or PNG photo.');
    }
  };

  const handleQuickShare = async (photo: PhotoRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(photo.id);
    try {
      const blob = await renderFullQualityBlob(photo.originalDataUrl, photo.edits, 'image/jpeg');
      const name = `${photo.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'frame'}.jpg`;
      const res = await shareImageBlob(blob, name, photo.label);
      if (res === 'shared') onNotice('Shared photo');
      else if (res === 'downloaded') onNotice('Saved full-quality JPEG');
    } catch {
      onNotice('Could not share this photo.');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickSave = async (photo: PhotoRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    setBusyId(photo.id);
    try {
      const blob = await renderFullQualityBlob(photo.originalDataUrl, photo.edits, 'image/jpeg');
      const name = `${photo.label.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'frame'}.jpg`;
      triggerDownload(blob, name);
      onNotice('Saved full-quality JPEG');
    } catch {
      onNotice('Could not download this photo.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-[#070709] text-zinc-100">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={handleImport}
      />

      {/* Sticky 3-Zone Top Bar */}
      <header className="pt-safe sticky top-0 z-30 grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-white/10 bg-[#070709]/85 px-3 pb-3 backdrop-blur-xl sm:gap-4 sm:px-4 lg:px-8">
        <span className="justify-self-start text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
          Frame
        </span>

        <div className="justify-self-center flex items-center gap-0.5 rounded-xl bg-white/8 p-1 sm:gap-1">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'edited', label: 'Edited' },
              { id: 'originals', label: 'Originals' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-all duration-200 whitespace-nowrap shrink-0 sm:px-3 ${
                filter === tab.id
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenCamera}
          className="justify-self-end glass-accent-button flex h-10 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap shrink-0 sm:px-4"
        >
          <Camera className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Camera</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 lg:px-8 lg:py-8">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Local Library</h1>
            <p className="mt-1 text-sm text-zinc-400">
              {photos.length} {photos.length === 1 ? 'photo' : 'photos'} · Stored on this device with untouched originals
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {photos.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSelectMode((s) => !s);
                    setSelectedIds([]);
                  }}
                  className={`glass-button flex min-h-[42px] items-center justify-center rounded-full px-4 text-xs font-medium shrink-0 ${
                    selectMode ? 'border-amber-300/70 text-amber-200' : 'text-zinc-200'
                  }`}
                >
                  {selectMode ? `Done (${selectedIds.length})` : 'Select'}
                </button>
                <button
                  type="button"
                  onClick={handleRunBestShot}
                  disabled={bestShotLoading}
                  className="glass-button flex min-h-[42px] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold text-amber-200 shrink-0"
                >
                  <Award className="h-4 w-4 text-amber-300" />
                  <span>
                    {selectMode && selectedIds.length > 0
                      ? `Best Shot (${selectedIds.length})`
                      : 'Find Best Shot'}
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onOpenChat}
              aria-label="Open Frame Support chat"
              className="glass-button flex h-[42px] w-[42px] items-center justify-center rounded-full text-amber-200 shrink-0"
            >
              <MessageCircle className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="glass-button flex min-h-[42px] items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold text-white shrink-0"
            >
              <ImagePlus className="h-4 w-4 text-amber-300" />
              <span>Import</span>
            </button>
          </div>
        </div>

        {filteredPhotos.length === 0 ? (
          <div className="glass-surface flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
            <h2 className="text-base font-semibold text-white">No photos in this view yet</h2>
            <p className="mt-1.5 max-w-sm text-sm text-zinc-400">
              Take a new shot with Frame or import an existing photo from your device to develop film looks.
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={onOpenCamera}
                className="glass-accent-button flex min-h-[44px] items-center gap-2 rounded-full px-5 text-xs font-semibold"
              >
                <Camera className="h-4 w-4" />
                <span>Open Camera</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="glass-button flex min-h-[44px] items-center gap-2 rounded-full px-5 text-xs font-medium text-white"
              >
                <ImagePlus className="h-4 w-4" />
                <span>Import</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 lg:gap-5">
            {filteredPhotos.map((photo) => {
              const edited = isEditModified(photo.edits);
              const lookName = FILM_LOOK_MAP[photo.edits.lookId]?.name || 'Custom';
              const isBusy = busyId === photo.id;

              const isSelected = selectedIds.includes(photo.id);

              return (
                <article key={photo.id} className="group flex flex-col">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (selectMode) toggleSelect(photo.id);
                      else onEditPhoto(photo);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (selectMode) toggleSelect(photo.id);
                        else onEditPhoto(photo);
                      }
                    }}
                    aria-label={selectMode ? `Select ${photo.label} to compare` : `Edit ${photo.label}`}
                    className={`relative aspect-[3/4] w-full cursor-pointer overflow-hidden rounded-2xl bg-zinc-900 transition-all duration-200 focus-visible:ring-2 focus-visible:ring-amber-300 ${
                      isSelected
                        ? 'ring-2 ring-amber-300 scale-[0.98]'
                        : 'ring-1 ring-white/10 group-hover:ring-white/25'
                    }`}
                  >
                    <img
                      src={photo.previewDataUrl}
                      alt={photo.label}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/65 to-transparent" />
                    {selectMode && (
                      <div
                        className={`absolute left-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full border ${
                          isSelected
                            ? 'border-amber-200 bg-amber-300 text-zinc-950'
                            : 'border-white/60 bg-black/45 text-transparent'
                        }`}
                      >
                        <Check className="h-4 w-4" />
                      </div>
                    )}

                    {/* Quick hover/touch actions */}
                    <div className="absolute right-2 top-2 flex items-center gap-1 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                      {copiedEdits && onPasteEditsToPhoto && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async (e) => {
                            e.stopPropagation();
                            setBusyId(photo.id);
                            try {
                              await onPasteEditsToPhoto(photo);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          aria-label={`Paste copied look onto ${photo.label}`}
                          title="Paste Look"
                          className="glass-button flex h-9 w-9 items-center justify-center rounded-full text-amber-200"
                        >
                          <ClipboardPaste className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => handleQuickShare(photo, e)}
                        aria-label={`Share ${photo.label}`}
                        className="glass-button flex h-9 w-9 items-center justify-center rounded-full text-white"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => handleQuickSave(photo, e)}
                        aria-label={`Save ${photo.label}`}
                        className="glass-button flex h-9 w-9 items-center justify-center rounded-full text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Clean unboxed metadata below image */}
                  <div className="mt-2.5 flex items-start justify-between gap-2 px-0.5">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-medium text-white">{photo.label}</h2>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        <span className={edited ? 'text-amber-300' : 'text-zinc-300'}>
                          {edited ? `Edited · ${lookName}` : 'Original'}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>{formatCapturedDate(photo.createdAt)}</span>
                      </p>
                    </div>

                    <div className="flex items-center shrink-0">
                      <button
                        type="button"
                        onClick={() => onDuplicatePhoto(photo)}
                        aria-label={`Duplicate editable copy of ${photo.label}`}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(photo.id)}
                        aria-label={`Delete ${photo.label}`}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      <footer className="pb-safe border-t border-white/8 px-4 py-5 text-center text-xs text-zinc-500">
        Completely free · No subscriptions, ads, accounts, or cloud storage. All photos remain on your device.
      </footer>

      {/* Delete confirmation modal */}
      {confirmDeleteId && (
        <div
          className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm"
          onClick={() => setConfirmDeleteId(null)}
        >
          <div
            className="animate-panel-rise glass-surface-strong w-full max-w-xs rounded-3xl p-5 text-center"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Delete photo confirmation"
          >
            <h2 className="text-base font-semibold text-white">Remove photo?</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              This removes the photo and its saved edits from your local library. Anything exported to your device stays safe.
            </p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="glass-button flex min-h-[42px] flex-1 items-center justify-center rounded-xl text-xs font-medium text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await onDeletePhoto(id);
                }}
                className="flex min-h-[42px] flex-1 items-center justify-center rounded-xl bg-rose-500/90 text-xs font-semibold text-white hover:bg-rose-500"
              >
                Delete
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
        items={bestShotItems}
        onClose={() => setBestShotOpen(false)}
        primaryActionLabel="Develop Winner + Look"
        onApplyWinner={async (res) => {
          const winnerPhoto = photos.find((p) => p.id === res.winnerId);
          setBestShotOpen(false);
          setSelectMode(false);
          setSelectedIds([]);
          if (winnerPhoto) {
            await onApplyBestShotToPhoto(winnerPhoto, res);
          }
        }}
        secondaryActionLabel="Open Winner Untouched"
        onSecondaryAction={(res) => {
          const winnerPhoto = photos.find((p) => p.id === res.winnerId);
          setBestShotOpen(false);
          setSelectMode(false);
          setSelectedIds([]);
          if (winnerPhoto) onEditPhoto(winnerPhoto);
        }}
      />
    </div>
  );
};
