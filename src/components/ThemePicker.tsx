import { useEffect, useRef, useState } from 'react';
import { COLLECTIONS, THEMES } from '../theme/registry';
import { setTheme, useTheme } from '../theme/theme';
import { CheckIcon, PaletteIcon } from './Icons';

function Chevron({ back = false }: { back?: boolean }) {
  return (
    <svg
      className="theme-chevron"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path d={back ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />
    </svg>
  );
}

export function ThemePicker() {
  const [open, setOpen] = useState(false);
  const [collection, setCollection] = useState<string | null>(null);
  const [returning, setReturning] = useState(false);

  const theme = useTheme();
  const pop = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  const activeCollection = COLLECTIONS.find(
    (c) => c.id === collection
  );

  const collections = COLLECTIONS.filter(
    (c) => THEMES.some((t) => t.collection === c.id)
  );

  const palettes = THEMES.filter(
    (t) => t.collection === collection
  );

  useEffect(() => {
    if (!open) return;

    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        btn.current?.focus();
      }
    };

    const away = (e: MouseEvent) => {
      if (
        !pop.current?.contains(e.target as Node) &&
        !btn.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };

    addEventListener('keydown', key, true);
    addEventListener('mousedown', away);

    return () => {
      removeEventListener('keydown', key, true);
      removeEventListener('mousedown', away);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      pop.current?.querySelector<HTMLElement>('button')?.focus({
        preventScroll: true
      });
    }
  }, [open, collection]);

  const move = (e: React.KeyboardEvent) => {
    const opts = Array.from(
      pop.current?.querySelectorAll<HTMLButtonElement>('button') || []
    );

    if (!opts.length) return;

    const i = opts.indexOf(
      document.activeElement as HTMLButtonElement
    );

    let next: number;

    switch (e.key) {
      case 'ArrowDown': next = i + 1; break;
      case 'ArrowUp': next = i - 1; break;
      case 'Home': next = 0; break;
      case 'End': next = opts.length - 1; break;
      default: return;
    }

    e.preventDefault();
    opts[(next + opts.length) % opts.length]?.focus();
  };

  return <>
    <button
      ref={btn}
      className="ib"
      onClick={() => {
        if (!open) {
          setCollection(null);
          setReturning(false);
        }
        setOpen((o) => !o);
      }}
      aria-label="Current vibe"
      title="Current vibe"
      aria-haspopup="dialog"
      aria-expanded={open}
    >
      <PaletteIcon />
    </button>

    {open && (
      <div
        className="theme-pop"
        ref={pop}
        role="dialog"
        aria-label="Current vibe"
        onKeyDown={move}
      >
        {!activeCollection ? (
          <div
            className={'theme-screen' + (returning ? ' slide-back' : '')}
          >
            {collections.map((c) => (
              <button
                key={c.id}
                type="button"
                className="theme-category"
                onClick={() => {
                  setReturning(false);
                  setCollection(c.id);
                }}
              >
                <span>{c.name}</span>
                <Chevron />
              </button>
            ))}
          </div>
        ) : (
          <div className="theme-screen slide-forward" key={collection}>
            <button
              type="button"
              className="theme-back"
              onClick={() => {
                setReturning(true);
                setCollection(null);
              }}
            >
              <Chevron back />
              <span>{activeCollection.name}</span>
            </button>

            <div className="theme-options">
              {palettes.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={t.id === theme.id}
                  className="theme-opt"
                  onClick={() => setTheme(t.id)}
                >
                  <span className="nm">
                    <span className="tick">
                      <CheckIcon />
                    </span>
                    <span>
                      {t.id === 'original' ? 'Original' : t.name}
                    </span>
                  </span>

                  <span className="swatches" aria-hidden="true">
                    {t.swatches.map((color, i) => (
                      <i key={i} style={{ background: color }} />
                    ))}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    )}
  </>;
}
