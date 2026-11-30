import { useRef, useState, type FormEvent } from 'react';
import useSwr from 'swr';
import { CheckCircleIcon, CircleDashedIcon } from '@phosphor-icons/react';
import { ApplicationSettings, ApplicationSettingsStatus, Role, TelegramReportScheduleSettings } from '@/types/core';
import { BASE_URL, fetcher, sendMutateRequest } from '@/lib/http';
import useAuth from '@/hooks/useAuth';
import { PriceStatus } from '@/components/composite/price-status';
import { DataImportStatusPanel } from '@/components/composite/data-import-status';
import { Button, Card, Field, Heading, InlineAlert, MetadataList, Select, StatusBadge, Switch, TextInput, TimeField } from '@doughbox/design-system';

const reportStatuses: Record<string, string> = { not_run: 'Not run', running: 'Running', succeeded: 'Succeeded', failed: 'Failed' };
const logLevels = [
  { value: 'ERROR', label: 'Errors only' }, { value: 'WARN', label: 'Warnings and errors' },
  { value: 'INFO', label: 'Normal' }, { value: 'DEBUG', label: 'Debug' }, { value: 'TRACE', label: 'Detailed trace' },
];
type Feedback = { error: boolean; message: string };

const TelegramStatusBadge = ({ isSet }: { isSet: boolean }) => {
  const Icon = isSet ? CheckCircleIcon : CircleDashedIcon;
  return <StatusBadge tone={isSet ? 'success' : 'neutral'} icon={<Icon />}>{isSet ? 'Set' : 'Not set'}</StatusBadge>;
};

export const ApplicationSettingsPanel = () => {
  const { data, error, mutate } = useSwr<ApplicationSettingsStatus>(`${BASE_URL}/settings`, fetcher, { refreshInterval: 60_000 });
  const [destinationDraft, setDestinationDraft] = useState<string | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState<TelegramReportScheduleSettings | null>(null);
  const [busy, setBusy] = useState<'destination' | 'schedule' | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const submitting = useRef(false);
  const schedule = scheduleDraft ?? data?.telegram_schedule;
  const scheduleChanged = !!data && !!scheduleDraft && (
    scheduleDraft.enabled !== data.telegram_schedule.enabled || scheduleDraft.send_time_utc !== data.telegram_schedule.send_time_utc
  );
  const destination = destinationDraft ?? data?.telegram_chat_id ?? '';
  const destinationChanged = destinationDraft !== null && destinationDraft.trim() !== (data?.telegram_chat_id ?? '');

  const save = async (event: FormEvent<HTMLFormElement>, section: 'destination' | 'schedule') => {
    event.preventDefault();
    if (!data || error || submitting.current) return;
    if (section === 'schedule' && (!scheduleDraft || !scheduleChanged)) return;
    if (section === 'destination' && !destinationChanged) return;
    if (section === 'schedule' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(scheduleDraft!.send_time_utc)) {
      setFeedback({ error: true, message: 'Choose a daily report time in HH:MM format (UTC).' });
      return;
    }
    submitting.current = true;
    setBusy(section);
    setFeedback(null);
    try {
      const response = await sendMutateRequest(`${BASE_URL}/settings/${section === 'destination' ? 'telegram' : 'telegram-scheduler'}`,
        section === 'destination' ? { chat_id: destination.trim() || null } : scheduleDraft, { method: 'PUT' });
      const saved: ApplicationSettingsStatus = await response.json();
      await mutate(saved, { revalidate: false });
      if (section === 'destination') setDestinationDraft(null);
      else setScheduleDraft(null);
      setFeedback({ error: false, message: section === 'destination' ? 'Your notification destination was saved.' : 'Daily report schedule saved. No restart needed.' });
    } catch (failure) {
      if (failure instanceof Error && failure.name === 'AbortError') return;
      setFeedback({ error: true, message: failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string'
        ? failure.message : 'Settings could not be saved. Refresh, then retry.' });
    } finally {
      submitting.current = false;
      setBusy(null);
    }
  };

  return <Card className="space-y-4">
    <Heading>Notification settings</Heading>
    <div className="space-y-5">
      {!data && !error && <p role="status" className="text-sm text-muted-foreground">Loading settings…</p>}
      {error && <InlineAlert title="Notification settings unavailable" tone="warning" live="assertive">
        <p>{data ? 'Settings could not be refreshed. Last loaded values are shown.' : 'Notification settings could not be loaded.'}</p>
        <Button className="mt-2" variant="outline" tone="secondary" disabled={busy !== null} onClick={() => void mutate().catch(() => setFeedback({ error: true, message: 'Settings are still unavailable.' }))}>Retry settings</Button>
      </InlineAlert>}
      {data && <>
        <div className="flex flex-wrap items-center gap-3 text-sm"><span>Instance Telegram bot</span><TelegramStatusBadge isSet={data.telegram_token_set} /></div>
        <p className="text-sm text-muted-foreground">Your chat destination is private to your account. Trading proposal alerts use it immediately; daily portfolio reports follow your schedule below. An administrator must configure the instance bot token before notifications can send.</p>
        <form onSubmit={event => void save(event, 'destination')} aria-label="Telegram notification destination" className="space-y-3">
          <div className="max-w-sm">
            <Field label="Your Telegram chat ID" hint="Leave blank and save to disconnect. No other account's destination is used as a fallback.">
              <TextInput value={destination} maxLength={64} autoComplete="off" disabled={busy !== null || !!error} onChange={event => setDestinationDraft(event.currentTarget.value)} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={busy === 'destination'} busyLabel="Saving…" disabled={busy !== null || !!error || !destinationChanged}>Save destination</Button>
            {destinationDraft !== null && <Button variant="outline" tone="secondary" disabled={busy !== null} onClick={() => setDestinationDraft(null)}>Discard destination changes</Button>}
          </div>
        </form>
        {(!data.telegram_token_set || !data.telegram_chat_id) && <InlineAlert title="Notifications are unconfigured">
          You can save a schedule now, but nothing will send until both the bot and your destination are configured.
        </InlineAlert>}
        {schedule && <form onSubmit={event => void save(event, 'schedule')} aria-label="Telegram daily report schedule" className="space-y-4 border-t pt-4">
          <Switch label="Daily portfolio reports" checked={schedule.enabled} disabled={busy !== null || !!error}
            onChange={event => setScheduleDraft({ enabled: event.currentTarget.checked, send_time_utc: schedule.send_time_utc })} />
          <div className="max-w-sm">
            <Field label="Daily send time (UTC)" required
              hint="Runs daily in UTC while the API is running. Changes apply without restart. Missed reports coalesce into one send; existing external cron jobs are unaffected.">
              <TimeField step={60} value={schedule.send_time_utc} disabled={busy !== null || !!error}
                onChange={event => setScheduleDraft({ enabled: schedule.enabled, send_time_utc: event.currentTarget.value })} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={busy === 'schedule'} busyLabel="Saving…" disabled={busy !== null || !!error || !scheduleChanged}>Save report schedule</Button>
            {scheduleDraft !== null && <Button variant="outline" tone="secondary" disabled={busy !== null} onClick={() => setScheduleDraft(null)}>Discard schedule changes</Button>}
          </div>
        </form>}
        <MetadataList rows={[
          { id: 'next', term: 'Next report (UTC)', value: data.telegram_schedule.next_report_at ? new Date(String(data.telegram_schedule.next_report_at)).toLocaleString(undefined, { timeZone: 'UTC' }) : 'Not scheduled' },
          { id: 'last', term: 'Last sent (UTC)', value: data.telegram_schedule.last_sent_at ? new Date(String(data.telegram_schedule.last_sent_at)).toLocaleString(undefined, { timeZone: 'UTC' }) : 'Never' },
          { id: 'status', term: 'Last report status', value: reportStatuses[data.telegram_schedule.last_status] ?? data.telegram_schedule.last_status },
          ...(data.telegram_schedule.last_error ? [{ id: 'error', term: 'Last report error', value: data.telegram_schedule.last_error }] : []),
        ]} />
      </>}
      {feedback && <InlineAlert title={feedback.error ? 'Settings not saved' : 'Settings saved'}
        tone={feedback.error ? 'danger' : 'success'} live={feedback.error ? 'assertive' : 'polite'}>{feedback.message}</InlineAlert>}
    </div>
  </Card>;
};

const InstanceControls = () => {
  const { data, error, mutate } = useSwr<ApplicationSettings>(`${BASE_URL}/admin/settings`, fetcher, { refreshInterval: 60_000 });
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const submitting = useRef(false);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!data || error || !draft || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const response = await sendMutateRequest(`${BASE_URL}/admin/settings`, { log_level: draft }, { method: 'PUT' });
      const saved: ApplicationSettings = await response.json();
      await mutate(saved, { revalidate: false });
      setDraft(null);
      setFeedback({ error: false, message: 'Instance log settings saved.' });
    } catch (failure) {
      if (!(failure instanceof Error && failure.name === 'AbortError')) setFeedback({ error: true, message: failure && typeof failure === 'object' && 'message' in failure && typeof failure.message === 'string'
        ? failure.message : 'Instance settings could not be saved. Refresh, then retry.' });
    } finally { submitting.current = false; setBusy(false); }
  };
  return <section aria-label="Instance controls" className="space-y-6">
    <Card className="space-y-4">
      <Heading>Instance settings</Heading>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">These administrator controls affect the shared instance. They do not grant access to another account's portfolio.</p>
        {!data && !error && <p role="status">Loading instance settings…</p>}
        {error && <InlineAlert title="Instance settings unavailable" tone="warning" live="assertive">
          <p>Instance settings could not be loaded or refreshed.</p>
          <Button className="mt-2" variant="outline" tone="secondary" disabled={busy} onClick={() => void mutate().catch(() => setFeedback({ error: true, message: 'Instance settings are still unavailable.' }))}>Retry instance settings</Button>
        </InlineAlert>}
        {data && <form onSubmit={event => void save(event)} aria-label="Instance log settings" className="space-y-4">
          <div className="max-w-sm">
            <Field label="Log verbosity">
              <Select options={logLevels} value={draft ?? data.log_level} onValueChange={setDraft} disabled={busy || !!error} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={busy} busyLabel="Saving…" disabled={!!error || draft === null || draft === data.log_level}>Save instance settings</Button>
            {draft !== null && <Button variant="outline" tone="secondary" disabled={busy} onClick={() => setDraft(null)}>Discard changes</Button>}
          </div>
        </form>}
        {feedback && <InlineAlert title={feedback.error ? 'Settings not saved' : 'Settings saved'}
          tone={feedback.error ? 'danger' : 'success'} live={feedback.error ? 'assertive' : 'polite'}>{feedback.message}</InlineAlert>}
      </div>
    </Card>
    <PriceStatus controls />
    <DataImportStatusPanel />
  </section>;
};

export const AdminInstanceSettingsPanel = () => {
  const { auth, status } = useAuth();
  return status === 'ready' && auth?.stage === 'authenticated' && auth.user?.role === Role.Admin ? <InstanceControls /> : null;
};
