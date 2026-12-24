import React from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Icon } from 'react-native-paper';
import { useAuth } from '../auth/AuthContext';
import { colors } from '../theme';
import type { RootStackParamList } from './types';
import LoginScreen from '../screens/LoginScreen';
import DashboardScreen from '../screens/DashboardScreen';
import CalculatorScreen from '../screens/CalculatorScreen';
import ScheduleScreen from '../screens/ScheduleScreen';
import BorrowersScreen from '../screens/BorrowersScreen';
import BorrowerFormScreen from '../screens/BorrowerFormScreen';
import BorrowerDetailScreen from '../screens/BorrowerDetailScreen';
import LoansScreen from '../screens/LoansScreen';
import LoanFormScreen from '../screens/LoanFormScreen';
import LoanDetailScreen from '../screens/LoanDetailScreen';
import RescheduleScreen from '../screens/RescheduleScreen';
import CollectionsScreen from '../screens/CollectionsScreen';
import CollectPaymentScreen from '../screens/CollectPaymentScreen';
import PaymentSuccessScreen from '../screens/PaymentSuccessScreen';
import PaymentsScreen from '../screens/PaymentsScreen';
import ReceiptsScreen from '../screens/ReceiptsScreen';
import OverdueScreen from '../screens/OverdueScreen';
import ReportsScreen from '../screens/ReportsScreen';
import ReportViewScreen from '../screens/ReportViewScreen';
import StaffScreen from '../screens/StaffScreen';
import StaffFormScreen from '../screens/StaffFormScreen';
import StaffDetailScreen from '../screens/StaffDetailScreen';
import SettingsScreen from '../screens/SettingsScreen';
import AppSettingsScreen from '../screens/AppSettingsScreen';
import ChangePasswordScreen from '../screens/ChangePasswordScreen';
import AuditLogScreen from '../screens/AuditLogScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import MoreScreen from '../screens/MoreScreen';
import { Loading } from '../components/ui';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator();

const tabIcon = (name: string) => ({ color, size }: { color: string; size: number }) => <Icon source={name} color={color} size={size} />;

/** Web admin panel on a desktop-width window: tabs become a left sidebar. */
function useSidebar() {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= 900;
}

function Tabs() {
  const sidebar = useSidebar();
  return (
    <Tab.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.navy },
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '700' },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.grey,
        ...(sidebar
          ? {
              tabBarPosition: 'left' as const,
              tabBarVariant: 'material' as const,
              tabBarLabelPosition: 'beside-icon' as const,
              tabBarStyle: { width: 230, paddingTop: 12 },
              tabBarLabelStyle: { fontSize: 14, fontWeight: '600' as const },
            }
          : {
              tabBarStyle: { height: 62, paddingBottom: 8, paddingTop: 6 },
              tabBarLabelStyle: { fontSize: 11, fontWeight: '600' as const },
            }),
      }}
    >
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ tabBarIcon: tabIcon('view-dashboard-outline'), title: 'LoanLedger', tabBarLabel: 'Dashboard' }} />
      <Tab.Screen name="BorrowersTab" component={BorrowersScreen} options={{ tabBarIcon: tabIcon('account-group-outline'), title: 'Borrowers', tabBarLabel: 'Borrowers' }} />
      <Tab.Screen name="Collections" component={CollectionsScreen} options={{ tabBarIcon: tabIcon('cash-plus'), title: 'Collect EMI', tabBarLabel: 'Collect' }} />
      <Tab.Screen name="Loans" component={LoansScreen} options={{ tabBarIcon: tabIcon('file-document-multiple-outline'), title: 'Loans' }} />
      {sidebar ? (
        <>
          <Tab.Screen name="OverdueTab" component={OverdueScreen as React.ComponentType<any>} options={{ tabBarIcon: tabIcon('alert-circle-outline'), title: 'Overdue', tabBarLabel: 'Overdue' }} />
          <Tab.Screen name="ReportsTab" component={ReportsScreen as React.ComponentType<any>} options={{ tabBarIcon: tabIcon('chart-box-outline'), title: 'Reports', tabBarLabel: 'Reports' }} />
        </>
      ) : null}
      <Tab.Screen name="More" component={MoreScreen} options={{ tabBarIcon: tabIcon('dots-grid'), title: 'More' }} />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const { ready, user, isAdmin } = useAuth();
  if (!ready) return <Loading label="Starting LoanLedger" />;
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.navy },
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '700' },
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      {!user ? (
        <Stack.Screen name={'Login' as never} component={LoginScreen} options={{ headerShown: false }} />
      ) : (
        <>
          <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
          <Stack.Screen name="Calculator" component={CalculatorScreen} options={{ title: 'EMI Calculator' }} />
          <Stack.Screen name="Schedule" component={ScheduleScreen} options={{ title: 'Repayment schedule' }} />
          <Stack.Screen name="Borrowers" component={BorrowersScreen} options={{ title: 'Borrowers' }} />
          <Stack.Screen name="BorrowerForm" component={BorrowerFormScreen} options={{ title: 'Borrower' }} />
          <Stack.Screen name="BorrowerDetail" component={BorrowerDetailScreen} options={{ title: 'Borrower' }} />
          <Stack.Screen name="LoanForm" component={LoanFormScreen} options={{ title: 'Loan' }} />
          <Stack.Screen name="LoanDetail" component={LoanDetailScreen} options={{ title: 'Loan' }} />
          <Stack.Screen name="CollectPayment" component={CollectPaymentScreen} options={{ title: 'Collect payment' }} />
          <Stack.Screen name="PaymentSuccess" component={PaymentSuccessScreen} options={{ title: 'Payment recorded', headerBackVisible: false, gestureEnabled: false }} />
          <Stack.Screen name="Payments" component={PaymentsScreen} options={{ title: 'Payment history' }} />
          <Stack.Screen name="Receipts" component={ReceiptsScreen} options={{ title: 'Receipts' }} />
          <Stack.Screen name="Overdue" component={OverdueScreen} options={{ title: 'Overdue' }} />
          <Stack.Screen name="Reports" component={ReportsScreen} options={{ title: 'Reports' }} />
          <Stack.Screen name="ReportView" component={ReportViewScreen} options={{ title: 'Report' }} />
          <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Settings' }} />
          <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: 'Change password' }} />
          <Stack.Screen name="Notifications" component={NotificationsScreen} options={{ title: 'Notifications' }} />
          {isAdmin ? (
            <>
              <Stack.Screen name="Reschedule" component={RescheduleScreen} options={{ title: 'Reschedule loan' }} />
              <Stack.Screen name="Staff" component={StaffScreen} options={{ title: 'Staff' }} />
              <Stack.Screen name="StaffForm" component={StaffFormScreen} options={{ title: 'Staff member' }} />
              <Stack.Screen name="StaffDetail" component={StaffDetailScreen} options={{ title: 'Staff member' }} />
              <Stack.Screen name="AppSettings" component={AppSettingsScreen} options={{ title: 'App settings' }} />
              <Stack.Screen name="AuditLog" component={AuditLogScreen} options={{ title: 'Audit log' }} />
            </>
          ) : null}
        </>
      )}
    </Stack.Navigator>
  );
}
