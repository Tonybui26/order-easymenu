"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
} from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/lib/helper";
import { formatPosItemDisplayName } from "@/lib/helper/printNameAlias";

const ACTION_WIDTH = 88;
/** Narrower swipe action for item discount (%). */
const DISCOUNT_ACTION_WIDTH = 52;
const SWIPE_SPRING = { type: "spring", damping: 28, stiffness: 320 };
const CART_LINE_LAYOUT_SPRING = { type: "spring", damping: 28, stiffness: 320 };
const OPEN_VELOCITY = -400;
/** Ignore content clicks synthesized after a swipe (WebViews fire these late). */
const POST_DRAG_CLICK_SUPPRESS_MS = 450;
/** Dedupe pointerup + click so Option / Discount only open once per gesture. */
const ACTION_ACTIVATE_DEDUPE_MS = 400;

const CART_LINE_ITEM_VARIANTS = {
  hidden: { opacity: 0, y: -20, scale: 0.97 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      y: CART_LINE_LAYOUT_SPRING,
      opacity: { duration: 0.2, ease: "easeOut" },
      scale: { duration: 0.2, ease: "easeOut" },
    },
  },
  exit: {
    opacity: 0,
    scale: 0.97,
    transition: { duration: 0.15, ease: "easeIn" },
  },
};

function formatMoney(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

/**
 * POS cart line with indented variant/modifier rows (design reference).
 * Highlight background only when the line is active/selected for editing.
 * Swipe left to reveal Discount (unsent) + Option actions.
 */
export default function PosCartLine({
  line,
  enterAnimation = false,
  onEnterAnimationComplete,
  isActive = false,
  readOnly = false,
  /** Hide variant/modifier remove controls while keeping qty/line remove. */
  lockOptionEdits = false,
  allowVoidSentLine = false,
  /** Show Discount in the swipe reveal (unsent / open lines only). */
  canDiscount = false,
  useKitchenPrintAliases = false,
  isOptionsOpen = false,
  onOptionsOpenChange,
  onOptionsClick,
  onDiscountClick,
  onPriceClick,
  onSelect,
  onQtyClick,
  onRemoveLine,
  onVoidSentLine,
  onRemoveVariant,
  onRemoveModifier,
}) {
  const qty = line.quantity || 1;
  const basePrice = Number(line.basePrice ?? line.price ?? 0);
  const variants = line.selectedVariants || [];
  const modifiers = line.selectedModifiers || [];
  const modifiersTotal = modifiers.reduce(
    (sum, modifier) => sum + Number(modifier.priceModifier || 0),
    0,
  );
  const listUnitPrice =
    Math.round((basePrice + modifiersTotal) * 100) / 100;
  const chargedUnitPrice = Number(line.price ?? listUnitPrice);
  const hasProductDiscount = chargedUnitPrice < listUnitPrice - 0.001;
  const hasChildren = variants.length > 0 || modifiers.length > 0;
  const isSentToKitchen = line.kitchenStatus === "sent";
  const isCancelled = line.kitchenStatus === "cancelled";
  const isMarkedTakeaway = line.isTakeaway === true;
  const isLocked = readOnly || isSentToKitchen || isCancelled;
  const showVoidSentButton =
    allowVoidSentLine && isSentToKitchen && !isCancelled;
  const showRemoveUnsentButton = !readOnly && !isSentToKitchen && !isCancelled;
  const showRemoveOptionButton = showRemoveUnsentButton && !lockOptionEdits;
  const showDiscountAction = Boolean(canDiscount) && showRemoveUnsentButton;
  const canEditPrice =
    Boolean(onPriceClick) && showRemoveUnsentButton && !lockOptionEdits;
  const canSwipeOptions =
    !readOnly &&
    !isCancelled &&
    (!isSentToKitchen || showVoidSentButton);
  const revealWidth = showDiscountAction
    ? ACTION_WIDTH + DISCOUNT_ACTION_WIDTH
    : ACTION_WIDTH;
  const openOffset = -revealWidth;
  const openThreshold = revealWidth * 0.35;
  const strikeClass = isCancelled ? "line-through decoration-neutral-400" : "";
  const nameOptions = { useKitchenPrintAliases };
  const displayTitle =
    formatPosItemDisplayName(line.title, nameOptions) || "Untitled";

  const x = useMotionValue(0);
  const isOpenRef = useRef(false);
  const isDraggingRef = useRef(false);
  const dragPointerIdRef = useRef(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef(null);
  const optionArmedRef = useRef(false);
  const optionLayerRef = useRef(null);
  const lastActionActivateAtRef = useRef(0);
  const openOffsetRef = useRef(openOffset);
  openOffsetRef.current = openOffset;
  const [isRevealed, setIsRevealed] = useState(false);

  useMotionValueEvent(x, "change", (latest) => {
    isOpenRef.current = latest <= openOffsetRef.current / 2;
  });

  function syncOptionLayerInteractive(active) {
    const el = optionLayerRef.current;
    if (!el) return;
    // Apply immediately so the next tap hits Option without waiting for paint.
    el.style.pointerEvents = active ? "auto" : "";
    el.style.zIndex = active ? "3" : "";
  }

  useEffect(() => {
    if (!canSwipeOptions) {
      setIsRevealed(false);
      optionArmedRef.current = false;
      syncOptionLayerInteractive(false);
      animate(x, 0, SWIPE_SPRING);
      return;
    }
    setIsRevealed(isOptionsOpen);
    optionArmedRef.current = isOptionsOpen;
    syncOptionLayerInteractive(isOptionsOpen);
    animate(x, isOptionsOpen ? openOffset : 0, SWIPE_SPRING);
  }, [canSwipeOptions, isOptionsOpen, openOffset, x]);

  useEffect(() => {
    return () => {
      if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
    };
  }, []);

  function armPostDragClickSuppress() {
    suppressClickRef.current = true;
    if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current);
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressTimerRef.current = null;
    }, POST_DRAG_CLICK_SUPPRESS_MS);
  }

  function snapTo(open) {
    if (!canSwipeOptions) {
      flushSync(() => {
        setIsRevealed(false);
      });
      optionArmedRef.current = false;
      syncOptionLayerInteractive(false);
      animate(x, 0, SWIPE_SPRING);
      onOptionsOpenChange?.(false);
      return;
    }

    // Flush reveal before drag handlers return so Option is tappable immediately
    // (className pointer-events otherwise waits a frame; WebViews drop that tap).
    flushSync(() => {
      setIsRevealed(open);
    });
    optionArmedRef.current = open;
    syncOptionLayerInteractive(open);
    if (open) {
      x.set(openOffset);
    } else {
      animate(x, 0, SWIPE_SPRING);
    }
    onOptionsOpenChange?.(open);
  }

  function handleDragStart(event) {
    if (!canSwipeOptions) return;
    // While revealed, only tap-to-close — horizontal drag fights list scroll on device.
    if (isRevealed || isOptionsOpen || optionArmedRef.current) return;
    isDraggingRef.current = true;
    dragPointerIdRef.current = event?.pointerId ?? null;
    suppressClickRef.current = true;
  }

  function handleDragEnd(_, info) {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    const shouldOpen =
      info.offset.x < -openThreshold || info.velocity.x < OPEN_VELOCITY;
    snapTo(shouldOpen);
    armPostDragClickSuppress();
    // Drop swipe pointer id after the gesture settles so Option can accept the next tap.
    window.setTimeout(() => {
      dragPointerIdRef.current = null;
    }, 0);
  }

  function handleContentActivate() {
    if (suppressClickRef.current || isDraggingRef.current) return;
    if (isRevealed || isOptionsOpen || isOpenRef.current) {
      snapTo(false);
      return;
    }
    if (!isLocked) onSelect?.(line.lineId);
  }

  function canActivateRevealedAction(event) {
    if (!optionArmedRef.current && !isRevealed && !isOptionsOpen) return false;
    if (isDraggingRef.current) return false;
    // Ignore the finger that performed the swipe if it lifts on an action.
    if (
      event.pointerId != null &&
      dragPointerIdRef.current != null &&
      event.pointerId === dragPointerIdRef.current
    ) {
      return false;
    }

    const now = performance.now();
    if (now - lastActionActivateAtRef.current < ACTION_ACTIVATE_DEDUPE_MS) {
      return false;
    }
    lastActionActivateAtRef.current = now;
    // Clear content-click suppress so we don't leave a dead zone after opening notes.
    suppressClickRef.current = false;
    if (suppressTimerRef.current) {
      clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = null;
    }
    return true;
  }

  function handleOptionActivate(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!canActivateRevealedAction(event)) return;
    // Prefer pointerup on touch: after a swipe, WebViews often swallow the first click.
    // SideDrawer ignores orphan backdrop clicks, so pointerup-open is safe.
    onOptionsClick?.(line.lineId);
  }

  function handleDiscountActivate(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!showDiscountAction) return;
    if (!canActivateRevealedAction(event)) return;
    onDiscountClick?.(line.lineId);
  }

  return (
    <motion.li
      layout="position"
      variants={CART_LINE_ITEM_VARIANTS}
      initial={enterAnimation ? "hidden" : false}
      animate="visible"
      exit="exit"
      transition={{ layout: CART_LINE_LAYOUT_SPRING }}
      onAnimationComplete={(definition) => {
        if (definition === "visible" && enterAnimation) {
          onEnterAnimationComplete?.();
        }
      }}
      data-pos-cart-line-id={line.lineId}
      className={cn(
        "relative m-2 my-1 overflow-hidden rounded-xl border-2 border-[#f2f2f2] bg-white transition-colors will-change-transform",
        isActive ? "border-[#dcdcdc] drop-shadow-md" : "",
        isCancelled && "bg-neutral-50/80",
      )}
    >
      {canSwipeOptions ? (
        <div
          ref={optionLayerRef}
          className={cn(
            "absolute inset-y-0 right-0 flex",
            // When revealed, sit above the sliding row so taps reach actions
            // even while the open spring is still settling.
            isRevealed ? "z-[3]" : "pointer-events-none z-0",
          )}
          style={{ width: revealWidth }}
        >
          {showDiscountAction ? (
            <button
              type="button"
              onPointerUp={handleDiscountActivate}
              onClick={handleDiscountActivate}
              className="flex h-full flex-col items-center justify-center bg-[#1f6b4a] px-1 text-center text-base font-bold leading-none text-white transition-colors hover:bg-[#185a3e] active:bg-[#134833]"
              style={{ width: DISCOUNT_ACTION_WIDTH }}
              aria-label={`Discount for ${displayTitle}`}
            >
              %
            </button>
          ) : null}
          <button
            type="button"
            onPointerUp={handleOptionActivate}
            onClick={handleOptionActivate}
            className="flex h-full flex-col items-center justify-center rounded-r-[0.75rem] bg-[#301C0F] px-2 text-center text-xs font-bold uppercase tracking-wide text-white transition-colors hover:bg-[#3d2614] active:bg-[#24150b]"
            style={{ width: ACTION_WIDTH }}
            aria-label={`Options for ${displayTitle}`}
          >
            Option
          </button>
        </div>
      ) : null}

      <motion.div
        style={{ x: canSwipeOptions ? x : 0 }}
        drag={canSwipeOptions && !isRevealed && !isOptionsOpen ? "x" : false}
        dragConstraints={{ left: openOffset, right: 0 }}
        dragElastic={0.12}
        dragDirectionLock
        dragMomentum={false}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        className="relative z-[2] touch-pan-y rounded-[calc(0.75rem-2px)] bg-white"
      >
        {isSentToKitchen && !isCancelled ? (
          <div
            className="pointer-events-none absolute inset-0 z-[1] bg-red-100/25"
            aria-hidden
          />
        ) : null}

        <div
          role={isLocked && !canSwipeOptions ? undefined : "button"}
          tabIndex={isLocked && !canSwipeOptions ? undefined : 0}
          onClick={handleContentActivate}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            handleContentActivate();
          }}
          className={cn(
            "relative z-[2] flex items-center gap-2 px-2.5 py-2 xl:gap-2.5 xl:px-3 xl:py-2.5",
            (!isLocked || canSwipeOptions) && "cursor-pointer",
            (isSentToKitchen || isCancelled) && "text-neutral-500",
          )}
          aria-label={
            isCancelled
              ? `${displayTitle}, voided`
              : isSentToKitchen
                ? `${displayTitle}, sent to kitchen`
                : isMarkedTakeaway
                  ? `${displayTitle}, marked for takeaway`
                  : undefined
          }
        >
          {isLocked ? (
            <span
              className={cn(
                "inline-flex h-7 min-w-[1.75rem] shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 px-1.5 text-xs font-bold text-neutral-800 xl:h-8 xl:min-w-[2rem] xl:px-2 xl:text-sm",
                strikeClass,
              )}
            >
              {qty}
            </span>
          ) : (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                if (isRevealed || isOptionsOpen) {
                  snapTo(false);
                  return;
                }
                onQtyClick?.(line.lineId);
              }}
              className="inline-flex h-7 min-w-[1.75rem] shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-white px-1.5 text-xs font-bold text-neutral-800 shadow-sm transition-colors hover:bg-neutral-50 active:bg-neutral-100 xl:h-8 xl:min-w-[2rem] xl:px-2 xl:text-sm"
              aria-label={`Edit quantity of ${displayTitle}`}
            >
              {qty}
            </button>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <p
                className={cn(
                  "min-w-0 text-sm font-medium text-neutral-800 xl:text-base",
                  strikeClass,
                  isCancelled && "text-neutral-400",
                )}
              >
                {displayTitle}
              </p>
              {isMarkedTakeaway ? (
                <span
                  className={cn(
                    "inline-flex shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                    isCancelled
                      ? "bg-neutral-200 text-neutral-500"
                      : "bg-darken_primary text-white",
                  )}
                >
                  Takeaway
                </span>
              ) : null}
            </div>
            {isCancelled && line.cancelReason ? (
              <p className="mt-0.5 truncate text-xs text-neutral-400">
                Voided: {line.cancelReason}
              </p>
            ) : null}
            {!isCancelled && line.notes ? (
              <p className="mt-0.5 truncate text-xs italic text-neutral-500">
                Note: {line.notes}
              </p>
            ) : null}
          </div>

          <span
            role={canEditPrice ? "button" : undefined}
            tabIndex={canEditPrice ? 0 : undefined}
            onClick={
              canEditPrice
                ? (event) => {
                    event.stopPropagation();
                    if (suppressClickRef.current || isDraggingRef.current) {
                      return;
                    }
                    if (isRevealed || isOptionsOpen) {
                      snapTo(false);
                      return;
                    }
                    onPriceClick?.(line.lineId);
                  }
                : undefined
            }
            onKeyDown={
              canEditPrice
                ? (event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    event.stopPropagation();
                    onPriceClick?.(line.lineId);
                  }
                : undefined
            }
            className={cn(
              "inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-semibold tabular-nums text-neutral-800 xl:h-8 xl:px-2 xl:text-sm",
              canEditPrice
                ? "cursor-pointer bg-neutral-100 transition-colors hover:bg-neutral-200 active:bg-neutral-300"
                : "border-neutral-200 bg-white",
              strikeClass,
              isCancelled && "text-neutral-400",
            )}
            aria-label={
              canEditPrice ? `Edit price of ${displayTitle}` : undefined
            }
          >
            {hasProductDiscount ? (
              <>
                <span className="font-medium text-neutral-400 line-through">
                  {formatMoney(listUnitPrice)}
                </span>
                <span>{formatMoney(chargedUnitPrice)}</span>
              </>
            ) : (
              formatMoney(basePrice)
            )}
          </span>

          {showVoidSentButton ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onVoidSentLine?.(line.lineId);
              }}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[#ef3636] text-white transition-colors hover:bg-[#e0662e] active:bg-[#d45c24]"
              aria-label={`Void ${displayTitle}`}
            >
              <X size={14} strokeWidth={2.5} />
            </button>
          ) : null}

          {showRemoveUnsentButton ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onRemoveLine?.(line.lineId);
              }}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[#ef3636] text-white transition-colors hover:bg-[#e0662e] active:bg-[#d45c24]"
              aria-label={`Remove ${displayTitle}`}
            >
              <X size={14} strokeWidth={2.5} />
            </button>
          ) : null}
        </div>

        {hasChildren ? (
          <ul
            className={cn(
              "relative z-[2] pb-1",
              (isSentToKitchen || isCancelled) && "text-neutral-500",
            )}
          >
            {variants.map((variant) => {
              const optionLabel =
                formatPosItemDisplayName(variant.optionName, nameOptions) ||
                variant.optionName;
              return (
                <li
                  key={`variant-${variant.groupName}-${variant.optionId}`}
                  className="flex items-center gap-2 py-1 pl-[2.75rem] pr-2.5 xl:gap-2.5 xl:py-1.5 xl:pl-[3.25rem] xl:pr-3"
                >
                  <p
                    className={cn(
                      "min-w-0 flex-1 truncate text-xs text-neutral-500 xl:text-sm",
                      strikeClass,
                    )}
                  >
                    {optionLabel}
                  </p>
                  <span className="w-12 shrink-0" aria-hidden />
                  {showRemoveOptionButton ? (
                    <button
                      type="button"
                      onClick={() =>
                        onRemoveVariant?.(line.lineId, variant.optionId)
                      }
                      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[#ef3636] text-white transition-colors hover:bg-[#e0662e] active:bg-[#d45c24]"
                      aria-label={`Remove ${optionLabel}`}
                    >
                      <X size={14} strokeWidth={2.5} />
                    </button>
                  ) : null}
                </li>
              );
            })}

            {modifiers.map((modifier) => {
              const price = Number(modifier.priceModifier || 0);
              const optionLabel =
                formatPosItemDisplayName(modifier.optionName, nameOptions) ||
                modifier.optionName;
              return (
                <li
                  key={`modifier-${modifier.groupName}-${modifier.optionId}`}
                  className="flex items-center gap-2 py-1 pl-[2.75rem] pr-2.5 xl:gap-2.5 xl:py-1.5 xl:pl-[3.25rem] xl:pr-3"
                >
                  <p
                    className={cn(
                      "min-w-0 flex-1 truncate text-xs text-neutral-500 xl:text-sm",
                      strikeClass,
                    )}
                  >
                    {optionLabel}
                  </p>
                  {price > 0 ? (
                    <span
                      className={cn(
                        "min-w-[3rem] shrink-0 text-right text-xs tabular-nums text-neutral-600 xl:text-sm",
                        strikeClass,
                      )}
                    >
                      {formatMoney(price)}
                    </span>
                  ) : (
                    <span className="min-w-[3rem] shrink-0" aria-hidden />
                  )}
                  {showRemoveOptionButton ? (
                    <button
                      type="button"
                      onClick={() =>
                        onRemoveModifier?.(line.lineId, modifier.optionId)
                      }
                      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[#ef3636] text-white transition-colors hover:bg-[#e0662e] active:bg-[#d45c24]"
                      aria-label={`Remove ${optionLabel}`}
                    >
                      <X size={14} strokeWidth={2.5} />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </motion.div>
    </motion.li>
  );
}
