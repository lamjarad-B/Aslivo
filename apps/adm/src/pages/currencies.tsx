import { currentRole } from '@/lib/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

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
      <PageHead
        title="Devises d’affichage"
        lead={`Les prix sont facturés et réglés en dirhams. Ces taux ne servent qu’à afficher un montant indicatif au voyageur, avec sa marge, qui lui est toujours montrée. Un taux non confirmé depuis ${MAX_AGE_DAYS} jours cesse d’être proposé : le site revient au dirham.`}
      />

      {save.isError ? (
        <p className="error" role="alert">
          {save.error instanceof ApiRequestError ? save.error.message : 'Enregistrement refusé.'}
        </p>
      ) : null}

      <ListState query={rates} empty="Aucune devise d’affichage." />

      {rates.data && rates.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Devise</th>
                <th scope="col">Sur le site</th>
                <th scope="col">Dernière confirmation</th>
                <th scope="col" className="amount">
                  Taux de référence
                </th>
                <th scope="col" className="amount">
                  Marge
                </th>
                <th scope="col" className="amount">
                  Taux affiché
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rates.data.map((rate) => {
                const age = ageInDays(rate.updatedAt);
                const stale = age >= MAX_AGE_DAYS;

                return (
                  <tr key={rate.currency}>
                    <th scope="row" className="strong">
                      {rate.currency}
                    </th>
                    <td>
                      {!rate.enabled ? (
                        <span className="status off">Désactivée</span>
                      ) : stale ? (
                        <span className="status due">Périmée, plus affichée</span>
                      ) : (
                        <span className="status on">Affichée</span>
                      )}
                    </td>
                    <td>{age === 0 ? 'Aujourd’hui' : `Il y a ${age} jour(s)`}</td>
                    <td className="amount">{rate.referenceRate}</td>
                    <td className="amount">{(rate.marginBps / 100).toFixed(2)} %</td>
                    <td className="amount">
                      {(Number(rate.referenceRate) * (1 + rate.marginBps / 10_000)).toFixed(4)}
                    </td>
                    <td>
                      {currentRole() === 'ADMIN' && (
                        <div className="actions">
                          {/*
                          Confirming a rate that has not changed is a real act: it
                          is what keeps it out of the staleness window, and it is
                          the most common thing anybody will do on this page.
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
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {currentRole() === 'ADMIN' && (
        <RateForm
          onSubmit={(rate) => save.mutate(rate)}
          pending={save.isPending}
          existing={rates.data ?? []}
        />
      )}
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
      className="panel"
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
      <h2>Fixer un taux</h2>

      <div className="form-grid">
        <div>
          <label htmlFor="currency">Devise (ISO 4217)</label>
          <input
            id="currency"
            name="currency"
            required
            maxLength={3}
            pattern="[A-Za-z]{3}"
            placeholder="EUR"
            list="known-currencies"
          />
          <datalist id="known-currencies">
            {existing.map((rate) => (
              <option key={rate.currency} value={rate.currency} />
            ))}
          </datalist>
        </div>

        <div>
          <label htmlFor="referenceRate">Unités pour 1 MAD</label>
          <input
            id="referenceRate"
            name="referenceRate"
            required
            inputMode="decimal"
            pattern="\d+(\.\d{1,6})?"
            placeholder="0.093"
          />
        </div>

        <div>
          <label htmlFor="marginPercent">Marge de change (%)</label>
          <input
            id="marginPercent"
            name="marginPercent"
            required
            type="number"
            min={0}
            max={10}
            step={0.05}
            defaultValue={0}
          />
        </div>
      </div>

      <button type="submit" disabled={pending}>
        Enregistrer
      </button>
    </form>
  );
}
