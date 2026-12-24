import type { ExpoConfig, ConfigContext } from 'expo/config';

/**
 * Environment-driven config layered on app.json.
 *  EXPO_PUBLIC_API_URL      API base URL baked into the build (e.g. https://api.example.com/api/v1)
 *  EAS_PROJECT_ID           set after `eas init`; required for remote push notifications
 *  ALLOW_CLEARTEXT_HTTP     "true" only for test builds talking to an http:// LAN server
 *  EXPO_WEB_BASE_URL        web admin panel only: path it is served under (the backend serves /admin)
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const allowHttp = process.env.ALLOW_CLEARTEXT_HTTP === 'true';
  const plugins = (config.plugins ?? []).filter((p) => p !== 'expo-build-properties');
  return {
    ...(config as ExpoConfig),
    ...(process.env.EXPO_WEB_BASE_URL ? { experiments: { ...config.experiments, baseUrl: process.env.EXPO_WEB_BASE_URL } } : {}),
    plugins: [...plugins, ['expo-build-properties', { android: { usesCleartextTraffic: allowHttp } }]],
    extra: {
      ...config.extra,
      apiUrl: process.env.EXPO_PUBLIC_API_URL,
      ...(process.env.EAS_PROJECT_ID ? { eas: { projectId: process.env.EAS_PROJECT_ID } } : {}),
    },
  };
};
