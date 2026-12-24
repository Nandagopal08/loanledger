import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { CalcResult } from '../api/types';

export type TermsDraft = {
  principal: string;
  annualRatePercent: string;
  interestType: 'FLAT' | 'REDUCING';
  frequency: 'DAILY' | 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'YEARLY';
  duration: string;
  durationUnit: 'DAYS' | 'WEEKS' | 'MONTHS' | 'YEARS';
  startDate: string;
  firstEmiDate: string | null;
  processingFee: string;
};

export type RootStackParamList = {
  Tabs: undefined;
  Calculator: { initial?: Partial<TermsDraft> } | undefined;
  Schedule: { result: CalcResult; title?: string };
  BorrowerForm: { id?: string } | undefined;
  BorrowerDetail: { id: string };
  Borrowers: undefined;
  LoanForm: { id?: string; borrowerId?: string; terms?: TermsDraft } | undefined;
  LoanDetail: { id: string };
  Reschedule: { id: string };
  CollectPayment: { loanId: string; settlement?: boolean };
  PaymentSuccess: { paymentId: string };
  Payments: { loanId?: string; borrowerId?: string } | undefined;
  Receipts: undefined;
  Overdue: undefined;
  Reports: undefined;
  ReportView: { type: string; title: string };
  Staff: undefined;
  StaffForm: { id?: string } | undefined;
  StaffDetail: { id: string };
  Settings: undefined;
  AppSettings: undefined;
  ChangePassword: undefined;
  AuditLog: undefined;
  Notifications: undefined;
};

export type ScreenProps<K extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, K>;
