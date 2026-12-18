"use client";

/**
 * mx51 SCI terminal settings — Pair / Unpair / Test pairing / Test purchase.
 *
 * Flow:
 * 1. Enable mx51 for the store in easymenu Admin → POS → Payments.
 * 2. On the terminal: Manage POS pairing → Simple Cloud Integration → code.
 * 3. Enter the code here (optional nickname). Confirm matching confirmation codes
 *    on the terminal — this page auto-polls pairing-info until active (or tap Test pairing).
 * 4. Run a test purchase (Action Framework + signature).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import toast from "react-hot-toast";
import { CheckCircle2, Circle, Loader2, XCircle } from "lucide-react";
import PosChromeHeader from "@/components/orderManager/PosChromeHeader";
import { usePosOpenCashDrawer } from "@/components/orderManager/usePosOpenCashDrawer";
import { useMenuContext } from "@/components/context/MenuContext";
import { useGlobalAppContext } from "@/components/context/GlobalAppContext";
import { isMx51AllowedStore } from "@/lib/mx51/storeGate";
import Mx51TransactionPanel from "@/components/orderManager/mx51/Mx51TransactionPanel";
import {
  getMx51PairingInfo,
  pairMx51Terminal,
  unpairMx51Terminal,
} from "@/lib/api/fetchApi";
import {
  hasMx51PairingCredentials,
  isMx51PosPaymentPaired,
  resolvePosPaymentsConfig,
} from "@/lib/pos/posPaymentsConfig";

function formatPairedAt(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}

function StatusValue({ variant = "neutral", children }) {
  const styles = {
    success: "text-emerald-700",
    error: "text-red-700",
    pending: "text-neutral-600",
    neutral: "text-neutral-500",
  };

  const icons = {
    success: CheckCircle2,
    error: XCircle,
    pending: Loader2,
    neutral: Circle,
  };

  const Icon = icons[variant] || Circle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-medium ${styles[variant] || styles.neutral}`}
    >
      <Icon
        className={`h-4 w-4 shrink-0 ${variant === "pending" ? "animate-spin" : ""}`}
        aria-hidden
      />
      {children}
    </span>
  );
}

export default function Mx51PaymentSettingsPage() {
  const { handleOpenCashDrawer } = usePosOpenCashDrawer();
  const { userData } = useGlobalAppContext();
  const {
    menuConfig,
    syncCatalogFromServer,
    dataLoaded,
    storeProfile,
  } = useMenuContext();

  const savedMx51 = useMemo(
    () => resolvePosPaymentsConfig(menuConfig).mx51,
    [menuConfig],
  );

  const [pairingCode, setPairingCode] = useState("");
  const [pairingNickname, setPairingNickname] = useState("");
  const [isPairing, setIsPairing] = useState(false);
  const [isUnpairing, setIsUnpairing] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [pairStatus, setPairStatus] = useState("");
  const [pairMessage, setPairMessage] = useState("");
  const [confirmationCode, setConfirmationCode] = useState("");
  const [testStatus, setTestStatus] = useState("");
  const [testMessage, setTestMessage] = useState("");
  const [purchaseAmountDollars, setPurchaseAmountDollars] = useState("1.00");
  const [isPurchaseOpen, setIsPurchaseOpen] = useState(false);
  const [purchasePanelKey, setPurchasePanelKey] = useState(0);
  const [lastPurchase, setLastPurchase] = useState(null);

  const isEnabled = Boolean(savedMx51.enabled);
  const hasCredentials = hasMx51PairingCredentials(savedMx51);
  const isPaired = isMx51PosPaymentPaired(savedMx51);
  const isAwaitingTerminalConfirm = hasCredentials && !isPaired;
  const pairedAtLabel = formatPairedAt(savedMx51.pairedAt);
  const purchaseAmountCents = Math.round(
    Number(String(purchaseAmountDollars).replace(/[^0-9.]/g, "")) * 100,
  );
  const activatingPairingRef = useRef(false);

  async function activatePairingFromInfo(result) {
    setTestStatus("success");
    setTestMessage(result?.message || "Pairing is active");
    setConfirmationCode("");
    setPairStatus("success");
    setPairMessage("Terminal paired successfully");
    await syncCatalogFromServer({ ownerEmail: userData?.ownerEmail });
    toast.success("Terminal paired successfully");
  }

  // Terminal confirm does not push to the POS — poll pairing-info until SCI reports active.
  useEffect(() => {
    if (!isAwaitingTerminalConfirm || !dataLoaded || isUnpairing) return undefined;

    let cancelled = false;
    let timeoutId = null;
    const startedAt = Date.now();
    const POLL_MS = 2500;
    const MAX_MS = 120_000;

    setTestStatus("inProgress");
    setTestMessage("Waiting for terminal to confirm…");

    async function pollPairingActive() {
      if (cancelled || activatingPairingRef.current) return;

      try {
        const result = await getMx51PairingInfo();
        if (cancelled) return;
        if (result?.success && result?.active) {
          activatingPairingRef.current = true;
          try {
            await activatePairingFromInfo(result);
          } finally {
            activatingPairingRef.current = false;
          }
          return;
        }
        // Expected until the merchant confirms on the terminal — keep a stable message.
      } catch {
        // Ignore poll errors while awaiting confirm.
      }

      if (cancelled) return;
      if (Date.now() - startedAt >= MAX_MS) {
        setTestStatus("failure");
        setTestMessage(
          "Still waiting. Confirm on the terminal, then tap Test pairing.",
        );
        return;
      }
      timeoutId = setTimeout(pollPairingActive, POLL_MS);
    }

    pollPairingActive();

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- poll while awaiting confirm only
  }, [isAwaitingTerminalConfirm, dataLoaded, isUnpairing]);

  async function handlePair() {
    const code = String(pairingCode ?? "").trim();
    if (!code) {
      toast.error("Enter the pairing code shown on the terminal");
      return;
    }

    if (!isEnabled) {
      toast.error(
        "Enable mx51 SCI in Admin → POS → Payments before pairing",
      );
      return;
    }

    setIsPairing(true);
    setPairStatus("inProgress");
    setPairMessage("Pairing with Simple Cloud Integration…");
    setConfirmationCode("");
    setTestStatus("");
    setTestMessage("");

    try {
      const result = await pairMx51Terminal({
        pairingCode: code,
        pairingNickname: String(pairingNickname ?? "").trim(),
      });

      if (!result?.success) {
        throw new Error(result?.error || "Pairing failed");
      }

      setPairingCode("");
      setPairStatus("success");
      setConfirmationCode(String(result.confirmationCode || "").trim());
      setPairMessage(
        result.confirmationCode
          ? "Check the confirmation code matches the terminal, then confirm pairing on the terminal."
          : result?.message || "Confirm pairing on the terminal, then test pairing.",
      );

      await syncCatalogFromServer({ ownerEmail: userData?.ownerEmail });
      toast.success("Confirm the code on the terminal");
    } catch (error) {
      const message = error?.message || "Pairing failed";
      setPairStatus("failure");
      setPairMessage(message);
      toast.error(message);
    } finally {
      setIsPairing(false);
    }
  }

  async function handleTestPairing() {
    if (!hasCredentials) {
      toast.error("Pair the terminal before testing");
      return;
    }

    setIsTesting(true);
    setTestStatus("inProgress");
    setTestMessage("Checking pairing status…");

    try {
      const result = await getMx51PairingInfo();
      if (!result?.success || !result?.active) {
        throw new Error(
          result?.error ||
            "Pairing is not active. Confirm on the terminal, then try again.",
        );
      }

      await activatePairingFromInfo(result);
    } catch (error) {
      const message =
        error?.message ||
        "Please check network and terminal connections and try again";
      setTestStatus("failure");
      setTestMessage(message);
      toast.error(message);
    } finally {
      setIsTesting(false);
    }
  }

  async function handleUnpair() {
    if (isUnpairing) return;

    setIsUnpairing(true);
    try {
      const result = await unpairMx51Terminal();
      if (!result?.success) {
        throw new Error(result?.error || "Failed to unpair");
      }

      setPairStatus("");
      setPairMessage("");
      setConfirmationCode("");
      setTestStatus("");
      setTestMessage("");
      await syncCatalogFromServer({ ownerEmail: userData?.ownerEmail });

      if (result.warning) {
        toast.error(result.warning);
      } else {
        toast.success("Terminal unpaired");
      }
    } catch (error) {
      toast.error(error?.message || "Failed to unpair");
    } finally {
      setIsUnpairing(false);
    }
  }

  // TEMP: mx51 is limited to the test store — see lib/mx51/storeGate.js.
  if (dataLoaded && !isMx51AllowedStore(storeProfile?.menuLink)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-neutral-100 p-6 text-center">
        <p className="text-base text-neutral-700">
          mx51 SCI is not available for this store yet.
        </p>
        <Link
          href="/settings"
          className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
        >
          Back to settings
        </Link>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-neutral-100">
      <PosChromeHeader
        title="mx51 SCI"
        storeName={storeProfile?.name}
        onOpenCashDrawer={handleOpenCashDrawer}
        left={
          <Link
            href="/settings"
            className="rounded-md px-2 py-1 text-sm font-medium text-neutral-700 hover:bg-neutral-100"
          >
            Back
          </Link>
        }
      />

      <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-6">
        <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
          <div className="border-b border-gray-100 px-6 py-4">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <h1 className="text-lg font-semibold text-neutral-900">
                  Simple Cloud Integration
                </h1>
                <p className="mt-1 text-sm text-neutral-600">
                  Pair your POS with an EFTPOS terminal over the cloud.
                </p>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/mx51/SCI-Lockup-main.svg"
                alt="Simple Cloud Integration"
                className="ml-auto h-10 w-auto"
              />
            </div>
          </div>

          <div className="space-y-4 px-6 py-5">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-neutral-500">Store status</span>
              <StatusValue variant={isEnabled ? "success" : "error"}>
                {isEnabled ? "Enabled in Admin" : "Disabled in Admin"}
              </StatusValue>
              <StatusValue
                variant={
                  isPaired
                    ? "success"
                    : isAwaitingTerminalConfirm
                      ? "pending"
                      : "pending"
                }
              >
                {isPaired
                  ? "Paired"
                  : isAwaitingTerminalConfirm
                    ? "Awaiting terminal confirm"
                    : "Not paired"}
              </StatusValue>
            </div>

            {!isEnabled ? (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
                Enable mx51 SCI in easymenu Admin → POS → Payments first. Only
                one card partner (Tyro / Linkly / mx51) can be active.
              </p>
            ) : null}

            {isPaired ? (
              <div className="space-y-3 rounded-md border border-emerald-100 bg-emerald-50/60 px-4 py-3 text-sm text-neutral-800">
                <p className="font-medium text-emerald-800">
                  Terminal paired successfully
                </p>

                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-neutral-500">Pairing nickname</dt>
                    <dd className="font-medium">
                      {savedMx51.pairingNickname || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Pairing ID</dt>
                    <dd className="break-all font-mono text-xs">
                      {savedMx51.pairingId || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">TID</dt>
                    <dd className="font-medium">{savedMx51.tid || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Terminal nickname</dt>
                    <dd className="font-medium">
                      {savedMx51.terminalNickname || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Paired at</dt>
                    <dd className="font-medium">{pairedAtLabel || "—"}</dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleTestPairing}
                    disabled={isTesting || isUnpairing || !dataLoaded}
                    className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {isTesting ? "Testing…" : "Test pairing"}
                  </button>
                  <button
                    type="button"
                    onClick={handleUnpair}
                    disabled={isUnpairing || isTesting || !dataLoaded}
                    className="rounded-md border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-700 disabled:opacity-50"
                  >
                    {isUnpairing ? "Unpairing…" : "Unpair"}
                  </button>
                </div>

                {testStatus ? (
                  <div className="pt-1">
                    <StatusValue
                      variant={
                        testStatus === "success"
                          ? "success"
                          : testStatus === "failure"
                            ? "error"
                            : "pending"
                      }
                    >
                      {testMessage || testStatus}
                    </StatusValue>
                  </div>
                ) : null}
              </div>
            ) : isAwaitingTerminalConfirm ? (
              <div className="space-y-4">
                <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3">
                  <p className="text-sm font-medium text-amber-900">
                    Confirm pairing on the terminal
                  </p>
                  {confirmationCode ? (
                    <>
                      <p className="mt-2 text-sm text-amber-800">
                        Confirmation code
                      </p>
                      <p className="mt-1 font-mono text-2xl tracking-widest text-amber-950">
                        {confirmationCode}
                      </p>
                      <p className="mt-2 text-sm text-amber-800">
                        Check this matches the terminal, then confirm pairing on
                        the terminal. This screen updates automatically when
                        pairing becomes active.
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-amber-800">
                      {pairMessage ||
                        "Confirm pairing on the terminal. This screen updates automatically when pairing becomes active."}
                    </p>
                  )}
                </div>

                <dl className="grid grid-cols-1 gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-neutral-500">Pairing nickname</dt>
                    <dd className="font-medium">
                      {savedMx51.pairingNickname || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Pairing ID</dt>
                    <dd className="break-all font-mono text-xs">
                      {savedMx51.pairingId || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">TID</dt>
                    <dd className="font-medium">{savedMx51.tid || "—"}</dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleTestPairing}
                    disabled={isTesting || isUnpairing || !dataLoaded}
                    className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {isTesting ? "Testing…" : "Test pairing"}
                  </button>
                  <button
                    type="button"
                    onClick={handleUnpair}
                    disabled={isUnpairing || isTesting || !dataLoaded}
                    className="rounded-md border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-700 disabled:opacity-50"
                  >
                    {isUnpairing ? "Unpairing…" : "Unpair"}
                  </button>
                </div>

                {testStatus ? (
                  <StatusValue
                    variant={
                      testStatus === "success"
                        ? "success"
                        : testStatus === "failure"
                          ? "error"
                          : "pending"
                    }
                  >
                    {testMessage || testStatus}
                  </StatusValue>
                ) : null}
              </div>
            ) : (
              <div className="space-y-4">
                <ol className="list-decimal space-y-1.5 pl-5 text-sm text-neutral-700">
                  <li>
                    On the terminal: go to “Manage POS pairing” and create a new
                    POS pairing.
                  </li>
                  <li>
                    On the terminal: select{" "}
                    <span className="font-medium">Simple Cloud Integration</span>
                    .
                  </li>
                  <li>Enter the pairing code from the terminal below.</li>
                  <li>Create a pairing nickname (optional).</li>
                  <li>Tap Pair, then confirm the matching code on the terminal.</li>
                </ol>

                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-neutral-800">
                    Pairing code
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={pairingCode}
                    onChange={(e) => setPairingCode(e.target.value)}
                    disabled={!isEnabled || isPairing}
                    placeholder="Code from terminal"
                    className="w-full rounded-md border border-neutral-300 px-3 py-2 text-base outline-none focus:border-neutral-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-neutral-800">
                    Pairing nickname{" "}
                    <span className="font-normal text-neutral-500">
                      (optional)
                    </span>
                  </span>
                  <input
                    type="text"
                    value={pairingNickname}
                    onChange={(e) => setPairingNickname(e.target.value)}
                    disabled={!isEnabled || isPairing}
                    placeholder="e.g. Front counter"
                    className="w-full rounded-md border border-neutral-300 px-3 py-2 text-base outline-none focus:border-neutral-500"
                  />
                </label>

                <button
                  type="button"
                  onClick={handlePair}
                  disabled={!isEnabled || isPairing || !dataLoaded}
                  className="rounded-md bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                >
                  {isPairing ? "Pairing…" : "Pair"}
                </button>

                {pairStatus ? (
                  <div>
                    <StatusValue
                      variant={
                        pairStatus === "success"
                          ? "success"
                          : pairStatus === "failure"
                            ? "error"
                            : "pending"
                      }
                    >
                      {pairMessage || pairStatus}
                    </StatusValue>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>

        {isPaired ? (
          <section className="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
            <div className="border-b border-gray-100 px-6 py-4">
              <h2 className="text-base font-semibold text-neutral-900">
                Test purchase
              </h2>
              <p className="mt-1 text-sm text-neutral-600">
                Runs a live SCI purchase with Action Framework UI. Does not mark
                any order as paid.
              </p>
            </div>
            <div className="space-y-4 px-6 py-5">
              {!isPurchaseOpen ? (
                <>
                  <label className="block space-y-1.5">
                    <span className="text-sm font-medium text-neutral-800">
                      Amount (AUD)
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={purchaseAmountDollars}
                      onChange={(e) => setPurchaseAmountDollars(e.target.value)}
                      className="w-full max-w-xs rounded-md border border-neutral-300 px-3 py-2 text-base outline-none focus:border-neutral-500"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={
                      !Number.isFinite(purchaseAmountCents) ||
                      purchaseAmountCents <= 0
                    }
                    onClick={() => {
                      setLastPurchase(null);
                      setPurchasePanelKey((k) => k + 1);
                      setIsPurchaseOpen(true);
                    }}
                    className="rounded-md bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50"
                  >
                    Run purchase
                  </button>
                </>
              ) : (
                <div className="flex min-h-[28rem] overflow-hidden rounded-lg bg-[#984B28] text-white">
                  <Mx51TransactionPanel
                    key={purchasePanelKey}
                    amountCents={purchaseAmountCents}
                    onFinalised={(txn) => {
                      setLastPurchase(txn);
                      setIsPurchaseOpen(false);
                      if (txn?.approved) {
                        toast.success(
                          txn?.override
                            ? "Marked successful via override"
                            : "Test purchase approved",
                        );
                      } else {
                        toast.error(
                          `Purchase ${String(txn?.resultFinancialStatus || "ended").toLowerCase()}`,
                        );
                      }
                    }}
                    onAbort={() => setIsPurchaseOpen(false)}
                  />
                </div>
              )}

              <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-3 text-sm text-neutral-700">
                <p className="font-medium text-neutral-900">Recovery / override</p>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  <li>
                    After ~1 minute with no SCI response (or ~20s after Cancel),
                    OM shows{" "}
                    <span className="font-medium">
                      Was the transaction successful?
                    </span>
                  </li>
                  <li>
                    To test: start a purchase, then turn on airplane mode / block
                    network on the tablet before the terminal finishes.
                  </li>
                  <li>
                    Yes closes as approved (override); No leaves the sale open to
                    retry.
                  </li>
                </ul>
              </div>

              {lastPurchase ? (
                <dl className="grid grid-cols-1 gap-2 rounded-md bg-neutral-50 px-4 py-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-neutral-500">Status</dt>
                    <dd className="font-medium">
                      {lastPurchase.override
                        ? "OVERRIDE APPROVED"
                        : lastPurchase.resultFinancialStatus ||
                          lastPurchase.status ||
                          "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Transaction ID</dt>
                    <dd className="break-all font-mono text-xs">
                      {lastPurchase.id || "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Purchase (cents)</dt>
                    <dd className="font-medium">
                      {lastPurchase.resultAmounts?.purchaseAmount ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-neutral-500">Card</dt>
                    <dd className="font-medium">
                      {lastPurchase.resultCardDetails?.schemeName || "—"}
                      {lastPurchase.resultCardDetails?.panLast4
                        ? ` ·••${lastPurchase.resultCardDetails.panLast4}`
                        : ""}
                    </dd>
                  </div>
                </dl>
              ) : null}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
