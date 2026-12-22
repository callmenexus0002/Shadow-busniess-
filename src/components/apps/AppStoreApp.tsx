import React, { useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';
import type { AppId } from '../../types/os.ts';
import { APP_CATALOG } from '../../lib/osData.ts';
import { AppIcon } from '../AppIcon.tsx';

interface AppStoreAppProps {
  installedApps: AppId[];
  onToggleInstall: (appId: AppId) => void;
  onOpenApp: (appId: AppId) => void;
}

const CATEGORIES = ['All', 'Core', 'Productivity', 'Media', 'AI', 'System'] as const;

export const AppStoreApp: React.FC<AppStoreAppProps> = ({
  installedApps,
  onToggleInstall,
  onOpenApp,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return APP_CATALOG.filter((app) => {
      if (app.id === 'store') return false;
      if (category !== 'All' && app.category !== category) return false;
      if (
        q &&
        !app.name.toLowerCase().includes(q) &&
        !app.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [query, category]);

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/80 dark:bg-slate-900/70">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold">App Store</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Manage built-in and optional SHADOW LEGION OS utilities.
            </p>
          </div>
          <div className="relative w-full sm:w-56">
            <Search
              size={14}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search apps..."
              className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                category === cat
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto os-scroll p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {items.map((app) => {
            const isInstalled = app.isCore || installedApps.includes(app.id);
            return (
              <div
                key={app.id}
                className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50"
              >
                <AppIcon appId={app.id} size="md" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold truncate">{app.name}</h3>
                    <span className="text-[11px] text-slate-500 shrink-0">
                      {app.category}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    {app.description}
                  </p>
                  <div className="flex items-center gap-2 mt-3">
                    <button
                      type="button"
                      onClick={() =>
                        isInstalled ? onOpenApp(app.id) : onToggleInstall(app.id)
                      }
                      className={`min-h-[34px] px-3.5 rounded-lg text-xs font-medium transition-colors ${
                        isInstalled
                          ? 'bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700'
                          : 'bg-sky-600 hover:bg-sky-500 text-white'
                      }`}
                    >
                      {isInstalled ? 'Open' : 'Install'}
                    </button>
                    {!app.isCore && isInstalled && (
                      <button
                        type="button"
                        onClick={() => onToggleInstall(app.id)}
                        className="min-h-[34px] px-3 rounded-lg text-xs text-slate-500 hover:text-rose-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                      >
                        <Check size={13} />
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
