import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api';
import { useTranslate, type TranslationKey } from '@/lib/i18n';
import {
  fetchDocumentLink,
  fetchProfile,
  uploadDocument,
  type DocumentType,
} from '@/lib/account-api';

/**
 * The compliance file (EF-201).
 *
 * The screen that decides whether an operator can sell at all: a missing or
 * expired piece withdraws every one of their experiences from the catalogue
 * automatically (RG-101, RG-102). So what is still missing is stated first and
 * by name, rather than left as a status badge somebody has to interpret.
 *
 * Nothing uploaded here becomes valid by being uploaded. A document arrives
 * PENDING and a person verifies it — which is the whole reason this platform's
 * compliance means something the international catalogues' does not.
 */

const DOC_TYPES: DocumentType[] = [
  'RC',
  'CIN',
  'RCP_INSURANCE',
  'RIB',
  'GUIDE_LICENSE',
  'AUTO_ENTREPRENEUR',
  'VEHICLE_PERMIT',
];

export function DocumentsPage() {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [docType, setDocType] = useState<DocumentType>('RC');
  const [file, setFile] = useState<File | null>(null);
  const [issuedAt, setIssuedAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');

  const profile = useQuery({ queryKey: ['profile'], queryFn: fetchProfile });

  const upload = useMutation({
    mutationFn: () =>
      uploadDocument({
        docType,
        file: file!,
        ...(issuedAt ? { issuedAt } : {}),
        ...(expiresAt ? { expiresAt } : {}),
      }),
    onSuccess: () => {
      setFile(null);
      setIssuedAt('');
      setExpiresAt('');
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
    },
  });

  if (profile.isLoading) return <p className="muted">{t('common.loading')}</p>;
  if (!profile.data) return <p className="error">{t('error.offline')}</p>;

  const missing = profile.data.missingDocuments;

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>{t('documents.title')}</h1>
          <p className="lead">{t('documents.intro')}</p>
        </div>
      </header>

      {missing.length > 0 ? (
        <p className="error">
          {t('documents.missing')} :{' '}
          {missing.map((type) => t(`documents.type.${type}` as TranslationKey)).join(', ')}
        </p>
      ) : null}

      {profile.data.documents.length === 0 ? (
        <p className="empty">{t('documents.none')}</p>
      ) : (
        <ul className="rows">
          {profile.data.documents.map((document) => (
            <li key={document.id}>
              <div>
                <span className="cell-main">
                  {t(`documents.type.${document.docType}` as TranslationKey)}
                </span>
                {document.expiresAt ? (
                  <span className="cell-sub">
                    {t('documents.expires')} {document.expiresAt}
                  </span>
                ) : null}
              </div>
              <span
                className={
                  document.status === 'VALID'
                    ? 'status on'
                    : document.status === 'PENDING'
                      ? 'status'
                      : 'status due'
                }
              >
                {t(`documents.status.${document.status}` as TranslationKey)}
                {document.rejectionReason && <span> · {document.rejectionReason}</span>}
              </span>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  // Fetched on demand rather than rendered as an href: these
                  // objects are private, and a signed link is short-lived — one
                  // baked into the page at render time would already be stale by
                  // the time anyone clicked it.
                  void fetchDocumentLink(document.id).then(({ url }) => {
                    window.open(url, '_blank', 'noopener');
                  });
                }}
              >
                {t('documents.open')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          if (file) upload.mutate();
        }}
      >
        <div className="form-grid">
          <div>
            <label htmlFor="docType">{t('documents.type')}</label>
            <select
              id="docType"
              value={docType}
              onChange={(event) => setDocType(event.target.value as DocumentType)}
            >
              {DOC_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`documents.type.${type}` as TranslationKey)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="file">{t('documents.file')}</label>
            <input
              id="file"
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              aria-describedby="file-hint"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <p className="hint" id="file-hint">
              {t('documents.fileHint')}
            </p>
          </div>

          <div>
            <label htmlFor="issuedAt">{t('documents.issuedAt')}</label>
            <input
              id="issuedAt"
              type="date"
              value={issuedAt}
              onChange={(event) => setIssuedAt(event.target.value)}
            />
          </div>

          <div>
            <label htmlFor="expiresAt">{t('documents.expiresAt')}</label>
            <input
              id="expiresAt"
              type="date"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
          </div>
        </div>

        <button type="submit" disabled={!file || upload.isPending}>
          {upload.isPending ? t('documents.uploading') : t('documents.submit')}
        </button>

        {upload.isSuccess ? <p className="feedback-ok">{t('documents.uploaded')}</p> : null}

        {upload.isError ? (
          <p role="alert" className="error">
            {upload.error instanceof ApiRequestError
              ? upload.error.detail.message
              : upload.error instanceof Error
                ? upload.error.message
                : t('documents.failed')}
          </p>
        ) : null}
      </form>
    </section>
  );
}
