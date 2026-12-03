import { useId } from 'react';
import { InfoIcon } from '@phosphor-icons/react';
import { Button } from './actions.js';
import { Disclosure, StatusBadge } from './feedback.js';
import type { StatusTone } from './feedback.js';

export type ImportQueueItem = {
  id: string;
  filename: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'review';
  detail: string;
  counts?: { inserted?: number; matched?: number; review?: number; skipped?: number };
  error?: string;
};

const status = {
  queued: { label: 'Queued', tone: 'neutral' },
  running: { label: 'Importing', tone: 'running' },
  succeeded: { label: 'Succeeded', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  review: { label: 'Review required', tone: 'warning' },
} satisfies Record<ImportQueueItem['state'], { label: string; tone: StatusTone }>;

const countOrder = ['inserted', 'matched', 'review', 'skipped'] as const;

export function ImportQueueRow({ item, onReview }: { item: ImportQueueItem; onReview?: () => void }) {
  const filenameId = useId();
  const reviewCount = item.counts?.review;
  const needsReview = reviewCount === undefined ? item.state === 'review' : reviewCount > 0;
  const badge = item.state === 'succeeded' && needsReview
    ? { label: 'Job succeeded · review required', tone: 'warning' as const }
    : status[item.state];
  const counts = countOrder.flatMap(key => {
    const value = item.counts?.[key];
    if (value === undefined) return [];
    const label = key === 'review' ? (value === 1 ? 'needs review' : 'need review') : key;
    return `${value} ${label}`;
  }).join(' · ');

  return <li className="ds-import-queue-row" aria-labelledby={filenameId}>
    <div className="ds-import-queue-header">
      <div className="ds-import-queue-file">
        <strong id={filenameId}><bdi>{item.filename}</bdi></strong>
        <p>{item.detail}</p>
      </div>
      <StatusBadge tone={badge.tone} icon={<InfoIcon size={14} />}>{badge.label}</StatusBadge>
    </div>
    {counts && <p className="ds-import-queue-counts">{counts}</p>}
    {item.error && <Disclosure className="ds-import-queue-error" label={<>Error details<span className="ds-sr-only"> for {item.filename}</span></>}>
      {item.error}
    </Disclosure>}
    {needsReview && onReview && <Button variant="outline" size="sm" aria-label={`Review records for ${item.filename}`} onClick={onReview}>Review records</Button>}
  </li>;
}
