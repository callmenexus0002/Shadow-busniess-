import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { AppId, DownloadItem, OSFileNode, ThemeMode } from '../../types/os.ts';
import { APP_CATALOG } from '../../lib/osData.ts';
import { formatFileSize, getStorageUsageEstimate } from '../../lib/deviceDownload.ts';

interface TerminalAppProps {
  files: OSFileNode[];
  downloads?: DownloadItem[];
  theme: ThemeMode;
  onOpenApp: (appId: AppId) => void;
  onCreateFolder: (name: string, parentId: string | null) => void;
  onCreateFile: (name: string, parentId: string | null, content?: string) => OSFileNode;
  onSetTheme: (theme: ThemeMode) => void;
  onStartDownload?: (url: string) => void;
}

interface TermLine {
  id: number;
  kind: 'input' | 'output' | 'success' | 'warn' | 'error' | 'info';
  text: string;
}

interface TermTab {
  id: string;
  title: string;
  cwdId: string | null;
  lines: TermLine[];
  history: string[];
  histIdx: number;
  input: string;
}

const COMMAND_SUGGESTIONS = [
  'help',
  'ls',
  'tree',
  'pwd',
  'storage',
  'apps',
  'date',
  'version',
  'clear',
];

function createWelcomeLines(): TermLine[] {
  return [
    {
      id: Date.now() + 1,
      kind: 'info',
      text: 'SHADOW LEGION OS Shell v2.4 — Virtual Sandbox Environment',
    },
    {
      id: Date.now() + 2,
      kind: 'output',
      text: 'Commands run strictly inside this workspace. Type "help" for available commands.',
    },
  ];
}

function makeTab(index: number): TermTab {
  return {
    id: `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: `Shell ${index}`,
    cwdId: null,
    lines: createWelcomeLines(),
    history: [],
    histIdx: -1,
    input: '',
  };
}

function buildPath(folderId: string | null, files: OSFileNode[]): string {
  if (!folderId) return '/';
  const parts: string[] = [];
  let current: string | null = folderId;
  const visited = new Set<string>();
  while (current && !visited.has(current)) {
    visited.add(current);
    const node = files.find((f) => f.id === current && f.type === 'folder');
    if (!node) break;
    parts.unshift(node.name);
    current = node.parentId;
  }
  return parts.length ? `/${parts.join('/')}` : '/';
}

function buildTree(
  parentId: string | null,
  files: OSFileNode[],
  prefix = '',
  depth = 0,
): string[] {
  if (depth > 4) return [];
  const children = files
    .filter((f) => f.parentId === parentId)
    .sort((a, b) => {
      if (a.type === 'folder' && b.type !== 'folder') return -1;
      if (a.type !== 'folder' && b.type === 'folder') return 1;
      return a.name.localeCompare(b.name);
    });
  const lines: string[] = [];
  children.forEach((child, idx) => {
    const isLast = idx === children.length - 1;
    const branch = isLast ? '└── ' : '├── ';
    const label = child.type === 'folder' ? `${child.name}/` : child.name;
    lines.push(`${prefix}${branch}${label}`);
    if (child.type === 'folder') {
      lines.push(
        ...buildTree(
          child.id,
          files,
          `${prefix}${isLast ? '    ' : '│   '}`,
          depth + 1,
        ),
      );
    }
  });
  return lines;
}

export const TerminalApp: React.FC<TerminalAppProps> = ({
  files,
  downloads = [],
  theme,
  onOpenApp,
  onCreateFolder,
  onCreateFile,
  onSetTheme,
  onStartDownload,
}) => {
  const [tabs, setTabs] = useState<TermTab[]>(() => [makeTab(1)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => '');
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const tabCounter = useRef(1);

  const effectiveActiveId = activeTabId || tabs[0]?.id || '';
  const activeTab = useMemo(
    () => tabs.find((t) => t.id === effectiveActiveId) ?? tabs[0],
    [tabs, effectiveActiveId],
  );

  const cwdPath = useMemo(
    () => buildPath(activeTab?.cwdId ?? null, files),
    [activeTab?.cwdId, files],
  );

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeTab?.lines.length, effectiveActiveId]);

  const updateTab = (tabId: string, updater: (t: TermTab) => TermTab) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
  };

  const append = (tabId: string, kind: TermLine['kind'], text: string) => {
    updateTab(tabId, (t) => ({
      ...t,
      lines: [
        ...t.lines,
        { id: Date.now() + Math.random(), kind, text },
      ],
    }));
  };

  const addTab = () => {
    tabCounter.current += 1;
    const next = makeTab(tabCounter.current);
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
    setTimeout(() => inputRef.current?.focus(), 40);
  };

  const closeTab = (id: string) => {
    setTabs((prev) => {
      if (prev.length <= 1) return prev;
      const idx = prev.findIndex((t) => t.id === id);
      const nextList = prev.filter((t) => t.id !== id);
      if (effectiveActiveId === id) {
        setActiveTabId(nextList[Math.max(0, idx - 1)].id);
      }
      return nextList;
    });
  };

  const autocompleteSuggestions = useMemo(() => {
    const q = (activeTab?.input ?? '').trim().toLowerCase();
    if (!q) return COMMAND_SUGGESTIONS;
    const all = [
      ...COMMAND_SUGGESTIONS,
      'dir',
      'cd ',
      'mkdir ',
      'touch ',
      'cat ',
      'echo ',
      'open ',
      'download ',
      'downloads',
      'history',
      'time',
      'whoami',
      'theme ',
      'about',
    ];
    return Array.from(new Set(all)).filter((c) => c.startsWith(q)).slice(0, 7);
  }, [activeTab?.input]);

  const execute = (raw: string) => {
    if (!activeTab) return;
    const tabId = activeTab.id;
    const trimmed = raw.trim();
    const promptPath = buildPath(activeTab.cwdId, files);
    append(tabId, 'input', `${promptPath} $ ${trimmed}`);
    if (!trimmed) return;

    updateTab(tabId, (t) => ({
      ...t,
      history: [trimmed, ...t.history].slice(0, 50),
      histIdx: -1,
      input: '',
    }));

    const parts = trimmed.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = trimmed.slice(parts[0].length).trim();

    if (cmd === 'clear' || cmd === 'cls') {
      updateTab(tabId, (t) => ({ ...t, lines: [] }));
      return;
    }

    if (cmd === 'help') {
      append(
        tabId,
        'info',
        [
          'Navigation & Files (virtual workspace):',
          '  pwd                   Print current virtual directory',
          '  ls | dir              List items in current directory',
          '  cd <folder|..|/>      Change virtual directory',
          '  tree                  Display workspace folder tree',
          '  mkdir <name>          Create a folder in current directory',
          '  touch <name>          Create a text file in current directory',
          '  cat <name>            Print text file contents',
          '  echo <text>           Print text (supports > file.txt)',
          '',
          'System & Apps:',
          '  apps                  List available OS app IDs',
          '  open <appId>          Launch an OS application',
          '  download <url>        Queue a URL in Download Manager',
          '  downloads             Show recent download history',
          '  storage               Inspect browser storage quota estimate',
          '  theme dark|light      Switch OS appearance',
          '  history               Show session command history',
          '  date | time           Show local date or time',
          '  whoami | version      Show session & OS version info',
          '  about                 Environment capabilities notice',
          '  clear                 Clear active terminal tab',
        ].join('\n'),
      );
      return;
    }

    if (cmd === 'pwd') {
      append(tabId, 'output', promptPath);
      return;
    }

    if (cmd === 'ls' || cmd === 'dir') {
      const items = files
        .filter((f) => f.parentId === activeTab.cwdId)
        .sort((a, b) => {
          if (a.type === 'folder' && b.type !== 'folder') return -1;
          if (a.type !== 'folder' && b.type === 'folder') return 1;
          return a.name.localeCompare(b.name);
        });
      if (!items.length) {
        append(tabId, 'warn', '(empty directory)');
        return;
      }
      const out = items.map((f) => {
        const tag = f.type === 'folder' ? '<DIR>' : f.type.toUpperCase().padEnd(5);
        const size = f.type === 'folder' ? '' : `  ${formatFileSize(f.sizeBytes)}`;
        return `${tag}  ${f.name}${size}`;
      });
      append(tabId, 'output', out.join('\n'));
      return;
    }

    if (cmd === 'cd') {
      if (!arg || arg === '/' || arg === '~') {
        updateTab(tabId, (t) => ({ ...t, cwdId: null }));
        append(tabId, 'success', '/');
        return;
      }
      if (arg === '..') {
        const current = files.find((f) => f.id === activeTab.cwdId);
        const nextId = current?.parentId ?? null;
        updateTab(tabId, (t) => ({ ...t, cwdId: nextId }));
        append(tabId, 'success', buildPath(nextId, files));
        return;
      }
      const cleanArg = arg.replace(/^\/+|\/+$/g, '').toLowerCase();
      const target =
        files.find(
          (f) =>
            f.type === 'folder' &&
            f.parentId === activeTab.cwdId &&
            f.name.toLowerCase() === cleanArg,
        ) ??
        files.find(
          (f) => f.type === 'folder' && f.name.toLowerCase() === cleanArg,
        );
      if (!target) {
        append(tabId, 'error', `Directory not found: ${arg}`);
        return;
      }
      updateTab(tabId, (t) => ({ ...t, cwdId: target.id }));
      append(tabId, 'success', buildPath(target.id, files));
      return;
    }

    if (cmd === 'tree') {
      const tree = buildTree(activeTab.cwdId, files);
      append(
        tabId,
        'output',
        [promptPath, ...(tree.length ? tree : ['└── (empty)'])].join('\n'),
      );
      return;
    }

    if (cmd === 'mkdir') {
      if (!arg) {
        append(tabId, 'error', 'Usage: mkdir <folder-name>');
        return;
      }
      onCreateFolder(arg, activeTab.cwdId);
      append(tabId, 'success', `Created folder "${arg}" in ${promptPath}`);
      return;
    }

    if (cmd === 'touch') {
      if (!arg) {
        append(tabId, 'error', 'Usage: touch <filename>');
        return;
      }
      const name = /\.[a-z0-9]+$/i.test(arg) ? arg : `${arg}.txt`;
      onCreateFile(name, activeTab.cwdId, '');
      append(tabId, 'success', `Created file "${name}" in ${promptPath}`);
      return;
    }

    if (cmd === 'echo') {
      const redirectIdx = arg.indexOf('>');
      if (redirectIdx !== -1) {
        const text = arg.slice(0, redirectIdx).trim().replace(/^["']|["']$/g, '');
        const fname = arg.slice(redirectIdx + 1).trim();
        if (!fname) {
          append(tabId, 'error', 'Usage: echo <text> > <filename>');
          return;
        }
        onCreateFile(fname, activeTab.cwdId, text);
        append(tabId, 'success', `Wrote ${text.length} bytes to "${fname}"`);
        return;
      }
      append(tabId, 'output', arg);
      return;
    }

    if (cmd === 'cat') {
      if (!arg) {
        append(tabId, 'error', 'Usage: cat <filename>');
        return;
      }
      const lower = arg.toLowerCase();
      const match =
        files.find(
          (f) =>
            f.type === 'text' &&
            f.parentId === activeTab.cwdId &&
            f.name.toLowerCase() === lower,
        ) ??
        files.find(
          (f) => f.type === 'text' && f.name.toLowerCase().includes(lower),
        );
      if (!match) {
        append(tabId, 'error', `Text file not found: ${arg}`);
        return;
      }
      append(tabId, 'output', match.content || '(empty file)');
      return;
    }

    if (cmd === 'history') {
      const hist = [...activeTab.history].reverse();
      if (!hist.length) {
        append(tabId, 'warn', '(no commands in history yet)');
        return;
      }
      append(
        tabId,
        'output',
        hist.map((item, i) => `${String(i + 1).padStart(3)}  ${item}`).join('\n'),
      );
      return;
    }

    if (cmd === 'apps') {
      append(
        tabId,
        'output',
        APP_CATALOG.map((a) => `${a.id.padEnd(12)} ${a.name}`).join('\n'),
      );
      return;
    }

    if (cmd === 'open') {
      const target = arg.toLowerCase() as AppId;
      if (APP_CATALOG.some((a) => a.id === target)) {
        onOpenApp(target);
        append(tabId, 'success', `Launched ${target}`);
      } else {
        append(tabId, 'error', `Unknown app "${arg}". Run "apps" for valid IDs.`);
      }
      return;
    }

    if (cmd === 'download') {
      if (!arg) {
        append(tabId, 'error', 'Usage: download <https://example.com/file>');
        return;
      }
      if (!onStartDownload) {
        append(tabId, 'error', 'Download Manager handler is unavailable.');
        return;
      }
      onStartDownload(arg);
      append(tabId, 'info', `Queued download: ${arg}`);
      return;
    }

    if (cmd === 'downloads') {
      if (!downloads.length) {
        append(tabId, 'warn', '(no downloads recorded yet)');
        return;
      }
      append(
        tabId,
        'output',
        downloads
          .slice(0, 12)
          .map(
            (d) =>
              `[${d.status.toUpperCase()}] ${d.filename} (${formatFileSize(d.receivedBytes || d.sizeBytes)})`,
          )
          .join('\n'),
      );
      return;
    }

    if (cmd === 'storage') {
      append(tabId, 'info', 'Querying browser storage estimate...');
      void getStorageUsageEstimate().then((est) => {
        if (!est.supported) {
          append(
            tabId,
            'warn',
            'Storage estimate API is not supported by this browser.',
          );
          return;
        }
        const pct =
          est.quotaBytes > 0
            ? ((est.usageBytes / est.quotaBytes) * 100).toFixed(2)
            : '0.00';
        append(
          tabId,
          'success',
          `OS Internal Storage (IndexedDB / origin quota)\nUsed:  ${formatFileSize(est.usageBytes)}\nQuota: ${formatFileSize(est.quotaBytes)} (${pct}%)\nNote: Browser sandbox quota — not your full device disk.`,
        );
      });
      return;
    }

    if (cmd === 'theme') {
      if (arg === 'dark' || arg === 'light') {
        onSetTheme(arg);
        append(tabId, 'success', `Theme switched to ${arg}`);
      } else {
        append(tabId, 'error', `Current theme is "${theme}". Usage: theme dark|light`);
      }
      return;
    }

    if (cmd === 'date') {
      append(tabId, 'output', new Date().toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }));
      return;
    }

    if (cmd === 'time') {
      append(tabId, 'output', new Date().toLocaleTimeString());
      return;
    }

    if (cmd === 'whoami') {
      append(tabId, 'output', 'shadow-legion-user (virtual browser sandbox)');
      return;
    }

    if (cmd === 'version') {
      append(tabId, 'info', 'SHADOW LEGION OS 2.4.0 (Web Shell Sandbox)');
      return;
    }

    if (cmd === 'about') {
      append(
        tabId,
        'info',
        [
          'SHADOW LEGION OS · Cross-device web operating environment',
          `Viewport: ${window.innerWidth}×${window.innerHeight}`,
          `Pointer: ${window.matchMedia('(pointer: coarse)').matches ? 'Touch' : 'Mouse / Trackpad'}`,
          'Security: Simulated shell strictly scoped to OS Internal Files.',
        ].join('\n'),
      );
      return;
    }

    append(tabId, 'error', `Command not found: ${cmd}. Type "help" for valid commands.`);
  };

  if (!activeTab) return null;

  return (
    <div className="flex flex-col h-full bg-[#0b0f14] text-slate-200 font-mono-num text-xs">
      {/* Multi-tab bar */}
      <div className="flex items-center gap-1 px-2 pt-2 pb-1.5 border-b border-slate-800 bg-[#080b0f] overflow-x-auto no-scrollbar">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab.id;
          return (
            <div
              key={tab.id}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] shrink-0 border transition-colors ${
                isActive
                  ? 'bg-[#121a24] border-sky-500/40 text-sky-300'
                  : 'bg-transparent border-transparent text-slate-400 hover:bg-slate-900 hover:text-slate-200'
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTabId(tab.id)}
                className="font-medium"
              >
                {tab.title}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => closeTab(tab.id)}
                  aria-label={`Close ${tab.title}`}
                  className="text-slate-500 hover:text-rose-400"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={addTab}
          aria-label="New terminal tab"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
        >
          <Plus size={13} />
        </button>
        <div className="ml-auto text-[10px] text-slate-500 px-2 shrink-0 hidden sm:block">
          Sandbox · {cwdPath}
        </div>
      </div>

      {/* Output stream */}
      <div
        onClick={() => inputRef.current?.focus()}
        className="flex-1 overflow-y-auto os-scroll p-3.5 space-y-1.5 leading-relaxed cursor-text"
      >
        {activeTab.lines.map((line) => (
          <pre
            key={line.id}
            className={`whitespace-pre-wrap break-words ${
              line.kind === 'input'
                ? 'text-sky-400 font-medium'
                : line.kind === 'error'
                  ? 'text-rose-400'
                  : line.kind === 'success'
                    ? 'text-emerald-400'
                    : line.kind === 'warn'
                      ? 'text-amber-300'
                      : line.kind === 'info'
                        ? 'text-cyan-300'
                        : 'text-slate-300'
            }`}
          >
            {line.text}
          </pre>
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Command suggestion chips */}
      <div className="flex items-center gap-1.5 px-3 py-1.5 border-t border-slate-800/80 bg-[#090d12] overflow-x-auto no-scrollbar">
        {autocompleteSuggestions.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              if (s.endsWith(' ')) {
                updateTab(activeTab.id, (t) => ({ ...t, input: s }));
                inputRef.current?.focus();
              } else {
                execute(s);
              }
            }}
            className="px-2 py-1 rounded-md bg-slate-800/80 hover:bg-slate-700 text-[10px] text-slate-300 shrink-0 transition-colors"
          >
            {s.trim()}
          </button>
        ))}
      </div>

      {/* Prompt input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          execute(activeTab.input);
        }}
        className="flex items-center gap-2 px-3.5 py-2.5 border-t border-slate-800 bg-[#070a0e]"
      >
        <span className="text-emerald-400 shrink-0 truncate max-w-[120px]">
          {cwdPath} $
        </span>
        <input
          ref={inputRef}
          type="text"
          value={activeTab.input}
          onChange={(e) => {
            const val = e.target.value;
            updateTab(activeTab.id, (t) => ({ ...t, input: val }));
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' && activeTab.history.length > 0) {
              e.preventDefault();
              const next = Math.min(
                activeTab.histIdx + 1,
                activeTab.history.length - 1,
              );
              updateTab(activeTab.id, (t) => ({
                ...t,
                histIdx: next,
                input: t.history[next],
              }));
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = activeTab.histIdx - 1;
              updateTab(activeTab.id, (t) => ({
                ...t,
                histIdx: next,
                input: next >= 0 ? t.history[next] : '',
              }));
            } else if (e.key === 'Tab' && autocompleteSuggestions.length > 0) {
              e.preventDefault();
              updateTab(activeTab.id, (t) => ({
                ...t,
                input: autocompleteSuggestions[0],
              }));
            }
          }}
          placeholder="Type a command (try: help, tree, storage)"
          aria-label="Terminal command input"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="flex-1 bg-transparent text-slate-100 placeholder:text-slate-600 focus:outline-none min-h-[30px]"
        />
      </form>
    </div>
  );
};
