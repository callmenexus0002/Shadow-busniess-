import React, { useEffect, useState } from 'react';
import { Delete, History } from 'lucide-react';

export const CalculatorApp: React.FC = () => {
  const [expression, setExpression] = useState('0');
  const [result, setResult] = useState<string>('');
  const [scientific, setScientific] = useState(false);
  const [history, setHistory] = useState<Array<{ expr: string; res: string }>>([]);
  const [showHistory, setShowHistory] = useState(false);

  const safeEvaluate = (expr: string): string => {
    const cleaned = expr
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/−/g, '-')
      .replace(/π/g, String(Math.PI))
      .replace(/\s+/g, '');
    if (!cleaned || !/^[0-9+\-*/().%]+$/.test(cleaned)) {
      return 'Error';
    }
    try {
      const tokens = cleaned.match(/(\d+(?:\.\d+)?|\.\d+|[+\-*/()%])/g);
      if (!tokens || tokens.join('') !== cleaned) return 'Error';
      let pos = 0;

      const parseExpr = (): number => {
        let left = parseTerm();
        while (tokens[pos] === '+' || tokens[pos] === '-') {
          const op = tokens[pos++];
          const right = parseTerm();
          left = op === '+' ? left + right : left - right;
        }
        return left;
      };

      const parseTerm = (): number => {
        let left = parseFactor();
        while (
          tokens[pos] === '*' ||
          tokens[pos] === '/' ||
          tokens[pos] === '%'
        ) {
          const op = tokens[pos++];
          const right = parseFactor();
          if (op === '*') left *= right;
          else if (op === '/') left = right === 0 ? NaN : left / right;
          else left = right === 0 ? NaN : left % right;
        }
        return left;
      };

      const parseFactor = (): number => {
        const tok = tokens[pos];
        if (tok === '-') {
          pos++;
          return -parseFactor();
        }
        if (tok === '+') {
          pos++;
          return parseFactor();
        }
        if (tok === '(') {
          pos++;
          const val = parseExpr();
          if (tokens[pos] !== ')') return NaN;
          pos++;
          return val;
        }
        if (tok !== undefined && /^(\d+(?:\.\d+)?|\.\d+)$/.test(tok)) {
          pos++;
          return Number(tok);
        }
        return NaN;
      };

      const value = parseExpr();
      if (pos !== tokens.length || !Number.isFinite(value)) return 'Error';
      return Number(value.toPrecision(12)).toString();
    } catch {
      return 'Error';
    }
  };

  const press = (val: string) => {
    if (val === 'AC') {
      setExpression('0');
      setResult('');
      return;
    }
    if (val === 'DEL') {
      setExpression((prev) => (prev.length <= 1 ? '0' : prev.slice(0, -1)));
      return;
    }
    if (val === '=') {
      const out = safeEvaluate(expression);
      setResult(out);
      if (out !== 'Error') {
        setHistory((h) => [{ expr: expression, res: out }, ...h].slice(0, 20));
        setExpression(out);
      }
      return;
    }
    setExpression((prev) => {
      if (prev === '0' && /^[0-9π(]$/.test(val)) return val;
      if (prev === 'Error') return val;
      return prev + val;
    });
  };

  const applyScientific = (fn: string) => {
    const current = Number(safeEvaluate(expression));
    if (!Number.isFinite(current)) {
      setResult('Error');
      return;
    }
    let next = current;
    if (fn === 'sin') next = Math.sin((current * Math.PI) / 180);
    if (fn === 'cos') next = Math.cos((current * Math.PI) / 180);
    if (fn === 'tan') next = Math.tan((current * Math.PI) / 180);
    if (fn === 'sqrt') next = Math.sqrt(current);
    if (fn === 'sq') next = current * current;
    if (fn === 'log') next = Math.log10(current);
    const out = Number.isFinite(next) ? Number(next.toPrecision(10)).toString() : 'Error';
    setHistory((h) => [{ expr: `${fn}(${current})`, res: out }, ...h].slice(0, 20));
    setExpression(out);
    setResult(out);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (/^[0-9.+\-*/()]$/.test(e.key)) {
        press(e.key === '*' ? '×' : e.key === '/' ? '÷' : e.key);
      } else if (e.key === 'Enter') {
        press('=');
      } else if (e.key === 'Backspace') {
        press('DEL');
      } else if (e.key === 'Escape') {
        press('AC');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const keys = [
    ['AC', '(', ')', '÷'],
    ['7', '8', '9', '×'],
    ['4', '5', '6', '−'],
    ['1', '2', '3', '+'],
    ['0', '.', 'DEL', '='],
  ];

  return (
    <div className="flex flex-col h-full bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-4 select-none">
      {/* Mode bar */}
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => setScientific(false)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              !scientific
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500'
            }`}
          >
            Standard
          </button>
          <button
            type="button"
            onClick={() => setScientific(true)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              scientific
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500'
            }`}
          >
            Scientific
          </button>
        </div>
        <button
          type="button"
          onClick={() => setShowHistory((v) => !v)}
          aria-label="Toggle history"
          className={`min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center border ${
            showHistory
              ? 'border-sky-500 text-sky-500'
              : 'border-slate-200 dark:border-slate-800 text-slate-500'
          }`}
        >
          <History size={16} />
        </button>
      </div>

      {/* Display */}
      <div className="rounded-xl bg-slate-100 dark:bg-slate-900 p-4 mb-3 text-right min-h-[96px] flex flex-col justify-end overflow-hidden">
        {result && result !== expression && (
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num truncate">
            {result}
          </div>
        )}
        <div className="text-3xl sm:text-4xl font-semibold font-mono-num tracking-tight break-all">
          {expression}
        </div>
      </div>

      {showHistory ? (
        <div className="flex-1 overflow-y-auto os-scroll divide-y divide-slate-200 dark:divide-slate-800">
          {history.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-8">
              No calculations yet.
            </p>
          ) : (
            history.map((item, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setExpression(item.res);
                  setShowHistory(false);
                }}
                className="w-full py-3 px-2 text-right hover:bg-slate-100 dark:hover:bg-slate-900 rounded-lg"
              >
                <div className="text-xs text-slate-500 font-mono-num">{item.expr}</div>
                <div className="text-base font-semibold font-mono-num">{item.res}</div>
              </button>
            ))
          )}
        </div>
      ) : (
        <div className="flex-1 flex flex-col gap-2">
          {scientific && (
            <div className="grid grid-cols-6 gap-1.5">
              {[
                { id: 'sin', label: 'sin' },
                { id: 'cos', label: 'cos' },
                { id: 'tan', label: 'tan' },
                { id: 'sqrt', label: '√x' },
                { id: 'sq', label: 'x²' },
                { id: 'log', label: 'log' },
              ].map((fn) => (
                <button
                  key={fn.id}
                  type="button"
                  onClick={() => applyScientific(fn.id)}
                  className="min-h-[42px] rounded-lg bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 text-xs font-medium"
                >
                  {fn.label}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 grid grid-rows-5 gap-2">
            {keys.map((row, rIdx) => (
              <div key={rIdx} className="grid grid-cols-4 gap-2">
                {row.map((key) => {
                  const isOp = ['÷', '×', '−', '+'].includes(key);
                  const isEq = key === '=';
                  const isClear = key === 'AC';
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => press(key)}
                      className={`min-h-[48px] rounded-xl text-base font-semibold transition-transform active:scale-[0.97] flex items-center justify-center font-mono-num ${
                        isEq
                          ? 'bg-sky-600 hover:bg-sky-500 text-white'
                          : isOp
                            ? 'bg-slate-200 dark:bg-slate-800 text-sky-600 dark:text-sky-400 hover:bg-slate-300 dark:hover:bg-slate-700'
                            : isClear
                              ? 'bg-rose-500/15 text-rose-500 hover:bg-rose-500/25'
                              : 'bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800'
                      }`}
                    >
                      {key === 'DEL' ? <Delete size={18} /> : key}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
