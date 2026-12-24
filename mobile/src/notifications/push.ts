import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../api/client';

const PREF_KEY = 'loanledger.pushEnabled';
/** Expo Go on Android has no remote push (SDK 53+); its channel APIs can also throw. */
const IN_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
let registered: string | null = null;

export function getRegisteredPushToken() {
  return registered;
}

// Push is Android-only; the web admin panel shows notifications from the in-app list.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export async function isPushPreferred(): Promise<boolean> {
  return (await AsyncStorage.getItem(PREF_KEY)) !== 'false';
}

export async function setPushPreferred(v: boolean) {
  await AsyncStorage.setItem(PREF_KEY, v ? 'true' : 'false');
}

export type PushResult = { ok: true; token: string } | { ok: false; reason: string };

/**
 * Ask permission, create the Android channel and register this device's Expo
 * push token with the API. Remote push needs a development or production
 * build (not Expo Go) and an EAS projectId.
 */
export async function registerForPush(): Promise<PushResult> {
  try {
    return await register();
  } catch (e) {
    // Push is optional: never let a setup failure surface as an app error.
    return { ok: false, reason: (e as Error).message };
  }
}

async function register(): Promise<PushResult> {
  if (IN_EXPO_GO) return { ok: false, reason: 'Push notifications need the installed LoanLedger app (not available in Expo Go)' };
  if (Platform.OS === 'web') return { ok: false, reason: 'Push notifications are available in the Android app only' };
  if (!(await isPushPreferred())) return { ok: false, reason: 'Push notifications are turned off on this device' };
  if (!Device.isDevice) return { ok: false, reason: 'Push notifications need a physical device' };
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'LoanLedger',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#1D4ED8',
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return { ok: false, reason: 'Notification permission was not granted' };
  const projectId = (Constants.expoConfig?.extra as any)?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return { ok: false, reason: 'No EAS projectId configured (run `eas init`), so remote push is unavailable' };
  try {
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await api.post('/notifications/push-token', { token });
    registered = token;
    return { ok: true, token };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

export async function unregisterPush() {
  if (registered) {
    try {
      await api.del('/notifications/push-token', { token: registered });
    } catch {}
    registered = null;
  }
}
