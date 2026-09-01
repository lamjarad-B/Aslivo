import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { money } from '@/lib/format';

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
  PLATFORM: 'Financée par la plateforme',
  OPERATOR: 'Financée par l’opérateur',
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
      <h2>Codes promotionnels</h2>

      <p className="muted">
        Le coût affiché est celui supporté par la plateforme. Sur une campagne cofinancée, la part
        opérateur n’y figure pas : elle n’est pas une dépense de la plateforme.
      </p>

      <button type="button" onClick={() => setCreating((current) => !current)}>
        {creating ? 'Fermer' : 'Nouvelle campagne'}
      </button>

      {creating ? <NewPromotionForm onDone={() => setCreating(false)} /> : null}

      {promotions.isPending ? <p role="status">Chargement…</p> : null}
      {promotions.data?.length === 0 ? <p>Aucune campagne.</p> : null}

      <ul className="findings">
        {(promotions.data ?? []).map((promotion) => (
          <li key={promotion.id}>
            <strong>
              {promotion.code} — {promotion.label}
            </strong>
            <span className="amount">{money(-promotion.platformSpentCents)}</span>
            <span className="muted">
              {promotion.rateBps !== null
                ? `${(promotion.rateBps / 100).toFixed(2)} %`
                : money(promotion.amountCents ?? 0)}{' '}
              · {FUNDING_LABEL[promotion.funding] ?? promotion.funding}
              {promotion.funding === 'SHARED'
                ? ` (${(promotion.operatorFundedBps / 100).toFixed(0)} % opérateur)`
                : ''}{' '}
              · {promotion.redemptions}
              {promotion.maxRedemptions === null ? '' : `/${promotion.maxRedemptions}`}{' '}
              utilisation(s)
              {promotion.validTo ? ` · jusqu’au ${promotion.validTo.slice(0, 10)}` : ''} ·{' '}
              {promotion.active ? 'active' : 'inactive'}
            </span>
            <span className="actions">
              <button
                type="button"
                className="secondary"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate({ id: promotion.id, active: !promotion.active })}
              >
                {promotion.active ? 'Désactiver' : 'Réactiver'}
              </button>
            </span>
          </li>
        ))}
      </ul>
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
      <label htmlFor="code">Code</label>
      <input id="code" name="code" required placeholder="BIENVENUE10" />

      <label htmlFor="label">Intitulé</label>
      <input id="label" name="label" required placeholder="Lancement Marrakech" />

      <label htmlFor="measure">Type de remise</label>
      <select
        id="measure"
        value={measure}
        onChange={(event) => setMeasure(event.target.value as 'rate' | 'amount')}
      >
        <option value="rate">Pourcentage</option>
        <option value="amount">Montant fixe</option>
      </select>

      {measure === 'rate' ? (
        <>
          <label htmlFor="rate">Remise (%)</label>
          <input id="rate" name="rate" type="number" min={0.01} max={100} step={0.01} required />
        </>
      ) : (
        <>
          <label htmlFor="amount">Remise (MAD)</label>
          <input id="amount" name="amount" type="number" min={1} step={1} required />
        </>
      )}

      <label htmlFor="validTo">Fin de validité</label>
      <input id="validTo" name="validTo" type="date" />

      <label htmlFor="maxRedemptions">Plafond d’utilisations (vide = illimité)</label>
      <input id="maxRedemptions" name="maxRedemptions" type="number" min={1} />

      <label htmlFor="funding">Financement</label>
      <select
        id="funding"
        value={funding}
        onChange={(event) => setFunding(event.target.value as 'PLATFORM' | 'OPERATOR' | 'SHARED')}
      >
        <option value="PLATFORM">Plateforme</option>
        <option value="OPERATOR">Opérateur</option>
        <option value="SHARED">Cofinancée</option>
      </select>

      {funding === 'SHARED' ? (
        <>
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
        </>
      ) : null}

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
