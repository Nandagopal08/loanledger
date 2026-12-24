export type Role = 'ADMIN' | 'STAFF';
export type Frequency = 'DAILY' | 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'YEARLY';
export type InterestType = 'FLAT' | 'REDUCING';
export type DurationUnit = 'DAYS' | 'WEEKS' | 'MONTHS' | 'YEARS';
export type DayCount = 'NOMINAL' | 'ACT_365' | 'ACT_ACT';
export type LoanStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'ACTIVE' | 'OVERDUE' | 'COMPLETED' | 'CANCELLED';
export type InstalmentStatus = 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'WAIVED' | 'CANCELLED';
export type PaymentMethod = 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CHEQUE' | 'OTHER';

export interface User {
  _id: string;
  employeeCode: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  active: boolean;
  permissions: { canCreateLoans: boolean };
  mustChangePassword?: boolean;
  notificationPrefs?: Record<string, boolean>;
  lastLoginAt?: string;
  createdAt?: string;
}

export interface Borrower {
  _id: string;
  borrowerId: string;
  fullName: string;
  mobile: string;
  altMobile?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  pincode?: string;
  idDocument?: { docType?: string; last4?: string };
  registrationDate: string;
  assignedStaff?: { _id: string; name: string; employeeCode?: string } | string;
  notes?: string;
  active: boolean;
  outstanding?: number;
  overdue?: number;
  activeLoans?: number;
}

export interface ScheduleRow {
  number: number;
  dueDate: string;
  days: number;
  openingBalance: number;
  principal: number;
  interest: number;
  emi: number;
  closingBalance: number;
}

export interface CalcResult {
  emi: number;
  lastEmi: number;
  numberOfInstalments: number;
  totalPrincipal: number;
  totalInterest: number;
  totalRepayment: number;
  processingFee: number;
  netDisbursement: number;
  startDate: string;
  firstPaymentDate: string;
  lastPaymentDate: string;
  maturityDate: string;
  dayCount: DayCount;
  convention: string;
  schedule: ScheduleRow[];
}

export interface Loan {
  _id: string;
  loanId: string;
  borrower: Borrower | string;
  principal: number;
  annualRatePercent: number;
  interestType: InterestType;
  frequency: Frequency;
  duration: number;
  durationUnit: DurationUnit;
  dayCount: DayCount;
  numberOfInstalments: number;
  processingFee: number;
  startDate: string;
  firstEmiDate: string;
  maturityDate: string;
  emiAmount: number;
  totalInterest: number;
  totalRepayment: number;
  assignedStaff?: { _id: string; name: string } | string;
  remarks?: string;
  status: LoanStatus;
  disbursementDate?: string;
  closureType?: string;
  scheduleVersion: number;
  outstandingPrincipal: number;
  outstandingTotal: number;
  totalPaid: number;
  principalPaid: number;
  interestPaid: number;
  lateFeePaid: number;
  interestWaived: number;
  overdueAmount: number;
  createdAt: string;
  approvedBy?: { name: string };
  createdBy?: { name: string };
}

export interface Instalment {
  _id: string;
  number: number;
  scheduleVersion: number;
  dueDate: string;
  principalDue: number;
  interestDue: number;
  emiAmount: number;
  lateFeeDue: number;
  amountPaid: number;
  remaining: number;
  status: InstalmentStatus;
  cancelled: boolean;
  loan?: { _id: string; loanId: string } | string;
  borrower?: Borrower | string;
}

export interface Receipt {
  _id: string;
  receiptNumber: string;
  issuedAt: string;
  snapshot: Record<string, any>;
}

export interface Payment {
  _id: string;
  paymentId: string;
  amount: number;
  paidAt: string;
  method: PaymentMethod;
  reference?: string;
  remarks?: string;
  type: 'REGULAR' | 'PARTIAL' | 'ADVANCE' | 'FULL_SETTLEMENT';
  receiptNumber?: string;
  receipt?: Receipt | string;
  previousOutstanding: number;
  currentOutstanding: number;
  principalComponent: number;
  interestComponent: number;
  lateFeeComponent: number;
  allocations: Array<{ number: number; principal: number; interest: number; lateFee: number }>;
  borrower?: { _id: string; fullName: string; borrowerId: string };
  loan?: { _id: string; loanId: string };
  receivedBy?: { _id: string; name: string };
}

export interface Paged<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  pages: number;
}
