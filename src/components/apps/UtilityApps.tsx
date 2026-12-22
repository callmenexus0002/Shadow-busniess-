import React, { useEffect, useState } from 'react';
import { Check, Pause, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';

interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export const QuickNotesApp: React.FC = () => {
  const [items, setItems] = useState<ChecklistItem[]>(() => {
    try {
      const saved = localStorage.getItem('slos_quick_notes');
      if (saved) return JSON.parse(saved) as ChecklistItem[];
    } catch {
      // ignore
    }
    return [
      { id: '1', text: 'Try dragging or snapping windows on desktop', done: false },
      { id: '2', text: 'Ask LISA in Hinglish: "Calculator kholo"', done: false },
      { id: '3', text: 'Import a file via File Manager', done: false },
    ];
  });
  const [draft, setDraft] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem('slos_quick_notes', JSON.stringify(items));
    } catch {
      // ignore
    }
  }, [items]);

  const addItem = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setItems((prev) => [{ id: String(Date.now()), text, done: false }, ...prev]);
    setDraft('');
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4">
      <form onSubmit={addItem} className="flex items-center gap-2 mb-4">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add a quick note or task..."
          className="flex-1 min-h-[42px] px-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
        />
        <button
          type="submit"
          aria-label="Add note"
          className="min-h-[42px] min-w-[42px] rounded-xl bg-sky-600 text-white flex items-center justify-center hover:bg-sky-500"
        >
          <Plus size={18} />
        </button>
      </form>
      <div className="flex-1 overflow-y-auto os-scroll divide-y divide-slate-200 dark:divide-slate-800">
        {items.map((item) => (
          <div key={item.id} className="flex items-center gap-3 py-3">
            <button
              type="button"
              onClick={() =>
                setItems((prev) =>
                  prev.map((x) => (x.id === item.id ? { ...x, done: !x.done } : x)),
                )
              }
              aria-label="Toggle task"
              className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${
                item.done
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'border-slate-400'
              }`}
            >
              {item.done && <Check size={14} />}
            </button>
            <span
              className={`flex-1 text-sm ${
                item.done ? 'line-through text-slate-400' : ''
              }`}
            >
              {item.text}
            </span>
            <button
              type="button"
              onClick={() =>
                setItems((prev) => prev.filter((x) => x.id !== item.id))
              }
              aria-label="Delete note"
              className="p-2 text-slate-400 hover:text-rose-500"
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export const ClockApp: React.FC = () => {
  const [now, setNow] = useState(new Date());
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const secs = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="flex flex-col h-full items-center justify-center bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6 text-center gap-6">
      <div>
        <div className="font-mono-num text-4xl font-semibold tracking-tight">
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
        </div>
      </div>

      <div className="w-full max-w-xs border-t border-slate-200 dark:border-slate-800 pt-6 space-y-4">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Focus Timer
        </div>
        <div className="font-mono-num text-5xl font-bold text-sky-500">
          {mins}:{secs}
        </div>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            className="min-h-[44px] px-5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium inline-flex items-center gap-2"
          >
            {running ? <Pause size={16} /> : <Play size={16} />}
            {running ? 'Pause' : 'Start'}
          </button>
          <button
            type="button"
            onClick={() => {
              setRunning(false);
              setSecondsLeft(25 * 60);
            }}
            aria-label="Reset timer"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-300 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RotateCcw size={16} />
          </button>
        </div>
      </div>
    </div>
  );
};

function hexToLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return 0;
  const rgb = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

export const ColorStudioApp: React.FC = () => {
  const [fg, setFg] = useState('#f1f5f9');
  const [bg, setBg] = useState('#0f172a');

  const l1 = hexToLuminance(fg);
  const l2 = hexToLuminance(bg);
  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  const aaPass = ratio >= 4.5;
  const aaaPass = ratio >= 7;

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-5 gap-5 overflow-y-auto os-scroll">
      <div
        className="rounded-2xl p-8 text-center border border-slate-200 dark:border-slate-800"
        style={{ backgroundColor: bg, color: fg }}
      >
        <div className="font-display text-2xl font-bold mb-1">
          Contrast Preview
        </div>
        <div className="text-sm opacity-90">
          Accessible typography stays clear across every display.
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <label className="space-y-1.5 text-xs">
          <span className="font-medium">Foreground</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={fg}
              onChange={(e) => setFg(e.target.value)}
              className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent"
            />
            <span className="font-mono-num">{fg.toUpperCase()}</span>
          </div>
        </label>
        <label className="space-y-1.5 text-xs">
          <span className="font-medium">Background</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={bg}
              onChange={(e) => setBg(e.target.value)}
              className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent"
            />
            <span className="font-mono-num">{bg.toUpperCase()}</span>
          </div>
        </label>
      </div>

      <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-slate-800 text-sm">
        <div>
          <div className="text-xs text-slate-500">Contrast Ratio</div>
          <div className="font-mono-num text-2xl font-semibold">
            {ratio.toFixed(2)}:1
          </div>
        </div>
        <div className="text-right text-xs space-y-1">
          <div className={aaPass ? 'text-emerald-500 font-medium' : 'text-rose-500'}>
            WCAG AA: {aaPass ? 'Pass' : 'Fail'}
          </div>
          <div className={aaaPass ? 'text-emerald-500 font-medium' : 'text-slate-500'}>
            WCAG AAA: {aaaPass ? 'Pass' : 'Below 7:1'}
          </div>
        </div>
      </div>
    </div>
  );
};
