import { STAR_PRNT, commandsToBase64 } from "../starprnt/starPrntBytes.js";

/**
 * Format SCI merchant/customer receipt text for StarPRNT thermal printers.
 *
 * @param {{ receiptText: string, documentTitle?: string }} payload
 */
export function formatSciReceiptStarPrnt(payload) {
  const commands = [];
  const title = String(payload?.documentTitle || "").trim();
  const text = String(payload?.receiptText || "").replace(/\r\n/g, "\n");

  const addBytes = (bytes) => {
    commands.push(...bytes);
  };
  const addText = (value) => {
    commands.push(...new TextEncoder().encode(value));
  };

  addBytes(STAR_PRNT.INIT);

  if (title) {
    addBytes(STAR_PRNT.ALIGN_CENTER);
    addBytes(STAR_PRNT.BOLD_ON);
    addText(`${title}\n`);
    addBytes(STAR_PRNT.BOLD_OFF);
    addText("\n");
  }

  addBytes(STAR_PRNT.ALIGN_LEFT);
  if (text) {
    addText(text.endsWith("\n") ? text : `${text}\n`);
  }

  addText("\n\n");
  addBytes(STAR_PRNT.CUT_FULL);

  return commandsToBase64(commands);
}
