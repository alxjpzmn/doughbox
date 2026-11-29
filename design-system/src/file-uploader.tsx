import { type DragEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { UploadSimpleIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react';
import { Button, IconButton } from './actions.js';
import { Heading } from './foundations.js';

const MiB = 1024 * 1024;

function checkAddition(selected: readonly File[], added: readonly File[]) {
  if (selected.length + added.length > 100) return 'A batch can contain at most 100 files.';
  let bytes = selected.reduce((sum, file) => sum + file.size, 0);
  for (const file of added) {
    if (!/\.(pdf|csv)$/i.test(file.name)) return `“${file.name}” is unsupported. Choose PDF or CSV files.`;
    if (!file.size) return `“${file.name}” is empty. Choose a non-empty statement.`;
    if (file.size > 25 * MiB) return `“${file.name}” exceeds the 25 MiB limit per file.`;
    bytes += file.size;
  }
  if (bytes > 99 * MiB) return 'The combined batch exceeds 99 MiB. Choose fewer or smaller files.';
}

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MiB) return `${+(bytes / 1024).toFixed(1)} KiB`;
  return `${+(bytes / MiB).toFixed(1)} MiB`;
}

function fileCount(count: number) { return `${count} ${count === 1 ? 'file' : 'files'}`; }

function hasFiles(transfer: DataTransfer) {
  return transfer.types.includes('Files') || transfer.files.length > 0;
}

function rejectOutsideZone(event: DragEvent<HTMLElement>) {
  if (event.defaultPrevented || !hasFiles(event.dataTransfer)) return;
  event.preventDefault(); // Don't navigate away if a file lands on the staged list.
  event.dataTransfer.dropEffect = 'none';
}

type Notice = { kind: 'pending' } | { kind: 'error' | 'receipt'; message: string };

export function FileUploader({ onQueue, disabled = false }: {
  onQueue: (files: readonly File[]) => Promise<void>; disabled?: boolean;
}) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const removed = useRef<number | null>(null);
  const dragDepth = useRef(0);
  const inFlight = useRef(false);
  const returnToPicker = useRef(false);
  const [files, setFiles] = useState<readonly File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const pending = notice?.kind === 'pending';
  const error = notice?.kind === 'error' ? notice.message : '';
  const receipt = notice?.kind === 'receipt' ? notice.message : '';
  const blocked = disabled || pending;
  const state = pending ? 'uploading' : dragging && !disabled ? 'dragover' : error ? 'error' : files.length ? 'selected' : 'empty';

  useLayoutEffect(() => {
    // Release the synchronous guard only once the result is on screen.
    if (notice?.kind !== 'pending') inFlight.current = false;
    if (returnToPicker.current) {
      returnToPicker.current = false;
      picker.current?.focus();
    }
  }, [notice]);
  useLayoutEffect(() => {
    const index = removed.current;
    if (index === null) return;
    removed.current = null;
    const controls = list.current?.querySelectorAll('button');
    const next = controls?.length ? controls[Math.min(index, controls.length - 1)] : picker.current;
    next?.focus();
  }, [files]);

  function add(added: readonly File[]) {
    if (disabled || inFlight.current || !added.length) return;
    const problem = checkAddition(files, added);
    if (problem) { setNotice({ kind: 'error', message: `${problem} No files were added.` }); return; }
    setNotice(null);
    setFiles([...files, ...added]);
  }

  function remove(index: number) {
    if (disabled || inFlight.current) return;
    removed.current = index;
    setFiles(files.filter((_, i) => i !== index));
    setNotice(null);
  }

  async function queue() {
    if (disabled || inFlight.current || !files.length) return;
    inFlight.current = true;
    dragDepth.current = 0;
    setDragging(false);
    setNotice({ kind: 'pending' });
    submit.current?.focus();
    try {
      await onQueue(files);
      returnToPicker.current = !!submit.current && submit.current.ownerDocument.activeElement === submit.current;
      setNotice({ kind: 'receipt', message: `${fileCount(files.length)} added to the queue.` });
      setFiles([]);
    } catch {
      setNotice({ kind: 'error', message: 'Could not confirm that the files were queued. Check the queue before trying again. Your selection is still here.' });
    }
  }

  return <section className="ds-file-uploader" aria-labelledby={`${id}-title`} data-state={state}
    onDragOver={rejectOutsideZone} onDrop={rejectOutsideZone}>
    <header className="ds-file-intro">
      <Heading level={3} id={`${id}-title`}>Import brokerage statements</Heading>
      <p id={`${id}-hint`}>Each drop or selection adds to your batch. Review the files before queueing.</p>
    </header>
    <label className="ds-file-dropzone" data-disabled={blocked || undefined}
      onDragEnter={event => {
        if (!hasFiles(event.dataTransfer)) return;
        event.preventDefault();
        if (!disabled && !inFlight.current) { dragDepth.current++; setDragging(true); }
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (!dragDepth.current) setDragging(false);
      }}
      onDragOver={event => {
        if (!hasFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = disabled || inFlight.current ? 'none' : 'copy';
      }}
      onDrop={event => {
        if (!hasFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.stopPropagation();
        dragDepth.current = 0;
        setDragging(false);
        add(Array.from(event.dataTransfer.files));
      }}>
      <UploadSimpleIcon size={28} aria-hidden="true" />
      <span className="ds-file-drop-prompt" id={`${id}-drop`}>{pending ? 'Adding files to the queue…'
        : disabled ? 'File selection unavailable' : dragging ? 'Release to add files' : 'Drop PDF or CSV files here'}</span>
      <span className="ds-file-drop-alternative">{!blocked && 'or '}<span id={`${id}-choose`}>Choose files</span></span>
      <input type="file" multiple accept=".pdf,.csv" disabled={blocked} ref={picker}
        aria-labelledby={`${id}-choose`}
        aria-describedby={`${id}-drop ${id}-hint ${id}-limits${error ? ` ${id}-error` : ''}`}
        onChange={event => {
          const added = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          add(added);
        }} />
    </label>
    <p id={`${id}-limits`} className="ds-file-limits">Up to 100 non-empty files · 25 MiB per file · 99 MiB combined</p>
    <p className="ds-file-status" role="status" aria-atomic="true">{pending ? 'Adding files to the queue. Keep this page open until confirmed.' : receipt || (files.length ? `${fileCount(files.length)} selected` : '')}</p>
    {files.length > 0 && <ul ref={list} className="ds-file-selection" role="list" aria-label="Selected files">
      {files.map((file, index) => <li key={index}>
        <div><bdi className="ds-file-name">{file.name}</bdi><span className="ds-file-size">{fileSize(file.size)}</span></div>
        <IconButton label={`Remove ${file.name}`} icon={<XIcon size={18} />} disabled={blocked} onClick={() => remove(index)} />
      </li>)}
    </ul>}
    <p role="alert" id={`${id}-error`} className="ds-file-error">{error && <>
      <WarningCircleIcon size={18} aria-hidden="true" /><span>{error}</span>
    </>}</p>
    {files.length > 0 && <Button ref={submit} disabled={disabled} aria-disabled={pending || undefined} onClick={queue}
      onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault(); }}>
      {pending ? 'Adding to queue…' : 'Add to queue'}
    </Button>}
  </section>;
}
