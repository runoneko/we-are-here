import { useEffect, useRef, useState } from 'react';
import { COLLECTIONS, DEFAULT_THEME, THEMES } from '../theme/registry';
import { setTheme, useTheme } from '../theme/theme';
import { CheckIcon, PaletteIcon } from './Icons';

/** Palette button (same 40 px size as the other toolbar icons) and its popover. Works for visitors and signed-in users: the choice lives in this browser only. */
export function ThemePicker() {
  const [open, setOpen] = useState(false), theme = useTheme(), pop = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    const away = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('keydown', key, true); addEventListener('mousedown', away);
    return () => { removeEventListener('keydown', key, true); removeEventListener('mousedown', away); };
  }, [open]);
  const move = (e: React.KeyboardEvent) => {
    const opts = [...(pop.current?.querySelectorAll<HTMLElement>('[role="radio"]') || [])], i = opts.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1 : -1;
    if (to >= 0) { e.preventDefault(); opts[(to + opts.length) % opts.length].focus(); }
  };
  return <>
    <button ref={btn} className="ib" onClick={() => setOpen((o) => !o)} aria-label="Current vibe" title="Current vibe" aria-haspopup="dialog" aria-expanded={open}><PaletteIcon /></button>
    {open && <div className="theme-pop" ref={pop} role="dialog" aria-label="Current vibe" onKeyDown={move}>
      <h2>Current vibe</h2>
      <div role="radiogroup" aria-label="Current vibe">
        {COLLECTIONS.map((c) => <section key={c.id}>
          <h3>{c.name}</h3>{c.note && <p className="note">{c.note}</p>}
          {THEMES.filter((t) => t.collection === c.id).map((t) => <button key={t.id} role="radio" aria-checked={t.id === theme.id} tabIndex={t.id === theme.id ? 0 : -1} className="theme-opt" onClick={() => setTheme(t.id)}>
            <span className="nm"><span className="tick"><CheckIcon /></span><span>{t.name}</span></span>
            <span className="swatches" aria-hidden="true">{t.swatches.map((c2, i) => <i key={i} style={{ background: c2 }} />)}</span>
          </button>)}
        </section>)}
      </div>
      <button className="reset" disabled={theme.id === DEFAULT_THEME} onClick={() => setTheme(DEFAULT_THEME)}>Restore We Are Here Original</button>
    </div>}
  </>;
}
