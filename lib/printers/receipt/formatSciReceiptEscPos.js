const ESC_ALIGN_LEFT = [0x1b, 0x61, 0x00];
const ESC_ALIGN_CENTER = [0x1b, 0x61, 0x01];
const ESC_BOLD_ON = [0x1b, 0x45, 0x01];
const ESC_BOLD_OFF = [0x1b, 0x45, 0x00];
const ESC_INIT = [0x1b, 0x40];
const ESC_FEED_CUT = [0x1b, 0x64, 0x03];
const GS_CUT = [0x1d, 0x56, 0x41, 0x03];

/**
 * Format SCI merchant/customer receipt text for ESC/POS thermal printers.
 * Receipt body is pre-formatted by the terminal — print as-is.
 *
 * @param {{ receiptText: string, documentTitle?: string }} payload
 */
export function formatSciReceiptEscPos(payload) {
  const commands = [];
  const title = String(payload?.documentTitle || "").trim();
  const text = String(payload?.receiptText || "").replace(/\r\n/g, "\n");

  const addBytes = (bytes) => {
    if (Array.isArray(bytes)) commands.push(...bytes);
    else commands.push(bytes);
  };
  const addText = (value) => {
    commands.push(...new TextEncoder().encode(value));
  };

  addBytes(ESC_INIT);

  if (title) {
    addBytes(ESC_ALIGN_CENTER);
    addBytes(ESC_BOLD_ON);
    addText(`${title}\n`);
    addBytes(ESC_BOLD_OFF);
    addText("\n");
  }

  addBytes(ESC_ALIGN_LEFT);
  if (text) {
    addText(text.endsWith("\n") ? text : `${text}\n`);
  }

  addBytes(ESC_FEED_CUT);
  addBytes(GS_CUT);

  const uint8Array = new Uint8Array(commands);
  const binaryString = String.fromCharCode.apply(null, uint8Array);
  return btoa(binaryString);
}
