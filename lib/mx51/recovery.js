/**
 * mx51 SCI network-recovery thresholds (POS-chosen; Espresso POS reference).
 * @see https://developer.mx51.io/docs/sci-transaction-recovery
 */

/** No successful SCI response during an in-flight transaction. */
export const MX51_TXN_IDLE_TIMEOUT_MS = 60_000;

/** No FINALISED after POS cancel was requested. */
export const MX51_CANCEL_IDLE_TIMEOUT_MS = 20_000;

/** Long-poll 404s before a min_version=1 FINALISED recovery attempt. */
export const MX51_RECOVERY_EVERY_TIMEOUTS = 2;

/** Consecutive hard poll failures before offering override. */
export const MX51_CONSECUTIVE_POLL_FAILURES_FOR_OVERRIDE = 2;

export const MX51_NETWORK_HINT =
  "Please check network and terminal connections and try again.";

/**
 * Build a synthetic approved txn for merchant override (sale close).
 * @param {{ id?: string, amountCents?: number }} [opts]
 */
export function buildMx51OverrideApprovedTransaction(opts = {}) {
  const id = String(opts.id || "").trim();
  const amountCents = Math.max(0, Math.round(Number(opts.amountCents) || 0));
  return {
    id,
    version: null,
    status: "FINALISED",
    message: "Merchant override — marked successful",
    merchantReceipt: null,
    customerReceipt: null,
    resultFinancialStatus: "APPROVED",
    resultAmounts: {
      purchaseAmount: amountCents,
      tipAmount: 0,
      surchargeAmount: 0,
      cashoutAmount: 0,
      refundAmount: 0,
      motoAmount: 0,
    },
    resultCardDetails: null,
    posInstructions: null,
    approved: true,
    declined: false,
    cancelled: false,
    unknownOutcome: false,
    override: true,
  };
}

export function isMx51DeviceNotConnectedError(resultOrError) {
  const code = String(
    resultOrError?.code ||
      resultOrError?.error?.code ||
      "",
  ).toLowerCase();
  const status = Number(resultOrError?.status);
  const message = String(
    resultOrError?.error || resultOrError?.message || "",
  ).toLowerCase();
  return (
    code === "device_not_connected" ||
    status === 424 ||
    message.includes("device_not_connected") ||
    message.includes("payment device is not connected")
  );
}
