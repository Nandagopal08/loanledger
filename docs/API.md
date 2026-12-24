# LoanLedger REST API (v1)

Base URL: `http://<host>:4000/api/v1`. All bodies are JSON. Health check: `GET /health` (no auth).

## Conventions

- **Auth:** `Authorization: Bearer <token>` on every route except `/auth/login`, `/auth/bootstrap-status` and the very first `/auth/register`.
- **Money in requests:** rupees as a string or number with ≤ 2 decimals (`"1500.50"`). **Money in responses:** integer **paise** (`150050`).
- **Dates:** `YYYY-MM-DD` calendar dates. Timestamps are ISO-8601 UTC.
- **Pagination:** `?page=1&limit=20` (limit ≤ 200). Paged responses: `{ items, page, limit, total, pages }`.
- **Errors:** `{ "error": { "code", "message", "details?" } }`

| Status | code | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | validation failed (`details: [{ path, message }]`), malformed JSON or id |
| 401 | `UNAUTHORIZED` | missing, expired or revoked token; inactive account |
| 403 | `FORBIDDEN` | role or assignment does not allow it |
| 404 | `NOT_FOUND` | |
| 409 | `CONFLICT` / `DUPLICATE` | state conflict (e.g. editing an approved loan), possible duplicate payment, quote changed |
| 422 | `CALCULATION_ERROR`, `OVERPAYMENT`, `NOTHING_DUE`, … | financial rule violated |
| 429 | `RATE_LIMITED` | too many requests (login: 20 per 15 min per IP by default) |
| 500 | `INTERNAL` | generic message; details only in server logs |

Password hashes, tokens and push tokens never appear in responses.

## Auth

| Method & path | Role | Notes |
| --- | --- | --- |
| `GET /auth/bootstrap-status` | public | `{ needsAdmin }`: true when no user exists |
| `POST /auth/register` | public **only when no users exist** (creates the first ADMIN); afterwards admin | `{ name, email, phone?, password }`. Password: 8+ chars, a letter and a number |
| `POST /auth/login` | public | `{ email, password }` → `{ token, expiresAt, user }` |
| `POST /auth/logout` | any | revokes this session server-side; optional `{ pushToken }` to detach the device |
| `POST /auth/logout-all` | any | revokes all of the caller's sessions |
| `GET /auth/me` | any | `{ user, permissions: { canCreateLoans } }` |
| `POST /auth/change-password` | any | `{ currentPassword, newPassword }`; ends the caller's other sessions |

Tokens are HS256 JWTs (`JWT_EXPIRES_IN`, default 12h). Each carries a `jti`
that must match an unrevoked row in `sessions`, so logout, deactivation and
password resets take effect immediately.

## Dashboard

| | | |
| --- | --- | --- |
| `GET /dashboard` | any | `{ asOf, totals, charts: { daily, weekly, monthly, yearly, byFrequency, staffPerformance }, recentTransactions, upcomingEmis }` |
| `GET /dashboard/summary` | any | totals only |
| `GET /dashboard/collections` | any | the four collection series |

Staff see their own figures: loans and borrowers assigned to them, and
payments they received. `totals.staff` is admin only.

## Borrowers

| | | |
| --- | --- | --- |
| `GET /borrowers` | any (staff: assigned) | filters `search, city, staffId (admin), status=ACTIVE\|INACTIVE\|ALL, hasOverdue=true` → items include `outstanding, overdue, activeLoans` |
| `POST /borrowers` | any | `{ fullName, mobile, altMobile?, email?, address?, city?, state?, pincode?, idDocument?: { type, number }, registrationDate?, assignedStaff? (admin), notes? }`. Only the last 4 characters of `idDocument.number` are stored. Mobile: 10 digits starting 6–9; one active borrower per mobile |
| `GET /borrowers/:id` | any (assigned) | `{ borrower, loans, payments, overdueInstalments, summary }` |
| `PATCH /borrowers/:id` | any (assigned) | partial body. Changing `assignedStaff` (admin) also moves open loans |
| `POST /borrowers/:id/deactivate` | any (assigned) | soft delete; refused while loans are open |
| `POST /borrowers/:id/reactivate` | any (assigned) | |

## Loans

| | | |
| --- | --- | --- |
| `POST /loans/calculate` | any | terms → EMI result + full schedule (no save). See [EMI_ENGINE.md](EMI_ENGINE.md) |
| `GET /loans` | any (staff: assigned) | filters `search, status (or LIVE), frequency, borrowerId, staffId` |
| `POST /loans` | admin, or staff with `canCreateLoans` | terms + `{ borrowerId, assignedStaff? (admin), remarks? }` → status `PENDING_APPROVAL` |
| `GET /loans/:id` | assigned | `{ loan, instalments, payments }`. `:id` may be the record id (UUID) or the loan code (`LN-2026-000001`) |
| `PATCH /loans/:id` | assigned | terms editable only while `PENDING_APPROVAL` (recalculated, audit diff); `remarks`, `assignedStaff` (admin) any time |
| `GET /loans/:id/history` | assigned | audit entries for the loan |
| `GET /loans/:id/schedule` | assigned | current schedule version |
| `GET /loans/:id/statement.pdf` | assigned | loan statement PDF |
| `GET /loans/:id/settlement-quote` | assigned | early-closure quote `{ amount, principal, interest, lateFee, interestWaived, lines, outstanding }` |
| `POST /loans/:id/approve` | admin | generates the instalment schedule → `APPROVED` |
| `POST /loans/:id/disburse` | admin | `{ disbursementDate? }` (must be before the first EMI) → `ACTIVE` |
| `POST /loans/:id/cancel` | admin | `{ reason }`; only before disbursement and with no payments |
| `POST /loans/:id/close` | admin | only when nothing is outstanding (normally automatic) |
| `POST /loans/:id/reschedule` | admin | `{ duration, durationUnit, reason, effectiveDate?, annualRatePercent?, interestType?, frequency?, firstEmiDate?, dayCount? }` |

Lifecycle: `PENDING_APPROVAL → APPROVED → ACTIVE ⇄ OVERDUE → COMPLETED`, or `→ CANCELLED` before disbursement.

## Payments & receipts

| | | |
| --- | --- | --- |
| `POST /payments` | assigned | `{ loanId, amount, method: CASH\|UPI\|BANK_TRANSFER\|CHEQUE\|OTHER, reference? (required for UPI/bank/cheque), remarks?, idempotencyKey, mode?: AUTO\|SETTLEMENT, confirmDuplicate? }` → `201 { payment (with receipt), duplicate:false, loanStatus, outstanding }` |
| `GET /payments/due/:loanId` | assigned | pending instalments, `amountDue`, `outstanding` |
| `GET /payments` | admin: all; staff: received by them or on their loans | filters `loanId, borrowerId, staffId, method, type, from, to, search` + `totalAmount` |
| `GET /payments/:id` | as above | payment with receipt |
| `GET /receipts` | as above | `search, loanId` |
| `GET /receipts/:id` | | `:id` = record id (UUID) or receipt number |
| `GET /receipts/:id/pdf` | | receipt PDF |

**Duplicate protection.** The client generates one `idempotencyKey` (UUID) per
intended payment and reuses it on retries. A repeated key returns the original
payment with `200` and `duplicate: true`, even when two requests race. A
*different* key with the same amount on the same loan by the same user within
2 minutes returns `409` with `details.code = POSSIBLE_DUPLICATE` unless
`confirmDuplicate: true` is sent.

**Atomicity.** Allocation, instalment updates, loan balances, payment, receipt
number and audit entry are written in one PostgreSQL transaction, with the loan row locked (`SELECT … FOR UPDATE`).

**Settlement.** With `mode: "SETTLEMENT"`, `amount` must equal the current
quote. Otherwise the response is `409` with `details.code = QUOTE_CHANGED` and
the fresh quote.

## Overdue & reports

| | | |
| --- | --- | --- |
| `GET /reports/overdue-list` | any (staff: own) | `staffId, borrowerId, bucket=1-7\|8-15\|16-30\|30+` → per-loan rows aged by oldest unpaid instalment, `buckets`, `totalAmount` |
| `GET /reports` | any | report types available to the caller |
| `GET /reports/:type` | admin (staff: collection, transaction, overdue and staff reports) | `from, to, staffId, borrowerId, frequency, status, method, format=json\|pdf\|xlsx` |

Report types: `daily-collection`, `weekly-collection`, `monthly-collection`,
`yearly-collection`, `borrowers`, `disbursements`, `outstanding`, `overdue`,
`staff-collection`, `interest-income`, `closed-loans`, `transactions`.
JSON shape: `{ title, subtitle, columns: [{ key, label, type }], rows, totals, generatedAt, generatedBy }`.
Exports are recorded in the audit log.

## Staff (admin unless noted)

| | | |
| --- | --- | --- |
| `GET /staff/performance` | any (staff: self) | per staff: total / today / month collection, borrowers, active loans, pending, overdue, outstanding |
| `GET /staff` | admin | `search, active, role` |
| `POST /staff` | admin | `{ name, email, phone?, role, canCreateLoans, password }`. User must change the password on first sign-in |
| `GET /staff/:id` | admin | `{ user, performance, activity }` |
| `PATCH /staff/:id` | admin | partial; `active:false` ends all their sessions. Admins cannot deactivate or demote themselves |
| `POST /staff/:id/reset-password` | admin | `{ newPassword }`; ends sessions, forces a change |
| `POST /staff/:id/assign` | admin | `{ borrowerIds[], loanIds[], includeLoans }` |

## Notifications, settings, audit

| | | |
| --- | --- | --- |
| `GET /notifications` | any | own notifications + `unread` |
| `POST /notifications/read` | any | `{ ids[] }` or `{ all: true }` |
| `POST /notifications/push-token` / `DELETE` | any | `{ token }` (Expo push token) |
| `PUT /notifications/preferences` | any | `{ push?, upcoming?, overdue?, payments?, approvals? }` |
| `POST /notifications/broadcast` | admin | `{ title, body, staffIds? }` |
| `GET /settings` | any | organisation, calculation defaults, late-fee policy, loan and reminder settings |
| `PUT /settings` | admin | partial sections. Late fee `value` is rupees for FIXED/PER_DAY and a percent for PERCENT_OF_DUE |
| `GET /audit-logs` | admin | `actorId, action, entityType, entityId, from, to, search` |
| `POST /maintenance/refresh-overdue` | admin | runs the overdue / late-fee refresh now |

Push status on each notification: `NOT_REQUESTED`, `DISABLED`, `NO_DEVICE`,
`SENT` (accepted by Expo), `DELIVERED` / `FAILED` (from Expo push receipts only).
