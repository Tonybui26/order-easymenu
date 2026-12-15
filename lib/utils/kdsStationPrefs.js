/**
 * Snapshot of Master / Auto-print taken right before Kitchen Display forces
 * those prefs off, so leaving KDS can restore this device’s prior station role.
 */

const MASTER_BEFORE_KDS_KEY = "orderManagerMasterDeviceEnabledBeforeKds";
const AUTO_PRINT_BEFORE_KDS_KEY = "orderManagerAutoPrintingEnabledBeforeKds";

export function snapshotStationPrefsBeforeKds({
  masterDeviceEnabled,
  autoPrintingEnabled,
}) {
  if (typeof window === "undefined") return;
  localStorage.setItem(
    MASTER_BEFORE_KDS_KEY,
    masterDeviceEnabled ? "true" : "false",
  );
  localStorage.setItem(
    AUTO_PRINT_BEFORE_KDS_KEY,
    autoPrintingEnabled ? "true" : "false",
  );
}

/**
 * @returns {{ masterDeviceEnabled: boolean, autoPrintingEnabled: boolean } | null}
 */
export function readStationPrefsSnapshotBeforeKds() {
  if (typeof window === "undefined") return null;
  const masterRaw = localStorage.getItem(MASTER_BEFORE_KDS_KEY);
  const autoPrintRaw = localStorage.getItem(AUTO_PRINT_BEFORE_KDS_KEY);
  if (masterRaw == null && autoPrintRaw == null) return null;
  return {
    masterDeviceEnabled: masterRaw !== "false",
    autoPrintingEnabled: autoPrintRaw === "true",
  };
}

export function clearStationPrefsSnapshotBeforeKds() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(MASTER_BEFORE_KDS_KEY);
  localStorage.removeItem(AUTO_PRINT_BEFORE_KDS_KEY);
}
