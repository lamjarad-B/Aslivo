/** A dispute's status, in the words the queue and the record both use. */
export const DISPUTE_STATUS: Record<string, string> = {
  OPEN: 'Ouvert',
  IN_REVIEW: 'En instruction',
  AWAITING_EVIDENCE: 'Pièces attendues',
  RESOLVED: 'Réglé',
  CLOSED: 'Clos',
};
