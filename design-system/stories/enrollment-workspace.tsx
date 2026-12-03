import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { AuthenticatorSetup, RecoveryCodes } from '../src/auth-enrollment.js';
import { Heading } from '../src/foundations.js';

// Deliberately invalid specimen material. Never derive recovery codes in the presenter.
export const specimenCodes = ['DEMO-RECOVERY-01', 'DEMO-RECOVERY-02'] as const;
export async function denySpecimenCopy(): Promise<void> {
  throw new DOMException('The specimen does not use the system clipboard.', 'NotAllowedError');
}

type Step = 'setup' | 'recovery' | 'finished';
const EnrollmentSession = createContext<[Step, Dispatch<SetStateAction<Step>>] | null>(null);

/** The settings shell retains the lifecycle, never the issued material, across route changes. */
export function EnrollmentProvider({ children }: { children: ReactNode }) {
  const session = useState<Step>('setup');
  return <EnrollmentSession.Provider value={session}>{children}</EnrollmentSession.Provider>;
}

export function EnrollmentWorkspace() {
  const standalone = useState<Step>('setup');
  const [step, setStep] = useContext(EnrollmentSession) ?? standalone;
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const workspace = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (step !== 'setup') workspace.current?.focus();
  }, [step]);
  return <div className="story-stack" ref={workspace} tabIndex={-1} role="region" aria-label={step === 'recovery' ? 'Recovery kit issued' : step === 'finished' ? 'Specimen enrollment complete' : 'Authenticator enrollment'}>
    {step === 'setup' && <>
      <p className="ds-muted">Offline specimen · not a real account. Test the manual setup with code <code>012345</code>.</p>
      <AuthenticatorSetup manualKey="DEMO · NOT A VALID KEY" onVerify={async code => {
        // This local comparison is only the specimen host, never authentication.
        if (code !== '012345') return 'invalid-code';
        setCodes(specimenCodes);
        setStep('recovery');
        return 'confirmed';
      }} />
    </>}
    {step === 'recovery' && <>
      <p className="ds-muted">Synthetic examples · never valid. Automatic clipboard access is unavailable in this specimen.</p>
      <RecoveryCodes codes={codes} copy={denySpecimenCopy}
        onDiscard={() => setCodes(null)} onContinue={async () => { setCodes(null); setStep('finished'); }} />
    </>}
    {step === 'finished' && <div className="ds-enrollment">
      <Heading>Specimen enrollment complete</Heading>
      <p>The local recovery kit was acknowledged and discarded. No account or credentials were created.</p>
    </div>}
  </div>;
}
