import React, { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { OSFileNode } from '../../types/os.ts';
import { AMBIENT_TRACKS } from '../../lib/osData.ts';
import { resolveFileObjectUrl } from '../../lib/fileStorage.ts';

interface MediaPlayerAppProps {
  files?: OSFileNode[];
  initialFileId?: string;
}

export const MediaPlayerApp: React.FC<MediaPlayerAppProps> = ({
  files = [],
  initialFileId,
}) => {
  const [trackIndex, setTrackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(0.45);
  const [muted, setMuted] = useState(false);
  const [localMediaUrl, setLocalMediaUrl] = useState<string | null>(null);
  const [localMediaName, setLocalMediaName] = useState<string | null>(null);
  const [localIsVideo, setLocalIsVideo] = useState(false);
  const [localRevokeUrl, setLocalRevokeUrl] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const oscsRef = useRef<OscillatorNode[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const track = AMBIENT_TRACKS[trackIndex];

  const stopSynth = () => {
    for (const osc of oscsRef.current) {
      try {
        osc.stop();
      } catch {
        // already stopped
      }
    }
    oscsRef.current = [];
  };

  const startSynth = (freq: number) => {
    stopSynth();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const gain = ctx.createGain();
    gain.gain.value = muted ? 0 : volume * 0.14;
    gain.connect(ctx.destination);
    gainRef.current = gain;

    const ratios = [1, 1.5, 2.005];
    oscsRef.current = ratios.map((ratio, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 1 ? 'triangle' : 'sine';
      osc.frequency.value = freq * ratio;
      osc.connect(gain);
      osc.start();
      return osc;
    });
  };

  useEffect(() => {
    if (gainRef.current) {
      gainRef.current.gain.value = muted ? 0 : volume * 0.14;
    }
  }, [volume, muted]);

  useEffect(() => {
    if (!isPlaying || localMediaUrl) return;
    const id = window.setInterval(() => {
      setElapsed((prev) => (prev + 1) % 300);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isPlaying, localMediaUrl]);

  useEffect(() => {
    if (!initialFileId) return;
    const node = files.find(
      (f) => f.id === initialFileId && (f.type === 'audio' || f.type === 'video'),
    );
    if (!node) return;
    let alive = true;
    let createdUrl: string | null = null;
    stopSynth();
    setIsPlaying(false);
    setMediaError(null);
    void resolveFileObjectUrl(node).then((res) => {
      if (!alive) {
        if (res.isObjectUrl && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (!res.url) {
        setMediaError(res.error || 'Could not load this media file from storage.');
        setLocalMediaUrl(null);
        setLocalMediaName(node.name);
        return;
      }
      if (res.isObjectUrl) createdUrl = res.url;
      setLocalMediaUrl(res.url);
      setLocalMediaName(node.name);
      setLocalIsVideo(node.type === 'video' || Boolean(node.mimeType?.startsWith('video/')));
      setLocalRevokeUrl(res.isObjectUrl);
    });
    return () => {
      alive = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [initialFileId, files]);

  useEffect(() => {
    return () => {
      stopSynth();
      if (localMediaUrl && localRevokeUrl) URL.revokeObjectURL(localMediaUrl);
    };
  }, [localMediaUrl, localRevokeUrl]);

  const togglePlay = () => {
    if (localMediaUrl) return;
    if (isPlaying) {
      stopSynth();
      setIsPlaying(false);
    } else {
      startSynth(track.baseFreq);
      setIsPlaying(true);
    }
  };

  const changeTrack = (delta: number) => {
    const next = (trackIndex + delta + AMBIENT_TRACKS.length) % AMBIENT_TRACKS.length;
    setTrackIndex(next);
    setElapsed(0);
    if (isPlaying && !localMediaUrl) {
      startSynth(AMBIENT_TRACKS[next].baseFreq);
    }
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopSynth();
    setIsPlaying(false);
    if (localMediaUrl && localRevokeUrl) URL.revokeObjectURL(localMediaUrl);
    const url = URL.createObjectURL(file);
    setLocalMediaUrl(url);
    setLocalMediaName(file.name);
    setLocalIsVideo(file.type.startsWith('video/'));
    setLocalRevokeUrl(true);
    e.target.value = '';
  };

  const mins = Math.floor(elapsed / 60);
  const secs = String(elapsed % 60).padStart(2, '0');

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-100 p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="text-xs text-slate-400">
          {localMediaUrl ? 'Local File Playback' : 'Ambient Focus Synthesizer'}
        </div>
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*"
            className="hidden"
            onChange={handleFilePick}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[38px] px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Upload size={14} />
            Open Media
          </button>
        </div>
      </div>

      {mediaError && (
        <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {mediaError}
        </div>
      )}

      {localMediaUrl ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-4">
          {localIsVideo ? (
            <video
              src={localMediaUrl}
              controls
              className="max-h-[300px] w-full rounded-xl bg-black"
            />
          ) : (
            <div className="w-full max-w-md p-6 rounded-2xl bg-slate-900 border border-slate-800 text-center">
              <div className="text-base font-semibold truncate mb-4">
                {localMediaName}
              </div>
              <audio src={localMediaUrl} controls className="w-full" />
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if (localRevokeUrl) URL.revokeObjectURL(localMediaUrl);
              setLocalMediaUrl(null);
              setLocalMediaName(null);
              setLocalRevokeUrl(false);
            }}
            className="text-xs text-sky-400 hover:underline"
          >
            Return to ambient audio
          </button>
        </div>
      ) : (
        <div className="flex-1 flex flex-col justify-between">
          <div className="flex-1 flex flex-col items-center justify-center text-center py-4">
            <div className="flex items-end gap-1.5 h-16 mb-6" aria-hidden="true">
              {[0.4, 0.75, 1, 0.6, 0.85, 0.5, 0.7].map((h, i) => (
                <div
                  key={i}
                  className={`w-2 rounded-full bg-sky-500/80 transition-transform duration-300 ${
                    isPlaying ? 'opacity-100' : 'opacity-30'
                  }`}
                  style={{
                    height: `${Math.round(h * 100)}%`,
                    transform: isPlaying
                      ? `scaleY(${0.65 + ((elapsed + i) % 3) * 0.2})`
                      : 'scaleY(0.35)',
                  }}
                />
              ))}
            </div>
            <h3 className="font-display text-xl font-semibold">
              {track.title}
            </h3>
            <p className="text-xs text-slate-400 mt-1">{track.artist}</p>
            <div className="text-xs font-mono-num text-slate-500 mt-3">
              {mins}:{secs} · Continuous Loop
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-center gap-5">
              <button
                type="button"
                onClick={() => changeTrack(-1)}
                aria-label="Previous track"
                className="min-w-[44px] min-h-[44px] rounded-full bg-slate-900 hover:bg-slate-800 flex items-center justify-center"
              >
                <SkipBack size={18} />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-14 h-14 rounded-full bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center shadow-lg"
              >
                {isPlaying ? <Pause size={22} /> : <Play size={22} className="ml-0.5" />}
              </button>
              <button
                type="button"
                onClick={() => changeTrack(1)}
                aria-label="Next track"
                className="min-w-[44px] min-h-[44px] rounded-full bg-slate-900 hover:bg-slate-800 flex items-center justify-center"
              >
                <SkipForward size={18} />
              </button>
            </div>

            <div className="flex items-center gap-3 max-w-xs mx-auto">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="text-slate-400 hover:text-white"
              >
                {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  setMuted(false);
                  setVolume(Number(e.target.value));
                }}
                aria-label="Volume"
                className="flex-1 accent-sky-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-800">
              {AMBIENT_TRACKS.map((t, idx) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTrackIndex(idx);
                    setElapsed(0);
                    startSynth(t.baseFreq);
                    setIsPlaying(true);
                  }}
                  className={`px-3 py-2 rounded-lg text-left text-xs transition-colors ${
                    idx === trackIndex
                      ? 'bg-slate-800 text-white font-medium'
                      : 'text-slate-400 hover:bg-slate-900'
                  }`}
                >
                  {t.title}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
