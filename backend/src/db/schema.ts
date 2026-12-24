/**
 * Drizzle table definitions. The SQL in /migrations is the source of truth for
 * constraints, indexes, triggers and row level security; this file only gives
 * the queries their types. Column names are camelCase here and snake_case in
 * the database (drizzle `casing: 'snake_case'`).
 *
 * Primary keys are exposed as `_id` so API responses keep the shape the mobile
 * app already uses.
 */
import { pgSchema, uuid, text, boolean, bigint, integer, numeric, date, timestamp, jsonb } from 'drizzle-orm/pg-core';
import type { InstalmentStatus } from '../engine';

export const loanledger = pgSchema('loanledger');

const money = (name?: string) => (name ? bigint(name, { mode: 'number' }) : bigint({ mode: 'number' }));
const ts = () => timestamp({ withTimezone: true, mode: 'date' });
const day = () => date({ mode: 'string' });
const pk = () => uuid('id').primaryKey().defaultRandom();
const created = () => ts().notNull().defaultNow();

export const ROLES = ['ADMIN', 'STAFF'] as const;
export type Role = (typeof ROLES)[number];
export const ID_DOC_TYPES = ['AADHAAR', 'PAN', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'OTHER'] as const;
export const LOAN_STATUSES = ['PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'OVERDUE', 'COMPLETED', 'CANCELLED'] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];
export const PAYMENT_METHODS = ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'] as const;
export const PAYMENT_TYPES = ['REGULAR', 'PARTIAL', 'ADVANCE', 'FULL_SETTLEMENT'] as const;
export const NOTIFICATION_TYPES = ['EMI_UPCOMING', 'EMI_DUE', 'EMI_OVERDUE', 'PAYMENT_RECEIVED', 'LOAN_APPROVED', 'LOAN_PENDING_APPROVAL', 'STAFF'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];
export const PUSH_STATUSES = ['NOT_REQUESTED', 'NO_DEVICE', 'DISABLED', 'QUEUED', 'SENT', 'DELIVERED', 'FAILED'] as const;

export interface NotificationPrefs {
  push?: boolean;
  upcoming?: boolean;
  overdue?: boolean;
  payments?: boolean;
  approvals?: boolean;
}

export const counters = loanledger.table('counters', {
  name: text().primaryKey(),
  seq: bigint({ mode: 'number' }).notNull().default(0),
});

export const users = loanledger.table('users', {
  _id: pk(),
  employeeCode: text().notNull(),
  name: text().notNull(),
  email: text().notNull(),
  phone: text(),
  passwordHash: text().notNull(),
  role: text().$type<Role>().notNull().default('STAFF'),
  active: boolean().notNull().default(true),
  permissions: jsonb().$type<{ canCreateLoans: boolean }>().notNull().default({ canCreateLoans: false }),
  mustChangePassword: boolean().notNull().default(false),
  pushTokens: text().array().notNull().default([]),
  notificationPrefs: jsonb().$type<NotificationPrefs>().notNull().default({ push: true, upcoming: true, overdue: true, payments: true, approvals: true }),
  lastLoginAt: ts(),
  deactivatedAt: ts(),
  createdBy: uuid(),
  createdAt: created(),
  updatedAt: created(),
});

export const sessions = loanledger.table('sessions', {
  _id: pk(),
  user: uuid().notNull(),
  jti: text().notNull(),
  expiresAt: ts().notNull(),
  revokedAt: ts(),
  userAgent: text(),
  ip: text(),
  createdAt: created(),
});

export const borrowers = loanledger.table('borrowers', {
  _id: pk(),
  borrowerId: text().notNull(),
  fullName: text().notNull(),
  mobile: text().notNull(),
  altMobile: text(),
  email: text(),
  address: text(),
  city: text(),
  state: text(),
  pincode: text(),
  /** Only the document type and its last 4 characters - never the full number. */
  idDocument: jsonb().$type<{ docType?: (typeof ID_DOC_TYPES)[number]; last4?: string }>(),
  registrationDate: day().notNull(),
  assignedStaff: uuid(),
  notes: text(),
  active: boolean().notNull().default(true),
  deactivatedAt: ts(),
  createdBy: uuid(),
  createdAt: created(),
  updatedAt: created(),
});

export const loans = loanledger.table('loans', {
  _id: pk(),
  loanId: text().notNull(),
  borrower: uuid().notNull(),
  principal: money().notNull(),
  annualRatePercent: numeric({ precision: 9, scale: 4, mode: 'number' }).notNull(),
  interestType: text().$type<'FLAT' | 'REDUCING'>().notNull(),
  frequency: text().$type<'DAILY' | 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'YEARLY'>().notNull(),
  duration: integer().notNull(),
  durationUnit: text().$type<'DAYS' | 'WEEKS' | 'MONTHS' | 'YEARS'>().notNull(),
  dayCount: text().$type<'NOMINAL' | 'ACT_365' | 'ACT_ACT'>().notNull().default('NOMINAL'),
  roundingUnit: integer().notNull().default(1),
  numberOfInstalments: integer().notNull(),
  processingFee: money().notNull().default(0),
  startDate: day().notNull(),
  firstEmiDate: day().notNull(),
  maturityDate: day().notNull(),
  emiAmount: money().notNull(),
  totalInterest: money().notNull(),
  totalRepayment: money().notNull(),
  assignedStaff: uuid(),
  remarks: text(),
  status: text().$type<LoanStatus>().notNull().default('PENDING_APPROVAL'),
  approvedBy: uuid(),
  approvedAt: ts(),
  disbursedAt: ts(),
  disbursementDate: day(),
  closedAt: ts(),
  closureType: text().$type<'REGULAR' | 'EARLY_SETTLEMENT'>(),
  cancelledAt: ts(),
  cancelReason: text(),
  scheduleVersion: integer().notNull().default(0),
  outstandingPrincipal: money().notNull().default(0),
  outstandingTotal: money().notNull().default(0),
  totalPaid: money().notNull().default(0),
  principalPaid: money().notNull().default(0),
  interestPaid: money().notNull().default(0),
  lateFeePaid: money().notNull().default(0),
  interestWaived: money().notNull().default(0),
  overdueAmount: money().notNull().default(0),
  overdueSince: day(),
  lastPaymentAt: ts(),
  createdBy: uuid(),
  createdAt: created(),
  updatedAt: created(),
});

export const instalments = loanledger.table('instalments', {
  _id: pk(),
  loan: uuid().notNull(),
  borrower: uuid().notNull(),
  assignedStaff: uuid(),
  scheduleVersion: integer().notNull().default(1),
  number: integer().notNull(),
  dueDate: day().notNull(),
  openingBalance: money().notNull(),
  principalDue: money().notNull(),
  interestDue: money().notNull(),
  emiAmount: money().notNull(),
  lateFeeDue: money().notNull().default(0),
  principalPaid: money().notNull().default(0),
  interestPaid: money().notNull().default(0),
  lateFeePaid: money().notNull().default(0),
  principalWaived: money().notNull().default(0),
  interestWaived: money().notNull().default(0),
  lateFeeWaived: money().notNull().default(0),
  amountPaid: money().notNull().default(0),
  remaining: money().notNull().default(0),
  status: text().$type<InstalmentStatus>().notNull().default('PENDING'),
  paidAt: ts(),
  cancelled: boolean().notNull().default(false),
  cancelledReason: text(),
  createdAt: created(),
  updatedAt: created(),
});

export interface PaymentAllocation {
  instalment: string;
  number: number;
  principal: number;
  interest: number;
  lateFee: number;
  interestWaived: number;
}

export const payments = loanledger.table('payments', {
  _id: pk(),
  paymentId: text().notNull(),
  idempotencyKey: text().notNull(),
  loan: uuid().notNull(),
  borrower: uuid().notNull(),
  amount: money().notNull(),
  paidAt: ts().notNull(),
  businessDate: day().notNull(),
  method: text().$type<(typeof PAYMENT_METHODS)[number]>().notNull(),
  reference: text(),
  remarks: text(),
  type: text().$type<(typeof PAYMENT_TYPES)[number]>().notNull(),
  receivedBy: uuid().notNull(),
  allocations: jsonb().$type<PaymentAllocation[]>().notNull().default([]),
  principalComponent: money().notNull().default(0),
  interestComponent: money().notNull().default(0),
  lateFeeComponent: money().notNull().default(0),
  previousOutstanding: money().notNull(),
  currentOutstanding: money().notNull(),
  receipt: uuid(),
  receiptNumber: text(),
  createdAt: created(),
  updatedAt: created(),
});

export interface ReceiptSnapshot {
  organisationName?: string;
  organisationAddress?: string;
  organisationPhone?: string;
  borrowerName?: string;
  borrowerCode?: string;
  borrowerMobile?: string;
  loanCode?: string;
  principal?: number;
  frequency?: string;
  interestType?: string;
  annualRatePercent?: number;
  emiAmount?: number;
  amountReceived?: number;
  principalComponent?: number;
  interestComponent?: number;
  lateFeeComponent?: number;
  paymentType?: string;
  paymentMethod?: string;
  transactionReference?: string | null;
  previousOutstanding?: number;
  currentOutstanding?: number;
  staffName?: string;
  paymentCode?: string;
  instalmentsCovered?: number[];
  paidAt?: Date | string;
}

export const receipts = loanledger.table('receipts', {
  _id: pk(),
  receiptNumber: text().notNull(),
  payment: uuid().notNull(),
  loan: uuid().notNull(),
  borrower: uuid().notNull(),
  issuedBy: uuid().notNull(),
  issuedAt: ts().notNull(),
  snapshot: jsonb().$type<ReceiptSnapshot>().notNull(),
  createdAt: created(),
  updatedAt: created(),
});

export interface PushInfo {
  status: (typeof PUSH_STATUSES)[number];
  ticketIds: string[];
  error?: string;
  checkedAt?: string;
}

export const notifications = loanledger.table('notifications', {
  _id: pk(),
  user: uuid().notNull(),
  type: text().$type<NotificationType>().notNull(),
  title: text().notNull(),
  body: text().notNull(),
  data: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  read: boolean().notNull().default(false),
  readAt: ts(),
  dedupeKey: text(),
  push: jsonb().$type<PushInfo>().notNull().default({ status: 'NOT_REQUESTED', ticketIds: [] }),
  createdAt: created(),
  updatedAt: created(),
});

export const auditLogs = loanledger.table('audit_logs', {
  _id: pk(),
  actor: uuid(),
  actorName: text(),
  actorRole: text(),
  action: text().notNull(),
  entityType: text().notNull(),
  entityId: text(),
  entityCode: text(),
  summary: text(),
  before: jsonb(),
  after: jsonb(),
  ip: text(),
  createdAt: created(),
});

export interface SettingsSections {
  organisation: { name: string; address: string; phone: string };
  calculation: { defaultDayCount: 'NOMINAL' | 'ACT_365' | 'ACT_ACT'; roundingUnit: 1 | 100 };
  lateFee: { enabled: boolean; type: 'FIXED' | 'PER_DAY' | 'PERCENT_OF_DUE'; value: number; graceDays: number; maxPerInstalment: number };
  loans: { staffCanCreateByDefault: boolean; allowEarlySettlement: boolean };
  reminders: { enabled: boolean; daysBefore: number };
}

export const appSettings = loanledger.table('app_settings', {
  _id: pk(),
  key: text().notNull().default('global'),
  organisation: jsonb().$type<Partial<SettingsSections['organisation']>>().notNull().default({}),
  calculation: jsonb().$type<Partial<SettingsSections['calculation']>>().notNull().default({}),
  lateFee: jsonb().$type<Partial<SettingsSections['lateFee']>>().notNull().default({}),
  loans: jsonb().$type<Partial<SettingsSections['loans']>>().notNull().default({}),
  reminders: jsonb().$type<Partial<SettingsSections['reminders']>>().notNull().default({}),
  updatedBy: uuid(),
  createdAt: created(),
  updatedAt: created(),
});

export type UserRow = typeof users.$inferSelect;
export type PublicUser = Omit<UserRow, 'passwordHash'>;
export type BorrowerRow = typeof borrowers.$inferSelect;
export type LoanRow = typeof loans.$inferSelect;
export type InstalmentRow = typeof instalments.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
export type ReceiptRow = typeof receipts.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type AuditLogRow = typeof auditLogs.$inferSelect;
