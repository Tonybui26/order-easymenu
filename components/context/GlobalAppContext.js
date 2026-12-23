"use client";

import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import {
  getNotificationSoundId,
  setNotificationSoundId as persistNotificationSoundId,
} from "@/lib/utils/notificationSound";
import {
  getNewOrderAlertsMuted,
  setNewOrderAlertsMuted as persistNewOrderAlertsMuted,
  NEW_ORDER_ALERTS_MUTED_CHANGED_EVENT,
} from "@/lib/utils/newOrderAlerts";
import {
  getAutoPrintingEnabled,
  setAutoPrintingEnabled as persistAutoPrintingEnabled,
  AUTO_PRINTING_ENABLED_CHANGED_EVENT,
} from "@/lib/utils/autoPrinting";
import {
  getMasterDeviceEnabled,
  setMasterDeviceEnabled as persistMasterDeviceEnabled,
  MASTER_DEVICE_ENABLED_CHANGED_EVENT,
} from "@/lib/utils/masterDevice";
import {
  getKitchenDisplayEnabled,
  setKitchenDisplayEnabled as persistKitchenDisplayEnabled,
  KITCHEN_DISPLAY_ENABLED_CHANGED_EVENT,
} from "@/lib/utils/kitchenDisplay";
import {
  clearStationPrefsSnapshotBeforeKds,
  readStationPrefsSnapshotBeforeKds,
  snapshotStationPrefsBeforeKds,
} from "@/lib/utils/kdsStationPrefs";
import {
  getKdsAlertPopupEnabled,
  setKdsAlertPopupEnabled as persistKdsAlertPopupEnabled,
  KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT,
  getKdsAlertSoundEnabled,
  setKdsAlertSoundEnabled as persistKdsAlertSoundEnabled,
  KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT,
  getKdsAlertReminderEnabled,
  setKdsAlertReminderEnabled as persistKdsAlertReminderEnabled,
  KDS_ALERT_REMINDER_ENABLED_CHANGED_EVENT,
} from "@/lib/utils/kdsOrderAlerts";
import {
  getKdsVisibleGroupIds,
  setKdsVisibleGroupIds as persistKdsVisibleGroupIds,
  KDS_VISIBLE_GROUP_IDS_CHANGED_EVENT,
} from "@/lib/utils/kdsVisibleGroups";
import {
  getKdsAutoCompleteHiddenGroups,
  setKdsAutoCompleteHiddenGroups as persistKdsAutoCompleteHiddenGroups,
  KDS_AUTO_COMPLETE_HIDDEN_GROUPS_CHANGED_EVENT,
} from "@/lib/utils/kdsAutoCompleteHiddenGroups";
import { DEFAULT_ITEM_GROUP_IDS } from "@/lib/constants/itemGroups";

const GlobalAppContext = createContext();

function applyKitchenDisplayStationPrefs(enabled) {
  if (enabled) {
    // Preserve prior station role once per KDS session (don't overwrite if
    // already snapshotted while KDS was on).
    if (!readStationPrefsSnapshotBeforeKds()) {
      snapshotStationPrefsBeforeKds({
        masterDeviceEnabled: getMasterDeviceEnabled(),
        autoPrintingEnabled: getAutoPrintingEnabled(),
      });
    }
    persistMasterDeviceEnabled(false);
    persistAutoPrintingEnabled(false);
    return { masterDeviceEnabled: false, autoPrintingEnabled: false };
  }

  const snapshot = readStationPrefsSnapshotBeforeKds();
  clearStationPrefsSnapshotBeforeKds();
  if (snapshot) {
    persistMasterDeviceEnabled(snapshot.masterDeviceEnabled);
    persistAutoPrintingEnabled(snapshot.autoPrintingEnabled);
    return snapshot;
  }

  return {
    masterDeviceEnabled: getMasterDeviceEnabled(),
    autoPrintingEnabled: getAutoPrintingEnabled(),
  };
}

export const GlobalAppContextProvider = ({ children, userData }) => {
  const { data: session, status } = useSession(); // Keep this for status only
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [notificationSoundId, setNotificationSoundIdState] = useState("sound1");
  const [newOrderAlertsMuted, setNewOrderAlertsMutedState] = useState(false);
  const [autoPrintingEnabled, setAutoPrintingEnabledState] = useState(false);
  const [masterDeviceEnabled, setMasterDeviceEnabledState] = useState(true);
  const [kitchenDisplayEnabled, setKitchenDisplayEnabledState] =
    useState(false);
  const [kdsAlertPopupEnabled, setKdsAlertPopupEnabledState] = useState(true);
  const [kdsAlertSoundEnabled, setKdsAlertSoundEnabledState] = useState(true);
  const [kdsAlertReminderEnabled, setKdsAlertReminderEnabledState] =
    useState(false);
  const [kdsVisibleGroupIds, setKdsVisibleGroupIdsState] = useState(
    DEFAULT_ITEM_GROUP_IDS,
  );
  const [kdsAutoCompleteHiddenGroups, setKdsAutoCompleteHiddenGroupsState] =
    useState(false);

  useEffect(() => {
    setNotificationSoundIdState(getNotificationSoundId());
    setNewOrderAlertsMutedState(getNewOrderAlertsMuted());
    setKdsAlertPopupEnabledState(getKdsAlertPopupEnabled());
    setKdsAlertSoundEnabledState(getKdsAlertSoundEnabled());
    setKdsAlertReminderEnabledState(getKdsAlertReminderEnabled());
    setKdsVisibleGroupIdsState(getKdsVisibleGroupIds());
    setKdsAutoCompleteHiddenGroupsState(getKdsAutoCompleteHiddenGroups());

    // Kitchen Display is not the store master/print station. Keep those prefs
    // off while KDS is on; restore the pre-KDS snapshot when KDS is off.
    const kdsOn = getKitchenDisplayEnabled();
    setKitchenDisplayEnabledState(kdsOn);
    const station = applyKitchenDisplayStationPrefs(kdsOn);
    setMasterDeviceEnabledState(station.masterDeviceEnabled);
    setAutoPrintingEnabledState(station.autoPrintingEnabled);

    function onSoundChanged(event) {
      const id = event?.detail?.soundId;
      if (id) setNotificationSoundIdState(id);
      else setNotificationSoundIdState(getNotificationSoundId());
    }

    function onNewOrderAlertsMutedChanged(event) {
      if (typeof event?.detail?.muted === "boolean") {
        setNewOrderAlertsMutedState(event.detail.muted);
      } else {
        setNewOrderAlertsMutedState(getNewOrderAlertsMuted());
      }
    }

    function onAutoPrintingEnabledChanged(event) {
      if (getKitchenDisplayEnabled()) {
        setAutoPrintingEnabledState(false);
        return;
      }
      if (typeof event?.detail?.enabled === "boolean") {
        setAutoPrintingEnabledState(event.detail.enabled);
      } else {
        setAutoPrintingEnabledState(getAutoPrintingEnabled());
      }
    }

    function onMasterDeviceEnabledChanged(event) {
      if (getKitchenDisplayEnabled()) {
        setMasterDeviceEnabledState(false);
        return;
      }
      if (typeof event?.detail?.enabled === "boolean") {
        setMasterDeviceEnabledState(event.detail.enabled);
      } else {
        setMasterDeviceEnabledState(getMasterDeviceEnabled());
      }
    }

    function onKitchenDisplayEnabledChanged(event) {
      const enabled =
        typeof event?.detail?.enabled === "boolean"
          ? event.detail.enabled
          : getKitchenDisplayEnabled();
      setKitchenDisplayEnabledState(enabled);
      const station = applyKitchenDisplayStationPrefs(enabled);
      setMasterDeviceEnabledState(station.masterDeviceEnabled);
      setAutoPrintingEnabledState(station.autoPrintingEnabled);
    }

    function onKdsAlertPopupEnabledChanged(event) {
      if (typeof event?.detail?.enabled === "boolean") {
        setKdsAlertPopupEnabledState(event.detail.enabled);
      } else {
        setKdsAlertPopupEnabledState(getKdsAlertPopupEnabled());
      }
    }

    function onKdsAlertSoundEnabledChanged(event) {
      if (typeof event?.detail?.enabled === "boolean") {
        setKdsAlertSoundEnabledState(event.detail.enabled);
      } else {
        setKdsAlertSoundEnabledState(getKdsAlertSoundEnabled());
      }
    }

    function onKdsAlertReminderEnabledChanged(event) {
      if (typeof event?.detail?.enabled === "boolean") {
        setKdsAlertReminderEnabledState(event.detail.enabled);
      } else {
        setKdsAlertReminderEnabledState(getKdsAlertReminderEnabled());
      }
    }

    function onKdsVisibleGroupIdsChanged(event) {
      if (Array.isArray(event?.detail?.groupIds)) {
        setKdsVisibleGroupIdsState(event.detail.groupIds);
      } else {
        setKdsVisibleGroupIdsState(getKdsVisibleGroupIds());
      }
    }

    function onKdsAutoCompleteHiddenGroupsChanged(event) {
      if (typeof event?.detail?.enabled === "boolean") {
        setKdsAutoCompleteHiddenGroupsState(event.detail.enabled);
      } else {
        setKdsAutoCompleteHiddenGroupsState(getKdsAutoCompleteHiddenGroups());
      }
    }

    window.addEventListener(
      "order-manager-notification-sound-changed",
      onSoundChanged,
    );
    window.addEventListener(
      NEW_ORDER_ALERTS_MUTED_CHANGED_EVENT,
      onNewOrderAlertsMutedChanged,
    );
    window.addEventListener(
      AUTO_PRINTING_ENABLED_CHANGED_EVENT,
      onAutoPrintingEnabledChanged,
    );
    window.addEventListener(
      MASTER_DEVICE_ENABLED_CHANGED_EVENT,
      onMasterDeviceEnabledChanged,
    );
    window.addEventListener(
      KITCHEN_DISPLAY_ENABLED_CHANGED_EVENT,
      onKitchenDisplayEnabledChanged,
    );
    window.addEventListener(
      KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT,
      onKdsAlertPopupEnabledChanged,
    );
    window.addEventListener(
      KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT,
      onKdsAlertSoundEnabledChanged,
    );
    window.addEventListener(
      KDS_ALERT_REMINDER_ENABLED_CHANGED_EVENT,
      onKdsAlertReminderEnabledChanged,
    );
    window.addEventListener(
      KDS_VISIBLE_GROUP_IDS_CHANGED_EVENT,
      onKdsVisibleGroupIdsChanged,
    );
    window.addEventListener(
      KDS_AUTO_COMPLETE_HIDDEN_GROUPS_CHANGED_EVENT,
      onKdsAutoCompleteHiddenGroupsChanged,
    );
    return () => {
      window.removeEventListener(
        "order-manager-notification-sound-changed",
        onSoundChanged,
      );
      window.removeEventListener(
        NEW_ORDER_ALERTS_MUTED_CHANGED_EVENT,
        onNewOrderAlertsMutedChanged,
      );
      window.removeEventListener(
        AUTO_PRINTING_ENABLED_CHANGED_EVENT,
        onAutoPrintingEnabledChanged,
      );
      window.removeEventListener(
        MASTER_DEVICE_ENABLED_CHANGED_EVENT,
        onMasterDeviceEnabledChanged,
      );
      window.removeEventListener(
        KITCHEN_DISPLAY_ENABLED_CHANGED_EVENT,
        onKitchenDisplayEnabledChanged,
      );
      window.removeEventListener(
        KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT,
        onKdsAlertPopupEnabledChanged,
      );
      window.removeEventListener(
        KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT,
        onKdsAlertSoundEnabledChanged,
      );
      window.removeEventListener(
        KDS_ALERT_REMINDER_ENABLED_CHANGED_EVENT,
        onKdsAlertReminderEnabledChanged,
      );
      window.removeEventListener(
        KDS_VISIBLE_GROUP_IDS_CHANGED_EVENT,
        onKdsVisibleGroupIdsChanged,
      );
      window.removeEventListener(
        KDS_AUTO_COMPLETE_HIDDEN_GROUPS_CHANGED_EVENT,
        onKdsAutoCompleteHiddenGroupsChanged,
      );
    };
  }, []);

  const setNotificationSoundId = useCallback((soundId) => {
    persistNotificationSoundId(soundId);
    setNotificationSoundIdState(getNotificationSoundId());
  }, []);

  const setNewOrderAlertsMuted = useCallback((muted) => {
    persistNewOrderAlertsMuted(muted);
    setNewOrderAlertsMutedState(getNewOrderAlertsMuted());
  }, []);

  const setKdsAlertPopupEnabled = useCallback((enabled) => {
    persistKdsAlertPopupEnabled(enabled);
    setKdsAlertPopupEnabledState(getKdsAlertPopupEnabled());
  }, []);

  const setKdsAlertSoundEnabled = useCallback((enabled) => {
    persistKdsAlertSoundEnabled(enabled);
    setKdsAlertSoundEnabledState(getKdsAlertSoundEnabled());
  }, []);

  const setKdsAlertReminderEnabled = useCallback((enabled) => {
    persistKdsAlertReminderEnabled(enabled);
    setKdsAlertReminderEnabledState(getKdsAlertReminderEnabled());
  }, []);

  const setKdsVisibleGroupIds = useCallback((groupIds) => {
    persistKdsVisibleGroupIds(groupIds);
    setKdsVisibleGroupIdsState(getKdsVisibleGroupIds());
  }, []);

  const setKdsAutoCompleteHiddenGroups = useCallback((enabled) => {
    persistKdsAutoCompleteHiddenGroups(enabled);
    setKdsAutoCompleteHiddenGroupsState(getKdsAutoCompleteHiddenGroups());
  }, []);

  const setAutoPrintingEnabled = useCallback((enabled) => {
    // Kitchen Display ignores auto-print — keep it off while KDS is on.
    if (getKitchenDisplayEnabled()) {
      persistAutoPrintingEnabled(false);
      setAutoPrintingEnabledState(false);
      return;
    }
    persistAutoPrintingEnabled(enabled);
    setAutoPrintingEnabledState(getAutoPrintingEnabled());
  }, []);

  const setMasterDeviceEnabled = useCallback((enabled) => {
    // Kitchen Display is never the master alert/print station.
    if (getKitchenDisplayEnabled()) {
      persistMasterDeviceEnabled(false);
      setMasterDeviceEnabledState(false);
      return;
    }
    persistMasterDeviceEnabled(enabled);
    setMasterDeviceEnabledState(getMasterDeviceEnabled());
  }, []);

  const setKitchenDisplayEnabled = useCallback((enabled) => {
    const wasEnabled = getKitchenDisplayEnabled();
    persistKitchenDisplayEnabled(enabled);
    setKitchenDisplayEnabledState(getKitchenDisplayEnabled());
    // Only re-apply station prefs on a real on/off transition (avoids
    // wiping/restoring when callers set the same value again).
    if (Boolean(enabled) === wasEnabled) return;
    const station = applyKitchenDisplayStationPrefs(enabled);
    setMasterDeviceEnabledState(station.masterDeviceEnabled);
    setAutoPrintingEnabledState(station.autoPrintingEnabled);
  }, []);

  return (
    <GlobalAppContext.Provider
      value={{
        // Mobile menu state
        isMobileMenuOpen,
        setIsMobileMenuOpen,
        // Sound
        soundEnabled,
        setSoundEnabled,
        notificationSoundId,
        setNotificationSoundId,
        newOrderAlertsMuted,
        setNewOrderAlertsMuted,
        // Kitchen Display alert channels (popup / sound)
        kdsAlertPopupEnabled,
        setKdsAlertPopupEnabled,
        kdsAlertSoundEnabled,
        setKdsAlertSoundEnabled,
        kdsAlertReminderEnabled,
        setKdsAlertReminderEnabled,
        kdsVisibleGroupIds,
        setKdsVisibleGroupIds,
        kdsAutoCompleteHiddenGroups,
        setKdsAutoCompleteHiddenGroups,
        // Device-local auto-print (not store-wide)
        autoPrintingEnabled,
        setAutoPrintingEnabled,
        // Device-local master station for self-order alerts
        masterDeviceEnabled,
        setMasterDeviceEnabled,
        // Device-local Kitchen Display screen
        kitchenDisplayEnabled,
        setKitchenDisplayEnabled,
        // User data (from server-side verification)
        userData,
        // Session status (for loading states)
        sessionStatus: status,
        isAuthenticated: status === "authenticated",
      }}
    >
      {children}
    </GlobalAppContext.Provider>
  );
};

export const useGlobalAppContext = () => useContext(GlobalAppContext);
