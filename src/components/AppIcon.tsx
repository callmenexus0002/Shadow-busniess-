import React from 'react';
import {
  Briefcase,
  Calculator,
  Clock,
  Download,
  FileText,
  Folder,
  Globe,
  Image as ImageIcon,
  Music,
  Palette,
  Search,
  Settings,
  ShoppingBag,
  StickyNote,
  Terminal,
} from 'lucide-react';
import type { AppId } from '../types/os.ts';
import { LISA_AVATAR_SRC } from '../lib/osData.ts';

interface AppIconProps {
  appId: AppId;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASS: Record<'sm' | 'md' | 'lg', { box: string; icon: number }> = {
  sm: { box: 'w-7 h-7 rounded-lg', icon: 15 },
  md: { box: 'w-11 h-11 rounded-xl', icon: 21 },
  lg: { box: 'w-14 h-14 rounded-2xl', icon: 26 },
};

const ICON_STYLES: Record<
  AppId,
  { bg: string; fg: string; Icon?: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }> }
> = {
  files: { bg: 'bg-sky-600/90 text-white', fg: 'text-white', Icon: Folder },
  editor: { bg: 'bg-amber-600/90 text-white', fg: 'text-white', Icon: FileText },
  calculator: { bg: 'bg-emerald-600/90 text-white', fg: 'text-white', Icon: Calculator },
  browser: { bg: 'bg-blue-600/90 text-white', fg: 'text-white', Icon: Globe },
  images: { bg: 'bg-rose-600/90 text-white', fg: 'text-white', Icon: ImageIcon },
  media: { bg: 'bg-teal-600/90 text-white', fg: 'text-white', Icon: Music },
  settings: { bg: 'bg-slate-600 text-white', fg: 'text-white', Icon: Settings },
  terminal: { bg: 'bg-zinc-800 text-zinc-100 border border-zinc-700', fg: 'text-zinc-100', Icon: Terminal },
  store: { bg: 'bg-orange-600/90 text-white', fg: 'text-white', Icon: ShoppingBag },
  lisa: { bg: 'bg-slate-900 border border-slate-700/80 overflow-hidden', fg: 'text-white' },
  search: { bg: 'bg-cyan-700/90 text-white', fg: 'text-white', Icon: Search },
  notes: { bg: 'bg-yellow-600/90 text-white', fg: 'text-white', Icon: StickyNote },
  clock: { bg: 'bg-indigo-600/90 text-white', fg: 'text-white', Icon: Clock },
  palette: { bg: 'bg-pink-600/90 text-white', fg: 'text-white', Icon: Palette },
  downloads: { bg: 'bg-cyan-600/90 text-white', fg: 'text-white', Icon: Download },
  business: { bg: 'bg-slate-800 text-sky-300 border border-slate-600/70', fg: 'text-sky-300', Icon: Briefcase },
};

export const AppIcon: React.FC<AppIconProps> = ({
  appId,
  size = 'md',
  className = '',
}) => {
  const dim = SIZE_CLASS[size];
  const cfg = ICON_STYLES[appId];

  if (appId === 'lisa') {
    return (
      <div
        className={`${dim.box} ${cfg.bg} flex items-center justify-center shrink-0 shadow-sm ${className}`}
      >
        <img
          src={LISA_AVATAR_SRC}
          alt="LISA"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  const Icon = cfg.Icon ?? Folder;
  return (
    <div
      className={`${dim.box} ${cfg.bg} flex items-center justify-center shrink-0 shadow-sm ${className}`}
    >
      <Icon size={dim.icon} strokeWidth={1.85} className={cfg.fg} />
    </div>
  );
};
