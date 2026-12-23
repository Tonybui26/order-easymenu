"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/helper";
import { formatPosItemDisplayName } from "@/lib/helper/printNameAlias";
import { DEFAULT_TAX_PERCENTAGE } from "@/lib/helper/includedTax";
import PosOrderPanelFooter from "./PosOrderPanelFooter";

function formatMoney(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

/**
 * Multi-select unit list for POS split payment, with a check-style totals footer.
 */
export default function PosSplitPaymentList({
  units = [],
  selectedUnitIds = [],
  onToggleUnit,
  discount = null,
  surchargeTotal = 0,
  surchargeLabel = "Surcharge",
  taxPercentage = DEFAULT_TAX_PERCENTAGE,
  selectedSubtotal = 0,
}) {
  const selectedIds = new Set(selectedUnitIds);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#f2f2f2]">
      <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2">
        {units.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-neutral-500">
            No items left to pay
          </p>
        ) : (
          <ul>
            {units.map((unit) => {
              const isSelected = selectedIds.has(unit.unitId);
              return (
                <SplitUnitRow
                  key={unit.unitId}
                  unit={unit}
                  isSelected={isSelected}
                  onToggle={() => onToggleUnit?.(unit.unitId)}
                />
              );
            })}
          </ul>
        )}
      </div>

      <PosOrderPanelFooter
        subtotal={selectedSubtotal}
        discount={discount}
        surchargeTotal={surchargeTotal}
        surchargeLabel={surchargeLabel}
        taxPercentage={taxPercentage}
        totalsOnly
        className="bg-[#f2f2f2]"
      />
    </div>
  );
}

function SplitUnitRow({ unit, isSelected, onToggle }) {
  const variants = unit.selectedVariants || [];
  const modifiers = unit.selectedModifiers || [];
  const displayTitle =
    formatPosItemDisplayName(unit.title) || "Untitled";
  const isSentToKitchen = unit.kitchenStatus === "sent";

  return (
    <li className="m-2 my-1">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={isSelected}
        className={cn(
          "w-full overflow-hidden rounded-xl border-2 bg-white text-left transition-colors",
          isSelected
            ? "border-[#984B28] drop-shadow-md"
            : "border-[#f2f2f2] hover:border-[#dcdcdc]",
        )}
      >
        <div
          className={cn(
            "flex items-center gap-2 px-2.5 py-2 xl:gap-2.5 xl:px-3 xl:py-2.5",
            isSentToKitchen && "bg-red-100/25",
          )}
        >
          <span
            className={cn(
              "inline-flex size-6 shrink-0 items-center justify-center rounded-md border xl:size-7",
              isSelected
                ? "border-[#984B28] bg-[#984B28] text-white"
                : "border-neutral-200 bg-neutral-50 text-transparent",
            )}
            aria-hidden
          >
            <Check size={14} strokeWidth={2.5} />
          </span>
          <span className="inline-flex h-7 min-w-[1.75rem] shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 px-1.5 text-xs font-bold text-neutral-800 xl:h-8 xl:min-w-[2rem] xl:px-2 xl:text-sm">
            1
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <p className="min-w-0 text-sm font-medium text-neutral-800 xl:text-base">
                {displayTitle}
              </p>
              {unit.isTakeaway ? (
                <span className="inline-flex shrink-0 rounded-full bg-darken_primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                  Takeaway
                </span>
              ) : null}
            </div>
            {unit.notes ? (
              <p className="mt-0.5 truncate text-xs italic text-neutral-500">
                Note: {unit.notes}
              </p>
            ) : null}
          </div>
          <span className="inline-flex h-7 shrink-0 items-center justify-center rounded-md px-1.5 text-xs font-semibold tabular-nums text-neutral-800 xl:h-8 xl:px-2 xl:text-sm">
            {formatMoney(unit.price)}
          </span>
        </div>

        {variants.length > 0 || modifiers.length > 0 ? (
          <ul className="pb-1">
            {variants.map((variant) => {
              const optionLabel =
                formatPosItemDisplayName(variant.optionName) ||
                variant.optionName;
              return (
                <li
                  key={`variant-${unit.unitId}-${variant.groupName}-${variant.optionId}`}
                  className="flex items-center gap-2 py-1 pl-[3.75rem] pr-2.5 xl:pl-[4.25rem] xl:pr-3"
                >
                  <p className="min-w-0 flex-1 truncate text-xs text-neutral-500 xl:text-sm">
                    {optionLabel}
                  </p>
                </li>
              );
            })}
            {modifiers.map((modifier) => {
              const price = Number(modifier.priceModifier || 0);
              const optionLabel =
                formatPosItemDisplayName(modifier.optionName) ||
                modifier.optionName;
              return (
                <li
                  key={`modifier-${unit.unitId}-${modifier.groupName}-${modifier.optionId}`}
                  className="flex items-center gap-2 py-1 pl-[3.75rem] pr-2.5 xl:pl-[4.25rem] xl:pr-3"
                >
                  <p className="min-w-0 flex-1 truncate text-xs text-neutral-500 xl:text-sm">
                    {optionLabel}
                  </p>
                  {price > 0 ? (
                    <span className="min-w-[3rem] shrink-0 text-right text-xs tabular-nums text-neutral-600 xl:text-sm">
                      {formatMoney(price)}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </button>
    </li>
  );
}
