"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { BellRing, Check, Plus, UserRoundPen } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import toast from "react-hot-toast";
import { useMenuContext } from "@/components/context/MenuContext";
import { useActiveOperator } from "@/components/context/ActiveOperatorContext";
import { canEditPosMenu } from "@/lib/staff/staffRoles";
import { usePosNavigate } from "@/components/context/PosNavigateContext";
import { cn } from "@/lib/helper";
import {
  completePosSaleBatch,
  fetchManualOpenTables,
  fetchPosResumeOrders,
  sendPosOrder,
  editCounterQrOrderItem,
  applyPosCheckDiscount,
  updateOrderStatus,
  markOrderPayLater,
} from "@/lib/api/fetchApi";
import {
  cancelPosOrderItemMixed,
  updateHeldCheckStatusMixed,
} from "@/lib/localDb/localHeldActions";
import { hydrateResumeOrders } from "@/lib/localDb/posLiveSnapshot";
import {
  flushOfflineSendOutbox,
  isOfflineAutoSyncEnabled,
  isOfflineSendEnabled,
  localTicketsAlreadySynced,
  lookupLocalIdsByServerOrderIds,
  onOfflineSendSynced,
  queueOfflinePosPayment,
  queueOfflinePosSend,
  syncLocalTicketsForInvoice,
} from "@/lib/localDb/offlineSendStore";
import { isStoreSecondTest } from "@/lib/store/isSecondTest";
import { isMongoObjectId } from "@/lib/localDb/localHeldOrders";
import {
  buildDefaultModifierSelections,
  buildDefaultVariantSelections,
  buildSelectedModifiersPayload,
  buildSelectedVariantsPayload,
  cartConfigKey,
  computeLineBasePrice,
  computeLineUnitPrice,
  itemHasCustomizableOptions,
  itemNeedsCustomization,
  selectionMapsFromLine,
} from "@/lib/pos/itemCustomization";
import {
  applyManualLineDiscount,
  clearManualLineDiscount,
} from "@/lib/pos/posLineDiscount";
import {
  applyManualBaseLinePricing,
  applySavedLineBasePrice,
  chargedLineBasePrice,
  didVariantSelectionChange,
  stripCartLineDiscountFields,
} from "@/lib/pos/posManualLinePrice";
import { formatActiveProductDiscountBadge } from "@/lib/pricing/productDiscount";
import {
  isExternalContextCartLine,
  isUnpaidExternalPayableCartLine,
  isQrCounterEditableCartLine,
  planPosResumeApply,
  posCartLineReactKey,
} from "@/lib/pos/posResumeOrder";
import {
  isCounterPayment,
  isPayLaterAtCounterEnabled,
} from "@/lib/helper/payLater";
import {
  calculatePosSurcharge,
  qrSurchargeLinesFromByOrderId,
  sumQrSurchargeByOrderId,
} from "@/lib/pos/posSurcharges";
import {
  applyPaidSplitUnitsToCartLines,
  cartLinesForSplitUnits,
  computeSplitSelectionTotals,
  expandCartLinesToSplitUnits,
  paidUnitIdsFromCartLines,
  remainingCheckDiscount,
  unpaidSplitUnits,
} from "@/lib/pos/posSplitPayment";
import { startedAtForTableNames } from "@/lib/pos/tableOpenDuration";
import { printHeldCheckKitchenOnPrepare } from "@/lib/pos/posHeldOrderPrint";
import {
  buildCustomerDisplayCartSnapshot,
  updateCustomerDisplayCart,
} from "@/lib/customerDisplay/customerDisplay";
import PosTableEntryDrawer from "./PosTableEntryDrawer";
import PosDiscountDrawer from "./PosDiscountDrawer";
import PosTakeawayCustomerDrawer from "./PosTakeawayCustomerDrawer";
import PosTakeawayChoiceDrawer from "./PosTakeawayChoiceDrawer";
import PosTakeawayBuzzerDrawer from "./PosTakeawayBuzzerDrawer";
import PosPaymentDrawer from "./PosPaymentDrawer";
import SideDrawer from "./SideDrawer";
import PosOrderPanelFooter from "./PosOrderPanelFooter";
import PosItemCustomizePanel from "./PosItemCustomizePanel";
import PosCartLine from "./PosCartLine";
import PosItemNoteDrawer from "./PosItemNoteDrawer";
import PosOpenItemDrawer from "./PosOpenItemDrawer";
import PosLinePriceModal from "./PosLinePriceModal";
import PosSoldOutModal from "./PosSoldOutModal";
import PosCancelSentLineDrawer, {
  POS_CANCEL_SENT_LINE_DRAWER_CLOSED,
} from "./PosCancelSentLineDrawer";
import PosChromeHeader from "./PosChromeHeader";
import TableOpenTimerBadge from "./TableOpenTimerBadge";
import PosMenuSearch from "./PosMenuSearch";
import { usePosOpenCashDrawer } from "./usePosOpenCashDrawer";
import DismissibleToast, {
  useDismissibleToast,
} from "@/components/orderManager/DismissibleToast";
import { printKitchenOrder } from "@/lib/helper/printKitchenOrder";
import { buildTaxInvoiceReceiptFromPosCheck } from "@/lib/printers/receipt/buildTaxInvoiceReceiptFromPosCheck";
import { printTaxInvoiceReceipt } from "@/lib/printers/printTaxInvoiceReceipt";
import {
  resolvePosConfig,
  getPosHomePath,
  isRestaurantModeEnabled,
  isTableMapTakeawayDineInChoiceEnabled,
} from "@/lib/pos/posConfig";
import {
  isTyroPosCardReady,
  isLinklyPosCardReady,
  isMx51PosCardReady,
  resolvePosPaymentsConfig,
} from "@/lib/pos/posPaymentsConfig";
import { useLinklyInflightRecovery } from "@/components/orderManager/useLinklyInflightRecovery";
import LinklyFailedSaleBanner from "@/components/orderManager/LinklyFailedSaleBanner";
import { clearLinklyLastTxnOutcome } from "@/lib/linkly/lastTxnOutcome";
import { printLinklyTxnReceipt } from "@/lib/printers/printLinklyTxnReceipt";
import { buildTrainingKitchenOrder } from "@/lib/pos/buildTrainingKitchenOrder";
import { resolveKitchenCourseFromMenu } from "@/lib/constants/kitchenCourses";
import { buildKitchenVoidOrder } from "@/lib/pos/buildKitchenVoidOrder";
import { clearPosTableMergeGroupsForTables } from "@/lib/pos/posTableMapMerge";
import { formatPosItemDisplayName } from "@/lib/helper/printNameAlias";
import { textMatchesAvailabilityQuery } from "@/lib/helper/availabilitySearchHelpers";

function resolveOrderTypeFromParam(value) {
  if (!value) return null;
  if (value === "takeaway") return "takeaway";
  if (value === "buzzer") return "buzzer";
  if (value === "delivery") return "delivery";
  return "dine-in";
}

/** Parse `tables` / `table` query values into sorted unique seat names. */
function parsePosTableNames(...rawValues) {
  const names = [];
  const seen = new Set();

  function push(value) {
    if (value == null) return;
    if (Array.isArray(value)) {
      value.forEach(push);
      return;
    }
    String(value)
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .forEach((part) => {
        const key = part.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        names.push(part);
      });
  }

  rawValues.forEach(push);
  names.sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }),
  );
  return names;
}

function formatPosTableNames(names) {
  return (names || []).join(", ");
}

function hasTakeawayTableReference(tableNumber) {
  return Boolean(String(tableNumber || "").trim());
}

function mapPosOrderType(orderType) {
  if (orderType === "dine-in") return "dine-in";
  if (orderType === "takeaway") return "pick-up";
  return null;
}

function buildPosSendItems(cartLines, menuContent) {
  return (cartLines || []).map((line) => {
    const kitchenCourse = resolveKitchenCourseFromMenu(
      menuContent,
      line.itemId,
    );
    return {
      lineId: line.lineId,
      menuItemId: line.itemId,
      name: line.title,
      price: Number(line.price || 0),
      quantity: Number(line.quantity || 1),
      notes: line.notes || undefined,
      isTakeaway: line.isTakeaway === true ? true : undefined,
      selectedVariants: line.selectedVariants || [],
      selectedModifiers: line.selectedModifiers || [],
      ...(kitchenCourse ? { kitchenCourse } : null),
      ...(line.itemGroupId ? { itemGroupId: line.itemGroupId } : null),
    };
  });
}

function appendCheckOrderId(existingIds, orderId) {
  const id = String(orderId || "").trim();
  if (!id) return existingIds;
  if ((existingIds || []).includes(id)) return existingIds;
  return [...(existingIds || []), id];
}

function isSentCartLine(line) {
  return line?.kitchenStatus === "sent";
}

function isCancelledCartLine(line) {
  return line?.kitchenStatus === "cancelled";
}

function isOpenCartLine(line) {
  if (isQrCounterEditableCartLine(line) && !isCancelledCartLine(line)) {
    return true;
  }
  return !isSentCartLine(line) && !isCancelledCartLine(line);
}

/** Open lines that may be sent as a new POS kitchen fire (exclude editable QR). */
function isSendableCartLine(line) {
  return isOpenCartLine(line) && !isQrCounterEditableCartLine(line);
}

/** Unpaid counter QR still awaiting kitchen — Send on POS menu only. */
function isKitchenPendingQrCartLine(line) {
  return isQrCounterEditableCartLine(line) && !isCancelledCartLine(line);
}

function isPayableCartLine(line) {
  if (isCancelledCartLine(line)) return false;
  if (isUnpaidExternalPayableCartLine(line)) return true;
  if (isQrCounterEditableCartLine(line)) return true;
  return !isExternalContextCartLine(line);
}

/** POS register lines. QR and other external tickets keep their own fees. */
function isPosPricedCartLine(line) {
  if (isCancelledCartLine(line)) return false;
  if (isQrCounterEditableCartLine(line)) return false;
  if (isUnpaidExternalPayableCartLine(line)) return false;
  if (isExternalContextCartLine(line)) return false;
  return true;
}

function sumCartLinePrices(lines) {
  return lines.reduce(
    (sum, line) => sum + Number(line.price || 0) * (line.quantity || 1),
    0,
  );
}

function pickTaxInvoiceNoFromSaleResult(result) {
  const fromField = String(result?.taxInvoiceNo || "").trim();
  if (fromField) return fromField;
  for (const order of result?.orders || []) {
    const no = String(order?.taxInvoiceNo || "").trim();
    if (no) return no;
  }
  if (result?.order) {
    const no = String(result.order.taxInvoiceNo || "").trim();
    if (no) return no;
  }
  return "";
}

function shouldPrepareOrderAfterPosPay(order) {
  if (!order) return false;
  if (String(order?.source || "").trim() === "pos") return false;
  if (!isCounterPayment(order?.paymentMethod)) return false;
  const status = String(order?.status || "").trim();
  return ["pending", "confirmed", "accepted"].includes(status);
}

const POS_TAB_CHECK_TRANSITION = {
  type: "spring",
  stiffness: 500,
  damping: 35,
};

const POS_TAB_PANEL_TRANSITION = { duration: 0.18, ease: "easeOut" };

function getPosPanelMotionProps(direction) {
  return {
    initial: { opacity: 0, y: direction * 12 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: direction * -12 },
    transition: POS_TAB_PANEL_TRANSITION,
  };
}

function useAllMenuItems(menuContent) {
  return useMemo(() => {
    const map = new Map();
    (menuContent || []).forEach((section) => {
      (section.items || []).forEach((item) => {
        if (!item?.id || item?.isDraft) return;
        if (!map.has(item.id)) {
          map.set(item.id, item);
        }
      });
    });
    return map;
  }, [menuContent]);
}

function PosProductCartQtyBadge({ cartQty }) {
  return (
    <AnimatePresence>
      {cartQty > 0 ? (
        <motion.span
          key={cartQty}
          initial={{ scale: 0.35, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.35, opacity: 0 }}
          transition={{ type: "spring", stiffness: 520, damping: 16 }}
          className="absolute right-2 top-2 z-20 flex size-7 items-center justify-center rounded-[100%] bg-brand_accent text-sm font-bold leading-none text-white shadow-md xl:size-8 xl:text-base"
        >
          {cartQty}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

function PosProductDiscountBadge({ label, className }) {
  if (!label) return null;
  return (
    <span
      className={cn(
        "absolute left-2 top-2 z-20 max-w-[calc(100%-3.5rem)] truncate rounded-md bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold uppercase leading-tight tracking-wide text-white shadow-sm xl:text-[11px]",
        className,
      )}
    >
      {label}
    </span>
  );
}

function PosProductSoldOutOverlay({ soldOut }) {
  if (!soldOut) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[15] flex items-center justify-center bg-neutral-500/50">
      <span className="rounded-md bg-neutral-800/85 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-white shadow-sm xl:text-xs">
        Sold out
      </span>
    </div>
  );
}

const POS_SOLD_OUT_LONG_PRESS_MS = 1000;
const POS_LONG_PRESS_MOVE_PX = 10;

function PosProductAddLineButton({ label, onClick, menuStyle = "style1" }) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      onClick={onClick}
      onPointerDown={(event) => event.stopPropagation()}
      whileTap={{ scale: 0.72 }}
      transition={{ type: "spring", stiffness: 720, damping: 11, mass: 0.55 }}
      className={cn(
        "absolute z-30 box-border flex size-6 items-center justify-center rounded-md border-2 border-white bg-[#89512d] text-white shadow-md",
        menuStyle === "style2" ? "left-3 top-3" : "left-2 top-2",
      )}
    >
      <Plus className="size-[18px]" strokeWidth={2.75} />
    </motion.button>
  );
}

function PosProductCard({
  item,
  onAdd,
  onAddAsNewLine,
  onLongPress,
  disabled = false,
  useKitchenPrintAliases = false,
  menuStyle = "style1",
  cartQty = 0,
  storeTimezone,
}) {
  const displayTitle =
    formatPosItemDisplayName(item.title, { useKitchenPrintAliases }) ||
    "Untitled";
  const hasImage = Boolean(item.PhotoSrc);
  const isStyle2 = menuStyle === "style2";
  const isInCart = cartQty > 0;
  const isSoldOut = item?.soldOut === true;
  const noPhotoBackground =
    typeof item?.posBackgroundColor === "string" &&
    item.posBackgroundColor.trim()
      ? item.posBackgroundColor.trim()
      : "";
  const discountBadge = formatActiveProductDiscountBadge(
    item?.discount,
    new Date(),
    storeTimezone,
  );
  const showAddLineButton = !disabled && typeof onAddAsNewLine === "function";
  const discountBadgeClassName = showAddLineButton
    ? isStyle2
      ? "left-3 top-10 max-w-[calc(100%-1.5rem)]"
      : "left-2 top-9 max-w-[calc(100%-1.5rem)]"
    : undefined;
  const longPressTimerRef = useRef(null);
  const longPressStartRef = useRef(null);
  const didLongPressRef = useRef(false);

  function clearLongPressTimer() {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }

  useEffect(() => () => clearLongPressTimer(), []);

  function handlePointerDown(event) {
    if (typeof onLongPress !== "function") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    didLongPressRef.current = false;
    longPressStartRef.current = { x: event.clientX, y: event.clientY };
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
    }
    longPressTimerRef.current = window.setTimeout(() => {
      didLongPressRef.current = true;
      longPressTimerRef.current = null;
      longPressStartRef.current = null;
      onLongPress(item);
    }, POS_SOLD_OUT_LONG_PRESS_MS);
  }

  function handlePointerMove(event) {
    const start = longPressStartRef.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (dx * dx + dy * dy > POS_LONG_PRESS_MOVE_PX * POS_LONG_PRESS_MOVE_PX) {
      clearLongPressTimer();
    }
  }

  function handleAddClick() {
    if (didLongPressRef.current) {
      didLongPressRef.current = false;
      return;
    }
    onAdd?.(item);
  }

  function handleAddAsNewLine(event) {
    event.preventDefault();
    event.stopPropagation();
    onAddAsNewLine?.(item);
  }

  const longPressHandlers = {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: clearLongPressTimer,
    onPointerCancel: clearLongPressTimer,
    onPointerLeave: clearLongPressTimer,
    onContextMenu: (event) => event.preventDefault(),
  };

  if (isStyle2) {
    const overlayGradient = isInCart
      ? "linear-gradient(to bottom, rgba(48,28,15,0) 0%, rgba(48,28,15,1) 89%)"
      : "linear-gradient(to bottom, rgba(102,102,102,0) 0%, rgba(0,0,0,1) 89%)";

    return (
      <div
        className="relative h-full w-full select-none [-webkit-touch-callout:none]"
        {...longPressHandlers}
      >
        <button
          type="button"
          onClick={handleAddClick}
          disabled={disabled}
          className="relative aspect-square h-full w-full overflow-hidden rounded-2xl border-[6px] border-white bg-neutral-200 shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100"
        >
          {hasImage ? (
            <>
              <Image
                src={item.PhotoSrc}
                alt={displayTitle}
                fill
                sizes="20vw"
                className="object-cover"
              />
              <div
                className="absolute inset-0 opacity-[0.35]"
                style={{ backgroundImage: overlayGradient }}
              />
              <span
                className={cn(
                  "absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t to-transparent px-3 pb-3.5 pt-6 text-center text-sm font-bold leading-snug text-white xl:text-base",
                  isInCart ? "from-[#301C0F]/70" : "from-black/45",
                )}
              >
                <span className="line-clamp-3">{displayTitle}</span>
              </span>
            </>
          ) : (
            <span
              className={cn(
                "absolute inset-0 z-10 flex items-center justify-center px-3 text-center text-sm font-bold leading-snug text-neutral-800 xl:text-base",
                !noPhotoBackground && "bg-neutral-100",
              )}
              style={
                noPhotoBackground
                  ? { backgroundColor: noPhotoBackground }
                  : undefined
              }
            >
              <span className="line-clamp-3">{displayTitle}</span>
            </span>
          )}
          <PosProductDiscountBadge
            label={discountBadge}
            className={discountBadgeClassName}
          />
          <PosProductCartQtyBadge cartQty={cartQty} />
          <PosProductSoldOutOverlay soldOut={isSoldOut} />
        </button>
        {showAddLineButton ? (
          <PosProductAddLineButton
            label={`Add ${displayTitle} as a new line`}
            onClick={handleAddAsNewLine}
            menuStyle={menuStyle}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full w-full flex-col select-none [-webkit-touch-callout:none]"
      {...longPressHandlers}
    >
      <button
        type="button"
        onClick={handleAddClick}
        disabled={disabled}
        className={cn(
          "relative flex h-full w-full flex-1 flex-col overflow-hidden rounded-lg bg-white shadow-[0_0_0_1px_#1a1a1a0f] transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100",
          !hasImage && "aspect-square",
        )}
      >
        <PosProductDiscountBadge
          label={discountBadge}
          className={discountBadgeClassName}
        />
        <PosProductCartQtyBadge cartQty={cartQty} />
        {hasImage ? (
          <>
            <div className="relative aspect-square w-full shrink-0 bg-neutral-100">
              <Image
                src={item.PhotoSrc}
                alt={displayTitle}
                fill
                sizes="20vw"
                className="object-cover"
              />
            </div>
            <div className="flex flex-1 items-center justify-center px-2 py-2.5 text-center text-base font-semibold leading-snug text-neutral-900 xl:text-lg">
              {displayTitle}
            </div>
          </>
        ) : (
          <div
            className="flex min-h-0 w-full flex-1 items-center justify-center px-3 py-8"
            style={
              noPhotoBackground
                ? { backgroundColor: noPhotoBackground }
                : undefined
            }
          >
            <span className="line-clamp-4 text-center text-base font-semibold leading-snug text-neutral-900 xl:text-lg">
              {displayTitle}
            </span>
          </div>
        )}
        <PosProductSoldOutOverlay soldOut={isSoldOut} />
      </button>
      {showAddLineButton ? (
        <PosProductAddLineButton
          label={`Add ${displayTitle} as a new line`}
          onClick={handleAddAsNewLine}
          menuStyle={menuStyle}
        />
      ) : null}
    </div>
  );
}

export default function PosTerminal() {
  const router = useRouter();
  const { navigate } = usePosNavigate();
  const searchParams = useSearchParams();
  const resumeParam = searchParams.get("resume");
  const payParam = searchParams.get("pay");
  const tableParam = searchParams.get("table");
  const tablesParam = searchParams.get("tables");
  const orderTypeParam = searchParams.get("orderType");
  const resumeLoadedRef = useRef(null);
  const openPayAfterResumeRef = useRef(false);
  const tablePrefilledRef = useRef(null);
  const {
    menuContent,
    posLayouts,
    globalModifiers,
    globalVariants,
    storeProfile,
    itemGroups,
    menuConfig,
    posSurcharges,
    dataLoaded,
    refreshSoldOutAvailability,
  } = useMenuContext();
  const { activeOperator, hydrated: operatorHydrated } = useActiveOperator();
  const canEditMenu =
    operatorHydrated && canEditPosMenu(menuConfig, activeOperator);
  const tableNamesFromUrl = resumeParam
    ? []
    : parsePosTableNames(tablesParam, tableParam);
  const tableNameFromUrl = formatPosTableNames(tableNamesFromUrl);
  const restaurantMode = isRestaurantModeEnabled(menuConfig);
  const orderTypeFromUrl = (() => {
    const fromParam = resolveOrderTypeFromParam(orderTypeParam);
    if (fromParam) return fromParam;
    if (!tableNameFromUrl) return null;
    // Restaurant mode: opening a table defaults to dine-in.
    if (restaurantMode) return "dine-in";
    return null;
  })();
  const {
    toast: dismissibleToast,
    showToast: showDismissibleToast,
    hideToast: hideDismissibleToast,
  } = useDismissibleToast();
  const itemsById = useAllMenuItems(menuContent);
  const searchableMenuItems = useMemo(
    () => Array.from(itemsById.values()),
    [itemsById],
  );
  const [menuSearchQuery, setMenuSearchQuery] = useState("");
  const trimmedMenuSearchQuery = menuSearchQuery.trim();
  const isMenuSearchActive = trimmedMenuSearchQuery.length > 0;
  const menuSearchResults = useMemo(() => {
    if (!isMenuSearchActive) return [];
    return searchableMenuItems.filter((item) =>
      textMatchesAvailabilityQuery(item.title || "", trimmedMenuSearchQuery),
    );
  }, [searchableMenuItems, trimmedMenuSearchQuery, isMenuSearchActive]);

  const activeLayout = posLayouts?.[0] || null;
  const tabs = activeLayout?.tabs || [];

  const [selectedTabId, setSelectedTabId] = useState(null);
  const [panelTransitionDirection, setPanelTransitionDirection] = useState(0);
  const prevSelectedTabIndexRef = useRef(-1);
  const [cartLines, setCartLines] = useState([]);
  const [enteringLineIds, setEnteringLineIds] = useState(() => new Set());
  const [activeOrderId, setActiveOrderId] = useState(null);
  const [checkOrderIds, setCheckOrderIds] = useState([]);
  const [posCheckId, setPosCheckId] = useState(null);
  const [taxInvoiceNo, setTaxInvoiceNo] = useState("");
  const taxInvoiceNoRef = useRef("");
  const salePersistedRef = useRef(false);
  const splitTenderPersistedRef = useRef(false);
  const [isCheckPaid, setIsCheckPaid] = useState(false);
  const [isResumedCheck, setIsResumedCheck] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isCompletingSale, setIsCompletingSale] = useState(false);
  const [isPrintingReceipt, setIsPrintingReceipt] = useState(false);
  const [isResumingOrder, setIsResumingOrder] = useState(false);
  const [keypadDrawer, setKeypadDrawer] = useState(null);
  const [isDiscountDrawerOpen, setIsDiscountDrawerOpen] = useState(false);
  /** @type {[null | { type: "check" } | { type: "line", lineId: string }, Function]} */
  const [discountTarget, setDiscountTarget] = useState(null);
  const [priceEditLineId, setPriceEditLineId] = useState(null);
  const [soldOutItemId, setSoldOutItemId] = useState(null);
  const [checkDiscount, setCheckDiscount] = useState(null);
  const [qrSurchargeByOrderId, setQrSurchargeByOrderId] = useState({});
  const [isPaymentDrawerOpen, setIsPaymentDrawerOpen] = useState(false);
  /** UI-first split pay: unit ids already settled locally on this check. */
  const [splitPaidUnitIds, setSplitPaidUnitIds] = useState([]);
  const [tableNumber, setTableNumber] = useState("");
  const [orderType, setOrderType] = useState(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [pendingTakeaway, setPendingTakeaway] = useState(null);
  const [isTakeawayChoiceOpen, setIsTakeawayChoiceOpen] = useState(false);
  const [choiceOrderType, setChoiceOrderType] = useState("dine-in");
  const [isTakeawayBuzzerDrawerOpen, setIsTakeawayBuzzerDrawerOpen] =
    useState(false);
  const [isTakeawayBuzzer, setIsTakeawayBuzzer] = useState(false);
  const [ticketBuzzerNumber, setTicketBuzzerNumber] = useState("");
  const [isTicketBuzzerDrawerOpen, setIsTicketBuzzerDrawerOpen] =
    useState(false);
  const [isMobileOrderDrawerOpen, setIsMobileOrderDrawerOpen] = useState(false);
  const [isDesktopPosLayout, setIsDesktopPosLayout] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(min-width: 768px)").matches
      : true,
  );
  const [isTakeawayCustomerDrawerOpen, setIsTakeawayCustomerDrawerOpen] =
    useState(false);
  const [customizingItem, setCustomizingItem] = useState(null);
  const [customizingLineId, setCustomizingLineId] = useState(null);
  const [optionsLineId, setOptionsLineId] = useState(null);
  const [noteLineId, setNoteLineId] = useState(null);
  const [openItemTab, setOpenItemTab] = useState(null);
  const [selectedVariants, setSelectedVariants] = useState({});
  const [selectedModifiers, setSelectedModifiers] = useState({});
  const [isOrderTypeMissing, setIsOrderTypeMissing] = useState(false);
  const [tableFieldShakeKey, setTableFieldShakeKey] = useState(0);
  const [isTablePrefilled, setIsTablePrefilled] = useState(false);
  const [cancelSentLineDrawer, setCancelSentLineDrawer] = useState(
    POS_CANCEL_SENT_LINE_DRAWER_CLOSED,
  );
  const [isVoidingLine, setIsVoidingLine] = useState(false);
  const { handleOpenCashDrawer } = usePosOpenCashDrawer(showDismissibleToast);
  const posConfig = useMemo(() => resolvePosConfig(menuConfig), [menuConfig]);
  const posMenuStyle = posConfig.menuStyle;
  const posGroupMenuStyle = posConfig.groupMenuStyle;
  const cartQtyByItemId = useMemo(() => {
    const qtyById = new Map();
    for (const line of cartLines) {
      if (!isOpenCartLine(line)) continue;
      const itemId = line?.itemId;
      if (!itemId) continue;
      qtyById.set(
        itemId,
        (qtyById.get(itemId) || 0) + Number(line.quantity || 1),
      );
    }
    return qtyById;
  }, [cartLines]);
  useEffect(() => {
    if (!dataLoaded) return;
    // Resume cancels if menuContent changes mid-load. Hold the sold-out
    // rewrite until an existing-table resume has finished and cleared the URL.
    if (resumeParam) return;
    void refreshSoldOutAvailability?.();
  }, [
    dataLoaded,
    refreshSoldOutAvailability,
    resumeParam,
    tableParam,
    tablesParam,
    orderTypeParam,
  ]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(min-width: 768px)");
    function handleViewportChange() {
      const matches = mediaQuery.matches;
      setIsDesktopPosLayout(matches);
      if (matches) setIsMobileOrderDrawerOpen(false);
    }
    handleViewportChange();
    mediaQuery.addEventListener("change", handleViewportChange);
    return () => mediaQuery.removeEventListener("change", handleViewportChange);
  }, []);

  const tableTimerEnabled =
    posConfig.manualOpenTableEnabled === true ||
    posConfig.manualCloseTableEnabled === true;
  const [openTableRounds, setOpenTableRounds] = useState([]);
  const tyroPayments = useMemo(
    () => resolvePosPaymentsConfig(menuConfig).tyro,
    [menuConfig],
  );
  const linklyPayments = useMemo(
    () => resolvePosPaymentsConfig(menuConfig).linkly,
    [menuConfig],
  );
  const mx51Payments = useMemo(
    () => resolvePosPaymentsConfig(menuConfig).mx51,
    [menuConfig],
  );
  const tyroCardEnabled = isTyroPosCardReady(menuConfig);
  const linklyCardEnabled = isLinklyPosCardReady(menuConfig);
  const mx51CardEnabled = isMx51PosCardReady(menuConfig);
  const [linklyFailedOutcome, setLinklyFailedOutcome] = useState(null);
  const [isLinklyReprintPending, setIsLinklyReprintPending] = useState(false);
  useLinklyInflightRecovery(linklyCardEnabled, {
    onOutcomeChange: (outcome) => {
      if (outcome?.markedFailed) setLinklyFailedOutcome(outcome);
      else setLinklyFailedOutcome(null);
    },
  });
  const isTrainingMode = Boolean(posConfig.trainingModeEnabled);
  const isPayFirstMode = Boolean(posConfig.payFirstModeEnabled);
  const useKitchenPrintAliases = Boolean(
    posConfig.showKitchenPrintAliasesOnPos,
  );
  const takeawayRequireName = Boolean(
    posConfig.takeawayRequireCustomerDetails && posConfig.takeawayRequireName,
  );
  const takeawayRequirePhone = Boolean(
    posConfig.takeawayRequireCustomerDetails && posConfig.takeawayRequirePhone,
  );
  const takeawayDetailsRequired = takeawayRequireName || takeawayRequirePhone;
  const takeawayUseBuzzer = Boolean(posConfig.takeawayUseBuzzer);
  const takeawayRequireBuzzer = Boolean(posConfig.takeawayRequireBuzzer);
  const dineInRequireBuzzer = Boolean(
    posConfig.dineInUseBuzzer && posConfig.dineInRequireBuzzer,
  );
  /** Require buzzer + customer details → choose either. */
  const takeawayStartChoiceRequired =
    takeawayUseBuzzer && takeawayRequireBuzzer && takeawayDetailsRequired;
  /** Require buzzer only → force buzzer drawer. */
  const takeawayBuzzerOnlyRequired =
    takeawayUseBuzzer && takeawayRequireBuzzer && !takeawayDetailsRequired;
  /** Explicit toggle or legacy 4-combo — Takeaway button may start dine-in. */
  const takeawayDineInChoiceEnabled =
    isTableMapTakeawayDineInChoiceEnabled(posConfig);
  /**
   * Combined start drawer panel when dine-in choice is available:
   * both required → method buttons; only one → embed that input; none → tap type.
   */
  const takeawayChoiceStartPanel = takeawayStartChoiceRequired
    ? "methods"
    : takeawayBuzzerOnlyRequired
      ? "buzzer"
      : takeawayDetailsRequired
        ? "customer"
        : "none";

  useEffect(() => {
    if (!isTrainingMode || !resumeParam) return;
    showDismissibleToast("Held orders are not available in training mode");
    resumeLoadedRef.current = resumeParam;
    openPayAfterResumeRef.current = false;
    router.replace("/pos");
  }, [isTrainingMode, resumeParam, router, showDismissibleToast]);

  // Tap outside the revealed cart line closes Option (swipe-to-close is disabled).
  useEffect(() => {
    if (!optionsLineId) return;

    function handlePointerDown(event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(`[data-pos-cart-line-id="${optionsLineId}"]`)) return;
      setOptionsLineId(null);
    }

    // Defer so the same gesture that opened Option does not immediately close it.
    const timer = window.setTimeout(() => {
      document.addEventListener("pointerdown", handlePointerDown, true);
    }, 50);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [optionsLineId]);

  const checkDiscountRef = useRef(checkDiscount);
  checkDiscountRef.current = checkDiscount;

  useEffect(() => {
    if (!isOfflineSendEnabled(menuConfig)) return;
    if (isOfflineAutoSyncEnabled(menuConfig)) {
      void flushOfflineSendOutbox();
    }
    return onOfflineSendSynced((detail) => {
      const serverOrderId = String(detail?.serverOrderId || "").trim();
      if (!serverOrderId) return;
      setCheckOrderIds((prev) => appendCheckOrderId(prev, serverOrderId));
      setActiveOrderId((prev) => prev || serverOrderId);
      if (detail.taxInvoiceNo) {
        setTaxInvoiceNo((prev) => prev || detail.taxInvoiceNo);
      }
      setCartLines((prev) =>
        prev.map((line) =>
          line.sourceOrderId === detail.localId
            ? { ...line, sourceOrderId: serverOrderId }
            : line,
        ),
      );
      const discount = checkDiscountRef.current;
      if (discount?.discountAmount > 0 && discount?.discountType) {
        void applyPosCheckDiscount({
          orderIds: [serverOrderId],
          discountAmount: discount.discountAmount ?? 0,
          discountPercent: discount.discountPercent ?? null,
          discountType: discount.discountType ?? null,
        });
      }
    });
  }, [menuConfig]);

  useEffect(() => {
    if (!resumeParam || !menuContent || isTrainingMode) return;
    if (resumeLoadedRef.current === resumeParam) return;

    const orderIds = resumeParam
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (orderIds.length === 0) return;

    const shouldOpenPay =
      payParam === "1" || payParam === "true" || payParam === "yes";
    openPayAfterResumeRef.current = shouldOpenPay;

    let cancelled = false;
    let painted = false;
    let paintedPlan = null;
    resumeLoadedRef.current = resumeParam;
    setIsResumingOrder(true);

    const applyPlan = (plan) => {
      setCustomizingItem(null);
      setCustomizingLineId(null);
      setSelectedVariants({});
      setSelectedModifiers({});
      setCartLines(plan.lines);
      setSplitPaidUnitIds(paidUnitIdsFromCartLines(plan.lines));
      setCheckOrderIds(plan.checkOrderIds);
      setActiveOrderId(plan.activeOrderId);
      setPosCheckId(plan.posCheckId);
      setTaxInvoiceNo(plan.taxInvoiceNo);
      setTableNumber(plan.tableNumber);
      setCustomerName(plan.customerName);
      setCustomerPhone(plan.customerPhone);
      setCustomerEmail(plan.customerEmail);
      setOrderType(plan.orderType);
      setIsTakeawayBuzzer(Boolean(plan.isBuzzer));
      setTicketBuzzerNumber(String(plan.buzzerNumber || "").trim());
      setIsCheckPaid(false);
      setIsResumedCheck(true);
      setCheckDiscount(plan.checkDiscount);
      setQrSurchargeByOrderId(plan.qrSurcharge?.byOrderId || {});
      setIsOrderTypeMissing(false);
      setIsTablePrefilled(plan.isTablePrefilled);
      painted = true;
      paintedPlan = plan;
      setIsResumingOrder(false);
    };

    const abandonResume = (message) => {
      showDismissibleToast(message || "Could not load held order");
      resumeLoadedRef.current = null;
      openPayAfterResumeRef.current = false;
      router.replace("/pos");
    };

    (async () => {
      try {
        const result = await hydrateResumeOrders(
          orderIds,
          (ids) => fetchPosResumeOrders(ids),
          {
            onOrders: (orders) => {
              if (cancelled) return;
              const plan = planPosResumeApply(orders, { restaurantMode });
              // Stale local rejects stay hidden until the live fetch decides.
              if (!plan.ok) return;
              applyPlan(plan);
            },
          },
        );
        if (cancelled) return;

        const networkFailed = !result?.success || !result.orders?.length;
        if (networkFailed) {
          if (painted) {
            if (
              openPayAfterResumeRef.current &&
              paintedPlan?.hasActiveUnpaidPos &&
              paintedPlan.checkOrderIds?.length > 0
            ) {
              setIsPaymentDrawerOpen(true);
            }
            openPayAfterResumeRef.current = false;
            router.replace("/pos");
            return;
          }
          abandonResume(result?.error);
          return;
        }

        const plan = planPosResumeApply(result.orders, { restaurantMode });
        if (!plan.ok) {
          abandonResume(plan.error);
          return;
        }
        if (!painted) applyPlan(plan);

        if (
          openPayAfterResumeRef.current &&
          plan.hasActiveUnpaidPos &&
          plan.checkOrderIds?.length > 0
        ) {
          setIsPaymentDrawerOpen(true);
        }
        openPayAfterResumeRef.current = false;
        router.replace("/pos");
      } catch (error) {
        if (cancelled) return;
        if (painted) {
          openPayAfterResumeRef.current = false;
          router.replace("/pos");
          return;
        }
        abandonResume(error?.message);
      } finally {
        if (!cancelled) setIsResumingOrder(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    resumeParam,
    payParam,
    menuContent,
    router,
    isTrainingMode,
    restaurantMode,
  ]);

  useLayoutEffect(() => {
    if (resumeParam) return;

    if (tableNameFromUrl) {
      setTableNumber(tableNameFromUrl);
      setOrderType(orderTypeFromUrl);
      setIsTablePrefilled(true);
      setIsOrderTypeMissing(false);
      tablePrefilledRef.current = tableNameFromUrl;
      router.replace("/pos");
      return;
    }

    if (!orderTypeParam) return;
    const fromParam = resolveOrderTypeFromParam(orderTypeParam);
    if (!fromParam) return;
    if (fromParam === "takeaway" && !dataLoaded) return;
    router.replace("/pos");
    if (fromParam === "takeaway" && takeawayStartChoiceRequired) {
      setPendingTakeaway({ tableNumber: "" });
      setChoiceOrderType(takeawayDineInChoiceEnabled ? "dine-in" : "takeaway");
      setIsTakeawayChoiceOpen(true);
      return;
    }
    if (fromParam === "takeaway" && takeawayDineInChoiceEnabled) {
      setPendingTakeaway({ tableNumber: "" });
      setChoiceOrderType("dine-in");
      setIsTakeawayChoiceOpen(true);
      return;
    }
    if (fromParam === "takeaway" && takeawayBuzzerOnlyRequired) {
      setPendingTakeaway({ tableNumber: "" });
      setIsTakeawayBuzzerDrawerOpen(true);
      return;
    }
    if (fromParam === "takeaway" && takeawayDetailsRequired) {
      setPendingTakeaway({ tableNumber: "" });
      setIsTakeawayCustomerDrawerOpen(true);
      return;
    }
    setOrderType(fromParam);
    setIsOrderTypeMissing(false);
  }, [
    resumeParam,
    tableNameFromUrl,
    orderTypeFromUrl,
    orderTypeParam,
    router,
    dataLoaded,
    takeawayDetailsRequired,
    takeawayStartChoiceRequired,
    takeawayBuzzerOnlyRequired,
    takeawayDineInChoiceEnabled,
  ]);

  useEffect(() => {
    if (tabs.length === 0) {
      setSelectedTabId(null);
      return;
    }
    const stillExists = tabs.some((tab) => tab.id === selectedTabId);
    if (!stillExists) {
      setSelectedTabId(tabs[0].id);
    }
  }, [tabs, selectedTabId]);

  useEffect(() => {
    const nextIndex = tabs.findIndex((tab) => tab.id === selectedTabId);
    if (nextIndex < 0) return;

    const prevIndex = prevSelectedTabIndexRef.current;
    if (prevIndex >= 0 && nextIndex !== prevIndex) {
      setPanelTransitionDirection(nextIndex > prevIndex ? 1 : -1);
    } else {
      setPanelTransitionDirection(0);
    }

    prevSelectedTabIndexRef.current = nextIndex;
  }, [selectedTabId, tabs]);

  const selectedTab = tabs.find((tab) => tab.id === selectedTabId) || null;
  const selectedTabIndex = tabs.findIndex((tab) => tab.id === selectedTabId);
  const selectedRows = selectedTab?.rows || [];
  const isViewOnly = isCheckPaid;
  const resolvedTableNumber = tableNameFromUrl || tableNumber;
  const resolvedTableNames = parsePosTableNames(resolvedTableNumber);
  const resolvedPrimaryTable = resolvedTableNames[0] || "";
  const resolvedOrderType = orderTypeFromUrl || orderType;
  const isTableFromMap = Boolean(tableNameFromUrl);
  const isTableNumberLocked = isTablePrefilled || isTableFromMap;
  const disableTableNumberInput =
    isTableNumberLocked || (isResumedCheck && Boolean(resolvedTableNumber));
  const isTableFieldLocked = isViewOnly;
  /**
   * Ignore order-header keypad opens once an order type is selected
   * (takeaway or dine-in from the map button, seated table, etc.).
   * Style unchanged — click is a no-op only.
   */
  const ignoreOrderHeaderKeypadClick = Boolean(resolvedOrderType);
  const awaitingOrderType = !resolvedOrderType && !isTableFieldLocked;
  const hasCustomerInfo = Boolean(customerName.trim() || customerPhone.trim());
  const showTicketBuzzerButton =
    resolvedOrderType === "dine-in" &&
    !isTakeawayBuzzer &&
    (Boolean(posConfig.dineInUseBuzzer) ||
      Boolean(String(ticketBuzzerNumber || "").trim()));
  const showTakeawayBuzzerButton =
    takeawayUseBuzzer && resolvedOrderType === "takeaway";
  const headerBuzzerNumber = showTakeawayBuzzerButton
    ? isTakeawayBuzzer
      ? String(resolvedTableNumber || "").trim()
      : ""
    : String(ticketBuzzerNumber || "").trim();
  const showHeaderBuzzerButton =
    showTicketBuzzerButton || showTakeawayBuzzerButton;

  const orderHeader = (() => {
    const tableValue = resolvedTableNumber || "--";
    const dineInTicketBuzzer = String(ticketBuzzerNumber || "").trim();
    if (!resolvedOrderType) {
      if (isOrderTypeMissing) {
        return {
          kindLabel: "Order",
          valueLabel: "--",
          typeLabel: "SELECT ORDER TYPE",
          isPrompt: true,
          isError: true,
        };
      }
      if (resolvedTableNumber) {
        return {
          kindLabel: "Table",
          valueLabel: resolvedTableNumber,
          typeLabel: "DINE IN or TAKE AWAY",
          isPrompt: true,
          isError: false,
        };
      }
      return {
        kindLabel: "Order",
        valueLabel: "--",
        typeLabel: "DINE IN or TAKE AWAY",
        isPrompt: true,
        isError: false,
      };
    }
    if (resolvedOrderType === "dine-in") {
      // Table seat wins; ticket buzzer is the side chip when dine-in Use buzzer is on.
      if (resolvedTableNumber) {
        return {
          kindLabel: "Table",
          valueLabel: resolvedTableNumber,
          typeLabel: "DINE-IN",
          isPrompt: false,
          isError: false,
        };
      }
      // No map table (e.g. Takeaway start → dine-in + buzzer): show buzzer as identity.
      if (dineInTicketBuzzer) {
        return {
          kindLabel: "Buzzer",
          valueLabel: dineInTicketBuzzer,
          typeLabel: "DINE-IN",
          isPrompt: false,
          isError: false,
        };
      }
      return {
        kindLabel: "Table",
        valueLabel: "--",
        typeLabel: "DINE-IN",
        isPrompt: false,
        isError: false,
      };
    }
    if (resolvedOrderType === "buzzer") {
      return {
        kindLabel: "Buzzer",
        valueLabel: tableValue,
        typeLabel: "BUZZER",
        isPrompt: false,
        isError: false,
      };
    }
    if (resolvedOrderType === "takeaway") {
      if (isTakeawayBuzzer && resolvedTableNumber) {
        return {
          kindLabel: "Buzzer",
          valueLabel: resolvedTableNumber,
          typeLabel: "TAKEAWAY",
          isPrompt: false,
          isError: false,
        };
      }
      if (hasTakeawayTableReference(resolvedTableNumber)) {
        return {
          kindLabel: "Table",
          valueLabel: resolvedTableNumber,
          typeLabel: "TAKEAWAY",
          isPrompt: false,
          isError: false,
        };
      }
      if (customerName.trim()) {
        return {
          kindLabel: "Takeaway",
          valueLabel: customerName.trim(),
          typeLabel: "TAKEAWAY",
          isPrompt: false,
          isError: false,
        };
      }
      return {
        kindLabel: "Takeaway",
        valueLabel: "--",
        typeLabel: "TAKEAWAY",
        isPrompt: false,
        isError: false,
      };
    }
    if (resolvedOrderType === "delivery") {
      return {
        kindLabel: "Delivery",
        valueLabel: resolvedTableNumber || "--",
        typeLabel: "DELIVERY",
        isPrompt: false,
        isError: false,
      };
    }
    return {
      kindLabel: "Table",
      valueLabel: tableValue,
      typeLabel: "DINE-IN",
      isPrompt: false,
      isError: false,
    };
  })();

  const tableOpenStartedAt = useMemo(() => {
    if (!tableTimerEnabled || resolvedOrderType !== "dine-in") return null;
    return startedAtForTableNames(openTableRounds, resolvedTableNames);
  }, [
    tableTimerEnabled,
    resolvedOrderType,
    openTableRounds,
    resolvedTableNames,
  ]);

  useEffect(() => {
    if (!tableTimerEnabled) {
      setOpenTableRounds([]);
      return;
    }
    let cancelled = false;

    async function loadOpenRounds() {
      try {
        const result = await fetchManualOpenTables();
        if (!cancelled && result?.success) {
          setOpenTableRounds(result.rounds || []);
        }
      } catch {
        // The table label still works if the timer cannot be loaded.
      }
    }

    void loadOpenRounds();
    const intervalId = setInterval(() => {
      void loadOpenRounds();
    }, 15_000);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [tableTimerEnabled, resolvedPrimaryTable, checkOrderIds.length]);

  function registerEnteringLine(lineId) {
    setEnteringLineIds((prev) => {
      const next = new Set(prev);
      next.add(lineId);
      return next;
    });
  }

  function clearEnteringLine(lineId) {
    setEnteringLineIds((prev) => {
      if (!prev.has(lineId)) return prev;
      const next = new Set(prev);
      next.delete(lineId);
      return next;
    });
  }

  function addConfiguredLine(
    item,
    variantsPayload,
    modifiersPayload,
    unitPrice,
    { forceNewLine = false } = {},
  ) {
    const basePrice = computeLineBasePrice(
      variantsPayload,
      Number(item.price || 0),
    );
    const configKey = cartConfigKey(variantsPayload, modifiersPayload);
    setCartLines((prev) => {
      if (!forceNewLine) {
        const existingIndex = prev.findIndex(
          (line) =>
            line.itemId === item.id &&
            line.configKey === configKey &&
            isSendableCartLine(line),
        );
        if (existingIndex >= 0) {
          return prev.map((line, index) =>
            index === existingIndex
              ? { ...line, quantity: (line.quantity || 1) + 1 }
              : line,
          );
        }
      }
      const lineId = `${item.id}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;
      registerEnteringLine(lineId);
      return [
        {
          lineId,
          itemId: item.id,
          title: item.title || "Untitled",
          basePrice,
          price: unitPrice,
          quantity: 1,
          selectedVariants: variantsPayload,
          selectedModifiers: modifiersPayload,
          configKey,
        },
        ...prev,
      ];
    });
  }

  function buildLineFromSelections(item, variantMap, modifierMap) {
    const variantsPayload = buildSelectedVariantsPayload(item, variantMap);
    const modifiersPayload = buildSelectedModifiersPayload(
      item,
      modifierMap,
      globalModifiers || {},
    );
    const basePrice = computeLineBasePrice(
      variantsPayload,
      Number(item.price || 0),
    );
    const price = computeLineUnitPrice(
      basePrice,
      modifiersPayload,
      item,
      storeProfile?.timezone,
    );
    const configKey = cartConfigKey(variantsPayload, modifiersPayload);
    return {
      variantsPayload,
      modifiersPayload,
      basePrice,
      price,
      configKey,
    };
  }

  function closeCustomization() {
    if (customizingItem) {
      setPanelTransitionDirection(-1);
    }
    setCustomizingItem(null);
    setCustomizingLineId(null);
    setSelectedVariants({});
    setSelectedModifiers({});
  }

  function openCustomization(item) {
    setPanelTransitionDirection(1);
    const variantMap = buildDefaultVariantSelections(
      item,
      globalVariants || {},
    );
    const modifierMap = buildDefaultModifierSelections(
      item,
      globalModifiers || {},
    );
    const built = buildLineFromSelections(item, variantMap, modifierMap);
    const lineId = `${item.id}-${Date.now()}`;
    registerEnteringLine(lineId);

    setCartLines((prev) => [
      {
        lineId,
        itemId: item.id,
        title: item.title || "Untitled",
        basePrice: built.basePrice,
        price: built.price,
        quantity: 1,
        selectedVariants: built.variantsPayload,
        selectedModifiers: built.modifiersPayload,
        configKey: built.configKey,
      },
      ...prev,
    ]);

    setCustomizingLineId(lineId);
    setCustomizingItem(item);
    setSelectedVariants(variantMap);
    setSelectedModifiers(modifierMap);
  }

  function syncCustomizingLine(variantMap, modifierMap) {
    if (!customizingItem || !customizingLineId) return;
    const activeLine = cartLines.find(
      (line) => line.lineId === customizingLineId,
    );
    if (
      isSentCartLine(activeLine) ||
      isCancelledCartLine(activeLine) ||
      isQrCounterEditableCartLine(activeLine)
    ) {
      return;
    }
    const built = buildLineFromSelections(
      customizingItem,
      variantMap,
      modifierMap,
    );
    setCartLines((prev) =>
      prev.map((line) => {
        if (line.lineId !== customizingLineId) return line;
        return refreshLinePricing(
          line,
          built.variantsPayload,
          built.modifiersPayload,
        );
      }),
    );
  }

  function handleCartLineOptionsOpenChange(lineId, open) {
    setOptionsLineId((current) => {
      if (open) return lineId;
      return current === lineId ? null : current;
    });
  }

  function handleCartLineOptionsClick(lineId) {
    setOptionsLineId(null);
    setNoteLineId(lineId);
  }

  function handleCloseItemNoteDrawer() {
    setNoteLineId(null);
  }

  function handleSaveItemNote({ note, isTakeaway }) {
    if (!noteLineId) return;
    const nextNote = String(note || "").trim();
    const nextIsTakeaway = Boolean(isTakeaway);
    setCartLines((prev) =>
      prev.map((line) =>
        line.lineId === noteLineId
          ? {
              ...line,
              notes: nextNote || undefined,
              isTakeaway: nextIsTakeaway ? true : undefined,
            }
          : line,
      ),
    );
  }

  function handleSelectCartLine(lineId) {
    if (isViewOnly) return;
    setOptionsLineId(null);
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!line || !isOpenCartLine(line)) return;
    // QR counter lines: qty/remove only (variants stay as ordered).
    if (isQrCounterEditableCartLine(line)) {
      closeCustomization();
      return;
    }

    const item = itemsById.get(line.itemId);
    if (!item || !itemHasCustomizableOptions(item, globalModifiers || {})) {
      closeCustomization();
      return;
    }

    const maps = selectionMapsFromLine(line, item);
    const nextIndex = cartLines.findIndex((entry) => entry.lineId === lineId);
    const prevIndex = customizingLineId
      ? cartLines.findIndex((entry) => entry.lineId === customizingLineId)
      : -1;

    if (prevIndex >= 0 && nextIndex !== prevIndex) {
      setPanelTransitionDirection(nextIndex > prevIndex ? 1 : -1);
    } else {
      setPanelTransitionDirection(1);
    }

    setCustomizingLineId(lineId);
    setCustomizingItem(item);
    setSelectedVariants(maps.selectedVariants);
    setSelectedModifiers(maps.selectedModifiers);
    setIsMobileOrderDrawerOpen(false);
  }

  function handleOpenSoldOutModal(item) {
    if (!item?.id) return;
    setSoldOutItemId(item.id);
  }

  function handleAddItem(item) {
    if (isViewOnly) return;
    if (itemNeedsCustomization(item, globalModifiers || {})) {
      openCustomization(item);
      return;
    }

    closeCustomization();
    const variantMap = buildDefaultVariantSelections(
      item,
      globalVariants || {},
    );
    const modifierMap = buildDefaultModifierSelections(
      item,
      globalModifiers || {},
    );
    const built = buildLineFromSelections(item, variantMap, modifierMap);
    addConfiguredLine(
      item,
      built.variantsPayload,
      built.modifiersPayload,
      built.price,
    );
  }

  function handleAddItemAsNewLine(item) {
    if (isViewOnly) return;
    closeCustomization();
    const variantMap = buildDefaultVariantSelections(
      item,
      globalVariants || {},
    );
    const modifierMap = buildDefaultModifierSelections(
      item,
      globalModifiers || {},
    );
    const built = buildLineFromSelections(item, variantMap, modifierMap);
    addConfiguredLine(
      item,
      built.variantsPayload,
      built.modifiersPayload,
      built.price,
      { forceNewLine: true },
    );
  }

  function handleTabClick(tabId) {
    if (customizingItem) closeCustomization();
    setMenuSearchQuery("");
    setSelectedTabId(tabId);
    const tab = tabs.find((entry) => entry.id === tabId);
    if (tab?.openItem === true && !isViewOnly) {
      setOpenItemTab(tab);
    } else {
      setOpenItemTab(null);
    }
  }

  function addOpenItemLine({ name, price }) {
    if (isViewOnly || !openItemTab) return;
    const lineId = `open-${Date.now()}`;
    const itemGroupId =
      typeof openItemTab.itemGroupId === "string"
        ? openItemTab.itemGroupId.trim()
        : "";
    registerEnteringLine(lineId);
    setCartLines((prev) => [
      {
        lineId,
        itemId: `open-item:${lineId}`,
        title: name,
        basePrice: price,
        price,
        quantity: 1,
        selectedVariants: [],
        selectedModifiers: [],
        configKey: `open:${lineId}`,
        ...(itemGroupId ? { itemGroupId } : null),
      },
      ...prev,
    ]);
  }

  function handleSelectVariant(groupId, optionId) {
    setSelectedVariants((prev) => {
      const next = { ...prev, [groupId]: optionId };
      syncCustomizingLine(next, selectedModifiers);
      return next;
    });
  }

  function handleToggleModifier(groupKey, optionId, maxSelection) {
    setSelectedModifiers((prev) => {
      const current = prev[groupKey] || [];
      const isSelected = current.includes(optionId);
      let nextGroup;

      if (maxSelection === 1) {
        nextGroup = isSelected ? [] : [optionId];
      } else if (isSelected) {
        nextGroup = current.filter((id) => id !== optionId);
      } else if (
        maxSelection &&
        maxSelection > 0 &&
        current.length >= maxSelection
      ) {
        nextGroup = [...current.slice(1), optionId];
      } else {
        nextGroup = [...current, optionId];
      }

      const next = { ...prev, [groupKey]: nextGroup };
      syncCustomizingLine(selectedVariants, next);
      return next;
    });
  }

  function handleQtyClick(lineId) {
    if (isViewOnly) return;
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!line || !isOpenCartLine(line)) return;
    setKeypadDrawer({
      mode: "quantity",
      lineId,
      initialNumber: String(line?.quantity || 1),
    });
  }

  function dropCartLineLocally(lineId) {
    setCartLines((prev) => prev.filter((entry) => entry.lineId !== lineId));
    if (lineId === customizingLineId) closeCustomization();
    if (lineId === optionsLineId) setOptionsLineId(null);
    if (lineId === noteLineId) setNoteLineId(null);
    if (lineId === priceEditLineId) setPriceEditLineId(null);
  }

  function dropOrderFromCheck(orderId) {
    const id = String(orderId || "").trim();
    if (!id) return;
    setCartLines((prev) =>
      prev.filter((entry) => String(entry.sourceOrderId || "").trim() !== id),
    );
    setCheckOrderIds((prev) =>
      prev.filter((entry) => String(entry || "").trim() !== id),
    );
    setActiveOrderId((current) =>
      String(current || "").trim() === id ? null : current,
    );
    setQrSurchargeByOrderId((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function persistCounterQrLineEdit(line, payload) {
    const orderId = String(line?.sourceOrderId || "").trim();
    if (!orderId) {
      return { success: false, error: "Missing order reference" };
    }
    if (isTrainingMode) {
      return {
        success: false,
        error: "QR order edits are not available in training mode",
      };
    }

    const sourceLineId = String(line.sourceLineId || "").trim();
    const body = {
      orderId,
      ...payload,
    };
    // Always include itemIndex — QR storefront lines often have no stored lineId
    // (resume uses a synthetic sourceLineId). Server prefers a real lineId match.
    if (line.sourceItemIndex != null) {
      body.itemIndex = line.sourceItemIndex;
    }
    if (sourceLineId) {
      body.lineId = sourceLineId;
    }

    return editCounterQrOrderItem(body);
  }

  function syncQrSurchargeFromOrder(order) {
    const id = String(order?._id || "").trim();
    if (!id) return;
    setQrSurchargeByOrderId((prev) => ({
      ...prev,
      [id]: {
        surchargeTotal: Math.round(Number(order.surchargeTotal || 0) * 100) / 100,
        surcharges: Array.isArray(order.surcharges) ? order.surcharges : [],
      },
    }));
  }

  function reindexQrCartLinesForOrder(orderId, removedLineId) {
    const id = String(orderId || "").trim();
    if (!id) return;
    setCartLines((prev) => {
      const remainingForOrder = prev
        .filter(
          (entry) =>
            String(entry.sourceOrderId || "").trim() === id &&
            entry.lineId !== removedLineId,
        )
        .sort(
          (a, b) =>
            Number(a.sourceItemIndex || 0) - Number(b.sourceItemIndex || 0),
        );
      const nextIndexByLineId = new Map(
        remainingForOrder.map((entry, index) => [entry.lineId, index]),
      );
      return prev
        .filter((entry) => entry.lineId !== removedLineId)
        .map((entry) => {
          if (String(entry.sourceOrderId || "").trim() !== id) return entry;
          const nextIndex = nextIndexByLineId.get(entry.lineId);
          return nextIndex == null
            ? entry
            : { ...entry, sourceItemIndex: nextIndex };
        });
    });
    if (removedLineId === customizingLineId) closeCustomization();
    if (removedLineId === optionsLineId) setOptionsLineId(null);
    if (removedLineId === noteLineId) setNoteLineId(null);
  }

  async function handleRemoveLine(lineId) {
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (isViewOnly || !isOpenCartLine(line)) return;

    if (isQrCounterEditableCartLine(line)) {
      try {
        const result = await persistCounterQrLineEdit(line, {
          action: "remove",
        });
        if (!result?.success) {
          showDismissibleToast(result?.error || "Failed to remove item");
          return;
        }
        if (result.cancelledOrder) {
          dropOrderFromCheck(line.sourceOrderId);
          toast.success("Order cancelled — all items removed");
          return;
        }
        syncQrSurchargeFromOrder(result.order);
        reindexQrCartLinesForOrder(line.sourceOrderId, lineId);
        toast.success("Item removed");
      } catch (error) {
        showDismissibleToast(error?.message || "Failed to remove item");
      }
      return;
    }

    dropCartLineLocally(lineId);
  }

  function refreshLinePricing(line, selectedVariants, selectedModifiers) {
    const configKey = cartConfigKey(selectedVariants, selectedModifiers);
    if (
      line.isManualPrice &&
      !didVariantSelectionChange(line.selectedVariants, selectedVariants)
    ) {
      return applyManualBaseLinePricing(
        line,
        selectedVariants,
        selectedModifiers,
        configKey,
      );
    }

    const item = itemsById.get(line.itemId);
    const basePrice = computeLineBasePrice(
      selectedVariants,
      Number(item?.price || line.basePrice || 0),
    );
    const price = computeLineUnitPrice(
      basePrice,
      selectedModifiers,
      item,
      storeProfile?.timezone,
    );
    const { isManualPrice: _isManualPrice, ...rest } =
      stripCartLineDiscountFields(line);
    return {
      ...rest,
      selectedVariants,
      selectedModifiers,
      basePrice,
      price,
      configKey,
    };
  }

  function handleRemoveVariant(lineId, optionId) {
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!isOpenCartLine(line) || isQrCounterEditableCartLine(line)) return;
    setCartLines((prev) =>
      prev.map((line) => {
        if (line.lineId !== lineId) return line;
        const selectedVariantsNext = (line.selectedVariants || []).filter(
          (variant) => variant.optionId !== optionId,
        );
        return refreshLinePricing(
          line,
          selectedVariantsNext,
          line.selectedModifiers || [],
        );
      }),
    );

    if (lineId === customizingLineId) {
      setSelectedVariants((prev) => {
        const next = { ...prev };
        Object.entries(next).forEach(([groupId, id]) => {
          if (id === optionId) delete next[groupId];
        });
        return next;
      });
    }
  }

  function handleRemoveModifier(lineId, optionId) {
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!isOpenCartLine(line) || isQrCounterEditableCartLine(line)) return;
    setCartLines((prev) =>
      prev.map((line) => {
        if (line.lineId !== lineId) return line;
        const selectedModifiersNext = (line.selectedModifiers || []).filter(
          (modifier) => modifier.optionId !== optionId,
        );
        return refreshLinePricing(
          line,
          line.selectedVariants || [],
          selectedModifiersNext,
        );
      }),
    );

    if (lineId === customizingLineId) {
      setSelectedModifiers((prev) => {
        const next = {};
        Object.entries(prev).forEach(([groupKey, ids]) => {
          next[groupKey] = (ids || []).filter((id) => id !== optionId);
        });
        return next;
      });
    }
  }

  function handleTableConfirm({ number, orderType: nextOrderType }) {
    if (isViewOnly) return;
    const nextTableNumber = disableTableNumberInput
      ? resolvedTableNumber
      : number;

    if (nextOrderType === "takeaway") {
      const tableRef = String(nextTableNumber || "").trim();
      if (
        hasTakeawayTableReference(tableRef) ||
        (!takeawayDetailsRequired &&
          !takeawayStartChoiceRequired &&
          !takeawayBuzzerOnlyRequired)
      ) {
        setTableNumber(tableRef);
        setOrderType("takeaway");
        setIsTakeawayBuzzer(false);
        setIsOrderTypeMissing(false);
        setPendingTakeaway(null);
        return;
      }
      setPendingTakeaway({
        tableNumber: nextTableNumber || "",
      });
      if (takeawayStartChoiceRequired && !hasTakeawayTableReference(tableRef)) {
        setChoiceOrderType("dine-in");
        setIsTakeawayChoiceOpen(true);
        return;
      }
      if (takeawayBuzzerOnlyRequired && !hasTakeawayTableReference(tableRef)) {
        setIsTakeawayBuzzerDrawerOpen(true);
        return;
      }
      setIsTakeawayCustomerDrawerOpen(true);
      return;
    }

    setTableNumber(nextTableNumber || "");
    setOrderType(nextOrderType || null);
    if (nextOrderType) setIsOrderTypeMissing(false);
    if (
      nextOrderType === "dine-in" &&
      dineInRequireBuzzer &&
      !String(ticketBuzzerNumber || "").trim()
    ) {
      setIsTicketBuzzerDrawerOpen(true);
    }
  }

  function selectedStartOrderType() {
    if (!takeawayDineInChoiceEnabled) return "takeaway";
    return choiceOrderType === "dine-in" ? "dine-in" : "takeaway";
  }

  function resolveChoiceOrderType(nextOrderType) {
    if (nextOrderType === "dine-in" || nextOrderType === "takeaway") {
      return nextOrderType;
    }
    return choiceOrderType === "dine-in" ? "dine-in" : "takeaway";
  }

  function applyPendingTableNumber() {
    const pending = pendingTakeaway;
    if (pending && pending.tableNumber != null && pending.tableNumber !== "") {
      setTableNumber(pending.tableNumber);
    }
  }

  function handleConfirmChoiceOrderType(nextOrderType) {
    const selected = resolveChoiceOrderType(nextOrderType);
    setChoiceOrderType(selected);
    setIsTakeawayChoiceOpen(false);
    applyPendingTableNumber();
    setOrderType(selected);
    setIsOrderTypeMissing(false);
    setIsTakeawayBuzzer(false);
    setPendingTakeaway(null);
    if (
      selected === "dine-in" &&
      dineInRequireBuzzer &&
      !String(ticketBuzzerNumber || "").trim()
    ) {
      setIsTicketBuzzerDrawerOpen(true);
    }
  }

  /**
   * Order-type-aware buzzer apply:
   * - takeaway → isBuzzer + number in `table`
   * - dine-in → ticket buzzer only (never isTakeawayBuzzer / table seat)
   */
  function applyBuzzerForOrderType(selectedOrderType, number) {
    const buzzer = String(number || "").trim();
    if (!buzzer) return false;
    if (selectedOrderType === "takeaway") {
      setTableNumber(buzzer);
      setIsTakeawayBuzzer(true);
      setOrderType("takeaway");
      return true;
    }
    applyPendingTableNumber();
    setIsTakeawayBuzzer(false);
    setTicketBuzzerNumber(buzzer);
    setOrderType("dine-in");
    return true;
  }

  function handleConfirmChoiceBuzzer({ orderType: nextOrderType, number }) {
    const selected = resolveChoiceOrderType(nextOrderType);
    if (!applyBuzzerForOrderType(selected, number)) return;
    setChoiceOrderType(selected);
    setIsTakeawayChoiceOpen(false);
    setIsOrderTypeMissing(false);
    setPendingTakeaway(null);
  }

  function handleConfirmChoiceCustomer({
    orderType: nextOrderType,
    name,
    phone,
    email,
  }) {
    const selected = resolveChoiceOrderType(nextOrderType);
    setChoiceOrderType(selected);
    applyPendingTableNumber();
    setCustomerName(String(name || "").trim());
    setCustomerPhone(String(phone || "").trim());
    setCustomerEmail(String(email || "").trim());
    setIsTakeawayBuzzer(false);
    setOrderType(selected);
    setIsOrderTypeMissing(false);
    setIsTakeawayChoiceOpen(false);
    setPendingTakeaway(null);
    if (
      selected === "dine-in" &&
      dineInRequireBuzzer &&
      !String(ticketBuzzerNumber || "").trim()
    ) {
      setIsTicketBuzzerDrawerOpen(true);
    }
  }

  function handleOpenCustomerInfo() {
    setIsTakeawayCustomerDrawerOpen(true);
  }

  function handleTakeawayCustomerConfirm({ name, phone, email }) {
    const pending = pendingTakeaway;
    if (pending && pending.tableNumber != null && pending.tableNumber !== "") {
      setTableNumber(pending.tableNumber);
    }
    setCustomerName(String(name || "").trim());
    setCustomerPhone(String(phone || "").trim());
    setCustomerEmail(String(email || "").trim());
    setIsTakeawayBuzzer(false);
    if (pending) {
      setOrderType(selectedStartOrderType());
      setIsOrderTypeMissing(false);
    }
    setIsTakeawayCustomerDrawerOpen(false);
    setIsTakeawayChoiceOpen(false);
    setPendingTakeaway(null);
  }

  function handleTakeawayCustomerClose() {
    setIsTakeawayCustomerDrawerOpen(false);
    setPendingTakeaway(null);
  }

  function handleTakeawayCustomerCancel() {
    if (takeawayStartChoiceRequired && pendingTakeaway) {
      setIsTakeawayCustomerDrawerOpen(false);
      setIsTakeawayChoiceOpen(true);
      return;
    }
    handleLogoHome();
  }

  function handleTakeawayChoiceCancel() {
    const hasStartedOrder =
      cartLines.length > 0 ||
      Boolean(activeOrderId) ||
      checkOrderIds.length > 0;
    setIsTakeawayChoiceOpen(false);
    setIsTakeawayBuzzerDrawerOpen(false);
    setIsTakeawayCustomerDrawerOpen(false);
    if (hasStartedOrder) {
      setPendingTakeaway(null);
      return;
    }
    handleLogoHome();
  }

  function handleChooseTakeawayCustomer() {
    setIsTakeawayChoiceOpen(false);
    setIsTakeawayCustomerDrawerOpen(true);
  }

  function handleChooseTakeawayBuzzer() {
    setIsTakeawayChoiceOpen(false);
    setIsTakeawayBuzzerDrawerOpen(true);
  }

  function handleTakeawayBuzzerCancel() {
    setIsTakeawayBuzzerDrawerOpen(false);
    if (takeawayStartChoiceRequired && pendingTakeaway) {
      setIsTakeawayChoiceOpen(true);
      return;
    }
    if (takeawayBuzzerOnlyRequired && pendingTakeaway) {
      const hasStartedOrder =
        cartLines.length > 0 ||
        Boolean(activeOrderId) ||
        checkOrderIds.length > 0;
      if (!hasStartedOrder) {
        setPendingTakeaway(null);
        handleLogoHome();
      }
    }
  }

  function handleTakeawayBuzzerConfirm(number) {
    const selected = pendingTakeaway
      ? selectedStartOrderType()
      : resolvedOrderType === "dine-in"
        ? "dine-in"
        : "takeaway";
    if (!applyBuzzerForOrderType(selected, number)) return;
    setIsOrderTypeMissing(false);
    setIsTakeawayBuzzerDrawerOpen(false);
    setIsTakeawayChoiceOpen(false);
    setPendingTakeaway(null);
  }

  function nudgeTableFieldForMissingOrderType() {
    setIsOrderTypeMissing(true);
    setTableFieldShakeKey((key) => key + 1);
  }

  async function handleQuantityConfirm({ quantity }) {
    const lineId = keypadDrawer?.lineId;
    if (!lineId) return;

    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!isOpenCartLine(line)) return;

    if (isQrCounterEditableCartLine(line)) {
      const qrQty = Math.floor(Number(quantity) || 0);
      if (!qrQty || qrQty <= 0) {
        await handleRemoveLine(lineId);
        return;
      }
      try {
        const result = await persistCounterQrLineEdit(line, {
          action: "setQuantity",
          quantity: qrQty,
        });
        if (!result?.success) {
          showDismissibleToast(result?.error || "Failed to update quantity");
          return;
        }
        syncQrSurchargeFromOrder(result.order);
        setCartLines((prev) =>
          prev.map((entry) =>
            entry.lineId === lineId ? { ...entry, quantity: qrQty } : entry,
          ),
        );
      } catch (error) {
        showDismissibleToast(error?.message || "Failed to update quantity");
      }
      return;
    }

    const posQty = Math.round(Number(quantity) * 100) / 100;
    if (!Number.isFinite(posQty) || posQty < 0.01) {
      dropCartLineLocally(lineId);
      return;
    }

    setCartLines((prev) =>
      prev.map((entry) =>
        entry.lineId === lineId ? { ...entry, quantity: posQty } : entry,
      ),
    );
  }

  function handleKeypadConfirm(payload) {
    if (keypadDrawer?.mode === "quantity") {
      void handleQuantityConfirm(payload);
      return;
    }
    handleTableConfirm(payload);
  }

  function handleClearOrder() {
    setCartLines([]);
    setSplitPaidUnitIds([]);
    setActiveOrderId(null);
    setCheckOrderIds([]);
    setPosCheckId(null);
    setTaxInvoiceNo("");
    taxInvoiceNoRef.current = "";
    salePersistedRef.current = false;
    splitTenderPersistedRef.current = false;
    setIsCheckPaid(false);
    setIsResumedCheck(false);
    setIsOrderTypeMissing(false);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerEmail("");
    setIsTakeawayCustomerDrawerOpen(false);
    setIsTakeawayChoiceOpen(false);
    setIsTakeawayBuzzerDrawerOpen(false);
    setIsTakeawayBuzzer(false);
    setTicketBuzzerNumber("");
    setIsTicketBuzzerDrawerOpen(false);
    setPendingTakeaway(null);
    setCheckDiscount(null);
    setQrSurchargeByOrderId({});
    setDiscountTarget(null);
    setIsDiscountDrawerOpen(false);
    resumeLoadedRef.current = null;
    closeCustomization();
    setOptionsLineId(null);
    setNoteLineId(null);
  }

  function handleOpenDiscountDrawer() {
    if (isViewOnly) return;
    if (cartLines.length === 0) {
      showDismissibleToast("Add items before applying a discount");
      return;
    }
    setDiscountTarget({ type: "check" });
    setIsDiscountDrawerOpen(true);
  }

  function handleCartLineDiscountClick(lineId) {
    if (isViewOnly) return;
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!line || !isOpenCartLine(line) || isQrCounterEditableCartLine(line)) {
      return;
    }
    setOptionsLineId(null);
    setDiscountTarget({ type: "line", lineId });
    setIsDiscountDrawerOpen(true);
  }

  function handleCartLinePriceClick(lineId) {
    if (isViewOnly) return;
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!line || !isOpenCartLine(line) || isQrCounterEditableCartLine(line)) {
      return;
    }
    setOptionsLineId(null);
    setPriceEditLineId(lineId);
  }

  function handleCloseLinePriceModal() {
    setPriceEditLineId(null);
  }

  function handleSaveLinePrice(nextBasePrice) {
    const lineId = priceEditLineId;
    setPriceEditLineId(null);
    if (!lineId) return;

    setCartLines((prev) =>
      prev.map((line) => {
        if (line.lineId !== lineId) return line;
        if (!isOpenCartLine(line) || isQrCounterEditableCartLine(line)) {
          return line;
        }
        return applySavedLineBasePrice(line, nextBasePrice);
      }),
    );
  }

  function handleCloseDiscountDrawer() {
    setIsDiscountDrawerOpen(false);
    setDiscountTarget(null);
  }

  function resolveCheckOrderIds() {
    return checkOrderIds.length > 0
      ? checkOrderIds
      : activeOrderId
        ? [activeOrderId]
        : [];
  }

  async function syncCheckDiscountToServer(discount) {
    const orderIds = resolveCheckOrderIds();
    if (orderIds.length === 0) return { success: true };

    return applyPosCheckDiscount({
      orderIds,
      discountAmount: discount?.discountAmount ?? 0,
      discountPercent: discount?.discountPercent ?? null,
      discountType: discount?.discountType ?? null,
    });
  }

  function applyLineDiscountConfirm(
    lineId,
    { discountAmount, discountPercent, discountType },
  ) {
    setCartLines((prev) =>
      prev.map((line) => {
        if (line.lineId !== lineId) return line;
        if (!isOpenCartLine(line) || isQrCounterEditableCartLine(line)) {
          return line;
        }

        if (discountAmount == null || Number(discountAmount) <= 0) {
          return clearManualLineDiscount(line);
        }

        const preManualUnitPrice =
          line.preManualUnitPrice != null
            ? Number(line.preManualUnitPrice)
            : Number(line.price || 0);
        const quantity = Number(line.quantity) || 1;
        const nextUnit = applyManualLineDiscount({
          unitPrice: preManualUnitPrice,
          quantity,
          discountAmount: Number(discountAmount),
        });

        return {
          ...line,
          preManualUnitPrice,
          price: nextUnit,
          manualDiscount: {
            discountAmount: Number(discountAmount),
            discountPercent:
              discountType === "percent" ? discountPercent : null,
            discountType: discountType || null,
          },
        };
      }),
    );
  }

  async function handleDiscountConfirm({
    discountAmount,
    discountPercent,
    discountType,
  }) {
    const target = discountTarget;
    setIsDiscountDrawerOpen(false);
    setDiscountTarget(null);

    if (target?.type === "line" && target.lineId) {
      applyLineDiscountConfirm(target.lineId, {
        discountAmount,
        discountPercent,
        discountType,
      });
      return;
    }

    const previousDiscount = checkDiscount;
    const nextDiscount =
      discountAmount == null || Number(discountAmount) <= 0
        ? null
        : { discountAmount, discountPercent, discountType };

    setCheckDiscount(nextDiscount);

    const orderIds = resolveCheckOrderIds();
    if (orderIds.length === 0) return;

    const result = await syncCheckDiscountToServer(nextDiscount);
    if (!result?.success) {
      setCheckDiscount(previousDiscount);
      showDismissibleToast(result?.error || "Failed to save discount");
    }
  }

  function handleGoToHeldOrders() {
    navigate("/pos/held");
  }

  function handleTrainingHold() {
    handleClearOrder();
    setTableNumber("");
    setOrderType(null);
    setIsPaymentDrawerOpen(false);
    toast.success("Training check cleared");
  }

  function handleFooterHold() {
    if (isTrainingMode) {
      handleTrainingHold();
      return;
    }
    if (restaurantMode) {
      handleClearOrder();
      setTableNumber("");
      setOrderType(null);
      setIsTablePrefilled(false);
      tablePrefilledRef.current = null;
      setKeypadDrawer(null);
      setIsPaymentDrawerOpen(false);
      navigate(getPosHomePath(menuConfig));
      return;
    }
    handleGoToHeldOrders();
  }

  function handleTrainingPaymentDone() {
    setIsPaymentDrawerOpen(false);
    toast.success("Training payment complete");
  }

  function markCartLinesSentLocally(sentLineIds) {
    setCartLines((prev) =>
      prev.map((line) =>
        sentLineIds.has(line.lineId)
          ? { ...line, kitchenStatus: "sent", isTrainingSent: true }
          : line,
      ),
    );
  }

  function handleLogoHome() {
    handleClearOrder();
    setTableNumber("");
    setOrderType(null);
    setIsTablePrefilled(false);
    tablePrefilledRef.current = null;
    setKeypadDrawer(null);
    setIsPaymentDrawerOpen(false);
    router.replace(getPosHomePath(menuConfig), { scroll: false });
  }

  async function sendUnsentLinesToKitchen({
    showSuccessToast = true,
    forceOnline = false,
  } = {}) {
    if (isViewOnly) {
      return { success: false, error: "Order is view only" };
    }
    if (isSending) {
      return { success: false, error: "Send already in progress" };
    }

    const unsentLines = cartLines.filter(isSendableCartLine);
    if (unsentLines.length === 0) {
      const existingOrderIds =
        checkOrderIds.length > 0
          ? checkOrderIds
          : activeOrderId
            ? [activeOrderId]
            : [];
      return { success: true, orderIds: existingOrderIds, skipped: true };
    }

    const mappedOrderType = mapPosOrderType(resolvedOrderType);
    if (!mappedOrderType) {
      nudgeTableFieldForMissingOrderType();
      return {
        success: false,
        validationBlocked: true,
        error: "Choose dine in or take away before sending",
      };
    }

    const missingTakeawayName = takeawayRequireName && !customerName.trim();
    const missingTakeawayPhone = takeawayRequirePhone && !customerPhone.trim();
    if (
      resolvedOrderType === "takeaway" &&
      !hasTakeawayTableReference(resolvedTableNumber) &&
      (missingTakeawayName || missingTakeawayPhone)
    ) {
      setPendingTakeaway({
        tableNumber: resolvedTableNumber || "",
      });
      if (takeawayStartChoiceRequired) setIsTakeawayChoiceOpen(true);
      else if (takeawayBuzzerOnlyRequired) setIsTakeawayBuzzerDrawerOpen(true);
      else setIsTakeawayCustomerDrawerOpen(true);
      return {
        success: false,
        validationBlocked: true,
      };
    }

    if (
      resolvedOrderType === "takeaway" &&
      takeawayBuzzerOnlyRequired &&
      !hasTakeawayTableReference(resolvedTableNumber) &&
      !isTakeawayBuzzer
    ) {
      setPendingTakeaway({
        tableNumber: resolvedTableNumber || "",
      });
      setIsTakeawayBuzzerDrawerOpen(true);
      return {
        success: false,
        validationBlocked: true,
        error: "Enter a buzzer number before sending",
      };
    }

    if (
      resolvedOrderType === "dine-in" &&
      dineInRequireBuzzer &&
      !String(ticketBuzzerNumber || "").trim()
    ) {
      setIsTicketBuzzerDrawerOpen(true);
      showDismissibleToast("Enter a buzzer number for dine-in");
      return {
        success: false,
        validationBlocked: true,
        error: "Enter a buzzer number before sending",
      };
    }

    setIsSending(true);
    try {
      const sentLineIds = new Set(unsentLines.map((line) => line.lineId));

      if (isTrainingMode) {
        const mockOrder = buildTrainingKitchenOrder({
          lines: unsentLines,
          orderType: resolvedOrderType,
          tableNumber: resolvedTableNumber,
          isBuzzer: isTakeawayBuzzer,
          menuContent,
        });

        try {
          await printKitchenOrder(mockOrder, {
            storeProfile,
            itemGroups,
            menuConfig,
            menuContent,
            source: "pos_training",
            notify: true,
            notifySuccess: false,
          });
        } catch (printError) {
          console.error("POS training print error:", printError);
          return {
            success: false,
            error: printError?.message || "Failed to print training docket",
          };
        }

        markCartLinesSentLocally(sentLineIds);
        if (customizingLineId && sentLineIds.has(customizingLineId)) {
          closeCustomization();
        }
        if (showSuccessToast) {
          toast.success("Training docket sent to kitchen printers");
        }
        return { success: true, orderIds: [], training: true };
      }

      const payload = {
        orderType: mappedOrderType,
        items: buildPosSendItems(unsentLines, menuContent),
      };
      if (resolvedPrimaryTable) payload.table = resolvedPrimaryTable;
      if (resolvedTableNames.length >= 2) payload.tables = resolvedTableNames;
      if (posCheckId) payload.posCheckId = posCheckId;
      if (customerName.trim()) payload.customerName = customerName.trim();
      if (customerPhone.trim()) payload.customerPhone = customerPhone.trim();
      if (customerEmail.trim()) payload.customerEmail = customerEmail.trim();
      if (isTakeawayBuzzer || mappedOrderType === "pick-up") {
        payload.isBuzzer = isTakeawayBuzzer;
      }
      // Dine-in ticket buzzer (Takeaway-start → dine-in, or dine-in Use buzzer).
      const dineInBuzzer = String(ticketBuzzerNumber || "").trim();
      if (mappedOrderType === "dine-in" && dineInBuzzer) {
        payload.buzzerNumber = dineInBuzzer;
      }

      // Pay-with-server-QR must create a real Mongo fire so batch complete can
      // settle QR + POS together (offline outbox would leave QR unpaid).
      if (isOfflineSendEnabled(menuConfig) && !forceOnline) {
        const fireSurcharge = calculatePosSurcharge({
          posSurcharges,
          orderType: mappedOrderType,
          subtotal: sumCartLinePrices(unsentLines),
          timeZone: storeProfile?.timezone,
          stateOrRegion: storeProfile?.stateOrRegion,
        });
        const result = await queueOfflinePosSend({
          ...payload,
          surchargeTotal: fireSurcharge.totalSurchargeAmount,
          surcharges: fireSurcharge.surcharges,
        });
        if (!result?.success) {
          const error = result?.error || "Failed to save order on this device";
          showDismissibleToast(error);
          return { success: false, error };
        }

        if (result.posCheckId) setPosCheckId(result.posCheckId);
        // Keep dine-in ticket buzzer on the open check (same as takeaway buzzer in table).
        if (mappedOrderType !== "dine-in") setTicketBuzzerNumber("");
        setCartLines((prev) =>
          prev.map((line) =>
            sentLineIds.has(line.lineId)
              ? {
                  ...line,
                  kitchenStatus: "sent",
                  sourceOrderId: result.localId,
                }
              : line,
          ),
        );
        if (customizingLineId && sentLineIds.has(customizingLineId)) {
          closeCustomization();
        }
        if (showSuccessToast) {
          toast.success("Order sent to kitchen");
        }

        void printKitchenOrder(result.order, {
          storeProfile,
          itemGroups,
          menuConfig,
          menuContent,
          source: "pos_send",
          notify: true,
          notifySuccess: false,
        }).catch((printError) => {
          console.error("POS offline send print error:", printError);
        });

        return {
          success: true,
          pendingSync: true,
          localId: result.localId,
          posCheckId: result.posCheckId,
          orderIds: [],
          order: result.order,
        };
      }

      const result = await sendPosOrder(payload);
      if (!result?.success || !result.order?._id) {
        const error = result?.error || "Failed to send order";
        showDismissibleToast(error);
        return { success: false, error };
      }

      const newOrderId = String(result.order._id);
      const nextCheckId =
        String(result.order?.posCheckId || "").trim() || posCheckId;

      setActiveOrderId(newOrderId);
      // Keep dine-in ticket buzzer on the open check (same as takeaway buzzer in table).
      if (mappedOrderType === "dine-in") {
        const savedBuzzer = String(result.order?.buzzerNumber || "").trim();
        if (savedBuzzer) setTicketBuzzerNumber(savedBuzzer);
      } else {
        setTicketBuzzerNumber("");
      }
      if (nextCheckId) setPosCheckId(nextCheckId);
      const nextTaxInvoiceNo = String(result.order?.taxInvoiceNo || "").trim();
      if (nextTaxInvoiceNo) setTaxInvoiceNo(nextTaxInvoiceNo);
      const nextCheckOrderIds = appendCheckOrderId(checkOrderIds, newOrderId);
      setCheckOrderIds(nextCheckOrderIds);
      setCartLines((prev) =>
        prev.map((line) =>
          sentLineIds.has(line.lineId)
            ? { ...line, kitchenStatus: "sent", sourceOrderId: newOrderId }
            : line,
        ),
      );
      if (customizingLineId && sentLineIds.has(customizingLineId)) {
        closeCustomization();
      }
      if (showSuccessToast) {
        toast.success("Order sent to kitchen");
      }

      if (checkDiscount) {
        // Discount API is POS-only; QR tickets receive discount fields on complete.
        const qrOrderIds = new Set(
          cartLines
            .filter(
              (line) =>
                isQrCounterEditableCartLine(line) ||
                isUnpaidExternalPayableCartLine(line) ||
                (isExternalContextCartLine(line) &&
                  String(line.source || "").trim() !== "pos"),
            )
            .map((line) => String(line.sourceOrderId || "").trim())
            .filter(Boolean),
        );
        const discountOrderIds = nextCheckOrderIds.filter(
          (id) => !qrOrderIds.has(String(id)),
        );
        if (discountOrderIds.length > 0) {
          const discountResult = await applyPosCheckDiscount({
            orderIds: discountOrderIds,
            discountAmount: checkDiscount.discountAmount ?? 0,
            discountPercent: checkDiscount.discountPercent ?? null,
            discountType: checkDiscount.discountType ?? null,
          });
          if (!discountResult?.success) {
            showDismissibleToast(
              discountResult?.error ||
                "Discount could not be saved to the check",
            );
          }
        }
      }

      // Print in background so payment/send UI is not blocked by TCP retries.
      void printKitchenOrder(result.order, {
        storeProfile,
        itemGroups,
        menuConfig,
        menuContent,
        source: "pos_send",
        notify: true,
        notifySuccess: false,
      }).catch((printError) => {
        console.error("POS send print error:", printError);
      });

      return {
        success: true,
        orderIds: nextCheckOrderIds,
        order: result.order,
        sentLineIds: [...sentLineIds],
      };
    } catch (error) {
      const message = error?.message || "Failed to send order";
      showDismissibleToast(message);
      return { success: false, error: message };
    } finally {
      setIsSending(false);
    }
  }

  async function sendQrCounterOrdersToKitchen({
    showSuccessToast = true,
  } = {}) {
    if (isViewOnly) {
      return { success: false, error: "Order is view only" };
    }
    if (isTrainingMode) {
      return {
        success: false,
        error: "QR kitchen send is not available in training mode",
      };
    }
    if (isSending) {
      return { success: false, error: "Send already in progress" };
    }

    const qrLines = cartLines.filter(isKitchenPendingQrCartLine);
    const orderIds = [
      ...new Set(
        qrLines
          .map((line) => String(line.sourceOrderId || "").trim())
          .filter(Boolean),
      ),
    ];
    if (orderIds.length === 0) {
      return { success: true, skipped: true, orderIds: [] };
    }

    setIsSending(true);
    try {
      let orders = [];
      const hydrateResult = await hydrateResumeOrders(
        orderIds,
        (ids) => fetchPosResumeOrders(ids),
        {
          onOrders: (next) => {
            orders = Array.isArray(next) ? next : [];
          },
        },
      );
      if (!hydrateResult?.success && orders.length === 0) {
        return {
          success: false,
          error: hydrateResult?.error || "Could not load QR orders to send",
        };
      }
      if (orders.length === 0) {
        return { success: false, error: "Could not load QR orders to send" };
      }

      const byId = new Map(orders.map((order) => [String(order._id), order]));
      const payLaterEnabled = isPayLaterAtCounterEnabled(menuConfig);

      for (const orderId of orderIds) {
        const order = byId.get(String(orderId));
        if (!order) continue;

        const isPaid = String(order.paymentStatus || "").trim() === "paid";
        const status = String(order.status || "").trim();

        if (!isPaid && payLaterEnabled && !order.isPayLater) {
          try {
            await markOrderPayLater(orderId, payLaterEnabled);
          } catch (payLaterError) {
            console.error(
              `Failed to mark pay-later for QR order ${orderId}:`,
              payLaterError,
            );
          }
        }

        if (status === "pending") {
          try {
            const confirmed = await updateOrderStatus(orderId, "confirmed");
            byId.set(String(orderId), confirmed);
          } catch (statusError) {
            console.error(
              `Failed to confirm QR order ${orderId} before kitchen:`,
              statusError,
            );
          }
        }
      }

      const prepareIds = orderIds.filter((orderId) => {
        const order = byId.get(String(orderId));
        if (!order) return false;
        const status = String(order.status || "").trim();
        return ["confirmed", "accepted", "pending"].includes(status);
      });

      if (prepareIds.length === 0) {
        return { success: false, error: "No QR tickets to send to kitchen" };
      }

      const result = await updateHeldCheckStatusMixed({
        orderIds: prepareIds,
        status: "preparing",
      });
      if (!result?.success) {
        return {
          success: false,
          error: result?.error || "Failed to send QR order to kitchen",
        };
      }

      const preparedIdSet = new Set(prepareIds.map((id) => String(id)));
      setCartLines((prev) =>
        prev.map((line) => {
          if (!isKitchenPendingQrCartLine(line)) return line;
          if (!preparedIdSet.has(String(line.sourceOrderId || "").trim())) {
            return line;
          }
          return {
            ...line,
            isQrCounterEditable: false,
            isExternalContext: true,
            isUnpaidExternalPayable: true,
            kitchenStatus: "sent",
          };
        }),
      );
      if (
        customizingLineId &&
        qrLines.some((line) => line.lineId === customizingLineId)
      ) {
        closeCustomization();
      }

      void (async () => {
        try {
          await printHeldCheckKitchenOnPrepare([...byId.values()], prepareIds, {
            storeProfile,
            itemGroups,
            menuConfig,
          });
        } catch (printError) {
          console.error(
            "[pos] Kitchen print for unpaid QR failed:",
            printError,
          );
        }
      })();

      if (showSuccessToast) {
        toast.success("Sent to kitchen");
      }
      return { success: true, orderIds: prepareIds };
    } catch (error) {
      const message = error?.message || "Failed to send QR order to kitchen";
      showDismissibleToast(message);
      return { success: false, error: message };
    } finally {
      setIsSending(false);
    }
  }

  async function handleSendOrder() {
    if (isViewOnly || cartLines.length === 0 || isSending) return;

    const unsentLines = cartLines.filter(isSendableCartLine);
    const qrPendingLines = cartLines.filter(isKitchenPendingQrCartLine);

    if (unsentLines.length === 0 && qrPendingLines.length === 0) {
      showDismissibleToast("Nothing new to send");
      return;
    }

    if (unsentLines.length > 0) {
      const sendResult = await sendUnsentLinesToKitchen({
        showSuccessToast: qrPendingLines.length === 0,
      });
      if (!sendResult?.success) return;
    }

    if (qrPendingLines.length > 0) {
      await sendQrCounterOrdersToKitchen({ showSuccessToast: true });
    }
  }

  async function handlePrintReceipt(paymentSummary) {
    if (isPrintingReceipt || isTrainingMode) return { success: false };

    const isSplitInvoice = Boolean(paymentSummary?.isSplitPayment);
    const printableLines = (
      isSplitInvoice
        ? cartLinesForSplitUnits(cartLines, paymentSummary?.paidUnitIds || [])
        : splitPaidUnitIds.length > 0
          ? applyPaidSplitUnitsToCartLines(cartLines, splitPaidUnitIds)
          : cartLines
    ).filter((line) => !isCancelledCartLine(line));
    if (printableLines.length === 0) {
      showDismissibleToast("Nothing on the check to print");
      return { success: false };
    }

    setIsPrintingReceipt(true);
    try {
      let salePersisted = salePersistedRef.current;
      let invoiceForPrint = taxInvoiceNoRef.current || taxInvoiceNo;
      let localIdsForInvoice = [];

      if (!salePersisted && !splitTenderPersistedRef.current) {
        const persisted = await handlePersistSale(paymentSummary);
        if (!persisted?.success) {
          return { success: false, salePersisted: false };
        }
        salePersisted = !persisted.partial;
        invoiceForPrint =
          String(persisted.taxInvoiceNo || "").trim() || invoiceForPrint;
        localIdsForInvoice = persisted.localIds || [];
      } else if (splitTenderPersistedRef.current) {
        salePersisted = salePersistedRef.current;
        invoiceForPrint = taxInvoiceNoRef.current || invoiceForPrint;
      }

      if (!invoiceForPrint && isStoreSecondTest(menuConfig)) {
        const localIds = [
          ...new Set(
            [
              ...localIdsForInvoice,
              ...checkOrderIds.map((id) => String(id || "").trim()),
              ...printableLines.map((line) =>
                String(line.sourceOrderId || "").trim(),
              ),
              activeOrderId ? String(activeOrderId).trim() : "",
            ].filter((id) => id && !isMongoObjectId(id)),
          ),
        ];
        if (localIds.length > 0) {
          const syncResult = await syncLocalTicketsForInvoice(localIds, {
            notify: false,
          });
          if (!syncResult?.success) {
            showDismissibleToast(
              syncResult?.error || "Failed to print invoice",
            );
            return { success: false, salePersisted, printed: false };
          }
          invoiceForPrint = String(syncResult.taxInvoiceNo || "").trim();
        }
      }

      if (invoiceForPrint) {
        taxInvoiceNoRef.current = taxInvoiceNoRef.current || invoiceForPrint;
        setTaxInvoiceNo((prev) => prev || invoiceForPrint);
      } else {
        showDismissibleToast("Invoice number was not assigned");
        return { success: false, salePersisted, printed: false };
      }

      const splitInvoiceTotals = isSplitInvoice
        ? computeSplitSelectionTotals({
            units: expandCartLinesToSplitUnits(
              cartLines.filter((line) => isPayableCartLine(line)),
            ),
            selectedUnitIds: paymentSummary?.paidUnitIds || [],
            remainingSubtotal: cartSubtotal,
            remainingDiscountAmount,
            remainingSurchargeTotal: combinedSurchargeTotal,
            taxPercentage:
              storeProfile?.taxPercentage != null
                ? Number(storeProfile.taxPercentage)
                : undefined,
          })
        : null;
      const payload = buildTaxInvoiceReceiptFromPosCheck({
        storeProfile,
        cartLines: printableLines,
        orderType: resolvedOrderType,
        tableNumber: resolvedTableNumber,
        paymentSummary,
        taxInvoiceNo: invoiceForPrint,
        discount: splitInvoiceTotals
          ? { amount: splitInvoiceTotals.discountAmount }
          : footerDiscount,
        surcharges: splitInvoiceTotals ? [] : combinedSurchargeLines,
        surchargeTotal: splitInvoiceTotals
          ? splitInvoiceTotals.surchargeTotal
          : undefined,
        customerName,
        printCustomerName: Boolean(
          posConfig.takeawayPrintCustomerNameOnReceipt,
        ),
      });

      const result = await printTaxInvoiceReceipt(payload);
      if (result.success) {
        toast.success(result.message);
      } else {
        showDismissibleToast(result.message || "Failed to print invoice");
      }
      return {
        success: Boolean(result.success),
        salePersisted,
        printed: Boolean(result.success),
      };
    } catch (error) {
      showDismissibleToast(error?.message || "Failed to print invoice");
      return {
        success: false,
        salePersisted: salePersistedRef.current,
        printed: false,
      };
    } finally {
      setIsPrintingReceipt(false);
    }
  }

  async function persistOfflineSale(
    paymentSummary,
    { orderIdsToComplete, hasUnsentToSend },
  ) {
    const mongoId = (id) => /^[a-f0-9]{24}$/i.test(String(id || "").trim());
    const localIds = new Set();
    const serverIds = new Set(orderIdsToComplete.filter(mongoId));

    for (const line of cartLines) {
      if (isCancelledCartLine(line)) continue;
      const sourceId = String(line.sourceOrderId || "").trim();
      if (!sourceId) continue;
      if (mongoId(sourceId)) serverIds.add(sourceId);
      else localIds.add(sourceId);
    }
    if (activeOrderId) {
      if (mongoId(activeOrderId)) serverIds.add(activeOrderId);
      else localIds.add(activeOrderId);
    }

    if (hasUnsentToSend) {
      const sendResult = await sendUnsentLinesToKitchen({
        showSuccessToast: false,
      });
      if (!sendResult?.success) {
        if (sendResult.validationBlocked && !sendResult.error) {
          return { success: false, validationBlocked: true };
        }
        return {
          success: false,
          error: sendResult?.error || "Failed to save order before payment",
        };
      }
      if (sendResult.training) {
        return {
          success: false,
          error: "Training mode does not save payments",
        };
      }
      if (sendResult.localId) localIds.add(sendResult.localId);
      for (const id of sendResult.orderIds || []) {
        if (mongoId(id)) serverIds.add(id);
      }
    }

    // Print-before-complete may have remapped cart lines to Mongo ids — recover
    // the original localIds so the pay outbox still ties to local_orders.
    if (localIds.size === 0 && serverIds.size > 0) {
      const recovered = await lookupLocalIdsByServerOrderIds([...serverIds]);
      for (const id of recovered) localIds.add(id);
    }

    const queued = await queueOfflinePosPayment({
      localIds: [...localIds],
      orderIds: [...serverIds],
      method: paymentSummary.method,
      amountTendered: Number(paymentSummary.amountTendered || 0),
      changeDue: Number(paymentSummary.change || 0),
      processingFee: Number(paymentSummary.processingFee || 0),
      ...(checkDiscount?.discountAmount > 0 && checkDiscount?.discountType
        ? {
            discountAmount: checkDiscount.discountAmount,
            discountPercent: checkDiscount.discountPercent ?? null,
            discountType: checkDiscount.discountType,
          }
        : {}),
    });
    if (!queued?.success) {
      return {
        success: false,
        error: queued?.error || "Failed to save payment on this device",
      };
    }

    // Print already uploaded the send (unpaid). Push this tender now so the
    // check is not left unpaid on the server — only when tickets are already synced.
    // Card: always sync on Complete Sale so Tax Invoice exists without printing.
    const isCard = paymentSummary.method === "credit-card";
    const shouldSyncNow =
      isStoreSecondTest(menuConfig) &&
      localIds.size > 0 &&
      (isCard || (await localTicketsAlreadySynced([...localIds])));

    if (shouldSyncNow) {
      const paySync = await syncLocalTicketsForInvoice([...localIds], {
        notify: false,
      });
      if (!paySync?.success) {
        return {
          success: false,
          error: paySync?.error || "Failed to sync payment",
        };
      }
      const invoice = String(paySync.taxInvoiceNo || "").trim();
      if (invoice) setTaxInvoiceNo((prev) => prev || invoice);
      return {
        success: true,
        pendingSync: false,
        taxInvoiceNo: invoice || undefined,
      };
    }

    return { success: true, pendingSync: true, localIds: [...localIds] };
  }

  async function prepareQrCounterOrdersAfterPay(orders) {
    if (!isPayFirstMode) return;

    const toPrepare = (orders || []).filter(shouldPrepareOrderAfterPosPay);
    if (toPrepare.length === 0) return;

    const preparedIds = [];
    for (const order of toPrepare) {
      try {
        const updated = await updateOrderStatus(order._id, "preparing");
        preparedIds.push(String(updated?._id || order._id));
      } catch (error) {
        console.error(
          `[pos pay] Failed to prepare QR order ${order._id}:`,
          error,
        );
      }
    }

    if (preparedIds.length === 0 || !storeProfile) return;

    try {
      await printHeldCheckKitchenOnPrepare(orders, preparedIds, {
        storeProfile,
        itemGroups,
        menuConfig,
      });
    } catch (error) {
      console.error("[pos pay] Kitchen print after QR pay failed:", error);
    }
  }

  async function persistPosSale(paymentSummary) {
    if (!paymentSummary?.method) {
      return { success: false, error: "Payment method is required" };
    }

    const isMongoOrderId = (id) =>
      /^[a-f0-9]{24}$/i.test(String(id || "").trim());

    function collectPayableMongoOrderIds() {
      const ids = new Set();
      for (const id of checkOrderIds) {
        if (isMongoOrderId(id)) ids.add(String(id));
      }
      if (activeOrderId && isMongoOrderId(activeOrderId)) {
        ids.add(String(activeOrderId));
      }
      for (const line of cartLines) {
        if (!isPayableCartLine(line)) continue;
        const sourceId = String(line.sourceOrderId || "").trim();
        if (sourceId && isMongoOrderId(sourceId)) ids.add(sourceId);
      }
      return [...ids];
    }

    function collectLocalOrderIds(seedIds = []) {
      const localIds = new Set();
      for (const id of seedIds) {
        if (id && !isMongoOrderId(id)) localIds.add(String(id));
      }
      if (activeOrderId && !isMongoOrderId(activeOrderId)) {
        localIds.add(String(activeOrderId));
      }
      for (const line of cartLines) {
        if (isCancelledCartLine(line)) continue;
        const sourceId = String(line.sourceOrderId || "").trim();
        if (sourceId && !isMongoOrderId(sourceId)) localIds.add(sourceId);
      }
      return localIds;
    }

    let orderIdsToComplete = collectPayableMongoOrderIds();
    if (orderIdsToComplete.length === 0) {
      orderIdsToComplete =
        checkOrderIds.length > 0
          ? [...checkOrderIds]
          : activeOrderId
            ? [activeOrderId]
            : [];
    }

    const hasUnsentToSend = cartLines.some(isSendableCartLine);
    const localTicketIds = collectLocalOrderIds(orderIdsToComplete);
    const hasServerMongoTickets = orderIdsToComplete.some(isMongoOrderId);

    // Mixed unpaid QR (server) + new/local POS: never park the QR tender in the
    // offline outbox — settle everything online after syncing/sending POS.
    const mustCompleteServerTicketsOnline =
      isOfflineSendEnabled(menuConfig) &&
      hasServerMongoTickets &&
      (hasUnsentToSend || localTicketIds.size > 0);

    const isSplitTender =
      Boolean(paymentSummary?.isSplitPayment) || splitPaidUnitIds.length > 0;

    if (isOfflineSendEnabled(menuConfig) && !mustCompleteServerTicketsOnline) {
      const serverOnlyCheck =
        !hasUnsentToSend &&
        localTicketIds.size === 0 &&
        orderIdsToComplete.length > 0 &&
        orderIdsToComplete.every(isMongoOrderId);

      if (!serverOnlyCheck) {
        if (isSplitTender) {
          return {
            success: false,
            error: "Split payment must be completed online",
          };
        }
        return persistOfflineSale(paymentSummary, {
          orderIdsToComplete,
          hasUnsentToSend,
        });
      }
    }

    if (mustCompleteServerTicketsOnline && localTicketIds.size > 0) {
      const syncResult = await syncLocalTicketsForInvoice([...localTicketIds], {
        notify: true,
      });
      if (!syncResult?.success) {
        return {
          success: false,
          error:
            syncResult?.error ||
            "Failed to sync local tickets before paying QR check",
        };
      }
      const syncedIds = (syncResult.serverOrderIds || [])
        .map((id) => String(id || "").trim())
        .filter(isMongoOrderId);
      orderIdsToComplete = [
        ...new Set([...orderIdsToComplete.map(String), ...syncedIds]),
      ];
      const invoice = String(syncResult.taxInvoiceNo || "").trim();
      if (invoice) setTaxInvoiceNo((prev) => prev || invoice);
    }

    let sentLineIds = new Set();
    let sentOrderId = "";
    if (hasUnsentToSend || orderIdsToComplete.length === 0) {
      const sendResult = await sendUnsentLinesToKitchen({
        showSuccessToast: false,
        forceOnline: mustCompleteServerTicketsOnline,
      });
      if (!sendResult?.success) {
        if (sendResult.validationBlocked && !sendResult.error) {
          return { success: false, validationBlocked: true };
        }
        return {
          success: false,
          error: sendResult?.error || "Failed to send order before payment",
        };
      }
      if (sendResult.training) {
        return {
          success: false,
          error: "Training mode does not save payments",
        };
      }
      if (isSplitTender && sendResult.pendingSync) {
        return {
          success: false,
          error: "Split payment must be completed online",
        };
      }
      sentLineIds = new Set(sendResult.sentLineIds || []);
      sentOrderId = String(sendResult.order?._id || "").trim();
      const sentIds = [
        ...(Array.isArray(sendResult.orderIds) ? sendResult.orderIds : []),
        sendResult.order?._id,
      ]
        .map((id) => String(id || "").trim())
        .filter(Boolean);
      if (sentIds.length > 0) {
        orderIdsToComplete = [
          ...new Set([
            ...orderIdsToComplete.map(String).filter(Boolean),
            ...sentIds,
          ]),
        ];
      }
    }

    orderIdsToComplete = orderIdsToComplete
      .map((id) => String(id || "").trim())
      .filter(isMongoOrderId);

    if (orderIdsToComplete.length === 0) {
      return {
        success: false,
        error: "Send the order before completing payment",
      };
    }

    const payload = {
      orderIds: orderIdsToComplete,
      method: paymentSummary.method,
      amountTendered: Number(paymentSummary.amountTendered || 0),
      changeDue: Number(paymentSummary.change || 0),
      processingFee: Number(paymentSummary.processingFee || 0),
    };

    if (isSplitTender) {
      const payableLines = cartLines.filter((line) => isPayableCartLine(line));
      const payableUnits = expandCartLinesToSplitUnits(payableLines);
      const unpaidUnits = unpaidSplitUnits(payableUnits, splitPaidUnitIds);
      const paidNowIds = new Set(
        paymentSummary?.paidUnitIds?.length > 0
          ? paymentSummary.paidUnitIds
          : unpaidUnits.map((unit) => unit.unitId),
      );
      const grouped = new Map();
      for (const unit of payableUnits) {
        if (!paidNowIds.has(unit.unitId)) continue;
        const line = payableLines.find((entry) => entry.lineId === unit.lineId);
        if (!line) continue;
        let orderId = String(line.sourceOrderId || "").trim();
        if (!isMongoOrderId(orderId) && sentLineIds.has(line.lineId)) {
          orderId = sentOrderId;
        }
        const lineId = String(line.sourceLineId || line.lineId || "").trim();
        if (!isMongoOrderId(orderId) || !lineId) {
          return {
            success: false,
            error: "Send the order before completing payment",
          };
        }
        const key = `${orderId}:${lineId}`;
        const current = grouped.get(key) || {
          orderId,
          lineId,
          itemIndex: Number.isInteger(line.sourceItemIndex)
            ? line.sourceItemIndex
            : undefined,
          quantity: 0,
        };
        current.quantity += 1;
        grouped.set(key, current);
      }
      payload.splitItems = [...grouped.values()];
      payload.amountDue = Number(paymentSummary.amountDue || 0);
      if (payload.splitItems.length === 0) {
        return { success: false, error: "Select items to split" };
      }
    }

    if (checkDiscount?.discountAmount > 0 && checkDiscount?.discountType) {
      payload.discountAmount = checkDiscount.discountAmount;
      payload.discountPercent = checkDiscount.discountPercent ?? null;
      payload.discountType = checkDiscount.discountType;
    }

    const result = await completePosSaleBatch(payload);
    if (result?.success) {
      const invoice = pickTaxInvoiceNoFromSaleResult(result);
      if (invoice) {
        setTaxInvoiceNo((prev) => prev || invoice);
        result.taxInvoiceNo = invoice;
      }
    }
    return result;
  }

  function clearTableMergeAfterPayment() {
    const seatNames = parsePosTableNames(resolvedTableNumber);
    if (seatNames.length === 0) return;
    clearPosTableMergeGroupsForTables(
      storeProfile?.menuLink || "default",
      seatNames,
    );
  }

  function resetAfterSale() {
    clearTableMergeAfterPayment();
    setCartLines([]);
    setSplitPaidUnitIds([]);
    setActiveOrderId(null);
    setCheckOrderIds([]);
    setPosCheckId(null);
    setTaxInvoiceNo("");
    taxInvoiceNoRef.current = "";
    salePersistedRef.current = false;
    splitTenderPersistedRef.current = false;
    setIsCheckPaid(false);
    setIsResumedCheck(false);
    setTableNumber("");
    setOrderType(null);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerEmail("");
    setIsTakeawayCustomerDrawerOpen(false);
    setIsTakeawayChoiceOpen(false);
    setIsTakeawayBuzzerDrawerOpen(false);
    setIsTakeawayBuzzer(false);
    setTicketBuzzerNumber("");
    setIsTicketBuzzerDrawerOpen(false);
    setPendingTakeaway(null);
    setIsTablePrefilled(false);
    tablePrefilledRef.current = null;
    setKeypadDrawer(null);
    setCheckDiscount(null);
    setQrSurchargeByOrderId({});
    setDiscountTarget(null);
    setIsDiscountDrawerOpen(false);
    resumeLoadedRef.current = null;
    closeCustomization();
    setOptionsLineId(null);
    setNoteLineId(null);
    setIsPaymentDrawerOpen(false);
    if (restaurantMode) {
      router.replace(getPosHomePath(menuConfig));
    }
  }

  function nextSplitPaidUnitIds(paymentSummary) {
    const payableUnits = expandCartLinesToSplitUnits(
      cartLines.filter((line) => isPayableCartLine(line)),
    );
    const unpaidUnits = unpaidSplitUnits(payableUnits, splitPaidUnitIds);
    const paidNow =
      paymentSummary?.paidUnitIds?.length > 0
        ? paymentSummary.paidUnitIds
        : unpaidUnits.map((unit) => unit.unitId);
    const nextPaidUnitIds = [...new Set([...splitPaidUnitIds, ...paidNow])];
    return {
      nextPaidUnitIds,
      remainingUnits: unpaidSplitUnits(payableUnits, nextPaidUnitIds),
    };
  }

  async function persistSplitTender(paymentSummary) {
    const result = await persistPosSale(paymentSummary);
    if (!result?.success) {
      if (!result.validationBlocked) {
        showDismissibleToast(result?.error || "Failed to complete sale");
      }
      return { success: false };
    }

    const invoice = pickTaxInvoiceNoFromSaleResult(result);
    if (invoice) {
      taxInvoiceNoRef.current = taxInvoiceNoRef.current || invoice;
      setTaxInvoiceNo((prev) => prev || invoice);
    }

    const { nextPaidUnitIds, remainingUnits } =
      nextSplitPaidUnitIds(paymentSummary);
    setSplitPaidUnitIds(nextPaidUnitIds);
    splitTenderPersistedRef.current = true;

    if (!result.partial && remainingUnits.length === 0) {
      salePersistedRef.current = true;
      await prepareQrCounterOrdersAfterPay(result.orders);
      toast.success("Sale completed");
    } else {
      toast.success("Split payment recorded");
    }

    return {
      success: true,
      partial: Boolean(result.partial) || remainingUnits.length > 0,
      taxInvoiceNo: invoice || taxInvoiceNoRef.current || null,
      remainingUnits,
    };
  }

  async function handleSplitPaymentSimulated(paymentSummary) {
    if (isTrainingMode) {
      const { nextPaidUnitIds, remainingUnits } =
        nextSplitPaidUnitIds(paymentSummary);
      setSplitPaidUnitIds(nextPaidUnitIds);
      toast.success("Split payment recorded");
      if (remainingUnits.length === 0) {
        setIsPaymentDrawerOpen(false);
        toast.success("Training payment complete");
        return { success: true, keepSplitOpen: false };
      }
      return { success: true, keepSplitOpen: true };
    }

    if (!splitTenderPersistedRef.current) {
      setIsCompletingSale(true);
      try {
        const persisted = await persistSplitTender(paymentSummary);
        if (!persisted.success) return { success: false, keepSplitOpen: false };
        if (!persisted.partial) {
          resetAfterSale();
          return { success: true, keepSplitOpen: false };
        }
      } catch (error) {
        showDismissibleToast(error?.message || "Failed to complete sale");
        return { success: false, keepSplitOpen: false };
      } finally {
        setIsCompletingSale(false);
      }
    } else if (salePersistedRef.current) {
      resetAfterSale();
      splitTenderPersistedRef.current = false;
      return { success: true, keepSplitOpen: false };
    }

    splitTenderPersistedRef.current = false;
    return { success: true, keepSplitOpen: true };
  }

  async function handlePersistSale(paymentSummary) {
    if (isTrainingMode) return { success: false };
    if (paymentSummary?.isSplitPayment || splitPaidUnitIds.length > 0) {
      setIsCompletingSale(true);
      try {
        return await persistSplitTender(paymentSummary);
      } catch (error) {
        showDismissibleToast(error?.message || "Failed to complete sale");
        return { success: false };
      } finally {
        setIsCompletingSale(false);
      }
    }

    setIsCompletingSale(true);
    try {
      const result = await persistPosSale(paymentSummary);
      if (!result?.success) {
        if (!result.validationBlocked) {
          showDismissibleToast(result?.error || "Failed to complete sale");
        }
        return { success: false };
      }
      const invoice = pickTaxInvoiceNoFromSaleResult(result);
      if (invoice) {
        taxInvoiceNoRef.current = taxInvoiceNoRef.current || invoice;
        setTaxInvoiceNo((prev) => prev || invoice);
      }
      salePersistedRef.current = true;
      await prepareQrCounterOrdersAfterPay(result.orders);
      toast.success("Sale completed");
      return {
        success: true,
        taxInvoiceNo: invoice || taxInvoiceNoRef.current || null,
        localIds: result.localIds || [],
      };
    } catch (error) {
      showDismissibleToast(error?.message || "Failed to complete sale");
      return { success: false };
    } finally {
      setIsCompletingSale(false);
    }
  }

  function handleFinishPaidSale() {
    resetAfterSale();
  }

  async function handleCompleteSale(paymentSummary) {
    if (isTrainingMode) return;

    if (paymentSummary?.isSplitPayment || splitPaidUnitIds.length > 0) {
      await handleSplitPaymentSimulated(paymentSummary);
      return;
    }

    if (isCompletingSale) return;

    setIsCompletingSale(true);
    try {
      const result = await persistPosSale(paymentSummary);
      if (!result?.success) {
        if (!result.validationBlocked) {
          showDismissibleToast(result?.error || "Failed to complete sale");
        }
        return;
      }

      const invoice = pickTaxInvoiceNoFromSaleResult(result);
      if (invoice) setTaxInvoiceNo((prev) => prev || invoice);
      await prepareQrCounterOrdersAfterPay(result.orders);
      resetAfterSale();
      toast.success("Sale completed");
    } catch (error) {
      showDismissibleToast(error?.message || "Failed to complete sale");
    } finally {
      setIsCompletingSale(false);
    }
  }

  function handleVoidSentLine(lineId) {
    if (isViewOnly) return;
    const line = cartLines.find((entry) => entry.lineId === lineId);
    if (!line || !isSentCartLine(line)) return;
    if (isExternalContextCartLine(line)) {
      showDismissibleToast("QR order items cannot be voided from POS");
      return;
    }
    setCancelSentLineDrawer({ show: true, line });
  }

  async function handleConfirmCancelSentLine(reason) {
    const line = cancelSentLineDrawer.line;
    if (!line || isVoidingLine) return;

    if (isTrainingMode) {
      if (isExternalContextCartLine(line)) {
        showDismissibleToast("Void is not available for QR order items");
        return;
      }
      showDismissibleToast("Void is not available in training mode");
      return;
    }

    if (isExternalContextCartLine(line)) {
      showDismissibleToast("QR order items cannot be voided from POS");
      return;
    }

    const orderId = String(line.sourceOrderId || "").trim();
    if (!orderId) {
      showDismissibleToast("Cannot void item — missing order reference");
      return;
    }

    setIsVoidingLine(true);
    try {
      const result = await cancelPosOrderItemMixed({
        orderId,
        lineId: line.sourceLineId || line.lineId,
        reason,
      });
      if (!result?.success) {
        showDismissibleToast(result?.error || "Failed to void item");
        return;
      }

      const cancelledAt = result.item?.cancelledAt || new Date().toISOString();
      setCartLines((prev) =>
        prev.map((entry) =>
          entry.lineId === line.lineId
            ? {
                ...entry,
                kitchenStatus: "cancelled",
                cancelReason: reason,
                cancelledAt,
              }
            : entry,
        ),
      );
      if (line.lineId === customizingLineId) {
        closeCustomization();
      }
      setCancelSentLineDrawer(POS_CANCEL_SENT_LINE_DRAWER_CLOSED);
      toast.success("Item voided");

      const voidOrder = buildKitchenVoidOrder({
        line,
        orderId,
        orderType: resolvedOrderType,
        tableNumber: resolvedTableNumber,
        isBuzzer: isTakeawayBuzzer,
        cancelReason: reason,
        customerName,
        customerPhone,
        customerEmail,
      });
      void printKitchenOrder(voidOrder, {
        storeProfile,
        itemGroups,
        menuConfig,
        menuContent,
        source: "pos_void",
        notify: true,
        notifySuccess: false,
      }).catch((printError) => {
        console.error("POS void kitchen print error:", printError);
      });
    } catch (error) {
      showDismissibleToast(error?.message || "Failed to void item");
    } finally {
      setIsVoidingLine(false);
    }
  }

  function handleOpenPayment() {
    if (isViewOnly) return;

    const hasPayableLines = remainingCartLines.some(
      (line) => !isCancelledCartLine(line),
    );

    // Pay-first: allow opening payment before Send; complete sale sends then pays.
    if (isPayFirstMode) {
      if (!hasPayableLines) {
        showDismissibleToast("Add items before payment");
        return;
      }
      setIsPaymentDrawerOpen(true);
      return;
    }

    if (isTrainingMode) {
      if (!remainingCartLines.some(isSentCartLine)) {
        showDismissibleToast("Send to kitchen before payment");
        return;
      }
      setIsPaymentDrawerOpen(true);
      return;
    }

    if (checkOrderIds.length === 0) {
      showDismissibleToast("Send the order before payment");
      return;
    }
    setIsPaymentDrawerOpen(true);
  }

  const keypadInitialNumber =
    keypadDrawer?.mode === "quantity"
      ? keypadDrawer.initialNumber
      : resolvedTableNumber;

  const activeCartLine = customizingLineId
    ? cartLines.find((line) => line.lineId === customizingLineId)
    : null;
  const panelSelections = activeCartLine
    ? selectionMapsFromLine(activeCartLine, customizingItem)
    : { selectedVariants, selectedModifiers };

  const remainingCartLines = applyPaidSplitUnitsToCartLines(
    cartLines,
    splitPaidUnitIds,
  );
  const originalPayableSubtotal = sumCartLinePrices(
    cartLines.filter((line) => isPayableCartLine(line)),
  );
  const cartSubtotal = sumCartLinePrices(
    remainingCartLines.filter((line) => isPayableCartLine(line)),
  );
  const posPricedSubtotal = sumCartLinePrices(
    remainingCartLines.filter((line) => isPosPricedCartLine(line)),
  );
  const posSurcharge = calculatePosSurcharge({
    posSurcharges,
    orderType: resolvedOrderType,
    subtotal: posPricedSubtotal,
    timeZone: storeProfile?.timezone,
    stateOrRegion: storeProfile?.stateOrRegion,
  });
  const posSurchargeTotal = posSurcharge.totalSurchargeAmount;
  const qrSurchargeTotal = sumQrSurchargeByOrderId(qrSurchargeByOrderId);
  const qrSurchargeLines = qrSurchargeLinesFromByOrderId(qrSurchargeByOrderId);
  const combinedSurchargeTotal =
    Math.round((posSurchargeTotal + qrSurchargeTotal) * 100) / 100;
  const combinedSurchargeLines = [
    ...posSurcharge.surcharges,
    ...qrSurchargeLines,
  ];
  const posSurchargeLabel =
    combinedSurchargeLines.length === 1
      ? combinedSurchargeLines[0].description ||
        combinedSurchargeLines[0].label ||
        "Surcharge"
      : "Surcharge";
  const customerDisplaySurchargeKey = combinedSurchargeLines
    .map(
      (entry) =>
        `${entry?.description || entry?.label || ""}:${Number(entry?.amount || 0)}`,
    )
    .join("|");
  const discountAmount =
    checkDiscount?.discountAmount != null &&
    Number(checkDiscount.discountAmount) > 0
      ? Number(checkDiscount.discountAmount)
      : null;
  const originalFooterDiscount =
    discountAmount != null
      ? {
          amount: discountAmount,
          type: checkDiscount?.discountType || null,
          percent:
            checkDiscount?.discountType === "percent"
              ? checkDiscount?.discountPercent
              : null,
        }
      : null;
  const footerDiscount = remainingCheckDiscount({
    discount: originalFooterDiscount,
    remainingSubtotal: cartSubtotal,
    originalSubtotal: originalPayableSubtotal,
  });
  const remainingDiscountAmount =
    footerDiscount?.amount != null ? Number(footerDiscount.amount) : 0;
  const cartTotalAfterDiscount = Math.max(
    0,
    cartSubtotal + combinedSurchargeTotal - remainingDiscountAmount,
  );
  const splitUnits = unpaidSplitUnits(
    expandCartLinesToSplitUnits(
      cartLines.filter((line) => isPayableCartLine(line)),
    ),
    splitPaidUnitIds,
  );
  const discountLine =
    discountTarget?.type === "line" && discountTarget.lineId
      ? cartLines.find((line) => line.lineId === discountTarget.lineId)
      : null;
  const discountLineBaseUnit =
    discountLine != null
      ? Number(
          discountLine.preManualUnitPrice != null
            ? discountLine.preManualUnitPrice
            : discountLine.price || 0,
        )
      : 0;
  const discountLineQty = Number(discountLine?.quantity) || 1;
  const discountDrawerSubtotal =
    discountTarget?.type === "line"
      ? Math.round(discountLineBaseUnit * discountLineQty * 100) / 100
      : cartSubtotal;
  const discountDrawerTitle =
    discountTarget?.type === "line" ? "Item discount" : "Discount";
  const lineManualDiscount = discountLine?.manualDiscount;
  const discountInitialDigits =
    discountTarget?.type === "line"
      ? lineManualDiscount?.discountType === "percent" &&
        lineManualDiscount?.discountPercent != null
        ? String(lineManualDiscount.discountPercent)
        : lineManualDiscount?.discountType === "dollar" &&
            lineManualDiscount?.discountAmount != null
          ? String(lineManualDiscount.discountAmount)
          : ""
      : checkDiscount?.discountType === "percent" &&
          checkDiscount?.discountPercent != null
        ? String(checkDiscount.discountPercent)
        : checkDiscount?.discountType === "dollar" &&
            checkDiscount?.discountAmount != null
          ? String(checkDiscount.discountAmount)
          : "";
  const hasUnsentLines = cartLines.some(isSendableCartLine);
  const hasQrLinesReadyToKitchen = cartLines.some(isKitchenPendingQrCartLine);
  // POS menu: Send for new POS fires and/or unpaid counter QR awaiting kitchen.
  // Table-map drawer keeps pay-first exclusivity (Pay only) — do not mirror here.
  const hasUnsentItems = hasUnsentLines || hasQrLinesReadyToKitchen;
  const hasSentLines = cartLines.some(isSentCartLine);
  const hasPayableLines = remainingCartLines.some(isPayableCartLine);

  useEffect(() => {
    const snapshot = buildCustomerDisplayCartSnapshot({
      cartLines: remainingCartLines,
      isPayableLine: isPayableCartLine,
      subtotal: cartSubtotal,
      discountAmount: remainingDiscountAmount || 0,
      discountType: footerDiscount?.type || "",
      discountPercent: footerDiscount?.percent ?? null,
      total: cartTotalAfterDiscount,
      tableNumber: resolvedTableNumber,
      customerName,
      orderType: resolvedOrderType,
      headerKind: orderHeader.kindLabel,
      headerValue: orderHeader.valueLabel,
      headerType: orderHeader.typeLabel,
      surcharges: combinedSurchargeLines,
      surchargeAmount: combinedSurchargeTotal,
      allowEmptyCart:
        resolvedOrderType === "dine-in" &&
        Boolean(String(resolvedTableNumber || "").trim()),
    });
    updateCustomerDisplayCart(snapshot).catch(() => {});
  }, [
    remainingCartLines,
    cartSubtotal,
    remainingDiscountAmount,
    cartTotalAfterDiscount,
    footerDiscount?.type,
    footerDiscount?.percent,
    resolvedTableNumber,
    customerName,
    resolvedOrderType,
    orderHeader.kindLabel,
    orderHeader.valueLabel,
    orderHeader.typeLabel,
    customerDisplaySurchargeKey,
    combinedSurchargeTotal,
  ]);

  useEffect(() => {
    return () => {
      updateCustomerDisplayCart({ mode: "idle", lines: [] }).catch(() => {});
    };
  }, []);

  const canOpenPayment = isPayFirstMode
    ? hasPayableLines
    : isTrainingMode
      ? hasSentLines
      : checkOrderIds.length > 0;

  function renderCurrentOrderPanelBody() {
    return (
      <>
            <div className="relative z-20 flex h-16 shrink-0 items-stretch gap-2 border-neutral-200 bg-[#f2f2f2] pr-2">
              <motion.button
                key={tableFieldShakeKey}
                type="button"
                onClick={() => {
                  if (isTableFieldLocked || ignoreOrderHeaderKeypadClick) return;
                  setKeypadDrawer({
                    mode: "table",
                    disableNumberInput: disableTableNumberInput,
                    initialNumber: resolvedTableNumber,
                  });
                }}
                disabled={isTableFieldLocked}
                initial={{ x: 0 }}
                animate={
                  tableFieldShakeKey > 0
                    ? { x: [0, -6, 6, -4, 4, 0] }
                    : { x: 0 }
                }
                transition={{ duration: 0.35, ease: "easeInOut" }}
                className="flex min-w-0 flex-1 items-stretch overflow-hidden disabled:cursor-not-allowed"
              >
                <div className="flex min-w-16 flex-col items-center justify-center bg-[#301C0F] px-1.5 text-white xl:px-2">
                  <span className="text-[11px] font-medium xl:text-[12px]">
                    {orderHeader.kindLabel}
                  </span>
                  <span className="mt-0.5 max-w-full truncate text-center text-xl font-bold leading-none tracking-tight xl:text-2xl">
                    {orderHeader.valueLabel}
                  </span>
                </div>
                <div className="flex min-w-0 flex-1 items-stretch pl-2 pt-2">
                  <div
                    className={cn(
                      "flex min-w-0 flex-1 items-center justify-center gap-2 rounded-lg px-2.5 transition-shadow xl:px-3",
                      orderHeader.isError
                        ? "bg-red-50 text-red-700 shadow-[0_4px_14px_rgba(239,68,68,0.35)]"
                        : orderHeader.isPrompt
                          ? "bg-white font-bold text-[#301C0F]"
                          : "bg-white text-[#301C0F]",
                      isTableFieldLocked && "bg-neutral-100 text-neutral-700",
                    )}
                  >
                    <span className="truncate text-center text-sm font-bold tracking-wide xl:text-base">
                      {orderHeader.typeLabel}
                    </span>
                    {tableOpenStartedAt ? (
                      <TableOpenTimerBadge
                        startedAt={tableOpenStartedAt}
                        className="px-2 py-0.5 text-xs xl:py-1 xl:text-sm"
                      />
                    ) : null}
                  </div>
                </div>
              </motion.button>
              {showHeaderBuzzerButton ? (
                <button
                  type="button"
                  aria-label={
                    headerBuzzerNumber
                      ? `Buzzer ${headerBuzzerNumber}`
                      : "Buzzer"
                  }
                  onClick={() => {
                    if (showTakeawayBuzzerButton) {
                      setIsTakeawayBuzzerDrawerOpen(true);
                      return;
                    }
                    setIsTicketBuzzerDrawerOpen(true);
                  }}
                  className="mt-2 flex size-14 shrink-0 items-center justify-center rounded-md bg-white text-neutral-700 transition-colors hover:bg-neutral-50 active:bg-neutral-100"
                >
                  {headerBuzzerNumber ? (
                    <span className="truncate px-1 text-sm font-bold tabular-nums text-[#984B28]">
                      {headerBuzzerNumber}
                    </span>
                  ) : (
                    <BellRing size={20} strokeWidth={1.5} />
                  )}
                </button>
              ) : null}
              <button
                type="button"
                aria-label="Customer info"
                onClick={handleOpenCustomerInfo}
                className="mt-2 flex size-14 shrink-0 items-center justify-center rounded-md bg-white text-neutral-700 transition-colors hover:bg-neutral-50 active:bg-neutral-100"
              >
                <UserRoundPen
                  size={20}
                  strokeWidth={1.5}
                  className={cn(hasCustomerInfo && "text-[#984B28]")}
                />
              </button>
            </div>

            <div
              className={cn(
                "min-h-0 flex-1 overflow-y-auto bg-[#f2f2f2] pt-2 transition-opacity duration-300",
                awaitingOrderType && "pointer-events-none",
              )}
            >
              {isResumingOrder ? (
                <div className="flex h-full items-center justify-center px-6 text-center text-xs text-neutral-400 xl:text-sm">
                  Loading held order…
                </div>
              ) : remainingCartLines.length === 0 ? (
                <div className="flex h-full items-center justify-center px-6 text-center text-sm text-neutral-700">
                  {awaitingOrderType
                    ? "Choose dine in or take away to start"
                    : "Tap products to add them to this order"}
                </div>
              ) : (
                <LayoutGroup id="pos-cart-lines">
                  <ul>
                    <AnimatePresence initial={false} mode="popLayout">
                      {remainingCartLines.map((line, index) => (
                        <PosCartLine
                          key={posCartLineReactKey(line, index)}
                          line={line}
                          enterAnimation={enteringLineIds.has(line.lineId)}
                          onEnterAnimationComplete={() =>
                            clearEnteringLine(line.lineId)
                          }
                          isActive={line.lineId === customizingLineId}
                          readOnly={isViewOnly}
                          lockOptionEdits={isQrCounterEditableCartLine(line)}
                          allowVoidSentLine={
                            !isViewOnly &&
                            !isTrainingMode &&
                            !isExternalContextCartLine(line)
                          }
                          useKitchenPrintAliases={useKitchenPrintAliases}
                          canDiscount={
                            !isViewOnly &&
                            isOpenCartLine(line) &&
                            !isQrCounterEditableCartLine(line)
                          }
                          isOptionsOpen={optionsLineId === line.lineId}
                          onOptionsOpenChange={(open) =>
                            handleCartLineOptionsOpenChange(line.lineId, open)
                          }
                          onOptionsClick={handleCartLineOptionsClick}
                          onDiscountClick={handleCartLineDiscountClick}
                          onPriceClick={
                            !isViewOnly &&
                            isOpenCartLine(line) &&
                            !isQrCounterEditableCartLine(line)
                              ? handleCartLinePriceClick
                              : undefined
                          }
                          onSelect={handleSelectCartLine}
                          onQtyClick={handleQtyClick}
                          onRemoveLine={handleRemoveLine}
                          onVoidSentLine={handleVoidSentLine}
                          onRemoveVariant={handleRemoveVariant}
                          onRemoveModifier={handleRemoveModifier}
                        />
                      ))}
                    </AnimatePresence>
                  </ul>
                </LayoutGroup>
              )}
            </div>

            <PosOrderPanelFooter
              subtotal={cartSubtotal}
              discount={footerDiscount}
              surchargeTotal={combinedSurchargeTotal}
              surchargeLabel={posSurchargeLabel}
              taxPercentage={storeProfile.taxPercentage}
              hasUnsentItems={hasUnsentItems}
              viewOnly={isViewOnly}
              onClear={handleClearOrder}
              onHold={handleFooterHold}
              onSend={handleSendOrder}
              onDiscount={handleOpenDiscountDrawer}
              className={cn(
                "transition-opacity duration-300",
                awaitingOrderType && "pointer-events-none",
              )}
            />

      </>
    );
  }


  return (
    <>
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#e8e8e8] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
        <PosChromeHeader
          onLogoClick={handleLogoHome}
          onOpenCashDrawer={handleOpenCashDrawer}
        />

        {isTrainingMode ? (
          <div className="shrink-0 bg-amber-400 px-4 py-2 text-center text-sm font-semibold uppercase tracking-wide text-amber-950">
            Training mode
          </div>
        ) : null}

        {linklyCardEnabled ? (
          <LinklyFailedSaleBanner
            outcome={linklyFailedOutcome}
            onDismiss={async () => {
              await clearLinklyLastTxnOutcome();
              setLinklyFailedOutcome(null);
            }}
            isReprintPending={isLinklyReprintPending}
            onReprint={async () => {
              if (!linklyFailedOutcome || isLinklyReprintPending) return;
              setIsLinklyReprintPending(true);
              try {
                const result = await printLinklyTxnReceipt(
                  {
                    txnRef: linklyFailedOutcome.txnRef,
                    sessionId: linklyFailedOutcome.sessionId,
                    outcome: linklyFailedOutcome.outcome,
                    success: false,
                    responseCode: linklyFailedOutcome.responseCode,
                    responseText: linklyFailedOutcome.responseText,
                    amtPurchase: linklyFailedOutcome.amountCents,
                  },
                  storeProfile || {},
                  { documentTitle: "CARD RESULT (FAILED)" },
                );
                if (result?.success) {
                  showDismissibleToast(
                    `Reprinted · TxnRef ${linklyFailedOutcome.txnRef || "—"}`,
                  );
                } else {
                  showDismissibleToast(result?.message || "Reprint failed");
                }
              } catch (error) {
                showDismissibleToast(error?.message || "Reprint failed");
              } finally {
                setIsLinklyReprintPending(false);
              }
            }}
          />
        ) : null}

        <PosLinePriceModal
          key={priceEditLineId || "pos-line-price-closed"}
          isOpen={Boolean(priceEditLineId)}
          itemName={
            cartLines.find((line) => line.lineId === priceEditLineId)?.title ||
            ""
          }
          initialPrice={chargedLineBasePrice(
            cartLines.find((line) => line.lineId === priceEditLineId),
          )}
          onClose={handleCloseLinePriceModal}
          onSave={handleSaveLinePrice}
        />

        <PosSoldOutModal
          item={soldOutItemId ? itemsById.get(soldOutItemId) || null : null}
          useKitchenPrintAliases={useKitchenPrintAliases}
          onClose={() => setSoldOutItemId(null)}
        />

        <PosTableEntryDrawer
          isOpen={Boolean(keypadDrawer)}
          mode={keypadDrawer?.mode || "table"}
          onClose={() => setKeypadDrawer(null)}
          initialNumber={keypadInitialNumber}
          disableNumberInput={Boolean(keypadDrawer?.disableNumberInput)}
          onConfirm={handleKeypadConfirm}
        />

        <PosTakeawayChoiceDrawer
          isOpen={isTakeawayChoiceOpen}
          showOrderTypeChoice={takeawayDineInChoiceEnabled}
          startPanel={
            takeawayDineInChoiceEnabled
              ? takeawayChoiceStartPanel
              : takeawayStartChoiceRequired
                ? "methods"
                : "none"
          }
          orderType={choiceOrderType}
          onOrderTypeChange={setChoiceOrderType}
          onCancel={handleTakeawayChoiceCancel}
          onChooseCustomer={handleChooseTakeawayCustomer}
          onChooseBuzzer={handleChooseTakeawayBuzzer}
          onConfirmOrderType={handleConfirmChoiceOrderType}
          onConfirmBuzzer={handleConfirmChoiceBuzzer}
          onConfirmCustomer={handleConfirmChoiceCustomer}
          requireName={takeawayRequireName}
          requirePhone={takeawayRequirePhone}
        />

        <PosTakeawayBuzzerDrawer
          isOpen={isTakeawayBuzzerDrawerOpen}
          onCancel={handleTakeawayBuzzerCancel}
          onConfirm={handleTakeawayBuzzerConfirm}
        />

        <PosTakeawayBuzzerDrawer
          isOpen={isTicketBuzzerDrawerOpen}
          onCancel={() => setIsTicketBuzzerDrawerOpen(false)}
          onConfirm={(number) => {
            setTicketBuzzerNumber(number);
            setIsTicketBuzzerDrawerOpen(false);
          }}
        />

        <PosTakeawayCustomerDrawer
          isOpen={isTakeawayCustomerDrawerOpen}
          onClose={handleTakeawayCustomerClose}
          onCancel={handleTakeawayCustomerCancel}
          onConfirm={handleTakeawayCustomerConfirm}
          locked={Boolean(pendingTakeaway)}
          requireName={
            (Boolean(pendingTakeaway) ||
              (resolvedOrderType === "takeaway" &&
                !hasTakeawayTableReference(resolvedTableNumber))) &&
            takeawayRequireName
          }
          requirePhone={
            (Boolean(pendingTakeaway) ||
              (resolvedOrderType === "takeaway" &&
                !hasTakeawayTableReference(resolvedTableNumber))) &&
            takeawayRequirePhone
          }
          initialName={customerName}
          initialPhone={customerPhone}
          initialEmail={customerEmail}
        />

        <PosDiscountDrawer
          isOpen={isDiscountDrawerOpen}
          onClose={handleCloseDiscountDrawer}
          subtotal={discountDrawerSubtotal}
          initialDigits={discountInitialDigits}
          title={discountDrawerTitle}
          onConfirm={handleDiscountConfirm}
        />

        <PosItemNoteDrawer
          isOpen={Boolean(noteLineId)}
          onClose={handleCloseItemNoteDrawer}
          onSave={handleSaveItemNote}
          itemTitle={
            noteLineId
              ? cartLines.find((line) => line.lineId === noteLineId)?.title ||
                ""
              : ""
          }
          initialNote={
            noteLineId
              ? cartLines.find((line) => line.lineId === noteLineId)?.notes ||
                ""
              : ""
          }
          initialIsTakeaway={
            noteLineId
              ? Boolean(
                  cartLines.find((line) => line.lineId === noteLineId)
                    ?.isTakeaway,
                )
              : false
          }
        />

        <PosPaymentDrawer
          isOpen={isPaymentDrawerOpen}
          onClose={() => setIsPaymentDrawerOpen(false)}
          amountDue={cartTotalAfterDiscount}
          onCompleteSale={handleCompleteSale}
          onPersistSale={handlePersistSale}
          onFinishPaidSale={handleFinishPaidSale}
          onPrintReceipt={handlePrintReceipt}
          splitEnabled={
            menuConfig?.splitPaymentEnabled === true ||
            splitPaidUnitIds.length > 0
          }
          splitUnits={splitUnits}
          splitCheckTotals={{
            subtotal: cartSubtotal,
            discount: footerDiscount,
            surchargeTotal: combinedSurchargeTotal,
            surchargeLabel: posSurchargeLabel,
          }}
          onSplitPaymentSimulated={handleSplitPaymentSimulated}
          isPrintingReceipt={isPrintingReceipt}
          isCompletingSale={isCompletingSale}
          trainingMode={isTrainingMode}
          onTrainingDone={handleTrainingPaymentDone}
          tyroCardEnabled={tyroCardEnabled}
          tyroConfig={tyroPayments}
          linklyCardEnabled={linklyCardEnabled}
          linklyConfig={linklyPayments}
          mx51CardEnabled={mx51CardEnabled}
          mx51Config={mx51Payments}
          onOpenCashDrawer={handleOpenCashDrawer}
        />

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* Left: current order (inline on md+; SideDrawer on mobile) */}
          {isDesktopPosLayout ? (
            <section className="flex w-[30%] min-w-[280px] max-w-[440px] shrink-0 flex-col bg-white pb-[env(safe-area-inset-bottom)]">
              {renderCurrentOrderPanelBody()}
            </section>
          ) : (
            <SideDrawer
              isOpen={isMobileOrderDrawerOpen}
              onClose={() => setIsMobileOrderDrawerOpen(false)}
              side="left"
              showHeader={false}
              widthClassName="w-[min(100%,22rem)]"
              panelClassName="bg-white"
              bodyClassName=""
              contentKey="pos-mobile-order-panel"
              ariaLabel="Current order"
            >
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
                {renderCurrentOrderPanelBody()}
              </div>
            </SideDrawer>
          )}

          {/* Right: POS menu layout (tabs + products) */}
          <section
            className={cn(
              "flex min-w-0 flex-1 transition-opacity duration-300",
              awaitingOrderType && "pointer-events-none opacity-35",
            )}
          >
            {/* Tabs column — z-30 + overhang so selected indicator sits on top of products */}
            <aside className="relative z-30 flex w-[110px] shrink-0 flex-col bg-[#f0f0f0] pb-[env(safe-area-inset-bottom)] sm:w-[132px] xl:w-[150px]">
              <button
                type="button"
                aria-label="Open order panel"
                aria-expanded={isMobileOrderDrawerOpen}
                onClick={() => setIsMobileOrderDrawerOpen(true)}
                className={cn(
                  "relative z-20 flex min-h-[56px] w-full shrink-0 flex-col items-center justify-center overflow-hidden border-l-[7px] border-l-[#301C0F] bg-[#301C0F] px-2.5 py-3 text-center text-white md:hidden",
                  selectedTabIndex === 0 && "rounded-br-2xl",
                )}
              >
                <span className="text-[11px] font-medium leading-none">
                  {orderHeader.kindLabel}
                </span>
                <span className="mt-1 max-w-full truncate text-xl font-bold leading-none tracking-tight">
                  {orderHeader.valueLabel}
                </span>
              </button>

              <div className="-mr-3 min-h-0 flex-1 overflow-y-auto pr-3">
                {tabs.length === 0 ? (
                  canEditMenu ? (
                    <button
                      type="button"
                      onClick={() => navigate("/settings/edit-menu")}
                      className="p-2.5 text-center text-[11px] font-medium text-neutral-500 underline xl:p-3 xl:text-xs"
                    >
                      No POS tabs yet. Edit menu
                    </button>
                  ) : (
                    <p className="p-2.5 text-center text-[11px] font-medium text-neutral-500 xl:p-3 xl:text-xs">
                      No POS tabs yet.
                    </p>
                  )
                ) : (
                  <div
                    className="flex min-h-full flex-col"
                    data-group-menu-style={posGroupMenuStyle}
                  >
                    {tabs.map((tab, index) => {
                      const isSelected = tab.id === selectedTabId;
                      const isAboveSelected =
                        selectedTabIndex >= 0 && index === selectedTabIndex - 1;
                      const isBelowSelected =
                        selectedTabIndex >= 0 && index === selectedTabIndex + 1;
                      const tabColor = tab.backgroundColor || "#d9d9d9";
                      const isGroupStyle2 =
                        posGroupMenuStyle === "style2" && !isSelected;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => handleTabClick(tab.id)}
                          className={cn(
                            "relative flex min-h-[56px] w-full shrink-0 items-center justify-start overflow-hidden border-l-[7px] px-2.5 py-4 text-left text-sm font-semibold text-neutral-900 xl:min-h-[72px] xl:px-3 xl:py-6 xl:text-lg",
                            isSelected
                              ? "bg-[#f0f0f0]"
                              : isGroupStyle2
                                ? "hover:brightness-[0.97]"
                                : "bg-white hover:bg-neutral-50",
                            isAboveSelected && "rounded-br-2xl",
                            isBelowSelected && "rounded-tr-2xl",
                            isSelected || customizingItem ? "z-20" : undefined,
                          )}
                          style={{
                            borderLeftColor: tabColor,
                            ...(isGroupStyle2
                              ? { backgroundColor: tabColor }
                              : null),
                          }}
                        >
                          <span className="line-clamp-2 pr-5 leading-tight">
                            {tab.name}
                          </span>
                          {isSelected ? (
                            <motion.span
                              layoutId="pos-tab-check"
                              initial={{ scale: 0.6, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={POS_TAB_CHECK_TRANSITION}
                              className="pointer-events-none absolute right-0 top-1/2 z-20 flex size-6 -translate-y-1/2 translate-x-1/2 items-center justify-center rounded-full bg-red-500 text-white shadow-md ring-2 ring-white"
                            >
                              <Check size={14} strokeWidth={3} />
                            </motion.span>
                          ) : null}
                        </button>
                      );
                    })}
                    <div
                      aria-hidden="true"
                      className={cn(
                        "min-h-0 flex-1 border-l-[7px] border-l-gray-200 bg-white",
                        selectedTabIndex === tabs.length - 1 &&
                          "rounded-tr-2xl",
                      )}
                    />
                  </div>
                )}
              </div>

              <div className="shrink-0">
                <button
                  type="button"
                  aria-label="Pay"
                  onClick={handleOpenPayment}
                  disabled={
                    isViewOnly ||
                    !canOpenPayment ||
                    isCompletingSale ||
                    isResumingOrder
                  }
                  className="flex w-full items-center justify-center gap-0 bg-[#ef3636] px-3 py-4 text-sm font-bold uppercase tracking-wide text-white transition-colors hover:bg-[#e0662e] active:bg-[#d45c24] disabled:cursor-not-allowed disabled:bg-neutral-400 disabled:hover:bg-neutral-400 sm:gap-1 xl:py-6 xl:text-lg"
                >
                  <span className="text-lg xl:text-xl">$</span>
                  Pay
                </button>
              </div>
            </aside>

            {/* Products / item customization */}
            <div className="relative z-0 min-h-0 min-w-0 flex-1 overflow-hidden bg-[#f0f0f0]">
              <PosMenuSearch
                query={menuSearchQuery}
                onQueryChange={setMenuSearchQuery}
                disabled={isViewOnly || awaitingOrderType}
              />
              <AnimatePresence mode="wait" initial={false}>
                {customizingItem &&
                isOpenCartLine(activeCartLine) &&
                !isQrCounterEditableCartLine(activeCartLine) ? (
                  <motion.div
                    key={`customize-${customizingLineId}`}
                    {...getPosPanelMotionProps(panelTransitionDirection)}
                    className="h-full min-h-0"
                  >
                    <PosItemCustomizePanel
                      item={customizingItem}
                      globalModifiers={globalModifiers || {}}
                      globalVariants={globalVariants || {}}
                      selectedVariants={panelSelections.selectedVariants}
                      selectedModifiers={panelSelections.selectedModifiers}
                      useKitchenPrintAliases={useKitchenPrintAliases}
                      menuStyle={posMenuStyle}
                      onSelectVariant={handleSelectVariant}
                      onToggleModifier={handleToggleModifier}
                    />
                  </motion.div>
                ) : isMenuSearchActive ? (
                  <motion.div
                    key={`search-${trimmedMenuSearchQuery}`}
                    {...getPosPanelMotionProps(panelTransitionDirection)}
                    className="h-full overflow-y-auto pt-16"
                  >
                    <div className="border-b border-neutral-200/80 px-4 pb-3 pt-1">
                      <h2 className="text-base font-semibold text-neutral-900 xl:text-xl">
                        Results for &ldquo;{trimmedMenuSearchQuery}&rdquo;
                      </h2>
                      {menuSearchResults.length > 0 ? (
                        <p className="mt-0.5 text-xs text-neutral-500 xl:text-sm">
                          {menuSearchResults.length} product
                          {menuSearchResults.length === 1 ? "" : "s"}
                        </p>
                      ) : null}
                    </div>
                    {menuSearchResults.length === 0 ? (
                      <div className="flex h-[calc(100%-4.5rem)] items-center justify-center px-6 text-center text-xs text-neutral-500 xl:text-sm">
                        No products match your search
                      </div>
                    ) : (
                      <div className="p-4">
                        <div
                          className={cn(
                            "grid grid-cols-2 items-stretch md:grid-cols-4 xl:grid-cols-5",
                            posMenuStyle === "style2" ? "gap-2" : "gap-1",
                          )}
                        >
                          {menuSearchResults.map((item) => (
                            <PosProductCard
                              key={item.id}
                              item={item}
                              onAdd={handleAddItem}
                              onAddAsNewLine={handleAddItemAsNewLine}
                              onLongPress={handleOpenSoldOutModal}
                              disabled={isViewOnly}
                              useKitchenPrintAliases={useKitchenPrintAliases}
                              menuStyle={posMenuStyle}
                              cartQty={cartQtyByItemId.get(item.id) || 0}
                              storeTimezone={storeProfile?.timezone}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </motion.div>
                ) : !selectedTab ? (
                  <motion.div
                    key="pos-tab-empty"
                    {...getPosPanelMotionProps(panelTransitionDirection)}
                    className="flex h-full items-center justify-center text-xs text-neutral-500 xl:text-sm"
                  >
                    Select a tab
                  </motion.div>
                ) : selectedTab.openItem ? (
                  <motion.div
                    key={`${selectedTabId}-open-item`}
                    {...getPosPanelMotionProps(panelTransitionDirection)}
                    className="flex h-full items-center justify-center px-6 text-center text-xs text-neutral-500 xl:text-sm"
                  >
                    Tap {selectedTab.name || "this tab"} to add a custom item
                  </motion.div>
                ) : selectedRows.length === 0 ? (
                  <motion.div
                    key={`${selectedTabId}-empty`}
                    {...getPosPanelMotionProps(panelTransitionDirection)}
                    className="flex h-full items-center justify-center text-xs text-neutral-500 xl:text-sm"
                  >
                    This tab has no products yet
                  </motion.div>
                ) : (
                  <motion.div
                    key={selectedTabId}
                    {...getPosPanelMotionProps(panelTransitionDirection)}
                    className="h-full overflow-y-auto"
                  >
                    <div className="flex flex-col gap-4 p-4">
                      {selectedRows.map((row) => {
                        const rowItems = (row.itemIds || [])
                          .map((id) => itemsById.get(id))
                          .filter(Boolean);

                        if (rowItems.length === 0) return null;

                        return (
                          <div
                            key={row.id}
                            className={cn(
                              "grid grid-cols-2 items-stretch md:grid-cols-4 xl:grid-cols-5",
                              posMenuStyle === "style2" ? "gap-2" : "gap-1",
                            )}
                          >
                            {rowItems.map((item) => (
                              <PosProductCard
                                key={`${row.id}-${item.id}`}
                                item={item}
                                onAdd={handleAddItem}
                                onAddAsNewLine={handleAddItemAsNewLine}
                                onLongPress={handleOpenSoldOutModal}
                                disabled={isViewOnly}
                                useKitchenPrintAliases={useKitchenPrintAliases}
                                menuStyle={posMenuStyle}
                                cartQty={cartQtyByItemId.get(item.id) || 0}
                                storeTimezone={storeProfile?.timezone}
                              />
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </section>
        </div>
      </div>
      <DismissibleToast
        toast={dismissibleToast}
        onDismiss={hideDismissibleToast}
      />
      <PosOpenItemDrawer
        isOpen={Boolean(openItemTab)}
        tabId={openItemTab?.id || ""}
        tabName={openItemTab?.name || ""}
        onClose={() => setOpenItemTab(null)}
        onAdd={addOpenItemLine}
      />
      <PosCancelSentLineDrawer
        drawerState={cancelSentLineDrawer}
        onClose={() => {
          if (!isVoidingLine) {
            setCancelSentLineDrawer(POS_CANCEL_SENT_LINE_DRAWER_CLOSED);
          }
        }}
        onConfirm={handleConfirmCancelSentLine}
        isSubmitting={isVoidingLine}
        useKitchenPrintAliases={useKitchenPrintAliases}
      />
    </>
  );
}
