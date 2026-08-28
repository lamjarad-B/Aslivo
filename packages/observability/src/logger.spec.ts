import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { REDACTED_PATHS, REDACTION_PLACEHOLDER } from './redaction.js';
import { resolveCorrelationId } from './correlation.js';

/** Captures log output so redaction can be asserted on the real serialised line. */
function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(String(chunk));
      callback();
    },
  });

  const logger = pino(
    {
      base: { service: 'test' },
      redact: { paths: [...REDACTED_PATHS], censor: REDACTION_PLACEHOLDER },
    },
    stream,
  );

  return { logger, lines };
}

describe('logger redaction', () => {
  it('redacts credentials', () => {
    const { logger, lines } = captureLogger();

    logger.info({ password: 'hunter2', token: 'abc.def.ghi' }, 'attempt');

    expect(lines.join()).not.toContain('hunter2');
    expect(lines.join()).not.toContain('abc.def.ghi');
    expect(lines.join()).toContain(REDACTION_PLACEHOLDER);
  });

  it('redacts personal data', () => {
    const { logger, lines } = captureLogger();

    logger.info({ email: 'camille@example.test', phone: '+212600000000' }, 'booking');

    expect(lines.join()).not.toContain('camille@example.test');
    expect(lines.join()).not.toContain('+212600000000');
  });

  it('redacts payment identifiers', () => {
    const { logger, lines } = captureLogger();

    logger.info({ iban: 'MA64011519000001210000534921', cvv: '123' }, 'payout');

    expect(lines.join()).not.toContain('MA64011519000001210000534921');
  });

  it('keeps non-sensitive fields readable', () => {
    const { logger, lines } = captureLogger();

    logger.info({ bookingReference: 'ASL-2026-0000001' }, 'confirmed');

    expect(lines.join()).toContain('ASL-2026-0000001');
  });
});

describe('resolveCorrelationId', () => {
  it('keeps a well-formed inbound id', () => {
    expect(resolveCorrelationId('abc12345-def6')).toBe('abc12345-def6');
  });

  it.each([
    ['a log-forging newline', 'abc12345\ninjected'],
    ['a too-short value', 'short'],
    ['a non-string value', 42],
    ['an absent value', undefined],
  ])('generates a fresh id for %s', (_label, input) => {
    const resolved = resolveCorrelationId(input);

    expect(resolved).toMatch(/^[0-9a-f-]{36}$/);
  });
});
