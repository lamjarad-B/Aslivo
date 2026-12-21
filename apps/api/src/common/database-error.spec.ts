import { it, expect } from 'vitest';
import { safeErrorMessage, safeErrorStack, databaseErrorCode } from './database-error';
it('keeps the SQLSTATE but never the statement or values', () => {
  const err = new Error('Failed query: insert into customers\nparams: private@example.invalid', {
    cause: Object.assign(new Error('private@example.invalid'), {
      code: '23505',
      constraint_name: 'customers_unique',
    }),
  });
  expect(databaseErrorCode(err)).toBe('23505');
  expect(safeErrorMessage(err)).toContain('customers_unique');
  expect(safeErrorStack(err)).not.toContain('private@example.invalid');
});
