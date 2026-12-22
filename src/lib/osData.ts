import type {
  AppDefinition,
  OSFileNode,
  OSSettings,
  WallpaperDefinition,
} from '../types/os.ts';

export const LISA_AVATAR_SRC =
  '/src/assets/images/avatar_lisa_mark_1797771184145.jpg';

export const WALLPAPERS: WallpaperDefinition[] = [
  {
    id: 'obsidian_peaks',
    name: 'Obsidian Peaks',
    themeHint: 'dark',
    src: '/src/assets/images/wallpaper_obsidian_peaks_1797771183815.jpg',
    fallbackGradient:
      'radial-gradient(circle at 30% 25%, #1e293b 0%, #0b0f14 55%, #06090d 100%)',
  },
  {
    id: 'carbon_wave',
    name: 'Anodized Carbon',
    themeHint: 'dark',
    src: '/src/assets/images/wallpaper_carbon_wave_1797771182783.jpg',
    fallbackGradient:
      'linear-gradient(135deg, #11161d 0%, #1c2430 48%, #0a0d12 100%)',
  },
  {
    id: 'light_horizon',
    name: 'Nordic Horizon',
    themeHint: 'light',
    src: '/src/assets/images/wallpaper_light_horizon_1797771183476.jpg',
    fallbackGradient:
      'linear-gradient(160deg, #f4f6f8 0%, #dfe5ec 52%, #cdd6e0 100%)',
  },
];

export const DEFAULT_SETTINGS: OSSettings = {
  theme: 'dark',
  wallpaperId: 'obsidian_peaks',
  accentColor: 'sky',
  fontScale: 'normal',
  reducedMotion: false,
  lisaLanguage: 'auto',
  lisaModel: 'helium',
  installedApps: ['notes', 'clock', 'palette'],
};

export const APP_CATALOG: AppDefinition[] = [
  {
    id: 'files',
    name: 'File Manager',
    shortName: 'Files',
    description: 'Browse, import, organize, search, and download workspace files.',
    category: 'Core',
    defaultWidth: 860,
    defaultHeight: 560,
    isCore: true,
    accentBg: 'bg-sky-500/15',
    accentText: 'text-sky-400',
  },
  {
    id: 'editor',
    name: 'Text Editor',
    shortName: 'Editor',
    description: 'Write notes, Markdown drafts, and code with local and cloud save.',
    category: 'Productivity',
    defaultWidth: 780,
    defaultHeight: 540,
    isCore: true,
    accentBg: 'bg-amber-500/15',
    accentText: 'text-amber-400',
  },
  {
    id: 'lisa',
    name: 'LISA AI',
    shortName: 'LISA',
    description: 'English & Hinglish assistant with allowlisted OS controls and deep thinking.',
    category: 'AI',
    defaultWidth: 460,
    defaultHeight: 620,
    isCore: true,
    accentBg: 'bg-indigo-500/15',
    accentText: 'text-indigo-400',
  },
  {
    id: 'search',
    name: 'Smart Search',
    shortName: 'Search',
    description: 'Semantic search and similarity match across files, notes, and apps.',
    category: 'AI',
    defaultWidth: 680,
    defaultHeight: 520,
    isCore: true,
    accentBg: 'bg-cyan-500/15',
    accentText: 'text-cyan-400',
  },
  {
    id: 'browser',
    name: 'SHADOW Browser',
    shortName: 'Browser',
    description: 'Chrome-inspired tabbed browser with Google Search, bookmarks, history, and downloads.',
    category: 'Core',
    defaultWidth: 980,
    defaultHeight: 620,
    isCore: true,
    accentBg: 'bg-blue-500/15',
    accentText: 'text-blue-400',
  },
  {
    id: 'downloads',
    name: 'Download Manager',
    shortName: 'Downloads',
    description: 'Track progress, manage completed downloads, save to OS Files or your real device.',
    category: 'Core',
    defaultWidth: 740,
    defaultHeight: 500,
    isCore: true,
    accentBg: 'bg-cyan-500/15',
    accentText: 'text-cyan-400',
  },
  {
    id: 'business',
    name: 'BUSINESS CENTER',
    shortName: 'Business',
    description: 'Dashboard, customers, inventory, orders, invoices, expenses, team tasks, and AI analyst.',
    category: 'Productivity',
    defaultWidth: 1080,
    defaultHeight: 660,
    isCore: true,
    accentBg: 'bg-sky-500/15',
    accentText: 'text-sky-400',
  },
  {
    id: 'calculator',
    name: 'Calculator',
    shortName: 'Calc',
    description: 'Responsive standard and scientific calculator with calculation history.',
    category: 'Productivity',
    defaultWidth: 360,
    defaultHeight: 540,
    isCore: true,
    accentBg: 'bg-emerald-500/15',
    accentText: 'text-emerald-400',
  },
  {
    id: 'images',
    name: 'Image Viewer',
    shortName: 'Gallery',
    description: 'Inspect imported and sample images with zoom, rotate, and metadata.',
    category: 'Media',
    defaultWidth: 820,
    defaultHeight: 560,
    isCore: true,
    accentBg: 'bg-rose-500/15',
    accentText: 'text-rose-400',
  },
  {
    id: 'media',
    name: 'Media Player',
    shortName: 'Media',
    description: 'Play local audio/video files and ambient synthesized focus soundscapes.',
    category: 'Media',
    defaultWidth: 700,
    defaultHeight: 490,
    isCore: true,
    accentBg: 'bg-teal-500/15',
    accentText: 'text-teal-400',
  },
  {
    id: 'terminal',
    name: 'Terminal',
    shortName: 'Terminal',
    description: 'Safe simulated shell for workspace navigation, notes, and system info.',
    category: 'System',
    defaultWidth: 740,
    defaultHeight: 480,
    isCore: true,
    accentBg: 'bg-zinc-500/20',
    accentText: 'text-zinc-300',
  },
  {
    id: 'store',
    name: 'App Store',
    shortName: 'Store',
    description: 'Install and manage optional SHADOW LEGION OS utility applications.',
    category: 'Store',
    defaultWidth: 820,
    defaultHeight: 560,
    isCore: true,
    accentBg: 'bg-orange-500/15',
    accentText: 'text-orange-400',
  },
  {
    id: 'settings',
    name: 'Settings',
    shortName: 'Settings',
    description: 'Themes, wallpapers, accessibility, account sync, and LISA preferences.',
    category: 'System',
    defaultWidth: 800,
    defaultHeight: 560,
    isCore: true,
    accentBg: 'bg-slate-500/20',
    accentText: 'text-slate-300',
  },
  {
    id: 'notes',
    name: 'Quick Notes',
    shortName: 'Notes',
    description: 'Fast checklist and scratchpad pinned straight into your workspace.',
    category: 'Productivity',
    defaultWidth: 440,
    defaultHeight: 520,
    isCore: false,
    accentBg: 'bg-yellow-500/15',
    accentText: 'text-yellow-400',
  },
  {
    id: 'clock',
    name: 'Focus Timer',
    shortName: 'Clock',
    description: 'World clock, stopwatch, and calm Pomodoro focus timer.',
    category: 'Productivity',
    defaultWidth: 460,
    defaultHeight: 480,
    isCore: false,
    accentBg: 'bg-sky-500/15',
    accentText: 'text-sky-300',
  },
  {
    id: 'palette',
    name: 'Color Studio',
    shortName: 'Colors',
    description: 'Contrast checker and accessible palette generator for designers.',
    category: 'Productivity',
    defaultWidth: 560,
    defaultHeight: 480,
    isCore: false,
    accentBg: 'bg-pink-500/15',
    accentText: 'text-pink-400',
  },
];

export const INITIAL_FILES: OSFileNode[] = [
  {
    id: 'folder-docs',
    parentId: null,
    name: 'Documents',
    type: 'folder',
    sizeBytes: 0,
    updatedAt: '2026-12-20T09:00:00.000Z',
    isPinned: true,
  },
  {
    id: 'folder-media',
    parentId: null,
    name: 'Pictures',
    type: 'folder',
    sizeBytes: 0,
    updatedAt: '2026-12-20T09:00:00.000Z',
    isPinned: true,
  },
  {
    id: 'folder-notes',
    parentId: null,
    name: 'Notes',
    type: 'folder',
    sizeBytes: 0,
    updatedAt: '2026-12-20T09:00:00.000Z',
  },
  {
    id: 'folder-downloads',
    parentId: null,
    name: 'Downloads',
    type: 'folder',
    sizeBytes: 0,
    updatedAt: '2026-12-20T09:00:00.000Z',
    isPinned: true,
  },
  {
    id: 'file-welcome',
    parentId: 'folder-docs',
    name: 'Welcome to SHADOW LEGION OS.md',
    type: 'text',
    mimeType: 'text/markdown',
    content: `# Welcome to SHADOW LEGION OS

Developed by SHADOW LEGION as a single universal web operating environment designed to adapt cleanly to Android phones, iPhones, tablets, laptops, Chromebooks, and desktop computers.

## Quick Highlights
- Responsive Window Manager: Full-screen with touch navigation on phones, floating windows on tablets and desktops.
- File Manager: Import files via your browser's file picker, create folders, edit documents, and export downloads.
- LISA AI: Ask questions or run safe OS commands in English or Hinglish.
- Smart Search: Find relevant documents, notes, and apps using semantic matching.
- Offline & Cloud Sync: Data stays available in IndexedDB on this device and syncs when signed in with Google.

## Storage & Permissions Note
Browser security sandboxes web apps. SHADOW LEGION OS only accesses files you explicitly choose via the file picker and never claims unrestricted access to your Android, iOS, macOS, Linux, or Windows file system.
`,
    sizeBytes: 980,
    updatedAt: '2026-12-20T09:05:00.000Z',
    isPinned: true,
  },
  {
    id: 'file-roadmap',
    parentId: 'folder-notes',
    name: 'Workspace Shortcuts.txt',
    type: 'text',
    mimeType: 'text/plain',
    content: `Keyboard Shortcuts (Desktop & Tablet with keyboard):
- Alt + Space / Ctrl + K: Open Smart Search
- Alt + L: Toggle LISA AI panel
- Alt + E: Open Text Editor
- Alt + F: Open File Manager
- Escape: Close Start Menu, context menu, or mobile launcher

Mobile Touch Tips:
- Tap any dock icon to launch or switch applications.
- Use the Back button inside any app header to return to the home grid.
- Tap the floating LISA button to open the full-screen assistant.
`,
    sizeBytes: 495,
    updatedAt: '2026-12-20T09:10:00.000Z',
  },
  {
    id: 'file-hinglish-guide',
    parentId: 'folder-notes',
    name: 'LISA Hinglish Commands.txt',
    type: 'text',
    mimeType: 'text/plain',
    content: `Aap LISA se English ya Hinglish dono mein baat kar sakte ho!
Examples:
- "Calculator kholo"
- "Dark mode off karke light theme laga do"
- "Ek note banao: kal subah UI review meeting hai"
- "Wallpaper Anodized Carbon set karo"
- "Search karo mere workspace shortcuts"
- "Deep thinking mode se complex architecture explain karo"
`,
    sizeBytes: 342,
    updatedAt: '2026-12-20T09:12:00.000Z',
  },
  {
    id: 'img-courtyard',
    parentId: 'folder-media',
    name: 'Architectural Courtyard.jpg',
    type: 'image',
    mimeType: 'image/jpeg',
    content: '/src/assets/images/gallery_architecture_01_1797771182317.jpg',
    sizeBytes: 412000,
    updatedAt: '2026-12-20T09:15:00.000Z',
  },
  {
    id: 'img-fern',
    parentId: 'folder-media',
    name: 'Slate Fern Study.jpg',
    type: 'image',
    mimeType: 'image/jpeg',
    content: '/src/assets/images/gallery_botanical_02_1797771183902.jpg',
    sizeBytes: 386000,
    updatedAt: '2026-12-20T09:16:00.000Z',
  },
];

export const AMBIENT_TRACKS = [
  {
    id: 'rain-atelier',
    title: 'Slate Rain Ambient',
    artist: 'SHADOW LEGION Audio Engine',
    duration: '04:00',
    baseFreq: 174,
    mode: 'pad' as const,
  },
  {
    id: 'deep-focus',
    title: 'Deep Focus Drone',
    artist: 'SHADOW LEGION Audio Engine',
    duration: '06:00',
    baseFreq: 216,
    mode: 'warm' as const,
  },
  {
    id: 'night-horizon',
    title: 'Midnight Horizon',
    artist: 'SHADOW LEGION Audio Engine',
    duration: '05:00',
    baseFreq: 146.83,
    mode: 'calm' as const,
  },
];
