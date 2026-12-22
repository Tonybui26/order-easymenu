"use client";

import { Folder, Percent, Printer, SquareX } from "lucide-react";
import { cn } from "@/lib/helper";
import {
  computeIncludedTaxFromInclusiveTotal,
  DEFAULT_TAX_PERCENTAGE,
} from "@/lib/helper/includedTax";

function formatMoney(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

function formatDiscountLabel(discount) {
  if (
    discount?.amount == null ||
    Number(discount.amount) <= 0 ||
    !discount?.type
  ) {
    return "-";
  }

  if (discount.type === "percent" && discount.percent != null) {
    return `-${Number(discount.percent).toFixed(2)}%`;
  }

  return `-${formatMoney(discount.amount)}`;
}

/**
 * Fixed footer for the POS order panel: totals + Clear / Hold|Send / Discount.
 * Middle action is Send when there are cart lines not yet sent to kitchen.
 */
export default function PosOrderPanelFooter({
  subtotal = 0,
  discount = null,
  surchargeTotal = 0,
  surchargeLabel = "Surcharge",
  taxPercentage = DEFAULT_TAX_PERCENTAGE,
  hasUnsentItems = false,
  viewOnly = false,
  onClear,
  onHold,
  onSend,
  onDiscount,
  className,
  /** Split tender: show the totals block without Clear / Send / Discount. */
  totalsOnly = false,
}) {
  const safeSubtotal = Math.max(0, Number(subtotal) || 0);
  const safeSurcharge = Math.max(0, Number(surchargeTotal) || 0);
  const discountAmount =
    discount?.amount == null || Number(discount.amount) <= 0
      ? null
      : Number(discount.amount);
  const total = Math.max(
    0,
    safeSubtotal + safeSurcharge - (discountAmount || 0),
  );
  const taxAmount = computeIncludedTaxFromInclusiveTotal(total, taxPercentage);
  const showSend = Boolean(hasUnsentItems) && !viewOnly;

  return (
    <div
      className={cn(
        "shrink-0 border-neutral-100 bg-[#f2f2f2] p-2 pt-1",
        className,
      )}
    >
      <div className="overflow-hidden rounded-xl border-[#efefef] bg-white drop-shadow-md">
        <div
          className={cn(
            "grid grid-cols-[1.15fr_1fr]",
            !totalsOnly && "border-b border-neutral-100",
          )}
        >
          <div className="space-y-0.5 border-r border-[#f2f2f2] px-2.5 py-2 text-xs font-semibold uppercase tracking-wide text-neutral-500 xl:space-y-1 xl:px-3 xl:py-2.5 xl:text-base">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-neutral-400">Discount</span>
              <span className="tabular-nums text-neutral-600">
                {formatDiscountLabel(discount)}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-neutral-400">Subtotal</span>
              <span className="tabular-nums text-neutral-600">
                {formatMoney(safeSubtotal)}
              </span>
            </div>
            {safeSurcharge > 0 && (
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-neutral-400">{surchargeLabel}</span>
                <span className="tabular-nums text-neutral-600">
                  {formatMoney(safeSurcharge)}
                </span>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-neutral-400">Tax (GST)</span>
              <span className="tabular-nums text-neutral-600">
                {formatMoney(taxAmount)}
              </span>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center px-2.5 py-2 text-center xl:px-3 xl:py-2.5">
            <span className="text-sm font-bold uppercase tracking-wide text-neutral-900 xl:text-base">
              Total
            </span>
            <span className="text-xl font-bold text-[#e72a2a] xl:text-2xl">
              {formatMoney(total)}
            </span>
          </div>
        </div>

        {totalsOnly ? null : (
          <div className="flex bg-[#f8f9fb]">
            <FooterAction
              icon={SquareX}
              label=""
              ariaLabel="Clear"
              onClick={onClear}
              disabled={viewOnly}
              className="border-neutral-[#e1e1e1] border-r px-6"
            />
            <FooterAction
              icon={showSend ? Printer : Folder}
              label={showSend ? "Send" : "Hold"}
              onClick={showSend ? onSend : onHold}
              disabled={!showSend && !viewOnly && !onHold}
              className="border-neutral-[#e1e1e1] flex-1 border-r"
            />
            <FooterAction
              icon={Percent}
              label="Discount"
              onClick={onDiscount}
              disabled={viewOnly}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function FooterAction({
  icon: Icon,
  label,
  ariaLabel,
  onClick,
  disabled = false,
  className,
  iconClassName,
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel || undefined}
      className={cn(
        "flex min-h-[3.5rem] items-center justify-center gap-1.5 px-2 text-xs font-semibold uppercase tracking-wide text-neutral-900 transition-colors xl:min-h-[4.25rem] xl:gap-2 xl:text-sm",
        disabled
          ? "cursor-not-allowed opacity-40"
          : "hover:bg-neutral-200/80 active:bg-neutral-300/70",
        className,
      )}
    >
      <Icon
        strokeWidth={1.5}
        className={cn("size-[18px] shrink-0 xl:size-[22px]", iconClassName)}
      />
      {label}
    </button>
  );
}
