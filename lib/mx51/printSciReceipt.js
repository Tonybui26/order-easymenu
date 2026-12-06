/**
 * Print SCI merchant/customer receipt text (browser print window).
 * @param {string | null | undefined} receiptText
 * @param {{ documentTitle?: string }} [opts]
 */
export async function printSciReceiptText(receiptText, opts = {}) {
  const text = String(receiptText || "").trim();
  if (!text || typeof window === "undefined") return false;

  const title = String(opts.documentTitle || "EFTPOS RECEIPT").trim();
  const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; margin: 16px; white-space: pre-wrap; }
  </style>
</head>
<body>${escapeHtml(text)}</body>
</html>`;

  const popup = window.open("", "_blank", "noopener,noreferrer,width=420,height=640");
  if (!popup) return false;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.print();
  return true;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
