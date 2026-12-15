/**
 * Kitchen Display–only new-order alert prefs (device-local).
 * Defaults on: missing key means enabled.
 */

export const KDS_ALERT_POPUP_ENABLED_STORAGE_KEY =
  "orderManagerKdsAlertPopupEnabled";

export const KDS_ALERT_SOUND_ENABLED_STORAGE_KEY =
  "orderManagerKdsAlertSoundEnabled";

export const KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT =
  "order-manager-kds-alert-popup-enabled-changed";

export const KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT =
  "order-manager-kds-alert-sound-enabled-changed";

export function getKdsAlertPopupEnabled() {
  if (typeof window === "undefined") return true;
  return localStorage.getItem(KDS_ALERT_POPUP_ENABLED_STORAGE_KEY) !== "false";
}

export function setKdsAlertPopupEnabled(enabled) {
  if (typeof window === "undefined") return;
  localStorage.setItem(
    KDS_ALERT_POPUP_ENABLED_STORAGE_KEY,
    enabled ? "true" : "false",
  );
  window.dispatchEvent(
    new CustomEvent(KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT, {
      detail: { enabled: Boolean(enabled) },
    }),
  );
}

export function getKdsAlertSoundEnabled() {
  if (typeof window === "undefined") return true;
  return localStorage.getItem(KDS_ALERT_SOUND_ENABLED_STORAGE_KEY) !== "false";
}

export function setKdsAlertSoundEnabled(enabled) {
  if (typeof window === "undefined") return;
  localStorage.setItem(
    KDS_ALERT_SOUND_ENABLED_STORAGE_KEY,
    enabled ? "true" : "false",
  );
  window.dispatchEvent(
    new CustomEvent(KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT, {
      detail: { enabled: Boolean(enabled) },
    }),
  );
}
