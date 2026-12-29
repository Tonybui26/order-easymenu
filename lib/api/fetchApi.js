import {
  addPrinterAction,
  checkPrinterAvailabilityAction,
  createPrintJobsForOrderAction,
  deletePrinterAction,
  fetchCompletedOrdersAction,
  fetchGetMenuByOwnerEmailAction,
  fetchOrdersAction,
  fetchPrintersAction,
  updateMenuConfigAction,
  updatePosLayoutsAction,
  createPosProductAction,
  updatePosProductAction,
  updateMenuItemSoldOutAction,
  updateModifierOptionAvailabilityAction,
  fetchSoldOutAvailabilityAction,
  sendOrderReceiptEmailAction,
  refundOrderAction,
  sendRefundConfirmationEmailAction,
  updateOrderPaymentStatusAction,
  markOrderPayLaterAction,
  updateOrderStatusAction,
  updateOrderItemKdsDoneAction,
  recallKdsOrderAction,
  updatePrinterAction,
  logPrintErrorAction,
} from "@/lib/actions/orderActions";
import { pairLinklyTerminalAction } from "@/lib/actions/linklyActions";
import {
  getMx51PairingInfoAction,
  pairMx51TerminalAction,
  unpairMx51TerminalAction,
} from "@/lib/actions/mx51Actions";
import {
  applyPosCheckDiscountAction,
  completePosSaleAction,
  completePosSaleBatchAction,
  fetchPosHeldOrdersAction,
  fetchPosResumeOrdersAction,
  sendPosOrderAction,
  updatePosHeldCheckStatusAction,
  cancelPosOrderItemAction,
  editCounterQrOrderItemAction,
  markPosBillPrintedAction,
  mergePosTablesAction,
  transferPosTableAction,
  unmergePosTablesAction,
  fetchManualOpenTablesAction,
  openManualTableAction,
  closeManualTableAction,
  payTableTimedServiceAction,
} from "@/lib/actions/posOrderActions";
import {
  assignBookingTablesAction,
  fetchBookingsAction,
} from "@/lib/actions/bookingActions";
import {
  addPosRegisterMovementAction,
  closePosRegisterSessionAction,
  closePosRegisterSessionSecondTestAction,
  fetchPosRegisterClosingPreviewAction,
  fetchPosRegisterSessionAction,
  finalisePosRegisterSessionAction,
  openPosRegisterSessionAction,
} from "@/lib/actions/registerActions";
import {
  isLocalCatalogCacheEnabled,
  isLocalCatalogCacheFirst,
} from "@/lib/localDb/localCacheGate";
import { withTimeout } from "@/lib/helper/withTimeout";

/** Client-side ceiling so hung polls clear in-flight and retry. */
export const ORDERS_FETCH_TIMEOUT_MS = 12000;

/**
 * Gets the base URL for API requests, works in both client and server environments
 * @returns {string} The base URL
 */
export function getBaseUrl() {
  // Check if we're in a browser environment
  if (typeof window !== "undefined") {
    // Client-side: use the current origin
    return window.location.origin;
  }

  // Then try NEXT_PUBLIC_BASE_URL which you can set in your .env file
  if (process.env.NEXT_PUBLIC_BASE_URL) {
    return process.env.NEXT_PUBLIC_BASE_URL;
  }

  // Fallback to localhost for development
  return "http://localhost:3000";
}

const MAIN_APP_URL_API =
  process.env.NODE_ENV === "development"
    ? "http://localhost:3000"
    : process.env.NEXT_PUBLIC_MAIN_APP_URL || "http://localhost:3000";

/**
 * Fetches all orders from the API.
 * Client timeout ensures Live Orders / self-order alert pollers cannot
 * stall forever on a hung server-action RPC (flaky Wi‑Fi).
 * @returns {Promise<Array>} Array of order objects
 */
function isSessionRevokedPayload(value) {
  return (
    value != null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value.code === "SESSION_REVOKED" || value.__sessionRevoked === true)
  );
}

async function forceSignOutForSessionRevoked() {
  if (typeof window === "undefined") return;
  try {
    const { signOut } = await import("next-auth/react");
    await signOut({ redirect: false });
  } catch (signOutError) {
    console.error("signOut after SESSION_REVOKED:", signOutError);
  }
  window.location.href = `${window.location.origin}/signin?reason=session_revoked`;
}

/**
 * Live Orders / self-order alerts poller.
 * On device revoke, the server action returns `{ code: "SESSION_REVOKED" }`
 * (not a thrown Error) so production builds can still force sign-out.
 * @param {{ client?: string, purpose?: string }} [pollMeta]
 * @returns {Promise<Array>} Array of order objects
 */
export async function fetchOrders(pollMeta = {}) {
  try {
    const result = await withTimeout(
      fetchOrdersAction(pollMeta),
      ORDERS_FETCH_TIMEOUT_MS,
      "Orders fetch timed out",
    );

    if (isSessionRevokedPayload(result)) {
      await forceSignOutForSessionRevoked();
      // Navigation is in progress; stop callers from treating this as orders.
      return [];
    }

    return result;
  } catch (error) {
    // Legacy / unexpected throw path (dev or older deploys).
    const isRevoked =
      error?.message === "SESSION_REVOKED" || error?.code === "SESSION_REVOKED";
    if (isRevoked) {
      await forceSignOutForSessionRevoked();
      return [];
    }
    throw error;
  }
}

export async function fetchCompletedOrders(
  startDate = null,
  endDate = null,
  limit = null,
  options = {},
) {
  return await fetchCompletedOrdersAction(startDate, endDate, limit, options);
}

/**
 * Updates an order's status
 * @param {string} orderId - The order ID
 * @param {string} status - The new status
 * @returns {Promise<Object>} The updated order
 */
export async function updateOrderStatus(orderId, status, options = {}) {
  return await updateOrderStatusAction(orderId, status, options);
}

export async function updateOrderItemKdsDone(orderId, itemId, done) {
  return await updateOrderItemKdsDoneAction(orderId, itemId, done);
}

export async function recallKdsOrder(orderId, recall) {
  return await recallKdsOrderAction(orderId, recall);
}

// Update Menu Config
export async function updateMenuConfig(menuConfig) {
  return await updateMenuConfigAction(menuConfig);
}

export async function updatePosLayouts(posLayouts) {
  return await updatePosLayoutsAction(posLayouts);
}

export async function createPosProduct(payload) {
  return await createPosProductAction(payload);
}

export async function updatePosProduct(payload) {
  return await updatePosProductAction(payload);
}

/** Linkly Cloud PIN pad / Virtual Pinpad pairing (via easymenu). */
export async function pairLinklyTerminal(payload) {
  return await pairLinklyTerminalAction(payload);
}

/** mx51 SCI terminal pairing (via easymenu progress-pairing). */
export async function pairMx51Terminal(payload) {
  return await pairMx51TerminalAction(payload);
}

/** mx51 SCI pairing-info test (via easymenu). */
export async function getMx51PairingInfo() {
  return await getMx51PairingInfoAction();
}

/** mx51 SCI unpair + clear local pairing (via easymenu). */
export async function unpairMx51Terminal() {
  return await unpairMx51TerminalAction();
}

/**
 * Linkly Cloud purchase — token + sync txn on easymenu (does not mark order paid).
 *
 * REVIEW: Uses OM `/api/linkly/purchase` (Route Handler), not a server action,
 * so a long VPP card wait does not starve order-polling server actions
 * ("Connection lost" toast / alert).
 *
 * Generates + persists sessionId locally before the wait for power-fail recovery.
 */
export async function purchaseLinkly(payload) {
  const amountCents = Math.round(Number(payload?.amountCents));
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return {
      success: false,
      error: "Enter a purchase amount greater than zero",
    };
  }

  const {
    beginLinklyInflightSession,
    clearLinklyInflightSession,
    createLinklyClientSessionId,
  } = await import("@/lib/linkly/inflightSession");

  const sessionId =
    String(payload?.sessionId ?? "").trim() || createLinklyClientSessionId();

  const body = { amountCents, sessionId };
  if (payload?.txnRef) {
    body.txnRef = String(payload.txnRef).trim().slice(0, 16);
  }

  await beginLinklyInflightSession({
    sessionId,
    kind: "purchase",
    amountCents,
  });

  try {
    const response = await fetch("/api/linkly/purchase", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      // Keep inflight when result is unknown (504) so startup recovery can finish.
      if (!data.resultUnknown && response.status !== 504) {
        await clearLinklyInflightSession();
      }
      return {
        success: false,
        error: data.error || data.message || "Linkly purchase failed",
        status: response.status,
        sessionId: data.sessionId || sessionId,
        resultUnknown: Boolean(data.resultUnknown) || response.status === 504,
      };
    }

    await clearLinklyInflightSession();
    return {
      success: true,
      transaction: data.transaction ?? null,
      message: data.message,
      debug: data.debug ?? null,
    };
  } catch (error) {
    console.error("purchaseLinkly error:", error);
    // Network drop mid-txn — keep inflight for recovery.
    return {
      success: false,
      error: error.message || "Failed to run Linkly purchase",
      sessionId,
      resultUnknown: true,
    };
  }
}

/**
 * Linkly Cloud refund (TxnType R). RFN optional — unmatched by default.
 * Uses OM `/api/linkly/refund` Route Handler (same long-wait rationale as purchase).
 */
export async function refundLinkly(payload) {
  const amountCents = Math.round(Number(payload?.amountCents));
  const rfn = String(payload?.rfn ?? "").trim();

  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return {
      success: false,
      error: "Enter a refund amount greater than zero",
    };
  }

  const {
    beginLinklyInflightSession,
    clearLinklyInflightSession,
    createLinklyClientSessionId,
  } = await import("@/lib/linkly/inflightSession");

  const sessionId =
    String(payload?.sessionId ?? "").trim() || createLinklyClientSessionId();

  const body = { amountCents, sessionId };
  if (rfn) body.rfn = rfn;
  if (payload?.txnRef) {
    body.txnRef = String(payload.txnRef).trim().slice(0, 16);
  }

  await beginLinklyInflightSession({
    sessionId,
    kind: "refund",
    amountCents,
  });

  try {
    const response = await fetch("/api/linkly/refund", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (!data.resultUnknown && response.status !== 504) {
        await clearLinklyInflightSession();
      }
      return {
        success: false,
        error: data.error || data.message || "Linkly refund failed",
        status: response.status,
        sessionId: data.sessionId || sessionId,
        resultUnknown: Boolean(data.resultUnknown) || response.status === 504,
      };
    }

    await clearLinklyInflightSession();
    return {
      success: true,
      transaction: data.transaction ?? null,
      message: data.message,
      debug: data.debug ?? null,
    };
  } catch (error) {
    console.error("refundLinkly error:", error);
    return {
      success: false,
      error: error.message || "Failed to run Linkly refund",
      sessionId,
      resultUnknown: true,
    };
  }
}

/**
 * Query / recover a Linkly Cloud transaction by sessionId (or recoverLast).
 *
 * @param {{ sessionId?: string, recoverLast?: boolean, wait?: boolean }} payload
 */
export async function queryLinklyTransactionStatus(payload = {}) {
  const body = {
    wait: Boolean(payload?.wait),
    recoverLast: Boolean(payload?.recoverLast),
  };
  if (payload?.sessionId) {
    body.sessionId = String(payload.sessionId).trim();
  }

  try {
    const response = await fetch("/api/linkly/transaction-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        success: false,
        error: data.error || data.message || "Linkly status query failed",
        status: response.status,
        sessionId: data.sessionId ?? body.sessionId ?? null,
      };
    }

    const definitive =
      data.status === "complete" || data.status === "not_found";
    if (definitive) {
      const { clearLinklyInflightSession } = await import(
        "@/lib/linkly/inflightSession"
      );
      await clearLinklyInflightSession();
    }

    return {
      success: true,
      sessionId: data.sessionId ?? null,
      status: data.status,
      httpStatus: data.httpStatus,
      recovered: Boolean(data.recovered),
      message: data.message,
      transaction: data.transaction ?? null,
      storeSessions: data.storeSessions ?? null,
    };
  } catch (error) {
    console.error("queryLinklyTransactionStatus error:", error);
    return {
      success: false,
      error: error.message || "Failed to query Linkly transaction status",
    };
  }
}

export async function updateMenuItemSoldOut(
  menuItemId,
  soldOut,
  restockTomorrow,
) {
  return await updateMenuItemSoldOutAction(
    menuItemId,
    soldOut,
    restockTomorrow,
  );
}

export async function updateModifierOptionAvailability(
  sourceType,
  groupKey,
  optionId,
  available,
  restockTomorrow,
) {
  return await updateModifierOptionAvailabilityAction(
    sourceType,
    groupKey,
    optionId,
    available,
    restockTomorrow,
  );
}

/** Staff: send order receipt to a customer email (same template as Stripe confirmation). */
export async function sendOrderReceiptEmail(orderId, customerEmail) {
  return await sendOrderReceiptEmailAction(orderId, customerEmail);
}

/** Staff: issue a full or partial refund for a paid order. */
export async function refundOrder(refundData) {
  return await refundOrderAction(refundData);
}

/** Staff: send refund confirmation email to a customer. */
export async function sendRefundConfirmationEmail(orderId, customerEmail) {
  return await sendRefundConfirmationEmailAction(orderId, customerEmail);
}

/**
 * Updates an order's payment status
 * @param {string} orderId - The order ID
 * @param {string} paymentStatus - The new payment status
 * @returns {Promise<Object>} The updated order
 */
export async function updateOrderPaymentStatus(
  orderId,
  paymentStatus,
  paymentMethod = null,
) {
  return await updateOrderPaymentStatusAction(
    orderId,
    paymentStatus,
    paymentMethod,
  );
}

/**
 * Mark dine-in counter order as pay-later (pilot stores only).
 * @param {string} orderId
 * @param {boolean} payLaterAtCounterEnabled — from menuConfig.allowPayLaterAtCounter
 */
export async function markOrderPayLater(orderId, payLaterAtCounterEnabled) {
  return await markOrderPayLaterAction(orderId, payLaterAtCounterEnabled);
}

export async function fetchGetMenuByOwnerEmail(ownerEmail) {
  return await fetchGetMenuByOwnerEmailAction(ownerEmail);
}

export async function fetchSoldOutAvailability() {
  return await fetchSoldOutAvailabilityAction();
}

/**
 * Creates print jobs for an order when prepare button is clicked
 * @param {Object} order - The order object
 * @param {string} menuLink - The menu link
 * @param {string} ownerEmail - The owner email
 * @param {string} storeId - The store ID (menu ID)
 * @param {Array} printers - Optional array of printers (to avoid duplicate API calls)
 * @returns {Promise<Object>} Result of print job creation
 */
export async function createPrintJobsForOrder(
  order,
  menuLink,
  ownerEmail,
  storeId,
  printers = null,
) {
  return await createPrintJobsForOrderAction(
    order,
    menuLink,
    ownerEmail,
    storeId,
    printers,
  );
}

export async function deletePrinter(printerId) {
  return await deletePrinterAction(printerId);
}

export async function addPrinter(printerData) {
  return await addPrinterAction(printerData);
}

export async function updatePrinter(printerId, printerData) {
  return await updatePrinterAction(printerId, printerData);
}

/**
 * Local Mode printers cache (isTesting + native only).
 *
 * Testing + native always writes SQLite after a network fetch.
 * Memory → SQLite without a fetch only when isOffline (cache-first).
 * Normal mode always hits the server, then saves the snapshot for later.
 * Pass force:true after catalog sync or printer CRUD.
 *
 * printersSnapshot is dynamic-imported so SSR (layout → fetchApi) never loads
 * the Capacitor SQLite plugin on the server.
 */
async function getPrintersWithLocalCache({ force = false } = {}) {
  if (!isLocalCatalogCacheEnabled()) {
    return await fetchPrintersAction();
  }

  const {
    getMemoryPrinters,
    setMemoryPrinters,
    savePrintersSnapshot,
    readPrintersSnapshot,
  } = await import("@/lib/localDb/printersSnapshot");

  if (!force && isLocalCatalogCacheFirst()) {
    const memory = getMemoryPrinters();
    if (memory) return memory;

    const disk = await readPrintersSnapshot();
    if (disk?.payload) {
      setMemoryPrinters(disk.payload);
      return disk.payload;
    }
  }

  const data = await fetchPrintersAction();
  const normalized = {
    printers: Array.isArray(data?.printers) ? data.printers : [],
  };
  setMemoryPrinters(normalized);
  await savePrintersSnapshot(normalized);
  return normalized;
}

/**
 * Force network printers fetch and rewrite memory + SQLite.
 * Use after add/update/delete on Printer Management, and catalog sync.
 */
export async function refreshPrintersCache() {
  return await getPrintersWithLocalCache({ force: true });
}

/**
 * Checks if printers are available for a specific order type.
 * Uses the same local printers cache as fetchPrinters when isTesting.
 * Filtering stays client-side so we do not bypass the cache via the server action.
 *
 * @param {string} orderType - "takeaway" or "dinein"
 * @returns {Promise<Object>} availability status and matching printers
 */
export async function checkPrinterAvailability(orderType) {
  // Gate off: keep the original server action path.
  if (!isLocalCatalogCacheEnabled()) {
    return await checkPrinterAvailabilityAction(orderType);
  }

  try {
    const printersData = await getPrintersWithLocalCache({
      force: !isLocalCatalogCacheFirst(),
    });
    const printers = printersData.printers || [];

    if (printers.length === 0) {
      return {
        available: false,
        count: 0,
        message: "No printers configured for this store",
      };
    }

    const applicablePrinters = printers.filter((printer) => {
      if (orderType === "takeaway") return printer.forTakeaway === true;
      if (orderType === "dinein") return printer.forDineIn === true;
      return false;
    });

    if (applicablePrinters.length === 0) {
      return {
        available: false,
        count: 0,
        message: `No printers configured for ${orderType} orders`,
      };
    }

    return {
      available: true,
      count: applicablePrinters.length,
      message: `${applicablePrinters.length} printer(s) available for ${orderType} orders`,
      printers: applicablePrinters,
    };
  } catch (error) {
    console.error("checkPrinterAvailability (local cache):", error);
    return {
      available: false,
      count: 0,
      message: "Error checking printer availability",
    };
  }
}

export async function logPrintError(payload) {
  return await logPrintErrorAction(payload);
}

export async function fetchPrinters() {
  return await getPrintersWithLocalCache({ force: false });
}

/** POS: load unpaid tickets for resume. */
export async function fetchPosResumeOrders(orderIds) {
  return await fetchPosResumeOrdersAction(orderIds);
}

/** POS: unpaid tickets (dine-in merged by table). */
export async function fetchPosHeldOrders() {
  return await fetchPosHeldOrdersAction();
}

/** POS: record that a BILL was printed for table map status. */
export async function markPosBillPrinted(orderIds) {
  return await markPosBillPrintedAction(orderIds);
}

/** POS: create a new kitchen fire (one order per Send). */
export async function sendPosOrder(payload) {
  return await sendPosOrderAction(payload);
}

/** POS: union seat names onto an open unpaid check. */
export async function mergePosTables(payload) {
  return await mergePosTablesAction(payload);
}

/** POS: move unpaid check / empty manual-open round to another seat. */
export async function transferPosTable(payload) {
  return await transferPosTableAction(payload);
}

/** POS: dissolve multi-seat association; keep check on keepTable. */
export async function unmergePosTables(payload) {
  return await unmergePosTablesAction(payload);
}

/** POS: open table sittings and how long they have been open. */
export async function fetchManualOpenTables() {
  return await fetchManualOpenTablesAction();
}

/** POS: mark a table occupied before any order. */
export async function openManualTable(table) {
  return await openManualTableAction(table);
}

/** POS: close an open table sitting from the table map. */
export async function closeManualTable(table) {
  return await closeManualTableAction(table);
}

/** POS: pay a table's timed service (e.g. pool table) with its unpaid tickets. */
export async function payTableTimedService(payload) {
  return await payTableTimedServiceAction(payload);
}

/** POS: pay all tickets in a table check. */
export async function completePosSaleBatch(payload) {
  return await completePosSaleBatchAction(payload);
}

/** POS: apply or clear a check-level discount. */
export async function applyPosCheckDiscount(payload) {
  return await applyPosCheckDiscountAction(payload);
}

/** POS: finalise a single POS sale with cash/card tender. */
export async function completePosSale(orderId, payload) {
  return await completePosSaleAction(orderId, payload);
}

/** POS: batch kitchen status for tickets on a Held check. */
export async function updatePosHeldCheckStatus(payload) {
  return await updatePosHeldCheckStatusAction(payload);
}

/** POS: void a sent line on an unpaid ticket. */
export async function cancelPosOrderItem(payload) {
  return await cancelPosOrderItemAction(payload);
}

/** POS: edit unpaid pay-at-counter QR items before kitchen. */
export async function editCounterQrOrderItem(payload) {
  return await editCounterQrOrderItemAction(payload);
}

/** POS register: current open session or null. */
export async function fetchPosRegisterSession() {
  return await fetchPosRegisterSessionAction();
}

/** POS register: open with opening float. */
export async function openPosRegisterSession(payload) {
  return await openPosRegisterSessionAction(payload);
}

/** POS register: cash pay-in / pay-out. */
export async function addPosRegisterMovement(payload) {
  return await addPosRegisterMovementAction(payload);
}

/** POS register: finalise denomination counts. */
export async function finalisePosRegisterSession(payload) {
  return await finalisePosRegisterSessionAction(payload);
}

/** POS register: close after finalise. */
export async function closePosRegisterSession(payload) {
  return await closePosRegisterSessionAction(payload);
}

/** POS register: live expected cash preview (no mutate). */
export async function fetchPosRegisterClosingPreview() {
  return await fetchPosRegisterClosingPreviewAction();
}

/** POS register: secondTest auto-finalise + close. */
export async function closePosRegisterSessionSecondTest(payload) {
  return await closePosRegisterSessionSecondTestAction(payload);
}

export async function fetchBookings(query) {
  return fetchBookingsAction(query);
}

export async function assignBookingTables(bookingId, tables) {
  return assignBookingTablesAction(bookingId, tables);
}
