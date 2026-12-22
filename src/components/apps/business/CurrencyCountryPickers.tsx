import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Search, Coins } from 'lucide-react';
import {
  getCountryMeta,
  getCurrencyMeta,
  searchCountries,
  searchCurrencies,
  type CountryMetadata,
  type CurrencyMetadata,
} from '../../../lib/internationalCurrency.ts';

interface SearchableCountrySelectProps {
  valueCode?: string;
  valueName?: string;
  onSelect: (country: CountryMetadata) => void;
  placeholder?: string;
  className?: string;
}

export const SearchableCountrySelect: React.FC<SearchableCountrySelectProps> = ({
  valueCode,
  valueName,
  onSelect,
  placeholder = 'Select country (ISO 3166-1)...',
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selected = useMemo(
    () => getCountryMeta(valueCode || valueName),
    [valueCode, valueName],
  );
  const results = useMemo(() => searchCountries(query), [query]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    setTimeout(() => inputRef.current?.focus(), 20);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 flex items-center justify-between gap-2 text-left text-xs hover:border-sky-500/60 transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <Globe size={13} className="text-sky-500 shrink-0" />
          {selected ? (
            <span className="truncate">
              <span className="font-semibold">{selected.name}</span>{' '}
              <span className="text-slate-500">
                ({selected.code} · {selected.primaryCurrency})
              </span>
            </span>
          ) : valueName ? (
            <span className="truncate">{valueName}</span>
          ) : (
            <span className="text-slate-400 truncate">{placeholder}</span>
          )}
        </span>
        <ChevronDown size={14} className="text-slate-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute z-[90] mt-1 w-full min-w-[260px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800">
            <Search size={13} className="text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search country, code (IN, US, JP), currency..."
              className="w-full bg-transparent outline-none text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </div>
          <div className="max-h-60 overflow-y-auto os-scroll divide-y divide-slate-100 dark:divide-slate-900">
            {results.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 text-center">
                No matching countries found.
              </div>
            ) : (
              results.map((c) => {
                const isSelected = selected?.code === c.code;
                return (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      onSelect(c);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors ${
                      isSelected ? 'bg-sky-50/70 dark:bg-sky-950/40' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        {c.name}{' '}
                        <span className="text-[10px] text-slate-400 font-mono">{c.code}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {c.primaryCurrency} · FY {c.financialYearLabel} · {c.suggestedTaxName}
                      </div>
                    </div>
                    {isSelected && <Check size={13} className="text-sky-500 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface SearchableCurrencySelectProps {
  value: string;
  onSelect: (currency: CurrencyMetadata) => void;
  className?: string;
}

export const SearchableCurrencySelect: React.FC<SearchableCurrencySelectProps> = ({
  value,
  onSelect,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selected = useMemo(() => getCurrencyMeta(value), [value]);
  const results = useMemo(() => searchCurrencies(query), [query]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    setTimeout(() => inputRef.current?.focus(), 20);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full min-h-[38px] px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 flex items-center justify-between gap-2 text-left text-xs hover:border-sky-500/60 transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <Coins size={13} className="text-emerald-500 shrink-0" />
          <span className="truncate">
            <span className="font-semibold">{selected.code}</span> ({selected.symbol}) —{' '}
            <span className="text-slate-500">{selected.name}</span>{' '}
            <span className="text-[10px] text-slate-400">· {selected.decimals}dp</span>
          </span>
        </span>
        <ChevronDown size={14} className="text-slate-400 shrink-0" />
      </button>

      {open && (
        <div className="absolute z-[90] mt-1 w-full min-w-[270px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800">
            <Search size={13} className="text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search code (INR, JPY, KWD), symbol, name..."
              className="w-full bg-transparent outline-none text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </div>
          <div className="max-h-60 overflow-y-auto os-scroll divide-y divide-slate-100 dark:divide-slate-900">
            {results.length === 0 ? (
              <div className="px-3 py-3 text-xs text-slate-500 text-center">
                No matching currencies found.
              </div>
            ) : (
              results.map((cur) => {
                const isSelected = cur.code === selected.code;
                return (
                  <button
                    key={cur.code}
                    type="button"
                    onClick={() => {
                      onSelect(cur);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors ${
                      isSelected ? 'bg-sky-50/70 dark:bg-sky-950/40' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">
                        <span className="font-mono font-bold">{cur.code}</span>{' '}
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {cur.symbol}
                        </span>{' '}
                        — {cur.name}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {cur.decimals} decimals
                        {cur.countries && cur.countries.length > 0
                          ? ` · ${cur.countries.slice(0, 5).join(', ')}`
                          : ''}
                      </div>
                    </div>
                    {isSelected && <Check size={13} className="text-sky-500 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
