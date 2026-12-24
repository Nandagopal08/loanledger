// Web admin panel: keep the JWT in sessionStorage, so it survives a page
// reload but is cleared when the browser tab/window is closed (safer on
// shared office computers than localStorage).
export const tokenStore = {
  get: async (key: string) => window.sessionStorage.getItem(key),
  set: async (key: string, value: string) => window.sessionStorage.setItem(key, value),
  remove: async (key: string) => window.sessionStorage.removeItem(key),
};
