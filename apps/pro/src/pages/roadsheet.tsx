import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { useLocale, useTranslate, type TranslationKey } from '@/lib/i18n';

/**
 * The roadsheet.
 *
 * The screen an operator actually uses: standing at a meeting point, on a
 * phone, in daylight, with twelve people waiting. Every decision here follows
 * from that. Check-in is one text field and one button, not a camera permission
 * prompt. Passenger names are large. A refused scan says why in a sentence the
 * guide can act on, not an error code.
 *
 * The six-digit code is the primary path rather than the fallback. Camera
 * scanning fails exactly when it is needed most — cracked screens, low light, a
 * printed voucher folded in a pocket — and a guide can always read six digits
 * aloud.
 */

interface Passenger {
  bookingId: string;
  reference: string;
  status: string;
  customerName: string;
  customerPhone: string | null;
  pax: number;
  note: string | null;
  checkedIn: boolean;
}

interface Departure {
  slotId: string;
  startsAt: string;
  title: string | null;
  capacityTotal: number;
  capacityExternal: number;
  paxBooked: number;
  paxCheckedIn: number;
  passengers: Passenger[];
}

type ScanResponse =
  | { accepted: true; bookingId: string; reference: string; pax: number; customerName: string }
  | { accepted: false; reason: string };

export function RoadsheetPage() {
  const t = useTranslate();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const departures = useQuery({
    queryKey: ['roadsheet'],
    queryFn: () => api<Departure[]>('/operator/roadsheet'),
    // The sheet changes as travellers are checked in, and a guide who switches
    // apps to answer a call should not come back to a stale list.
    refetchOnWindowFocus: true,
    staleTime: 30_000,
  });

  const scan = useMutation({
    mutationFn: (code: string) =>
      api<ScanResponse>('/operator/roadsheet/scan', {
        method: 'POST',
        // Six digits typed by hand is a short code; anything longer came from a
        // QR and carries its own signature.
        body: { code, method: /^\d{6}$/.test(code) ? 'SHORT_CODE' : 'QR' },
      }),
    onSuccess: (result) => {
      if (result.accepted) {
        setFeedback({ tone: 'ok', message: `${t('scan.accepted')} — ${result.customerName}` });
        void queryClient.invalidateQueries({ queryKey: ['roadsheet'] });
      } else {
        setFeedback({ tone: 'error', message: t(`scan.${result.reason}` as TranslationKey) });
      }
    },
    onError: (error) => {
      setFeedback({
        tone: 'error',
        message: error instanceof ApiRequestError ? error.detail.message : t('error.generic'),
      });
    },
  });

  if (departures.isLoading) return <p className="muted">{t('common.loading')}</p>;

  // An operator offline at a meeting point still needs whatever was last
  // fetched, so a failure shows the cached sheet with a notice rather than
  // replacing it with an error.
  if (departures.isError && !departures.data) {
    return <p className="error">{t('error.offline')}</p>;
  }

  const list = departures.data ?? [];

  return (
    <section>
      <h1>{t('roadsheet.title')}</h1>

      <form
        className="scan"
        onSubmit={(event) => {
          event.preventDefault();
          const input = new FormData(event.currentTarget).get('code');
          if (typeof input === 'string' && input.trim()) scan.mutate(input.trim());
          event.currentTarget.reset();
        }}
      >
        <label htmlFor="scan-code">{t('roadsheet.scan')}</label>
        <div className="scan-row">
          <input
            id="scan-code"
            name="code"
            // A numeric keypad on a phone, and no autocorrect turning a code
            // into a word.
            inputMode="numeric"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={t('roadsheet.scanPlaceholder')}
            required
          />
          <button type="submit" disabled={scan.isPending}>
            {t('roadsheet.scanSubmit')}
          </button>
        </div>
      </form>

      {feedback ? (
        // Announced to screen readers and visible: the guide may not be looking
        // at the screen when the answer arrives.
        <p className={feedback.tone === 'ok' ? 'feedback ok' : 'feedback error'} role="status">
          {feedback.message}
        </p>
      ) : null}

      {list.length === 0 ? <p className="muted">{t('roadsheet.empty')}</p> : null}

      {list.map((departure) => (
        <article key={departure.slotId} className="departure">
          <header>
            <h2>{departure.title ?? '—'}</h2>
            <p className="time">
              {new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA' : 'fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: 'Africa/Casablanca',
              }).format(new Date(departure.startsAt))}
            </p>
            <p className="counts">
              {departure.paxBooked}/{departure.capacityTotal} {t('roadsheet.seats')} ·{' '}
              {departure.paxCheckedIn} {t('roadsheet.checkedIn')}
            </p>
          </header>

          {departure.passengers.length === 0 ? (
            <p className="muted">{t('roadsheet.noPassengers')}</p>
          ) : (
            <ul className="passengers">
              {departure.passengers.map((passenger) => (
                <PassengerRow key={passenger.bookingId} passenger={passenger} />
              ))}
            </ul>
          )}
        </article>
      ))}
    </section>
  );
}

function PassengerRow({ passenger }: { passenger: Passenger }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [askingReason, setAskingReason] = useState(false);

  const noShow = useMutation({
    mutationFn: (reason: string) =>
      api('/operator/roadsheet/no-show', {
        method: 'POST',
        body: { bookingId: passenger.bookingId, reason },
      }),
    onSuccess: () => {
      setAskingReason(false);
      void queryClient.invalidateQueries({ queryKey: ['roadsheet'] });
    },
  });

  return (
    <li className={passenger.checkedIn ? 'passenger checked' : 'passenger'}>
      <div>
        <strong>{passenger.customerName}</strong>
        <span className="pax">×{passenger.pax}</span>
        {/* A guide who needs to call someone running late should not have to
            leave the sheet to find the number. */}
        {passenger.customerPhone ? (
          <a href={`tel:${passenger.customerPhone}`} className="phone">
            {passenger.customerPhone}
          </a>
        ) : null}
        {passenger.note ? <p className="note">{passenger.note}</p> : null}
      </div>

      {passenger.status === 'NO_SHOW' ? (
        <span className="badge">{t('roadsheet.noShow')}</span>
      ) : passenger.checkedIn ? (
        <span className="badge ok">✓</span>
      ) : askingReason ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const reason = new FormData(event.currentTarget).get('reason');
            if (typeof reason === 'string') noShow.mutate(reason);
          }}
        >
          {/* Free text and required: a no-show withholds money from someone who
              paid, so the operator states what happened in their own words. */}
          <label htmlFor={`reason-${passenger.bookingId}`}>{t('roadsheet.noShowReason')}</label>
          <input id={`reason-${passenger.bookingId}`} name="reason" minLength={10} required />
          <button type="submit" disabled={noShow.isPending}>
            {t('roadsheet.confirm')}
          </button>
          <button type="button" onClick={() => setAskingReason(false)}>
            {t('roadsheet.cancel')}
          </button>
        </form>
      ) : (
        <button type="button" className="secondary" onClick={() => setAskingReason(true)}>
          {t('roadsheet.noShow')}
        </button>
      )}
    </li>
  );
}
