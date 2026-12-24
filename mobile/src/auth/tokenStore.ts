import * as SecureStore from 'expo-secure-store';

// Android: the JWT lives in the OS keystore (SecureStore), never in AsyncStorage.
// The web admin panel uses tokenStore.web.ts instead.
export const tokenStore = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};
