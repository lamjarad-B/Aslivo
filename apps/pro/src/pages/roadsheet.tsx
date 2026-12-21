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
  residentFare: boolean;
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
    mutationFn: ({ code, reference }: { code: string; reference: string }) =>
      api<ScanResponse>('/operator/roadsheet/scan', {
        method: 'POST',
        // Six digits typed by hand is a short code; anything longer came from a
        // QR and carries its own signature.
        body: { code, reference, method: /^\d{6}$/.test(code) ? 'SHORT_CODE' : 'QR' },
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
      <header className="page-head">
        <h1>{t('roadsheet.title')}</h1>

        {/*
          Printable and exportable (EF-204). Both are built from the sheet already
          in hand rather than from a second request: a guide doing this is
          standing at a meeting point, and the whole page is designed to keep
          working when the signal does not.
        */}
        <div className="actions screen-only">
          <button type="button" className="secondary" onClick={() => window.print()}>
            {t('roadsheet.print')}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={list.length === 0}
            onClick={() => downloadCsv(list)}
          >
            {t('roadsheet.export')}
          </button>
        </div>
      </header>

      <form
        className="panel scan"
        onSubmit={(event) => {
          event.preventDefault();
          const input = new FormData(event.currentTarget).get('code');
          if (typeof input === 'string' && input.trim())
            scan.mutate({
              code: input.trim(),
              reference: String(new FormData(event.currentTarget).get('reference') ?? ''),
            });
          event.currentTarget.reset();
        }}
      >
        <label>
          Référence du bon (avec le code manuel)
          <input name="reference" autoComplete="off" />
        </label>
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

      {list.length === 0 ? <p className="empty">{t('roadsheet.empty')}</p> : null}

      {list.map((departure) => (
        <article key={departure.slotId} className="departure">
          <header>
            <p className="time">
              {new Intl.DateTimeFormat(locale === 'ar' ? 'ar-MA' : 'fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: 'Africa/Casablanca',
              }).format(new Date(departure.startsAt))}
            </p>
            <h2>{departure.title ?? '—'}</h2>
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
                <PassengerRow
                  key={passenger.bookingId}
                  passenger={passenger}
                  started={Date.parse(departure.startsAt) <= Date.now()}
                />
              ))}
            </ul>
          )}

          {/* Last, under the people it would send home — not beside the title. */}
          {new Date(departure.startsAt).getTime() > Date.now() ? (
            <div className="departure-foot">
              <CancelDeparture slotId={departure.slotId} travellers={departure.paxBooked} />
            </div>
          ) : null}
        </article>
      ))}
    </section>
  );
}

/**
 * One row per passenger, as a CSV a spreadsheet will open (EF-204).
 *
 * Semicolon-separated with a UTF-8 byte-order mark, because the tool that
 * actually opens these is Excel in a French locale: it splits on the list
 * separator of the system, which is a semicolon there, and without the mark it
 * reads UTF-8 as the local codepage and turns every accent into mojibake.
 *
 * A field that begins with =, +, - or @ is prefixed with an apostrophe. A
 * customer's note is free text, and a spreadsheet treats a leading equals sign
 * as a formula — which is how a passenger list becomes a way to run something
 * on the machine of whoever opens it.
 */
function toCsv(departures: Departure[]): string {
  const cell = (value: string | number | null | undefined): string => {
    const text = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const rows = [
    [
      'Heure',
      'Expérience',
      'Référence',
      'Client',
      'Téléphone',
      'Participants',
      'Tarif résident',
      'Présent',
      'Note',
    ],
  ];

  for (const departure of departures) {
    const time = new Date(departure.startsAt).toISOString();

    for (const passenger of departure.passengers) {
      rows.push([
        time,
        departure.title ?? '',
        passenger.reference,
        passenger.customerName,
        passenger.customerPhone ?? '',
        String(passenger.pax),
        passenger.residentFare ? 'oui' : 'non',
        passenger.checkedIn ? 'oui' : 'non',
        passenger.note ?? '',
      ]);
    }
  }

  return '\uFEFF' + rows.map((row) => row.map(cell).join(';')).join('\r\n');
}

function downloadCsv(departures: Departure[]): void {
  const blob = new Blob([toCsv(departures)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = `feuille-de-route-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();

  // Released once the download has been handed to the browser; without this the
  // blob stays in memory for the life of the tab, and a guide leaves this page
  // open all day.
  URL.revokeObjectURL(url);
}

/**
 * Calling off the whole departure — a closed road, a broken-down vehicle.
 *
 * Two steps, and the reason is required: it is sent to every traveller on the
 * departure, each of whom is refunded in full. A single tap on a shaking
 * screen must not be enough to do that.
 */
function CancelDeparture({ slotId, travellers }: { slotId: string; travellers: number }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const cancel = useMutation({
    mutationFn: (reason: string) =>
      api<{ bookingsCancelled: number }>(`/operator/roadsheet/departures/${slotId}/cancel`, {
        method: 'POST',
        body: { reason },
      }),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['roadsheet'] });
    },
  });

  if (!open) {
    return (
      <button type="button" className="danger" onClick={() => setOpen(true)}>
        {t('roadsheet.cancelDeparture')}
      </button>
    );
  }

  return (
    <form
      className="cancel-departure"
      onSubmit={(event) => {
        event.preventDefault();
        const reason = new FormData(event.currentTarget).get('reason');
        if (typeof reason === 'string') cancel.mutate(reason);
      }}
    >
      <p>
        {t('roadsheet.cancelDepartureWarning')} ({travellers})
      </p>
      <label htmlFor={`cancel-${slotId}`}>{t('roadsheet.cancelDepartureReason')}</label>
      <input id={`cancel-${slotId}`} name="reason" minLength={10} maxLength={500} required />
      {cancel.error ? (
        <p className="feedback error" role="alert">
          {cancel.error instanceof ApiRequestError ? cancel.error.message : t('error.generic')}
        </p>
      ) : null}
      <button type="submit" className="danger" disabled={cancel.isPending}>
        {t('roadsheet.cancelDepartureConfirm')}
      </button>
      <button type="button" className="secondary" onClick={() => setOpen(false)}>
        {t('roadsheet.cancel')}
      </button>
    </form>
  );
}

function PassengerRow({ passenger, started }: { passenger: Passenger; started: boolean }) {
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
        {/*
          Said in words rather than by a colour or an icon: a guide reads this
          in the sun on a cracked screen, and the whole value of it is that
          they know to ask for a document before the vehicle leaves (EF-108).
        */}
        {passenger.residentFare ? (
          <p className="resident-fare">{t('roadsheet.residentFare')}</p>
        ) : null}
        {passenger.note ? <p className="note">{passenger.note}</p> : null}
      </div>

      {passenger.status === 'NO_SHOW' ? (
        <span className="status off">{t('roadsheet.noShow')}</span>
      ) : passenger.checkedIn ? (
        <span className="boarded">✓</span>
      ) : !started ? null : askingReason ? (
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
          <button type="button" className="secondary" onClick={() => setAskingReason(false)}>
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
