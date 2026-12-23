import {
  computeIncludedTaxFromInclusiveTotal,
  DEFAULT_TAX_PERCENTAGE,
} from "@/lib/helper/includedTax";

export function roundSplitMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

export function splitUnitId(lineId, unitIndex) {
  return `${String(lineId || "")}::${Number(unitIndex) || 0}`;
}

/**
 * Expand payable cart lines into one selectable row per unit.
 * @param {object[]} lines
 * @returns {object[]}
 */
export function expandCartLinesToSplitUnits(lines = []) {
  const units = [];

  for (const line of lines || []) {
    const quantity = Math.max(1, Math.floor(Number(line?.quantity) || 1));
    const unitPrice = roundSplitMoney(line?.price || 0);

    for (let unitIndex = 0; unitIndex < quantity; unitIndex += 1) {
      units.push({
        unitId: splitUnitId(line.lineId, unitIndex),
        lineId: line.lineId,
        unitIndex,
        title: line.title,
        notes: line.notes || "",
        isTakeaway: Boolean(line.isTakeaway),
        kitchenStatus: line.kitchenStatus || null,
        selectedVariants: line.selectedVariants || [],
        selectedModifiers: line.selectedModifiers || [],
        basePrice: Number(line.basePrice ?? line.price ?? 0),
        price: unitPrice,
      });
    }
  }

  return units;
}

export function sumSplitUnitPrices(units = []) {
  return roundSplitMoney(
    (units || []).reduce((sum, unit) => sum + Number(unit?.price || 0), 0),
  );
}

/**
 * Remaining check discount after some units have already been paid.
 * Percent discounts stay a percent of the remaining subtotal.
 * Dollar discounts shrink with the remaining share of the original subtotal.
 */
export function remainingCheckDiscount({
  discount = null,
  remainingSubtotal = 0,
  originalSubtotal = 0,
} = {}) {
  const remaining = Math.max(0, Number(remainingSubtotal) || 0);
  const original = Math.max(0, Number(originalSubtotal) || 0);
  if (!discount || remaining <= 0) return null;

  if (discount.type === "percent" && discount.percent != null) {
    const percent = Number(discount.percent) || 0;
    const amount = roundSplitMoney((remaining * percent) / 100);
    if (amount <= 0) return null;
    return { amount, type: "percent", percent };
  }

  const originalAmount = Math.max(0, Number(discount.amount) || 0);
  if (originalAmount <= 0) return null;
  const share =
    original > 0 ? remaining / original : remaining > 0 ? 1 : 0;
  const amount = roundSplitMoney(originalAmount * share);
  if (amount <= 0) return null;
  return {
    amount,
    type: discount.type || "dollar",
    percent: discount.percent ?? null,
  };
}

/**
 * Proportional selected-item totals for the remaining check.
 */
export function computeSplitSelectionTotals({
  units = [],
  selectedUnitIds = [],
  remainingSubtotal = 0,
  remainingDiscountAmount = 0,
  remainingSurchargeTotal = 0,
  taxPercentage = DEFAULT_TAX_PERCENTAGE,
} = {}) {
  const selectedIds = new Set(selectedUnitIds || []);
  const selectedUnits = (units || []).filter((unit) =>
    selectedIds.has(unit.unitId),
  );
  const selectedSubtotal = sumSplitUnitPrices(selectedUnits);
  const remaining = Math.max(0, Number(remainingSubtotal) || 0);
  const ratio =
    remaining > 0 ? Math.min(1, selectedSubtotal / remaining) : 0;
  const discountAmount = roundSplitMoney(
    Math.max(0, Number(remainingDiscountAmount) || 0) * ratio,
  );
  const surchargeTotal = roundSplitMoney(
    Math.max(0, Number(remainingSurchargeTotal) || 0) * ratio,
  );
  const total = roundSplitMoney(
    Math.max(0, selectedSubtotal + surchargeTotal - discountAmount),
  );
  const taxAmount = computeIncludedTaxFromInclusiveTotal(total, taxPercentage);

  return {
    selectedCount: selectedUnits.length,
    selectedSubtotal,
    discountAmount,
    surchargeTotal,
    taxAmount,
    total,
  };
}

/**
 * Drop paid units from cart lines by reducing quantity or removing the line.
 */
export function applyPaidSplitUnitsToCartLines(cartLines = [], paidUnitIds = []) {
  const paidIds = new Set(paidUnitIds || []);
  if (paidIds.size === 0) return cartLines || [];

  const nextLines = [];
  for (const line of cartLines || []) {
    if (line?.kitchenStatus === "cancelled") {
      nextLines.push(line);
      continue;
    }
    const quantity = Math.max(1, Math.floor(Number(line?.quantity) || 1));
    let paidCount = 0;
    for (let unitIndex = 0; unitIndex < quantity; unitIndex += 1) {
      if (paidIds.has(splitUnitId(line.lineId, unitIndex))) paidCount += 1;
    }
    const remaining = quantity - paidCount;
    if (remaining <= 0) continue;
    if (remaining === quantity) {
      nextLines.push(line);
      continue;
    }
    nextLines.push({ ...line, quantity: remaining });
  }
  return nextLines;
}

export function unpaidSplitUnits(units = [], paidUnitIds = []) {
  const paidIds = new Set(paidUnitIds || []);
  if (paidIds.size === 0) return units || [];
  return (units || []).filter((unit) => !paidIds.has(unit.unitId));
}

/** First N unit indexes on each line, matching saved paidQuantity. */
export function paidUnitIdsFromCartLines(lines = []) {
  const ids = [];
  for (const line of lines || []) {
    if (line?.kitchenStatus === "cancelled") continue;
    const quantity = Math.max(1, Math.floor(Number(line?.quantity) || 1));
    const paid = Math.min(
      quantity,
      Math.max(0, Math.floor(Number(line?.paidQuantity) || 0)),
    );
    for (let unitIndex = 0; unitIndex < paid; unitIndex += 1) {
      ids.push(splitUnitId(line.lineId, unitIndex));
    }
  }
  return ids;
}

export function collectSplitPayments(orders = []) {
  const payments = [];
  for (const order of orders || []) {
    for (const payment of order?.splitPayments || []) {
      if (payment) payments.push(payment);
    }
  }
  return payments;
}

export function splitPaymentAmount(payment) {
  return roundSplitMoney(
    Number(payment?.amountDue || 0) + Number(payment?.processingFee || 0),
  );
}

export function isCashSplitMethod(method) {
  const value = String(method || "").trim().toLowerCase();
  return value === "counter-cash" || value === "cash";
}

export function isCardSplitMethod(method) {
  const value = String(method || "").trim().toLowerCase();
  return value === "counter-card" || value === "credit-card";
}

/** Cart lines covering only the selected split units, for a split invoice. */
export function cartLinesForSplitUnits(cartLines = [], unitIds = []) {
  const counts = new Map();
  for (const unitId of unitIds || []) {
    const lineId = String(unitId || "").split("::")[0];
    if (!lineId) continue;
    counts.set(lineId, (counts.get(lineId) || 0) + 1);
  }
  if (counts.size === 0) return [];

  return (cartLines || [])
    .filter((line) => counts.has(line.lineId))
    .map((line) => ({
      ...line,
      quantity: counts.get(line.lineId),
    }));
}
