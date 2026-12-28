import { buildCustomerDisplayCartSnapshot } from "@/lib/customerDisplay/customerDisplay";
import { heldEntryTableNames } from "@/lib/pos/posTableMapMerge";

function roundMoney(amount) {
  return Math.round(Number(amount || 0) * 100) / 100;
}

function sectionLinesForDisplay(previewSections = []) {
  const sections = previewSections || [];
  const unpaid = sections.filter((section) => !section?.allPaid);
  const source = unpaid.length > 0 ? unpaid : sections;
  return source.flatMap((section) => section?.lines || []);
}

function sumLineTotals(lines = []) {
  return roundMoney(
    lines.reduce((sum, line) => {
      const quantity = Number(line?.quantity || 1);
      const unitPrice = Number(line?.price || 0);
      return sum + unitPrice * quantity;
    }, 0),
  );
}

/**
 * Rear-display snapshot for a table-map tap.
 * Occupied tables use the drawer check. A new table shows the table with no items.
 */
export function buildTableMapCustomerDisplaySnapshot({
  tableName = "",
  heldOrder = null,
  previewSections = [],
  surchargeLines = [],
  extraSurcharges = [],
  serviceAmount = 0,
}) {
  const seats = heldOrder ? heldEntryTableNames(heldOrder) : [];
  const headerValue = seats.length
    ? seats.join(", ")
    : String(tableName || heldOrder?.table || "").trim();
  const cartLines = sectionLinesForDisplay(previewSections);
  const namedSurcharges = [
    ...(surchargeLines || []),
    ...(extraSurcharges || []),
  ].filter((line) => Number(line?.amount || 0) > 0);
  const surchargeAmount = roundMoney(
    namedSurcharges.reduce((sum, line) => sum + Number(line.amount || 0), 0),
  );
  const itemSubtotal = sumLineTotals(cartLines);
  const amountDue =
    heldOrder?.amountDue != null
      ? Number(heldOrder.amountDue)
      : itemSubtotal + surchargeAmount;
  const total = roundMoney(amountDue + Number(serviceAmount || 0));

  return buildCustomerDisplayCartSnapshot({
    cartLines,
    isPayableLine: () => true,
    subtotal: itemSubtotal,
    total,
    tableNumber: headerValue,
    customerName: String(heldOrder?.customerName || "").trim(),
    orderType: "dine-in",
    headerKind: "Table",
    headerValue,
    headerType: "DINE-IN",
    surcharges: namedSurcharges.map((line) => ({
      description: line.label || line.description || "Surcharge",
      amount: line.amount,
    })),
    surchargeAmount,
    allowEmptyCart: Boolean(headerValue),
  });
}
