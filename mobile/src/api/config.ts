import { Platform } from 'react-native';
import Constants from 'expo-constants';

const METRO_PORTS = /^80(8\d|9\d)$/; // expo start dev-server ports (8081, 8082, ...)

/**
 * API base URL, in order of preference:
 *  1. EXPO_PUBLIC_API_URL (or extra.apiUrl) baked in at build/start time.
 *  2. Web admin panel served by the backend (/admin): the same origin.
 *     During `expo start --web` (port 808x): the same host on port 4000.
 *  3. Expo Go / dev server on a phone: the computer running Metro, port 4000.
 *  4. Android emulator fallback: 10.0.2.2 is the host computer.
 */
function resolveApiUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL || (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl;
  if (configured) return configured.replace(/\/+$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const { protocol, hostname, port, origin } = window.location;
    return METRO_PORTS.test(port) ? `${protocol}//${hostname}:4000/api/v1` : `${origin}/api/v1`;
  }
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `http://${host}:4000/api/v1`;
  return 'http://10.0.2.2:4000/api/v1';
}

export const API_URL: string = resolveApiUrl();
