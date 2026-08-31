import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Establishment management (EF-297).
 *
 * The hotel-network endpoints under `/concierge/establishment/*` are the
 * establishment's own view of itself, gated by a `HOTEL_USER` token. Nothing
 * anywhere let the platform side approve a new signup or change what it is
 * billed — this is that missing admin surface, not a duplicate of the
 * establishment's own screens.
 */

interface Hotel {
  id: string;
  name: string;
  city: string;
  type: string;
  status: string;
  billingModel: string;
  rebateRateBps: number;
  accessSlug: string;
  createdAt: string;
}

const STATUS_LABEL: Record<string, string> = {
  PENDING: 'En attente',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspendue',
};

const BILLING_LABEL: Record<string, string> = {
  COMMISSION_REBATE: 'Commission + rétrocession',
  SUBSCRIPTION: 'Abonnement',
};

export function HotelsPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [billingModel, setBillingModel] = useState<'COMMISSION_REBATE' | 'SUBSCRIPTION'>(
    'COMMISSION_REBATE',
  );
  const [rebateRateBps, setRebateRateBps] = useState('800');

  const hotels = useQuery({
    queryKey: ['hotels'],
    queryFn: () => api<Hotel[]>('/admin/hotels'),
  });

  const setStatus = useMutation({
    mutationFn: (input: { id: string; status: 'ACTIVE' | 'SUSPENDED' }) =>
      api(`/admin/hotels/${input.id}/status`, { method: 'POST', body: { status: input.status } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['hotels'] }),
  });

  const setBilling = useMutation({
    mutationFn: (input: { id: string; billingModel: string; rebateRateBps?: number }) =>
      api(`/admin/hotels/${input.id}/billing`, { method: 'POST', body: input }),
    onSuccess: () => {
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ['hotels'] });
    },
  });

  return (
    <section>
      <h2>Établissements</h2>

      <p className="muted">
        Activer un établissement l’autorise à ouvrir des sessions de réception ; le modèle de
        facturation est fixé au contrat, jamais par réservation (RG-231).
      </p>

      {hotels.isPending ? <p role="status">Chargement…</p> : null}

      <ul className="findings">
        {(hotels.data ?? []).map((hotel) => (
          <li key={hotel.id}>
            <strong>{hotel.name}</strong>
            <span className="muted">{STATUS_LABEL[hotel.status] ?? hotel.status}</span>
            <span className="muted">
              {hotel.city} · {BILLING_LABEL[hotel.billingModel] ?? hotel.billingModel}
              {hotel.billingModel === 'COMMISSION_REBATE'
                ? ` (${(hotel.rebateRateBps / 100).toFixed(2)} % du brut)`
                : ''}{' '}
              · /c/{hotel.accessSlug}
            </span>

            <span className="actions">
              {hotel.status !== 'ACTIVE' ? (
                <button
                  type="button"
                  disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ id: hotel.id, status: 'ACTIVE' })}
                >
                  Activer
                </button>
              ) : (
                <button
                  type="button"
                  className="secondary"
                  disabled={setStatus.isPending}
                  onClick={() => setStatus.mutate({ id: hotel.id, status: 'SUSPENDED' })}
                >
                  Suspendre
                </button>
              )}

              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEditing(hotel.id);
                  setBillingModel(hotel.billingModel as 'COMMISSION_REBATE' | 'SUBSCRIPTION');
                  setRebateRateBps(String(hotel.rebateRateBps));
                }}
              >
                Facturation
              </button>
            </span>

            {editing === hotel.id ? (
              <span className="actions">
                <label htmlFor={`billing-model-${hotel.id}`}>Modèle</label>
                <select
                  id={`billing-model-${hotel.id}`}
                  value={billingModel}
                  onChange={(event) =>
                    setBillingModel(event.target.value as 'COMMISSION_REBATE' | 'SUBSCRIPTION')
                  }
                >
                  <option value="COMMISSION_REBATE">Commission + rétrocession</option>
                  <option value="SUBSCRIPTION">Abonnement</option>
                </select>

                {billingModel === 'COMMISSION_REBATE' ? (
                  <>
                    <label htmlFor={`rebate-${hotel.id}`}>Rétrocession (points de base)</label>
                    <input
                      id={`rebate-${hotel.id}`}
                      type="number"
                      min={0}
                      max={2200}
                      value={rebateRateBps}
                      onChange={(event) => setRebateRateBps(event.target.value)}
                    />
                  </>
                ) : null}

                <button
                  type="button"
                  disabled={setBilling.isPending}
                  onClick={() =>
                    setBilling.mutate({
                      id: hotel.id,
                      billingModel,
                      ...(billingModel === 'COMMISSION_REBATE'
                        ? { rebateRateBps: Number(rebateRateBps) }
                        : {}),
                    })
                  }
                >
                  Enregistrer
                </button>
                <button type="button" className="secondary" onClick={() => setEditing(null)}>
                  Annuler
                </button>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
