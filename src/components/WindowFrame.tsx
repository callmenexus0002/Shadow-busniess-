import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Columns2,
  Grid2x2,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  PanelRight,
  X,
} from 'lucide-react';
import type {
  DeviceMode,
  WindowRestoreBounds,
  WindowSnapEdge,
  WindowState,
} from '../types/os.ts';
import {
  clampBoundsToViewport,
  computeResizedBounds,
  computeSnapBounds,
  DEFAULT_TASKBAR_HEIGHT,
  detectSnapZone,
  type ResizeDirection,
} from '../lib/windowGeometry.ts';
import { AppIcon } from './AppIcon.tsx';

interface WindowFrameProps {
  win: WindowState;
  deviceMode: DeviceMode;
  isFocused: boolean;
  openCount: number;
  taskbarHeight?: number;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onSnap: (edge: WindowSnapEdge) => void;
  onMoveResize: (
    patch: Partial<
      Pick<
        WindowState,
        'x' | 'y' | 'width' | 'height' | 'snapEdge' | 'isMaximized' | 'restoreBounds'
      >
    >,
  ) => void;
  onOpenSwitcher: () => void;
  children: React.ReactNode;
}

const RESIZE_HANDLES: Array<{ dir: ResizeDirection; className: string }> = [
  { dir: 'n', className: 'top-0 left-3 right-3 h-1.5 cursor-ns-resize' },
  { dir: 's', className: 'bottom-0 left-3 right-3 h-1.5 cursor-ns-resize' },
  { dir: 'w', className: 'left-0 top-3 bottom-3 w-1.5 cursor-ew-resize' },
  { dir: 'e', className: 'right-0 top-3 bottom-3 w-1.5 cursor-ew-resize' },
  { dir: 'nw', className: 'top-0 left-0 w-3.5 h-3.5 cursor-nwse-resize' },
  { dir: 'ne', className: 'top-0 right-0 w-3.5 h-3.5 cursor-nesw-resize' },
  { dir: 'sw', className: 'bottom-0 left-0 w-3.5 h-3.5 cursor-nesw-resize' },
  { dir: 'se', className: 'bottom-0 right-0 w-3.5 h-3.5 cursor-nwse-resize' },
];

const SNAP_MENU_OPTIONS: Array<{ zone: Exclude<WindowSnapEdge, null>; label: string }> = [
  { zone: 'left', label: 'Left half' },
  { zone: 'right', label: 'Right half' },
  { zone: 'top_left', label: 'Top-left' },
  { zone: 'top_right', label: 'Top-right' },
  { zone: 'bottom_left', label: 'Bottom-left' },
  { zone: 'bottom_right', label: 'Bottom-right' },
  { zone: 'maximize', label: 'Maximize' },
];

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('button, a, input, select, textarea, [data-no-drag="true"]'),
  );
}

export const WindowFrame: React.FC<WindowFrameProps> = ({
  win,
  deviceMode,
  isFocused,
  openCount,
  taskbarHeight = DEFAULT_TASKBAR_HEIGHT,
  onFocus,
  onClose,
  onMinimize,
  onToggleMaximize,
  onSnap,
  onMoveResize,
  onOpenSwitcher,
  children,
}) => {
  const [snapPreview, setSnapPreview] = useState<WindowSnapEdge>(null);
  const [snapMenuOpen, setSnapMenuOpen] = useState(false);

  const dragState = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    restoreBounds: WindowRestoreBounds | null;
    wasSnappedOrMax: boolean;
    hasDetached: boolean;
    mode: 'drag' | 'resize';
    resizeDir?: ResizeDirection;
  } | null>(null);

  useEffect(() => {
    if (!snapMenuOpen) return;
    const onDocDown = () => setSnapMenuOpen(false);
    window.addEventListener('pointerdown', onDocDown);
    return () => window.removeEventListener('pointerdown', onDocDown);
  }, [snapMenuOpen]);

  if (win.isMinimized) return null;

  // Mobile: full-screen window with touch-friendly Back + Switcher header
  if (deviceMode === 'mobile') {
    return (
      <section
        aria-label={win.title}
        style={{ zIndex: win.zIndex }}
        className="fixed inset-0 flex flex-col bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 animate-window-in pt-safe pb-safe"
      >
        <header className="h-[52px] px-2 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-md shrink-0">
          <button
            type="button"
            onClick={onMinimize}
            aria-label="Back to home"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <AppIcon appId={win.appId} size="sm" />
            <h1 className="text-sm font-semibold truncate">{win.title}</h1>
          </div>
          <div className="flex items-center shrink-0">
            {openCount > 1 && (
              <button
                type="button"
                onClick={onOpenSwitcher}
                aria-label="Switch apps"
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <Layers size={18} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${win.title}`}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-500 hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <X size={20} />
            </button>
          </div>
        </header>
        <div className="flex-1 min-h-0 overflow-hidden">{children}</div>
      </section>
    );
  }

  const startPointer = (
    e: React.PointerEvent,
    mode: 'drag' | 'resize',
    resizeDir?: ResizeDirection,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (mode === 'drag' && isInteractiveElement(e.target)) return;
    e.preventDefault();
    onFocus();
    setSnapMenuOpen(false);
    const el = e.currentTarget as HTMLElement;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // safe fallback on synthetic pointer events
    }

    const wasSnappedOrMax = win.isMaximized || Boolean(win.snapEdge);
    const currentEffectiveBounds = wasSnappedOrMax
      ? computeSnapBounds(
          win.isMaximized ? 'maximize' : win.snapEdge || 'maximize',
          window.innerWidth,
          window.innerHeight,
          taskbarHeight,
        )
      : { x: win.x, y: win.y, width: win.width, height: win.height };

    dragState.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: currentEffectiveBounds.x,
      origY: currentEffectiveBounds.y,
      origW: currentEffectiveBounds.width,
      origH: currentEffectiveBounds.height,
      restoreBounds: win.restoreBounds ?? (wasSnappedOrMax ? { x: win.x, y: win.y, width: win.width, height: win.height } : null),
      wasSnappedOrMax,
      hasDetached: !wasSnappedOrMax,
      mode,
      resizeDir,
    };
  };

  const movePointer = (e: React.PointerEvent) => {
    const d = dragState.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (d.mode === 'drag') {
      // If starting from maximized/snapped, drag downward/sideways > 8px restores window under pointer
      if (!d.hasDetached) {
        if (Math.hypot(dx, dy) < 8) return;
        const target = d.restoreBounds ?? {
          x: Math.max(24, Math.round(e.clientX - 360)),
          y: 24,
          width: Math.min(820, Math.max(420, vw - 120)),
          height: Math.min(560, Math.max(320, vh - taskbarHeight - 80)),
        };
        const pointerRatioX = Math.max(0.15, Math.min(0.85, (e.clientX - d.origX) / Math.max(1, d.origW)));
        const nextX = Math.round(e.clientX - target.width * pointerRatioX);
        const nextY = Math.max(0, Math.round(e.clientY - 20));
        d.origX = nextX;
        d.origY = nextY;
        d.origW = target.width;
        d.origH = target.height;
        d.startX = e.clientX;
        d.startY = e.clientY;
        d.hasDetached = true;
        onMoveResize({
          ...clampBoundsToViewport(
            { x: nextX, y: nextY, width: target.width, height: target.height },
            vw,
            vh,
            taskbarHeight,
          ),
          snapEdge: null,
          isMaximized: false,
          restoreBounds: null,
        });
      } else {
        const clamped = clampBoundsToViewport(
          {
            x: d.origX + dx,
            y: d.origY + dy,
            width: d.origW,
            height: d.origH,
          },
          vw,
          vh,
          taskbarHeight,
        );
        onMoveResize({
          x: clamped.x,
          y: clamped.y,
          snapEdge: null,
          isMaximized: false,
        });
      }

      if (deviceMode === 'desktop') {
        setSnapPreview(detectSnapZone(e.clientX, e.clientY, vw, vh, taskbarHeight));
      } else {
        setSnapPreview(null);
      }
    } else if (d.resizeDir) {
      const next = computeResizedBounds(
        { x: d.origX, y: d.origY, width: d.origW, height: d.origH },
        d.resizeDir,
        dx,
        dy,
        vw,
        vh,
        taskbarHeight,
      );
      onMoveResize({
        ...next,
        snapEdge: null,
        isMaximized: false,
        restoreBounds: null,
      });
    }
  };

  const endPointer = (e: React.PointerEvent) => {
    const d = dragState.current;
    if (!d || d.pointerId !== e.pointerId) return;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // already released
    }

    if (d.mode === 'drag' && deviceMode === 'desktop' && d.hasDetached) {
      const zone = detectSnapZone(
        e.clientX,
        e.clientY,
        window.innerWidth,
        window.innerHeight,
        taskbarHeight,
      );
      if (zone) {
        onSnap(zone);
      }
    }

    setSnapPreview(null);
    dragState.current = null;
  };

  const cancelPointer = () => {
    setSnapPreview(null);
    dragState.current = null;
  };

  const activeSnap: WindowSnapEdge = win.isMaximized ? 'maximize' : win.snapEdge ?? null;
  const isSnappedOrMax = Boolean(activeSnap);
  const frameBounds = activeSnap
    ? computeSnapBounds(activeSnap, window.innerWidth, window.innerHeight, taskbarHeight)
    : clampBoundsToViewport(
        { x: win.x, y: win.y, width: win.width, height: win.height },
        window.innerWidth,
        window.innerHeight,
        taskbarHeight,
      );

  const previewBounds = snapPreview
    ? computeSnapBounds(snapPreview, window.innerWidth, window.innerHeight, taskbarHeight)
    : null;

  return (
    <>
      {previewBounds && (
        <div
          aria-hidden="true"
          style={{
            top: previewBounds.y + 4,
            left: previewBounds.x + 4,
            width: Math.max(0, previewBounds.width - 8),
            height: Math.max(0, previewBounds.height - 8),
            zIndex: win.zIndex - 1,
          }}
          className="fixed rounded-2xl border-2 border-sky-400/90 bg-sky-400/20 backdrop-blur-sm pointer-events-none transition-all duration-150"
        />
      )}

      <section
        aria-label={win.title}
        style={{
          top: frameBounds.y,
          left: frameBounds.x,
          width: frameBounds.width,
          height: frameBounds.height,
          zIndex: win.zIndex,
        }}
        onPointerDown={onFocus}
        className={`fixed flex flex-col overflow-hidden animate-window-in border bg-white dark:bg-slate-950 ${
          isSnappedOrMax ? 'rounded-none' : 'rounded-2xl'
        } ${
          isFocused
            ? 'border-slate-400/80 dark:border-slate-600/90 shadow-2xl shadow-black/40'
            : 'border-slate-300/60 dark:border-slate-800/90 shadow-lg shadow-black/20'
        }`}
      >
        <header
          onPointerDown={(e) => startPointer(e, 'drag')}
          onPointerMove={movePointer}
          onPointerUp={endPointer}
          onPointerCancel={cancelPointer}
          onDoubleClick={(e) => {
            if (isInteractiveElement(e.target)) return;
            onToggleMaximize();
          }}
          className="h-11 px-3 flex items-center justify-between gap-2 select-none touch-none border-b border-slate-200 dark:border-slate-800 bg-slate-100/95 dark:bg-slate-900/95 shrink-0 cursor-move"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AppIcon appId={win.appId} size="sm" />
            <span className="text-xs font-semibold truncate text-slate-800 dark:text-slate-100">
              {win.title}
            </span>
          </div>

          <div
            data-no-drag="true"
            className="flex items-center gap-0.5 shrink-0 relative"
          >
            {deviceMode === 'desktop' && (
              <>
                <button
                  type="button"
                  onClick={() => setSnapMenuOpen((v) => !v)}
                  aria-label="Snap layout"
                  title="Snap layout (or drag to any edge/corner)"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <Grid2x2 size={13} />
                </button>
                {snapMenuOpen && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute right-0 top-10 w-44 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl p-1.5 z-[999] grid grid-cols-1 gap-0.5"
                  >
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Snap Layout
                    </div>
                    <div className="grid grid-cols-2 gap-1 px-1 pb-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSnap('left');
                          setSnapMenuOpen(false);
                        }}
                        className="px-2 py-1.5 rounded-lg text-[11px] flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <PanelLeft size={12} /> Left
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onSnap('right');
                          setSnapMenuOpen(false);
                        }}
                        className="px-2 py-1.5 rounded-lg text-[11px] flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <PanelRight size={12} /> Right
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1 px-1">
                      {SNAP_MENU_OPTIONS.filter(
                        (o) => o.zone !== 'left' && o.zone !== 'right' && o.zone !== 'maximize',
                      ).map((opt) => (
                        <button
                          key={opt.zone}
                          type="button"
                          onClick={() => {
                            onSnap(opt.zone);
                            setSnapMenuOpen(false);
                          }}
                          className="px-2 py-1.5 rounded-lg text-[11px] text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSnap(activeSnap === 'maximize' ? null : 'maximize');
                        setSnapMenuOpen(false);
                      }}
                      className="mt-1 px-2 py-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-sky-500/20"
                    >
                      <Columns2 size={12} />
                      {activeSnap === 'maximize' ? 'Restore size' : 'Maximize'}
                    </button>
                  </div>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize window"
              title="Minimize (Alt+M)"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              onClick={onToggleMaximize}
              aria-label={isSnappedOrMax ? 'Restore window' : 'Maximize window'}
              title={isSnappedOrMax ? 'Restore (Alt+Down)' : 'Maximize (Alt+Up)'}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              {isSnappedOrMax ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${win.title}`}
              title="Close (Alt+F4)"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-white hover:bg-rose-600 transition-colors"
            >
              <X size={14} />
            </button>
          </div>
        </header>

        <div className="flex-1 min-h-0 overflow-hidden relative">{children}</div>

        {!isSnappedOrMax &&
          RESIZE_HANDLES.map((h) => (
            <div
              key={h.dir}
              onPointerDown={(e) => startPointer(e, 'resize', h.dir)}
              onPointerMove={movePointer}
              onPointerUp={endPointer}
              onPointerCancel={cancelPointer}
              aria-hidden="true"
              className={`absolute touch-none z-20 ${h.className}`}
            />
          ))}
      </section>
    </>
  );
};
