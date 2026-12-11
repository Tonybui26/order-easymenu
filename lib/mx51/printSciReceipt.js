import { fetchPrinters } from "@/lib/api/fetchApi";
import { filterReceiptPrinters } from "@/lib/printers/printTaxInvoiceReceipt";
import { sendSciReceiptToPrinter } from "@/lib/printers/receipt/sendSciReceiptToPrinter";

/**
 * Print SCI merchant/customer receipt text to printers tagged Receipt.
 * No browser print — certification requires thermal EFTPOS slips.
 *
 * @param {string | null | undefined} receiptText
 * @param {{ documentTitle?: string, printers?: object[] }} [opts]
 */
export async function printSciReceiptText(receiptText, opts = {}) {
  const text = String(receiptText || "").trim();
  if (!text) {
    return {
      success: false,
      message: "No EFTPOS receipt text to print",
      successfulPrints: 0,
      totalPrinters: 0,
    };
  }

  const payload = {
    receiptText: text,
    documentTitle: String(opts.documentTitle || "").trim() || undefined,
  };

  let printers = opts.printers;
  if (!printers) {
    const data = await fetchPrinters();
    printers = filterReceiptPrinters(data?.printers || []);
  }

  if (printers.length === 0) {
    return {
      success: false,
      message:
        "No receipt printer configured. Mark a printer as Receipt in Printer Management.",
      successfulPrints: 0,
      totalPrinters: 0,
    };
  }

  const failedNames = [];
  let successfulPrints = 0;

  for (const printer of printers) {
    const result = await sendSciReceiptToPrinter(printer, payload, opts);
    if (result.success) successfulPrints += 1;
    else failedNames.push(printer.name || printer.localIp);
  }

  if (successfulPrints === printers.length) {
    return {
      success: true,
      message: `EFTPOS receipt printed to ${successfulPrints} printer(s)`,
      successfulPrints,
      totalPrinters: printers.length,
    };
  }

  if (successfulPrints > 0) {
    return {
      success: true,
      message: `EFTPOS receipt printed to ${successfulPrints}/${printers.length} printer(s). Failed: ${failedNames.join(", ")}`,
      successfulPrints,
      totalPrinters: printers.length,
      failedPrinterNames: failedNames.join(", "),
    };
  }

  return {
    success: false,
    message: `EFTPOS receipt print failed${failedNames.length ? `: ${failedNames.join(", ")}` : ""}`,
    successfulPrints: 0,
    totalPrinters: printers.length,
    failedPrinterNames: failedNames.join(", "),
  };
}
