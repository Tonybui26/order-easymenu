/**
 * Thin wrappers around the CustomerDisplay Capacitor plugin (Android dual-screen POS).
 * Opens a WebView Presentation on the secondary display; cart updates are pushed from POS.
 */

import { CustomerDisplay } from "customer-display";
import { isAndroid, isNativeApp } from "@/lib/helper/platformDetection";
import { getCustomerDisplayName } from "@/lib/helper/printNameAlias";

export function canUseCustomerDisplay() {
  return isNativeApp() && isAndroid();
}

/**
 * After Capacitor shell → remote URL navigation, the bridge can appear a moment late.
 * Poll briefly so customer display still opens.
 */
export function waitForCustomerDisplayBridge(timeoutMs = 8000) {
  if (canUseCustomerDisplay()) return Promise.resolve(true);

  return new Promise((resolve) => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (canUseCustomerDisplay()) {
        window.clearInterval(timer);
        resolve(true);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        window.clearInterval(timer);
        resolve(false);
      }
    }, 200);
  });
}

export async function isCustomerDisplayAvailable() {
  if (!canUseCustomerDisplay()) return false;
  try {
    const result = await CustomerDisplay.isAvailable();
    return Boolean(result?.available);
  } catch {
    return false;
  }
}

function getCustomerDisplayPageUrl() {
  if (typeof window === "undefined") return "";
  return `${window.location.origin}/customer-display`;
}

const CUSTOMER_DISPLAY_PREVIEW_CHANNEL = "easymenu-customer-display";
const CUSTOMER_DISPLAY_PREVIEW_STORAGE_KEY = "easymenu-customer-display-cart";
const IDLE_CUSTOMER_DISPLAY_CART = { mode: "idle", lines: [] };

let previewChannel = null;
let lastPreviewCart = IDLE_CUSTOMER_DISPLAY_CART;
let previewResponderStarted = false;

function canUseCustomerDisplayPreview() {
  return typeof window !== "undefined" && !canUseCustomerDisplay();
}

function normalizeCustomerDisplayCart(payload) {
  if (!payload || typeof payload !== "object") {
    return IDLE_CUSTOMER_DISPLAY_CART;
  }
  return payload;
}

function readStoredCustomerDisplayCart() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CUSTOMER_DISPLAY_PREVIEW_STORAGE_KEY);
    if (!raw) return null;
    return normalizeCustomerDisplayCart(JSON.parse(raw));
  } catch {
    return null;
  }
}

function getPreviewChannel() {
  if (!canUseCustomerDisplayPreview()) return null;
  if (typeof BroadcastChannel === "undefined") return null;
  if (!previewChannel) {
    previewChannel = new BroadcastChannel(CUSTOMER_DISPLAY_PREVIEW_CHANNEL);
  }
  return previewChannel;
}

function startCustomerDisplayPreviewResponder() {
  if (previewResponderStarted || !canUseCustomerDisplayPreview()) return;
  previewResponderStarted = true;

  const stored = readStoredCustomerDisplayCart();
  if (stored) lastPreviewCart = stored;

  const channel = getPreviewChannel();
  if (!channel) return;

  channel.addEventListener("message", (event) => {
    if (event?.data?.type !== "request") return;
    channel.postMessage({ type: "cart", payload: lastPreviewCart });
  });
}

/**
 * Laptop / browser preview: mirror the rear-display cart to another tab.
 * Native Android keeps using the Capacitor Presentation plugin.
 * @param {import('customer-display/src/definitions').CustomerDisplayCartPayload} payload
 */
export function publishCustomerDisplayCartPreview(payload) {
  if (!canUseCustomerDisplayPreview()) return;

  const snapshot = normalizeCustomerDisplayCart(payload);
  lastPreviewCart = snapshot;
  startCustomerDisplayPreviewResponder();

  try {
    window.localStorage.setItem(
      CUSTOMER_DISPLAY_PREVIEW_STORAGE_KEY,
      JSON.stringify(snapshot),
    );
  } catch {
    // ignore quota / private mode
  }

  try {
    getPreviewChannel()?.postMessage({ type: "cart", payload: snapshot });
  } catch {
    // ignore
  }
}

/**
 * Subscribe a /customer-display tab to laptop preview cart updates.
 * Native rear WebView still uses CustomEvent injection from the plugin.
 * @param {(payload: object) => void} onCart
 * @returns {() => void}
 */
export function subscribeCustomerDisplayCartPreview(onCart) {
  if (typeof window === "undefined" || typeof onCart !== "function") {
    return () => {};
  }

  const apply = (payload) => {
    onCart(normalizeCustomerDisplayCart(payload));
  };

  const stored = readStoredCustomerDisplayCart();
  if (stored) apply(stored);

  function onChannelMessage(event) {
    if (event?.data?.type !== "cart") return;
    apply(event.data.payload);
  }

  function onStorage(event) {
    if (event.key !== CUSTOMER_DISPLAY_PREVIEW_STORAGE_KEY) return;
    if (!event.newValue) {
      apply(IDLE_CUSTOMER_DISPLAY_CART);
      return;
    }
    try {
      apply(JSON.parse(event.newValue));
    } catch {
      apply(IDLE_CUSTOMER_DISPLAY_CART);
    }
  }

  let channel = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(CUSTOMER_DISPLAY_PREVIEW_CHANNEL);
      channel.addEventListener("message", onChannelMessage);
      channel.postMessage({ type: "request" });
    }
  } catch {
    channel = null;
  }

  window.addEventListener("storage", onStorage);

  return () => {
    window.removeEventListener("storage", onStorage);
    if (!channel) return;
    channel.removeEventListener("message", onChannelMessage);
    channel.close();
  };
}

/**
 * @param {{ forceReload?: boolean }} [options]
 */
export async function openCustomerDisplay(options = {}) {
  const bridgeReady = await waitForCustomerDisplayBridge();
  if (!bridgeReady) return;

  // Retry a few times — secondary display / plugin can lag after shell redirect.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const available = await isCustomerDisplayAvailable();
      if (!available) {
        await new Promise((r) => window.setTimeout(r, 300));
        continue;
      }
      const url = getCustomerDisplayPageUrl();
      if (!url) return;
      await CustomerDisplay.open({
        url,
        forceReload: Boolean(options.forceReload) || attempt > 0,
      });
      return;
    } catch {
      await new Promise((r) => window.setTimeout(r, 300));
    }
  }
}

export async function closeCustomerDisplay() {
  if (!canUseCustomerDisplay()) return;
  try {
    await CustomerDisplay.close();
  } catch {
    // ignore
  }
}

/**
 * Push a cart snapshot to the rear display.
 * Native Android uses the Presentation plugin. Browser tabs use the laptop preview channel.
 * @param {import('customer-display/src/definitions').CustomerDisplayCartPayload} payload
 */
export async function updateCustomerDisplayCart(payload) {
  const snapshot = payload || IDLE_CUSTOMER_DISPLAY_CART;
  publishCustomerDisplayCartPreview(snapshot);
  if (!canUseCustomerDisplay()) return;
  try {
    await CustomerDisplay.updateCart(snapshot);
  } catch {
    // ignore
  }
}

function formatOptionMoney(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

function formatOptionLabel(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return getCustomerDisplayName(entry);
  const optionName = getCustomerDisplayName(
    entry.optionName || entry.name || entry.title || entry.label || "",
  );
  if (!optionName) return "";
  const price = Number(entry.priceModifier || 0);
  if (price > 0) return `${optionName} (+${formatOptionMoney(price)})`;
  if (price < 0) return `${optionName} (${formatOptionMoney(price)})`;
  return optionName;
}

function normalizeCustomerDisplaySurcharges(surcharges = []) {
  return (surcharges || [])
    .map((entry) => ({
      label: String(
        entry?.description || entry?.label || entry?.type || "Surcharge",
      ).trim(),
      amount: Number(entry?.amount || 0),
    }))
    .filter((entry) => entry.label && entry.amount > 0);
}

function trimCustomerDisplayText(value) {
  return String(value || "").trim();
}

/**
 * Build a rear-display snapshot from POS cart state.
 * @param {object} params
 * @param {Array} params.cartLines
 * @param {(line: object) => boolean} params.isPayableLine
 * @param {number} params.subtotal
 * @param {number} [params.discountAmount]
 * @param {string} [params.discountType]
 * @param {number} [params.discountPercent]
 * @param {number} params.total
 * @param {string} [params.tableNumber]
 * @param {string} [params.customerName]
 * @param {string} [params.orderType]
 * @param {string} [params.headerKind]
 * @param {string} [params.headerValue]
 * @param {string} [params.headerType]
 * @param {Array} [params.surcharges]
 * @param {number} [params.surchargeAmount]
 * @param {boolean} [params.allowEmptyCart] Show the order screen for a selected table with no items yet.
 */
export function buildCustomerDisplayCartSnapshot({
  cartLines = [],
  isPayableLine = () => true,
  subtotal = 0,
  discountAmount = 0,
  discountType = "",
  discountPercent = null,
  total = 0,
  tableNumber = "",
  customerName = "",
  orderType = "",
  headerKind = "",
  headerValue = "",
  headerType = "",
  surcharges = [],
  surchargeAmount = 0,
  allowEmptyCart = false,
}) {
  const lines = (cartLines || [])
    .filter((line) => isPayableLine(line))
    .map((line) => {
      const quantity = Number(line.quantity || 1);
      const unitPrice = Number(line.price || 0);
      const variants = (line.selectedVariants || [])
        .map(formatOptionLabel)
        .filter(Boolean);
      const modifiers = (line.selectedModifiers || [])
        .map(formatOptionLabel)
        .filter(Boolean);
      return {
        id: String(line.lineId || line.id || ""),
        name: getCustomerDisplayName(line.title || line.name || "Item"),
        quantity,
        unitPrice,
        lineTotal: unitPrice * quantity,
        options: [...variants, ...modifiers],
      };
    });

  if (lines.length === 0 && !allowEmptyCart) {
    return { mode: "idle", lines: [] };
  }

  const surchargeLines = normalizeCustomerDisplaySurcharges(surcharges);
  const surchargeTotal = Number(surchargeAmount || 0);

  return {
    mode: "cart",
    lines,
    subtotal: Number(subtotal || 0),
    discountAmount: Number(discountAmount || 0),
    discountType: trimCustomerDisplayText(discountType),
    discountPercent:
      discountPercent == null || discountPercent === ""
        ? null
        : Number(discountPercent),
    surchargeAmount: surchargeTotal > 0 ? surchargeTotal : 0,
    surcharges: surchargeLines,
    total: Number(total || 0),
    tableNumber: trimCustomerDisplayText(tableNumber),
    customerName: trimCustomerDisplayText(customerName),
    orderType: trimCustomerDisplayText(orderType),
    headerKind: trimCustomerDisplayText(headerKind),
    headerValue: trimCustomerDisplayText(headerValue),
    headerType: trimCustomerDisplayText(headerType),
  };
}
