function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

export function modifiersPriceTotal(selectedModifiers = []) {
  return roundMoney(
    (selectedModifiers || []).reduce(
      (sum, modifier) => sum + Number(modifier.priceModifier || 0),
      0,
    ),
  );
}

export function variantSelectionKey(selectedVariants = []) {
  return (selectedVariants || [])
    .map((variant) => String(variant?.optionId || "").trim())
    .filter(Boolean)
    .sort()
    .join("|");
}

export function didVariantSelectionChange(prevVariants, nextVariants) {
  return (
    variantSelectionKey(prevVariants) !== variantSelectionKey(nextVariants)
  );
}

/** Item/variant portion of the current charged unit price. */
export function chargedLineBasePrice(line) {
  const modifiersTotal = modifiersPriceTotal(line?.selectedModifiers);
  const charged = Number(line?.price ?? line?.basePrice ?? 0);
  return roundMoney(Math.max(0, charged - modifiersTotal));
}

export function stripCartLineDiscountFields(line) {
  if (!line) return line;
  const {
    preManualUnitPrice: _preManualUnitPrice,
    manualDiscount: _manualDiscount,
    ...rest
  } = line;
  return rest;
}

/**
 * Keep a staff-edited base price and add current modifier prices.
 * Product and manual line discounts are cleared so the saved price is the charge.
 */
export function applyManualBaseLinePricing(
  line,
  selectedVariants,
  selectedModifiers,
  configKey,
) {
  const rest = stripCartLineDiscountFields(line);
  const basePrice = roundMoney(Math.max(0, Number(line?.basePrice || 0)));
  return {
    ...rest,
    selectedVariants,
    selectedModifiers,
    basePrice,
    price: roundMoney(basePrice + modifiersPriceTotal(selectedModifiers)),
    isManualPrice: true,
    configKey,
  };
}

export function applySavedLineBasePrice(line, nextBasePrice, configKey) {
  const basePrice = roundMoney(Math.max(0, Number(nextBasePrice) || 0));
  return applyManualBaseLinePricing(
    { ...line, basePrice },
    line?.selectedVariants || [],
    line?.selectedModifiers || [],
    configKey ?? line?.configKey,
  );
}
