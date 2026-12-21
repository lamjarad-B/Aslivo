import { currentRole, canOperate } from '@/lib/api';
import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { ListState } from '@/components/list-state';
import { PageHead } from '@/components/page-head';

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
  ACTIVE: 'Actif',
  SUSPENDED: 'Suspendu',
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
      <PageHead
        title="Établissements"
        lead="Activer un établissement l’autorise à ouvrir des sessions de réception. Le modèle de facturation est fixé au contrat, jamais par réservation (RG-231)."
      />

      <ListState query={hotels} empty="Aucun établissement." />

      {hotels.data && hotels.data.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Établissement</th>
                <th scope="col">Statut</th>
                <th scope="col">Facturation</th>
                <th scope="col">Adresse du comptoir</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {hotels.data.map((hotel) => (
                <Fragment key={hotel.id}>
                  <tr className={editing === hotel.id ? 'selected' : undefined}>
                    <th scope="row">
                      <span className="cell-main">{hotel.name}</span>
                      <span className="cell-sub">{hotel.city}</span>
                    </th>
                    <td>
                      <span
                        className={
                          hotel.status === 'ACTIVE'
                            ? 'status on'
                            : hotel.status === 'PENDING'
                              ? 'status due'
                              : 'status off'
                        }
                      >
                        {STATUS_LABEL[hotel.status] ?? hotel.status}
                      </span>
                    </td>
                    <td>
                      {BILLING_LABEL[hotel.billingModel] ?? hotel.billingModel}
                      {hotel.billingModel === 'COMMISSION_REBATE' ? (
                        <span className="cell-sub">
                          {(hotel.rebateRateBps / 100).toLocaleString('fr-FR')} % du brut
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <code>/c/{hotel.accessSlug}</code>
                    </td>
                    <td>
                      <div className="actions" hidden={!canOperate()}>
                        <button
                          type="button"
                          className="secondary"
                          hidden={currentRole() !== 'ADMIN'}
                          aria-expanded={editing === hotel.id}
                          onClick={() => {
                            setEditing(hotel.id);
                            setBillingModel(
                              hotel.billingModel as 'COMMISSION_REBATE' | 'SUBSCRIPTION',
                            );
                            setRebateRateBps(String(hotel.rebateRateBps));
                          }}
                        >
                          Facturation
                        </button>

                        {!canOperate() ? null : hotel.status !== 'ACTIVE' ? (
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
                      </div>
                    </td>
                  </tr>

                  {editing === hotel.id ? (
                    <tr className="dossier">
                      <td colSpan={5}>
                        <div className="toolbar">
                          <div className="field">
                            <label htmlFor={`billing-model-${hotel.id}`}>Modèle</label>
                            <select
                              id={`billing-model-${hotel.id}`}
                              value={billingModel}
                              onChange={(event) =>
                                setBillingModel(
                                  event.target.value as 'COMMISSION_REBATE' | 'SUBSCRIPTION',
                                )
                              }
                            >
                              <option value="COMMISSION_REBATE">Commission + rétrocession</option>
                              <option value="SUBSCRIPTION">Abonnement</option>
                            </select>
                          </div>

                          {billingModel === 'COMMISSION_REBATE' ? (
                            <div className="field">
                              <label htmlFor={`rebate-${hotel.id}`}>
                                Rétrocession (points de base)
                              </label>
                              <input
                                id={`rebate-${hotel.id}`}
                                type="number"
                                min={0}
                                max={2200}
                                value={rebateRateBps}
                                onChange={(event) => setRebateRateBps(event.target.value)}
                              />
                            </div>
                          ) : null}

                          <button
                            type="button"
                            disabled={
                              setBilling.isPending ||
                              (billingModel === 'COMMISSION_REBATE' &&
                                (!rebateRateBps.trim() ||
                                  !Number.isInteger(Number(rebateRateBps)) ||
                                  Number(rebateRateBps) < 0 ||
                                  Number(rebateRateBps) > 10000))
                            }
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
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => setEditing(null)}
                          >
                            Annuler
                          </button>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
