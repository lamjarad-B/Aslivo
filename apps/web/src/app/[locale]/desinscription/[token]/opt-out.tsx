'use client';
import { useState } from 'react';
export function OptOut({ token }: { token: string }) {
  const [state, setState] = useState<'ready' | 'pending' | 'done' | 'error'>('ready');
  if (state === 'done') return <p role="status">Votre désinscription est enregistrée.</p>;
  return (
    <>
      <p>Confirmez pour ne plus recevoir de suggestions avant votre arrivée.</p>
      <button
        className="btn"
        disabled={state === 'pending'}
        onClick={async () => {
          setState('pending');
          try {
            const response = await fetch(
              `${process.env.NEXT_PUBLIC_API_URL ?? ''}/api/v1/concierge/prearrival/opt-out`,
              {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ token }),
              },
            );
            setState(response.ok ? 'done' : 'error');
          } catch {
            setState('error');
          }
        }}
      >
        Me désinscrire
      </button>
      {state === 'error' && <p role="alert">La demande a échoué. Réessayez.</p>}
    </>
  );
}
