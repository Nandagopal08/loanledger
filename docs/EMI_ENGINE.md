# EMI engine

Source: [backend/src/engine](../backend/src/engine). This is pure TypeScript with
no database or HTTP code, tested in
[backend/tests/engine](../backend/tests/engine) (`npm run test:engine`).
The mobile app never calculates money itself: the calculator screen calls
`POST /api/v1/loans/calculate`, so the app and the stored loans always agree.

## Money

- Every amount is an **integer number of paise** (₹1 = 100 paise). Integer arithmetic in JavaScript is exact up to 2^53, about ₹90 lakh crore.
- Clients send rupees as strings or numbers with at most 2 decimals. The API converts them to paise exactly, with no floating-point multiply (`rupeesToPaise`).
- Rate arithmetic (division, powers) uses `decimal.js` with 40 significant digits and is rounded **half-up to the paise**.

## Inputs

| Field | Meaning |
| --- | --- |
| `principal` | loan amount (paise) |
| `annualRatePercent` | e.g. `24` = 24% per annum, 0–200 |
| `interestType` | `FLAT` or `REDUCING` |
| `frequency` | `DAILY`, `WEEKLY`, `FORTNIGHTLY` (every 15 days), `MONTHLY`, `YEARLY` |
| `duration` + `durationUnit` | loan term: `DAYS`, `WEEKS`, `MONTHS`, `YEARS` |
| `startDate` | loan / disbursement start, `YYYY-MM-DD` |
| `firstEmiDate` | optional; default is one period after the start date |
| `processingFee` | optional, paise; reduces net disbursement, not part of the schedule |
| `dayCount` | reducing-balance convention (below); default from admin settings |
| `roundingUnit` | `1` = EMI to the paise, `100` = EMI to the whole rupee |

## Number of instalments

`n` = the number of whole frequency periods, stepped on the calendar from the
start date, that fit within `start + duration`:

| Example | n |
| --- | --- |
| 12 months, monthly | 12 |
| 1 year, daily, starting 2026 | 365 |
| 1 year, daily, starting 1 Jan 2028 (leap) | 366 |
| 1 year, weekly | 52 |
| 1 year, every 15 days | 24 (24 × 15 = 360 days ≤ 365) |
| 6 months, every 15 days from 1 Jan 2026 | 12 (181 days) |

A term shorter than one period is rejected. A custom first EMI date shifts the
dates but does not change `n`.

## Due dates (calendar rules)

Due date *k* (0-based) is computed from the first EMI date, never by
accumulating from the previous due date, so dates do not drift:

- **Daily / weekly / 15-day:** first + k × 1 / 7 / 15 calendar days.
- **Monthly:** first + k calendar months, **keeping the original day of month** and clamping to the month end when that day doesn't exist. 31 Jan → 28 Feb (29 in leap years) → 31 Mar → 30 Apr → 31 May.
- **Yearly:** first + k calendar years. 29 Feb → 28 Feb in non-leap years → back to 29 Feb in leap years.

Dates are plain `YYYY-MM-DD` strings, so the server or phone timezone never
shifts a due date. "Today" is taken in `BUSINESS_TIMEZONE` (default Asia/Kolkata).

## Flat interest

```
term in years  = years | months / 12 | weeks × 7 / 365 | days / 365
Total interest = P × R × term in years          (rounded to the paise)
Total repayment = P + Total interest
EMI            = Total repayment / n            (rounded to roundingUnit)
```

Each instalment carries `round(I / n)` interest and `EMI − interest` principal.

## Reducing balance

Each period's interest is the outstanding principal × the periodic rate `r_k`:

| `dayCount` | periodic rate |
| --- | --- |
| `NOMINAL` (default) | R/365 daily, R×7/365 weekly, R×15/365 every 15 days, R/12 monthly, R yearly. Same every period. |
| `ACT_365` | R × actual days in the period / 365 (Actual/365 Fixed) |
| `ACT_ACT` | R × Σ over calendar years of (days in that year / 365 or 366). Periods in a leap year accrue at the leap rate. |

The equal instalment is

```
EMI = P / Σ_{k=1..n} Π_{j=1..k} 1 / (1 + r_j)
```

which, when every `r_j = r`, is exactly the textbook
`P × r × (1+r)^n / ((1+r)^n − 1)` (verified in tests, e.g. ₹1,00,000 at 12% for
12 months = ₹8,884.88). The general form also handles unequal periods
(actual-day conventions, a long first period from a custom first EMI date).

Under `NOMINAL`, a custom first EMI date does not change the first period's
interest. Use `ACT_365` or `ACT_ACT` if broken-period interest must be exact.

## Rounding and the final instalment

Interest per period is rounded to the paise. The EMI is rounded to
`roundingUnit`. The **last instalment repays all remaining principal** plus its
interest, so total principal always equals P and the closing balance is exactly
0. The engine asserts this invariant on every calculation.

## Payment allocation

[ledger.ts](../backend/src/engine/ledger.ts)

- Payments are applied to the **oldest unpaid instalment first**. Within an instalment, the order is late fee → interest → principal.
- A payment larger than what's due flows into future instalments (advance). A payment larger than the whole outstanding balance is rejected.
- Classification: `FULL_SETTLEMENT` (clears everything), `REGULAR` (exactly what is due, or exactly the next instalment when nothing is due), `PARTIAL` (less), `ADVANCE` (more).
- Instalment status: `PAID`, `PARTIALLY_PAID`, `PENDING`, `OVERDUE` (due date passed with money left), `WAIVED` (cleared only by waiver), `CANCELLED` (superseded by a reschedule).

## Early closure (settlement quote)

On the quote date the borrower pays:

1. everything already due, including late fees;
2. all remaining principal;
3. interest for the current running period, pro-rata by elapsed days.

Interest on later instalments is **waived**: recorded in `interestWaived`,
never deleted. The quote is recomputed inside the payment transaction. If it
changed since the user saw it, the API returns `409 QUOTE_CHANGED` with the new
quote.

## Late fees

Off by default (admin setting). When enabled: `FIXED` per instalment,
`PER_DAY`, or `PERCENT_OF_DUE`, with grace days and an optional cap. Fees are
stored in the instalment's own `lateFeeDue` field and shown separately on
statements and receipts. They are **never added to principal or interest**,
and an already-charged fee is never reduced by a recalculation.

## Rescheduling

Paid history is never edited. Instalments due on or before the effective date
are kept unchanged and still owed. Later instalments are marked `CANCELLED`
(superseded, with a reason), and their unpaid principal becomes the principal of
a new schedule version (`scheduleVersion + 1`) with new terms. Instalment
numbering continues. Every reschedule writes a `LOAN_RESCHEDULED` audit entry
with before/after terms and the reason. Rescheduling is refused if a future
instalment has interest paid in advance; settle it or wait until it falls due.
