import { describe, expect, it } from 'vitest';
import { FakeWhatsAppSender } from './fake-whatsapp-sender';
import { MessageDeliveryError, type OutboundMessage } from './message-sender';

function message(overrides: Partial<OutboundMessage> = {}): OutboundMessage {
  return {
    to: '+212600000000',
    subject: 'Votre départ demain',
    text: 'Rendez-vous à 8h place Jemaa el-Fna.',
    ...overrides,
  };
}

describe('WhatsApp simulator', () => {
  it('refuses to be constructed in production', () => {
    // It drops every message silently. In production that is a departure the
    // customer is never told about.
    expect(() => new FakeWhatsAppSender('production')).toThrow(/never run in production/);
  });

  it('accepts an E.164 number', async () => {
    const sender = new FakeWhatsAppSender('test');

    const result = await sender.send(message());

    expect(result.messageId).toMatch(/^simulated-/);
    expect(sender.outbox).toHaveLength(1);
  });

  it('refuses a Moroccan number written in national form', () => {
    // The mistake that will actually be made: 0600000000 rather than
    // +212600000000. The real API rejects it, so the simulator must too.
    const sender = new FakeWhatsAppSender('test');

    expect(() => sender.send(message({ to: '0600000000' }))).toThrow(MessageDeliveryError);
  });

  it('marks a malformed number as not worth retrying', () => {
    const sender = new FakeWhatsAppSender('test');

    try {
      sender.send(message({ to: 'not-a-number' }));
      expect.unreachable('should have thrown');
    } catch (error) {
      // Retrying for a day would waste the window in which the reminder is
      // still useful, and the number will not fix itself.
      expect((error as MessageDeliveryError).retryable).toBe(false);
    }
  });

  it('refuses an empty body', () => {
    const sender = new FakeWhatsAppSender('test');

    expect(() => sender.send(message({ text: '   ' }))).toThrow(/empty message body/);
  });

  it('does not record a message it refused', () => {
    const sender = new FakeWhatsAppSender('test');

    try {
      sender.send(message({ to: 'invalid' }));
    } catch {
      // expected
    }

    expect(sender.outbox).toHaveLength(0);
  });

  it('preserves the order messages were handed over', () => {
    const sender = new FakeWhatsAppSender('test');

    sender.send(message({ text: 'first' }));
    sender.send(message({ text: 'second' }));

    expect(sender.outbox.map((m) => m.text)).toEqual(['first', 'second']);
  });
});
