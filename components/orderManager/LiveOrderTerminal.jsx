"use client";
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import OrderCard from "./OrderCard";
import Logo from "../../public/images/logo.svg";
import {
  fetchOrders,
  fetchCompletedOrders,
  updateOrderStatus,
  updateOrderItemKdsDone,
  recallKdsOrder,
  updateOrderPaymentStatus,
  markOrderPayLater,
  createPrintJobsForOrder,
  checkPrinterAvailability,
} from "@/lib/api/fetchApi";
import { OM_CLIENT, OM_PURPOSE } from "@/lib/api/omPollHeaders";
import {
  isCounterPayment,
  isDineInOrder,
  isPayLaterAtCounterEnabled,
  isPayLaterOrderInNewTab,
  shouldKeepDeliveredInActive,
  filterOrdersForActiveList,
} from "@/lib/helper/payLater";
import { isPendingCounterOrderForCollection } from "@/lib/helper/orderCollectAmount";
import { isOrderPaidForFulfillment } from "@/lib/helper/orderPaymentStatus";
import { summarizeCompletedOrderRefunds } from "@/lib/helper/completedOrderRefunds";
import {
  applyPendingKdsDone,
  applyPendingKdsDoneToOrder,
  buildRecalledOrder,
  mergeRecalledOrder,
  getKdsDoneItemIndexes,
  getStatusAfterAllItemsDone,
  hasPendingKdsUpdate,
  hasVisibleKdsCompletedLine,
  isKdsCompletedListOrder,
  isKdsPreparingListOrder,
  isKdsReadyListOrder,
  overlayInFlightKds,
} from "@/lib/helper/kdsItemProgress";
import {
  areVisibleKdsItemsDone,
  buildKdsView,
  getUnfinishedHiddenKdsItems,
  isItemVisibleOnKds,
} from "@/lib/helper/kdsVisibleItems";
import { getKdsVisibleGroupIds } from "@/lib/utils/kdsVisibleGroups";
import { buildCancelOrderTarget } from "@/lib/helper/buildCancelOrderTarget";
import {
  getUnpaidOrdersByTable,
  isUnpaidCounterDineInOrder,
} from "@/lib/helper/unpaidTableOrders";
import {
  Banknote,
  Bell,
  ChefHat,
  Check,
  CheckCheck,
  Radio,
  Clock,
  X,
  CalendarClock,
  RefreshCw,
} from "lucide-react";
import { useGlobalAppContext } from "@/components/context/GlobalAppContext";
import OnlineOrderControlButton from "./OnlineOrderControlButton";
import PrepTimeControlButton from "./PrepTimeControlButton";
import ViewModeTab from "./ViewModeTab";
import MoreMenuButton from "./MoreMenuButton";
import PaymentMethodModal, {
  PAYMENT_METHOD_MODAL_CLOSED,
} from "./PaymentMethodModal";
import PayMultipleTablesModal, {
  PAY_MULTIPLE_TABLES_MODAL_CLOSED,
} from "./PayMultipleTablesModal";
import UnpaidTablesView from "./UnpaidTablesView";
import PrinterSelectionModal, {
  PRINTER_SELECTION_MODAL_CLOSED,
} from "./PrinterSelectionModal";
import DeleteOrderDrawer from "./DeleteOrderDrawer";
import PanelProductAvailability from "./PanelProductAvailability";
import { useMenuContext } from "../context/MenuContext";
import { useSession } from "next-auth/react";
import Image from "next/image";
import { isNativeApp } from "@/lib/helper/platformDetection";
import toast from "react-hot-toast";
import { printKitchenOrder } from "@/lib/helper/printKitchenOrder";
import {
  DismissibleToastStack,
  useDismissibleToastQueue,
} from "@/components/orderManager/DismissibleToast";
import { compareOrdersByFulfillment } from "@/lib/helper/pickupTimeDisplay";
import { App } from "@capacitor/app";
import {
  getNotificationSoundUrl,
  NOTIFICATION_SOUND_REPLAY_INTERVAL_MS,
  playNotificationSoundOnce,
} from "@/lib/utils/notificationSound";
import {
  getNewOrderAlertsMuted,
  NEW_ORDER_ALERTS_MUTED_CHANGED_EVENT,
} from "@/lib/utils/newOrderAlerts";
import {
  getKdsAlertPopupEnabled,
  getKdsAlertReminderEnabled,
  getKdsAlertSoundEnabled,
  KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT,
  KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT,
} from "@/lib/utils/kdsOrderAlerts";
import { getAutoPrintingEnabled } from "@/lib/utils/autoPrinting";
import {
  getKitchenDisplayEnabled,
  KITCHEN_DISPLAY_HIDDEN_VIEW_MODES,
} from "@/lib/utils/kitchenDisplay";
import { isTakeawayOrder } from "@/lib/helper/orderType";
import {
  isLiveOrderNotificationCandidate,
  isPreparingKitchenTicket,
} from "@/lib/helper/liveOrderNotifications";
import {
  autoPrintAndPrepareOrder,
  isAutoPrintExcludedPayLaterOrder,
} from "@/lib/helper/prepareLiveOrder";

/** Re-fire the new-order alert if dismissed but still unprepared after this long. */
const NEW_ORDER_REALERT_AFTER_MS = 3 * 60 * 1000;

/**
 * LiveOrderTerminal Component - Order Management Interface
 *
 * TIMEZONE HANDLING STRATEGY:
 *
 * 1. DATABASE STORAGE: All orders are stored with UTC timestamps (MongoDB default)
 * 2. USER INTERFACE: Users see and select dates in their local timezone
 * 3. DATE FILTERING: Local dates are converted to UTC ranges for accurate database queries
 *
 * HOW IT WORKS:
 * - User picks "Today" (e.g., 2024-01-15 in their local timezone)
 * - System creates local day boundaries: 00:00:00 to 23:59:59.999
 * - These local boundaries are converted to UTC for database comparison
 * - Database query finds all orders within the UTC range
 * - Result: User sees all orders from their "day" regardless of timezone
 *
 * EXAMPLE:
 * - User in UTC+8 (Singapore) picks "2024-01-15"
 * - Local day: 2024-01-15 00:00:00 to 2024-01-15 23:59:59.999
 * - UTC range: 2024-01-14 16:00:00 to 2024-01-15 15:59:59.999
 * - Database finds orders created within this UTC range
 * - User sees orders from their local "January 15th"
 */
function localDayIsoRange(date) {
  const startOfLocalDay = new Date(date);
  startOfLocalDay.setHours(0, 0, 0, 0);
  const endOfLocalDay = new Date(date);
  endOfLocalDay.setHours(23, 59, 59, 999);
  return {
    startOfLocalDay,
    endOfLocalDay,
    startDateUTC: startOfLocalDay.toISOString(),
    endDateUTC: endOfLocalDay.toISOString(),
  };
}

export default function LiveOrderTerminal() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState("new"); // "new", "scheduled", "preparing", "ready", "unpaid", "all", "completed", "kdsCompleted", or "productAvailability"
  const viewModeRef = useRef(viewMode);
  const [completedOrders, setCompletedOrders] = useState([]);
  const [completedOrdersLoading, setCompletedOrdersLoading] = useState(false);
  const [kdsFinishedOrders, setKdsFinishedOrders] = useState([]);
  const [kdsFinishedLoading, setKdsFinishedLoading] = useState(false);
  const kdsFinishedRequestRef = useRef(0);
  const audioRef = useRef(null);
  const soundIntervalRef = useRef(null);
  const playingAudioInstances = useRef(new Set());
  const appStateChangeCountRef = useRef(0);
  const [showNotification, setShowNotification] = useState(false);
  const showNotificationRef = useRef(false);
  const [notificationOrderCount, setNotificationOrderCount] = useState(0);
  // orderId -> dismissedAt (ms). Timestamps let us re-alert after 3 minutes.
  const [lastDismissedIds, setLastDismissedIds] = useState(() => new Set());
  const lastDismissedIdsRef = useRef(new Map());
  const ordersRef = useRef(orders);
  const printedOrderIdsRef = useRef(new Set());
  /** Paid QR/online ids that already got the one-shot auto-print chime (no re-sound on retry). */
  const autoPrintAnnouncedIdsRef = useRef(new Set());

  const replaceDismissedOrderIds = useCallback((orderIds) => {
    const ids = orderIds instanceof Set ? [...orderIds] : [...orderIds];
    const dismissedAt = Date.now();
    const next = new Map();
    for (const id of ids) next.set(id, dismissedAt);
    lastDismissedIdsRef.current = next;
    setLastDismissedIds(new Set(next.keys()));
  }, []);

  const addDismissedOrderIds = useCallback((orderIds) => {
    const next = new Map(lastDismissedIdsRef.current);
    const dismissedAt = Date.now();
    for (const id of orderIds) next.set(id, dismissedAt);
    lastDismissedIdsRef.current = next;
    setLastDismissedIds(new Set(next.keys()));
  }, []);
  const [audioInitialized, setAudioInitialized] = useState(false);
  const {
    soundEnabled,
    notificationSoundId,
    newOrderAlertsMuted,
    kitchenDisplayEnabled,
    kdsVisibleGroupIds,
    kdsAutoCompleteHiddenGroups,
  } = useGlobalAppContext();
  // Polling configuration
  const POLLING_INTERVALS = {
    ACTIVE: 10000, // 10 seconds when app is active
    IDLE: 30000, // 30 seconds when no active orders
    ERROR_BASE: 20000, // Base interval for errors (20 seconds)
    ERROR_MAX: 60000, // Max interval for errors (60 seconds)
  };

  // Polling state tracking
  const [isPollingActive, setIsPollingActive] = useState(true);
  const [consecutiveErrors, setConsecutiveErrors] = useState(0);
  const consecutiveErrorsRef = useRef(0); // Ref for use in callbacks
  const pollingTimeoutRef = useRef(null);
  const lastPollTimeRef = useRef(null);
  const hasShownConnectedToastRef = useRef(false); // Track if we've shown the connected toast
  const isPollingInProgressRef = useRef(false); // Prevent concurrent polling instances
  /** In-flight kitchen ticks so a poll cannot wipe a tap before it saves. */
  const pendingKdsRef = useRef(new Map());
  const pendingKdsSeqRef = useRef(0);
  const kdsAppliedSeqRef = useRef(new Map());
  const kdsToggleInFlightRef = useRef(new Set());
  /** Whole-ticket recall holds status at preparing until the server agrees. */
  const pendingKdsStatusRef = useRef(new Map());
  const kdsRecallInFlightRef = useRef(new Set());

  const {
    storeProfile,
    menuId,
    menuConfig,
    refreshMenuDataWithToast,
    // itemGroups powers per-printer routing in handlePrintingOrder. Read-only
    // here — edits live in the admin app at /admin/menu/groups.
    itemGroups,
    menuContent,
  } = useMenuContext();
  const itemGroupsRef = useRef(itemGroups);
  itemGroupsRef.current = itemGroups;
  const kdsView = useMemo(
    () =>
      kitchenDisplayEnabled
        ? buildKdsView(itemGroups, kdsVisibleGroupIds, {
            autoCompleteHiddenGroups: kdsAutoCompleteHiddenGroups,
          })
        : null,
    [
      kitchenDisplayEnabled,
      itemGroups,
      kdsVisibleGroupIds,
      kdsAutoCompleteHiddenGroups,
    ],
  );
  const { data: session } = useSession();
  const { userData } = useGlobalAppContext();

  // Platform detection
  const isNative = isNativeApp();

  const hasPreorderEnabled =
    Boolean(menuConfig?.preOrderingSettings?.pickUpEnabled) ||
    Boolean(menuConfig?.preOrderingSettings?.deliveryEnabled);

  // Pilot-store flag — all pay-later UI/API paths gate on this (default stores unchanged)
  const payLaterAtCounterEnabled = isPayLaterAtCounterEnabled(menuConfig);
  const posEnabled = Boolean(menuConfig?.posEnabled);

  useEffect(() => {
    if (!hasPreorderEnabled && viewMode === "scheduled") {
      setViewMode(kitchenDisplayEnabled ? "preparing" : "new");
    }
  }, [hasPreorderEnabled, viewMode, kitchenDisplayEnabled]);

  useEffect(() => {
    if (kitchenDisplayEnabled) {
      if (KITCHEN_DISPLAY_HIDDEN_VIEW_MODES.includes(viewMode)) {
        setViewMode("preparing");
      }
      return;
    }
    if (viewMode === "kdsCompleted") setViewMode("new");
  }, [kitchenDisplayEnabled, viewMode]);

  // Polling function (defined before startPolling to avoid initialization error)
  const pollingOrders = useCallback(async () => {
    // Don't poll if app is in background
    if (!isPollingActive) {
      return;
    }

    // Prevent concurrent polling instances
    if (isPollingInProgressRef.current) {
      console.log("Polling already in progress, skipping...");
      return;
    }

    // Mark as in progress
    isPollingInProgressRef.current = true;
    lastPollTimeRef.current = Date.now();

    try {
      const data = await fetchOrders({
        client: OM_CLIENT.ORDER_TERMINAL,
        purpose: OM_PURPOSE.LIVE_ORDERS,
      });
      const activeOrders = filterOrdersForActiveList(data, menuConfig);

      const nextOrders = overlayInFlightKds(
        activeOrders,
        ordersRef.current,
        pendingKdsRef.current,
        pendingKdsStatusRef.current,
      );
      ordersRef.current = nextOrders;
      setOrders(nextOrders);

      // Successful fetch is the source of truth for connection status.
      const hadErrors = consecutiveErrorsRef.current > 0;
      consecutiveErrorsRef.current = 0;
      setConsecutiveErrors(0);

      if (hadErrors) {
        toast.success("Connection restored!", { duration: 2000 });
      }

      // Show connected toast on first successful poll after starting
      if (!hasShownConnectedToastRef.current) {
        hasShownConnectedToastRef.current = true;
        toast.success("Live orders connected!", { duration: 2000 });
      }

      // Check for new orders since last dismissal (not just last poll).
      // Also release dismissed-but-still-alertable orders after 3 minutes
      // so the same full-screen alert can re-fire (mute respected below).
      // KDS on: Preparing tickets (any source/payment); KDS off: unchanged.
      const now = Date.now();
      const kitchenDisplayOn = getKitchenDisplayEnabled();
      const kdsViewOn = kitchenDisplayOn
        ? buildKdsView(itemGroupsRef.current, getKdsVisibleGroupIds())
        : null;
      const kdsPopupOn = kitchenDisplayOn ? getKdsAlertPopupEnabled() : true;
      const kdsSoundOn = kitchenDisplayOn ? getKdsAlertSoundEnabled() : true;
      const isMutedForRealert = kitchenDisplayOn
        ? !kdsPopupOn && !kdsSoundOn
        : getNewOrderAlertsMuted();
      const activeOrdersById = new Map(
        activeOrders.map((order) => [order._id, order]),
      );
      const dismissedMap = lastDismissedIdsRef.current;
      for (const [orderId, dismissedAt] of [...dismissedMap.entries()]) {
        const order = activeOrdersById.get(orderId);
        if (!order) {
          dismissedMap.delete(orderId);
          continue;
        }
        if (
          !isLiveOrderNotificationCandidate(order, {
            kitchenDisplayEnabled: kitchenDisplayOn,
            kdsView: kdsViewOn,
          })
        ) {
          dismissedMap.delete(orderId);
          continue;
        }
        // KDS reminder is opt-in (default off). Live Orders always re-alerts.
        const kdsReminderOn =
          !kitchenDisplayOn || getKdsAlertReminderEnabled();
        if (
          kdsReminderOn &&
          !isMutedForRealert &&
          !showNotificationRef.current &&
          now - dismissedAt >= NEW_ORDER_REALERT_AFTER_MS
        ) {
          dismissedMap.delete(orderId);
        }
      }
      setLastDismissedIds(new Set(dismissedMap.keys()));

      const newOrdersSinceLastDismissal = activeOrders.filter(
        (order) => !lastDismissedIdsRef.current.has(order._id),
      );
      const notificationWorthyOrders = newOrdersSinceLastDismissal.filter(
        (order) =>
          isLiveOrderNotificationCandidate(order, {
            kitchenDisplayEnabled: kitchenDisplayOn,
            kdsView: kdsViewOn,
          }),
      );

      if (notificationWorthyOrders.length > 0) {
        const isMuted = isMutedForRealert;
        // Device-local preference (Settings → Local device settings), not menu config.
        // Kitchen Display never auto-prints — FOH master station owns that.
        const autoPrintingEnabled =
          !kitchenDisplayOn && getAutoPrintingEnabled();
        const canAutoPrint =
          autoPrintingEnabled && storeProfile && userData?.ownerEmail;
        const autoPreparedIds = new Set();

        // Paid QR/online: preparing first, kitchen print in background (no overlay).
        // Pay-later counter orders stay on the manual Prepare + overlay path.
        // KDS never reaches here (canAutoPrint forced off); Preparing tickets overlay only.
        if (canAutoPrint) {
          const autoPrintCandidates = notificationWorthyOrders.filter(
            (order) => {
              if (isPreparingKitchenTicket(order)) return false;
              if (isAutoPrintExcludedPayLaterOrder(order)) return false;
              return !printedOrderIdsRef.current.has(order._id);
            },
          );

          if (autoPrintCandidates.length > 0) {
            const unannouncedCandidates = autoPrintCandidates.filter(
              (order) => !autoPrintAnnouncedIdsRef.current.has(order._id),
            );
            if (unannouncedCandidates.length > 0) {
              if (!isMuted && soundEnabled) {
                void playNotificationSoundOnce(notificationSoundId);
              }
              unannouncedCandidates.forEach((order) => {
                autoPrintAnnouncedIdsRef.current.add(order._id);
              });
            }

            for (const order of autoPrintCandidates) {
              try {
                // Same toast surface as manual Prepare when POS is off
                // (PrintToastHost / bridge is POS-only).
                const result = await autoPrintAndPrepareOrder(order, {
                  storeProfile,
                  menuConfig,
                  itemGroups,
                  menuContent,
                  claimHost: "live_order_terminal",
                  ...(posEnabled ? {} : { showCustomToast }),
                });

                if (result.printed || result.claimLost) {
                  printedOrderIdsRef.current.add(order._id);
                }

                if (result.claimLost && result.updatedOrder) {
                  autoPreparedIds.add(order._id);
                  setOrders((prev) =>
                    prev.map((entry) =>
                      entry._id === result.updatedOrder._id
                        ? result.updatedOrder
                        : entry,
                    ),
                  );
                } else if (result.prepared && result.updatedOrder) {
                  autoPreparedIds.add(order._id);
                  setOrders((prev) =>
                    prev.map((entry) =>
                      entry._id === result.updatedOrder._id
                        ? result.updatedOrder
                        : entry,
                    ),
                  );
                  toast.success(result.message, { duration: 3000 });
                } else if (result.printed && !result.prepared) {
                  toast.error(result.message, { duration: 4000 });
                }
              } catch (error) {
                console.error(
                  `Error auto-printing order ${order._id}:`,
                  error,
                );
              }
            }

            if (
              autoPreparedIds.size > 0 &&
              viewModeRef.current === "new"
            ) {
              setViewMode("preparing");
            }
          }
        }

        // Overlay + looping sound only for orders that still need staff tap
        // (pay-later when auto-print on; all notification-worthy when off).
        // KDS: every candidate is already Preparing — alert channels below.
        const ordersNeedingOverlay = notificationWorthyOrders.filter(
          (order) => {
            if (autoPreparedIds.has(order._id)) return false;
            if (kitchenDisplayOn) return true;
            if (canAutoPrint) return isAutoPrintExcludedPayLaterOrder(order);
            return true;
          },
        );

        if (ordersNeedingOverlay.length > 0) {
          const overlayOrderIds = ordersNeedingOverlay.map(
            (order) => order._id,
          );

          if (kitchenDisplayOn) {
            // KDS: independent popup + sound toggles (defaults on).
            // Popup off + sound on → one-shot chime, auto-dismiss (no loop).
            if (!kdsPopupOn && !kdsSoundOn) {
              addDismissedOrderIds(overlayOrderIds);
            } else if (!kdsPopupOn && kdsSoundOn) {
              if (soundEnabled) {
                void playNotificationSoundOnce(notificationSoundId);
              }
              addDismissedOrderIds(overlayOrderIds);
            } else if (!showNotificationRef.current) {
              setNotificationOrderCount(ordersNeedingOverlay.length);
              setShowNotification(true);
              showNotificationRef.current = true;
              if (kdsSoundOn && soundEnabled) {
                playSoundCycle();
              }
            } else {
              setNotificationOrderCount(ordersNeedingOverlay.length);
            }
          } else if (isMuted) {
            addDismissedOrderIds(overlayOrderIds);
          } else {
            setNotificationOrderCount(ordersNeedingOverlay.length);
            if (!showNotificationRef.current) {
              setShowNotification(true);
              showNotificationRef.current = true;
              playSoundCycle();
            }
          }
        }
      }

      // Calculate next interval based on order activity
      const hasActiveOrders = activeOrders.length > 0;
      const nextInterval = hasActiveOrders
        ? POLLING_INTERVALS.ACTIVE
        : POLLING_INTERVALS.IDLE;

      // Schedule next poll only if app is still active
      if (isPollingActive) {
        // Clear any existing timeout before scheduling new one
        if (pollingTimeoutRef.current) {
          clearTimeout(pollingTimeoutRef.current);
        }
        pollingTimeoutRef.current = setTimeout(() => {
          pollingOrders();
        }, nextInterval);
      }
    } catch (error) {
      console.error("Polling error:", error);

      consecutiveErrorsRef.current += 1;
      setConsecutiveErrors(consecutiveErrorsRef.current);

      // Exponential backoff: min(ERROR_BASE * 2^(n-1), ERROR_MAX)
      const backoffInterval = Math.min(
        POLLING_INTERVALS.ERROR_BASE *
          Math.pow(2, Math.min(consecutiveErrorsRef.current - 1, 4)),
        POLLING_INTERVALS.ERROR_MAX,
      );

      // Retry after calculated interval (will keep retrying until success)
      if (isPollingActive) {
        console.log(
          `Polling failed (attempt ${consecutiveErrorsRef.current}). Retrying in ${backoffInterval / 1000}s...`,
        );

        // Clear any existing timeout before scheduling new one
        if (pollingTimeoutRef.current) {
          clearTimeout(pollingTimeoutRef.current);
        }
        pollingTimeoutRef.current = setTimeout(() => {
          pollingOrders(); // This will retry, and if it fails again, it will retry again
        }, backoffInterval);

        if (consecutiveErrorsRef.current === 1) {
          toast.error("Connection lost. Retrying...", { duration: 3000 });
        } else if (consecutiveErrorsRef.current % 3 === 0) {
          toast.error(
            `Still retrying... (attempt ${consecutiveErrorsRef.current})`,
            { duration: 2000 },
          );
        }
      }
    } finally {
      // Clear the in-progress flag
      isPollingInProgressRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPollingActive]);

  // Start polling (clears any existing timeout to prevent duplicates)
  const startPolling = useCallback(() => {
    // Don't start if already polling
    if (isPollingInProgressRef.current) {
      console.log("Polling already in progress, not starting new instance");
      return;
    }

    // Clear any existing polling timeout to prevent overlap
    if (pollingTimeoutRef.current) {
      clearTimeout(pollingTimeoutRef.current);
      pollingTimeoutRef.current = null;
    }

    setIsPollingActive(true);

    // Reset the connected toast flag so it shows after successful poll
    hasShownConnectedToastRef.current = false;

    // Poll immediately when resuming (only if not already polling)
    if (!isPollingInProgressRef.current) {
      pollingOrders();
    }
  }, [pollingOrders]);

  // Stop polling when app goes to background
  const stopPolling = useCallback(() => {
    setIsPollingActive(false);

    // Clear any scheduled polls
    if (pollingTimeoutRef.current) {
      clearTimeout(pollingTimeoutRef.current);
      pollingTimeoutRef.current = null;
    }

    // Note: Don't clear isPollingInProgressRef here because the current poll
    // should be allowed to finish. It will check isPollingActive and return early.
  }, []);

  const [selectedDate, setSelectedDate] = useState(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const datePickerRef = useRef(null);
  const [showPaymentMethodModal, setShowPaymentMethodModal] = useState(
    PAYMENT_METHOD_MODAL_CLOSED,
  );
  const [payMultipleTablesModal, setPayMultipleTablesModal] = useState(
    PAY_MULTIPLE_TABLES_MODAL_CLOSED,
  );
  const [showPrinterSelectionModal, setShowPrinterSelectionModal] = useState(
    PRINTER_SELECTION_MODAL_CLOSED,
  );
  const [availablePrinters, setAvailablePrinters] = useState([]);
  const [loadingPrinters, setLoadingPrinters] = useState(false);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelDrawerOpen, setCancelDrawerOpen] = useState(false);

  // Helper function to format date for display in user's local timezone
  const formatDateForDisplay = (date) => {
    return date.toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  // Helper function to get timezone info for debugging
  const getTimezoneInfo = () => {
    const now = new Date();
    const timezoneOffset = now.getTimezoneOffset();
    const timezoneName = Intl.DateTimeFormat().resolvedOptions().timeZone;

    return {
      timezone: timezoneName,
      offset: timezoneOffset,
      offsetHours: Math.abs(timezoneOffset / 60),
      isAheadOfUTC: timezoneOffset < 0,
    };
  };

  // Function to fetch completed orders
  const fetchCompletedOrdersData = async () => {
    if (viewMode === "completed") {
      setCompletedOrdersLoading(true);
      try {
        // Convert local date to UTC date range for accurate database querying
        // This ensures we get all orders for the user's "day" regardless of timezone
        const { startDateUTC, endDateUTC } = localDayIsoRange(selectedDate);

        const data = await fetchCompletedOrders(startDateUTC, endDateUTC, null, {
          client: OM_CLIENT.ORDER_TERMINAL,
          purpose: OM_PURPOSE.COMPLETED_ORDERS,
        });
        setCompletedOrders(data.orders || []);
      } catch (error) {
        console.error("Error fetching completed orders:", error);
        setCompletedOrders([]);
      } finally {
        setCompletedOrdersLoading(false);
      }
    }
  };

  const refreshKdsFinishedOrders = useCallback(async () => {
    const requestId = kdsFinishedRequestRef.current + 1;
    kdsFinishedRequestRef.current = requestId;
    try {
      const { startDateUTC, endDateUTC } = localDayIsoRange(new Date());
      const data = await fetchCompletedOrders(startDateUTC, endDateUTC, null, {
        includeUnpaid: true,
        client: OM_CLIENT.ORDER_TERMINAL,
        purpose: OM_PURPOSE.KDS_COMPLETED,
      });
      if (kdsFinishedRequestRef.current !== requestId) return;
      const overlaid = applyPendingKdsDone(
        data.orders || [],
        pendingKdsRef.current,
      );
      setKdsFinishedOrders(
        overlaid.filter((order) => {
          const pendingStatus = pendingKdsStatusRef.current.get(
            String(order._id),
          );
          return pendingStatus?.status !== "preparing";
        }),
      );
    } catch (error) {
      console.error("Error fetching kitchen completed orders:", error);
    }
  }, []);

  // Date picker modal
  // UI Components: Date picker modal
  const DatePickerModal = () => {
    if (!showDatePicker) return null;

    const handleDateSelect = (date) => {
      setSelectedDate(date);
      setShowDatePicker(false);
    };

    const handleClose = () => {
      setShowDatePicker(false);
    };

    // Get current timezone info for display
    const tzInfo = getTimezoneInfo();

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black bg-opacity-50">
        <div
          ref={datePickerRef}
          className="w-80 max-w-sm rounded-lg bg-white p-6"
        >
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-gray-900">
              Select Trading Date
            </h3>
            <button
              onClick={handleClose}
              className="text-gray-400 hover:text-gray-600"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Timezone information for user clarity - temp hide */}
          <div className="mb-4 hidden rounded-lg bg-blue-50 p-3 text-sm text-blue-800">
            <div className="font-medium">🌍 Your Timezone</div>
            <div>
              {tzInfo.timezone} ({tzInfo.isAheadOfUTC ? "+" : "-"}
              {tzInfo.offsetHours}h from UTC)
            </div>
            <div className="mt-1 text-xs text-blue-600">
              Orders will be filtered based on your local day boundaries
            </div>
          </div>

          <div className="space-y-3">
            {[
              { label: "Today", date: new Date() },
              {
                label: "Yesterday",
                date: new Date(Date.now() - 24 * 60 * 60 * 1000),
              },
              {
                label: "2 days ago",
                date: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
              },
              {
                label: "3 days ago",
                date: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
              },
              {
                label: "4 days ago",
                date: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
              },
              {
                label: "5 days ago",
                date: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
              },
              {
                label: "6 days ago",
                date: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000),
              },
              {
                label: "7 days ago",
                date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
              },
            ].map((option) => (
              <button
                key={option.label}
                onClick={() => handleDateSelect(option.date)}
                className={`w-full rounded-lg border p-3 text-left transition-colors ${
                  selectedDate.toDateString() === option.date.toDateString()
                    ? "border-blue-500 bg-blue-50 text-blue-700"
                    : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                }`}
              >
                <div className="font-medium">{option.label}</div>
                <div className="text-sm text-gray-500">
                  {formatDateForDisplay(option.date)}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // Effect for initial order loading
  useEffect(() => {
    async function loadInitialOrders() {
      setLoading(true);
      try {
        const data = await fetchOrders({
          client: OM_CLIENT.ORDER_TERMINAL,
          purpose: OM_PURPOSE.LIVE_ORDERS,
        });
        const activeOrders = filterOrdersForActiveList(data, menuConfig);
        const nextOrders = overlayInFlightKds(
          activeOrders,
          ordersRef.current,
          pendingKdsRef.current,
          pendingKdsStatusRef.current,
        );
        ordersRef.current = nextOrders;
        setOrders(nextOrders);
        replaceDismissedOrderIds(activeOrders.map((order) => order._id));
        setLoading(false);
      } catch (error) {
        setLoading(false);
        console.error("Failed to load initial orders:", error);
      }
    }

    loadInitialOrders();
  }, []);

  // Initialize polling on mount (replace SSE connection effect)
  // Wait for initial orders to load before starting polling to prevent duplicate notifications
  useEffect(() => {
    if (!session?.user?.id) return;
    if (loading) return; // Wait for initial orders to load first

    // Start polling after initial orders are loaded
    startPolling();

    // Cleanup on unmount
    return () => {
      stopPolling();
      if (pollingTimeoutRef.current) {
        clearTimeout(pollingTimeoutRef.current);
      }
    };
  }, [session?.user?.id, loading, startPolling, stopPolling]);

  // Function to handle notification dismissal
  const handleNotificationDismiss = () => {
    setShowNotification(false);
    showNotificationRef.current = false; // Update ref immediately
    setNotificationOrderCount(0);
    replaceDismissedOrderIds(orders.map((order) => order._id));
    // Clear printed orders tracking when notification is dismissed
    printedOrderIdsRef.current.clear();
    stopSoundCycle();
    // Switch to new orders tab when notification is dismissed.
    // Kitchen Display keeps the current Preparing / Ready tab.
    if (!kitchenDisplayEnabled) setViewMode("new");
  };

  // Handle app foreground/background (replace existing SSE handler)
  useEffect(() => {
    let appStateListener = null;

    if (isNative) {
      // Native app: Use Capacitor App plugin
      const handleAppStateChange = async ({ isActive }) => {
        console.log(
          "App state changed:",
          isActive ? "foreground" : "background",
        );

        if (isActive) {
          // App came to foreground - resume polling
          console.log("App returned to foreground, resuming polling...");
          startPolling();
        } else {
          // App went to background - stop polling
          console.log("App went to background, pausing polling...");
          stopPolling();
        }
      };

      appStateListener = App.addListener(
        "appStateChange",
        handleAppStateChange,
      );
    } else {
      // Web: Use Page Visibility API
      const handleVisibilityChange = () => {
        const isVisible = !document.hidden;
        console.log(
          "Page visibility changed:",
          isVisible ? "visible" : "hidden",
        );

        if (isVisible) {
          // Page became visible - resume polling
          console.log("Page became visible, resuming polling...");
          startPolling();
        } else {
          // Page became hidden - stop polling
          console.log("Page became hidden, pausing polling...");
          stopPolling();
        }
      };

      document.addEventListener("visibilitychange", handleVisibilityChange);

      // Cleanup for web
      return () => {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange,
        );
      };
    }

    // Cleanup for native
    return () => {
      if (appStateListener) {
        appStateListener.remove();
      }
    };
  }, [isNative, startPolling, stopPolling]);

  // Browser online/offline are hints only — status comes from poll success/failure.
  useEffect(() => {
    const handleOnline = () => {
      console.log("Browser reported online — polling to verify connection");
      if (isPollingActive && !isPollingInProgressRef.current) {
        if (pollingTimeoutRef.current) {
          clearTimeout(pollingTimeoutRef.current);
          pollingTimeoutRef.current = null;
        }
        pollingOrders();
      }
    };

    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [isPollingActive, pollingOrders]);

  // Separate useEffect to log when state actually changes
  // useEffect(() => {
  //   if (pollingInitialized) {
  //     console.log("Polling initialized", pollingInitialized);
  //   }
  // }, [pollingInitialized]);

  // Update refs when state changes
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  useEffect(() => {
    showNotificationRef.current = showNotification;
  }, [showNotification]);
  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  // Effect to fetch completed orders when view mode changes
  useEffect(() => {
    if (viewMode === "completed") {
      fetchCompletedOrdersData();
    }
  }, [viewMode, selectedDate]);

  // Only poll completed while the KDS Completed tab is visible — avoids a
  // continuous /api/orders/completed hit every 10s on Preparing.
  useEffect(() => {
    if (!kitchenDisplayEnabled || viewMode !== "kdsCompleted") return undefined;
    let active = true;
    setKdsFinishedLoading(true);
    refreshKdsFinishedOrders().finally(() => {
      if (active) setKdsFinishedLoading(false);
    });
    const intervalId = setInterval(refreshKdsFinishedOrders, 10000);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [kitchenDisplayEnabled, viewMode, refreshKdsFinishedOrders]);

  // Effect to handle view mode changes when Pay at Counter is disabled
  useEffect(() => {
    // If user is on "unpaid" view but Pay at Counter is disabled, switch to "new" view
    if (viewMode === "unpaid" && !storeProfile?.paymentMethods?.cash?.enabled) {
      setViewMode(kitchenDisplayEnabled ? "preparing" : "new");
    }
  }, [
    storeProfile?.paymentMethods?.cash?.enabled,
    viewMode,
    kitchenDisplayEnabled,
  ]);

  // Handle click outside date picker
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        datePickerRef.current &&
        !datePickerRef.current.contains(event.target)
      ) {
        setShowDatePicker(false);
      }
    };

    if (showDatePicker) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showDatePicker]);

  // Function to play sound continuously with intervals
  const playSoundCycle = () => {
    const soundBlocked = getKitchenDisplayEnabled()
      ? !getKdsAlertSoundEnabled()
      : newOrderAlertsMuted;
    if (!soundEnabled || soundBlocked || !audioRef.current) return;

    const playSound = async () => {
      try {
        // Check if we should still be playing (prevent race condition)
        if (!showNotificationRef.current) return;

        // Create a new audio element for each play to allow overlapping
        const audioClone = new Audio(
          getNotificationSoundUrl(notificationSoundId),
        );

        // Track this audio instance
        playingAudioInstances.current.add(audioClone);

        // Remove from tracking when audio ends
        audioClone.addEventListener("ended", () => {
          playingAudioInstances.current.delete(audioClone);
        });

        // Remove from tracking if audio fails
        audioClone.addEventListener("error", () => {
          playingAudioInstances.current.delete(audioClone);
        });

        try {
          await audioClone.play();
        } catch (playError) {
          // If play fails, remove from tracking immediately
          playingAudioInstances.current.delete(audioClone);
          throw playError; // Re-throw to be caught by outer try-catch
        }

        // Double-check before scheduling next play (prevent race condition)
        if (showNotificationRef.current) {
          soundIntervalRef.current = setTimeout(
            playSound,
            NOTIFICATION_SOUND_REPLAY_INTERVAL_MS,
          );
        }
      } catch (error) {
        console.error("Error playing sound:", error);
      }
    };

    playSound();
  };

  // Function to stop all sound intervals
  const stopSoundCycle = () => {
    // Clear the timeout to prevent new sounds from being scheduled
    if (soundIntervalRef.current) {
      clearTimeout(soundIntervalRef.current);
      soundIntervalRef.current = null;
    }

    // Stop all currently playing audio instances
    playingAudioInstances.current.forEach((audio) => {
      try {
        // Additional safety check for audio object
        if (audio && typeof audio.pause === "function") {
          audio.pause();
          audio.currentTime = 0;
        }
      } catch (error) {
        console.error("Error stopping audio:", error);
      }
    });

    // Clear the tracking set
    playingAudioInstances.current.clear();
  };

  // Mute on: stop alert and mark current queue as seen (no backlog on unmute)
  useEffect(() => {
    function dismissActiveAlertAsSeen() {
      setShowNotification(false);
      showNotificationRef.current = false;
      setNotificationOrderCount(0);
      stopSoundCycle();
      replaceDismissedOrderIds(ordersRef.current.map((order) => order._id));
    }

    function handleNewOrderAlertsMutedChanged(event) {
      const muted =
        typeof event?.detail?.muted === "boolean"
          ? event.detail.muted
          : getNewOrderAlertsMuted();
      if (!muted) return;
      dismissActiveAlertAsSeen();
    }

    // KDS: turning popup off while open dismisses the overlay (sound-only uses one-shot).
    function handleKdsAlertPopupEnabledChanged(event) {
      if (!getKitchenDisplayEnabled()) return;
      const enabled =
        typeof event?.detail?.enabled === "boolean"
          ? event.detail.enabled
          : getKdsAlertPopupEnabled();
      if (enabled) return;
      setShowNotification(false);
      showNotificationRef.current = false;
      setNotificationOrderCount(0);
      stopSoundCycle();
      if (!getKdsAlertSoundEnabled()) {
        replaceDismissedOrderIds(ordersRef.current.map((order) => order._id));
      }
    }

    function handleKdsAlertSoundEnabledChanged(event) {
      if (!getKitchenDisplayEnabled()) return;
      const enabled =
        typeof event?.detail?.enabled === "boolean"
          ? event.detail.enabled
          : getKdsAlertSoundEnabled();
      if (enabled) return;
      stopSoundCycle();
    }

    window.addEventListener(
      NEW_ORDER_ALERTS_MUTED_CHANGED_EVENT,
      handleNewOrderAlertsMutedChanged,
    );
    window.addEventListener(
      KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT,
      handleKdsAlertPopupEnabledChanged,
    );
    window.addEventListener(
      KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT,
      handleKdsAlertSoundEnabledChanged,
    );
    return () => {
      window.removeEventListener(
        NEW_ORDER_ALERTS_MUTED_CHANGED_EVENT,
        handleNewOrderAlertsMutedChanged,
      );
      window.removeEventListener(
        KDS_ALERT_POPUP_ENABLED_CHANGED_EVENT,
        handleKdsAlertPopupEnabledChanged,
      );
      window.removeEventListener(
        KDS_ALERT_SOUND_ENABLED_CHANGED_EVENT,
        handleKdsAlertSoundEnabledChanged,
      );
    };
  }, [replaceDismissedOrderIds]);

  // Auto-initialize audio for native apps
  useEffect(() => {
    if (
      isNative &&
      soundEnabled &&
      !newOrderAlertsMuted &&
      !audioInitialized &&
      !loading
    ) {
      // For native apps, we can initialize audio automatically
      setAudioInitialized(true);
      console.log("Audio auto-initialized for native app");
    }
  }, [isNative, soundEnabled, newOrderAlertsMuted, audioInitialized, loading]);

  // Keep hidden <audio> src in sync when user changes notification sound in More menu
  useEffect(() => {
    if (!audioRef.current) return;
    audioRef.current.src = getNotificationSoundUrl(notificationSoundId);
    audioRef.current.load();
  }, [notificationSoundId]);

  // Cleanup sound intervals on component unmount
  useEffect(() => {
    return () => {
      stopSoundCycle();
    };
  }, []);

  const handlePrintingOrder = async (
    order,
    selectedPrinters = null,
    retryCount = 0,
    options = {},
  ) =>
    printKitchenOrder(order, {
      storeProfile,
      itemGroups,
      menuConfig,
      menuContent,
      selectedPrinters,
      retryCount,
      ...(posEnabled ? {} : { showCustomToast }),
      ...options,
    });

  // Handle opening printer selection modal
  const handleOpenPrinterSelection = async (order) => {
    try {
      setLoadingPrinters(true);

      // Determine order type
      const canonical = String(order?.orderType ?? "").trim();
      const isDineIn =
        canonical === "dine-in" || (order.table && order.table !== "takeaway");
      const orderType = isDineIn ? "dinein" : "takeaway";

      // Fetch available printers for this order type
      const printersAvailability = await checkPrinterAvailability(orderType);

      if (printersAvailability.available && printersAvailability.printers) {
        setAvailablePrinters(printersAvailability.printers);
        setShowPrinterSelectionModal({
          order: order,
          show: true,
        });
      } else {
        showCustomToast(
          `No printers available for ${orderType} orders`,
          "error",
        );
      }
    } catch (error) {
      console.error("Error fetching printers:", error);
      showCustomToast("Failed to load printers", "error");
    } finally {
      setLoadingPrinters(false);
    }
  };

  // Handle printer selection and print
  const handlePrinterSelectAndPrint = async (selectedPrinter) => {
    if (!showPrinterSelectionModal.order) return;

    const order = showPrinterSelectionModal.order;

    closePrinterSelectionModal();

    // Print to selected printer
    const printResult = await handlePrintingOrder(order, [selectedPrinter], 0, {
      source: "manual",
    });

    if (printResult.success) {
      toast.success(`Order printed to ${selectedPrinter.name}`);
    }
  };

  // Same path as auto-print: all applicable printers + group routing warnings
  const handlePrintToAllPrinters = async () => {
    if (!showPrinterSelectionModal.order) return;

    const order = showPrinterSelectionModal.order;
    closePrinterSelectionModal();
    await handlePrintingOrder(order);
  };

  // Handle order status updates and control printing
  // only printing docket when order status is changed to "preparing" and auto-printing is disabled
  const handleStatusUpdate = async (orderId, newStatus, options = {}) => {
    // Prevent double-clicks by checking if order is already being processed
    if (processingOrders.has(orderId)) {
      return false;
    }

    // Mark order as processing
    setProcessingOrders((prev) => new Set(prev).add(orderId));

    try {
      const updatedOrder = await updateOrderStatus(orderId, newStatus, options);

      // Update local state. Keep any kitchen tick that is still saving.
      const nextOrder = applyPendingKdsDoneToOrder(
        updatedOrder,
        pendingKdsRef.current,
      );
      setOrders((prevOrders) => {
        const next = prevOrders.map((order) =>
          order._id === orderId ? nextOrder : order,
        );
        ordersRef.current = next;
        return next;
      });

      // Hardcoded for creating print jobs when order status is changed to "preparing" - Now I want to temporary disable this feature
      const createPrintJobs = false;
      // Currently I want to disable this feature so the following if statement never runs
      // Create print jobs when order status is changed to "preparing" ONLY if auto-printing is disabled
      if (
        newStatus === "preparing" &&
        storeProfile &&
        userData?.ownerEmail &&
        createPrintJobs
      ) {
        try {
          const order = orders.find((o) => o._id === orderId);
          if (order) {
            // Only create print jobs if device auto-printing is DISABLED
            const autoPrintingEnabled = getAutoPrintingEnabled();
            if (!autoPrintingEnabled) {
              // Determine order type
              const canonical = String(order?.orderType ?? "").trim();
              const isDineIn =
                canonical === "dine-in" ||
                (order.table && order.table !== "takeaway");
              const orderType = isDineIn ? "dinein" : "takeaway";

              // Check printer availability first
              const availability = await checkPrinterAvailability(
                userData.ownerEmail,
                orderType,
                false, // isBackend = false for frontend manual printing
              );

              if (availability.available) {
                // Create print jobs if printers are available
                const printResult = await createPrintJobsForOrder(
                  order,
                  storeProfile.menuLink,
                  userData.ownerEmail,
                  menuId, // Pass menuId as storeId
                  availability.printers, // Pass printer data to avoid duplicate API calls
                  false, // isBackend = false for frontend manual printing
                );

                if (printResult.success) {
                  console.log(
                    "Print jobs created successfully (manual printing):",
                    printResult.message,
                  );
                } else {
                  console.log(
                    "Print job creation failed:",
                    printResult.message,
                  );
                }
              } else {
                // Log that no printers are available for this order type
                console.log(
                  `No printers available for ${orderType} orders:`,
                  availability.message,
                );
              }
            } else {
              console.log(
                "Auto-printing is enabled - skipping manual print job creation",
              );
            }
          }
        } catch (error) {
          console.error("Error creating print jobs:", error);
          // Don't block the order status update if printing fails
        }
      }

      // Always print kitchen docket on Prepare (recovery path when auto-print
      // missed or failed; orders already auto-printed are already in Preparing).
      if (newStatus === "preparing" && storeProfile && userData?.ownerEmail) {
        try {
          const order = orders.find((o) => o._id === orderId);
          if (order) {
            const printResult = await handlePrintingOrder(order, null, 0, {
              source: "prepare",
            });
            if (!printResult?.success) {
              console.warn(
                `[prepare print] Order ${order._id.slice(-6)} failed:`,
                printResult?.message,
              );
            }
          }
        } catch (error) {
          console.error("Error printing order:", error);
        }
      }

      // If order is delivered or cancelled, remove it after a delay
      // Pay-later dine-in orders stay active until payment is collected
      if (["delivered", "cancelled"].includes(newStatus)) {
        if (
          kitchenDisplayEnabled &&
          viewModeRef.current === "kdsCompleted"
        ) {
          refreshKdsFinishedOrders();
        }
        const keepDeliveredPayLater =
          newStatus === "delivered" &&
          shouldKeepDeliveredInActive(updatedOrder, menuConfig);
        if (!keepDeliveredPayLater) {
          setTimeout(() => {
            setOrders((prevOrders) =>
              prevOrders.filter((order) => order._id !== orderId),
            );
          }, 5000);
        }
      }

      return true;
    } catch (error) {
      console.error(
        `Failed to update order ${orderId} to ${newStatus}:`,
        error,
      );
      return false;
    } finally {
      // Remove order from processing set when operation completes
      setProcessingOrders((prev) => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };

  function handleCancelOrder(order) {
    if (!order?._id || processingOrders.has(order._id)) return;
    setCancelTarget(buildCancelOrderTarget(order));
    setCancelDrawerOpen(true);
  }

  async function handleConfirmCancel(cancelReason) {
    if (!cancelTarget?.orderId || processingOrders.has(cancelTarget.orderId)) {
      return;
    }

    const success = await handleStatusUpdate(
      cancelTarget.orderId,
      "cancelled",
      {
        cancelReason,
        requireCancelReason: true,
      },
    );

    if (success) {
      setCancelDrawerOpen(false);
      setCancelTarget(null);
      return;
    }

    toast.error("Failed to cancel order");
  }
  // Handle marking counter order as paid with payment method selection
  const handleMarkAsPaid = async (orderId, paymentMethod = null) => {
    // If no payment method specified, show selection modal
    if (!paymentMethod) {
      setShowPaymentMethodModal({
        orderId,
        tableOrders: null,
        isBulk: false,
        show: true,
      });
      return;
    }

    // Prevent double-clicks by checking if order is already being processed
    if (processingOrders.has(orderId)) {
      return;
    }

    // Mark order as processing
    setProcessingOrders((prev) => new Set(prev).add(orderId));

    try {
      // Find the current order to check if it's dine-in and pending
      const currentOrder = orders.find((order) => order._id === orderId);
      const isDineIn =
        currentOrder && currentOrder.table && currentOrder.table !== "takeaway";
      const isPending = currentOrder && currentOrder.status === "pending";
      const isPreorderCounterPending =
        currentOrder &&
        currentOrder.isPreorder &&
        isPending &&
        isCounterPayment(currentOrder.paymentMethod);

      // Update payment status first
      const updatedOrder = await updateOrderPaymentStatus(
        orderId,
        "paid",
        paymentMethod,
      );

      // If it's a dine-in order that was pending, also update status to confirmed
      // Counter pre-order pending should also move to confirmed after payment.
      if ((isDineIn && isPending) || isPreorderCounterPending) {
        try {
          const orderWithUpdatedStatus = await updateOrderStatus(
            orderId,
            "confirmed",
          );
          // Update local state with the order that has both payment and status updated
          setOrders((prevOrders) =>
            prevOrders.map((order) =>
              order._id === orderId ? orderWithUpdatedStatus : order,
            ),
          );
          console.log(
            `Marked dine-in order ${orderId} as paid with ${paymentMethod} and updated status to confirmed`,
          );
        } catch (statusError) {
          console.error(
            `Failed to update order status to confirmed:`,
            statusError,
          );
          // Even if status update fails, still update with payment status
          setOrders((prevOrders) =>
            prevOrders.map((order) =>
              order._id === orderId ? updatedOrder : order,
            ),
          );
        }
      } else {
        // For non-dine-in or non-pending orders, just update with payment status
        setOrders((prevOrders) =>
          prevOrders.map((order) =>
            order._id === orderId ? updatedOrder : order,
          ),
        );
      }

      console.log(`Marked order ${orderId} as paid with ${paymentMethod}`);
      setShowPaymentMethodModal(PAYMENT_METHOD_MODAL_CLOSED);
    } catch (error) {
      console.error(`Failed to mark order ${orderId} as paid:`, error);
    } finally {
      // Remove order from processing set when operation completes
      setProcessingOrders((prev) => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };

  const handleRefundSuccess = (orderId, result) => {
    setOrders((prevOrders) =>
      prevOrders.map((order) =>
        order._id === orderId
          ? {
              ...order,
              paymentStatus: result.order?.paymentStatus ?? order.paymentStatus,
              refund: result.refund ?? order.refund,
            }
          : order,
      ),
    );
    setCompletedOrders((prevOrders) =>
      prevOrders.map((order) =>
        order._id === orderId
          ? {
              ...order,
              paymentStatus: result.order?.paymentStatus ?? order.paymentStatus,
              refund: result.refund ?? order.refund,
            }
          : order,
      ),
    );
  };

  const handlePayLater = async (orderId) => {
    if (!payLaterAtCounterEnabled) {
      return;
    }

    if (processingOrders.has(orderId)) {
      return;
    }

    setProcessingOrders((prev) => new Set(prev).add(orderId));

    try {
      const currentOrder = orders.find((order) => order._id === orderId);
      const isPending = currentOrder && currentOrder.status === "pending";
      const isDineIn = currentOrder && isDineInOrder(currentOrder);

      const updatedOrder = await markOrderPayLater(
        orderId,
        payLaterAtCounterEnabled,
      );

      if (isDineIn && isPending) {
        try {
          const orderWithUpdatedStatus = await updateOrderStatus(
            orderId,
            "confirmed",
          );
          setOrders((prevOrders) =>
            prevOrders.map((order) =>
              order._id === orderId ? orderWithUpdatedStatus : order,
            ),
          );
        } catch (statusError) {
          console.error(
            `Failed to update order status to confirmed:`,
            statusError,
          );
          setOrders((prevOrders) =>
            prevOrders.map((order) =>
              order._id === orderId ? updatedOrder : order,
            ),
          );
        }
      } else {
        setOrders((prevOrders) =>
          prevOrders.map((order) =>
            order._id === orderId ? updatedOrder : order,
          ),
        );
      }

      setShowPaymentMethodModal(PAYMENT_METHOD_MODAL_CLOSED);
    } catch (error) {
      console.error(`Failed to mark order ${orderId} as pay later:`, error);
    } finally {
      setProcessingOrders((prev) => {
        const newSet = new Set(prev);
        newSet.delete(orderId);
        return newSet;
      });
    }
  };

  const closePaymentMethodModal = () => {
    setShowPaymentMethodModal(PAYMENT_METHOD_MODAL_CLOSED);
  };

  const closePayMultipleTablesModal = () => {
    setPayMultipleTablesModal(PAY_MULTIPLE_TABLES_MODAL_CLOSED);
  };

  const handlePayMultipleTablesCollect = (tableOrders) => {
    closePayMultipleTablesModal();
    setShowPaymentMethodModal({
      orderId: null,
      tableOrders,
      isBulk: true,
      show: true,
    });
  };

  const handlePaymentMethodModalSelect = (method) => {
    const paymentMethod = method === "cash" ? "counter-cash" : "counter-card";

    if (showPaymentMethodModal.isBulk && showPaymentMethodModal.tableOrders) {
      showPaymentMethodModal.tableOrders.forEach((order) => {
        if (isPendingCounterOrderForCollection(order)) {
          handleMarkAsPaid(order._id, paymentMethod);
        }
      });
    } else if (showPaymentMethodModal.orderId) {
      handleMarkAsPaid(showPaymentMethodModal.orderId, paymentMethod);
    }

    setShowPaymentMethodModal(PAYMENT_METHOD_MODAL_CLOSED);
  };

  const handlePaymentMethodModalPayLater = () => {
    if (showPaymentMethodModal.orderId) {
      handlePayLater(showPaymentMethodModal.orderId);
    }
    setShowPaymentMethodModal(PAYMENT_METHOD_MODAL_CLOSED);
  };

  const closePrinterSelectionModal = () => {
    setShowPrinterSelectionModal(PRINTER_SELECTION_MODAL_CLOSED);
    setAvailablePrinters([]);
  };

  // Kitchen Display completed tab follows order status, including delivered
  // tickets that are still unpaid. Newest order first, including ready takeaway.
  const getKdsCompletedOrders = () => {
    const stationDonePreparing = orders.filter((order) =>
      isKdsCompletedListOrder(order, kdsView),
    ).filter((order) => order.status === "preparing");
    const readyTakeaway = orders.filter(
      (order) =>
        order.status === "ready" &&
        isTakeawayOrder(order) &&
        hasVisibleKdsCompletedLine(order, kdsView),
    );
    const deliveredLive = orders.filter(
      (order) =>
        order.status === "delivered" &&
        hasVisibleKdsCompletedLine(order, kdsView),
    );
    const seen = new Set(
      [...stationDonePreparing, ...readyTakeaway, ...deliveredLive].map(
        (order) => String(order._id),
      ),
    );
    const finished = kdsFinishedOrders.filter(
      (order) =>
        !seen.has(String(order._id)) &&
        (order.status === "cancelled"
          ? hasVisibleKdsCompletedLine(order, kdsView) ||
            !(order.items || []).length
          : hasVisibleKdsCompletedLine(order, kdsView)),
    );

    return [
      ...stationDonePreparing,
      ...readyTakeaway,
      ...deliveredLive,
      ...finished,
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  };

  // Filter orders based on view mode
  const getFilteredOrders = () => {
    function sortOldestFirst(list) {
      return [...list].sort(
        (a, b) => new Date(a.createdAt) - new Date(b.createdAt),
      );
    }

    if (viewMode === "all") {
      return sortOldestFirst(
        orders.filter((order) => {
          // For pending orders, only show counter payments
          if (order.status === "pending") {
            return isCounterPayment(order.paymentMethod);
          }
          // For other statuses, show all orders including delivered with pending payment
          return (
            ["confirmed", "accepted", "preparing", "ready"].includes(
              order.status,
            ) ||
            (order.status === "delivered" && order.paymentStatus === "pending")
          );
        }),
      );
    } else if (viewMode === "unpaid") {
      return orders.filter(isUnpaidCounterDineInOrder);
    } else if (viewMode === "scheduled") {
      return orders
        .filter(
          (order) =>
            order.isPreorder &&
            order.status === "accepted" &&
            isOrderPaidForFulfillment(order.paymentStatus),
        )
        .sort((a, b) => compareOrdersByFulfillment(a, b));
    } else if (viewMode === "new") {
      // New incoming orders:
      // - confirmed + paid for non-counter (card) orders
      // - pending + unpaid for counter orders
      // - confirmed + paid for counter orders (so staff can prepare them)
      return sortOldestFirst(
        orders.filter(
          (order) =>
            (order.status === "confirmed" &&
              isOrderPaidForFulfillment(order.paymentStatus) &&
              !isCounterPayment(order.paymentMethod)) ||
            (order.status === "pending" &&
              order.paymentStatus === "pending" &&
              isCounterPayment(order.paymentMethod)) ||
            (order.status === "confirmed" &&
              isOrderPaidForFulfillment(order.paymentStatus) &&
              isCounterPayment(order.paymentMethod)) ||
            isPayLaterOrderInNewTab(order, menuConfig),
        ),
      );
    } else if (viewMode === "preparing") {
      return sortOldestFirst(
        orders.filter((order) =>
          kitchenDisplayEnabled
            ? isKdsPreparingListOrder(order, kdsView)
            : order.status === "preparing",
        ),
      );
    } else if (viewMode === "ready") {
      return sortOldestFirst(
        orders.filter((order) =>
          kitchenDisplayEnabled
            ? isKdsReadyListOrder(order, kdsView)
            : order.status === "ready",
        ),
      );
    } else if (viewMode === "kdsCompleted") {
      return getKdsCompletedOrders();
    } else if (viewMode === "completed") {
      return orders.filter((order) => order.status === "delivered");
    } else if (viewMode === "productAvailability") {
      return [];
    }
    return orders;
  };

  const filteredOrders = getFilteredOrders();
  const unpaidOrdersByTable = getUnpaidOrdersByTable(orders);
  const unpaidTableCount = Object.keys(unpaidOrdersByTable).length;
  const scheduledCount = orders.filter(
    (order) =>
      order.isPreorder &&
      order.status === "accepted" &&
      isOrderPaidForFulfillment(order.paymentStatus),
  ).length;
  const newOrdersCount = orders.filter(
    (order) =>
      (order.status === "confirmed" &&
        isOrderPaidForFulfillment(order.paymentStatus) &&
        !isCounterPayment(order.paymentMethod)) ||
      (order.status === "pending" &&
        order.paymentStatus === "pending" &&
        isCounterPayment(order.paymentMethod)) ||
      (order.status === "confirmed" &&
        isOrderPaidForFulfillment(order.paymentStatus) &&
        isCounterPayment(order.paymentMethod)) ||
      isPayLaterOrderInNewTab(order, menuConfig),
  ).length;
  const allActiveCount = orders.filter((order) => {
    if (order.status === "pending")
      return isCounterPayment(order.paymentMethod);
    return (
      ["confirmed", "accepted", "preparing", "ready"].includes(order.status) ||
      (order.status === "delivered" && order.paymentStatus === "pending")
    );
  }).length;

  const preparingCount = orders.filter((order) =>
    kitchenDisplayEnabled
      ? isKdsPreparingListOrder(order, kdsView)
      : order.status === "preparing",
  ).length;
  const readyCount = orders.filter((order) =>
    kitchenDisplayEnabled
      ? isKdsReadyListOrder(order, kdsView)
      : order.status === "ready",
  ).length;
  const completedCount = completedOrders.length;
  const completedRefundSummary = useMemo(
    () => summarizeCompletedOrderRefunds(completedOrders),
    [completedOrders],
  );
  const unpaidTablesBadgeCount = unpaidTableCount;

  const {
    toasts: printErrorToastQueue,
    showToast: enqueuePrintErrorToast,
    dismissToast: dismissPrintErrorToast,
  } = useDismissibleToastQueue();
  const [retryingPrintToastId, setRetryingPrintToastId] = useState(null);

  // Track orders that are currently being processed to prevent double-clicks
  const [processingOrders, setProcessingOrders] = useState(new Set());
  // Line ticks outside Kitchen Display stay on this screen only.
  const [orderItemTracking, setOrderItemTracking] = useState({});

  const getCompletedItems = (order) => {
    if (kitchenDisplayEnabled) return getKdsDoneItemIndexes(order);
    return orderItemTracking[order?._id] || [];
  };

  const toggleItemCompletion = async (orderId, itemIndex) => {
    const order = ordersRef.current.find((entry) => entry._id === orderId);
    const item = order?.items?.[itemIndex];
    if (kitchenDisplayEnabled && !isItemVisibleOnKds(item, kdsView)) return;
    const itemId = item?._id ? String(item._id) : "";
    const isRecalledLine =
      kitchenDisplayEnabled &&
      (order?.status === "ready" || order?.status === "delivered") &&
      item?.kdsDone === false;
    if (!order || (order.status !== "preparing" && !isRecalledLine)) return;

    if (!kitchenDisplayEnabled) {
      const current = orderItemTracking[orderId] || [];
      const nextCompleted = current.includes(itemIndex)
        ? current.filter((index) => index !== itemIndex)
        : [...current, itemIndex];
      setOrderItemTracking((prev) => ({
        ...prev,
        [orderId]: nextCompleted,
      }));

      if (nextCompleted.length !== (order.items?.length || 0)) return;

      const bumpStatus = getStatusAfterAllItemsDone({
        ...order,
        items: order.items.map((line, index) => ({
          ...line,
          kdsDone: nextCompleted.includes(index),
        })),
      });
      if (!bumpStatus) return;

      const bumped = await handleStatusUpdate(orderId, bumpStatus);
      if (!bumped) {
        toast.error(
          "Couldn't move this order on. Untick the line, then tick it again.",
        );
      }
      return;
    }

    if (!itemId) return;

    const key = `${orderId}:${itemId}`;
    if (kdsToggleInFlightRef.current.has(key)) return;
    kdsToggleInFlightRef.current.add(key);

    const nextDone = !item.kdsDone;
    const seq = pendingKdsSeqRef.current + 1;
    pendingKdsSeqRef.current = seq;
    pendingKdsRef.current.set(key, { done: nextDone, seq });

    const withLineDone = (list, lineId, done) =>
      list.map((entry) => {
        if (String(entry._id) !== String(orderId)) return entry;
        return {
          ...entry,
          items: entry.items.map((line) =>
            String(line._id) === String(lineId)
              ? { ...line, kdsDone: done }
              : line,
          ),
        };
      });
    const withItemDone = (list, done) => withLineDone(list, itemId, done);

    const optimistic = withItemDone(ordersRef.current, nextDone);
    ordersRef.current = optimistic;
    setOrders(optimistic);
    setKdsFinishedOrders((current) => withItemDone(current, nextDone));

    try {
      const updatedOrder = await updateOrderItemKdsDone(
        orderId,
        itemId,
        nextDone,
      );
      if ((kdsAppliedSeqRef.current.get(key) || 0) > seq) return;

      kdsAppliedSeqRef.current.set(key, seq);
      const current = pendingKdsRef.current.get(key);
      if (current?.seq === seq) pendingKdsRef.current.delete(key);

      const serverItem = updatedOrder?.items?.find(
        (line) => String(line._id) === itemId,
      );
      const savedDone = serverItem ? Boolean(serverItem.kdsDone) : nextDone;
      const savedList = withItemDone(ordersRef.current, savedDone);
      ordersRef.current = savedList;
      setOrders(savedList);
      setKdsFinishedOrders((current) => withItemDone(current, savedDone));

      let savedOrder = savedList.find((entry) => entry._id === orderId);
      if (
        savedOrder &&
        nextDone &&
        kdsView?.autoCompleteHiddenGroups &&
        areVisibleKdsItemsDone(savedOrder, kdsView) &&
        !hasPendingKdsUpdate(pendingKdsRef.current, orderId)
      ) {
        const hiddenLines = getUnfinishedHiddenKdsItems(savedOrder, kdsView);
        try {
          for (const hidden of hiddenLines) {
            const hiddenId = String(hidden._id);
            const hiddenKey = `${orderId}:${hiddenId}`;
            const hiddenSeq = pendingKdsSeqRef.current + 1;
            pendingKdsSeqRef.current = hiddenSeq;
            pendingKdsRef.current.set(hiddenKey, {
              done: true,
              seq: hiddenSeq,
            });
            const marked = withLineDone(ordersRef.current, hiddenId, true);
            ordersRef.current = marked;
            setOrders(marked);
            setKdsFinishedOrders((current) =>
              withLineDone(current, hiddenId, true),
            );
            await updateOrderItemKdsDone(orderId, hiddenId, true);
            const pendingHidden = pendingKdsRef.current.get(hiddenKey);
            if (pendingHidden?.seq === hiddenSeq) {
              pendingKdsRef.current.delete(hiddenKey);
            }
          }
        } catch (hiddenError) {
          console.error("Failed to mark hidden kitchen items:", hiddenError);
          let reverted = ordersRef.current;
          for (const hidden of hiddenLines) {
            const hiddenId = String(hidden._id);
            pendingKdsRef.current.delete(`${orderId}:${hiddenId}`);
            reverted = withLineDone(
              reverted,
              hiddenId,
              hidden.kdsDone === true,
            );
          }
          ordersRef.current = reverted;
          setOrders(reverted);
          setKdsFinishedOrders((current) => {
            let next = current;
            for (const hidden of hiddenLines) {
              next = withLineDone(
                next,
                String(hidden._id),
                hidden.kdsDone === true,
              );
            }
            return next;
          });
          toast.error(
            "Couldn't mark hidden items done. Untick a line, then tick it again.",
          );
        }
        savedOrder = ordersRef.current.find((entry) => entry._id === orderId);
      }
      if (savedOrder && !hasPendingKdsUpdate(pendingKdsRef.current, orderId)) {
        const bumpStatus = getStatusAfterAllItemsDone(savedOrder, kdsView);
        if (bumpStatus) {
          const bumped = await handleStatusUpdate(orderId, bumpStatus);
          if (!bumped) {
            toast.error(
              "Couldn't move this order on. Untick the line, then tick it again.",
            );
          }
        }
      }
    } catch (error) {
      console.error("Failed to save kitchen item:", error);
      if ((kdsAppliedSeqRef.current.get(key) || 0) > seq) return;
      const current = pendingKdsRef.current.get(key);
      if (!current || current.seq === seq) {
        if (current?.seq === seq) pendingKdsRef.current.delete(key);
        const reverted = withItemDone(ordersRef.current, !nextDone);
        ordersRef.current = reverted;
        setOrders(reverted);
        setKdsFinishedOrders((current) => withItemDone(current, !nextDone));
      }
      toast.error("Couldn't save that item. Try again.");
    } finally {
      kdsToggleInFlightRef.current.delete(key);
    }
  };

  const recallKds = async (orderId, { scope, itemId }) => {
    const orderKey = String(orderId);
    if (kdsRecallInFlightRef.current.has(orderKey)) return;

    const activeOrder = ordersRef.current.find(
      (entry) => String(entry._id) === orderKey,
    );
    const finishedOrder = kdsFinishedOrders.find(
      (entry) => String(entry._id) === orderKey,
    );
    const lineStillCompleted = (order) =>
      order?.items?.some(
        (item) =>
          String(item?._id) === String(itemId) && item?.kdsDone !== false,
      );
    const source =
      (scope === "item" &&
      lineStillCompleted(finishedOrder) &&
      !lineStillCompleted(activeOrder)
        ? finishedOrder
        : null) ||
      activeOrder ||
      finishedOrder;
    if (!source) return;
    const isStationPreparingRecall = source.status === "preparing";
    const recallHiddenStationLines =
      isStationPreparingRecall && Boolean(kdsView?.autoCompleteHiddenGroups);
    if (
      !isStationPreparingRecall &&
      !["ready", "delivered"].includes(source.status)
    ) {
      return;
    }
    if (scope === "item" && !itemId) return;

    kdsRecallInFlightRef.current.add(orderKey);
    const previousOrder = source;
    const wasInActive = ordersRef.current.some(
      (entry) => String(entry._id) === orderKey,
    );
    const hadFinished = kdsFinishedOrders.some(
      (entry) => String(entry._id) === orderKey,
    );
    const recalled = isStationPreparingRecall
      ? {
          ...source,
          items: (source.items || []).map((item) => {
            const hidden = !isItemVisibleOnKds(item, kdsView);
            if (hidden && !recallHiddenStationLines) return item;
            if (
              scope === "ticket" ||
              String(item._id) === String(itemId) ||
              (hidden && recallHiddenStationLines)
            ) {
              return { ...item, kdsDone: false };
            }
            return item;
          }),
        }
      : buildRecalledOrder(source, { scope, itemId });
    const seq = pendingKdsSeqRef.current + 1;
    pendingKdsSeqRef.current = seq;

    for (const item of recalled.items || []) {
      if (!item?._id) continue;
      if (
        isStationPreparingRecall &&
        !isItemVisibleOnKds(item, kdsView) &&
        !recallHiddenStationLines
      ) {
        continue;
      }
      if (
        scope === "ticket" ||
        String(item._id) === String(itemId) ||
        (recallHiddenStationLines && !isItemVisibleOnKds(item, kdsView))
      ) {
        pendingKdsRef.current.set(`${orderId}:${item._id}`, {
          done: false,
          seq,
        });
      }
    }
    if (recalled.status === "preparing") {
      pendingKdsStatusRef.current.set(orderKey, { status: "preparing", seq });
    }

    const putOrder = (list, order) => {
      if (!list.some((entry) => String(entry._id) === orderKey)) {
        return [order, ...list];
      }
      return list.map((entry) =>
        String(entry._id) === orderKey ? order : entry,
      );
    };

    const nextOrders = putOrder(ordersRef.current, recalled);
    ordersRef.current = nextOrders;
    setOrders(nextOrders);
    setKdsFinishedOrders((current) => {
      if (recalled.status === "preparing") {
        return current.filter((entry) => String(entry._id) !== orderKey);
      }
      return putOrder(current, recalled);
    });

    const clearThisRecall = () => {
      for (const item of recalled.items || []) {
        if (!item?._id) continue;
        const key = `${orderId}:${item._id}`;
        const entry = pendingKdsRef.current.get(key);
        if (entry?.seq === seq) pendingKdsRef.current.delete(key);
      }
      const statusEntry = pendingKdsStatusRef.current.get(orderKey);
      if (statusEntry?.seq === seq) pendingKdsStatusRef.current.delete(orderKey);
    };

    try {
      let updatedOrder = source;
      if (isStationPreparingRecall) {
        const linesToRecall = (source.items || []).filter((item) => {
          if (!item?._id) return false;
          const hidden = !isItemVisibleOnKds(item, kdsView);
          if (hidden && !recallHiddenStationLines) return false;
          return (
            scope === "ticket" ||
            String(item._id) === String(itemId) ||
            (hidden && recallHiddenStationLines)
          );
        });
        for (const line of linesToRecall) {
          updatedOrder = await updateOrderItemKdsDone(
            orderId,
            String(line._id),
            false,
          );
        }
      } else {
        updatedOrder = await recallKdsOrder(orderId, { scope, itemId });
      }
      const newerStatus = pendingKdsStatusRef.current.get(orderKey);
      const mergedRecall = mergeRecalledOrder(previousOrder, updatedOrder, {
        scope,
        itemId,
      });
      const merged = {
        ...mergedRecall,
        status:
          mergedRecall.status === "preparing" &&
          newerStatus &&
          newerStatus.seq > seq
            ? newerStatus.status
            : mergedRecall.status,
        items: (mergedRecall.items || []).map((item) => {
          const entry = pendingKdsRef.current.get(`${orderId}:${item._id}`);
          if (entry && entry.seq > seq) return { ...item, kdsDone: entry.done };
          if (
            recallHiddenStationLines &&
            !isItemVisibleOnKds(item, kdsView)
          ) {
            return { ...item, kdsDone: false };
          }
          return item;
        }),
      };
      const savedOrders = putOrder(ordersRef.current, merged);
      ordersRef.current = savedOrders;
      setOrders(savedOrders);
      setKdsFinishedOrders((current) => {
        if (merged.status === "preparing") {
          return current.filter((entry) => String(entry._id) !== orderKey);
        }
        return putOrder(current, merged);
      });
    } catch (error) {
      console.error("Failed to recall kitchen ticket:", error);
      clearThisRecall();
      if (wasInActive) {
        const restored = putOrder(ordersRef.current, previousOrder);
        ordersRef.current = restored;
        setOrders(restored);
      } else {
        const restored = ordersRef.current.filter(
          (entry) => String(entry._id) !== orderKey,
        );
        ordersRef.current = restored;
        setOrders(restored);
      }
      setKdsFinishedOrders((current) => {
        if (!hadFinished) {
          return current.filter((entry) => String(entry._id) !== orderKey);
        }
        return putOrder(current, previousOrder);
      });
      toast.error("Couldn't recall that. Try again.");
    } finally {
      kdsRecallInFlightRef.current.delete(orderKey);
    }
  };

  const showCustomToast = (message, type = "error", retry = null) => {
    enqueuePrintErrorToast(message, type, retry);
  };

  const handleDismissPrintErrorToast = (toastId) => {
    dismissPrintErrorToast(toastId);
    setRetryingPrintToastId((current) => (current === toastId ? null : current));
  };

  const handlePrintToastRetry = async (toastId) => {
    const entry = printErrorToastQueue.find((toast) => toast.id === toastId);
    const retry = entry?.retry;
    if (!retry?.order || retryingPrintToastId) return;

    setRetryingPrintToastId(toastId);

    try {
      const freshOrder =
        orders.find((entry) => entry._id === retry.order._id) || retry.order;

      const result = await printKitchenOrder(freshOrder, {
        storeProfile,
        itemGroups,
        menuConfig,
        menuContent,
        selectedPrinters: retry.failedPrinters?.length
          ? retry.failedPrinters
          : null,
        source: "retry",
        showCustomToast,
      });

      if (result?.success && (result.failedPrints ?? 0) === 0) {
        handleDismissPrintErrorToast(toastId);
      }
    } catch (error) {
      console.error("Print toast retry failed:", error);
    } finally {
      setRetryingPrintToastId((current) =>
        current === toastId ? null : current,
      );
    }
  };

  return (
    <>
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#1a1a1a] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        {/* Audio element for notifications */}
        <audio
          ref={audioRef}
          src={getNotificationSoundUrl(notificationSoundId)}
        />

        {/* Top chrome: header (safe-area top inset) */}
        <div
          className={
            kitchenDisplayEnabled
              ? "shrink-0 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]"
              : "shrink-0 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]"
          }
        >
          {kitchenDisplayEnabled ? (
            <div className="grid grid-cols-[1fr_auto_1fr] items-center">
              <div />
              <div className="flex items-center gap-1 rounded-full bg-[#0000003d] py-1 pl-3 pr-1 ring-2 ring-[#222222]">
                <div
                  className={`flex items-center gap-2 border-r border-white/15 pr-3 text-sm font-bold ${
                    isPollingActive && consecutiveErrors === 0
                      ? "text-green-500"
                      : consecutiveErrors > 0
                        ? "text-red-400"
                        : "text-yellow-400"
                  }`}
                >
                  <div
                    className={`h-2.5 w-2.5 rounded-full ${
                      isPollingActive && consecutiveErrors === 0
                        ? "animate-pulse bg-green-500"
                        : consecutiveErrors > 0
                          ? "bg-red-500"
                          : "bg-yellow-500"
                    }`}
                  />
                  <span>
                    {!isPollingActive
                      ? "OFFLINE"
                      : consecutiveErrors > 0
                        ? "CONNECTING"
                        : "LIVE"}
                  </span>
                </div>
                <ViewModeTab
                  inline
                  icon={ChefHat}
                  label="Preparing"
                  count={preparingCount}
                  isActive={viewMode === "preparing"}
                  onClick={() => setViewMode("preparing")}
                />
                <ViewModeTab
                  inline
                  icon={CheckCheck}
                  label="Completed"
                  isActive={viewMode === "kdsCompleted"}
                  onClick={() => setViewMode("kdsCompleted")}
                />
              </div>
              <div className="flex justify-end">
                <MoreMenuButton
                  setViewMode={setViewMode}
                  viewMode={viewMode}
                  newOrdersCount={newOrdersCount}
                  scheduledCount={scheduledCount}
                  hasPreorderEnabled={hasPreorderEnabled}
                  preparingCount={preparingCount}
                  readyCount={readyCount}
                  allActiveCount={allActiveCount}
                  unpaidTablesBadgeCount={unpaidTablesBadgeCount}
                  storeProfile={storeProfile}
                />
              </div>
            </div>
          ) : (
          <div className="flex items-start justify-between">
            {/* quick settings */}
            <div className="mb-3 flex gap-4 rounded-3xl bg-[#0000003d] p-3 ring-2 ring-[#222222]">
              {/* logo */}
              <div className="hidden h-auto flex-col items-center justify-center gap-0 rounded-lg bg-gray-100 px-4 py-1 text-left transition-colors hover:bg-gray-200">
                <Image
                  src={Logo}
                  alt="GoEasyMenu"
                  auto="true"
                  className="mx-auto w-[24px]"
                  priority
                />
                {/* <h1 className="font-bold">
                {storeProfile?.storeName || "Store Name"}
              </h1> */}
              </div>
              {/* Polling Status Indicator — driven by poll success/failure, not navigator.onLine */}
              <div
                className={`hidden h-auto items-center gap-2 rounded-lg px-3 py-1 text-sm font-medium transition-colors lg:flex ${
                  isPollingActive && consecutiveErrors === 0
                    ? "bg-neutral-700 text-green-500"
                    : consecutiveErrors > 0
                      ? "bg-red-100 text-red-800"
                      : "bg-yellow-100 text-yellow-800"
                }`}
              >
                <div
                  className={`h-3 w-3 rounded-full ${
                    isPollingActive && consecutiveErrors === 0
                      ? "animate-pulse bg-green-500"
                      : consecutiveErrors > 0
                        ? "bg-red-500"
                        : "bg-yellow-500"
                  }`}
                ></div>
                <span>
                  {!isPollingActive
                    ? "OFFLINE"
                    : consecutiveErrors > 0
                      ? "CONNECTING"
                      : "LIVE"}
                </span>
              </div>
              <OnlineOrderControlButton />
              <PrepTimeControlButton />
              {/* Button for refreshing app data - temporary disabled as not working properly */}
              {/* <button
              onClick={handleFullRefresh}
              className="btn flex h-auto flex-col items-center gap-0 rounded-xl px-4 py-1 text-center transition-colors hover:bg-gray-200"
              title={isNative ? "Refresh app data" : "Refresh page"}
            >
              <RefreshCw className="size-5 text-gray-600" />
            </button> */}
            </div>

            {/* View Mode Tabs */}
            <div className="mb-6 flex flex-wrap gap-3">
              <div className="hidden flex-wrap gap-1 rounded-3xl bg-[#0000003d] p-3 ring-2 ring-[#222222] md:flex lg:gap-3">
                <ViewModeTab
                  icon={Bell}
                  label="New"
                  count={newOrdersCount}
                  isActive={viewMode === "new"}
                  onClick={() => setViewMode("new")}
                />
                {hasPreorderEnabled ? (
                  <ViewModeTab
                    icon={CalendarClock}
                    label="Scheduled"
                    count={scheduledCount}
                    isActive={viewMode === "scheduled"}
                    onClick={() => setViewMode("scheduled")}
                  />
                ) : null}
                <ViewModeTab
                  icon={ChefHat}
                  label="Preparing"
                  count={preparingCount}
                  isActive={viewMode === "preparing"}
                  onClick={() => setViewMode("preparing")}
                />
                <ViewModeTab
                  icon={Check}
                  label="Ready"
                  count={readyCount}
                  isActive={viewMode === "ready"}
                  onClick={() => setViewMode("ready")}
                />
                {/* Only show Unpaid tab if Pay at Counter payment method is enabled */}
                {storeProfile?.paymentMethods?.cash?.enabled && (
                  <ViewModeTab
                    icon={Banknote}
                    label="Unpaid"
                    count={unpaidTablesBadgeCount}
                    isActive={viewMode === "unpaid"}
                    onClick={() => setViewMode("unpaid")}
                  />
                )}
                <ViewModeTab
                  icon={Radio}
                  label="Active"
                  count={allActiveCount}
                  isActive={viewMode === "all"}
                  onClick={() => setViewMode("all")}
                />
              </div>
              {/* Add new tab here as a more menu button */}
              <MoreMenuButton
                setViewMode={setViewMode}
                viewMode={viewMode}
                newOrdersCount={newOrdersCount}
                scheduledCount={scheduledCount}
                hasPreorderEnabled={hasPreorderEnabled}
                preparingCount={preparingCount}
                readyCount={readyCount}
                allActiveCount={allActiveCount}
                unpaidTablesBadgeCount={unpaidTablesBadgeCount}
                storeProfile={storeProfile}
              />
            </div>
          </div>
          )}
        </div>

        {/* Notification Overlay (KDS uses its own popup toggle; Live Orders uses mute) */}
        {showNotification &&
          (kitchenDisplayEnabled
            ? true
            : !newOrderAlertsMuted) && (
          <div
            className="fixed inset-0 z-50 flex cursor-pointer items-center justify-center bg-brand_accent"
            onClick={handleNotificationDismiss}
          >
            <div className="text-center text-white">
              {/* Circular number container */}
              <div className="relative mx-auto mb-8 flex h-32 w-32 items-center justify-center">
                {/* Ping effect */}
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-30"
                  style={{ animationDuration: "2s" }}
                ></span>
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-20"
                  style={{ animationDelay: "1s", animationDuration: "2s" }}
                ></span>
                {/* Main circle */}
                <div className="relative flex h-32 w-32 items-center justify-center rounded-full bg-black bg-opacity-20 shadow-lg">
                  <span className="text-6xl font-bold">
                    {notificationOrderCount}
                  </span>
                </div>
              </div>

              {/* New order text */}
              <div className="mb-4 text-3xl font-medium">New order</div>

              {/* Tap anywhere to accept */}
              <div className="text-lg opacity-80">Tap anywhere to view</div>
            </div>
          </div>
        )}

        {/* Polling Status Modal — shown while polls are failing */}
        {consecutiveErrors > 0 && isPollingActive && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black bg-opacity-70 backdrop-blur-sm">
            <div className="mx-4 max-w-md rounded-2xl bg-white p-8 text-center shadow-2xl">
              {/* Status Icon */}
              <div className="relative mx-auto mb-6 flex h-24 w-24 items-center justify-center">
                <span
                  className="absolute inline-flex h-full w-full animate-ping rounded-full bg-yellow-500 opacity-30"
                  style={{ animationDuration: "1.5s" }}
                ></span>
                <div className="relative flex h-24 w-24 items-center justify-center rounded-full bg-yellow-100">
                  <div className="flex flex-col items-center">
                    <div
                      className="mb-1 animate-spin text-4xl"
                      style={{ animationDuration: "2s" }}
                    >
                      🔄
                    </div>
                    <div className="h-2 w-2 rounded-full bg-yellow-500"></div>
                  </div>
                </div>
              </div>

              {/* Status Title */}
              <h2 className="mb-3 text-2xl font-bold text-yellow-600">
                Connection Error
              </h2>

              {/* Status Message */}
              <div className="mb-4 rounded-lg bg-yellow-50 p-4">
                <p className="text-sm text-yellow-700">
                  Unable to fetch orders. Attempting to reconnect...
                </p>
              </div>

              {/* Connection Status Indicator */}
              <div className="mt-6 flex items-center justify-center gap-2 text-sm text-gray-600">
                <div className="h-2 w-2 animate-pulse rounded-full bg-yellow-500"></div>
                <span>Reconnecting</span>
              </div>

              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-yellow-500 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-yellow-600"
              >
                <RefreshCw size={16} strokeWidth={2} aria-hidden />
                Reload app
              </button>
            </div>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {loading ? (
            <div className="hidden min-h-[200px] items-center justify-center">
              <div className="text-center">
                <span className="loading loading-spinner loading-lg text-brand_accent"></span>
                <h3 className="mt-2 text-lg font-medium">Loading orders...</h3>
              </div>
            </div>
          ) : viewMode === "unpaid" ? (
            <UnpaidTablesView
              unpaidOrdersByTable={unpaidOrdersByTable}
              showPayMultipleTables={unpaidTableCount > 1}
              payLaterAtCounterEnabled={payLaterAtCounterEnabled}
              onPayMultipleTables={(sourceTable) =>
                setPayMultipleTablesModal({ show: true, sourceTable })
              }
              onMarkOrderPaid={(orderId) =>
                setShowPaymentMethodModal({
                  orderId,
                  tableOrders: null,
                  isBulk: false,
                  show: true,
                })
              }
              onMarkAllPaid={(tableOrders) =>
                setShowPaymentMethodModal({
                  orderId: null,
                  tableOrders,
                  isBulk: true,
                  show: true,
                })
              }
            />
          ) : viewMode === "completed" ? (
            // Completed Orders View
            <div className="space-y-6">
              {/* Trading Metrics Header */}
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-6 shadow-sm">
                <div className="grid grid-cols-7 gap-4 text-center">
                  <div>
                    <button
                      onClick={() => setShowDatePicker(true)}
                      className="group rounded-lg text-left transition-colors hover:bg-gray-50"
                    >
                      <div className="text-xs font-medium uppercase text-gray-500 group-hover:text-gray-600">
                        Trading Date
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-lg font-bold text-gray-900 group-hover:text-blue-600">
                        {formatDateForDisplay(selectedDate)}
                        <Clock className="h-4 w-4 text-gray-400 group-hover:text-blue-500" />
                      </div>
                    </button>
                  </div>
                  <div>
                    <div className="text-xs font-medium uppercase text-gray-500">
                      Total Orders
                    </div>
                    <div className="mt-1 text-lg font-bold text-gray-900">
                      {completedCount}
                    </div>
                  </div>
                  {/* temp hide */}
                  <div className="hidden">
                    <div className="text-xs font-medium uppercase text-gray-500">
                      Avg Wait
                    </div>
                    <div className="mt-1 text-lg font-bold text-gray-900">
                      {completedCount > 0
                        ? Math.round(
                            completedOrders.reduce(
                              (sum, o) => sum + (o.completedAt - o.createdAt),
                              0,
                            ) /
                              completedCount /
                              60000,
                          )
                        : 0}
                      mins
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium uppercase text-gray-500">
                      Total Payments
                    </div>
                    <div className="mt-1 text-lg font-bold text-gray-900">
                      $
                      {completedOrders
                        .reduce((sum, o) => sum + o.total, 0)
                        .toFixed(2)}
                    </div>
                  </div>
                  {/* temp hide */}
                  <div className="hidden">
                    <div className="text-xs font-medium uppercase text-gray-500">
                      Avg Payment
                    </div>
                    <div className="mt-1 text-lg font-bold text-gray-900">
                      $
                      {completedCount > 0
                        ? (
                            completedOrders.reduce(
                              (sum, o) => sum + o.total,
                              0,
                            ) / completedCount
                          ).toFixed(2)
                        : "0.00"}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium uppercase text-gray-500">
                      Refunds
                    </div>
                    <div className="mt-1 text-lg font-bold text-gray-900">
                      {completedRefundSummary.refundCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium uppercase text-gray-500">
                      Total Refunded
                    </div>
                    <div className="mt-1 text-lg font-bold text-gray-900">
                      ${completedRefundSummary.totalRefunded.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Completed Orders List */}
              {completedOrdersLoading ? (
                <div className="flex min-h-[200px] items-center justify-center">
                  <div className="text-center">
                    <span className="loading loading-spinner loading-lg text-brand_accent"></span>
                    <h3 className="mt-2 text-lg font-medium">
                      Loading completed orders...
                    </h3>
                  </div>
                </div>
              ) : completedOrders.length === 0 ? (
                <div className="rounded-lg bg-gray-50 p-12 text-center">
                  <Check size={48} className="mx-auto mb-4 text-gray-400" />
                  <h3 className="mb-2 text-xl font-semibold">
                    No Completed Orders
                  </h3>
                  <p className="text-gray-500">
                    Completed orders will appear here
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 lg:grid-cols-3 xl:gap-6">
                  {completedOrders.map((order) => (
                    <OrderCard
                      key={order._id}
                      order={order}
                      viewMode={viewMode}
                      completedItems={getCompletedItems(order)}
                      onToggleItemCompletion={toggleItemCompletion}
                      onPrepare={() => {}} // No action needed for completed orders
                      onAccept={() => {}}
                      onReady={() => {}} // No action needed for completed orders
                      onDeliver={() => {}} // No action needed for completed orders
                      onCancel={() => {}} // No action needed for completed orders
                    />
                  ))}
                </div>
              )}
            </div>
          ) : viewMode === "kdsCompleted" &&
            kdsFinishedLoading &&
            filteredOrders.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center">
              <div className="text-center">
                <span className="loading loading-spinner loading-lg text-brand_accent"></span>
                <h3 className="mt-2 text-lg font-medium text-white">
                  Loading completed orders...
                </h3>
              </div>
            </div>
          ) : viewMode === "productAvailability" ? (
            <PanelProductAvailability />
          ) : filteredOrders.length === 0 ? (
            <div className="rounded-lg bg-transparent p-12 text-center">
              <Bell size={48} className="mx-auto mb-4 text-brand_accent" />
              <h3 className="mb-2 text-xl font-semibold text-white">
                {(() => {
                  switch (viewMode) {
                    case "all":
                      return "No Active Orders";
                    case "new":
                      return "No New Orders";
                    case "scheduled":
                      return "No Scheduled Pre-orders";
                    case "preparing":
                      return "No Orders Preparing";
                    case "ready":
                      return "No Orders Ready";
                    case "kdsCompleted":
                      return "No Completed Orders";
                    case "unpaid":
                      return "No Unpaid Counter Orders";
                    case "completed":
                      return "No Completed Orders";
                    default:
                      return "No Orders Found";
                  }
                })()}
              </h3>
              <p className="text-gray-400">
                {(() => {
                  switch (viewMode) {
                    case "all":
                      return "All active orders will show here.";
                    case "new":
                      return "You'll see new incoming orders here automatically.";
                    case "scheduled":
                      return "Paid pre-orders awaiting acceptance appear here, sorted by fulfilment time.";
                    case "preparing":
                      return "Orders being prepared will appear here.";
                    case "ready":
                      return "Orders ready for pickup or delivery will show here.";
                    case "kdsCompleted":
                      return "Today's completed orders and ready takeaway orders will show here.";
                    case "unpaid":
                      return "Unpaid counter orders will be listed here.";
                    case "completed":
                      return "Completed orders will be listed here.";
                    default:
                      return "New orders will appear here automatically.";
                  }
                })()}
              </p>
            </div>
          ) : kitchenDisplayEnabled &&
            (viewMode === "preparing" || viewMode === "kdsCompleted") ? (
            <div className="flex items-start gap-3 overflow-x-auto">
              {filteredOrders.map((order) => (
                <div
                  key={order._id}
                  className="w-64 max-w-[85vw] shrink-0"
                >
                  <OrderCard
                    order={order}
                    viewMode={viewMode}
                    completedItems={getCompletedItems(order)}
                    onToggleItemCompletion={toggleItemCompletion}
                    onRecallKdsItem={(recalledOrderId, recalledItemId) =>
                      recallKds(recalledOrderId, {
                        scope: "item",
                        itemId: recalledItemId,
                      })
                    }
                    onRecallKdsTicket={(recalledOrderId) =>
                      recallKds(recalledOrderId, { scope: "ticket" })
                    }
                    onPrepare={() => {
                      const newStatus =
                        isCounterPayment(order.paymentMethod) &&
                        order.status === "pending" &&
                        !order.isPreorder
                          ? "preparing"
                          : "preparing";
                      handleStatusUpdate(order._id, newStatus);
                    }}
                    onAccept={() => handleStatusUpdate(order._id, "accepted")}
                    onReady={() => handleStatusUpdate(order._id, "ready")}
                    onDeliver={() =>
                      handleStatusUpdate(order._id, "delivered")
                    }
                    onCancel={() => handleCancelOrder(order)}
                    onMarkAsPaid={(orderId) => handleMarkAsPaid(orderId)}
                    onRefundSuccess={handleRefundSuccess}
                    onPrint={handleOpenPrinterSelection}
                    showMarkAsPaid={true}
                    payLaterEnabled={payLaterAtCounterEnabled}
                    isProcessing={processingOrders.has(order._id)}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 lg:grid-cols-3 xl:gap-6">
              {filteredOrders.map((order) => (
                <OrderCard
                  key={order._id}
                  order={order}
                  viewMode={viewMode}
                  completedItems={getCompletedItems(order)}
                  onToggleItemCompletion={toggleItemCompletion}
                  onPrepare={() => {
                    // Change: counter pending orders should go straight to preparing
                    const newStatus =
                      isCounterPayment(order.paymentMethod) &&
                      order.status === "pending" &&
                      !order.isPreorder
                        ? "preparing"
                        : "preparing";
                    handleStatusUpdate(order._id, newStatus);
                  }}
                  onAccept={() => handleStatusUpdate(order._id, "accepted")}
                  onReady={() => handleStatusUpdate(order._id, "ready")}
                  onDeliver={() => handleStatusUpdate(order._id, "delivered")}
                  onCancel={() => handleCancelOrder(order)}
                  onMarkAsPaid={(orderId) => handleMarkAsPaid(orderId)}
                  onRefundSuccess={handleRefundSuccess}
                  onPrint={handleOpenPrinterSelection}
                  showMarkAsPaid={true}
                  payLaterEnabled={payLaterAtCounterEnabled}
                  isProcessing={processingOrders.has(order._id)}
                />
              ))}
            </div>
          )}
        </div>

        <PaymentMethodModal
          isOpen={showPaymentMethodModal.show}
          isBulk={showPaymentMethodModal.isBulk}
          orderId={showPaymentMethodModal.orderId}
          tableOrders={showPaymentMethodModal.tableOrders}
          orders={orders}
          menuConfig={menuConfig}
          onClose={closePaymentMethodModal}
          onSelectPaymentMethod={handlePaymentMethodModalSelect}
          onPayLater={handlePaymentMethodModalPayLater}
        />
        <PayMultipleTablesModal
          isOpen={payMultipleTablesModal.show}
          sourceTable={payMultipleTablesModal.sourceTable}
          unpaidByTable={unpaidOrdersByTable}
          onClose={closePayMultipleTablesModal}
          onCollectPayment={handlePayMultipleTablesCollect}
        />
        <DatePickerModal />
        <PrinterSelectionModal
          isOpen={
            showPrinterSelectionModal.show &&
            Boolean(showPrinterSelectionModal.order)
          }
          order={showPrinterSelectionModal.order}
          availablePrinters={availablePrinters}
          isLoadingPrinters={loadingPrinters}
          onClose={closePrinterSelectionModal}
          onSelectPrinter={handlePrinterSelectAndPrint}
          onSelectAllPrinters={handlePrintToAllPrinters}
        />

        <DeleteOrderDrawer
          isOpen={cancelDrawerOpen}
          onClose={() => {
            if (
              cancelTarget?.orderId &&
              processingOrders.has(cancelTarget.orderId)
            ) {
              return;
            }
            setCancelDrawerOpen(false);
            setCancelTarget(null);
          }}
          target={cancelTarget}
          onConfirm={handleConfirmCancel}
          isProcessing={Boolean(
            cancelTarget?.orderId && processingOrders.has(cancelTarget.orderId),
          )}
        />
      </div>
      <DismissibleToastStack
        toasts={printErrorToastQueue}
        onDismiss={handleDismissPrintErrorToast}
        onRetry={handlePrintToastRetry}
        retryingToastId={retryingPrintToastId}
      />
    </>
  );
}
