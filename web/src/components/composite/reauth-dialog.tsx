import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import { CodeType, type ReauthRequest } from '@/types/core';
import { Button, Field, InlineAlert, Overlay, TextInput } from '@doughbox/design-system';

const schema = yup.object({
  password: yup.string().required('Enter your current password.'),
  code: yup.string().required('Enter an authenticator or recovery code.'),
}).required();
type Fields = yup.InferType<typeof schema>;

export function ReauthenticationDialog({ open, onOpenChange, onSubmit }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: ReauthRequest) => Promise<void>;
}) {
  const [codeType, setCodeType] = useState(CodeType.Totp);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const submitting = useRef(false);
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<Fields>({ resolver: yupResolver(schema), defaultValues: { password: '', code: '' } });
  useEffect(() => {
    generation.current += 1;
    reset();
    setError('');
    setCodeType(CodeType.Totp);
    return () => { generation.current += 1; };
  }, [open, reset]);
  const submit = async (fields: Fields) => {
    if (submitting.current) return;
    if (codeType === CodeType.Totp && !/^\d{6}$/.test(fields.code)) { setError('Enter the six-digit code from your authenticator.'); return; }
    const request = generation.current;
    submitting.current = true;
    setError('');
    try {
      await onSubmit({ ...fields, code_type: codeType });
      if (request === generation.current) { reset(); onOpenChange(false); }
    } catch (failure) {
      if (request === generation.current && !(failure instanceof Error && failure.name === 'AbortError')) {
        setError(failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : 'Verification failed. Please try again.');
      }
    } finally { submitting.current = false; }
  };
  const form = useRef<HTMLFormElement>(null);
  return <Overlay open={open} onOpenChange={onOpenChange} initialFocus={() => form.current?.querySelector<HTMLInputElement>('#reauth-password') ?? null}
    title="Verify it’s you"
    description="Confirm your password and second factor for five minutes of sensitive account access. After verification, retry your original action explicitly; it will not run automatically.">
    <form ref={form} onSubmit={handleSubmit(submit)} className="space-y-4">
      <Field id="reauth-password" label="Current password" error={errors.password?.message}><TextInput type="password" autoComplete="current-password" {...register('password')} disabled={isSubmitting} /></Field>
      <Field id="reauth-code" label={codeType === CodeType.Totp ? 'Six-digit authenticator code' : 'Unused recovery code'} error={errors.code?.message}><TextInput type="text" inputMode={codeType === CodeType.Totp ? 'numeric' : 'text'} autoComplete="one-time-code" {...register('code')} disabled={isSubmitting} /></Field>
      <Button type="button" tone="secondary" variant="plain" disabled={isSubmitting} onClick={() => { setCodeType(codeType === CodeType.Totp ? CodeType.Recovery : CodeType.Totp); reset({ password: '', code: '' }); setError(''); }}>{codeType === CodeType.Totp ? 'Use a recovery code' : 'Use an authenticator code'}</Button>
      {error && <InlineAlert title="Request not completed" tone="danger" live="assertive">{error}</InlineAlert>}
      <Button type="submit" disabled={isSubmitting} className="w-full">{isSubmitting ? 'Verifying…' : 'Verify identity'}</Button>
    </form>
  </Overlay>;
}
