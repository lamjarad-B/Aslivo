import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api';
import { useTranslate, type TranslationKey } from '@/lib/i18n';
import { StatusBadge } from '@/pages/experiences';
import {
  addPricingRule,
  removePricingRule,
  addSlot,
  declareExternalBlock,
  generateAvailability,
  listSlots,
  getExperience,
  listCategories,
  pauseExperience,
  removeMedia,
  reopenExperience,
  resumeExperience,
  submitExperience,
  updateExperience,
  uploadMedia,
  type ExperienceContent,
  type ExperienceDetail,
  type MediaItem,
  type PricingRule,
  type ReadinessShortfall,
} from '@/lib/experiences-api';

type Tab = 'basics' | 'content' | 'pricing' | 'media' | 'availability';

/**
 * The wizard for one listing (EF-120 to EF-127).
 *
 * Every tab saves on its own — there is no final "next" button carrying
 * unsaved state, because acceptance criterion 1 gives an operator ten minutes
 * and the one thing that guarantees losing them is a form that discards work
 * when the phone rings. What each tab shows is refetched after every save, so
 * an operator who leaves and comes back sees what they actually entered.
 */
export function ExperienceEditorPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslate();
  const [tab, setTab] = useState<Tab>('basics');

  const experience = useQuery({
    queryKey: ['experience', id],
    queryFn: () => getExperience(id!),
    enabled: Boolean(id),
  });

  if (!id) return null;
  if (experience.isLoading) return <p className="muted">{t('common.loading')}</p>;

  if (experience.isError || !experience.data) {
    // Another operator's listing answers exactly like one that does not exist,
    // so the message covers both, and retrying would help with neither.
    const missing = experience.error instanceof ApiRequestError && experience.error.status === 404;

    return (
      <>
        <p className="error">{t(missing ? 'editor.notFound' : 'error.generic')}</p>
        <p>
          <Link to="/experiences">{t('nav.experiences')}</Link>
        </p>
      </>
    );
  }

  const current = experience.data;
  const editable = current.status === 'DRAFT';

  return (
    <section>
      <p>
        <Link to="/experiences">{t('common.back')}</Link>
      </p>

      <header className="page-head">
        <div>
          <h1>{current.title ?? t('experiences.untitled')}</h1>
          <p className="muted">{current.city}</p>
        </div>
        <StatusBadge status={current.status} />
      </header>

      {current.reviewNote && <p role="status">{current.reviewNote}</p>}
      <ReadinessBanner experience={current} />
      <LifecycleActions experience={current} />

      {!editable ? (
        <p className="hint">{t(`wizard.readOnly.${current.status}` as TranslationKey)}</p>
      ) : null}

      <nav className="tabs" role="tablist">
        {(['basics', 'content', 'pricing', 'media', 'availability'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'tab active' : 'tab'}
            onClick={() => setTab(key)}
          >
            {t(`wizard.tabs.${key}` as TranslationKey)}
          </button>
        ))}
      </nav>

      <fieldset
        disabled={current.status === 'IN_REVIEW'}
        style={{ border: 0, padding: 0, minWidth: 0 }}
      >
        {tab === 'basics' ? <BasicsTab experience={current} editable={editable} /> : null}
        {tab === 'content' ? <ContentTab experience={current} editable={editable} /> : null}
        {tab === 'pricing' ? <PricingTab experience={current} /> : null}
        {tab === 'media' ? <MediaTab experience={current} /> : null}
        {tab === 'availability' ? <AvailabilityTab experience={current} /> : null}
      </fieldset>
    </section>
  );
}

function ReadinessBanner({ experience }: { experience: ExperienceDetail }) {
  const t = useTranslate();

  if (experience.readiness.ready) {
    return (
      <p className="feedback ok" role="status">
        {t('readiness.ready')}
      </p>
    );
  }

  return (
    <div className="panel readiness">
      <p>
        <strong>{t('readiness.title')}</strong>
      </p>
      <ul>
        {experience.readiness.missing.map((shortfall: ReadinessShortfall) => (
          <li key={shortfall}>{t(`readiness.${shortfall}` as TranslationKey)}</li>
        ))}
      </ul>
    </div>
  );
}

function LifecycleActions({ experience }: { experience: ExperienceDetail }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['experience', experience.id] });
    void queryClient.invalidateQueries({ queryKey: ['experiences'] });
  };

  const onError = (err: unknown) =>
    setError(err instanceof ApiRequestError ? err.detail.message : t('error.generic'));

  const submit = useMutation({
    mutationFn: () => submitExperience(experience.id),
    onSuccess: invalidate,
    onError,
  });

  const pause = useMutation({
    mutationFn: () => pauseExperience(experience.id),
    onSuccess: invalidate,
    onError,
  });

  const resume = useMutation({
    mutationFn: () => resumeExperience(experience.id),
    onSuccess: invalidate,
    onError,
  });

  const reopen = useMutation({
    mutationFn: () => reopenExperience(experience.id),
    onSuccess: invalidate,
    onError,
  });

  const actions: { key: string; label: string; pending: boolean; onClick: () => void }[] = [];

  if (experience.status === 'DRAFT' && experience.readiness.ready) {
    actions.push({
      key: 'submit',
      label: t('wizard.submit'),
      pending: submit.isPending,
      onClick: () => submit.mutate(),
    });
  }

  if (experience.status === 'DELISTED' || experience.status === 'IN_REVIEW')
    actions.push({
      key: 'withdraw',
      label: t(experience.status === 'DELISTED' ? 'wizard.restore' : 'wizard.withdraw'),
      pending: reopen.isPending,
      onClick: () => reopen.mutate(),
    });
  if (experience.status === 'ACTIVE') {
    actions.push({
      key: 'pause',
      label: t('wizard.pause'),
      pending: pause.isPending,
      onClick: () => pause.mutate(),
    });
  }

  if (experience.status === 'PAUSED') {
    actions.push({
      key: 'reopen',
      label: t('wizard.reopen'),
      pending: reopen.isPending,
      onClick: () => reopen.mutate(),
    });
    actions.push({
      key: 'resume',
      label: t('wizard.resume'),
      pending: resume.isPending,
      onClick: () => resume.mutate(),
    });
  }

  if (actions.length === 0 && !error) return null;

  return (
    <div className="actions">
      {actions.map((action) => (
        <button key={action.key} type="button" disabled={action.pending} onClick={action.onClick}>
          {action.label}
        </button>
      ))}
      {error ? (
        <p className="feedback error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Basics
// -----------------------------------------------------------------------------

function BasicsTab({ experience, editable }: { experience: ExperienceDetail; editable: boolean }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const categories = useQuery({ queryKey: ['categories'], queryFn: listCategories });

  const save = useMutation({
    mutationFn: ({ data }: { data: FormData; form: HTMLFormElement }) => {
      const languages = String(data.get('languages') ?? '')
        .split(',')
        .map((code) => code.trim().toLowerCase())
        .filter(Boolean);

      return updateExperience(experience.id, {
        categoryId: String(data.get('categoryId')),
        city: String(data.get('city')),
        durationMinutes: Number(data.get('durationMinutes')),
        minPax: Number(data.get('minPax')),
        maxPax: Number(data.get('maxPax')),
        requiresGuideLicense: data.get('requiresGuideLicense') === 'on',
        privatisable: data.get('privatisable') === 'on',
        languages: languages.length > 0 ? languages : ['fr'],
      });
    },
    onSuccess: () => {
      setFeedback({ tone: 'ok', message: t('common.saved') });
      void queryClient.invalidateQueries({ queryKey: ['experience', experience.id] });
      void queryClient.invalidateQueries({ queryKey: ['experiences'] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ data: new FormData(event.currentTarget), form: event.currentTarget });
      }}
    >
      <fieldset disabled={!editable}>
        <label htmlFor="categoryId">{t('basics.category')}</label>
        <select
          id="categoryId"
          name="categoryId"
          required
          defaultValue={experience.categoryId ?? ''}
        >
          <option value="" disabled>
            —
          </option>
          {(categories.data ?? []).map((category) => (
            <option key={category.id} value={category.id}>
              {' '.repeat((category.level - 1) * 2)}
              {category.name}
            </option>
          ))}
        </select>

        <label htmlFor="city">{t('basics.city')}</label>
        <input
          id="city"
          name="city"
          required
          minLength={2}
          maxLength={100}
          defaultValue={experience.city}
        />

        <label htmlFor="durationMinutes">{t('basics.duration')}</label>
        <input
          id="durationMinutes"
          name="durationMinutes"
          type="number"
          inputMode="numeric"
          min={15}
          max={1440}
          required
          defaultValue={experience.durationMinutes}
        />

        <div className="field-row">
          <div>
            <label htmlFor="minPax">{t('basics.minPax')}</label>
            <input
              id="minPax"
              name="minPax"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              required
              defaultValue={experience.minPax}
            />
          </div>
          <div>
            <label htmlFor="maxPax">{t('basics.maxPax')}</label>
            <input
              id="maxPax"
              name="maxPax"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              required
              defaultValue={experience.maxPax}
            />
          </div>
        </div>

        <label className="checkbox">
          <input
            type="checkbox"
            name="requiresGuideLicense"
            defaultChecked={experience.requiresGuideLicense}
          />
          {t('basics.requiresLicense')}
        </label>

        {/*
          The switch, not the price. A private departure also needs a group
          rate at the PRIVATE audience, and the hint says so — a flag on with
          no rate behind it sells nothing, which is a confusing silence rather
          than an error anybody sees.
        */}
        <label className="checkbox">
          <input type="checkbox" name="privatisable" defaultChecked={experience.privatisable} />
          {t('basics.privatisable')}
        </label>
        <p className="hint">{t('basics.privatisableHint')}</p>

        <label htmlFor="languages">{t('basics.languages')}</label>
        <input id="languages" name="languages" defaultValue={experience.languages.join(', ')} />

        <div className="actions">
          <button type="submit" disabled={save.isPending}>
            {t('basics.save')}
          </button>
        </div>
      </fieldset>

      {feedback ? (
        <p className={feedback.tone === 'ok' ? 'feedback ok' : 'feedback error'} role="status">
          {feedback.message}
        </p>
      ) : null}
    </form>
  );
}

// -----------------------------------------------------------------------------
// Content
// -----------------------------------------------------------------------------

const CONTENT_LANGS = ['fr', 'en', 'es'] as const;

function linesToArray(value: FormDataEntryValue | null): string[] {
  return String(value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function ContentTab({ experience, editable }: { experience: ExperienceDetail; editable: boolean }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [lang, setLang] = useState<(typeof CONTENT_LANGS)[number]>('fr');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const existing: ExperienceContent | undefined = experience.content.find((c) => c.lang === lang);

  const save = useMutation({
    mutationFn: ({ data }: { data: FormData; form: HTMLFormElement }) => {
      return updateExperience(experience.id, {
        content: {
          lang,
          title: String(data.get('title')),
          summary: String(data.get('summary')),
          description: String(data.get('description')),
          highlights: linesToArray(data.get('highlights')),
          included: linesToArray(data.get('included')),
          notIncluded: linesToArray(data.get('notIncluded')),
          toBring: linesToArray(data.get('toBring')),
          meetingInstructions: String(data.get('meetingInstructions') ?? '').trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      setFeedback({ tone: 'ok', message: t('common.saved') });
      void queryClient.invalidateQueries({ queryKey: ['experience', experience.id] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });

  return (
    <div className="panel">
      <label htmlFor="content-lang">{t('content.lang')}</label>
      <select
        id="content-lang"
        value={lang}
        onChange={(event) => setLang(event.target.value as (typeof CONTENT_LANGS)[number])}
      >
        {CONTENT_LANGS.map((code) => (
          <option key={code} value={code}>
            {t(`content.lang.${code}` as TranslationKey)}
          </option>
        ))}
      </select>

      {!existing && lang !== 'fr' ? <p className="muted">{t('content.empty')}</p> : null}

      <form
        key={lang}
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({ data: new FormData(event.currentTarget), form: event.currentTarget });
        }}
      >
        <fieldset disabled={!editable}>
          <label htmlFor="title">{t('content.title')}</label>
          <input
            id="title"
            name="title"
            required
            minLength={10}
            maxLength={120}
            defaultValue={existing?.title ?? ''}
          />

          <label htmlFor="summary">{t('content.summary')}</label>
          <textarea
            id="summary"
            name="summary"
            required
            minLength={40}
            maxLength={200}
            rows={2}
            defaultValue={existing?.summary ?? ''}
          />

          <label htmlFor="description">{t('content.description')}</label>
          <textarea
            id="description"
            name="description"
            required
            minLength={120}
            rows={6}
            defaultValue={existing?.description ?? ''}
          />

          <label htmlFor="highlights">{t('content.highlights')}</label>
          <textarea
            id="highlights"
            name="highlights"
            rows={3}
            defaultValue={(existing?.highlights ?? []).join('\n')}
          />

          <label htmlFor="included">{t('content.included')}</label>
          <textarea
            id="included"
            name="included"
            rows={3}
            defaultValue={(existing?.included ?? []).join('\n')}
          />

          <label htmlFor="notIncluded">{t('content.notIncluded')}</label>
          <textarea
            id="notIncluded"
            name="notIncluded"
            rows={3}
            defaultValue={(existing?.notIncluded ?? []).join('\n')}
          />

          <label htmlFor="toBring">{t('content.toBring')}</label>
          <textarea
            id="toBring"
            name="toBring"
            rows={3}
            defaultValue={(existing?.toBring ?? []).join('\n')}
          />

          <label htmlFor="meetingInstructions">{t('content.meetingInstructions')}</label>
          <textarea
            id="meetingInstructions"
            name="meetingInstructions"
            rows={3}
            maxLength={500}
            defaultValue={existing?.meetingInstructions ?? ''}
          />

          <div className="actions">
            <button type="submit" disabled={save.isPending}>
              {t('content.save')}
            </button>
          </div>
        </fieldset>
      </form>

      {feedback ? (
        <p className={feedback.tone === 'ok' ? 'feedback ok' : 'feedback error'} role="status">
          {feedback.message}
        </p>
      ) : null}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Pricing
// -----------------------------------------------------------------------------

function centsToMad(cents: number): string {
  return (cents / 100).toLocaleString('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function madToCents(value: FormDataEntryValue | null): number | null {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return null;
  const amount = Number(trimmed.replace(',', '.'));
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
}

function PricingTab({ experience }: { experience: ExperienceDetail }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<PricingRule | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => removePricingRule(experience.id, id),
    onSuccess: () => {
      setEditing(null);
      void queryClient.invalidateQueries({ queryKey: ['experience', experience.id] });
      void queryClient.invalidateQueries({ queryKey: ['experiences'] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });
  const [mode, setMode] = useState<'PER_PERSON' | 'PER_GROUP' | 'TIERED'>('PER_PERSON');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const add = useMutation({
    mutationFn: ({ data }: { data: FormData; form: HTMLFormElement }) => {
      const tiers = String(data.get('tiers') ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [min, max, price] = line.split(',').map((part) => Number(part.trim()));
          return { minPax: min ?? 0, maxPax: max ?? 0, priceCents: Math.round((price ?? 0) * 100) };
        });

      return addPricingRule(
        experience.id,
        {
          pricingMode: mode,
          audience: (String(data.get('audience')) as PricingRule['audience']) || 'STANDARD',
          priority: editing?.priority ?? 0,
          priceAdultCents: madToCents(data.get('adult')) ?? 0,
          priceChildCents: madToCents(data.get('child')),
          priceInfantCents: madToCents(data.get('infant')),
          priceGroupCents: madToCents(data.get('group')),
          validFrom: String(data.get('validFrom') ?? '').trim() || null,
          validTo: String(data.get('validTo') ?? '').trim() || null,
          tiers,
        },
        editing?.id,
      );
    },
    onSuccess: (_, event) => {
      setFeedback({ tone: 'ok', message: t('common.saved') });
      setEditing(null);
      event.form.reset();
      void queryClient.invalidateQueries({ queryKey: ['experience', experience.id] });
      void queryClient.invalidateQueries({ queryKey: ['experiences'] });
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });

  return (
    <div>
      <div className="panel">
        <h2>{t('pricing.existing')}</h2>
        {experience.pricingRules.length === 0 ? (
          <p className="muted">{t('pricing.none')}</p>
        ) : (
          <ul className="pricing-list">
            {experience.pricingRules.map((rule) => (
              <PricingRuleCard
                key={rule.id}
                rule={rule}
                actions={
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(rule);
                        setMode(rule.pricingMode);
                      }}
                    >
                      {t('pricing.edit')}
                    </button>
                    <button
                      type="button"
                      disabled={remove.isPending}
                      onClick={() => {
                        if (window.confirm(t('pricing.confirm'))) remove.mutate(rule.id);
                      }}
                    >
                      {t('pricing.delete')}
                    </button>
                  </>
                }
              />
            ))}
          </ul>
        )}
      </div>

      <form
        key={editing?.id ?? 'new'}
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          add.mutate({ data: new FormData(event.currentTarget), form: event.currentTarget });
        }}
      >
        <h2>{t(editing ? 'pricing.edit' : 'wizard.tabs.pricing')}</h2>
        {editing && (
          <button type="button" onClick={() => setEditing(null)}>
            {t('pricing.cancel')}
          </button>
        )}

        <label htmlFor="mode">{t('pricing.mode')}</label>
        <select
          id="mode"
          value={mode}
          onChange={(event) => setMode(event.target.value as typeof mode)}
        >
          <option value="PER_PERSON">{t('pricing.mode.PER_PERSON')}</option>
          <option value="PER_GROUP">{t('pricing.mode.PER_GROUP')}</option>
          <option value="TIERED">{t('pricing.mode.TIERED')}</option>
        </select>

        <label htmlFor="audience">{t('pricing.audience')}</label>
        <select id="audience" name="audience" defaultValue={editing?.audience ?? 'STANDARD'}>
          <option value="STANDARD">{t('pricing.audience.STANDARD')}</option>
          <option value="PRIVATE">{t('pricing.private')}</option>
          <option value="RESIDENT_MA">{t('pricing.audience.RESIDENT_MA')}</option>
        </select>

        <label htmlFor="adult">{t('pricing.adult')}</label>
        <input
          id="adult"
          name="adult"
          defaultValue={
            !editing || editing.priceAdultCents === null ? '' : editing.priceAdultCents / 100
          }
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          required
        />

        <div className="field-row">
          <div>
            <label htmlFor="child">{t('pricing.child')}</label>
            <input
              id="child"
              name="child"
              defaultValue={
                !editing || editing.priceChildCents === null ? '' : editing.priceChildCents / 100
              }
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
            />
          </div>
          <div>
            <label htmlFor="infant">{t('pricing.infant')}</label>
            <input
              id="infant"
              name="infant"
              defaultValue={
                !editing || editing.priceInfantCents === null ? '' : editing.priceInfantCents / 100
              }
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
            />
          </div>
        </div>

        {mode === 'PER_GROUP' ? (
          <>
            <label htmlFor="group">{t('pricing.group')}</label>
            <input
              id="group"
              name="group"
              defaultValue={
                !editing || editing.priceGroupCents === null ? '' : editing.priceGroupCents / 100
              }
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              required
            />
          </>
        ) : null}

        {mode === 'TIERED' ? (
          <>
            <label htmlFor="tiers">{t('pricing.tiers')}</label>
            <textarea
              id="tiers"
              name="tiers"
              defaultValue={editing?.tiers
                .map((v) => [v.minPax, v.maxPax, v.priceCents / 100].join(','))
                .join('\n')}
              rows={3}
              placeholder="1,4,250&#10;5,10,200"
              required
            />
          </>
        ) : null}

        <div className="field-row">
          <div>
            <label htmlFor="validFrom">{t('pricing.validFrom')}</label>
            <input
              id="validFrom"
              name="validFrom"
              type="date"
              defaultValue={editing?.validFrom ?? ''}
            />
          </div>
          <div>
            <label htmlFor="validTo">{t('pricing.validTo')}</label>
            <input id="validTo" name="validTo" type="date" defaultValue={editing?.validTo ?? ''} />
          </div>
        </div>

        <div className="actions">
          <button type="submit" disabled={add.isPending}>
            {t('pricing.add')}
          </button>
        </div>

        {feedback ? (
          <p className={feedback.tone === 'ok' ? 'feedback ok' : 'feedback error'} role="status">
            {feedback.message}
          </p>
        ) : null}
      </form>
    </div>
  );
}

function PricingRuleCard({ rule, actions }: { rule: PricingRule; actions: React.ReactNode }) {
  const t = useTranslate();

  return (
    <li className="pricing-rule">
      <strong>{t(`pricing.mode.${rule.pricingMode}` as TranslationKey)}</strong>
      {actions}
      {rule.audience === 'PRIVATE' && <span>{t('pricing.private')}</span>}
      {rule.audience === 'RESIDENT_MA' ? (
        <span className="badge">{t('pricing.audience.RESIDENT_MA')}</span>
      ) : null}

      <p>
        {centsToMad(rule.priceAdultCents)} MAD
        {rule.pricingMode === 'PER_GROUP' ? t('pricing.perGroup') : t('pricing.perPerson')}
      </p>

      {rule.tiers.length > 0 ? (
        <ul className="muted">
          {rule.tiers.map((tier) => (
            <li key={tier.id}>
              {tier.minPax}–{tier.maxPax} : {centsToMad(tier.priceCents)} MAD
            </li>
          ))}
        </ul>
      ) : null}

      {rule.validFrom || rule.validTo ? (
        <p className="muted">
          {rule.validFrom ?? '…'} → {rule.validTo ?? '…'}
        </p>
      ) : null}
    </li>
  );
}

// -----------------------------------------------------------------------------
// Media
// -----------------------------------------------------------------------------

function MediaTab({ experience }: { experience: ExperienceDetail }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['experience', experience.id] });
    void queryClient.invalidateQueries({ queryKey: ['experiences'] });
  };

  const upload = useMutation({
    mutationFn: ({ data }: { data: FormData; form: HTMLFormElement }) => {
      if (!file) throw new Error('missing-file');

      return uploadMedia(experience.id, file, {
        altFr: String(data.get('altFr')),
        altEn: String(data.get('altEn') ?? '').trim() || undefined,
        altEs: String(data.get('altEs') ?? '').trim() || undefined,
        credit: String(data.get('credit') ?? '').trim() || undefined,
        position: experience.media.length,
      });
    },
    onSuccess: (_, event) => {
      setFeedback({ tone: 'ok', message: t('common.saved') });
      event.form.reset();
      setFile(null);
      invalidate();
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });

  const remove = useMutation({
    mutationFn: (mediaId: string) => removeMedia(experience.id, mediaId),
    onSuccess: invalidate,
  });

  return (
    <div>
      <div className="panel">
        <h2>{t('media.existing')}</h2>
        <p className="hint">{t('media.charterHint')}</p>

        {experience.media.length === 0 ? (
          <p className="muted">{t('media.none')}</p>
        ) : (
          <ul className="media-grid">
            {experience.media.map((item) => (
              <MediaCard
                key={item.id}
                item={item}
                onRemove={() => remove.mutate(item.id)}
                removing={remove.isPending}
              />
            ))}
          </ul>
        )}
      </div>

      <form
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          upload.mutate({ data: new FormData(event.currentTarget), form: event.currentTarget });
        }}
      >
        <h2>{t('media.upload')}</h2>

        <label htmlFor="file">{t('media.upload')}</label>
        <input
          id="file"
          name="file"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          required
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />

        <label htmlFor="altFr">{t('media.altFr')}</label>
        <input id="altFr" name="altFr" required minLength={3} maxLength={200} />

        <label htmlFor="altEn">{t('media.altEn')}</label>
        <input id="altEn" name="altEn" maxLength={200} />

        <label htmlFor="altEs">{t('media.altEs')}</label>
        <input id="altEs" name="altEs" maxLength={200} />

        <label htmlFor="credit">{t('media.credit')}</label>
        <input id="credit" name="credit" maxLength={200} />

        <div className="actions">
          <button type="submit" disabled={upload.isPending || !file}>
            {upload.isPending ? t('media.uploading') : t('media.upload')}
          </button>
        </div>

        {feedback ? (
          <p className={feedback.tone === 'ok' ? 'feedback ok' : 'feedback error'} role="status">
            {feedback.message}
          </p>
        ) : null}
      </form>
    </div>
  );
}

function MediaCard({
  item,
  onRemove,
  removing,
}: {
  item: MediaItem;
  onRemove: () => void;
  removing: boolean;
}) {
  const t = useTranslate();

  return (
    <li className="media-card">
      <img src={item.url} alt={item.altFr ?? ''} loading="lazy" />
      <div className="media-card-body">
        <span className={`badge ${item.reviewStatus === 'APPROVED' ? 'ok' : ''}`}>
          {item.rejectionReason && <span>{item.rejectionReason} · </span>}
          {t(`media.reviewStatus.${item.reviewStatus}` as TranslationKey)}
        </span>
        {item.isPortrait !== null ? (
          <span className="muted">
            {item.isPortrait ? t('media.portrait') : t('media.landscape')}
          </span>
        ) : null}
        {item.credit ? <p className="muted">© {item.credit}</p> : null}
        <button type="button" className="secondary" onClick={onRemove} disabled={removing}>
          {t('common.remove')}
        </button>
      </div>
    </li>
  );
}

// -----------------------------------------------------------------------------
// Availability
// -----------------------------------------------------------------------------

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

function AvailabilityTab({ experience }: { experience: ExperienceDetail }) {
  const t = useTranslate();
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['experience', experience.id] });
    void queryClient.invalidateQueries({ queryKey: ['experiences'] });
  };

  const generate = useMutation({
    mutationFn: ({ data }: { data: FormData; form: HTMLFormElement }) => {
      const daysOfWeek = WEEKDAYS.filter((day) => data.get(`day-${day}`) === 'on');

      return generateAvailability(experience.id, {
        daysOfWeek,
        startTime: String(data.get('startTime')),
        capacity: Number(data.get('capacity')),
        validFrom: String(data.get('validFrom')),
        validTo: String(data.get('validTo')),
        cutoffMinutes: Number(data.get('cutoffMinutes') || 240),
      });
    },
    onSuccess: (_, event) => {
      setFeedback({ tone: 'ok', message: t('common.saved') });
      event.form.reset();
      invalidate();
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });

  const addOne = useMutation({
    mutationFn: ({ data }: { data: FormData; form: HTMLFormElement }) => {
      const local = String(data.get('startsAt'));

      // The picker gives local wall-clock time with no offset; converted to an
      // absolute instant here since the schema requires one. An operator whose
      // browser clock is not set to Africa/Casablanca will see the wrong hour —
      // a known simplification, not a claim of DST-correctness.
      const startsAt = new Date(local).toISOString();

      return addSlot(experience.id, {
        startsAt,
        capacity: Number(data.get('slotCapacity')),
        cutoffMinutes: Number(data.get('singleCutoff')),
      });
    },
    onSuccess: (_, event) => {
      setFeedback({ tone: 'ok', message: t('common.saved') });
      event.form.reset();
      invalidate();
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });

  return (
    <div>
      <div className="panel">
        <p>
          {t('availability.upcomingCount').replace('{n}', String(experience.upcomingDepartures))}
        </p>
      </div>

      <form
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          generate.mutate({ data: new FormData(event.currentTarget), form: event.currentTarget });
        }}
      >
        <h2>{t('availability.pattern.title')}</h2>

        <label>{t('availability.days')}</label>
        <div className="weekday-row">
          {WEEKDAYS.map((day) => (
            <label key={day} className="checkbox">
              <input type="checkbox" name={`day-${day}`} />
              {t(`availability.day.${day}` as TranslationKey)}
            </label>
          ))}
        </div>

        <label htmlFor="startTime">{t('availability.startTime')}</label>
        <input id="startTime" name="startTime" type="time" required />

        <label htmlFor="capacity">{t('availability.capacity')}</label>
        <input
          id="capacity"
          name="capacity"
          type="number"
          inputMode="numeric"
          min={1}
          max={1000}
          required
        />

        <div className="field-row">
          <div>
            <label htmlFor="validFrom">{t('availability.validFrom')}</label>
            <input id="validFrom" name="validFrom" type="date" required />
          </div>
          <div>
            <label htmlFor="validTo">{t('availability.validTo')}</label>
            <input id="validTo" name="validTo" type="date" required />
          </div>
        </div>

        <label htmlFor="cutoffMinutes">{t('availability.cutoff')}</label>
        <input
          id="cutoffMinutes"
          name="cutoffMinutes"
          type="number"
          inputMode="numeric"
          min={0}
          max={20160}
          defaultValue={240}
        />

        <div className="actions">
          <button type="submit" disabled={generate.isPending}>
            {t('availability.generate')}
          </button>
        </div>
      </form>

      <form
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          addOne.mutate({ data: new FormData(event.currentTarget), form: event.currentTarget });
        }}
      >
        <h2>{t('availability.single.title')}</h2>

        <label htmlFor="startsAt">{t('availability.single.startsAt')}</label>
        <input id="startsAt" name="startsAt" type="datetime-local" required />

        <label>
          {t('availability.cutoff')}
          <input
            type="number"
            required
            name="singleCutoff"
            min={0}
            max={20160}
            defaultValue={240}
          />
        </label>
        <label htmlFor="slotCapacity">{t('availability.single.capacity')}</label>
        <input
          id="slotCapacity"
          name="slotCapacity"
          type="number"
          inputMode="numeric"
          min={1}
          max={1000}
          required
        />

        <div className="actions">
          <button type="submit" disabled={addOne.isPending}>
            {t('availability.single.add')}
          </button>
        </div>

        {feedback ? (
          <p className={feedback.tone === 'ok' ? 'feedback ok' : 'feedback error'} role="status">
            {feedback.message}
          </p>
        ) : null}
      </form>

      <ExternalBlockForm experienceId={experience.id} onDone={invalidate} />
    </div>
  );
}

/**
 * Seats sold outside the platform (EF-209).
 *
 * The declared figure is the **total** blocked on that departure, not an
 * increment — the endpoint sets `capacity_external` rather than adding to it,
 * and an operator reading this as "add four" after already declaring four
 * would believe eight seats were held when four are.
 *
 * Every capacity figure is shown per departure rather than one "seats left":
 * the refusal this form can hit ("N of M are already booked or being booked")
 * is only answerable if the operator can see which of those numbers is in the
 * way.
 */
function ExternalBlockForm({ experienceId, onDone }: { experienceId: string; onDone: () => void }) {
  const t = useTranslate();
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; message: string } | null>(null);

  const slots = useQuery({
    queryKey: ['slots', experienceId],
    queryFn: () => listSlots(experienceId),
  });

  const declare = useMutation({
    mutationFn: ({ data }: { data: FormData; form: HTMLFormElement }) => {
      return declareExternalBlock({
        slotId: String(data.get('externalSlot')),
        seats: Number(data.get('externalSeats')),
        ...(data.get('externalNote') ? { note: String(data.get('externalNote')) } : {}),
      });
    },
    onSuccess: () => {
      setFeedback({ tone: 'ok', message: t('common.saved') });
      void slots.refetch();
      onDone();
    },
    onError: (err) =>
      setFeedback({
        tone: 'error',
        message: err instanceof ApiRequestError ? err.detail.message : t('error.generic'),
      }),
  });

  const upcoming = slots.data ?? [];

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        declare.mutate({ data: new FormData(event.currentTarget), form: event.currentTarget });
      }}
    >
      <h2>{t('availability.external.title')}</h2>
      <p className="muted">{t('availability.external.intro')}</p>

      {upcoming.length === 0 ? (
        <p className="muted">{t('availability.external.noSlots')}</p>
      ) : (
        <>
          <label htmlFor="externalSlot">{t('availability.external.slot')}</label>
          <select id="externalSlot" name="externalSlot" required>
            {upcoming.map((slot) => (
              <option key={slot.id} value={slot.id}>
                {new Date(slot.startsAt).toLocaleString('fr-FR', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                  timeZone: 'Africa/Casablanca',
                })}
                {' — '}
                {slot.capacityBooked}/{slot.capacityTotal}{' '}
                {t('availability.external.state')
                  .replace('{held}', String(slot.capacityHeld))
                  .replace('{external}', String(slot.capacityExternal))}
              </option>
            ))}
          </select>

          <label htmlFor="externalSeats">{t('availability.external.seats')}</label>
          <input
            id="externalSeats"
            name="externalSeats"
            type="number"
            inputMode="numeric"
            min={0}
            max={1000}
            required
          />

          <label htmlFor="externalNote">{t('availability.external.note')}</label>
          <input id="externalNote" name="externalNote" maxLength={200} />

          <div className="actions">
            <button type="submit" disabled={declare.isPending}>
              {t('availability.external.submit')}
            </button>
          </div>
        </>
      )}

      {feedback ? (
        <p className={feedback.tone === 'ok' ? 'feedback ok' : 'feedback error'} role="status">
          {feedback.message}
        </p>
      ) : null}
    </form>
  );
}
