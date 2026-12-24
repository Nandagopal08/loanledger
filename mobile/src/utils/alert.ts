import { Alert as RNAlert, Platform, type AlertButton, type AlertOptions } from 'react-native';

/**
 * Drop-in replacement for React Native's Alert. On Android it is the native
 * dialog; in the web admin panel (where RN Alert is a no-op) it falls back to
 * the browser's alert/confirm so messages and confirmations still work.
 */
function webAlert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
  const text = [title, message].filter(Boolean).join('\n\n');
  const actions = (buttons ?? []).filter((b) => b.style !== 'cancel');
  const cancel = (buttons ?? []).find((b) => b.style === 'cancel');
  if (actions.length <= 1 && !cancel) {
    window.alert(text);
    actions[0]?.onPress?.();
    return;
  }
  // One confirm dialog: OK runs the last non-cancel action, Cancel runs the cancel button.
  if (window.confirm(text)) actions[actions.length - 1]?.onPress?.();
  else if (cancel) cancel.onPress?.();
  else options?.onDismiss?.();
}

export const Alert = {
  alert: (title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) =>
    Platform.OS === 'web' ? webAlert(title, message, buttons, options) : RNAlert.alert(title, message, buttons, options),
};
