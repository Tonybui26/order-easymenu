/**
 * Device-local Kitchen Display option: when every visible line is ticked,
 * mark hidden-group lines done as well. Off unless explicitly enabled.
 */

export const KDS_AUTO_COMPLETE_HIDDEN_GROUPS_STORAGE_KEY =
  "orderManagerKdsAutoCompleteHiddenGroups";

export const KDS_AUTO_COMPLETE_HIDDEN_GROUPS_CHANGED_EVENT =
  "order-manager-kds-auto-complete-hidden-groups-changed";

export function getKdsAutoCompleteHiddenGroups() {
  if (typeof window === "undefined") return false;
  return (
    localStorage.getItem(KDS_AUTO_COMPLETE_HIDDEN_GROUPS_STORAGE_KEY) === "true"
  );
}

export function setKdsAutoCompleteHiddenGroups(enabled) {
  if (typeof window === "undefined") return;
  localStorage.setItem(
    KDS_AUTO_COMPLETE_HIDDEN_GROUPS_STORAGE_KEY,
    enabled ? "true" : "false",
  );
  window.dispatchEvent(
    new CustomEvent(KDS_AUTO_COMPLETE_HIDDEN_GROUPS_CHANGED_EVENT, {
      detail: { enabled: Boolean(enabled) },
    }),
  );
}
