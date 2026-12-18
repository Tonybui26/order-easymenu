import { registerPlugin } from "@capacitor/core";
import { formatSciReceiptForPrinter } from "./formatSciReceiptForPrinter";
import { isIminPrinter } from "@/lib/printers/transport/isIminPrinter";
import { isUsbPrinter } from "@/lib/printers/transport/isUsbPrinter";
import { sendRawViaImin } from "@/lib/printers/transport/sendRawViaImin";
import { sendRawViaUsb } from "@/lib/printers/transport/sendRawViaUsb";

const PrinterTcpSocketNew = registerPlugin("PrinterTcpSocket");
const DEFAULT_PORT = 9100;

/**
 * Send one SCI EFTPOS receipt slip to a single receipt printer.
 */
export async function sendSciReceiptToPrinter(printer, payload, options = {}) {
  let connectionId = null;
  const startTime = Date.now();
  const printerIp = printer?.localIp;
  const printerPort = printer?.port ?? DEFAULT_PORT;

  try {
    const printData = formatSciReceiptForPrinter(payload, printer);

    if (isIminPrinter(printer)) {
      const iminResult = await sendRawViaImin(printer, printData, options);
      return {
        ...iminResult,
        message: iminResult.success
          ? `EFTPOS receipt printed to ${printer.name || "built-in printer"}`
          : iminResult.message,
      };
    }

    if (isUsbPrinter(printer)) {
      const usbResult = await sendRawViaUsb(printer, printData, options);
      return {
        ...usbResult,
        message: usbResult.success
          ? `EFTPOS receipt printed to ${printer.name || "USB printer"}`
          : usbResult.message,
      };
    }

    if (!printerIp) {
      return {
        success: false,
        message: "EFTPOS receipt print failed: printer IP is required",
        duration: Date.now() - startTime,
      };
    }

    const connectResult = await PrinterTcpSocketNew.connect({
      ipAddress: printerIp,
      port: Number(printerPort),
      timeoutMs: options.timeoutMs ?? 5000,
    });
    connectionId = connectResult.connectionId;

    await PrinterTcpSocketNew.send({
      connectionId,
      data: printData,
      encoding: "base64",
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await PrinterTcpSocketNew.disconnect({ connectionId });
    connectionId = null;

    return {
      success: true,
      message: `EFTPOS receipt printed to ${printer.name || printerIp}`,
      duration: Date.now() - startTime,
    };
  } catch (error) {
    console.error("[SciReceipt] Print error:", error);
    if (connectionId) {
      try {
        await PrinterTcpSocketNew.disconnect({ connectionId });
      } catch (cleanupError) {
        console.error("[SciReceipt] Cleanup error:", cleanupError);
      }
    }
    return {
      success: false,
      message: error.message || "EFTPOS receipt print failed",
      duration: Date.now() - startTime,
    };
  }
}
