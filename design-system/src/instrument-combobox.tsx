import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { CheckIcon, MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react';
import { Button, IconButton } from './actions.js';
import { Field, TextInput } from './fields.js';
import { useDesignPortal } from './foundations.js';
import { usePortalBoundary } from './portal-boundary.js';

export type InstrumentOption = { id: string; label: string; context?: string; disabled?: boolean };
export type InstrumentComboboxProps = {
  label: string;
  value: InstrumentOption | null;
  onValueChange: (option: InstrumentOption | null) => void;
  /** An empty query requests the initial suggestions. IDs must be unique within the results. */
  search: (query: string, signal: AbortSignal) => Promise<readonly InstrumentOption[]>;
  hint?: string;
  disabled?: boolean;
};

type Lookup = { state: 'composing' | 'loading' | 'error'; query: string } |
  { state: 'results'; query: string; options: readonly InstrumentOption[]; active: number };

function nextEnabled(options: readonly InstrumentOption[], from: number, direction: 1 | -1) {
  for (let index = from + direction; index >= 0 && index < options.length; index += direction) {
    if (!options[index].disabled) return index;
  }
  return from >= 0 && from < options.length ? from : -1;
}

function InstrumentOptionRow({ id, option, active, selected, onChoose }: {
  id: string; option: InstrumentOption; active: boolean; selected: boolean; onChoose: () => void;
}) {
  return <li id={id} role="option" className="ds-instrument-option" aria-selected={selected}
    aria-disabled={option.disabled || undefined} data-active={active || undefined}
    onClick={option.disabled ? undefined : onChoose}>
    <span className="ds-instrument-option-copy"><span>{option.label}</span>
      {option.context && <span className="ds-instrument-context">{option.context}</span>}
      {option.disabled && <span className="ds-instrument-context">Unavailable</span>}
    </span>
    {selected && <CheckIcon aria-hidden="true" size={18} weight="bold" />}
  </li>;
}

/** The committed filter belongs to the caller. Only the editable query lives in the popup. */
export function InstrumentCombobox({ label, value, onValueChange, search, hint, disabled }: InstrumentComboboxProps) {
  const id = useId(), listId = `${id}-list`;
  const portal = useDesignPortal();
  const boundary = usePortalBoundary();
  const input = useRef<HTMLInputElement>(null), anchor = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const request = useRef<AbortController | null>(null);
  const composing = useRef(false);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const open = !!lookup && lookup.state !== 'composing' && !disabled;
  const active = lookup?.state === 'results' ? lookup.active : -1;
  const activeId = active < 0 ? undefined : `${listId}-${active}`;

  function close() {
    request.current?.abort();
    composing.current = false;
    setLookup(null);
  }
  useLayoutEffect(() => {
    if (disabled) close();
    return () => request.current?.abort();
  }, [disabled]);
  useLayoutEffect(() => {
    if (activeId) input.current?.ownerDocument.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);
  useLayoutEffect(() => {
    const editor = input.current;
    if (!open && !composing.current && editor === editor?.ownerDocument.activeElement) editor?.select();
  }, [open, value?.label]);

  async function load(query: string, direction?: 1 | -1) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLookup({ state: 'loading', query });
    try {
      const options = await search(query, controller.signal);
      // A transport may still resolve after cancellation, including after a retry or reopen.
      if (!controller.signal.aborted) setLookup({ state: 'results', query, options,
        active: direction ? nextEnabled(options, direction === 1 ? -1 : options.length, direction) : -1 });
    } catch {
      if (!controller.signal.aborted) setLookup({ state: 'error', query });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  function choose(option: InstrumentOption | null) {
    close();
    input.current?.focus({ preventScroll: true });
    onValueChange(option);
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Tab' || event.key === 'Escape') {
      if (!lookup) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
      close();
    } else if (event.key === 'Enter' && lookup) {
      event.preventDefault();
      if (lookup.state === 'results' && active >= 0) choose(lookup.options[active]);
      else if (lookup.state === 'error') void load(lookup.query);
    } else if ((event.key === 'PageDown' || event.key === 'PageUp') && lookup?.state === 'results' &&
      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && list.current && list.current.scrollHeight > list.current.clientHeight) {
      // Page through the results (including unavailable rows) without arming an offscreen option for Enter.
      event.preventDefault();
      const viewport = list.current, previous = viewport.scrollTop;
      viewport.scrollTop += (event.key === 'PageDown' ? 1 : -1) * viewport.clientHeight;
      if (viewport.scrollTop !== previous && active >= 0) setLookup({ ...lookup, active: -1 });
    } else if (!event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (!lookup) void load('', step);
      else if (lookup.state === 'results') {
        const start = active < 0 && step === -1 ? lookup.options.length : active;
        setLookup({ ...lookup, active: nextEnabled(lookup.options, start, step) });
      }
    }
  }
  const count = lookup?.state === 'results' ? lookup.options.length : 0;
  const message = lookup?.state === 'loading' ? 'Searching instruments…'
    : lookup?.state === 'error' ? 'Could not load instruments. Press Enter to retry.'
    : lookup?.state === 'results' && !count ? 'No instruments found. Try another name or identifier.' : '';

  return <Popover.Root open={open} onOpenChange={next => { if (!next) close(); }}>
    <Field id={id} label={label} hint={hint}>
      <Popover.Anchor asChild><div ref={anchor} className="ds-instrument-anchor">
        <TextInput ref={input} role="combobox" autoComplete="off" autoCapitalize="none" spellCheck={false}
          aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={open ? activeId : undefined} disabled={disabled} placeholder="Search instruments"
          value={lookup?.query ?? value?.label ?? ''} leading={<MagnifyingGlassIcon size={18} aria-hidden="true" />}
          trailing={value && !lookup && <IconButton icon={<XIcon size={18} />} label={`Clear ${label.toLowerCase()}`}
            disabled={disabled} onClick={() => choose(null)} />}
          onFocus={event => { if (!lookup) event.currentTarget.select(); }}
          onClick={() => { if (!lookup) void load(''); }} onKeyDown={onKeyDown}
          onCompositionStart={event => {
            request.current?.abort(); composing.current = true;
            setLookup({ state: 'composing', query: event.currentTarget.value });
          }}
          onCompositionEnd={event => {
            if (!composing.current) return;
            composing.current = false; void load(event.currentTarget.value);
          }}
          onBlur={() => { if (composing.current) close(); }}
          onChange={event => {
            const query = event.currentTarget.value;
            if (composing.current) setLookup({ state: 'composing', query });
            else if (query !== lookup?.query) void load(query);
          }} />
      </div></Popover.Anchor>
      <span className="ds-sr-only" role="status">{open ? message || `${count} ${count === 1 ? 'instrument' : 'instruments'} found.` : ''}</span>
    </Field>
    {portal !== null && <Popover.Portal container={portal}>
      <Popover.Content role="group" aria-label={`${label} lookup`} className="ds-instrument-panel" align="start" sideOffset={6}
        collisionBoundary={boundary} collisionPadding={8} hideWhenDetached
        onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => { if (event.target instanceof Node && anchor.current?.contains(event.target)) event.preventDefault(); }}>
        <ul ref={list} role="listbox" id={listId} aria-label={`${label} results`} className="ds-instrument-list" aria-busy={lookup?.state === 'loading' || undefined}
          onMouseDown={event => event.preventDefault()}>
          {lookup?.state === 'results' && lookup.options.map((option, index) => <InstrumentOptionRow key={option.id} id={`${listId}-${index}`}
            option={option} active={active === index} selected={value?.id === option.id} onChoose={() => choose(option)} />)}
        </ul>
        {message && <div className="ds-instrument-message" data-error={lookup?.state === 'error' || undefined}>
          <p>{message}</p>
          {lookup?.state === 'error' && <Button variant="outline" tabIndex={-1} onMouseDown={event => event.preventDefault()}
            onClick={() => { input.current?.focus({ preventScroll: true }); void load(lookup.query); }}>Retry</Button>}
        </div>}
      </Popover.Content>
    </Popover.Portal>}
  </Popover.Root>;
}
