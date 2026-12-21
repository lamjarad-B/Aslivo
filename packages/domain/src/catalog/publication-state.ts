/**
 * Experience publication state machine.
 *
 * Transitions are declared as data rather than scattered across services, so
 * the whole lifecycle is readable in one place and an illegal transition is
 * impossible to express rather than merely discouraged.
 */

export type ExperienceStatus = 'DRAFT' | 'IN_REVIEW' | 'ACTIVE' | 'PAUSED' | 'DELISTED';

export type TransitionActor = 'OPERATOR' | 'ADMIN' | 'SYSTEM';

export interface Transition {
  from: ExperienceStatus;
  to: ExperienceStatus;
  /** Who may perform it. */
  by: TransitionActor[];
  reason: string;
}

/**
 * RG-104: nothing reaches ACTIVE without a human decision. The transition to
 * ACTIVE is reserved to ADMIN, and SYSTEM is deliberately absent from it — an
 * automated path to publication would defeat the review that the regulatory
 * checks depend on.
 */
export const TRANSITIONS: readonly Transition[] = [
  {
    from: 'DRAFT',
    to: 'IN_REVIEW',
    by: ['OPERATOR'],
    reason: 'The operator submits the experience for review',
  },
  {
    from: 'IN_REVIEW',
    to: 'DRAFT',
    // The operator too: a listing cannot be edited while somebody is reading
    // it, so whoever submitted too early has to be able to take it back.
    by: ['ADMIN', 'OPERATOR'],
    reason: 'Review found something to correct, or the operator withdrew it',
  },
  {
    from: 'IN_REVIEW',
    to: 'ACTIVE',
    by: ['ADMIN'],
    reason: 'Human approval — never automatic (RG-104)',
  },
  {
    from: 'ACTIVE',
    to: 'PAUSED',
    by: ['OPERATOR', 'ADMIN'],
    reason: 'Temporarily withdrawn from sale',
  },
  {
    from: 'PAUSED',
    to: 'ACTIVE',
    by: ['OPERATOR', 'ADMIN'],
    reason: 'Back on sale — compliance is re-checked at this point',
  },
  {
    // From PAUSED only, so a listing leaves sale before its terms can move.
    // The way back is DRAFT → IN_REVIEW → ACTIVE: an edit is reviewed like a
    // first submission (RG-104).
    from: 'PAUSED',
    to: 'DRAFT',
    by: ['OPERATOR'],
    reason: 'The operator reopens the listing to edit it',
  },
  {
    // The automatic path that acceptance criteria 7 and 8 depend on.
    from: 'ACTIVE',
    to: 'DELISTED',
    by: ['ADMIN', 'SYSTEM'],
    reason: 'Compliance lapsed, or an administrative decision',
  },
  {
    from: 'PAUSED',
    to: 'DELISTED',
    by: ['ADMIN', 'SYSTEM'],
    reason: 'Compliance lapsed while paused',
  },
  {
    from: 'DELISTED',
    to: 'DRAFT',
    by: ['ADMIN', 'OPERATOR'],
    reason: 'Reinstated for correction after the underlying problem is fixed',
  },
] as const;

export interface TransitionRefusal {
  allowed: false;
  reason: 'UNKNOWN_TRANSITION' | 'ACTOR_NOT_PERMITTED';
}

export type TransitionDecision = { allowed: true } | TransitionRefusal;

export function canTransition(
  from: ExperienceStatus,
  to: ExperienceStatus,
  actor: TransitionActor,
): TransitionDecision {
  const transition = TRANSITIONS.find((t) => t.from === from && t.to === to);

  if (!transition) return { allowed: false, reason: 'UNKNOWN_TRANSITION' };
  if (!transition.by.includes(actor)) return { allowed: false, reason: 'ACTOR_NOT_PERMITTED' };

  return { allowed: true };
}

/** Statuses in which an experience is visible and bookable. */
export const PUBLISHED_STATUSES: readonly ExperienceStatus[] = ['ACTIVE'] as const;

export function isPublished(status: ExperienceStatus): boolean {
  return PUBLISHED_STATUSES.includes(status);
}
