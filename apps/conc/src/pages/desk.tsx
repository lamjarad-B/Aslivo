import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { availabilityTokens } from '@aslivo/brand';
import { api, ApiRequestError } from '@/lib/api';

/**
 * The desk.
 *
 * Acceptance criterion 3 gives a receptionist forty-five seconds with a guest
 * in front of them, and most of that is the conversation. Everything here is
 * shaped by what is left.
 *
 * One screen, no navigation. Two buttons for the horizon rather than a date
 * picker, because a guest asks "what can we do this afternoon" and a calendar
 * makes the receptionist translate that. The search already carries the price,
 * the distance and what the establishment earns, so nothing needs a second
 * round trip. Booking is one call.
 */

interface Result {
  slotId: string;
  title: string;
  city: string;
  startsAt: string;
  durationMinutes: number;
  seatsRemaining: number;
  distanceMeters: number | null;
  totalCents: number;
  hotelCommissionCents: number;
}

type Horizon = 'TODAY' | 'TOMORROW';
type PaymentMethod = 'CARD_MA' | 'CASH_ONSITE' | 'HOTEL_FOLIO';

type GuaranteeKind = 'CARD_IMPRINT' | 'ROOM_FOLIO' | 'DEPOSIT';

/** 1 500 MAD (RG-163). The API holds the authoritative copy. */
const CASH_GUARANTEE_THRESHOLD_CENTS = 150_000;

const GUARANTEE_LABEL: Record<GuaranteeKind, string> = {
  CARD_IMPRINT: 'Empreinte de carte',
  ROOM_FOLIO: 'Porté sur la note',
  DEPOSIT: 'Caution encaissée',
};

const METHOD_LABEL: Record<PaymentMethod, string> = {
  HOTEL_FOLIO: 'Sur la note',
  CARD_MA: 'Carte au comptoir',
  CASH_ONSITE: 'Espèces sur place',
};

export function DeskPage({ hotelName }: { hotelName: string }) {
  const [horizon, setHorizon] = useState<Horizon>('TODAY');
  const [pax, setPax] = useState(2);
  const [chosen, setChosen] = useState<Result | null>(null);

  const results = useQuery({
    queryKey: ['concierge', 'search', horizon, pax],
    queryFn: () => api<Result[]>(`/concierge/search?horizon=${horizon}&pax=${pax}`),
  });

  if (chosen) {
    return (
      <BookingPanel
        result={chosen}
        pax={pax}
        onDone={() => {
          setChosen(null);
          void results.refetch();
        }}
        onCancel={() => setChosen(null)}
      />
    );
  }

  return (
    <section>
      {/* The name comes with the sign-in, not with a restored session. */}
      <h1>{hotelName || 'Comptoir'}</h1>

      <div className="ask">
        <fieldset>
          <legend>Quand ?</legend>
          {/*
            Two buttons, not a date picker. A guest asks about this afternoon or
            tomorrow; a calendar makes the receptionist translate that into a
            date, and defaults to a month view they have to dismiss first.
          */}
          <div className="segmented">
            {(['TODAY', 'TOMORROW'] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setHorizon(option)}
                aria-pressed={horizon === option}
              >
                {option === 'TODAY' ? 'Aujourd’hui' : 'Demain'}
              </button>
            ))}
          </div>
        </fieldset>

        <div>
          <label htmlFor="pax">Personnes</label>
          <input
            id="pax"
            type="number"
            inputMode="numeric"
            min={1}
            max={50}
            value={pax}
            onChange={(event) => setPax(Math.max(1, Number(event.target.value) || 1))}
          />
        </div>
      </div>

      {results.isPending ? <p role="status">Recherche…</p> : null}

      {results.isError ? (
        <p role="alert" className="error">
          La recherche n’a pas abouti. Réessayez.
        </p>
      ) : null}

      {results.data?.length === 0 ? (
        <p className="empty">
          Aucun départ disponible pour {pax} personne(s) sur cette période. Essayez l’autre jour ou
          un groupe plus petit.
        </p>
      ) : null}

      {results.data && results.data.length > 0 ? (
        <ul className="departures">
          {results.data.map((result) => (
            <li key={result.slotId}>
              <button type="button" onClick={() => setChosen(result)} className="departure">
                <span className="time">{formatHour(result.startsAt)}</span>
                <span>
                  <span className="title">{result.title}</span>
                  <span className="facts">
                    <Seats remaining={result.seatsRemaining} />
                    <span>{result.city}</span>
                    {result.distanceMeters === null ? null : (
                      <span>
                        à{' '}
                        {(result.distanceMeters / 1000).toLocaleString('fr-FR', {
                          maximumFractionDigits: 1,
                        })}{' '}
                        km
                      </span>
                    )}
                  </span>
                </span>
                {/*
                  What the establishment earns, shown before the booking rather
                  than on a statement at the end of the month (RG-232). It is the
                  reason a receptionist recommends anything at all.
                */}
                <span className="money">
                  <span className="price">{money(result.totalCents)}</span>
                  <span className="commission">Vous : {money(result.hotelCommissionCents)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** The gauge, and the one place on this screen its colours belong. */
function Seats({ remaining }: { remaining: number }) {
  return (
    <span className={availabilityTokens(remaining).className}>
      <span className="seats-dot" aria-hidden="true" />
      {remaining} places
    </span>
  );
}

function BookingPanel({
  result,
  pax,
  onDone,
  onCancel,
}: {
  result: Result;
  pax: number;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [method, setMethod] = useState<PaymentMethod>('HOTEL_FOLIO');
  const [guaranteeKind, setGuaranteeKind] = useState<GuaranteeKind>('CARD_IMPRINT');

  // RG-163. The API decides for real, against the price it resolves; this is
  // the same threshold shown at the moment the receptionist chooses, so they
  // learn what is needed before they have taken the guest's money rather than
  // after.
  const needsGuarantee =
    method === 'CASH_ONSITE' && result.totalCents > CASH_GUARANTEE_THRESHOLD_CENTS;
  const [done, setDone] = useState<{ reference: string; commission: number } | null>(null);

  const book = useMutation({
    mutationFn: (form: FormData) =>
      api<{ reference: string; hotelCommissionCents: number }>('/concierge/bookings', {
        method: 'POST',
        body: {
          slotId: result.slotId,
          paxAdult: pax,
          paxChild: 0,
          paxInfant: 0,
          guest: {
            fullName: String(form.get('fullName') ?? ''),
            phone: String(form.get('phone') ?? ''),
            ...(form.get('email') ? { email: String(form.get('email')) } : {}),
            ...(form.get('language') ? { language: String(form.get('language')) } : {}),
            ...(form.get('nationality') ? { nationality: String(form.get('nationality')) } : {}),
            ...(form.get('roomNumber') ? { roomNumber: String(form.get('roomNumber')) } : {}),
            isResident: false,
          },
          paymentMethod: method,
          ...(form.get('guaranteeReference')
            ? {
                guarantee: {
                  kind: guaranteeKind,
                  reference: String(form.get('guaranteeReference')),
                },
              }
            : {}),
          // Generated here, so a receptionist whose connection drops mid-booking
          // and presses again does not sell the departure twice — the second one
          // would be discovered at the meeting point.
          idempotencyKey,
        },
      }),
    onSuccess: (created) => {
      setDone({ reference: created.reference, commission: created.hotelCommissionCents });
      void queryClient.invalidateQueries({ queryKey: ['concierge', 'search'] });
    },
  });

  if (done) {
    return (
      <section>
        <h1>Réservé</h1>
        <div className="panel">
          <p role="status" className="confirmation">
            <strong>{done.reference}</strong>
          </p>
          <p>
            Le bon part par courriel.{' '}
            <span className="commission">Commission : {money(done.commission)}.</span>
          </p>
          <button type="button" onClick={onDone}>
            Nouvelle réservation
          </button>
        </div>
      </section>
    );
  }

  return (
    <section>
      <h1>{result.title}</h1>

      <div className="booking">
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            book.mutate(new FormData(event.currentTarget));
          }}
        >
          {/*
            Two required, the rest optional. A name because the guide calls it out
            at the meeting point, a phone because something will go wrong and
            somebody will need to call. A receptionist who has to ask a guest for
            their nationality before booking stops using the tool — so language,
            nationality and room number (EF-233) are here to capture when the
            receptionist already has them at hand, never to hold up the booking.
          */}
          <div className="form-grid">
            <div>
              <label htmlFor="fullName">Nom du client</label>
              <input id="fullName" name="fullName" autoComplete="off" required />
            </div>
            <div>
              <label htmlFor="phone">Téléphone</label>
              <input
                id="phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="off"
                required
              />
            </div>
          </div>

          <fieldset>
            <legend>Facultatif</legend>
            <div className="form-grid">
              <div>
                <label htmlFor="email">Courriel (pour le bon)</label>
                <input id="email" name="email" type="email" autoComplete="off" />
              </div>
              <div>
                <label htmlFor="roomNumber">Chambre</label>
                <input id="roomNumber" name="roomNumber" autoComplete="off" />
              </div>
              <div>
                <label htmlFor="language">Langue du guide</label>
                <select id="language" name="language" defaultValue="">
                  <option value="">—</option>
                  <option value="fr">Français</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                  <option value="ar">العربية</option>
                </select>
              </div>
              <div>
                <label htmlFor="nationality">Nationalité</label>
                <input id="nationality" name="nationality" autoComplete="off" />
              </div>
            </div>
          </fieldset>

          <fieldset>
            <legend>Règlement</legend>
            <div className="segmented">
              {(Object.keys(METHOD_LABEL) as PaymentMethod[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setMethod(option)}
                  aria-pressed={method === option}
                >
                  {METHOD_LABEL[option]}
                </button>
              ))}
            </div>
          </fieldset>

          {/*
            Above 1 500 MAD in cash, the seat is held against a promise from
            somebody nobody has charged. A no-show costs the operator the seat,
            the fuel and the guide's morning, and there is nothing to charge
            afterwards — so the desk takes something first, and says here what it
            was (RG-163).

            Recorded, not taken: no card-imprint provider is contracted, and the
            recourse that actually exists is the establishment's own.
          */}
          {needsGuarantee ? (
            <fieldset className="stack">
              <legend>Garantie exigée au-delà de 1 500 MAD</legend>
              <div className="segmented">
                {(Object.keys(GUARANTEE_LABEL) as GuaranteeKind[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setGuaranteeKind(option)}
                    aria-pressed={guaranteeKind === option}
                  >
                    {GUARANTEE_LABEL[option]}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="guaranteeReference">Référence</label>
                <input
                  id="guaranteeReference"
                  name="guaranteeReference"
                  required
                  autoComplete="off"
                  placeholder="N° de folio, de reçu ou de ticket terminal"
                />
              </div>
            </fieldset>
          ) : null}

          {book.isError ? (
            <p role="alert" className="error">
              {book.error instanceof ApiRequestError
                ? book.error.detail.message
                : 'La réservation n’a pas abouti. Le départ est peut-être complet.'}
            </p>
          ) : null}

          <div className="actions">
            <button type="submit" disabled={book.isPending}>
              {book.isPending ? 'Réservation…' : 'Réserver'}
            </button>
            <button type="button" onClick={onCancel} className="secondary">
              Retour
            </button>
          </div>
        </form>

        <aside className="panel summary" aria-label="Départ choisi">
          <dl className="record">
            <dt>Départ</dt>
            <dd>{formatTime(result.startsAt)}</dd>
            <dt>Ville</dt>
            <dd>{result.city}</dd>
            <dt>Personnes</dt>
            <dd>{pax}</dd>
            <dt>Total</dt>
            <dd>
              <strong>{money(result.totalCents)}</strong>
            </dd>
            <dt>Vous</dt>
            <dd className="commission">{money(result.hotelCommissionCents)}</dd>
          </dl>
        </aside>
      </div>
    </section>
  );
}

/** Moroccan local time: the departure is here, whatever the terminal's clock says. */
function formatTime(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Casablanca',
  }).format(new Date(iso));
}

/** The hour alone: the list already covers a single day. */
function formatHour(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Casablanca',
  }).format(new Date(iso));
}

function money(cents: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'MAD',
    maximumFractionDigits: 0,
  }).format(cents / 100);
}
