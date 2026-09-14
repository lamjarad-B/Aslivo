import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, ApiRequestError } from '@/lib/api';
import { useTranslate } from '@/lib/i18n';

/**
 * Self-service registration (EF-201).
 *
 * `POST /operator/registration` has been open since the operator work landed
 * and nothing reached it: an operator could only be created by somebody inside
 * the company, which makes the acquisition plan's "sign up in ten minutes" a
 * telephone call. This is the form.
 *
 * It asks for six things and no documents. Documents come after the account
 * exists, from a phone, photographed at the operator's own pace — asking for a
 * registre de commerce and an insurance certificate before an account exists
 * means an operator who does not have them to hand simply leaves.
 *
 * What it does ask for, and cannot ask for later, is the fill rate before
 * Aslivo. Once they are selling here there is no way to recover it, and the
 * "+25 % occupancy" the marketing plan measures has nothing to compare against.
 * Optional, and visibly so: an operator who does not know must be able to say
 * that rather than invent a figure that then reads as measured.
 */

const LEGAL_FORMS = ['SARL', 'SA', 'AUTO_ENTREPRENEUR', 'COOPERATIVE'] as const;

export function RegisterPage({ onDone }: { onDone: () => void }) {
  const t = useTranslate();
  const [error, setError] = useState<string | null>(null);

  const register = useMutation({
    mutationFn: (form: FormData) => {
      const baseline = String(form.get('baselineFillRatePct') ?? '').trim();

      return api<{ operatorId: string; status: string }>('/operator/registration', {
        method: 'POST',
        body: {
          legalName: String(form.get('legalName') ?? '').trim(),
          legalForm: String(form.get('legalForm') ?? ''),
          contactName: String(form.get('contactName') ?? '').trim(),
          phone: String(form.get('phone') ?? '').trim(),
          email: String(form.get('email') ?? '').trim(),
          city: String(form.get('city') ?? '').trim(),
          // Omitted rather than sent as zero when it is left blank. Zero is a
          // fill rate somebody could have, and the indicator this feeds would
          // read an unanswered question as an empty season.
          ...(baseline === '' ? {} : { baselineFillRatePct: Number(baseline) }),
        },
      });
    },
    onError: (err) =>
      setError(err instanceof ApiRequestError ? err.detail.message : t('error.generic')),
  });

  if (register.isSuccess) {
    return (
      <main className="login">
        <h1>{t('register.doneTitle')}</h1>
        <p>{t('register.doneBody')}</p>
        <button type="button" onClick={onDone}>
          {t('register.toSignIn')}
        </button>
      </main>
    );
  }

  return (
    <main className="login">
      <h1>{t('register.title')}</h1>
      <p className="muted">{t('register.lead')}</p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          register.mutate(new FormData(event.currentTarget));
        }}
      >
        <label htmlFor="legalName">{t('register.legalName')}</label>
        <input id="legalName" name="legalName" required autoFocus autoComplete="organization" />

        <label htmlFor="legalForm">{t('register.legalForm')}</label>
        <select id="legalForm" name="legalForm" required defaultValue="AUTO_ENTREPRENEUR">
          {LEGAL_FORMS.map((form) => (
            <option key={form} value={form}>
              {t(`register.legalForm.${form}` as never)}
            </option>
          ))}
        </select>

        <label htmlFor="contactName">{t('register.contactName')}</label>
        <input id="contactName" name="contactName" required autoComplete="name" />

        <label htmlFor="phone">{t('register.phone')}</label>
        {/* The number a traveller or a guide will call: a contact, not the
            sign-in identity. */}
        <input id="phone" name="phone" type="tel" inputMode="tel" required autoComplete="tel" />
        <p className="hint">{t('register.phoneHint')}</p>

        <label htmlFor="email">{t('register.email')}</label>
        {/*
          The sign-in identity, which is why the hint says so. An operator who
          registers with an address they never read and then cannot receive the
          code is a support call, and the address cannot be changed without one.
        */}
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          autoComplete="email"
        />
        <p className="hint">{t('register.emailHint')}</p>

        <label htmlFor="city">{t('register.city')}</label>
        <input id="city" name="city" required autoComplete="address-level2" />

        <label htmlFor="baselineFillRatePct">{t('register.baseline')}</label>
        <input
          id="baselineFillRatePct"
          name="baselineFillRatePct"
          type="number"
          min={0}
          max={100}
          step={1}
          inputMode="numeric"
        />
        <p className="hint">{t('register.baselineHint')}</p>

        <button type="submit" disabled={register.isPending}>
          {register.isPending ? t('register.submitting') : t('register.submit')}
        </button>
      </form>

      {error ? (
        <p className="feedback error" role="alert">
          {error}
        </p>
      ) : null}

      <button type="button" className="secondary" onClick={onDone}>
        {t('register.toSignIn')}
      </button>
    </main>
  );
}
