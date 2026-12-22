import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  HardDriveDownload,
  Pause,
  Play,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import type { DownloadItem, OSFileNode } from '../../types/os.ts';
import { formatFileSize } from '../../lib/deviceDownload.ts';
import { isSafeHttpUrl } from '../../lib/browserHelpers.ts';

type DownloadFilter = 'all' | 'active' | 'completed' | 'failed';

interface DownloadsAppProps {
  downloads: DownloadItem[];
  files: OSFileNode[];
  onStartDownload: (url: string) => void;
  onPauseDownload?: (id: string) => void;
  onResumeDownload?: (id: string) => void;
  onRetryDownload?: (id: string) => void;
  onCancelDownload: (id: string) => void;
  onRemoveDownload: (id: string) => void;
  onOpenFileNode: (node: OSFileNode) => void;
  onSaveToDevice: (item: DownloadItem) => void;
  onOpenFilesApp: () => void;
}

export const DownloadsApp: React.FC<DownloadsAppProps> = ({
  downloads,
  files,
  onStartDownload,
  onPauseDownload,
  onResumeDownload,
  onRetryDownload,
  onCancelDownload,
  onRemoveDownload,
  onOpenFileNode,
  onSaveToDevice,
  onOpenFilesApp,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [filter, setFilter] = useState<DownloadFilter>('all');

  const counts = useMemo(() => {
    const active = downloads.filter((d) => d.status === 'in_progress' || d.status === 'paused').length;
    const completed = downloads.filter((d) => d.status === 'completed').length;
    const failed = downloads.filter((d) => d.status === 'failed' || d.status === 'cancelled').length;
    return { all: downloads.length, active, completed, failed };
  }, [downloads]);

  const filteredDownloads = useMemo(() => {
    if (filter === 'active') {
      return downloads.filter((d) => d.status === 'in_progress' || d.status === 'paused');
    }
    if (filter === 'completed') {
      return downloads.filter((d) => d.status === 'completed');
    }
    if (filter === 'failed') {
      return downloads.filter((d) => d.status === 'failed' || d.status === 'cancelled');
    }
    return downloads;
  }, [downloads, filter]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = urlInput.trim();
    if (!clean) return;
    onStartDownload(clean);
    setUrlInput('');
  };

  return (
    <div className="flex flex-col h-full bg-[#090812] text-slate-100">
      <div className="p-4 border-b border-violet-500/20 bg-[#0f0c1d] space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              Download Manager
            </h2>
            <p className="text-xs text-slate-400">
              Files are saved permanently inside OS Files → Downloads (IndexedDB Blob storage). Pause/Resume appears when the remote server supports HTTP Range requests.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenFilesApp}
            className="min-h-[36px] px-3 rounded-lg border border-violet-500/30 bg-[#17122b] hover:bg-violet-500/15 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 text-slate-100"
          >
            <FolderOpen size={14} className="text-sky-400" />
            Open Files
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://example.com/document.pdf (default 15 MB proxy limit)"
            className="flex-1 min-w-[200px] min-h-[40px] px-3 rounded-xl bg-[#17122b] border border-violet-500/30 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />
          <button
            type="submit"
            disabled={!urlInput.trim()}
            className="min-h-[40px] px-4 rounded-xl bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
          >
            <Download size={14} />
            Download
          </button>
        </form>

        {/* Filter tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'active', label: `Active (${counts.active})` },
              { id: 'completed', label: `Completed (${counts.completed})` },
              { id: 'failed', label: `Failed (${counts.failed})` },
            ] as Array<{ id: DownloadFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition ${
                filter === tab.id
                  ? 'bg-violet-600/30 border border-violet-400/50 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-violet-500/10 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto os-scroll p-4">
        {filteredDownloads.length === 0 ? (
          <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center px-6">
            <Download size={36} className="text-violet-400/60 mb-3" />
            <p className="text-sm font-medium text-white">
              {filter === 'all' ? 'No downloads yet' : `No ${filter} downloads`}
            </p>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              Paste a public PDF, image, document, ZIP, audio, or video URL above — or download directly from SHADOW Browser search results.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredDownloads.map((item) => {
              const linkedNode = item.fileNodeId
                ? files.find((f) => f.id === item.fileNodeId)
                : undefined;
              const pct =
                item.sizeBytes > 0
                  ? Math.min(100, Math.round((item.receivedBytes / item.sizeBytes) * 100))
                  : item.status === 'completed'
                    ? 100
                    : 0;
              const locationLabel =
                item.storageLocationLabel || `Files / Downloads / ${item.filename}`;

              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl border border-violet-500/20 bg-[#110d20] space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-sm font-medium text-white truncate">
                        {item.filename}
                      </div>
                      <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        <span>{item.mimeType || 'file'}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {item.status === 'in_progress' || item.status === 'paused'
                            ? `${formatFileSize(item.receivedBytes)} / ${formatFileSize(item.sizeBytes || item.receivedBytes)}`
                            : formatFileSize(item.sizeBytes || item.receivedBytes)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            item.status === 'completed'
                              ? 'text-emerald-400 font-medium inline-flex items-center gap-1'
                              : item.status === 'failed'
                                ? 'text-rose-400 font-medium'
                                : item.status === 'cancelled'
                                  ? 'text-amber-400'
                                  : item.status === 'paused'
                                    ? 'text-violet-300 font-medium'
                                    : 'text-sky-400'
                          }
                        >
                          {item.status === 'in_progress'
                            ? `Downloading ${pct}%`
                            : item.status === 'paused'
                              ? `Paused (${pct}%)`
                              : item.status === 'completed'
                                ? (
                                    <>
                                      <CheckCircle2 size={12} />
                                      Saved in OS Files
                                    </>
                                  )
                                : item.status === 'cancelled'
                                  ? 'Cancelled'
                                  : 'Failed'}
                        </span>
                      </div>
                      {item.status === 'completed' && (
                        <div className="text-[11px] text-slate-500 truncate">
                          Location: {locationLabel}
                        </div>
                      )}
                      {item.error && (
                        <div className="text-[11px] text-rose-400 pt-0.5">
                          {item.error}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {item.status === 'in_progress' && (
                        <>
                          {item.supportsRange && onPauseDownload && (
                            <button
                              type="button"
                              onClick={() => onPauseDownload(item.id)}
                              className="min-h-[32px] px-2.5 rounded-lg border border-violet-500/35 bg-[#17122b] text-xs text-violet-200 hover:bg-violet-500/20 inline-flex items-center gap-1"
                            >
                              <Pause size={12} />
                              Pause
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onCancelDownload(item.id)}
                            aria-label="Cancel download"
                            className="min-h-[32px] px-2.5 rounded-lg border border-violet-500/25 text-xs text-slate-300 hover:bg-violet-500/15 inline-flex items-center gap-1"
                          >
                            <X size={12} />
                            Cancel
                          </button>
                        </>
                      )}

                      {item.status === 'paused' && (
                        <>
                          {onResumeDownload && (
                            <button
                              type="button"
                              onClick={() => onResumeDownload(item.id)}
                              className="min-h-[32px] px-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium inline-flex items-center gap-1"
                            >
                              <Play size={12} />
                              Resume
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onCancelDownload(item.id)}
                            className="min-h-[32px] px-2.5 rounded-lg border border-violet-500/25 text-xs text-slate-300 hover:bg-violet-500/15 inline-flex items-center gap-1"
                          >
                            <X size={12} />
                            Cancel
                          </button>
                        </>
                      )}

                      {item.status !== 'in_progress' && item.status !== 'paused' && (
                        <>
                          {linkedNode && (
                            <button
                              type="button"
                              onClick={() => onOpenFileNode(linkedNode)}
                              className="min-h-[32px] px-2.5 rounded-lg bg-violet-600/30 border border-violet-400/40 text-xs font-medium text-white hover:bg-violet-600/45"
                            >
                              Open
                            </button>
                          )}
                          {item.status === 'completed' && (
                            <button
                              type="button"
                              onClick={() => onSaveToDevice(item)}
                              title="Export to real phone or computer"
                              className="min-h-[32px] px-2.5 rounded-lg bg-gradient-to-r from-violet-600 to-sky-600 hover:from-violet-500 hover:to-sky-500 text-white text-xs font-medium inline-flex items-center gap-1"
                            >
                              <HardDriveDownload size={12} />
                              Save to Device
                            </button>
                          )}
                          {(item.status === 'failed' || item.status === 'cancelled') && (
                            <>
                              {onRetryDownload && (
                                <button
                                  type="button"
                                  onClick={() => onRetryDownload(item.id)}
                                  className="min-h-[32px] px-2.5 rounded-lg bg-sky-600/25 border border-sky-400/40 text-sky-200 hover:bg-sky-600/40 text-xs font-medium inline-flex items-center gap-1"
                                >
                                  <RotateCw size={12} />
                                  Retry
                                </button>
                              )}
                              {isSafeHttpUrl(item.url) && (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[32px] px-2.5 rounded-lg border border-violet-500/25 text-xs text-slate-300 hover:bg-violet-500/15 inline-flex items-center gap-1"
                                >
                                  External
                                  <ExternalLink size={11} />
                                </a>
                              )}
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveDownload(item.id)}
                            aria-label="Remove download entry"
                            className="min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center text-slate-500 hover:text-rose-400 hover:bg-violet-500/15"
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {(item.status === 'in_progress' || item.status === 'paused') && (
                    <div className="h-1.5 w-full rounded-full bg-violet-950 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-150 ${
                          item.status === 'paused'
                            ? 'bg-violet-400'
                            : 'bg-gradient-to-r from-violet-500 to-sky-400'
                        }`}
                        style={{ width: `${Math.max(5, pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
