import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  Scissors,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CustomWallpaperConfig, OSFileNode } from '../../types/os.ts';
import {
  idbLoadWallpaperBlob,
  idbUpsertFile,
} from '../../lib/idb.ts';
import {
  getFileBlob,
  saveImportedBlob,
  WALLPAPERS_FOLDER_ID,
} from '../../lib/fileStorage.ts';
import {
  attemptBrowserClipExport,
  clampTrimWindow,
  formatDurationSec,
  MAX_WALLPAPER_DURATION_SEC,
  probeVideoFile,
  validateWallpaperFile,
} from '../../lib/wallpaperVideo.ts';

interface CustomWallpaperManagerProps {
  current: CustomWallpaperConfig | null | undefined;
  files?: OSFileNode[];
  ownerId?: string | null;
  onFileRegistered?: (node: OSFileNode) => void;
  onApply: (config: CustomWallpaperConfig | null) => void;
}

export const CustomWallpaperManager: React.FC<CustomWallpaperManagerProps> = ({
  current,
  files = [],
  ownerId,
  onFileRegistered,
  onApply,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);

  const [busy, setBusy] = useState(false);
  const [saveProgress, setSaveProgress] = useState<number | null>(null);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmUnset, setConfirmUnset] = useState(false);

  // Pending draft selection (preview & trim before applying)
  const [draftFile, setDraftFile] = useState<Blob | null>(null);
  const [draftExistingFileId, setDraftExistingFileId] = useState<string | null>(null);
  const [draftUrl, setDraftUrl] = useState<string | null>(null);
  const [draftKind, setDraftKind] = useState<'image' | 'video'>('image');
  const [draftName, setDraftName] = useState('');
  const [draftMime, setDraftMime] = useState('');
  const [draftDuration, setDraftDuration] = useState(0);
  const [draftPoster, setDraftPoster] = useState<string | undefined>(undefined);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);

  const [fit, setFit] = useState<'cover' | 'contain' | 'center'>(current?.fit ?? 'cover');
  const [muted, setMuted] = useState(current?.muted ?? true);
  const [loop, setLoop] = useState(current?.loop ?? true);
  const [perfMode, setPerfMode] = useState<'auto' | 'always' | 'static_mobile'>(
    current?.performanceMode ?? 'auto',
  );

  // Media already stored inside unified OS Files that can be reused as wallpaper without duplication
  const existingMediaFiles = useMemo(
    () =>
      files.filter(
        (f) => (f.type === 'image' || f.type === 'video') && Boolean(f.hasBlob),
      ),
    [files],
  );

  useEffect(() => {
    if (!draftFile && current) {
      setFit(current.fit);
      setMuted(current.muted);
      setLoop(current.loop);
      setPerfMode(current.performanceMode);
    }
  }, [current, draftFile]);

  // Always revoke temporary preview ObjectURL on change/unmount
  useEffect(() => {
    return () => {
      if (draftUrl) URL.revokeObjectURL(draftUrl);
    };
  }, [draftUrl]);

  // Loop preview video inside selected trim window
  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid || draftKind !== 'video' || !draftUrl) return;
    const onTimeUpdate = () => {
      if (trimEnd > trimStart && vid.currentTime >= trimEnd) {
        vid.currentTime = trimStart;
        void vid.play().catch(() => {});
      }
    };
    vid.addEventListener('timeupdate', onTimeUpdate);
    return () => vid.removeEventListener('timeupdate', onTimeUpdate);
  }, [draftKind, draftUrl, trimStart, trimEnd]);

  const ensureWallpapersFolder = async () => {
    if (files.some((f) => f.id === WALLPAPERS_FOLDER_ID)) return;
    const now = new Date().toISOString();
    const folder: OSFileNode = {
      id: WALLPAPERS_FOLDER_ID,
      parentId: null,
      name: 'Wallpapers',
      type: 'folder',
      sizeBytes: 0,
      createdAt: now,
      updatedAt: now,
      storageLocation: 'builtin',
    };
    await idbUpsertFile(folder);
    onFileRegistered?.(folder);
  };

  const clearDraft = () => {
    if (draftUrl) URL.revokeObjectURL(draftUrl);
    setDraftFile(null);
    setDraftExistingFileId(null);
    setDraftUrl(null);
    setDraftName('');
    setDraftMime('');
    setDraftDuration(0);
    setDraftPoster(undefined);
    setTrimStart(0);
    setTrimEnd(0);
    setExportProgress(null);
    setSaveProgress(null);
  };

  const loadBlobIntoDraft = async (
    blob: Blob,
    name: string,
    mime: string,
    kind: 'image' | 'video',
    existingFileId: string | null = null,
  ) => {
    clearDraft();
    const objectUrl = URL.createObjectURL(blob);
    if (kind === 'image') {
      setDraftFile(blob);
      setDraftExistingFileId(existingFileId);
      setDraftUrl(objectUrl);
      setDraftKind('image');
      setDraftName(name);
      setDraftMime(mime || 'image/jpeg');
      setDraftDuration(0);
      return;
    }

    setBusy(true);
    try {
      const probe = await probeVideoFile(blob);
      const initialWin = clampTrimWindow(0, probe.durationSec, probe.durationSec);
      setDraftFile(blob);
      setDraftExistingFileId(existingFileId);
      setDraftUrl(objectUrl);
      setDraftKind('video');
      setDraftName(name);
      setDraftMime(mime || 'video/mp4');
      setDraftDuration(probe.durationSec);
      setDraftPoster(probe.posterDataUrl);
      setTrimStart(initialWin.startSec);
      setTrimEnd(initialWin.endSec);

      if (probe.durationSec > MAX_WALLPAPER_DURATION_SEC) {
        setNotice(
          `This video is ${formatDurationSec(probe.durationSec)} long. Select a segment up to ${formatDurationSec(MAX_WALLPAPER_DURATION_SEC)} (3:00). Your original video stays preserved in Files.`,
        );
      }
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      setError(err instanceof Error ? err.message : 'Could not inspect video file.');
    } finally {
      setBusy(false);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setNotice(null);
    const check = validateWallpaperFile(file);
    if (!check.ok || !check.kind) {
      setError(check.error || 'Unsupported wallpaper file.');
      return;
    }
    await loadBlobIntoDraft(file, file.name, file.type, check.kind, null);
  };

  const handleSelectExistingFile = async (node: OSFileNode) => {
    setError(null);
    setNotice(null);
    const blob = await getFileBlob(node.id);
    if (!blob) {
      setError('Could not load binary content for that file from IndexedDB.');
      return;
    }
    const kind = node.type === 'video' ? 'video' : 'image';
    await loadBlobIntoDraft(blob, node.name, node.mimeType || blob.type, kind, node.id);
  };

  const handleApplyDraft = async (attemptPhysicalTrim = false) => {
    if (!draftFile) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await ensureWallpapersFolder();

      // 1. Always preserve the original file in unified OS Files storage BEFORE any trim export!
      let originalFileId = draftExistingFileId;
      let activeFileId = draftExistingFileId;
      let activeChecksum: string | undefined;
      let blobToUse = draftFile;
      let mimeToUse = draftMime;
      let storedDuration = draftDuration;
      let finalTrimStart = trimStart;
      let finalTrimEnd = trimEnd;

      if (!originalFileId) {
        setSaveProgress(10);
        const savedOrig = await saveImportedBlob({
          blob: draftFile,
          filename: draftName,
          mimeType: draftMime,
          parentId: WALLPAPERS_FOLDER_ID,
          ownerId: ownerId ?? null,
          onProgress: (pct) => setSaveProgress(pct),
        });
        originalFileId = savedOrig.node.id;
        activeFileId = savedOrig.node.id;
        activeChecksum = savedOrig.node.checksumSha256;
        onFileRegistered?.(savedOrig.node);
        setSaveProgress(null);
      }

      if (draftKind === 'video') {
        const win = clampTrimWindow(trimStart, trimEnd, draftDuration);
        finalTrimStart = win.startSec;
        finalTrimEnd = win.endSec;

        if (attemptPhysicalTrim && draftDuration > win.durationSec + 0.5) {
          setExportProgress(0);
          try {
            const trimmed = await attemptBrowserClipExport(
              draftFile,
              win.startSec,
              win.endSec,
              (pct) => setExportProgress(pct),
            );
            if (trimmed) {
              const clipName = `trimmed-${draftName.replace(/\.[^.]+$/, '')}.webm`;
              const savedClip = await saveImportedBlob({
                blob: trimmed,
                filename: clipName,
                mimeType: trimmed.type || 'video/webm',
                parentId: WALLPAPERS_FOLDER_ID,
                ownerId: ownerId ?? null,
              });
              activeFileId = savedClip.node.id;
              activeChecksum = savedClip.node.checksumSha256;
              blobToUse = trimmed;
              mimeToUse = trimmed.type || 'video/webm';
              storedDuration = win.durationSec;
              finalTrimStart = 0;
              finalTrimEnd = win.durationSec;
              onFileRegistered?.(savedClip.node);
              setNotice('Trimmed clip saved as a separate file. Original video is preserved in Files → Wallpapers.');
            } else {
              setNotice(
                'Direct clip export is unavailable in this browser. Applied non-destructive segment loop while keeping your original video safely in Files → Wallpapers.',
              );
            }
          } catch {
            // NEVER delete or discard the original video on trim failure!
            setNotice(
              'Video clip processing failed. Your original video is preserved in Files → Wallpapers and used with segment playback.',
            );
          } finally {
            setExportProgress(null);
          }
        }
      }

      const nextConfig: CustomWallpaperConfig = {
        id: activeFileId!,
        fileId: activeFileId!,
        originalFileId: originalFileId!,
        checksumSha256: activeChecksum,
        kind: draftKind,
        name: draftName,
        mimeType: mimeToUse,
        sizeBytes: blobToUse.size,
        fit,
        muted,
        loop,
        trimStartSec: finalTrimStart,
        trimEndSec: finalTrimEnd,
        durationSec: storedDuration,
        performanceMode: perfMode,
        posterDataUrl: draftPoster,
        updatedAt: new Date().toISOString(),
      };
      onApply(nextConfig);
      clearDraft();
      if (!notice) {
        setNotice('Wallpaper saved permanently to Files → Wallpapers and applied.');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to save wallpaper. Check available browser storage.',
      );
    } finally {
      setBusy(false);
      setExportProgress(null);
      setSaveProgress(null);
    }
  };

  const handleOpenExistingTrimmer = async () => {
    if (!current || current.kind !== 'video') return;
    setBusy(true);
    setError(null);
    try {
      const targetId = current.originalFileId || current.fileId || current.id;
      let blob = await getFileBlob(targetId);
      if (!blob) {
        const legacy = await idbLoadWallpaperBlob(current.id);
        blob = legacy?.blob ?? null;
      }
      if (!blob) {
        setError('Saved video file could not be found in IndexedDB.');
        return;
      }
      clearDraft();
      const url = URL.createObjectURL(blob);
      setDraftFile(blob);
      setDraftExistingFileId(targetId);
      setDraftUrl(url);
      setDraftKind('video');
      setDraftName(current.name);
      setDraftMime(current.mimeType);
      setDraftDuration(current.durationSec);
      setDraftPoster(current.posterDataUrl);
      const win = clampTrimWindow(current.trimStartSec, current.trimEndSec, current.durationSec);
      setTrimStart(win.startSec);
      setTrimEnd(win.endSec);
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateLiveSetting = (patch: Partial<CustomWallpaperConfig>) => {
    if (!current) return;
    onApply({ ...current, ...patch, updatedAt: new Date().toISOString() });
  };

  const handleConfirmUnsetWallpaper = () => {
    // CRITICAL DATA LOSS PREVENTION: Unselecting wallpaper NEVER deletes the original file from Files!
    clearDraft();
    setConfirmUnset(false);
    onApply(null);
    setNotice('Switched back to built-in wallpaper. Your original imported file remains safe in Files → Wallpapers.');
  };

  const trimWindow = clampTrimWindow(trimStart, trimEnd, draftDuration);
  const fitClass =
    fit === 'contain' ? 'object-contain' : fit === 'center' ? 'object-none' : 'object-cover';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">Custom Image & Video Wallpaper</h4>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Stored permanently in unified IndexedDB storage (also visible in Files → Wallpapers). Supports 4K images (JPEG/PNG/WebP) and MP4/WebM videos (max 3:00 playback).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
            className="hidden"
            onChange={handleFilePick}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="min-h-[38px] px-3 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            {current ? 'Import new media' : 'Upload wallpaper'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
          {notice}
        </div>
      )}

      {/* Active Custom Wallpaper Controls */}
      {current && !draftFile && (
        <div className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {current.kind === 'video' ? (
                <Film size={15} className="text-sky-500 shrink-0" />
              ) : (
                <ImageIcon size={15} className="text-emerald-500 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{current.name}</div>
                <div className="text-[11px] text-slate-500">
                  {(current.sizeBytes / (1024 * 1024)).toFixed(2)} MB
                  {current.kind === 'video'
                    ? ` · Segment ${formatDurationSec(current.trimStartSec)}–${formatDurationSec(current.trimEndSec)}`
                    : ' · Static image'}
                  {current.fileId ? ' · Linked in Files' : ''}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {current.kind === 'video' && (
                <button
                  type="button"
                  onClick={() => void handleOpenExistingTrimmer()}
                  className="min-h-[32px] px-2.5 rounded-md border border-slate-300 dark:border-slate-700 text-[11px] font-medium inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Scissors size={12} />
                  Adjust trim
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmUnset(true)}
                className="min-h-[32px] px-2.5 rounded-md border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-medium inline-flex items-center gap-1 hover:bg-rose-500/10"
              >
                <Trash2 size={12} />
                Unselect
              </button>
            </div>
          </div>

          {confirmUnset && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
              <span>Unselect this wallpaper? Your original file will remain safe inside Files → Wallpapers.</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmUnset(false)}
                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmUnsetWallpaper}
                  className="px-2.5 py-1 rounded bg-amber-600 text-white font-medium"
                >
                  Unselect wallpaper
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">Fit:</span>
              <select
                value={current.fit}
                onChange={(e) =>
                  handleUpdateLiveSetting({ fit: e.target.value as CustomWallpaperConfig['fit'] })
                }
                className="min-h-[32px] px-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              >
                <option value="cover">Fill (Cover)</option>
                <option value="contain">Fit (Contain)</option>
                <option value="center">Center</option>
              </select>
            </label>

            {current.kind === 'video' && (
              <>
                <button
                  type="button"
                  onClick={() => handleUpdateLiveSetting({ muted: !current.muted })}
                  className="min-h-[32px] px-2.5 rounded border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
                >
                  {current.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                  {current.muted ? 'Muted' : 'Audio on'}
                </button>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={current.loop}
                    onChange={(e) => handleUpdateLiveSetting({ loop: e.target.checked })}
                    className="accent-sky-500"
                  />
                  Loop
                </label>
                <label className="flex items-center gap-1.5">
                  <span className="text-slate-500">Playback:</span>
                  <select
                    value={current.performanceMode}
                    onChange={(e) =>
                      handleUpdateLiveSetting({
                        performanceMode: e.target.value as CustomWallpaperConfig['performanceMode'],
                      })
                    }
                    className="min-h-[32px] px-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
                  >
                    <option value="auto">Auto (pause when hidden)</option>
                    <option value="static_mobile">Static frame on mobile</option>
                    <option value="always">Always play video</option>
                  </select>
                </label>
              </>
            )}
          </div>
        </div>
      )}

      {/* Pick from already-imported OS Files */}
      {!draftFile && existingMediaFiles.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">
            Reuse media already saved in Files:
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto os-scroll">
            {existingMediaFiles.slice(0, 12).map((node) => (
              <button
                key={node.id}
                type="button"
                disabled={busy}
                onClick={() => void handleSelectExistingFile(node)}
                className={`px-2.5 py-1 rounded-md border text-[11px] inline-flex items-center gap-1.5 max-w-[210px] truncate ${
                  current?.fileId === node.id || current?.id === node.id
                    ? 'border-sky-500 bg-sky-500/10 text-sky-600 dark:text-sky-300'
                    : 'border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {node.type === 'video' ? <Film size={11} /> : <ImageIcon size={11} />}
                <span className="truncate">{node.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Draft Preview & Video Trimmer */}
      {draftFile && draftUrl && (
        <div className="space-y-3 rounded-lg border border-sky-500/40 bg-white dark:bg-slate-950 p-3">
          <div className="relative h-44 w-full overflow-hidden rounded-lg bg-slate-900">
            {draftKind === 'image' ? (
              <img src={draftUrl} alt="Wallpaper preview" className={`w-full h-full ${fitClass}`} />
            ) : (
              <video
                ref={previewVideoRef}
                src={draftUrl}
                muted={muted}
                loop={loop}
                autoPlay
                playsInline
                controls
                className={`w-full h-full ${fitClass}`}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium truncate max-w-[260px]">{draftName}</span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={fit}
                onChange={(e) => setFit(e.target.value as CustomWallpaperConfig['fit'])}
                className="min-h-[32px] px-2 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"
              >
                <option value="cover">Fill (Cover)</option>
                <option value="contain">Fit (Contain)</option>
                <option value="center">Center</option>
              </select>
              {draftKind === 'video' && (
                <>
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    className="min-h-[32px] px-2.5 rounded border border-slate-300 dark:border-slate-700 inline-flex items-center gap-1"
                  >
                    {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                    {muted ? 'Muted' : 'Sound'}
                  </button>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={loop}
                      onChange={(e) => setLoop(e.target.checked)}
                      className="accent-sky-500"
                    />
                    Loop
                  </label>
                </>
              )}
            </div>
          </div>

          {draftKind === 'video' && draftDuration > 0 && (
            <div className="space-y-2 rounded-lg bg-slate-100 dark:bg-slate-900 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold inline-flex items-center gap-1.5">
                  <Scissors size={13} className="text-sky-500" />
                  Video Timeline Trimmer (Max 3:00)
                </span>
                <span className="tabular-nums text-slate-500">
                  Selected: <strong>{formatDurationSec(trimWindow.durationSec)}</strong> / {formatDurationSec(draftDuration)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="flex justify-between text-[11px] text-slate-500">
                    <span>Start time</span>
                    <span className="tabular-nums">{formatDurationSec(trimWindow.startSec)}</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, draftDuration - 1)}
                    step={0.5}
                    value={trimWindow.startSec}
                    onChange={(e) => {
                      const nextStart = Number(e.target.value);
                      const nextWin = clampTrimWindow(nextStart, trimEnd, draftDuration);
                      setTrimStart(nextWin.startSec);
                      setTrimEnd(nextWin.endSec);
                      if (previewVideoRef.current) previewVideoRef.current.currentTime = nextWin.startSec;
                    }}
                    className="w-full accent-sky-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="flex justify-between text-[11px] text-slate-500">
                    <span>End time</span>
                    <span className="tabular-nums">{formatDurationSec(trimWindow.endSec)}</span>
                  </span>
                  <input
                    type="range"
                    min={Math.min(draftDuration, trimWindow.startSec + 1)}
                    max={Math.min(draftDuration, trimWindow.startSec + MAX_WALLPAPER_DURATION_SEC)}
                    step={0.5}
                    value={trimWindow.endSec}
                    onChange={(e) => {
                      const nextEnd = Number(e.target.value);
                      const nextWin = clampTrimWindow(trimStart, nextEnd, draftDuration);
                      setTrimEnd(nextWin.endSec);
                    }}
                    className="w-full accent-sky-500"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (previewVideoRef.current) {
                      previewVideoRef.current.currentTime = trimWindow.startSec;
                      void previewVideoRef.current.play().catch(() => {});
                    }
                  }}
                  className="text-[11px] font-medium text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:underline"
                >
                  <Play size={12} />
                  Preview selected segment
                </button>
                <span className="text-[11px] text-slate-500">
                  Original video stays intact in Files → Wallpapers.
                </span>
              </div>
            </div>
          )}

          {saveProgress !== null && (
            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>Saving media to permanent IndexedDB storage...</span>
                <span>{saveProgress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${saveProgress}%` }} />
              </div>
            </div>
          )}

          {exportProgress !== null && (
            <div className="space-y-1 text-xs">
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>Exporting trimmed WebM clip...</span>
                <span>{exportProgress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-sky-500 transition-all"
                  style={{ width: `${exportProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={clearDraft}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
            >
              Cancel
            </button>
            {draftKind === 'video' && draftDuration > trimWindow.durationSec + 0.5 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyDraft(true)}
                className="min-h-[36px] px-3 rounded-lg border border-sky-500 text-sky-600 dark:text-sky-400 text-xs font-medium hover:bg-sky-500/10"
              >
                Trim & Export Clip
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleApplyDraft(false)}
              className="min-h-[36px] px-4 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              {busy && <Loader2 size={13} className="animate-spin" />}
              Apply wallpaper
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
