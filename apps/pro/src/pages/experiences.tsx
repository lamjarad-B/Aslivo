import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiRequestError } from '@/lib/api';
import { useTranslate, type TranslationKey } from '@/lib/i18n';
import {
  createExperience,
  listCategories,
  listExperiences,
  type ExperienceStatus,
  type ExperienceSummary,
} from '@/lib/experiences-api';

/**
 * The operator's own listings (EF-120), and where a new one starts.
 *
 * A flat list rather than a folder-per-status view: an operator running a
 * handful of experiences needs to see all of them and what each still needs,
 * not to remember which tab a draft was filed under.
 */
export function ExperiencesPage() {
  const t = useTranslate();
  const [creating, setCreating] = useState(false);

  const experiences = useQuery({
    queryKey: ['experiences'],
    queryFn: listExperiences,
  });

  if (experiences.isLoading) return <p className="muted">{t('common.loading')}</p>;

  if (experiences.isError && !experiences.data) {
    return <p className="error">{t('error.offline')}</p>;
  }

  const list = experiences.data ?? [];
  const withdrawn = list.filter((item) => item.status === 'DELISTED');
  const others = list.filter((item) => item.status !== 'DELISTED');

  return (
    <section>
      <header className="page-head">
        <h1>{t('experiences.title')}</h1>
        <button type="button" onClick={() => setCreating(true)}>
          {t('experiences.new')}
        </button>
      </header>

      {creating ? <NewExperienceForm onClose={() => setCreating(false)} /> : null}

      {list.length === 0 ? <p className="empty">{t('experiences.empty')}</p> : null}

      {others.length > 0 ? (
        <ul className="rows">
          {others.map((experience) => (
            <ExperienceRow key={experience.id} experience={experience} />
          ))}
        </ul>
      ) : null}
      {withdrawn.length > 0 && (
        <>
          <h2>{t('experiences.withdrawn')}</h2>
          <ul className="rows">
            {withdrawn.map((experience) => (
              <ExperienceRow key={experience.id} experience={experience} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function ExperienceRow({ experience }: { experience: ExperienceSummary }) {
  const t = useTranslate();

  return (
    <li className="linked">
      <Link to={`/experiences/${experience.id}`}>
        <div>
          <span className="cell-main">{experience.title ?? t('experiences.untitled')}</span>
          <span className="cell-sub">{experience.city}</span>
        </div>

        <div className="row-state">
          {/* "Ready to submit" only where there is still something to submit. */}
          {!experience.readiness.ready ? (
            <span className="muted">
              {t('experiences.toComplete')} ({experience.readiness.missing.length})
            </span>
          ) : experience.status === 'DRAFT' ? (
            <span className="muted">{t('experiences.ready')}</span>
          ) : null}
          <StatusBadge status={experience.status} />
        </div>
      </Link>
    </li>
  );
}

export function StatusBadge({ status }: { status: ExperienceStatus }) {
  const t = useTranslate();
  const tone = status === 'ACTIVE' ? 'on' : status === 'DELISTED' ? 'off' : '';

  return (
    <span className={tone ? `status ${tone}` : 'status'}>
      {t(`status.${status}` as TranslationKey)}
    </span>
  );
}

function NewExperienceForm({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const categories = useQuery({ queryKey: ['categories'], queryFn: listCategories });

  const create = useMutation({
    mutationFn: createExperience,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['experiences'] });
      navigate(`/experiences/${result.id}`);
    },
    onError: (err) =>
      setError(err instanceof ApiRequestError ? err.detail.message : t('error.generic')),
  });

  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);

        const languages = String(data.get('languages') ?? '')
          .split(',')
          .map((code) => code.trim().toLowerCase())
          .filter(Boolean);

        create.mutate({
          categoryId: String(data.get('categoryId')),
          city: String(data.get('city')),
          durationMinutes: Number(data.get('durationMinutes')),
          minPax: Number(data.get('minPax')),
          maxPax: Number(data.get('maxPax')),
          requiresGuideLicense: data.get('requiresGuideLicense') === 'on',
          languages: languages.length > 0 ? languages : ['fr'],
          content: {
            lang: 'fr',
            title: String(data.get('title')),
            summary: String(data.get('summary')),
            description: String(data.get('description')),
          },
        });
      }}
    >
      <h2>{t('newExperience.title')}</h2>

      <label htmlFor="categoryId">{t('newExperience.category')}</label>
      <select id="categoryId" name="categoryId" required defaultValue="">
        <option value="" disabled>
          —
        </option>
        {(categories.data ?? []).map((category) => (
          <option key={category.id} value={category.id}>
            {' '.repeat((category.level - 1) * 2)}
            {category.name}
          </option>
        ))}
      </select>

      <label htmlFor="city">{t('newExperience.city')}</label>
      <input id="city" name="city" required minLength={2} maxLength={100} />

      <label htmlFor="durationMinutes">{t('newExperience.duration')}</label>
      <input
        id="durationMinutes"
        name="durationMinutes"
        type="number"
        inputMode="numeric"
        min={15}
        max={1440}
        required
        defaultValue={120}
      />

      <div className="field-row">
        <div>
          <label htmlFor="minPax">{t('newExperience.minPax')}</label>
          <input
            id="minPax"
            name="minPax"
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            required
            defaultValue={1}
          />
        </div>
        <div>
          <label htmlFor="maxPax">{t('newExperience.maxPax')}</label>
          <input
            id="maxPax"
            name="maxPax"
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            required
            defaultValue={10}
          />
        </div>
      </div>

      <label className="checkbox">
        <input type="checkbox" name="requiresGuideLicense" />
        {t('newExperience.requiresLicense')}
      </label>

      <label htmlFor="languages">{t('newExperience.languages')}</label>
      <input id="languages" name="languages" defaultValue="fr" />

      <label htmlFor="title">{t('newExperience.title.field')}</label>
      <input id="title" name="title" required minLength={10} maxLength={120} />

      <label htmlFor="summary">{t('newExperience.summary')}</label>
      <textarea id="summary" name="summary" required minLength={40} maxLength={200} rows={2} />

      <label htmlFor="description">{t('newExperience.description')}</label>
      <textarea id="description" name="description" required minLength={120} rows={5} />

      {error ? (
        <p className="feedback error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="actions">
        <button type="submit" disabled={create.isPending}>
          {t('newExperience.create')}
        </button>
        <button type="button" className="secondary" onClick={onClose}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
