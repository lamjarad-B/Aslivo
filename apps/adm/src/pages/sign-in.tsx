import { useState } from 'react';
import { api, session } from '@/lib/api';
import { Lockup } from '@/brand';

/**
 * Signing in to the back office.
 *
 * Two steps, and the second is not optional. These accounts refund payments,
 * unpublish operators and read customer data; a password alone is not a
 * proportionate control for that.
 *
 * The challenge between the steps is consumed on use, so a wrong code costs the
 * whole password step again — brute-forcing six digits against one surviving
 * challenge is not possible. There is deliberately no "create account" link:
 * an endpoint that mints administrators is a privilege-escalation endpoint
 * however it is guarded, so accounts are created from the machine that holds
 * the database credentials.
 */
export function SignInPage({ onSignedIn }: { onSignedIn: (role: string) => void }) {
  const [challenge, setChallenge] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function password(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);

    try {
      const result = await api<{ challengeToken: string }>('/admin/auth/login', {
        method: 'POST',
        body: { email: String(form.get('email')), password: String(form.get('password')) },
      });

      setChallenge(result.challengeToken);
    } catch {
      // One message for every cause — wrong password, suspended account, no
      // second factor enrolled. Distinguishing them tells whoever is guessing
      // which half of a credential pair they already have right.
      setError('Identifiants refusés.');
    } finally {
      setBusy(false);
    }
  }

  async function totp(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);

    try {
      const result = await api<{ accessToken: string; role: string }>('/admin/auth/totp', {
        method: 'POST',
        body: { challengeToken: challenge, code: String(form.get('code')) },
      });

      session.start(result.accessToken);
      onSignedIn(result.role);
    } catch {
      // The challenge was consumed server-side, so the whole password step has
      // to be redone. Saying so is kinder than leaving somebody typing codes
      // into a form that can no longer accept any.
      setChallenge(null);
      setError('Code refusé. Recommencez la connexion.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gate">
      <div className="gate-brand">
        <Lockup />
      </div>

      <main className="gate-form stack">
        <h1>Back-office</h1>

        {challenge === null ? (
          <form className="stack" onSubmit={password}>
            <div>
              <label htmlFor="email">Adresse</label>
              <input id="email" name="email" type="email" autoComplete="username" required />
            </div>

            <div>
              <label htmlFor="password">Mot de passe</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>

            <button type="submit" disabled={busy}>
              {busy ? 'Vérification…' : 'Continuer'}
            </button>
          </form>
        ) : (
          <form className="stack" onSubmit={totp}>
            <p>Saisissez le code de votre application d’authentification.</p>

            <div>
              <label htmlFor="code">Code à six chiffres</label>
              <input
                id="code"
                name="code"
                className="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
              />
            </div>

            <button type="submit" disabled={busy}>
              {busy ? 'Vérification…' : 'Ouvrir la session'}
            </button>
          </form>
        )}

        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}
      </main>
    </div>
  );
}
