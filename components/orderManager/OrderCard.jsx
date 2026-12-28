import { useState, useEffect, useRef } from "react";
import { formatDistanceToNow } from "date-fns";
import { AnimatePresence, motion } from "framer-motion";
import {
  Clock,
  Check,
  X,
  ChefHat,
  Bell,
  User,
  Phone,
  Mail,
  MapPin,
  Package,
  CreditCard,
  AlertTriangle,
  Banknote,
  Eye,
  EyeOff,
  Users,
  ChevronDown,
  Undo2,
  StickyNote,
} from "lucide-react";
import toast from "react-hot-toast";
import { sendOrderReceiptEmail } from "@/lib/api/fetchApi";
import {
  formatPickupTimeShort,
  formatScheduledExpectedLabel,
  isScheduledFulfillmentInGrace,
  isScheduledFulfillmentOverdue,
} from "@/lib/helper/pickupTimeDisplay";
import { ModifierChoicesGrouped } from "@/lib/utils/modifierDisplay";
import { getCustomerDisplayName } from "@/lib/helper/printNameAlias";
import { cn } from "@/lib/helper";
import { isOrderPaidForFulfillment } from "@/lib/helper/orderPaymentStatus";
import { isBuzzerTakeawayHeldOrder } from "@/lib/pos/posHeldOrder";
import { useMenuContext } from "@/components/context/MenuContext";
import { useGlobalAppContext } from "@/components/context/GlobalAppContext";
import { buildKdsView, isItemVisibleOnKds } from "@/lib/helper/kdsVisibleItems";
import OrderCardMoreInfo from "./OrderCardMoreInfo";
import RefundModal from "./RefundModal";
import SendRefundConfirmationModal from "./SendRefundConfirmationModal";

function getOrderTableNumber(table) {
  const value = String(table ?? "").trim();
  if (!value) return null;
  const normalized = value.toLowerCase();
  if (normalized === "takeaway" || normalized === "pickup") return null;
  return value;
}

/**
 * Source badge for POS-enabled stores.
 * POS = counter POS ticket; QR = table QR scan; WEB = storefront pickup/delivery without table.
 */
function getOrderSourceBadge(order) {
  const source = String(order?.source || "qr").trim();
  if (source === "pos") {
    return {
      label: "POS",
      className: "bg-indigo-100 text-indigo-800",
    };
  }

  const table = getOrderTableNumber(order?.table);
  if (table) {
    return {
      label: "QR",
      className: "bg-violet-100 text-violet-800",
    };
  }

  return {
    label: "WEB",
    className: "bg-sky-100 text-sky-800",
  };
}

/** Elapsed prepare time as H:MM:SS or M:SS with leading zeros on minutes/seconds. */
function formatPrepareDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) return `${hours}:${mm}:${ss}`;
  return `${mm}:${ss}`;
}

const ORDER_CARD_SLIDE_TRANSITION = {
  type: "spring",
  damping: 28,
  stiffness: 320,
};

function OrderCardFooterTrigger({ title, isOpen, onClick, className = "" }) {
  return (
    <div className={className}>
      <div className="px-4 py-1">
        <button
          type="button"
          onClick={onClick}
          aria-expanded={isOpen}
          aria-label={isOpen ? `Close ${title.toLowerCase()}` : title}
          className={cn(
            "flex w-full items-center justify-between py-2.5 text-left text-sm font-medium transition-colors",
            isOpen
              ? "text-gray-900 hover:text-gray-950"
              : "text-gray-700 hover:text-gray-800",
          )}
        >
          <span
            className={cn(
              "inline-flex items-center gap-2",
              isOpen && "font-semibold",
            )}
          >
            {isOpen ? (
              <>
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-gray-900 text-white">
                  <X className="h-3 w-3" strokeWidth={2.5} aria-hidden />
                </span>
                Close
              </>
            ) : (
              title
            )}
          </span>
          {!isOpen ? (
            <motion.span
              animate={{ rotate: 0 }}
              transition={{ duration: 0.2, ease: "easeInOut" }}
              className="inline-flex shrink-0"
              aria-hidden
            >
              <ChevronDown className="h-4 w-4 text-gray-500" />
            </motion.span>
          ) : null}
        </button>
      </div>
    </div>
  );
}

function orderSlideActionButtonClass(colorClass, disabled = false) {
  return cn(
    "flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold uppercase tracking-wide transition-colors",
    colorClass,
    disabled && "cursor-not-allowed opacity-50",
  );
}

export default function OrderCard({
  order,
  onPrepare,
  onAccept,
  onReady,
  onDeliver,
  onCancel,
  onMarkAsPaid,
  onRefundSuccess,
  showMarkAsPaid = false,
  payLaterEnabled = false,
  viewMode,
  completedItems = [],
  onToggleItemCompletion,
  onRecallKdsItem,
  onRecallKdsTicket,
  isProcessing = false,
  onPrint,
}) {
  const { menuConfig, itemGroups } = useMenuContext();
  const { kitchenDisplayEnabled, kdsVisibleGroupIds } = useGlobalAppContext();
  const kdsView = kitchenDisplayEnabled
    ? buildKdsView(itemGroups, kdsVisibleGroupIds)
    : null;
  const posEnabled = Boolean(menuConfig?.posEnabled);
  const sourceBadge = posEnabled ? getOrderSourceBadge(order) : null;

  const [showCustomerInfo, setShowCustomerInfo] = useState(false);

  const [moreInfoOpen, setMoreInfoOpen] = useState(false);
  const [moreActionsOpen, setMoreActionsOpen] = useState(false);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [receiptEmailInput, setReceiptEmailInput] = useState("");
  const [receiptSending, setReceiptSending] = useState(false);
  const [refundModalOpen, setRefundModalOpen] = useState(false);
  const [refundConfirmationModalOpen, setRefundConfirmationModalOpen] =
    useState(false);

  const slidePanelOpen = moreInfoOpen || moreActionsOpen;

  function toggleMoreInfo() {
    setMoreActionsOpen(false);
    setMoreInfoOpen((open) => !open);
  }

  function toggleMoreActions() {
    setMoreInfoOpen(false);
    setMoreActionsOpen((open) => !open);
  }

  const isFulfillmentTimelineView = [
    "scheduled",
    "preparing",
    "ready",
    "kdsCompleted",
  ].includes(viewMode);
  const [fulfillmentNow, setFulfillmentNow] = useState(() => Date.now());
  const [prepareNow, setPrepareNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isFulfillmentTimelineView) return undefined;
    const id = setInterval(() => setFulfillmentNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, [isFulfillmentTimelineView]);

  useEffect(() => {
    if (viewMode !== "preparing") return undefined;
    const id = setInterval(() => setPrepareNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [viewMode]);

  // Format the time since order was created
  const timeAgo = formatDistanceToNow(new Date(order.createdAt), {
    addSuffix: true,
  });
  const orderPlacedTime = new Date(order.createdAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

  const prepareMs = order.createdAt
    ? prepareNow - new Date(order.createdAt).getTime()
    : 0;
  const prepareLabel = formatPrepareDuration(
    Number.isFinite(prepareMs) ? prepareMs : 0,
  );
  const isLongPrepare = prepareMs >= 15 * 60 * 1000;

  /**
   * Canonical type is `order.orderType` (newer orders).
   * Fallback to legacy inference from `table` for older records.
   */
  const canonicalOrderType = String(order?.orderType ?? "").trim();

  const isDelivery = canonicalOrderType === "delivery";
  const isDineIn =
    canonicalOrderType === "dine-in" ||
    (!canonicalOrderType &&
      order.table &&
      order.table !== "takeaway" &&
      String(order.table).toLowerCase() !== "pickup");
  const isPickUp =
    canonicalOrderType === "pick-up" ||
    (!canonicalOrderType && !isDineIn && !isDelivery);

  const isTableOrder = isDineIn;
  const pickUpTable = getOrderTableNumber(order.table);
  const dineInTable = isTableOrder ? getOrderTableNumber(order.table) : null;
  const pickupTitle = kitchenDisplayEnabled ? "Takeaway" : "Pick-up";
  const isBuzzerStart =
    String(order?.source || "").trim() === "pos" &&
    isBuzzerTakeawayHeldOrder(order);
  const kdsBuzzerNumber = isBuzzerStart
    ? pickUpTable
    : String(order?.buzzerNumber || "").trim() || null;
  const kdsSourceBadge =
    kdsBuzzerNumber && sourceBadge
      ? { label: "Buzzer", className: "bg-[#ec7439] text-white" }
      : sourceBadge;
  // No map seat (Takeaway-start → dine-in): title is "Dine-in", not "Table …".
  const kdsTitle =
    isTableOrder && !dineInTable
      ? "Dine-in"
      : isBuzzerStart && isTableOrder
        ? "Dine-in"
        : isPickUp && pickUpTable
          ? pickupTitle
          : null;
  const kdsSubtitle = kdsBuzzerNumber
    ? `Buzzer ${kdsBuzzerNumber}`
    : isPickUp && pickUpTable
      ? `Table ${pickUpTable}`
      : null;
  const orderTitle = isTableOrder
    ? dineInTable
      ? `Table ${dineInTable}`
      : "Dine-in"
    : isDelivery
      ? "Delivery"
      : pickUpTable
        ? `${pickupTitle} (table ${pickUpTable})`
        : pickupTitle;

  // Check payment status
  const isPaid = order.paymentStatus === "paid";
  const isPending = order.paymentStatus === "pending";
  const isFailed = order.paymentStatus === "failed";

  // Helper function to check if payment method is a counter payment
  const isCounterPayment = (paymentMethod) => {
    return (
      paymentMethod === "cash" ||
      paymentMethod === "counter-cash" ||
      paymentMethod === "counter-card"
    );
  };

  const toggleItemCompletion = (itemIndex) => {
    onToggleItemCompletion(order._id, itemIndex);
  };

  const isItemCompleted = (itemIndex) => completedItems.includes(itemIndex);
  const visibleItemEntries = (order.items || [])
    .map((item, index) => ({ item, index }))
    .filter(({ item }) =>
      kitchenDisplayEnabled ? isItemVisibleOnKds(item, kdsView) : true,
    );
  const visibleCompletedCount = visibleItemEntries.filter(({ index }) =>
    completedItems.includes(index),
  ).length;
  const visibleItemCount = visibleItemEntries.length;

  // Determine which action buttons to show based on current status and order type
  const isCounterOrder = isCounterPayment(order.paymentMethod);
  const isCounterPending = isCounterOrder && order.status === "pending";
  const isCounterConfirmed =
    isCounterOrder &&
    order.status === "confirmed" &&
    order.paymentStatus === "pending";

  const isPreorder = Boolean(order.isPreorder);

  const showFulfillmentExpectedLabel =
    !isTableOrder &&
    ["scheduled", "preparing", "ready", "kdsCompleted"].includes(viewMode);

  const fulfillmentNowDate = new Date(fulfillmentNow);

  const scheduledExpectedLabel = showFulfillmentExpectedLabel
    ? formatScheduledExpectedLabel(order, {
        isDelivery,
        now: fulfillmentNowDate,
      })
    : null;

  const isScheduledOverdue =
    Boolean(scheduledExpectedLabel) &&
    isScheduledFulfillmentOverdue(order, { now: fulfillmentNowDate });

  const isScheduledInGrace =
    Boolean(scheduledExpectedLabel) &&
    isScheduledFulfillmentInGrace(order, { now: fulfillmentNowDate });

  // ===== COMPREHENSIVE BUTTON LOGIC =====

  // 1. CONFIRM BUTTON (Legacy - not used for counter orders)
  const showConfirmButton = false;

  // 2. ACCEPT BUTTON (pre-order flow: confirmed -> accepted -> preparing)
  const showAcceptButton = (() => {
    if (!isPreorder) return false;
    if (!isOrderPaidForFulfillment(order.paymentStatus)) return false;
    if (order.status !== "confirmed") return false;
    return true;
  })();

  // 3. PREPARE BUTTON
  const showPrepareButton = (() => {
    // Never show prepare button for completed/cancelled orders
    if (["ready", "delivered", "cancelled"].includes(order.status)) {
      return false;
    }

    // For non-counter orders (online payments)
    if (!isCounterOrder) {
      if (isPreorder) return order.status === "accepted";
      return order.status === "confirmed"; // Only when confirmed
    }

    // For counter orders (dine-in)
    if (isCounterOrder) {
      // Must be paid (or pay-later when store allows) AND in a state where preparation can start
      if (
        !isOrderPaidForFulfillment(order.paymentStatus) &&
        !(payLaterEnabled && order.isPayLater)
      ) {
        return false;
      }
      if (isPreorder) return order.status === "accepted";
      return ["pending", "confirmed"].includes(order.status);
    }

    return false;
  })();

  // 4. READY BUTTON
  const showReadyButton = (() => {
    // Takeaway/pickup in preparing — online or POS counter (paid at register)
    if (
      (isPickUp ||
        isDelivery ||
        order.table === "takeaway" ||
        order.table === "pickup") &&
      order.status === "preparing"
    ) {
      return true;
    }
    return false;
  })();

  // 5. DELIVER/COMPLETE BUTTON
  const showDeliverButton = (() => {
    // For online dine-in orders: show after preparing (skip ready status)
    if (!isCounterOrder && isTableOrder && order.status === "preparing") {
      return true;
    }

    // For online takeaway/pickup orders: show after ready status
    if (
      !isCounterOrder &&
      (isPickUp ||
        isDelivery ||
        order.table === "takeaway" ||
        order.table === "pickup") &&
      order.status === "ready"
    ) {
      return true;
    }

    // For counter dine-in: show after preparing (skip ready status)
    if (isCounterOrder && isTableOrder && order.status === "preparing") {
      return true;
    }

    // For counter takeaway/delivery: show after ready (same as online pickup flow)
    if (
      isCounterOrder &&
      (isPickUp || isDelivery) &&
      order.status === "ready"
    ) {
      return true;
    }

    return false;
  })();

  // Kitchen Display: last ticked line already bumps a preparing ticket.
  // Hide those buttons so staff cannot skip unticked lines.
  // The completed tab is for viewing finished takeaway tickets, so Complete stays off there.
  const hidePreparingBumpButtons =
    kitchenDisplayEnabled && order.status === "preparing";
  const isKdsPreparing = kitchenDisplayEnabled && viewMode === "preparing";
  const isKdsCompleted = kitchenDisplayEnabled && viewMode === "kdsCompleted";
  const isKdsTicket = isKdsPreparing || isKdsCompleted;
  const showOnlyRecalledLines =
    isKdsPreparing &&
    (order.status === "ready" || order.status === "delivered");
  const canRecallKdsTicket =
    isKdsCompleted &&
    (order.status === "ready" ||
      order.status === "delivered" ||
      order.status === "preparing") &&
    typeof onRecallKdsItem === "function" &&
    typeof onRecallKdsTicket === "function";
  const displayReadyButton = showReadyButton && !hidePreparingBumpButtons;
  const displayDeliverButton =
    showDeliverButton &&
    !hidePreparingBumpButtons &&
    !(isKdsCompleted && isPickUp);

  // 6. MARK AS PAID BUTTON
  const showMarkAsPaidButton = (() => {
    // Only show if explicitly enabled and order needs payment
    if (!showMarkAsPaid) return false;

    // Must be a counter payment method
    if (!isCounterPayment(order.paymentMethod)) return false;

    // Must be unpaid
    if (order.paymentStatus !== "pending") return false;

    // Pay-later: collect payment only from the Unpaid tab
    if (payLaterEnabled && order.isPayLater && viewMode !== "unpaid") {
      return false;
    }

    // Can be any status (pending, confirmed, preparing, ready) but not delivered/cancelled
    if (["delivered", "cancelled"].includes(order.status)) {
      if (
        payLaterEnabled &&
        order.isPayLater &&
        viewMode === "unpaid" &&
        order.status === "delivered"
      ) {
        return true;
      }
      return false;
    }

    return true;
  })();

  // Status styling - Apple-like subtle colors
  const getStatusStyle = (status) => {
    switch (status) {
      case "pending":
        return {
          background: "bg-orange-100",
          text: "text-orange-700",
          border: "border-orange-200",
          dot: "bg-orange-500",
        };
      case "confirmed":
        return {
          background: "bg-blue-100",
          text: "text-blue-700",
          border: "border-blue-200",
          dot: "bg-blue-500",
        };
      case "accepted":
        return {
          background: "bg-teal-100",
          text: "text-teal-800",
          border: "border-teal-200",
          dot: "bg-teal-500",
        };
      case "preparing":
        return {
          background: "bg-purple-100",
          text: "text-purple-700",
          border: "border-purple-200",
          dot: "bg-purple-500",
        };
      case "ready":
        return {
          background: "bg-green-100",
          text: "text-green-700",
          border: "border-green-200",
          dot: "bg-green-500",
        };
      case "delivered":
        return {
          background: "bg-green-100",
          text: "text-green-700",
          border: "border-green-200",
          dot: "bg-green-500",
        };
      case "cancelled":
        return {
          background: "bg-gray-100",
          text: "text-gray-700",
          border: "border-gray-200",
          dot: "bg-gray-400",
        };
      default:
        return {
          background: "bg-gray-100",
          text: "text-gray-700",
          border: "border-gray-200",
          dot: "bg-gray-400",
        };
    }
  };

  // Payment status styling
  const getPaymentStatusStyle = (paymentStatus) => {
    switch (paymentStatus) {
      case "paid":
        return {
          background: "bg-green-100",
          text: "text-green-700",
          border: "border-green-200",
          dot: "bg-green-500",
        };
      case "pending":
        return {
          background: "bg-yellow-100",
          text: "text-yellow-700",
          border: "border-yellow-200",
          dot: "bg-yellow-500",
        };
      case "failed":
        return {
          background: "bg-red-100",
          text: "text-red-700",
          border: "border-red-200",
          dot: "bg-red-500",
        };
      case "refunded":
        return {
          background: "bg-gray-100",
          text: "text-gray-700",
          border: "border-gray-200",
          dot: "bg-gray-400",
        };
      case "partially_refunded":
        return {
          background: "bg-orange-100",
          text: "text-orange-800",
          border: "border-orange-200",
          dot: "bg-orange-500",
        };
      default:
        return {
          background: "bg-gray-100",
          text: "text-gray-700",
          border: "border-gray-200",
          dot: "bg-gray-400",
        };
    }
  };

  const getStatusText = (status) => {
    switch (status) {
      case "pending":
        return "Pending";
      case "confirmed":
        return "Confirmed";
      case "accepted":
        return "Accepted";
      case "preparing":
        return "Preparing";
      case "ready":
        return "Ready";
      case "delivered":
        return "Delivered";
      case "cancelled":
        return "Cancelled";
      default:
        return "Unknown";
    }
  };

  const getPaymentStatusText = (paymentStatus) => {
    switch (paymentStatus) {
      case "paid":
        if (order.paymentMethod === "counter-cash") return "Cash Paid";
        if (order.paymentMethod === "counter-card") return "Card Paid";
        if (order.paymentMethod === "cash") return "Cash Paid"; // Legacy support
        return "Paid";
      case "pending":
        if (payLaterEnabled && order.isPayLater) return "Pay Later";
        if (isCounterPayment(order.paymentMethod)) return "Not Paid";
        return "Payment Pending";
      case "failed":
        return "Payment Failed";
      case "refunded":
        return "Refunded";
      case "partially_refunded":
        return "Partially refunded";
      default:
        return "Unknown";
    }
  };

  const showEmailReceipt =
    order.status !== "cancelled" && order.paymentStatus === "paid";
  const showIssueRefund = order.paymentStatus === "paid" && viewMode !== "new";
  const showSendRefundConfirmation =
    (order.paymentStatus === "refunded" ||
      order.paymentStatus === "partially_refunded") &&
    order.refund?.amount != null;
  const showCancelOrder = !["cancelled", "delivered"].includes(order.status);
  const showPrintOrder =
    order.status === "preparing" && typeof onPrint === "function";

  // Handle cancel with different behavior based on payment status
  const handleCancel = () => {
    if (isPending) {
      // For pending payments, cancel immediately without warning
      onCancel();
    } else {
      // For paid orders, show confirmation (this logic should be in parent component)
      onCancel();
    }
  };

  return (
    <div className="relative flex w-full flex-col self-start overflow-hidden rounded-2xl border border-gray-100 bg-white transition-all duration-200 hover:border-gray-200">
      <div className="relative shrink-0 overflow-hidden">
        <motion.div
          animate={{
            opacity: slidePanelOpen ? 0.35 : 1,
            scale: slidePanelOpen ? 0.98 : 1,
          }}
          transition={{ duration: 0.22, ease: "easeOut" }}
          className={slidePanelOpen ? "pointer-events-none" : undefined}
        >
          <div>
            {/* Header */}
            {isKdsPreparing ? (
              showOnlyRecalledLines ? (
                <div className="flex w-full shrink-0 items-center justify-center bg-neutral-200 py-1.5 text-sm font-bold text-neutral-950">
                  Recalled
                </div>
              ) : (
                <div
                  className={`flex w-full shrink-0 items-center justify-center gap-1.5 py-1.5 font-mono text-sm font-bold tabular-nums tracking-tight ${
                    isLongPrepare
                      ? "bg-amber-100 text-amber-950"
                      : "bg-neutral-200 text-neutral-950"
                  }`}
                  aria-label={`Preparing for ${prepareLabel}`}
                >
                  <span
                    className={`size-1.5 shrink-0 rounded-full ${
                      isLongPrepare
                        ? "bg-amber-500"
                        : "animate-pulse bg-emerald-500"
                    }`}
                    aria-hidden
                  />
                  {prepareLabel}
                </div>
              )
            ) : null}
            {isKdsCompleted ? (
              <div
                className={`flex w-full shrink-0 items-center justify-center py-1.5 text-sm font-bold ${
                  order.status === "delivered"
                    ? "bg-green-200 text-green-950"
                    : order.status === "ready"
                      ? "bg-amber-100 text-amber-950"
                      : order.status === "preparing"
                        ? "bg-emerald-100 text-emerald-950"
                        : "bg-red-100 text-red-950"
                }`}
              >
                {order.status === "delivered"
                  ? "Completed"
                  : order.status === "ready"
                    ? "Ready"
                    : order.status === "preparing"
                      ? "Kitchen done"
                      : "Cancelled"}
              </div>
            ) : null}
            <div
              className={
                isKdsTicket ? "shrink-0 px-3 pb-1 pt-2" : "p-4 pb-2"
              }
            >
              {/* show me a order status banner here and it only visible in order completed mode */}
              {viewMode === "completed" && (
                <div
                  className={`mb-1 inline-block rounded-md border p-2 ${
                    order.status === "delivered"
                      ? "border-green-300 bg-gradient-to-r from-green-50 to-emerald-50"
                      : order.status === "ready"
                        ? "border-amber-300 bg-gradient-to-r from-amber-50 to-yellow-50"
                        : "border-red-300 bg-gradient-to-r from-red-50 to-pink-50"
                  }`}
                >
                  <div className="flex items-center justify-center">
                    <div className="flex items-center gap-3">
                      <span
                        className={`text-sm font-semibold capitalize ${
                          order.status === "delivered"
                            ? "text-green-800"
                            : order.status === "ready"
                              ? "text-amber-800"
                              : "text-red-800"
                        }`}
                      >
                        {order.status === "delivered"
                          ? "Completed"
                          : order.status === "ready"
                            ? "Ready"
                            : "Cancelled"}
                      </span>
                    </div>
                  </div>
                </div>
              )}
              <div className="flex items-start justify-between">
                {/* Payment Status - temporarily hidden */}
                <div className="hidden">
                  <div
                    className={`inline-flex items-center gap-1.5 rounded-full border ${getPaymentStatusStyle(order.paymentStatus).border} px-2 py-1 text-xs font-semibold ${getPaymentStatusStyle(order.paymentStatus).background}`}
                  >
                    {order.paymentMethod === "counter-cash" ||
                    order.paymentMethod === "cash" ? (
                      <Banknote
                        className={`size-4 ${getPaymentStatusStyle(order.paymentStatus).text}`}
                        strokeWidth={2}
                      />
                    ) : order.paymentMethod === "counter-card" ? (
                      <CreditCard
                        className={`size-4 ${getPaymentStatusStyle(order.paymentStatus).text}`}
                        strokeWidth={2}
                      />
                    ) : (
                      <CreditCard
                        className={`size-4 ${getPaymentStatusStyle(order.paymentStatus).text}`}
                        strokeWidth={2}
                      />
                    )}
                    <span
                      className={`text-xs font-medium ${getPaymentStatusStyle(order.paymentStatus).text}`}
                    >
                      {getPaymentStatusText(order.paymentStatus)}
                    </span>
                  </div>
                </div>
              </div>
              <div
                className={
                  isKdsTicket
                    ? "flex min-w-0 items-center justify-between gap-2"
                    : "flex items-start justify-between"
                }
              >
                <div
                  className={
                    isKdsTicket
                      ? cn(
                          "flex min-w-0 shrink-0 items-center",
                          kdsBuzzerNumber ? "max-w-[80%]" : "max-w-[60%]",
                        )
                      : "flex items-center"
                  }
                >
                  {/* temp hide */}
                  <div className="hidden h-12 w-12 items-center justify-center rounded-2xl bg-gray-50">
                    {isTableOrder ? (
                      <MapPin
                        className="h-5 w-5 text-gray-600"
                        strokeWidth={1.5}
                      />
                    ) : (
                      <Package
                        className="h-5 w-5 text-gray-600"
                        strokeWidth={1.5}
                      />
                    )}
                  </div>
                  <div className={isKdsTicket ? "min-w-0 w-full" : undefined}>
                    <h3
                      className={
                        isKdsTicket
                          ? "flex min-w-0 items-center gap-2 text-lg font-bold leading-tight text-gray-800"
                          : "text-2xl font-extrabold leading-tight text-gray-800"
                      }
                    >
                      {isKdsTicket ? (
                        <span
                          className={cn(
                            "whitespace-nowrap",
                            kdsBuzzerNumber ? "shrink-0" : "truncate",
                          )}
                        >
                          {kdsTitle || orderTitle}
                        </span>
                      ) : (
                        orderTitle
                      )}
                      {isPreorder ? (
                        <span className="mb-1 ml-2 inline-block shrink-0 rounded-full bg-teal-100 px-2 py-0.5 text-xs font-semibold text-teal-800">
                          Pre-order
                        </span>
                      ) : null}
                      {isKdsTicket && kdsSourceBadge ? (
                        <span
                          className={cn(
                            "inline-block shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide",
                            kdsSourceBadge.className,
                          )}
                        >
                          {kdsSourceBadge.label}
                        </span>
                      ) : null}
                    </h3>
                    {isKdsTicket && kdsSubtitle ? (
                      <p
                        className={cn(
                          "mt-0.5 text-xs leading-none",
                          kdsBuzzerNumber
                            ? "font-bold text-gray-800"
                            : "font-semibold text-gray-500",
                        )}
                      >
                        {kdsSubtitle}
                      </p>
                    ) : null}
                    {!isKdsTicket ? (
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium text-gray-500">
                      <span>#{order._id.slice(-6).toUpperCase()}</span>
                      {sourceBadge ? (
                        <span
                          className={cn(
                            "inline-block rounded-full px-2 py-0.5 text-xs font-semibold uppercase tracking-wide",
                            sourceBadge.className,
                          )}
                        >
                          {sourceBadge.label}
                        </span>
                      ) : null}
                    </p>
                    ) : null}
                    {!(isKdsTicket && !isDelivery) ? (
                    <div className="mt-1 flex flex-col items-start gap-1">
                      {/* Pickup / delivery expected time */}
                      {!isTableOrder && !(isKdsTicket && !isDelivery) && (
                        <div className="text-xs text-gray-600">
                          {isPreorder ? (
                            <span className="mb-1 hidden rounded-full bg-teal-100 px-2 py-0.5 text-xs font-semibold text-teal-800">
                              Pre-order
                            </span>
                          ) : null}
                          <div
                            className={`flex items-center gap-1 rounded-md px-2 py-1 ${
                              isScheduledOverdue
                                ? "bg-red-100 text-red-800"
                                : isScheduledInGrace
                                  ? "bg-yellow-100 text-yellow-800"
                                  : "bg-gray-100 text-gray-600"
                            }`}
                          >
                            <Clock className="size-4" strokeWidth={2} />
                            <span className="text-xs font-semibold">
                              {kitchenDisplayEnabled && scheduledExpectedLabel
                                ? scheduledExpectedLabel.replace(
                                    /^Pickup\b/,
                                    "Takeaway",
                                  )
                                : (scheduledExpectedLabel ??
                                  `${formatPickupTimeShort(order.pickupTime)}`)}
                            </span>
                          </div>
                        </div>
                      )}
                      {/* Preparing: live elapsed timer (held-orders style). Else: placed ago. */}
                      {!isKdsTicket &&
                        !scheduledExpectedLabel &&
                        (viewMode === "preparing" ? (
                          <div
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-mono text-sm font-semibold tabular-nums tracking-tight",
                              isLongPrepare
                                ? "bg-amber-50 text-amber-800"
                                : "bg-neutral-100 text-neutral-800",
                            )}
                            aria-label={`Preparing for ${prepareLabel}`}
                          >
                            <span
                              className={cn(
                                "size-1.5 shrink-0 rounded-full",
                                isLongPrepare
                                  ? "bg-amber-500"
                                  : "animate-pulse bg-emerald-500",
                              )}
                              aria-hidden
                            />
                            {prepareLabel}
                          </div>
                        ) : (
                          <div className="inline-flex items-center justify-end text-xs text-gray-500">
                            Placed {timeAgo}
                          </div>
                        ))}
                    </div>
                    ) : null}
                    {/* Total + optional surcharge breakdown for pay-at-counter hidden temporarily */}
                    {isCounterPayment(order.paymentMethod) && (
                      <div className="hidden rounded-lg bg-gray-100 text-sm text-gray-600">
                        <p className="text-lg font-medium text-gray-800">
                          Total: ${Number(order.total ?? 0).toFixed(2)}
                        </p>
                        {Number(order.surchargeTotal ?? 0) > 0 && (
                          <p className="mt-0.5 text-xs text-gray-500">
                            Incl. surcharge $
                            {Number(order.surchargeTotal).toFixed(2)}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div
                  className={
                    isKdsTicket ? "min-w-0 flex-1 text-right" : "text-right"
                  }
                >
                  {/* Order Status - Temporary hidden - list status include: pending, confirmed, preparing, ready, delivered, cancelled */}
                  <div
                    className={`hidden items-center gap-1.5 rounded-full border ${getStatusStyle(order.status).border} px-2 py-1 text-xs font-semibold ${getStatusStyle(order.status).background}`}
                  >
                    <div
                      className={`h-2 w-2 rounded-full ${getStatusStyle(order.status).dot}`}
                    ></div>
                    <span
                      className={`text-sm font-medium ${getStatusStyle(order.status).text}`}
                    >
                      {getStatusText(order.status)}
                    </span>
                  </div>
                  {/* Customer info */}
                  {order.customerName && (
                    <div className={isKdsTicket ? "min-w-0" : "rounded-xl"}>
                      <div
                        className={
                          isKdsTicket
                            ? "min-w-0"
                            : "flex items-center justify-between"
                        }
                      >
                        <div
                          className={
                            isKdsTicket
                              ? "min-w-0"
                              : "flex min-w-0 flex-1 flex-col items-end"
                          }
                        >
                          <p
                            className={
                              isKdsTicket
                                ? "block w-full truncate text-right text-lg font-bold text-gray-800"
                                : "truncate text-2xl font-extrabold text-gray-800"
                            }
                          >
                            {order.customerName}
                          </p>
                        </div>
                      </div>

                      {/* Hidden customer info that appears when toggled */}
                      {showCustomerInfo && (
                        <div className="mt-3 space-y-2 rounded-lg bg-gray-50 p-3">
                          {order.customerPhone && (
                            <div className="flex items-center">
                              <Phone
                                className="mr-2 h-3.5 w-3.5 text-gray-500"
                                strokeWidth={1.5}
                              />
                              <p className="text-sm text-gray-700">
                                {order.customerPhone}
                              </p>
                            </div>
                          )}
                          {order.customerEmail && (
                            <div className="flex items-center">
                              <Mail
                                className="mr-2 h-3.5 w-3.5 text-gray-500"
                                strokeWidth={1.5}
                              />
                              <p className="text-sm text-gray-700">
                                {order.customerEmail}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {/* Payment Warning for Failed/Pending- hidden temporarily */}
              {(isPending || isFailed) && (
                <div
                  className={`mb-4 hidden rounded-xl border p-3 ${
                    isFailed
                      ? "border-red-200 bg-red-50"
                      : "border-yellow-200 bg-yellow-50"
                  }`}
                >
                  <div className="flex items-center space-x-2">
                    <AlertTriangle
                      className={`h-4 w-4 ${
                        isFailed ? "text-red-600" : "text-yellow-600"
                      }`}
                      strokeWidth={1.5}
                    />
                    <p
                      className={`text-sm font-medium ${
                        isFailed ? "text-red-800" : "text-yellow-800"
                      }`}
                    >
                      {isFailed
                        ? "Payment failed - Customer needs to retry payment"
                        : isCounterPayment(order.paymentMethod)
                          ? "Counter payment pending"
                          : "Payment pending - Waiting for customer payment"}
                    </p>
                  </div>
                </div>
              )}
            </div>
            {/* Actions */}
            {(showConfirmButton ||
              (showAcceptButton && typeof onAccept === "function") ||
              showPrepareButton ||
              displayReadyButton ||
              displayDeliverButton ||
              showMarkAsPaidButton) && (
            <div className="p-4 pt-0">
              <div className="flex space-x-3">
                {showConfirmButton && (
                  <button
                    onClick={onPrepare}
                    className="flex flex-1 items-center justify-center space-x-2 rounded-xl bg-blue-600 px-4 py-4 font-medium uppercase text-white transition-colors duration-200 hover:bg-blue-700"
                  >
                    <ChefHat className="h-4 w-4" strokeWidth={1.5} />
                    <span>Prepare</span>
                  </button>
                )}

                {showAcceptButton && typeof onAccept === "function" && (
                  <button
                    type="button"
                    onClick={onAccept}
                    disabled={isProcessing}
                    className={`flex flex-1 items-center justify-center space-x-2 rounded-xl bg-teal-600 px-4 py-4 text-sm font-medium uppercase text-white transition-colors duration-200 xl:text-base ${
                      isProcessing
                        ? "cursor-not-allowed opacity-50"
                        : "hover:bg-teal-700"
                    }`}
                  >
                    <span>{isProcessing ? "Processing..." : "Accept"}</span>
                  </button>
                )}

                {showPrepareButton && (
                  <button
                    onClick={onPrepare}
                    disabled={isProcessing}
                    className={`flex flex-1 items-center justify-center space-x-2 rounded-xl bg-blue-600 px-4 py-4 text-sm font-medium uppercase text-white transition-colors duration-200 xl:text-base ${
                      isProcessing
                        ? "cursor-not-allowed opacity-50"
                        : "hover:bg-blue-700"
                    }`}
                  >
                    <span>{isProcessing ? "Processing..." : "Prepare"}</span>
                  </button>
                )}

                {displayReadyButton && (
                  <button
                    onClick={onReady}
                    disabled={isProcessing}
                    className={`flex flex-1 items-center justify-center space-x-2 rounded-xl bg-[#53a974] px-4 py-4 text-sm font-medium uppercase text-white transition-colors duration-200 xl:text-base ${
                      isProcessing
                        ? "cursor-not-allowed opacity-50"
                        : "hover:bg-[#479466]"
                    }`}
                  >
                    <span>{isProcessing ? "Processing..." : "Ready"}</span>
                  </button>
                )}

                {displayDeliverButton && (
                  <button
                    onClick={onDeliver}
                    disabled={isProcessing}
                    className={`flex flex-1 items-center justify-center space-x-2 rounded-xl bg-purple-600 px-4 py-4 text-sm font-medium uppercase text-white transition-colors duration-200 xl:text-base ${
                      isProcessing
                        ? "cursor-not-allowed opacity-50"
                        : "hover:bg-purple-700"
                    }`}
                  >
                    <span>{isProcessing ? "Processing..." : "Complete"}</span>
                  </button>
                )}

                {showMarkAsPaidButton && (
                  <button
                    onClick={() => onMarkAsPaid(order._id)}
                    disabled={isProcessing}
                    className={`flex flex-1 items-center justify-center space-x-2 rounded-xl bg-[#53a974] px-4 py-4 text-sm font-medium uppercase text-white transition-colors duration-200 xl:text-base ${
                      isProcessing
                        ? "cursor-not-allowed opacity-50"
                        : "hover:bg-[#479466]"
                    }`}
                  >
                    <span>
                      {isProcessing ? "Processing..." : "Mark as Paid"}
                    </span>
                  </button>
                )}
              </div>
            </div>
            )}
            {/* Divider */}
            <div className="h-px bg-gray-300"></div>

            {/* Order Items */}
            <div
              className={`p-4 pt-2 ${canRecallKdsTicket ? "pb-2" : "pb-6"}`}
            >
              {/* Progress indicator - only show when order is preparing */}
              {order.status === "preparing" ? (
                isKdsTicket ? (
                  <div className="mb-3 flex items-center gap-2">
                    <div className="h-2 min-w-0 flex-1 rounded-full bg-gray-200">
                      <div
                        className="h-2 rounded-full bg-green-500 transition-all duration-300"
                        style={{
                          width: `${visibleItemCount ? (visibleCompletedCount / visibleItemCount) * 100 : 0}%`,
                        }}
                      />
                    </div>
                    <span className="shrink-0 text-xs font-semibold tabular-nums text-gray-600">
                      {visibleCompletedCount}/{visibleItemCount}
                    </span>
                  </div>
                ) : (
                <div className="mb-4">
                  <div className="mb-2 flex items-center justify-between text-sm text-gray-600">
                    <span>Kitchen Progress</span>
                    <span>
                      {completedItems.length}/{order.items.length} completed
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-gray-200">
                    <div
                      className="h-2 rounded-full bg-green-500 transition-all duration-300"
                      style={{
                        width: `${(completedItems.length / order.items.length) * 100}%`,
                      }}
                    ></div>
                  </div>
                </div>
                )
              ) : (
                <div className="mb-4 hidden items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <h4 className="font-medium text-gray-800">Items</h4>
                    <span className="rounded-full bg-gray-100 px-2 py-1 text-xs font-medium text-gray-600">
                      {order.items.length}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                {(order.items || [])
                  .map((item, index) => ({ item, index }))
                  .filter(({ item }) => {
                    if (
                      kitchenDisplayEnabled &&
                      !isItemVisibleOnKds(item, kdsView)
                    ) {
                      return false;
                    }
                    if (showOnlyRecalledLines) return item?.kdsDone === false;
                    if (canRecallKdsTicket) return item?.kdsDone !== false;
                    return true;
                  })
                  .map(({ item, index }) => {
                  const canMarkItemDone =
                    order.status === "preparing" ||
                    (showOnlyRecalledLines && item?.kdsDone === false);
                  const itemDone = isItemCompleted(index);
                  return (
                    <div
                      key={index}
                      role={canMarkItemDone ? "button" : undefined}
                      tabIndex={canMarkItemDone ? 0 : undefined}
                      aria-pressed={canMarkItemDone ? itemDone : undefined}
                      aria-label={
                        canMarkItemDone
                          ? `${itemDone ? "Undo" : "Mark"} ${getCustomerDisplayName(item.name)} done`
                          : undefined
                      }
                      onClick={
                        canMarkItemDone
                          ? () => toggleItemCompletion(index)
                          : undefined
                      }
                      onKeyDown={
                        canMarkItemDone
                          ? (event) => {
                              if (event.key !== "Enter" && event.key !== " ") {
                                return;
                              }
                              event.preventDefault();
                              toggleItemCompletion(index);
                            }
                          : undefined
                      }
                      className={`flex items-start justify-between py-1.5 transition-all duration-200 ${
                        itemDone && canMarkItemDone ? "opacity-60" : ""
                      } ${
                        canMarkItemDone
                          ? "-mx-2 cursor-pointer rounded-lg px-2 hover:bg-gray-50 active:bg-gray-100"
                          : ""
                      }`}
                    >
                      <div
                        className={`flex flex-1 items-start ${isKdsTicket ? "min-w-0" : ""} ${
                          order.status !== "preparing" && !showOnlyRecalledLines
                            ? "space-x-5"
                            : "space-x-2"
                        }`}
                      >
                        {/* Completion checkbox - only show when order is preparing */}
                        {canMarkItemDone && (
                          <span
                            className={
                              kitchenDisplayEnabled
                                ? "inline-flex h-6 shrink-0 items-center"
                                : undefined
                            }
                          >
                            <span
                              aria-hidden
                              className={`flex flex-shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                                kitchenDisplayEnabled
                                  ? "size-4"
                                  : "mt-0.5 size-5 xl:size-6"
                              } ${
                                itemDone
                                  ? "border-green-500 bg-green-500 text-white"
                                  : "border-gray-300"
                              }`}
                            >
                              {itemDone && (
                                <Check
                                  className={
                                    kitchenDisplayEnabled
                                      ? "h-2.5 w-2.5"
                                      : "h-3 w-3"
                                  }
                                  strokeWidth={kitchenDisplayEnabled ? 3 : 2}
                                />
                              )}
                            </span>
                          </span>
                        )}

                        {/* Quantity badge - always show, gray out if completed */}
                        <span
                          className={`text-base font-bold ${
                            itemDone && canMarkItemDone
                              ? "text-gray-400"
                              : "text-gray-800"
                          }`}
                        >
                          {item.quantity}
                        </span>

                        <div className="min-w-0 flex-1">
                          <p
                            className={`text-base font-bold ${
                              itemDone && canMarkItemDone
                                ? "text-gray-500 line-through"
                                : "text-gray-800"
                            }`}
                          >
                            {getCustomerDisplayName(item.name)}
                          </p>
                          {isKdsTicket &&
                          isTableOrder &&
                          item?.isTakeaway === true ? (
                            <span className="mt-1 inline-flex rounded-full bg-darken_primary px-2 py-px text-[10px] font-bold uppercase tracking-wide text-white">
                              Takeaway
                            </span>
                          ) : null}
                          {item.selectedVariants &&
                            item.selectedVariants.length > 0 && (
                              <p
                                className={`${
                                  kitchenDisplayEnabled ? "text-base" : "text-sm"
                                } font-medium text-gray-700`}
                              >
                                {item.selectedVariants
                                  .map((variant) =>
                                    kitchenDisplayEnabled
                                      ? getCustomerDisplayName(
                                          variant.optionName,
                                        )
                                      : `${getCustomerDisplayName(variant.groupName)}: ${getCustomerDisplayName(variant.optionName)}`,
                                  )
                                  .join(", ")}
                              </p>
                            )}
                          <ModifierChoicesGrouped
                            modifiers={item.selectedModifiers}
                            className="text-sm text-gray-700"
                            optionClassName={
                              kitchenDisplayEnabled ? "text-base" : undefined
                            }
                          />
                          {item.notes &&
                            (kitchenDisplayEnabled ? (
                              <div className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-100 p-2 text-amber-900">
                                <span className="inline-flex h-[1.375rem] shrink-0 items-center text-base leading-snug">
                                  <StickyNote
                                    className="size-4"
                                    strokeWidth={2.25}
                                    aria-hidden
                                  />
                                </span>
                                <p className="text-base leading-snug">
                                  {item.notes}
                                </p>
                              </div>
                            ) : (
                              <div className="mt-2 rounded-lg border border-yellow-100 bg-yellow-50 p-2">
                                <p className="mb-1 text-xs font-medium text-yellow-800">
                                  Note
                                </p>
                                <p className="text-xs text-yellow-700">
                                  {item.notes}
                                </p>
                              </div>
                            ))}
                        </div>
                      </div>
                      {kitchenDisplayEnabled ? null : (
                        <p
                          className={`ml-4 shrink-0 text-sm font-semibold xl:text-base ${
                            itemDone && canMarkItemDone
                              ? "text-gray-500 line-through"
                              : "text-gray-800"
                          }`}
                        >
                          ${(item.price * item.quantity).toFixed(2)}
                        </p>
                      )}
                      {canRecallKdsTicket && item?._id ? (
                        <button
                          type="button"
                          aria-label={`Recall ${getCustomerDisplayName(item.name)}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onRecallKdsItem(order._id, String(item._id));
                          }}
                          className="ml-1 flex size-7 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 active:bg-neutral-200"
                        >
                          <Undo2 className="h-3.5 w-3.5" strokeWidth={2.5} />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {/* Special Instructions */}
              {order.specialInstructions && (
                <div className="mt-4 rounded-xl border border-blue-100 bg-blue-50 p-4">
                  <p className="mb-1 text-sm font-medium text-blue-900">
                    Instructions
                  </p>
                  <p className="text-sm text-blue-800">
                    {order.specialInstructions}
                  </p>
                </div>
              )}
            </div>
            {canRecallKdsTicket ? (
              <button
                type="button"
                onClick={() => onRecallKdsTicket(order._id)}
                className="relative flex w-full items-center justify-center gap-1.5 bg-neutral-200 py-1.5 text-sm font-bold text-neutral-950 hover:bg-neutral-300 active:bg-neutral-400"
              >
                <span className="absolute left-2 text-xs font-semibold tabular-nums">
                  {orderPlacedTime}
                </span>
                <Undo2 className="h-3.5 w-3.5" strokeWidth={2.5} />
                Recall ticket
              </button>
            ) : null}
          </div>
        </motion.div>

        <AnimatePresence>
          {moreInfoOpen && !kitchenDisplayEnabled ? (
            <motion.div
              key="order-more-info"
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={ORDER_CARD_SLIDE_TRANSITION}
              className="absolute inset-x-0 bottom-0 z-20 max-h-[min(70vh,85%)] overflow-y-auto border-t border-neutral-100 bg-white px-4 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)]"
            >
              <OrderCardMoreInfo
                order={order}
                isDineIn={isDineIn}
                isDelivery={isDelivery}
                isPickUp={isPickUp}
                payLaterEnabled={payLaterEnabled}
              />
            </motion.div>
          ) : null}
          {moreActionsOpen && !kitchenDisplayEnabled ? (
            <motion.div
              key="order-more-actions"
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={ORDER_CARD_SLIDE_TRANSITION}
              className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 border-t border-neutral-100 bg-white p-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)]"
            >
              {showEmailReceipt && (
                <button
                  type="button"
                  onClick={() => {
                    setReceiptEmailInput(
                      String(order.customerEmail || "").trim(),
                    );
                    setReceiptModalOpen(true);
                  }}
                  className={orderSlideActionButtonClass(
                    "bg-teal-600 text-white hover:bg-teal-700 active:bg-teal-800",
                  )}
                >
                  Receipt
                </button>
              )}
              {showIssueRefund && (
                <button
                  type="button"
                  onClick={() => setRefundModalOpen(true)}
                  disabled={isProcessing}
                  className={orderSlideActionButtonClass(
                    "bg-amber-500 text-white hover:bg-amber-600 active:bg-amber-700",
                    isProcessing,
                  )}
                >
                  Refund
                </button>
              )}
              {showSendRefundConfirmation && (
                <button
                  type="button"
                  onClick={() => setRefundConfirmationModalOpen(true)}
                  disabled={isProcessing}
                  className={orderSlideActionButtonClass(
                    "bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800",
                    isProcessing,
                  )}
                >
                  Send refund confirmation
                </button>
              )}
              {showPrintOrder && (
                <button
                  type="button"
                  onClick={() => onPrint(order)}
                  disabled={isProcessing}
                  className={orderSlideActionButtonClass(
                    "bg-blue-600 text-white hover:bg-blue-700 active:bg-blue-800",
                    isProcessing,
                  )}
                >
                  Print order
                </button>
              )}
              {showCancelOrder && (
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isProcessing}
                  className={orderSlideActionButtonClass(
                    "bg-red-600 text-white hover:bg-red-700 active:bg-red-800",
                    isProcessing,
                  )}
                >
                  Cancel
                </button>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {kitchenDisplayEnabled ? null : (
        <div className="relative z-30 shrink-0 border-t border-[#eee] bg-[#f6f6f6]">
          <OrderCardFooterTrigger
            title="More info"
            isOpen={moreInfoOpen}
            onClick={toggleMoreInfo}
          />
          <OrderCardFooterTrigger
            title="More actions"
            isOpen={moreActionsOpen}
            onClick={toggleMoreActions}
            className="border-t border-[#eeeeee]"
          />
        </div>
      )}

      {/* DaisyUI modal (same pattern as MoreMenuButton): dialog + modal-open + modal-box + modal-backdrop. */}
      <RefundModal
        isOpen={refundModalOpen}
        onClose={() => setRefundModalOpen(false)}
        order={order}
        onRefundSuccess={(orderId, result) => {
          setMoreActionsOpen(false);
          if (onRefundSuccess) {
            onRefundSuccess(orderId, result);
          }
        }}
      />

      <SendRefundConfirmationModal
        isOpen={refundConfirmationModalOpen}
        onClose={() => {
          setRefundConfirmationModalOpen(false);
          setMoreActionsOpen(false);
        }}
        order={order}
      />

      <dialog
        className={`modal ${receiptModalOpen ? "modal-open" : ""}`}
        aria-labelledby="receipt-email-title"
      >
        <div className="modal-box max-w-md">
          <div className="mb-4 flex items-center justify-between">
            <h3
              id="receipt-email-title"
              className="text-lg font-bold text-gray-800"
            >
              Email receipt
            </h3>
            <button
              type="button"
              onClick={() => !receiptSending && setReceiptModalOpen(false)}
              disabled={receiptSending}
              className="btn btn-circle btn-ghost btn-sm disabled:pointer-events-none"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <label className="mt-4 block text-sm font-medium text-gray-700">
            Email
            <input
              type="email"
              value={receiptEmailInput}
              onChange={(e) => setReceiptEmailInput(e.target.value)}
              className="input input-md mt-2 w-full rounded-lg border-2 bg-gray-200 text-base placeholder:text-neutral-500 focus:border-brand_accent/70 focus:outline-none"
              placeholder="customer@example.com"
              autoComplete="email"
              disabled={receiptSending}
            />
          </label>

          <div className="modal-action">
            <button
              type="button"
              disabled={receiptSending}
              onClick={async () => {
                const email = receiptEmailInput.trim();
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                  toast.error("Enter a valid email address.");
                  return;
                }
                setReceiptSending(true);
                try {
                  await sendOrderReceiptEmail(order._id, email);
                  toast.success("Receipt sent.");
                  setReceiptModalOpen(false);
                  setMoreActionsOpen(false);
                } catch (err) {
                  toast.error(
                    err?.message || "Could not send receipt. Try again.",
                  );
                } finally {
                  setReceiptSending(false);
                }
              }}
              className="btn-primary btn btn-sm h-auto w-auto px-5 py-3"
            >
              {receiptSending ? "Sending…" : "Send"}
            </button>
          </div>
        </div>
        <form
          method="dialog"
          className="modal-backdrop"
          onClick={() => !receiptSending && setReceiptModalOpen(false)}
        >
          <button type="submit">close</button>
        </form>
      </dialog>
    </div>
  );
}
