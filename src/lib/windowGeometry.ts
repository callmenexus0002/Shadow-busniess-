import type {
  AppId,
  DesktopIconPosition,
  TaskbarPrefs,
  WindowState,
  WorkspaceSnapshot,
} from '../types/os.ts';

export type SnapZone =
  | 'left'
  | 'right'
  | 'top_left'
  | 'top_right'
  | 'bottom_left'
  | 'bottom_right'
  | 'maximize'
  | null;

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_WINDOW_WIDTH = 320;
export const MIN_WINDOW_HEIGHT = 240;
export const DEFAULT_TASKBAR_HEIGHT = 52;
export const WORKSPACE_SCHEMA_VERSION = 2;

const SNAP_EDGE_PX = 18;
const SNAP_CORNER_PX = 96;

/**
 * Determines which of the 8 Windows-style snap zones the pointer is currently hovering.
 * Corners take priority over edges so quarter snapping feels deliberate and predictable.
 */
export function detectSnapZone(
  clientX: number,
  clientY: number,
  viewportW: number,
  viewportH: number,
  taskbarH = DEFAULT_TASKBAR_HEIGHT,
): SnapZone {
  const usableH = Math.max(200, viewportH - taskbarH);
  const nearLeft = clientX <= SNAP_EDGE_PX;
  const nearRight = clientX >= viewportW - SNAP_EDGE_PX;
  const nearTop = clientY <= SNAP_EDGE_PX;
  const nearBottom = clientY >= usableH - SNAP_EDGE_PX;

  const inTopZone = clientY <= SNAP_CORNER_PX;
  const inBottomZone = clientY >= usableH - SNAP_CORNER_PX;
  const inLeftZone = clientX <= SNAP_CORNER_PX;
  const inRightZone = clientX >= viewportW - SNAP_CORNER_PX;

  if ((nearLeft && inTopZone) || (nearTop && inLeftZone)) return 'top_left';
  if ((nearRight && inTopZone) || (nearTop && inRightZone)) return 'top_right';
  if ((nearLeft && inBottomZone) || (nearBottom && inLeftZone)) return 'bottom_left';
  if ((nearRight && inBottomZone) || (nearBottom && inRightZone)) return 'bottom_right';
  if (nearTop) return 'maximize';
  if (nearLeft) return 'left';
  if (nearRight) return 'right';
  return null;
}

/**
 * Computes exact pixel bounds for a given snap zone within the available desktop area.
 */
export function computeSnapBounds(
  zone: Exclude<SnapZone, null>,
  viewportW: number,
  viewportH: number,
  taskbarH = DEFAULT_TASKBAR_HEIGHT,
): WindowBounds {
  const usableH = Math.max(MIN_WINDOW_HEIGHT, viewportH - taskbarH);
  const halfW = Math.floor(viewportW / 2);
  const halfH = Math.floor(usableH / 2);

  switch (zone) {
    case 'maximize':
      return { x: 0, y: 0, width: viewportW, height: usableH };
    case 'left':
      return { x: 0, y: 0, width: halfW, height: usableH };
    case 'right':
      return { x: halfW, y: 0, width: viewportW - halfW, height: usableH };
    case 'top_left':
      return { x: 0, y: 0, width: halfW, height: halfH };
    case 'top_right':
      return { x: halfW, y: 0, width: viewportW - halfW, height: halfH };
    case 'bottom_left':
      return { x: 0, y: halfH, width: halfW, height: usableH - halfH };
    case 'bottom_right':
      return {
        x: halfW,
        y: halfH,
        width: viewportW - halfW,
        height: usableH - halfH,
      };
  }
}

/**
 * Applies a resize delta from any of the 8 handles (N, S, E, W, NW, NE, SW, SE)
 * while enforcing minimum dimensions and keeping the title bar accessible.
 */
export function computeResizedBounds(
  origin: WindowBounds,
  dir: ResizeDirection,
  dx: number,
  dy: number,
  viewportW: number,
  viewportH: number,
  taskbarH = DEFAULT_TASKBAR_HEIGHT,
): WindowBounds {
  const usableH = Math.max(MIN_WINDOW_HEIGHT, viewportH - taskbarH);
  let { x, y, width, height } = origin;

  if (dir.includes('e')) {
    width = Math.max(MIN_WINDOW_WIDTH, Math.min(viewportW - x, origin.width + dx));
  }
  if (dir.includes('s')) {
    height = Math.max(MIN_WINDOW_HEIGHT, Math.min(usableH - y, origin.height + dy));
  }
  if (dir.includes('w')) {
    const rawW = origin.width - dx;
    const maxW = origin.x + origin.width;
    width = Math.max(MIN_WINDOW_WIDTH, Math.min(maxW, rawW));
    x = Math.max(0, origin.x + (origin.width - width));
  }
  if (dir.includes('n')) {
    const rawH = origin.height - dy;
    const maxH = origin.y + origin.height;
    height = Math.max(MIN_WINDOW_HEIGHT, Math.min(maxH, rawH));
    y = Math.max(0, origin.y + (origin.height - height));
  }

  return clampBoundsToViewport({ x, y, width, height }, viewportW, viewportH, taskbarH);
}

/**
 * Ensures a floating window never becomes permanently inaccessible outside the viewport
 * after a resize, screen rotation, or restored session from a larger monitor.
 */
export function clampBoundsToViewport(
  bounds: WindowBounds,
  viewportW: number,
  viewportH: number,
  taskbarH = DEFAULT_TASKBAR_HEIGHT,
): WindowBounds {
  const safeVW = Math.max(MIN_WINDOW_WIDTH, viewportW);
  const safeUH = Math.max(MIN_WINDOW_HEIGHT, viewportH - taskbarH);
  const width = Math.max(MIN_WINDOW_WIDTH, Math.min(safeVW, Math.round(bounds.width)));
  const height = Math.max(MIN_WINDOW_HEIGHT, Math.min(safeUH, Math.round(bounds.height)));

  const minVisibleX = Math.min(120, Math.floor(width / 2));
  const x = Math.round(
    Math.max(-(width - minVisibleX), Math.min(safeVW - minVisibleX, bounds.x)),
  );
  const y = Math.round(Math.max(0, Math.min(Math.max(0, safeUH - 44), bounds.y)));

  return { x, y, width, height };
}

/**
 * Validates and normalizes an incoming SnapZone value from storage or keyboard commands.
 */
export function normalizeSnapZone(raw: unknown): SnapZone {
  const allowed: Array<Exclude<SnapZone, null>> = [
    'left',
    'right',
    'top_left',
    'top_right',
    'bottom_left',
    'bottom_right',
    'maximize',
  ];
  if (raw === 'top') return 'maximize'; // v1 migration compatibility
  return allowed.includes(raw as Exclude<SnapZone, null>)
    ? (raw as Exclude<SnapZone, null>)
    : null;
}

const VALID_APP_IDS = new Set<AppId>([
  'files',
  'editor',
  'calculator',
  'browser',
  'images',
  'media',
  'settings',
  'terminal',
  'store',
  'lisa',
  'search',
  'notes',
  'clock',
  'palette',
  'downloads',
  'business',
]);

export const DEFAULT_TASKBAR_PREFS: TaskbarPrefs = {
  autoHide: false,
  compact: false,
  showClock: true,
  pinnedApps: ['files', 'editor', 'browser', 'business', 'calculator', 'terminal', 'settings'],
};

/**
 * Validates, migrates, and recovers a persisted WorkspaceSnapshot from IndexedDB or cloud.
 * Never throws on malformed data — safely strips corrupted entries while preserving valid state.
 */
export function sanitizeWorkspaceSnapshot(
  raw: unknown,
  viewportW = 1280,
  viewportH = 800,
): WorkspaceSnapshot {
  const fallback: WorkspaceSnapshot = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    version: 0,
    updatedAt: new Date(0).toISOString(),
    windows: [],
    activeWindowId: null,
    desktopIconPositions: {},
    taskbarPrefs: DEFAULT_TASKBAR_PREFS,
  };

  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;

  const rawWindows = Array.isArray(obj['windows']) ? obj['windows'] : [];
  const seenIds = new Set<string>();
  const seenApps = new Set<string>();
  const windows: WindowState[] = [];

  for (const item of rawWindows) {
    if (!item || typeof item !== 'object') continue;
    const w = item as Record<string, unknown>;
    const appId = String(w['appId'] ?? '') as AppId;
    if (!VALID_APP_IDS.has(appId) || seenApps.has(appId)) continue;
    const id = typeof w['id'] === 'string' && w['id'].trim() ? w['id'].trim().slice(0, 120) : `win-${appId}-restored`;
    if (seenIds.has(id)) continue;

    const clamped = clampBoundsToViewport(
      {
        x: Number.isFinite(Number(w['x'])) ? Number(w['x']) : 80,
        y: Number.isFinite(Number(w['y'])) ? Number(w['y']) : 48,
        width: Number.isFinite(Number(w['width'])) ? Number(w['width']) : 760,
        height: Number.isFinite(Number(w['height'])) ? Number(w['height']) : 520,
      },
      viewportW,
      viewportH,
    );

    const rawRestore = w['restoreBounds'];
    const restoreBounds =
      rawRestore && typeof rawRestore === 'object'
        ? clampBoundsToViewport(
            {
              x: Number((rawRestore as Record<string, unknown>)['x'] ?? clamped.x),
              y: Number((rawRestore as Record<string, unknown>)['y'] ?? clamped.y),
              width: Number((rawRestore as Record<string, unknown>)['width'] ?? clamped.width),
              height: Number((rawRestore as Record<string, unknown>)['height'] ?? clamped.height),
            },
            viewportW,
            viewportH,
          )
        : null;

    const snapEdge = normalizeSnapZone(w['snapEdge']);
    seenIds.add(id);
    seenApps.add(appId);
    windows.push({
      id,
      appId,
      title: typeof w['title'] === 'string' && w['title'].trim() ? w['title'].slice(0, 100) : appId,
      x: clamped.x,
      y: clamped.y,
      width: clamped.width,
      height: clamped.height,
      zIndex: Math.max(1, Math.min(10000, Math.round(Number(w['zIndex'] ?? 10)))),
      isMinimized: Boolean(w['isMinimized']),
      isMaximized: Boolean(w['isMaximized']) || snapEdge === 'maximize',
      snapEdge,
      restoreBounds,
    });
  }

  // Normalize active window id
  const rawActive = typeof obj['activeWindowId'] === 'string' ? obj['activeWindowId'] : null;
  const activeWindowId =
    rawActive && windows.some((w) => w.id === rawActive && !w.isMinimized)
      ? rawActive
      : windows.find((w) => !w.isMinimized)?.id ?? null;

  // Sanitize desktop icon positions
  const desktopIconPositions: Record<string, DesktopIconPosition> = {};
  if (obj['desktopIconPositions'] && typeof obj['desktopIconPositions'] === 'object') {
    for (const [k, v] of Object.entries(obj['desktopIconPositions'] as Record<string, unknown>)) {
      if (!VALID_APP_IDS.has(k as AppId) || !v || typeof v !== 'object') continue;
      const pos = v as Record<string, unknown>;
      const px = Number(pos['x']);
      const py = Number(pos['y']);
      if (Number.isFinite(px) && Number.isFinite(py)) {
        desktopIconPositions[k] = {
          x: Math.max(0, Math.min(viewportW - 88, Math.round(px))),
          y: Math.max(0, Math.min(viewportH - 120, Math.round(py))),
        };
      }
    }
  }

  // Sanitize taskbar preferences
  const rawPrefs =
    obj['taskbarPrefs'] && typeof obj['taskbarPrefs'] === 'object'
      ? (obj['taskbarPrefs'] as Record<string, unknown>)
      : {};
  const pinnedRaw = Array.isArray(rawPrefs['pinnedApps']) ? rawPrefs['pinnedApps'] : DEFAULT_TASKBAR_PREFS.pinnedApps;
  const pinnedApps = pinnedRaw
    .map((id) => String(id) as AppId)
    .filter((id) => VALID_APP_IDS.has(id))
    .slice(0, 12);

  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    version: Math.max(0, Math.floor(Number(obj['version'] ?? 0) || 0)),
    updatedAt:
      typeof obj['updatedAt'] === 'string' && !Number.isNaN(Date.parse(obj['updatedAt']))
        ? obj['updatedAt']
        : new Date().toISOString(),
    windows,
    activeWindowId,
    desktopIconPositions,
    taskbarPrefs: {
      autoHide: Boolean(rawPrefs['autoHide']),
      compact: Boolean(rawPrefs['compact']),
      showClock: rawPrefs['showClock'] !== false,
      pinnedApps: pinnedApps.length > 0 ? pinnedApps : DEFAULT_TASKBAR_PREFS.pinnedApps,
    },
    lisaSideOpen: Boolean(obj['lisaSideOpen']),
  };
}

/**
 * Compares local and server workspace snapshots for optimistic conflict detection.
 */
export function detectWorkspaceConflict(
  localVersion: number,
  serverVersion: number,
  localUpdatedAt: string,
  serverUpdatedAt: string,
): boolean {
  if (serverVersion > localVersion && localVersion > 0) return true;
  if (serverVersion === localVersion && serverVersion > 0) {
    const lTime = Date.parse(localUpdatedAt) || 0;
    const sTime = Date.parse(serverUpdatedAt) || 0;
    return sTime > lTime + 2000;
  }
  return false;
}
