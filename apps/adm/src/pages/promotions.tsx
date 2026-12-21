import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { day, price } from '@/lib/format';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

/**
 * Promotional campaigns (EF-303).
 *
 * `promotions` and `ResourceService.createPromotion` have existed since Phase
 * 17 with nothing that ever called them: a code could be quoted and redeemed,
 * but never created — the table was reachable only by hand.
 *
 * The cost shown is what the **platform** bore, not the headline discount. A
 * co-funded campaign's operator share is somebody else's cost, and summing the
 * two would overstate every campaign on this page.
 *
 * Campaigns are switched off, never deleted: `promotion_redemptions` references
 * them, and an order priced under a code has to stay explicable after the
 * campaign ends.
 */

interface Promotion {
  id: string;
  code: string;
  label: string;
  rateBps: number | null;
  amountCents: number | null;
  validFrom: string | null;
  validTo: string | null;
  maxRedemptions: number | null;
  redemptions: number;
  funding: string;
  operatorFundedBps: number;
  active: boolean;
  platformSpentCents: number;
}

const FUNDING_LABEL: Record<string, string> = {
  PLATFORM: 'Plateforme',
  OPERATOR: 'Opérateur',
  SHARED: 'Cofinancée',
};

export function PromotionsPage() {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);

  const promotions = useQuery({
    queryKey: ['promotions'],
    queryFn: () => api<Promotion[]>('/admin/promotions'),
  });

  const toggle = useMutation({
    mutationFn: (input: { id: string; active: boolean }) =>
      api(`/admin/promotions/${input.id}/active`, {
        method: 'POST',
        body: { active: input.active },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['promotions'] }),
  });

  return (
    <section>
      <PageHead
        title="Codes promotionnels"
        lead="Le coût affiché est celui supporté par la plateforme. Sur une campagne cofinancée, la part opérateur n’y figure pas : elle n’est pas une dépense de la plateforme."
      >
        <button
          type="button"
          className={creating ? 'secondary' : undefined}
          aria-expanded={creating}
          onClick={() => setCreating((current) => !current)}
        >
          {creating ? 'Fermer' : 'Nouvelle campagne'}
        </button>
      </PageHead>

      {creating ? <NewPromotionForm onDone={() => setCreating(false)} /> : null}

      <ListState query={promotions} empty="Aucune campagne." />

      {promotions.data && promotions.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Campagne</th>
                <th scope="col">Statut</th>
                <th scope="col">Financement</th>
                <th scope="col">Fin de validité</th>
                <th scope="col" className="amount">
                  Remise
                </th>
                <th scope="col" className="amount">
                  Utilisations
                </th>
                <th scope="col" className="amount">
                  Coût plateforme
                </th>
                <th scope="col">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {promotions.data.map((promotion) => (
                <tr key={promotion.id}>
                  <th scope="row">
                    <span className="cell-main">{promotion.code}</span>
                    <span className="cell-sub">{promotion.label}</span>
                  </th>
                  <td>
                    <span className={promotion.active ? 'status on' : 'status off'}>
                      {promotion.active ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td>
                    {FUNDING_LABEL[promotion.funding] ?? promotion.funding}
                    {promotion.funding === 'SHARED' ? (
                      <span className="cell-sub">
                        {(promotion.operatorFundedBps / 100).toFixed(0)} % opérateur
                      </span>
                    ) : null}
                  </td>
                  <td className="nowrap">
                    {promotion.validTo ? day(promotion.validTo.slice(0, 10)) : 'Sans fin'}
                  </td>
                  <td className="amount">
                    {promotion.rateBps !== null
                      ? `${(promotion.rateBps / 100).toLocaleString('fr-FR')} %`
                      : price(promotion.amountCents ?? 0)}
                  </td>
                  <td className="amount">
                    {promotion.redemptions}
                    {promotion.maxRedemptions === null ? '' : `/${promotion.maxRedemptions}`}
                  </td>
                  <td className="amount">{price(promotion.platformSpentCents)}</td>
                  <td>
                    <div className="actions">
                      <button
                        type="button"
                        className="secondary"
                        disabled={toggle.isPending}
                        onClick={() =>
                          toggle.mutate({ id: promotion.id, active: !promotion.active })
                        }
                      >
                        {promotion.active ? 'Désactiver' : 'Réactiver'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function NewPromotionForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [measure, setMeasure] = useState<'rate' | 'amount'>('rate');
  const [funding, setFunding] = useState<'PLATFORM' | 'OPERATOR' | 'SHARED'>('PLATFORM');

  const create = useMutation({
    mutationFn: (form: FormData) => {
      const rate = Number(form.get('rate'));
      const amount = Number(form.get('amount'));
      const validTo = String(form.get('validTo') ?? '');
      const maxRedemptions = Number(form.get('maxRedemptions'));

      return api('/admin/promotions', {
        method: 'POST',
        body: {
          code: String(form.get('code') ?? ''),
          label: String(form.get('label') ?? ''),
          ...(measure === 'rate'
            ? { rateBps: Math.round(rate * 100) }
            : { amountCents: Math.round(amount * 100) }),
          // Sent as an instant, which is what the schema asks for: a campaign
          // ends at the close of the day somebody typed, not at its midnight
          // start — the version of this a traveller discovers is a code that
          // stopped working a day early.
          ...(validTo ? { validTo: new Date(`${validTo}T23:59:59Z`).toISOString() } : {}),
          ...(maxRedemptions > 0 ? { maxRedemptions } : {}),
          funding,
          operatorFundedBps:
            funding === 'SHARED' ? Math.round(Number(form.get('operatorShare')) * 100) : 0,
        },
      });
    },
    onSuccess: () => {
      onDone();
      void queryClient.invalidateQueries({ queryKey: ['promotions'] });
    },
  });

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate(new FormData(event.currentTarget));
      }}
    >
      <h2>Nouvelle campagne</h2>

      <div className="form-grid">
        <div>
          <label htmlFor="code">Code</label>
          <input id="code" name="code" required placeholder="BIENVENUE10" />
        </div>

        <div>
          <label htmlFor="label">Intitulé</label>
          <input id="label" name="label" required placeholder="Lancement Marrakech" />
        </div>

        <div>
          <label htmlFor="measure">Type de remise</label>
          <select
            id="measure"
            value={measure}
            onChange={(event) => setMeasure(event.target.value as 'rate' | 'amount')}
          >
            <option value="rate">Pourcentage</option>
            <option value="amount">Montant fixe</option>
          </select>
        </div>

        {measure === 'rate' ? (
          <div>
            <label htmlFor="rate">Remise (%)</label>
            <input id="rate" name="rate" type="number" min={0.01} max={100} step={0.01} required />
          </div>
        ) : (
          <div>
            <label htmlFor="amount">Remise (MAD)</label>
            <input id="amount" name="amount" type="number" min={1} step={1} required />
          </div>
        )}

        <div>
          <label htmlFor="validTo">Fin de validité</label>
          <input id="validTo" name="validTo" type="date" />
        </div>

        <div>
          <label htmlFor="maxRedemptions">Plafond d’utilisations</label>
          <input id="maxRedemptions" name="maxRedemptions" type="number" min={1} />
          <p className="hint">Vide : illimité.</p>
        </div>

        <div>
          <label htmlFor="funding">Financement</label>
          <select
            id="funding"
            value={funding}
            onChange={(event) =>
              setFunding(event.target.value as 'PLATFORM' | 'OPERATOR' | 'SHARED')
            }
          >
            <option value="PLATFORM">Plateforme</option>
            <option value="OPERATOR">Opérateur</option>
            <option value="SHARED">Cofinancée</option>
          </select>
        </div>

        {funding === 'SHARED' ? (
          <div>
            <label htmlFor="operatorShare">Part opérateur (% de la remise)</label>
            <input
              id="operatorShare"
              name="operatorShare"
              type="number"
              min={1}
              max={100}
              defaultValue={50}
              required
            />
          </div>
        ) : null}
      </div>

      <button type="submit" disabled={create.isPending}>
        Créer la campagne
      </button>

      {create.isError ? (
        <p role="alert" className="error">
          {create.error instanceof ApiRequestError
            ? create.error.detail.message
            : 'La campagne n’a pas pu être créée.'}
        </p>
      ) : null}
    </form>
  );
}
