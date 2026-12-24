-- LoanLedger initial schema (PostgreSQL 15+ / Supabase).
--
-- Conventions
--   * Every table lives in the "loanledger" schema. Supabase's REST/GraphQL API
--     only exposes "public" by default, and row level security is enabled on
--     every table with no policies, so the anon/authenticated API keys can read
--     nothing. Only the backend's own database connection (the table owner)
--     can see the data.
--   * Money is BIGINT paise (1 rupee = 100). Never floating point.
--   * Business dates (due dates, collection dates) are DATE; instants are TIMESTAMPTZ.
--   * Payments, receipts and audit logs are append-only (enforced by triggers).
--     Loans and instalments cannot be deleted. Borrowers and users are only deactivated.

CREATE SCHEMA IF NOT EXISTS loanledger;
SET search_path TO loanledger;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION loanledger.forbid_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on %.% is not allowed: financial history is immutable', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

-- ---------------------------------------------------------------- counters
CREATE TABLE counters (
  name text PRIMARY KEY,
  seq  bigint NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------- users
CREATE TABLE users (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code        text NOT NULL UNIQUE,
  name                 text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  email                text NOT NULL UNIQUE CHECK (email = lower(email)),
  phone                text CHECK (length(phone) <= 20),
  password_hash        text NOT NULL,
  role                 text NOT NULL DEFAULT 'STAFF' CHECK (role IN ('ADMIN', 'STAFF')),
  active               boolean NOT NULL DEFAULT true,
  permissions          jsonb NOT NULL DEFAULT '{"canCreateLoans": false}',
  must_change_password boolean NOT NULL DEFAULT false,
  push_tokens          text[] NOT NULL DEFAULT '{}',
  notification_prefs   jsonb NOT NULL DEFAULT '{"push": true, "upcoming": true, "overdue": true, "payments": true, "approvals": true}',
  last_login_at        timestamptz,
  deactivated_at       timestamptz,
  created_by           uuid REFERENCES users(id),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_role_active_idx ON users (role, active);
CREATE INDEX users_push_tokens_idx ON users USING gin (push_tokens);

-- ---------------------------------------------------------------- sessions
CREATE TABLE sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user"      uuid NOT NULL REFERENCES users(id),
  jti         text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz,
  user_agent  text,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions ("user");
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- ---------------------------------------------------------------- borrowers
CREATE TABLE borrowers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  borrower_id       text NOT NULL UNIQUE,
  full_name         text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
  mobile            text NOT NULL CHECK (mobile ~ '^[6-9][0-9]{9}$'),
  alt_mobile        text CHECK (alt_mobile ~ '^[6-9][0-9]{9}$'),
  email             text CHECK (length(email) <= 200),
  address           text CHECK (length(address) <= 500),
  city              text CHECK (length(city) <= 80),
  state             text CHECK (length(state) <= 80),
  pincode           text CHECK (pincode ~ '^[0-9]{6}$'),
  -- Only the document type and its last 4 characters - never the full number.
  id_document       jsonb CHECK (id_document IS NULL OR (
                      (id_document->>'last4') IS NULL OR (id_document->>'last4') ~ '^[A-Za-z0-9]{1,4}$')),
  registration_date date NOT NULL,
  assigned_staff    uuid REFERENCES users(id),
  notes             text CHECK (length(notes) <= 2000),
  active            boolean NOT NULL DEFAULT true,
  deactivated_at    timestamptz,
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX borrowers_staff_idx ON borrowers (assigned_staff);
CREATE INDEX borrowers_mobile_idx ON borrowers (mobile);
CREATE INDEX borrowers_city_idx ON borrowers (lower(city));
CREATE INDEX borrowers_created_idx ON borrowers (created_at DESC);

-- ---------------------------------------------------------------- loans
CREATE TABLE loans (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id               text NOT NULL UNIQUE,
  borrower              uuid NOT NULL REFERENCES borrowers(id),
  principal             bigint NOT NULL CHECK (principal > 0),
  annual_rate_percent   numeric(9,4) NOT NULL CHECK (annual_rate_percent BETWEEN 0 AND 200),
  interest_type         text NOT NULL CHECK (interest_type IN ('FLAT', 'REDUCING')),
  frequency             text NOT NULL CHECK (frequency IN ('DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'YEARLY')),
  duration              integer NOT NULL CHECK (duration >= 1),
  duration_unit         text NOT NULL CHECK (duration_unit IN ('DAYS', 'WEEKS', 'MONTHS', 'YEARS')),
  day_count             text NOT NULL DEFAULT 'NOMINAL' CHECK (day_count IN ('NOMINAL', 'ACT_365', 'ACT_ACT')),
  rounding_unit         integer NOT NULL DEFAULT 1 CHECK (rounding_unit IN (1, 100)),
  number_of_instalments integer NOT NULL,
  processing_fee        bigint NOT NULL DEFAULT 0 CHECK (processing_fee >= 0),
  start_date            date NOT NULL,
  first_emi_date        date NOT NULL,
  maturity_date         date NOT NULL,
  emi_amount            bigint NOT NULL CHECK (emi_amount >= 0),
  total_interest        bigint NOT NULL CHECK (total_interest >= 0),
  total_repayment       bigint NOT NULL CHECK (total_repayment >= 0),
  assigned_staff        uuid REFERENCES users(id),
  remarks               text CHECK (length(remarks) <= 2000),
  status                text NOT NULL DEFAULT 'PENDING_APPROVAL'
                          CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'OVERDUE', 'COMPLETED', 'CANCELLED')),
  approved_by           uuid REFERENCES users(id),
  approved_at           timestamptz,
  disbursed_at          timestamptz,
  disbursement_date     date,
  closed_at             timestamptz,
  closure_type          text CHECK (closure_type IN ('REGULAR', 'EARLY_SETTLEMENT')),
  cancelled_at          timestamptz,
  cancel_reason         text,
  schedule_version      integer NOT NULL DEFAULT 0,
  -- Running balances, kept in step with instalments inside the same transaction.
  outstanding_principal bigint NOT NULL DEFAULT 0 CHECK (outstanding_principal >= 0),
  outstanding_total     bigint NOT NULL DEFAULT 0 CHECK (outstanding_total >= 0),
  total_paid            bigint NOT NULL DEFAULT 0 CHECK (total_paid >= 0),
  principal_paid        bigint NOT NULL DEFAULT 0 CHECK (principal_paid >= 0),
  interest_paid         bigint NOT NULL DEFAULT 0 CHECK (interest_paid >= 0),
  late_fee_paid         bigint NOT NULL DEFAULT 0 CHECK (late_fee_paid >= 0),
  interest_waived       bigint NOT NULL DEFAULT 0 CHECK (interest_waived >= 0),
  overdue_amount        bigint NOT NULL DEFAULT 0 CHECK (overdue_amount >= 0),
  overdue_since         date,
  last_payment_at       timestamptz,
  created_by            uuid REFERENCES users(id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX loans_borrower_idx ON loans (borrower);
CREATE INDEX loans_status_staff_idx ON loans (status, assigned_staff);
CREATE INDEX loans_staff_idx ON loans (assigned_staff);
CREATE INDEX loans_frequency_idx ON loans (frequency);
CREATE INDEX loans_created_idx ON loans (created_at DESC);
CREATE INDEX loans_disbursement_idx ON loans (disbursement_date);
CREATE TRIGGER loans_no_delete BEFORE DELETE ON loans FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------- instalments
CREATE TABLE instalments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan             uuid NOT NULL REFERENCES loans(id),
  borrower         uuid NOT NULL REFERENCES borrowers(id),
  assigned_staff   uuid REFERENCES users(id),
  schedule_version integer NOT NULL DEFAULT 1,
  number           integer NOT NULL CHECK (number >= 1),
  due_date         date NOT NULL,
  opening_balance  bigint NOT NULL CHECK (opening_balance >= 0),
  principal_due    bigint NOT NULL CHECK (principal_due >= 0),
  interest_due     bigint NOT NULL CHECK (interest_due >= 0),
  emi_amount       bigint NOT NULL CHECK (emi_amount >= 0),
  late_fee_due     bigint NOT NULL DEFAULT 0 CHECK (late_fee_due >= 0),
  principal_paid   bigint NOT NULL DEFAULT 0 CHECK (principal_paid >= 0),
  interest_paid    bigint NOT NULL DEFAULT 0 CHECK (interest_paid >= 0),
  late_fee_paid    bigint NOT NULL DEFAULT 0 CHECK (late_fee_paid >= 0),
  principal_waived bigint NOT NULL DEFAULT 0 CHECK (principal_waived >= 0),
  interest_waived  bigint NOT NULL DEFAULT 0 CHECK (interest_waived >= 0),
  late_fee_waived  bigint NOT NULL DEFAULT 0 CHECK (late_fee_waived >= 0),
  amount_paid      bigint NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  remaining        bigint NOT NULL DEFAULT 0 CHECK (remaining >= 0),
  status           text NOT NULL DEFAULT 'PENDING'
                     CHECK (status IN ('PENDING', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'WAIVED', 'CANCELLED')),
  paid_at          timestamptz,
  cancelled        boolean NOT NULL DEFAULT false,
  cancelled_reason text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  -- never pay more than is due on an instalment
  CHECK (principal_paid + principal_waived <= principal_due),
  CHECK (interest_paid + interest_waived <= interest_due),
  CHECK (late_fee_paid + late_fee_waived <= late_fee_due),
  UNIQUE (loan, schedule_version, number)
);
CREATE INDEX instalments_borrower_idx ON instalments (borrower);
CREATE INDEX instalments_staff_idx ON instalments (assigned_staff);
CREATE INDEX instalments_due_status_idx ON instalments (due_date, status);
CREATE INDEX instalments_open_idx ON instalments (loan, due_date) WHERE NOT cancelled AND remaining > 0;
CREATE TRIGGER instalments_no_delete BEFORE DELETE ON instalments FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------- payments
-- Immutable financial records: never edited or deleted.
CREATE TABLE payments (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id           text NOT NULL UNIQUE,
  idempotency_key      text NOT NULL UNIQUE,
  loan                 uuid NOT NULL REFERENCES loans(id),
  borrower             uuid NOT NULL REFERENCES borrowers(id),
  amount               bigint NOT NULL CHECK (amount >= 1),
  paid_at              timestamptz NOT NULL,
  business_date        date NOT NULL,
  method               text NOT NULL CHECK (method IN ('CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER')),
  reference            text CHECK (length(reference) <= 100),
  remarks              text CHECK (length(remarks) <= 500),
  type                 text NOT NULL CHECK (type IN ('REGULAR', 'PARTIAL', 'ADVANCE', 'FULL_SETTLEMENT')),
  received_by          uuid NOT NULL REFERENCES users(id),
  allocations          jsonb NOT NULL DEFAULT '[]',
  principal_component  bigint NOT NULL DEFAULT 0 CHECK (principal_component >= 0),
  interest_component   bigint NOT NULL DEFAULT 0 CHECK (interest_component >= 0),
  late_fee_component   bigint NOT NULL DEFAULT 0 CHECK (late_fee_component >= 0),
  previous_outstanding bigint NOT NULL CHECK (previous_outstanding >= 0),
  current_outstanding  bigint NOT NULL CHECK (current_outstanding >= 0),
  receipt              uuid,
  receipt_number       text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (principal_component + interest_component + late_fee_component = amount)
);
CREATE INDEX payments_loan_idx ON payments (loan);
CREATE INDEX payments_borrower_idx ON payments (borrower);
CREATE INDEX payments_received_by_idx ON payments (received_by);
CREATE INDEX payments_business_date_idx ON payments (business_date, received_by);
CREATE INDEX payments_paid_at_idx ON payments (paid_at DESC);
CREATE INDEX payments_method_idx ON payments (method);
CREATE TRIGGER payments_immutable BEFORE UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------- receipts
-- A frozen snapshot of everything printed, so a reprint matches what was issued.
CREATE TABLE receipts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number text NOT NULL UNIQUE,
  payment        uuid NOT NULL UNIQUE REFERENCES payments(id),
  loan           uuid NOT NULL REFERENCES loans(id),
  borrower       uuid NOT NULL REFERENCES borrowers(id),
  issued_by      uuid NOT NULL REFERENCES users(id),
  issued_at      timestamptz NOT NULL,
  snapshot       jsonb NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX receipts_loan_idx ON receipts (loan);
CREATE INDEX receipts_borrower_idx ON receipts (borrower);
CREATE INDEX receipts_issued_by_idx ON receipts (issued_by);
CREATE INDEX receipts_issued_at_idx ON receipts (issued_at DESC);
CREATE TRIGGER receipts_immutable BEFORE UPDATE OR DELETE ON receipts FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- payment.receipt and receipt.payment reference each other; both rows are written
-- in one transaction, so this side is checked at commit.
ALTER TABLE payments ADD CONSTRAINT payments_receipt_fk
  FOREIGN KEY (receipt) REFERENCES receipts(id) DEFERRABLE INITIALLY DEFERRED;

-- ---------------------------------------------------------------- notifications
-- push.status is DELIVERED only after the provider's receipt confirms it;
-- SENT means Expo accepted the message, not that the phone received it.
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user"     uuid NOT NULL REFERENCES users(id),
  type       text NOT NULL CHECK (type IN ('EMI_UPCOMING', 'EMI_DUE', 'EMI_OVERDUE', 'PAYMENT_RECEIVED',
                                           'LOAN_APPROVED', 'LOAN_PENDING_APPROVAL', 'STAFF')),
  title      text NOT NULL,
  body       text NOT NULL,
  data       jsonb NOT NULL DEFAULT '{}',
  read       boolean NOT NULL DEFAULT false,
  read_at    timestamptz,
  dedupe_key text UNIQUE,
  push       jsonb NOT NULL DEFAULT '{"status": "NOT_REQUESTED", "ticketIds": []}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications ("user", read, created_at DESC);
CREATE INDEX notifications_push_status_idx ON notifications ((push->>'status'));

-- ---------------------------------------------------------------- audit logs
CREATE TABLE audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor       uuid REFERENCES users(id),
  actor_name  text,
  actor_role  text,
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text,
  entity_code text,
  summary     text,
  before      jsonb,
  after       jsonb,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor, created_at DESC);
CREATE INDEX audit_logs_action_idx ON audit_logs (action);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id, created_at DESC);
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- ---------------------------------------------------------------- app settings
CREATE TABLE app_settings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text NOT NULL UNIQUE DEFAULT 'global',
  organisation jsonb NOT NULL DEFAULT '{}',
  calculation  jsonb NOT NULL DEFAULT '{}',
  late_fee     jsonb NOT NULL DEFAULT '{}',
  loans        jsonb NOT NULL DEFAULT '{}',
  reminders    jsonb NOT NULL DEFAULT '{}',
  updated_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- lock down
-- Row level security with no policies: nothing is reachable through Supabase's
-- anon / authenticated API roles. The backend connects as the table owner.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['counters', 'users', 'sessions', 'borrowers', 'loans', 'instalments', 'payments',
                           'receipts', 'notifications', 'audit_logs', 'app_settings'] LOOP
    EXECUTE format('ALTER TABLE loanledger.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA loanledger FROM anon';
    EXECUTE 'REVOKE ALL ON SCHEMA loanledger FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA loanledger FROM authenticated';
    EXECUTE 'REVOKE ALL ON SCHEMA loanledger FROM authenticated';
  END IF;
END $$;
