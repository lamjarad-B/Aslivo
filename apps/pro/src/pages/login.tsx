import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, ApiRequestError, session } from '@/lib/api';
import { useTranslate } from '@/lib/i18n';
import { Gate } from '@/components/gate';

/**
 * Sign-in.
 *
 * A code to an email address, in two steps. Operators are onboarded in the
 * field and use this from one phone; a password remembered between two
 * departures a week apart ends up written on the van.
 *
 * Email rather than the phone number they registered with: email is the
 * channel the platform can actually deliver on today, and the address is the
 * one they gave at registration. See ADR-0007.
 *
 * The first step always reports success, whether or not the address is
 * registered. An attacker who could tell them apart would have the list of
 * operator addresses to target.
 */
export function LoginPage({
  onSignedIn,
  onRegister,
}: {
  onSignedIn: () => void;
  onRegister: () => void;
}) {
  const t = useTranslate();
  const [email, setEmail] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestCode = useMutation({
    mutationFn: (value: string) =>
      api<{ expiresInSeconds: number }>('/operator/auth/otp', {
        method: 'POST',
        body: { email: value },
      }),
    onSuccess: () => {
      setError(null);
      setCodeSent(true);
    },
    onError: (err) =>
      setError(err instanceof ApiRequestError ? err.detail.message : t('error.generic')),
  });

  const verify = useMutation({
    mutationFn: (code: string) =>
      api<{ accessToken: string; expiresInSeconds: number }>('/operator/auth/session', {
        method: 'POST',
        body: { email, code },
      }),
    onSuccess: (result) => {
      // Only the access token arrives here. The refresh token was set as an
      // httpOnly cookie by the response and is deliberately unreachable from
      // this code — which is what stops any injected script taking it.
      session.start(result.accessToken);
      onSignedIn();
    },
    onError: (err) =>
      setError(err instanceof ApiRequestError ? err.detail.message : t('error.generic')),
  });

  return (
    <Gate title={t('login.title')}>
      {codeSent ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const code = new FormData(event.currentTarget).get('code');
            if (typeof code === 'string') verify.mutate(code.trim());
          }}
        >
          <p className="muted">{t('login.codeSent')}</p>

          <label htmlFor="code">{t('login.code')}</label>
          <input
            id="code"
            name="code"
            className="code"
            inputMode="numeric"
            // Lets the phone offer the code straight from the message.
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            autoFocus
          />

          <button type="submit" disabled={verify.isPending}>
            {t('login.verify')}
          </button>
          <button type="button" className="secondary" onClick={() => setCodeSent(false)}>
            {t('login.back')}
          </button>
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            requestCode.mutate(email.trim());
          }}
        >
          <label htmlFor="email">{t('login.email')}</label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            // The API lower-cases it; the browser must not "help" by
            // capitalising the first letter on a phone keyboard.
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoFocus
          />
          <p className="hint">{t('login.emailHint')}</p>

          <button type="submit" disabled={requestCode.isPending}>
            {t('login.sendCode')}
          </button>
        </form>
      )}

      {error ? (
        <p className="feedback error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="register-prompt">
        <button type="button" className="secondary" onClick={onRegister}>
          {t('register.title')}
        </button>
      </p>
    </Gate>
  );
}
