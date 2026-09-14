# ADR-0007 — The operator signs in with an email address

- **Status**: Accepted
- **Date**: 14 September 2026 (post-V1 hardening)
- **Deciders**: Product owner, technical lead

## Context

EF-200 in the cahier des charges reads "Inscription par téléphone avec code à usage unique", and
that is what was built: the operator space asked for a phone number, and a six-digit code was
issued for it.

Nothing ever delivered that code. The design assumed a WhatsApp Business sender, which needs a
verified business and approved message templates on Meta's timeline — neither exists. In its
place ran `FakeOtpSender`, which wrote the code to the API log and refused to start in production.
So the phone flow was, in practice, a sign-in that only somebody with access to the container logs
could complete, and the acceptance script for criterion 1 signed in by grepping `docker logs`.

Email, meanwhile, has been real since the notifications work: `SmtpEmailSender` goes over SMTP in
every environment — Mailpit locally, a provider in production — and the README already described
the operator sign-in as "code à usage unique par courriel, à lire dans Mailpit", ahead of the code.

The product owner settled it on 14 September 2026: the operator space signs in by email.

## Decision

The operator's **email address is the sign-in identity**. The one-time-code flow is unchanged in
shape — request a code, receive it, exchange it for a session — and the code now travels by email
through the same SMTP transport the departure reminders use.

- `operators.email` becomes `NOT NULL` with a unique index on `lower(email)` (migration 0024). The
  migration refuses to run, naming the rows, if an operator has no address or two share one: an
  identity cannot be invented on their behalf.
- The contracts normalise the address — trimmed, lower-cased — at registration and at both sign-in
  steps, so the case an operator types never decides whether they reach their account.
- The phone number stays required. It is the number a traveller or a guide calls, and it appears on
  the roadsheet; it is a contact, no longer an identity, and no longer has to be unique.
- Rate limits keep their two dimensions — per address and per caller IP — under new names. The
  per-IP budget matters more, not less: an outbound email costs sender reputation rather than money
  per message, and a burned domain is a cost every reminder pays.

## Alternatives rejected

| Alternative                                 | Why rejected                                                                                                                                                                                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Keep the phone and wait for WhatsApp**    | The account and template approval have no date. Until then the platform has no operator sign-in outside development, which is the one thing the acquisition plan cannot absorb.                                                                                  |
| **SMS through an aggregator**               | A paid contract and a per-message cost, for a channel the plan already intends to replace with WhatsApp. Email is already contracted, already monitored and already the channel the operator's invoices arrive on.                                               |
| **Email and password**                      | The original reasoning holds: operators are onboarded in the field and will not manage a password, and one remembered between two departures a week apart gets written on the van. A password also brings a reset flow, which is an email code with extra steps. |
| **Both identities, operator's choice**      | Two lookups, two uniqueness rules, two sets of rate-limit keys, and the enumeration defence has to hold on both. Twice the surface for a choice nobody asked for.                                                                                                |
| **Migrate silently, allowing a null email** | An operator with no address would be locked out with no message anywhere saying why. Refusing the migration with their names is the version of this that gets them called.                                                                                       |

## Consequences

- EF-200 is implemented as "inscription par e-mail avec code à usage unique". The traceability table
  records the deviation from the cahier des charges and points here.
- `FakeOtpSender` is gone. Locally the code is read in Mailpit (http://localhost:8026) — the same
  path production takes, with the same failure modes — and `pnpm run test:publish` reads it from
  Mailpit's API rather than from the container logs.
- The email carries the code in its body and nothing in its subject, and no link: a link in a
  sign-in email is what a phishing email looks like, and the operator already has the screen open.
- `AuthModule` builds its own `SmtpEmailSender` rather than importing `NotificationsModule`, which
  reaches into the voucher renderer. Two transports to one server is a cost worth paying to keep
  sign-in independent of PDF generation.
- In production the `SMTP_*` variables are now on the sign-in path. An SMTP outage that used to cost
  a delayed reminder now costs an operator their access — the alerting for it is the same, and
  should be watched as such.
- The WhatsApp channel stays where it was: a future delivery option for reminders and, if the
  product wants it later, a second factor. It is no longer the thing an operator's access waits on.
