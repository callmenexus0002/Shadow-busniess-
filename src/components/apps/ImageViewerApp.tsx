import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  RotateCw,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { OSFileNode } from '../../types/os.ts';
import { resolveFileObjectUrl } from '../../lib/fileStorage.ts';

interface ImageViewerAppProps {
  files: OSFileNode[];
  initialFileId?: string;
  onImportFiles: (list: FileList, parentId: string | null) => Promise<void>;
}

const ImageThumb: React.FC<{ node: OSFileNode; active: boolean; onClick: () => void }> = ({
  node,
  active,
  onClick,
}) => {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let revoke: string | null = null;
    void resolveFileObjectUrl(node).then((res) => {
      if (!alive) {
        if (res.isObjectUrl && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (res.isObjectUrl && res.url) revoke = res.url;
      setUrl(res.url);
    });
    return () => {
      alive = false;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [node.id, node.hasBlob, node.content, node.updatedAt]);

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-16 h-12 rounded-lg overflow-hidden border-2 shrink-0 transition-colors bg-slate-200 dark:bg-slate-800 ${
        active ? 'border-sky-500' : 'border-transparent opacity-70 hover:opacity-100'
      }`}
    >
      {url ? (
        <img src={url} alt={node.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-slate-400">
          <ImageIcon size={14} />
        </div>
      )}
    </button>
  );
};

export const ImageViewerApp: React.FC<ImageViewerAppProps> = ({
  files,
  initialFileId,
  onImportFiles,
}) => {
  const images = useMemo(
    () => files.filter((f) => f.type === 'image' && (Boolean(f.hasBlob) || Boolean(f.content))),
    [files],
  );
  const [selectedId, setSelectedId] = useState<string>(
    initialFileId && images.some((i) => i.id === initialFileId)
      ? initialFileId
      : images[0]?.id || '',
  );
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialFileId && images.some((i) => i.id === initialFileId)) {
      setSelectedId(initialFileId);
    }
  }, [initialFileId, images]);

  const selected = images.find((i) => i.id === selectedId) ?? images[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setResolvedUrl(null);
      setResolveError(null);
      return;
    }
    let alive = true;
    let revoke: string | null = null;
    setResolveError(null);
    void resolveFileObjectUrl(selected).then((res) => {
      if (!alive) {
        if (res.isObjectUrl && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (res.isObjectUrl && res.url) revoke = res.url;
      setResolvedUrl(res.url);
      if (res.error) setResolveError(res.error);
    });
    return () => {
      alive = false;
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [selected?.id, selected?.hasBlob, selected?.content, selected?.updatedAt]);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70">
        <div className="flex items-center gap-2 min-w-0">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void onImportFiles(e.target.files, 'folder-media');
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="min-h-[38px] px-3 rounded-lg bg-sky-600 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-sky-500 shrink-0"
          >
            <Upload size={14} />
            Import
          </button>
          <span className="text-xs font-medium truncate">
            {selected?.name ?? 'No image'}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            aria-label="Zoom out"
            className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <ZoomOut size={15} />
          </button>
          <span className="text-xs font-mono-num w-11 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            aria-label="Zoom in"
            className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            aria-label="Rotate image"
            className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <RotateCw size={15} />
          </button>
        </div>
      </div>

      {/* Main canvas */}
      <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-slate-100 dark:bg-slate-950 os-scroll">
        {selected && resolvedUrl ? (
          <img
            src={resolvedUrl}
            alt={selected.name}
            referrerPolicy="no-referrer"
            onError={() => setResolveError('Unable to decode this image file.')}
            style={{
              transform: `scale(${zoom}) rotate(${rotation}deg)`,
              transition: 'transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
            className="max-h-full max-w-full object-contain rounded-lg shadow-md"
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-slate-400 p-8 text-center">
            <ImageIcon size={40} className="mb-2" />
            <p className="text-sm">{resolveError || 'Import an image to preview it here.'}</p>
          </div>
        )}
      </div>

      {/* Thumbnail filmstrip */}
      {images.length > 0 && (
        <div className="flex items-center gap-2 px-3 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto no-scrollbar">
          {images.map((img) => (
            <ImageThumb
              key={img.id}
              node={img}
              active={img.id === selected?.id}
              onClick={() => {
                setSelectedId(img.id);
                setZoom(1);
                setRotation(0);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
};
