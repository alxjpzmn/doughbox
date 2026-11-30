import { useState } from 'react';
import { Button, Card, Checkbox, CopyAction, Field, Heading, Textarea } from '@doughbox/design-system';

export function RecoveryCodesScreen({ codes, onAcknowledge }: { codes: readonly string[]; onAcknowledge: () => void }) {
  const [saved, setSaved] = useState(false);
  const [hidden, setHidden] = useState(false);
  const codeText = codes.join('\n');
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Doughbox recovery codes\n\nEach code can be used once with your password. Keep these offline and private.\n\n${codeText}\n`], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'doughbox-recovery-codes.txt';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <main className="auth-layout">
    <Card className="space-y-4">
      <header className="space-y-2"><Heading level={1}>Save your recovery codes</Heading><p className="text-sm text-[var(--ds-text-muted)]">This is the only time this set will be shown. Any previous recovery codes no longer work.</p></header>
      <div className="space-y-4">
        <p className="text-sm">Each code replaces an authenticator code once, but you still need your password. Store them somewhere private, preferably offline and separate from your authenticator.</p>
        <section className="space-y-2" aria-label="Recovery codes">
          {hidden ? <p role="status" className="text-sm text-[var(--ds-text-muted)]">Secret hidden. It cannot be shown again here.</p> : <>
            <Field id="recovery-codes" label="Recovery codes">
              <Textarea readOnly value={codeText} rows={Math.min(codes.length, 12)}
                className="font-mono" onFocus={event => event.currentTarget.select()} spellCheck={false} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <CopyAction value={codeText} />
              <Button tone="secondary" variant="plain" onClick={() => setHidden(true)}>Hide</Button>
            </div>
          </>}
        </section>
        <Button type="button" tone="secondary" variant="outline" onClick={download}>Download recovery codes</Button>
        <Checkbox checked={saved} onChange={event => setSaved(event.currentTarget.checked)} label="I have saved these recovery codes in a safe place." />
        <Button type="button" className="w-full" disabled={!saved} onClick={onAcknowledge}>Continue</Button>
      </div>
    </Card>
  </main>;
}
