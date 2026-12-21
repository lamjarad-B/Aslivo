import { Injectable, type PipeTransform } from '@nestjs/common';
import { ZodError, type ZodType } from 'zod';
import type { FieldError } from '@aslivo/contracts';
import { ApiException } from './api-exception';

/**
 * Validates a payload against a Zod schema from `@aslivo/contracts`.
 *
 * Zod is the single source of truth for request shapes, shared with the
 * frontends. `class-validator` would force the same rules to be written twice —
 * once as decorators here, once as types there — and the two copies would
 * eventually disagree.
 */
@Injectable()
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);

    if (!result.success) {
      throw ApiException.validation(toFieldErrors(result.error));
    }

    return result.data;
  }
}

/**
 * Maps Zod issues to the wire format.
 *
 * Only the path and the message are exposed — never the received value, which
 * may be a password or a card number the caller sent by mistake.
 */
export function toFieldErrors(error: ZodError): FieldError[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || '(root)',
    message: /^(Invalid |Too |Unrecognized |Expected |Required|String must|Number must)/.test(
      issue.message,
    )
      ? issue.code === 'too_small'
        ? `Valeur trop courte ou trop petite (minimum ${issue.minimum}).`
        : issue.code === 'too_big'
          ? `Valeur trop longue ou trop grande (maximum ${issue.maximum}).`
          : 'Valeur invalide. Vérifiez ce champ.'
      : issue.message,
  }));
}
