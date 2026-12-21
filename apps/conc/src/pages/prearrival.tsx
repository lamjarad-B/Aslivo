import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';

/**
 * Importing an arrival list (EF-240).
 *
 * The backend has been complete since the hotel-network work — the import, the
 * legal basis recorded with it, the J-5 job, the nightly purge — and no screen
 * ever reached it. This is that screen.
 *
 * Two things it is built around, and both are the reason it looks like this
 * rather than like a file picker.
 *
 * **The list is the establishment's, processed on their behalf.** These are
 * their guests, who gave their details to them and have never heard of Aslivo.
 * So the legal basis is not a checkbox at the bottom: it is a required choice
 * with a required reference, at the top, before the names — and it is what the
 * import records alongside the batch. An establishment that cannot say why they
 * are allowed to send this list should discover that here rather than after two
 * thousand people have been messaged.
 *
 * **The parsing happens in the browser.** A pasted export is read, mapped and
 * shown back as rows before anything is sent, because the alternative is
 * uploading two thousand guests and finding out afterwards that the columns
 * were in a different order. Nothing leaves this page until somebody has
 * looked at what it understood.
 */

const BASES = [
  {
    value: 'HOTEL_BOOKING_CONSENT',
    label: 'Consentement recueilli à la réservation',
    hint: 'Vos conditions de réservation prévoient explicitement ces messages.',
  },
  {
    value: 'LEGITIMATE_INTEREST',
    label: 'Intérêt légitime',
    hint: 'Vous avez formalisé l’analyse : référencez-la ci-dessous.',
  },
  {
    value: 'GUEST_REQUEST',
    label: 'Demande du client',
    hint: 'Le client a demandé des suggestions d’activités.',
  },
] as const;

type Basis = (typeof BASES)[number]['value'];

interface Row {
  fullName: string;
  phone?: string;
  email?: string;
  language: 'fr' | 'en' | 'es' | 'ar';
  arrivalDate: string;
  departureDate?: string;
}

interface ParseResult {
  rows: Row[];
  rejected: { line: number; reason: string }[];
}

const LANGUAGES = new Set(['fr', 'en', 'es', 'ar']);

/**
 * Reads a pasted export.
 *
 * Semicolons and commas both, because a French Excel writes one and everything
 * else writes the other, and an establishment pasting from their PMS should not
 * have to know which they have. Quoted fields are honoured — a guest called
 * "Dupont, Jean" is not two columns.
 *
 * Rejected lines are returned rather than dropped. A silent skip is how an
 * establishment sends four hundred messages believing they sent five hundred.
 */
function parse(text: string): ParseResult {
  const rows: Row[] = [];
  const rejected: { line: number; reason: string }[] = [];
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');

  lines.forEach((line, index) => {
    const number = index + 1;
    const cells = splitLine(line);

    // A header row, recognised rather than rejected: every export has one, and
    // reporting it as an error trains people to ignore the error list.
    if (index === 0 && /nom|name|arriv/i.test(cells[0] ?? '') && !/^\d/.test(cells[3] ?? '')) {
      return;
    }

    const [fullName, phone, email, arrivalDate, departureDate, language] = cells;

    if (!fullName || fullName.trim().length < 2) {
      rejected.push({ line: number, reason: 'Nom manquant' });
      return;
    }

    if (!phone?.trim() && !email?.trim()) {
      rejected.push({ line: number, reason: 'Ni téléphone ni courriel' });
      return;
    }

    if (!arrivalDate || !/^\d{4}-\d{2}-\d{2}$/.test(arrivalDate.trim())) {
      rejected.push({ line: number, reason: 'Date d’arrivée attendue au format AAAA-MM-JJ' });
      return;
    }

    const chosen = (language ?? '').trim().toLowerCase();

    rows.push({
      fullName: fullName.trim(),
      ...(phone?.trim() ? { phone: phone.trim() } : {}),
      ...(email?.trim() ? { email: email.trim() } : {}),
      language: LANGUAGES.has(chosen) ? (chosen as Row['language']) : 'fr',
      arrivalDate: arrivalDate.trim(),
      ...(departureDate?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(departureDate.trim())
        ? { departureDate: departureDate.trim() }
        : {}),
    });
  });

  return { rows, rejected };
}

/** One line, split on whichever separator it uses, respecting quotes. */
function splitLine(line: string): string[] {
  const separator = line.split(';').length > line.split(',').length ? ';' : ',';
  const cells: string[] = [];
  let current = '';
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];

    if (character === '"') {
      // A doubled quote inside a quoted field is one literal quote.
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }

    if (character === separator && !quoted) {
      cells.push(current);
      current = '';
      continue;
    }

    current += character;
  }

  cells.push(current);
  return cells;
}

export function PrearrivalPage() {
  const [basis, setBasis] = useState<Basis>('HOTEL_BOOKING_CONSENT');
  const [reference, setReference] = useState('');
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParseResult | null>(null);

  const send = useMutation({
    mutationFn: (rows: Row[]) =>
      api<{ batchId: string; imported: number; skippedOptOut: number }>(
        '/concierge/prearrival/import',
        {
          method: 'POST',
          body: { consentBasis: basis, consentReference: reference.trim(), guests: rows },
        },
      ),
    onSuccess: () => {
      // The list is cleared on success, deliberately. It holds two thousand
      // people's names and telephone numbers, and leaving it in a textarea on
      // a reception desk's shared screen is the wrong end of the whole reason
      // this page records a legal basis at all.
      setText('');
      setParsed(null);
    },
  });

  const chosen = BASES.find((entry) => entry.value === basis);

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Message avant l’arrivée</h1>
          <p className="lead">
            Vos clients reçoivent, cinq jours avant leur arrivée, une suggestion d’activités
            choisies par vous. Ce sont vos clients : Aslivo traite la liste pour votre compte, et
            chaque personne peut refuser d’un clic. Les coordonnées sont effacées trente jours après
            l’arrivée.
          </p>
        </div>
      </header>

      <div className="panel">
        <fieldset>
          <legend>Sur quelle base envoyez-vous ces messages ?</legend>

          {BASES.map((entry) => (
            <label key={entry.value} className="choice" htmlFor={`basis-${entry.value}`}>
              <input
                id={`basis-${entry.value}`}
                type="radio"
                name="basis"
                checked={basis === entry.value}
                onChange={() => setBasis(entry.value)}
              />
              {entry.label}
            </label>
          ))}

          <p className="hint">{chosen?.hint}</p>
        </fieldset>

        <div>
          <label htmlFor="reference">Référence de l’accord ou de l’analyse</label>
          <input
            id="reference"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="CGV art. 7, version du 12/03/2026"
            required
          />
          <p className="hint">
            Enregistrée avec l’import. C’est ce que vous produirez si un client, ou la CNDP, demande
            pourquoi il a reçu ce message.
          </p>
        </div>
      </div>

      <div className="panel">
        <div>
          <label htmlFor="list">Liste des arrivées</label>
          <textarea
            id="list"
            rows={10}
            aria-describedby="list-format"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setParsed(null);
            }}
          />
          <p className="hint" id="list-format">
            Collez l’export de votre PMS. Une ligne par personne :{' '}
            <code>nom ; téléphone ; courriel ; arrivée ; départ ; langue</code>. Les dates au format
            AAAA-MM-JJ. Le point-virgule et la virgule fonctionnent tous les deux.
          </p>
        </div>

        <button
          type="button"
          className="secondary"
          disabled={text.trim() === ''}
          onClick={() => setParsed(parse(text))}
        >
          Vérifier la liste
        </button>
      </div>

      {parsed ? (
        <>
          <p role="status" className={parsed.rejected.length > 0 ? 'notice alert' : 'notice ok'}>
            {parsed.rows.length} personne(s) reconnue(s)
            {parsed.rejected.length > 0 ? `, ${parsed.rejected.length} ligne(s) écartée(s)` : ''}.
          </p>

          {parsed.rejected.length > 0 ? (
            <ul className="rows">
              {parsed.rejected.map((entry) => (
                <li key={entry.line}>
                  <strong>Ligne {entry.line}</strong>
                  <span className="muted">{entry.reason}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {/*
            A sample, not the whole list. Two thousand rows on screen is not a
            check anybody performs; the first few are what catches columns in
            the wrong order, which is the mistake this step exists for.
          */}
          {parsed.rows.length > 0 ? (
            <div className="table-wrap">
              <table>
                <caption>Cinq premières lignes, telles qu’elles ont été comprises</caption>
                <thead>
                  <tr>
                    <th scope="col">Nom</th>
                    <th scope="col">Téléphone</th>
                    <th scope="col">Courriel</th>
                    <th scope="col">Arrivée</th>
                    <th scope="col">Langue</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.slice(0, 5).map((row, index) => (
                    <tr key={`${row.fullName}-${index}`}>
                      <th scope="row" className="strong">
                        {row.fullName}
                      </th>
                      <td>{row.phone ?? '—'}</td>
                      <td>{row.email ?? '—'}</td>
                      <td className="nowrap">{row.arrivalDate}</td>
                      <td>{row.language.toUpperCase()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <button
            type="button"
            disabled={send.isPending || parsed.rows.length === 0 || reference.trim().length < 4}
            onClick={() => send.mutate(parsed.rows)}
          >
            {send.isPending ? 'Import en cours…' : `Importer ${parsed.rows.length} personne(s)`}
          </button>
        </>
      ) : null}

      {send.isError ? (
        <p className="error" role="alert">
          {send.error instanceof ApiRequestError ? send.error.detail.message : 'Import refusé.'}
        </p>
      ) : null}

      {send.isSuccess ? (
        <p className="feedback-ok" role="status">
          {send.data.imported} personne(s) importée(s).
          {send.data.skippedOptOut > 0
            ? ` ${send.data.skippedOptOut} personne(s) avaient déjà refusé ces messages et ont été écartées.`
            : ''}
        </p>
      ) : null}
    </section>
  );
}
