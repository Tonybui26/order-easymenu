import { isStarPrntPrinter } from "@/lib/constants/printerLanguages";
import { formatSciReceiptEscPos } from "./formatSciReceiptEscPos";
import { formatSciReceiptStarPrnt } from "./formatSciReceiptStarPrnt";

/**
 * @param {{ receiptText: string, documentTitle?: string }} payload
 * @param {Object} printer
 */
export function formatSciReceiptForPrinter(payload, printer) {
  if (isStarPrntPrinter(printer)) {
    return formatSciReceiptStarPrnt(payload);
  }
  return formatSciReceiptEscPos(payload);
}
