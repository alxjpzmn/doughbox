import type { Meta, StoryObj } from '@storybook/react-vite';
import { useRef, useState } from 'react';
import catalog from '../design/catalog.json';
import { Button, EmptyState, Field, Heading, Select, StatusBadge, TextInput } from '../src/index.js';

const meta = { title: 'Start/Library map', tags: ['!autodocs'] } satisfies Meta;
export default meta;
type Story = StoryObj;

const coverageOptions = [
  { value: 'all', label: 'All families' }, { value: 'implemented', label: 'Implemented directly' },
  { value: 'composed', label: 'Composed in a parent' }, { value: 'planned', label: 'Planned' },
];

function storyLabel(id: string) {
  const label = id.split('--')[1].replaceAll('-', ' ');
  return label[0].toUpperCase() + label.slice(1);
}

function Index() {
  const [query, setQuery] = useState('');
  const [coverage, setCoverage] = useState('all');
  const search = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const aliases = new Set(Object.entries(catalog.aliases).filter(([alias]) => alias.toLowerCase().includes(q)).map(([, name]) => name));
  const families = catalog.families.filter(({ name, node, runtime }) =>
    (coverage === 'all' || runtime.status === coverage) &&
    (name.toLowerCase().includes(q) || runtime.export?.toLowerCase().includes(q) || String(node) === q || aliases.has(name)));
  function reset() {
    setQuery(''); setCoverage('all'); search.current?.focus();
  }
  return <div className="story-stack">
    <Heading level={1}>Component catalog</Heading>
    <p className="ds-muted">Composed families are implemented inside the listed parent component. Only planned families have no runtime implementation.</p>
    <div className="story-catalog-filters">
      <Field label="Find a family or legacy name"><TextInput ref={search} type="search" placeholder="Name, export or node ID" value={query} onChange={event => setQuery(event.currentTarget.value)} /></Field>
      <Field label="Coverage"><Select options={coverageOptions} value={coverage} onValueChange={setCoverage} /></Field>
    </div>
    <div className="story-row">
      <p role="status" className="story-caption">{families.length} of {catalog.families.length} families</p>
      {(query || coverage !== 'all') && <Button size="sm" variant="plain" onClick={reset}>Reset filters</Button>}
    </div>
    {!families.length && <EmptyState title="No matching families">Try a different name or reset the filters to see the whole library.</EmptyState>}
    {catalog.pages.map((page) => {
      const rows = families.filter((f) => f.page === page.node);
      if (!rows.length) return null;
      return <section key={page.node} className="story-stack" aria-label={page.label}>
        <Heading level={2}>{page.label}</Heading>
        {rows.map(({ name, node, summary, runtime, note }) => (
          <article key={node} className="ds-card story-family-card">
            <div className="story-row">
              <Heading level={3}>{name}</Heading>
              <StatusBadge tone={runtime.status === 'planned' ? 'neutral' : 'success'} size="compact">{runtime.status}</StatusBadge>
            </div>
            {summary && <p>{summary}</p>}
            <p className="story-caption">FigCraft {node}{runtime.export && <> · {runtime.status === 'composed' && 'via '}{runtime.export}</>}</p>
            {(note || runtime.note) && <p className="story-caption">{note ?? runtime.note}</p>}
            {runtime.stories.length > 0 && <ul className="story-example-links" aria-label={`Examples for ${name}`}>
              {runtime.stories.map((id, i) => <li key={id}><a target="_top" href={`./?path=/story/${id}`}>
                {i === 0 ? <>Open example<span className="ds-sr-only">: {storyLabel(id)}</span></> : storyLabel(id)}
                <span className="ds-sr-only"> for {name}</span>
              </a></li>)}
            </ul>}
          </article>
        ))}
      </section>;
    })}
  </div>;
}

export const Coverage: Story = { render: () => <Index /> };
