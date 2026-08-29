import { useEffect, useState } from 'react';
import { api, session } from '@/lib/api';

/**
 * Signing in at the desk.
 *
 * A receptionist will not manage a password, and a shared credential destroys
 * accountability — so the credential is an individual PIN, and the roster is
 * shown as buttons because the person signing in is standing at a counter with
 * a guest waiting, not typing an email address.
 *
 * The establishment is in the URL, once, and the terminal remembers it. Asking
 * a receptionist to identify their own hotel every morning is the kind of step
 * that gets solved with a sticky note bearing everyone's PIN.
 */

const SLUG_KEY = 'aslivo.conc.desk';

interface Desk {
  hotel: { name: string };
  staff: { id: string; fullName: string; role: string }[];
}

export function DeskLoginPage({ onSignedIn }: { onSignedIn: (hotelName: string) => void }) {
  const [slug, setSlug] = useState<string>(() => readSlug());
  const [desk, setDesk] = useState<Desk | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!slug) return;

    let cancelled = false;

    void (async () => {
      try {
        const loaded = await api<Desk>(`/concierge/auth/desk/${encodeURIComponent(slug)}`);
        if (!cancelled) {
          setDesk(loaded);
          setError(null);
        }
      } catch {
        if (!cancelled) {
          setDesk(null);
          setError('Établissement introuvable. Vérifiez l’adresse du comptoir.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [slug]);

  async function signIn(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!userId) return;

    setBusy(true);
    setError(null);

    try {
      const result = await api<{ accessToken: string; hotelName: string; userName: string }>(
        '/concierge/auth/session',
        { method: 'POST', body: { hotelSlug: slug, userId, pin } },
      );

      session.start(result.accessToken);
      rememberSlug(slug);
      onSignedIn(result.hotelName);
    } catch {
      // One message for every cause. Saying which half was wrong would let
      // somebody confirm a PIN by watching the wording change.
      setError('Code refusé.');
      setPin('');
    } finally {
      setBusy(false);
    }
  }

  if (!desk) {
    return (
      <main className="desk">
        <h1>Comptoir</h1>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSlug(new FormData(event.currentTarget).get('slug') as string);
          }}
        >
          <label htmlFor="slug">Adresse du comptoir</label>
          <input id="slug" name="slug" defaultValue={slug} autoComplete="off" required />
          <button type="submit">Continuer</button>
        </form>
        {error ? (
          <p role="alert" className="error">
            {error}
          </p>
        ) : null}
      </main>
    );
  }

  return (
    <main className="desk">
      <h1>{desk.hotel.name}</h1>

      {/*
        The roster as buttons. A receptionist taps their own name and types four
        digits — two gestures, because the forty-five seconds acceptance
        criterion 3 allows are mostly spent talking to the guest.
      */}
      <fieldset>
        <legend>Qui êtes-vous ?</legend>
        <ul className="staff">
          {desk.staff.map((member) => (
            <li key={member.id}>
              <button
                type="button"
                onClick={() => setUserId(member.id)}
                aria-pressed={userId === member.id}
              >
                {member.fullName}
              </button>
            </li>
          ))}
        </ul>
      </fieldset>

      {userId ? (
        <form onSubmit={signIn}>
          <label htmlFor="pin">Code personnel</label>
          <input
            id="pin"
            // A numeric keypad on a tablet, and the value never reaches the
            // browser's autofill store — this is a shared machine.
            inputMode="numeric"
            autoComplete="off"
            type="password"
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
            maxLength={8}
            required
          />
          <button type="submit" disabled={busy || pin.length < 4}>
            {busy ? 'Vérification…' : 'Ouvrir la session'}
          </button>
        </form>
      ) : null}

      {error ? (
        <p role="alert" className="error">
          {error}
        </p>
      ) : null}
    </main>
  );
}

function readSlug(): string {
  try {
    return window.localStorage.getItem(SLUG_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * The establishment, remembered. Never the PIN, and never the session.
 *
 * A desk terminal is shared and stays signed in all day; what it may keep
 * between shifts is which hotel it belongs to, which is written on the building.
 */
function rememberSlug(slug: string): void {
  try {
    window.localStorage.setItem(SLUG_KEY, slug);
  } catch {
    // A terminal with storage disabled asks for the address each morning. That
    // is inconvenient, not broken.
  }
}
