export const MAX_WALLPAPER_DURATION_SEC = 180; // 3 minutes max
export const MAX_WALLPAPER_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB (supports 4K images)
export const MAX_WALLPAPER_VIDEO_BYTES = 180 * 1024 * 1024; // 180 MB

export const SUPPORTED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
export const SUPPORTED_VIDEO_MIMES = ['video/mp4', 'video/webm'];

export function formatDurationSec(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export interface TrimWindow {
  startSec: number;
  endSec: number;
  durationSec: number;
}

/**
 * Pure, deterministic trim window validator enforcing:
 * - 0 <= startSec < endSec <= totalDurationSec
 * - (endSec - startSec) <= MAX_WALLPAPER_DURATION_SEC (180 seconds)
 */
export function clampTrimWindow(
  rawStart: number,
  rawEnd: number,
  totalDurationSec: number,
): TrimWindow {
  const total = Math.max(0, Number.isFinite(totalDurationSec) ? totalDurationSec : 0);
  if (total <= 0) {
    return { startSec: 0, endSec: 0, durationSec: 0 };
  }
  const start = Math.min(Math.max(0, Number.isFinite(rawStart) ? rawStart : 0), Math.max(0, total - 1));
  const maxAllowedEnd = Math.min(total, start + MAX_WALLPAPER_DURATION_SEC);
  const candidateEnd = Number.isFinite(rawEnd) ? rawEnd : maxAllowedEnd;
  const end = Math.max(Math.min(start + 1, total), Math.min(candidateEnd, maxAllowedEnd));
  return {
    startSec: Number(start.toFixed(1)),
    endSec: Number(end.toFixed(1)),
    durationSec: Number((end - start).toFixed(1)),
  };
}

export function validateWallpaperFile(file: File): {
  ok: boolean;
  kind?: 'image' | 'video';
  error?: string;
} {
  const lower = file.name.toLowerCase();
  const isImage =
    SUPPORTED_IMAGE_MIMES.includes(file.type) || /\.(jpe?g|png|webp)$/i.test(lower);
  const isVideo =
    SUPPORTED_VIDEO_MIMES.includes(file.type) || /\.(mp4|webm)$/i.test(lower);

  if (!isImage && !isVideo) {
    return {
      ok: false,
      error: 'Unsupported format. Use JPEG, PNG, WebP (up to 4K) or MP4/WebM video.',
    };
  }
  if (isImage && file.size > MAX_WALLPAPER_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Image exceeds 25 MB limit. Compress or pick a smaller file.',
    };
  }
  if (isVideo && file.size > MAX_WALLPAPER_VIDEO_BYTES) {
    return {
      ok: false,
      error: 'Video exceeds 180 MB browser storage limit. Trim or compress the clip first.',
    };
  }
  return { ok: true, kind: isImage ? 'image' : 'video' };
}

/**
 * Extracts video duration and a compact static poster frame (used for mobile fallback / reduced motion).
 */
export function probeVideoFile(
  file: Blob,
): Promise<{ durationSec: number; posterDataUrl?: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.src = url;

    const cleanup = () => {
      video.src = '';
      URL.revokeObjectURL(url);
    };

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out reading video metadata. Check that the codec is MP4 (H.264) or WebM.'));
    }, 10_000);

    video.onloadedmetadata = () => {
      const durationSec = Number.isFinite(video.duration) ? video.duration : 0;
      const seekTarget = Math.min(0.25, Math.max(0, durationSec / 4));
      video.currentTime = seekTarget;
      video.onseeked = () => {
        clearTimeout(timeout);
        let posterDataUrl: string | undefined;
        try {
          const canvas = document.createElement('canvas');
          const scale = Math.min(1, 640 / Math.max(1, video.videoWidth || 640));
          canvas.width = Math.max(1, Math.round((video.videoWidth || 640) * scale));
          canvas.height = Math.max(1, Math.round((video.videoHeight || 360) * scale));
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            posterDataUrl = canvas.toDataURL('image/jpeg', 0.72);
          }
        } catch {
          posterDataUrl = undefined;
        }
        cleanup();
        resolve({ durationSec, posterDataUrl });
      };
    };

    video.onerror = () => {
      clearTimeout(timeout);
      cleanup();
      reject(new Error('Browser could not decode this video file. Use standard MP4 or WebM.'));
    };
  });
}

/**
 * Optional browser-native video segment re-export using captureStream + MediaRecorder.
 * Returns null gracefully on browsers without captureStream/MediaRecorder support so
 * non-destructive [trimStartSec, trimEndSec] loop playback always works seamlessly.
 */
export async function attemptBrowserClipExport(
  sourceBlob: Blob,
  startSec: number,
  endSec: number,
  onProgress?: (pct: number) => void,
): Promise<Blob | null> {
  if (
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLVideoElement === 'undefined'
  ) {
    return null;
  }
  const win = clampTrimWindow(startSec, endSec, endSec);
  const clipLengthSec = win.endSec - win.startSec;
  if (clipLengthSec <= 0 || clipLengthSec > MAX_WALLPAPER_DURATION_SEC) return null;

  const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : MediaRecorder.isTypeSupported('video/webm')
      ? 'video/webm'
      : '';
  if (!preferredMime) return null;

  const url = URL.createObjectURL(sourceBlob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  const captureFn = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream;
  if (typeof captureFn !== 'function') {
    URL.revokeObjectURL(url);
    return null;
  }

  return new Promise<Blob | null>((resolve) => {
    let finished = false;
    const chunks: BlobPart[] = [];

    const finish = (result: Blob | null) => {
      if (finished) return;
      finished = true;
      video.pause();
      video.src = '';
      URL.revokeObjectURL(url);
      resolve(result);
    };

    video.onloadedmetadata = () => {
      video.currentTime = win.startSec;
      video.onseeked = () => {
        try {
          const stream = captureFn.call(video);
          const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
          recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0) chunks.push(ev.data);
          };
          recorder.onstop = () => {
            finish(chunks.length ? new Blob(chunks, { type: preferredMime }) : null);
          };
          recorder.onerror = () => finish(null);

          recorder.start(250);
          void video.play().catch(() => {
            recorder.stop();
          });

          const tick = () => {
            if (finished) return;
            const elapsed = Math.max(0, video.currentTime - win.startSec);
            onProgress?.(Math.min(100, Math.round((elapsed / clipLengthSec) * 100)));
            if (video.currentTime >= win.endSec || video.ended) {
              recorder.stop();
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        } catch {
          finish(null);
        }
      };
    };

    video.onerror = () => finish(null);
  });
}
