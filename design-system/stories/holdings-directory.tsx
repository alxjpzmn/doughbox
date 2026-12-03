import { Disclosure, Heading, HoldingPosition, HoldingsRankChart, InstrumentCombobox } from '../src/index.js';
import type { InstrumentOption } from '../src/index.js';
import { positions, rankedPositions } from './holding-fixture.js';

const options: InstrumentOption[] = positions.map(({ id, label, context }) => ({ id, label, context }));

async function search(query: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const term = query.trim().toLowerCase();
  return options.filter(option => `${option.label} ${option.context}`.toLowerCase().includes(term));
}

export function HoldingsDirectory({ value, onValueChange }: {
  value: InstrumentOption | null; onValueChange: (option: InstrumentOption | null) => void;
}) {
  const visible = value ? positions.filter(position => position.id === value.id) : positions;
  return <div className="story-stack">
    <header><Heading>Portfolio holdings</Heading>
      <p className="story-caption">Snapshot · <time dateTime="2026-11-20T18:30:00Z">20 Nov 2026, 18:30 UTC</time></p>
    </header>
    <InstrumentCombobox label="Holding filter" hint="Search the recorded positions by name, asset class, or source."
      value={value} onValueChange={onValueChange} search={search} />
    {!value && <Disclosure label="Compare all holdings by value">
      <HoldingsRankChart unit="EUR" items={rankedPositions} />
    </Disclosure>}
    <p role="status" className="story-caption">{value ? `Showing ${visible.length} of ${positions.length} holdings` : `${positions.length} holdings · manual and imported`}</p>
    <ul className="story-positions" aria-label="Portfolio holdings" role="list">
      {visible.map(position => <li key={position.id}><HoldingPosition {...position.props} /></li>)}
    </ul>
  </div>;
}
