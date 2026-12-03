/// <reference lib="es2024.promise" />
import { useRef } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fireEvent, waitFor, within } from 'storybook/test';
import { FileUploader, Heading, ImportQueueRow } from '../src/index.js';
import { useStatementFiles } from './statement-inbox.js';

const meta = {
  title: 'Imports/File uploader', component: FileUploader,
  parameters: { docs: { description: { component: 'Choose or drop statements into one editable batch. Add to queue hands the original files to the host. Acknowledgement confirms queueing, not import completion. These examples keep files only in browser memory.' } } },
} satisfies Meta<typeof FileUploader>;
export default meta;
type Story = StoryObj;

type Admission = (files: readonly File[]) => Promise<void>;
function StatementDesk({ admit }: { admit?: Admission }) {
  const { queued, onQueue } = useStatementFiles();
  async function receive(files: readonly File[]) {
    if (admit) await admit(files);
    await onQueue(files);
  }
  return <div className="story-stack">
    <FileUploader onQueue={receive} />
    <section className="story-stack">
      <header><Heading level={2}>Local queue</Heading>
        <p className="story-caption">{queued.length ? 'Queued for this session only. No statements have been processed.' : 'The local queue is empty.'}</p>
      </header>
      {queued.length > 0 && <ul className="ds-import-queue" role="list" aria-label="Queued statements">
        {queued.map(({ id, file }) => <ImportQueueRow key={id} item={{ id, filename: file.name, state: 'queued', detail: 'Added in this session' }} />)}
      </ul>}
    </section>
  </div>;
}

export const ChooseStatements: Story = { render: () => <StatementDesk /> };

function RecoveryDesk() {
  const first = useRef(true);
  return <StatementDesk admit={async () => {
    if (!first.current) return;
    first.current = false;
    await new Promise(resolve => setTimeout(resolve, 400));
    throw new Error('Queue acknowledgement interrupted');
  }} />;
}

function transfer(...files: File[]) {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  return { dataTransfer };
}

export const UploadRecovery: Story = {
  render: () => <RecoveryDesk />,
  play: async ({ mount, userEvent }) => {
    const first = Promise.withResolvers<void>();
    const attempts: (readonly File[])[] = [];
    const canvas = await mount(<StatementDesk admit={async files => {
      attempts.push(files);
      if (attempts.length === 1) await first.promise;
    }} />);
    const input = canvas.getByLabelText('Choose files');
    const pdf = new File(['paper'], 'November.PDF');
    const csv = new File(['date,amount'], 'Activity.CSV');
    await userEvent.upload(input, [pdf, csv]);
    await expect(attempts).toHaveLength(0);
    const submit = canvas.getByRole('button', { name: 'Add to queue' });
    submit.focus();
    await userEvent.keyboard('{Enter}');
    await expect(input).toBeDisabled();
    await expect(canvas.getByRole('status')).toHaveTextContent('Keep this page open');
    await userEvent.keyboard('[Space]');
    await fireEvent.drop(input, transfer(new File(['extra'], 'Extra.csv')));
    await expect(attempts).toHaveLength(1);
    await expect(attempts[0][0]).toBe(pdf);
    await expect(attempts[0][1]).toBe(csv);
    first.reject(new Error('Acknowledgement interrupted'));
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('Check the queue before trying again'));
    await expect(canvas.getByText('The local queue is empty.')).toBeVisible();
    await expect(submit).toHaveFocus();
    await expect(within(canvas.getByRole('list', { name: 'Selected files' })).getAllByRole('listitem')).toHaveLength(2);
    await expect(attempts).toHaveLength(1);
    await userEvent.keyboard('{Enter}');
    const queued = await canvas.findByRole('list', { name: 'Queued statements' });
    const rows = within(queued).getAllByRole('listitem');
    await expect(rows).toHaveLength(2);
    await expect(rows[0]).toHaveAccessibleName(pdf.name);
    await expect(rows[1]).toHaveAccessibleName(csv.name);
    await expect(attempts).toHaveLength(2);
    await expect(attempts[1][0]).toBe(pdf);
    await expect(attempts[1][1]).toBe(csv);
    await expect(canvas.getByRole('status')).toHaveTextContent('2 files added to the queue.');
    await expect(input).toHaveFocus();
  },
};

export const BatchLimits: Story = {
  render: () => <StatementDesk />,
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByLabelText('Choose files');
    const zone = canvas.getByText('Drop PDF or CSV files here');
    const original = new File(['statement'], 'Year-end-statement.PdF');
    const dragged = transfer(original);
    await fireEvent.drop(canvas.getByRole('heading', { name: 'Import brokerage statements' }), dragged);
    await expect(canvas.queryByRole('list', { name: 'Selected files' })).not.toBeInTheDocument();
    await fireEvent.dragEnter(zone, dragged);
    await fireEvent.dragEnter(input, dragged);
    await fireEvent.dragLeave(input, dragged);
    await expect(canvas.getByText('Release to add files')).toBeVisible();
    await fireEvent.drop(input, dragged);
    await expect(canvas.getByText(original.name)).toBeVisible();
    const extra = new File(['date'], 'extra.csv');
    await fireEvent.drop(zone, transfer(extra, new File(['unsupported'], 'scan.jpg')));
    await expect(canvas.getByRole('alert')).toHaveTextContent('scan.jpg');
    await expect(canvas.queryByText(extra.name)).not.toBeInTheDocument();
    await userEvent.upload(input, new File([], 'Empty.csv'));
    await expect(canvas.getByRole('alert')).toHaveTextContent('is empty');
    await userEvent.upload(input, Array.from({ length: 100 }, (_, i) => new File(['x'], `${i}.csv`)));
    await expect(canvas.getByRole('alert')).toHaveTextContent('at most 100 files');
    await userEvent.upload(input, extra);
    const remove = canvas.getByRole('button', { name: `Remove ${original.name}` });
    remove.focus();
    await userEvent.keyboard('{Enter}');
    const remaining = canvas.getByRole('button', { name: `Remove ${extra.name}` });
    await expect(remaining).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(input).toHaveFocus();
    await userEvent.upload(input, original);
    await userEvent.click(canvas.getByRole('button', { name: `Remove ${original.name}` }));
    await userEvent.upload(input, original);
    await expect(canvas.getByText(original.name)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: `Remove ${original.name}` }));

    // Compose the boundary fixtures from a shared blob; no statement data or network access.
    const chunk = new Blob([new Uint8Array(1024 * 1024)]);
    const maxFile = new Blob(Array<Blob>(25).fill(chunk));
    await userEvent.upload(input, new File([maxFile, 'x'], 'Too large.pdf'));
    await expect(canvas.getByRole('alert')).toHaveTextContent('exceeds the 25 MiB limit');
    await userEvent.upload(input, [1, 2, 3, 4].map(n => new File([n < 4 ? maxFile : maxFile.slice(chunk.size)], `${n}.pdf`)));
    await expect(canvas.getByRole('status')).toHaveTextContent('4 files selected');
    await userEvent.upload(input, extra);
    await expect(canvas.getByRole('alert')).toHaveTextContent('combined batch exceeds 99 MiB');
    await expect(canvas.getAllByRole('listitem')).toHaveLength(4);
    await expect(canvas.getByText('The local queue is empty.')).toBeVisible();
  },
};
