import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';

/**
 * Displayed currencies (EF-165, RG-164).
 *
 * Rates are typed here by a person, not fetched from a feed. A displayed price
 * is a commercial commitment: a feed that moves 4 % on a Tuesday afternoon
 * changes what every visitor is quoted, with a rate nobody chose, and the first
 * anyone hears of it is a complaint. The margin over the reference rate is a
 * pricing decision that RG-164 requires the site to show — a margin that
 * follows an automatic rate is a fee whose size nobody in the company can
 * state.
 *
 * The cost of that choice is staleness, so the site refuses it rather than
 * hiding it: a rate untouched for a fortnight stops being offered, and the
 * catalogue quotes dirhams. This page says how old each one is, in days,
 * because that is the number this screen exists to keep small.
 */

const MAX_AGE_DAYS = 14;

/** What is sent. `updatedAt` is the server's to set, never the client's. */
interface FxRateInput {
  currency: string;
  referenceRate: string;
  marginBps: number;
  enabled: boolean;
}

interface FxRate extends FxRateInput {
  updatedAt: string;
}

function ageInDays(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
}

export function CurrenciesPage() {
  const queryClient = useQueryClient();

  const rates = useQuery({
    queryKey: ['fx-rates'],
    queryFn: () => api<FxRate[]>('/admin/fx-rates'),
  });

  const save = useMutation({
    mutationFn: (input: FxRateInput) =>
      api(`/admin/fx-rates/${input.currency}`, {
        method: 'PUT',
        body: {
          currency: input.currency,
          referenceRate: input.referenceRate,
          marginBps: input.marginBps,
          enabled: input.enabled,
        },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['fx-rates'] }),
  });

  return (
    <section>
      <h2>Devises d’affichage</h2>

      <p className="muted">
        Les prix sont facturés et réglés en dirhams. Ces taux ne servent qu’à afficher un montant
        indicatif au voyageur, avec sa marge, qui lui est toujours montrée. Un taux non confirmé
        depuis {MAX_AGE_DAYS} jours cesse d’être proposé : le site revient au dirham.
      </p>

      {save.isError ? (
        <p className="notice error" role="alert">
          {save.error instanceof ApiRequestError ? save.error.message : 'Enregistrement refusé.'}
        </p>
      ) : null}

      <RateForm
        onSubmit={(rate) => save.mutate(rate)}
        pending={save.isPending}
        existing={rates.data ?? []}
      />

      {rates.isPending ? <p role="status">Chargement…</p> : null}
      {rates.data?.length === 0 ? <p>Aucune devise d’affichage.</p> : null}

      <ul className="findings">
        {(rates.data ?? []).map((rate) => {
          const age = ageInDays(rate.updatedAt);
          const stale = age >= MAX_AGE_DAYS;

          return (
            <li key={rate.currency}>
              <strong>{rate.currency}</strong>
              <span className="amount">
                {(Number(rate.referenceRate) * (1 + rate.marginBps / 10_000)).toFixed(4)}
              </span>
              <span className="muted">
                taux de référence {rate.referenceRate} · marge {(rate.marginBps / 100).toFixed(2)} %
                · confirmé il y a {age} jour(s)
                {stale ? ' — plus affiché' : ''}
                {rate.enabled ? '' : ' — désactivée'}
              </span>
              <span className="actions">
                {/*
                  Confirming a rate that has not changed is a real act: it is
                  what keeps it out of the staleness window, and it is the most
                  common thing anybody will do on this page.
                */}
                <button
                  type="button"
                  className="secondary"
                  disabled={save.isPending}
                  onClick={() => save.mutate(rate)}
                >
                  Confirmer
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={save.isPending}
                  onClick={() => save.mutate({ ...rate, enabled: !rate.enabled })}
                >
                  {rate.enabled ? 'Désactiver' : 'Réactiver'}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RateForm({
  onSubmit,
  pending,
  existing,
}: {
  onSubmit: (rate: FxRateInput) => void;
  pending: boolean;
  existing: FxRate[];
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const currency = String(form.get('currency') ?? '')
          .trim()
          .toUpperCase();

        onSubmit({
          currency,
          // Sent as the string that was typed. Passing it through a float first
          // would round 0.093 to something that is not 0.093, on a number that
          // multiplies every price on the site.
          referenceRate: String(form.get('referenceRate') ?? '').trim(),
          marginBps: Math.round(Number(form.get('marginPercent') ?? 0) * 100),
          enabled: true,
        });
        event.currentTarget.reset();
      }}
    >
      <fieldset>
        <legend>Fixer un taux</legend>

        <label>
          Devise (ISO 4217)
          <input
            name="currency"
            required
            maxLength={3}
            pattern="[A-Za-z]{3}"
            placeholder="EUR"
            list="known-currencies"
          />
        </label>

        <datalist id="known-currencies">
          {existing.map((rate) => (
            <option key={rate.currency} value={rate.currency} />
          ))}
        </datalist>

        <label>
          Unités pour 1 MAD
          <input
            name="referenceRate"
            required
            inputMode="decimal"
            pattern="\d+(\.\d{1,6})?"
            placeholder="0.093"
          />
        </label>

        <label>
          Marge de change (%)
          <input
            name="marginPercent"
            required
            type="number"
            min={0}
            max={10}
            step={0.05}
            defaultValue={0}
          />
        </label>

        <button type="submit" disabled={pending}>
          Enregistrer
        </button>
      </fieldset>
    </form>
  );
}
