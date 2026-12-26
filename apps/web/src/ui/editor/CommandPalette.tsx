import { useEffect, useMemo, useRef, useState } from 'react';
import { searchCommands, groupCommands, type CommandDef } from './commandRegistry';
import { useDialogFocus } from './dialogFocus';
import { useT } from '../useT';

/**
 * The studio command palette (Ctrl/⌘ + K).
 *
 * Every specialist tool stays one keystroke away without keeping every button
 * permanently on screen. The palette is a thin ranking/rendering layer over
 * the command registry — behaviour lives in `commandRegistry.ts` where it can
 * be tested without a DOM.
 */
export function CommandPalette({ commands, onClose }: {
  commands: CommandDef[];
  onClose: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useDialogFocus(true, onClose);

  const ranked = useMemo(() => searchCommands(commands, query), [commands, query]);
  const grouped = useMemo(() => groupCommands(ranked), [ranked]);
  // Flat order for keyboard navigation must match the visual (grouped) order.
  const flat = useMemo(() => grouped.flatMap((entry) => entry.commands), [grouped]);

  useEffect(() => { setActiveIndex(0); }, [query]);
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, query]);

  const runActive = () => {
    const command = flat[activeIndex];
    if (!command) return;
    onClose();
    void command.run();
  };

  return (
    <div className="ed-modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="ed-modal ed-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t('palette.aria')}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((index) => (flat.length === 0 ? 0 : (index + 1) % flat.length));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((index) => (flat.length === 0 ? 0 : (index - 1 + flat.length) % flat.length));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            runActive();
          }
        }}
      >
        <label className="sr-only" htmlFor="ed-palette-input">{t('palette.searchLabel')}</label>
        <input
          ref={inputRef}
          id="ed-palette-input"
          className="ed-input ed-palette-input"
          type="text"
          placeholder={t('palette.searchPlaceholder')}
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="ed-palette-list" ref={listRef} role="listbox" aria-label={t('palette.group')}>
          {flat.length === 0 ? (
            <p className="ed-hint ed-palette-empty">{t('palette.empty', { query })}</p>
          ) : null}
          {grouped.map((entry) => (
            <div key={entry.group} className="ed-palette-group" role="group" aria-label={entry.group}>
              <p className="ed-palette-group-label">{entry.group}</p>
              {entry.commands.map((command) => {
                const index = flat.indexOf(command);
                const active = index === activeIndex;
                return (
                  <button
                    key={command.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-active={active ? 'true' : undefined}
                    className="ed-palette-item"
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => { onClose(); void command.run(); }}
                  >
                    <span className="ed-palette-title">{command.title}</span>
                    {command.hint ? <span className="ed-palette-hint">{command.hint}</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <p className="ed-hint ed-palette-foot">
          <span className="ed-tap-key">↑</span><span className="ed-tap-key">↓</span> {t('palette.navigate')} ·
          <span className="ed-tap-key">Enter</span> {t('palette.run')} · <span className="ed-tap-key">Esc</span> {t('palette.close')}
        </p>
      </div>
    </div>
  );
}
