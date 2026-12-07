"use client";

/**
 * Owns the SCI purchase polling loop + Action Framework UI + recovery override.
 * Does not mark orders paid — caller handles FINALISED APPROVED / override Yes.
 *
 * Callback props are read via refs so parent re-renders do not abort polling.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Nfc,
  PenLine,
  WifiOff,
} from "lucide-react";
import {
  cancelMx51Transaction,
  createMx51Purchase,
  pollMx51Transaction,
  submitMx51Action,
} from "@/lib/mx51/mx51Client";
import { printSciReceiptText } from "@/lib/mx51/printSciReceipt";
import {
  MX51_CANCEL_IDLE_TIMEOUT_MS,
  MX51_CONSECUTIVE_POLL_FAILURES_FOR_OVERRIDE,
  MX51_NETWORK_HINT,
  MX51_RECOVERY_EVERY_TIMEOUTS,
  MX51_TXN_IDLE_TIMEOUT_MS,
  buildMx51OverrideApprovedTransaction,
  isMx51DeviceNotConnectedError,
} from "@/lib/mx51/recovery";
import Mx51ActionForm from "./Mx51ActionForm";

function Mx51StatusIcon({ phase }) {
  const wrapClass =
    "relative mb-5 flex size-20 items-center justify-center rounded-full bg-white/15 md:mb-6 md:size-24";

  if (phase === "awaiting_pos") {
    return (
      <div className={wrapClass}>
        <motion.div
          animate={{ scale: [1, 1.08, 1] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
        >
          <PenLine className="size-10 text-white md:size-12" strokeWidth={1.75} />
        </motion.div>
      </div>
    );
  }

  if (phase === "override") {
    return (
      <div className={wrapClass}>
        <AlertTriangle className="size-10 text-amber-200 md:size-12" strokeWidth={1.75} />
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className={wrapClass}>
        <WifiOff className="size-10 text-red-200 md:size-12" strokeWidth={1.75} />
      </div>
    );
  }

  if (phase === "finalised") {
    return (
      <div className={wrapClass}>
        <CheckCircle2 className="size-10 text-emerald-300 md:size-12" strokeWidth={1.75} />
      </div>
    );
  }

  // starting | pending — waiting for card
  return (
    <div className={wrapClass}>
      <motion.div
        className="absolute inset-0 rounded-full border-2 border-white/25"
        animate={{ scale: [1, 1.35], opacity: [0.55, 0] }}
        transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
      />
      <motion.div
        className="absolute inset-2 rounded-full border-2 border-white/20"
        animate={{ scale: [1, 1.25], opacity: [0.45, 0] }}
        transition={{
          duration: 1.6,
          repeat: Infinity,
          ease: "easeOut",
          delay: 0.35,
        }}
      />
      <motion.div
        animate={{ y: [0, -3, 0] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
      >
        <Nfc className="size-10 text-white md:size-12" strokeWidth={1.75} />
      </motion.div>
    </div>
  );
}

async function runAutoActions(transaction) {
  const actions = Array.isArray(transaction?.posInstructions?.auto_actions)
    ? transaction.posInstructions.auto_actions
    : [];
  for (const action of actions) {
    const name = String(action || "");
    if (name === "PRINT_MERCHANT_RECEIPT") {
      await printSciReceiptText(transaction.merchantReceipt, {
        documentTitle: "MERCHANT RECEIPT (SIGNATURE)",
      });
    } else if (name === "PRINT_CUSTOMER_RECEIPT") {
      await printSciReceiptText(transaction.customerReceipt, {
        documentTitle: "CUSTOMER RECEIPT",
      });
    }
  }
}

function nextMinVersion(txn, fallback) {
  if (Number.isFinite(Number(txn?.version)) && Number(txn.version) >= 1) {
    return Number(txn.version) + 1;
  }
  return Math.max(1, Number(fallback) || 1);
}

export default function Mx51TransactionPanel({
  amountCents,
  autoStart = true,
  onFinalised,
  onAbort,
  className = "",
}) {
  const [transaction, setTransaction] = useState(null);
  // starting | pending | awaiting_pos | finalised | error | override
  const [phase, setPhase] = useState("starting");
  const [errorMessage, setErrorMessage] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  const abortRef = useRef(false);
  const loopGenRef = useRef(0);
  const lastSuccessAtRef = useRef(Date.now());
  const cancelStartedAtRef = useRef(null);
  const onFinalisedRef = useRef(onFinalised);
  const onAbortRef = useRef(onAbort);
  const amountCentsRef = useRef(amountCents);
  const transactionIdRef = useRef("");

  onFinalisedRef.current = onFinalised;
  onAbortRef.current = onAbort;
  amountCentsRef.current = amountCents;

  const stop = useCallback(() => {
    abortRef.current = true;
    loopGenRef.current += 1;
  }, []);

  const enterOverride = useCallback((reason) => {
    stop();
    setOverrideReason(
      reason ||
        "No confirmed outcome from the terminal. Check the terminal or receipt, then confirm below.",
    );
    setPhase("override");
    setIsBusy(false);
  }, [stop]);

  const applyTransaction = useCallback(async (txn) => {
    if (!txn) return null;
    setTransaction(txn);
    if (txn.id) transactionIdRef.current = String(txn.id);
    lastSuccessAtRef.current = Date.now();
    await runAutoActions(txn);

    const status = String(txn.status || "").toUpperCase();
    if (status === "FINALISED") {
      cancelStartedAtRef.current = null;
      setPhase("finalised");
      onFinalisedRef.current?.(txn);
      return "finalised";
    }
    if (status === "AWAITING_POS") {
      setPhase("awaiting_pos");
      return "awaiting_pos";
    }
    setPhase("pending");
    return "pending";
  }, []);

  const tryRecoverFinalised = useCallback(
    async (transactionId) => {
      const recovery = await pollMx51Transaction({
        transactionId,
        minVersion: 1,
      });
      if (!recovery.success) return { recovered: false, result: recovery };
      if (
        recovery.transaction &&
        String(recovery.transaction.status || "").toUpperCase() === "FINALISED"
      ) {
        await applyTransaction(recovery.transaction);
        return { recovered: true, result: recovery };
      }
      return { recovered: false, result: recovery, transaction: recovery.transaction };
    },
    [applyTransaction],
  );

  const pollUntilStopped = useCallback(
    async (transactionId, startMinVersion) => {
      const gen = loopGenRef.current;
      let minVersion = Math.max(1, Number(startMinVersion) || 1);
      let consecutiveTimeouts = 0;
      let consecutiveFailures = 0;

      while (!abortRef.current && loopGenRef.current === gen) {
        const idleLimit = cancelStartedAtRef.current
          ? MX51_CANCEL_IDLE_TIMEOUT_MS
          : MX51_TXN_IDLE_TIMEOUT_MS;
        const idleAnchor = cancelStartedAtRef.current || lastSuccessAtRef.current;

        if (Date.now() - idleAnchor > idleLimit) {
          const { recovered } = await tryRecoverFinalised(transactionId);
          if (abortRef.current || loopGenRef.current !== gen) return;
          if (recovered) return;
          enterOverride(
            cancelStartedAtRef.current
              ? "Cancel timed out with no final result. Was the transaction successful on the terminal?"
              : "No response from the payment service. Check the terminal or receipt — was the transaction successful?",
          );
          return;
        }

        let result;
        try {
          result = await pollMx51Transaction({
            transactionId,
            minVersion,
          });
        } catch (error) {
          result = {
            success: false,
            error: error?.message || MX51_NETWORK_HINT,
          };
        }

        if (abortRef.current || loopGenRef.current !== gen) return;

        if (!result.success) {
          consecutiveFailures += 1;
          if (isMx51DeviceNotConnectedError(result)) {
            // Terminal offline mid-flow — merchant may still need override if card went through.
            if (consecutiveFailures >= MX51_CONSECUTIVE_POLL_FAILURES_FOR_OVERRIDE) {
              enterOverride(
                `${MX51_NETWORK_HINT} If the customer was already charged, confirm below.`,
              );
              return;
            }
            setErrorMessage(MX51_NETWORK_HINT);
            setPhase("error");
            return;
          }

          if (
            consecutiveFailures >= MX51_CONSECUTIVE_POLL_FAILURES_FOR_OVERRIDE
          ) {
            const { recovered } = await tryRecoverFinalised(transactionId);
            if (abortRef.current || loopGenRef.current !== gen) return;
            if (recovered) return;
            enterOverride(
              `${MX51_NETWORK_HINT} If polling cannot continue, confirm the terminal outcome below.`,
            );
            return;
          }

          // Brief backoff then retry poll.
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }

        consecutiveFailures = 0;
        // Expected long-poll timeout still proves connectivity.
        lastSuccessAtRef.current = Date.now();

        if (result.timedOut || !result.transaction) {
          consecutiveTimeouts += 1;
          if (consecutiveTimeouts >= MX51_RECOVERY_EVERY_TIMEOUTS) {
            consecutiveTimeouts = 0;
            const recovery = await tryRecoverFinalised(transactionId);
            if (abortRef.current || loopGenRef.current !== gen) return;
            if (recovery.recovered) return;
            if (recovery.transaction) {
              const recovered = recovery.transaction;
              if (
                Number.isFinite(Number(recovered.version)) &&
                Number(recovered.version) + 1 > minVersion
              ) {
                minVersion = Number(recovered.version) + 1;
                const next = await applyTransaction(recovered);
                if (next === "finalised" || next === "awaiting_pos") return;
              }
            }
          }
          continue;
        }

        consecutiveTimeouts = 0;
        const txn = result.transaction;
        minVersion = nextMinVersion(txn, minVersion + 1);

        const next = await applyTransaction(txn);
        if (next === "finalised" || next === "awaiting_pos") return;
      }
    },
    [applyTransaction, enterOverride, tryRecoverFinalised],
  );

  const startPurchase = useCallback(async () => {
    abortRef.current = false;
    loopGenRef.current += 1;
    const gen = loopGenRef.current;
    const cents = Math.round(Number(amountCentsRef.current));
    cancelStartedAtRef.current = null;
    transactionIdRef.current = "";
    setIsBusy(true);
    setErrorMessage("");
    setOverrideReason("");
    setPhase("starting");
    setTransaction(null);
    lastSuccessAtRef.current = Date.now();

    try {
      const created = await createMx51Purchase({ amountCents: cents });
      if (abortRef.current || loopGenRef.current !== gen) return;
      if (!created.success || !created.transaction?.id) {
        setPhase("error");
        setErrorMessage(
          isMx51DeviceNotConnectedError(created)
            ? MX51_NETWORK_HINT
            : created.error || "Failed to start purchase",
        );
        return;
      }

      const txn = created.transaction;
      transactionIdRef.current = txn.id;
      const state = await applyTransaction(txn);
      if (state === "finalised" || state === "awaiting_pos") return;

      await pollUntilStopped(txn.id, nextMinVersion(txn, 2));
    } catch (error) {
      if (abortRef.current || loopGenRef.current !== gen) return;
      setPhase("error");
      setErrorMessage(
        isMx51DeviceNotConnectedError(error)
          ? MX51_NETWORK_HINT
          : error?.message || "Purchase failed",
      );
    } finally {
      if (loopGenRef.current === gen) setIsBusy(false);
    }
  }, [applyTransaction, pollUntilStopped]);

  useEffect(() => {
    if (!autoStart) return undefined;
    abortRef.current = false;
    startPurchase();
    return () => {
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid aborting poll on parent re-render
  }, [autoStart, amountCents]);

  async function handleSubmitUrl({ submitUrl, inputValues }) {
    if (!transaction?.id || isBusy) return;
    setIsBusy(true);
    try {
      const result = await submitMx51Action({
        submitUrl,
        body: inputValues,
      });
      if (!result.success) {
        if (isMx51DeviceNotConnectedError(result)) {
          enterOverride(
            `${MX51_NETWORK_HINT} Confirm whether the signature / payment succeeded on the terminal.`,
          );
          return;
        }
        toast.error(result.error || "Action failed");
        return;
      }
      const txn = result.transaction;
      const state = await applyTransaction(txn);
      if (state === "pending") {
        setIsBusy(false);
        await pollUntilStopped(txn.id, nextMinVersion(txn, 2));
        return;
      }
    } catch (error) {
      toast.error(error?.message || "Action failed");
    } finally {
      setIsBusy(false);
    }
  }

  async function handleLocalAction({ action }) {
    const name = String(action || "");
    if (name === "PRINT_MERCHANT_RECEIPT") {
      await printSciReceiptText(transaction?.merchantReceipt, {
        documentTitle: "MERCHANT RECEIPT",
      });
      return;
    }
    if (name === "PRINT_CUSTOMER_RECEIPT") {
      await printSciReceiptText(transaction?.customerReceipt, {
        documentTitle: "CUSTOMER RECEIPT",
      });
      return;
    }
    if (name === "TRANSACTION_COMPLETE" || name === "TEST_ACTION") {
      if (transaction?.status === "FINALISED") {
        onFinalisedRef.current?.(transaction);
      } else {
        toast(name === "TEST_ACTION" ? "Test action OK" : "Transaction complete");
      }
      return;
    }
    if (name === "RETRY_TRANSACTION") {
      await startPurchase();
      return;
    }
    toast(`Unhandled action: ${name}`);
  }

  async function handleCancel() {
    if (!transaction?.id) {
      stop();
      onAbortRef.current?.();
      return;
    }
    setIsBusy(true);
    cancelStartedAtRef.current = Date.now();
    try {
      const result = await cancelMx51Transaction({
        transactionId: transaction.id,
      });
      if (result.success && result.transaction) {
        const state = await applyTransaction(result.transaction);
        if (state === "pending") {
          setIsBusy(false);
          await pollUntilStopped(
            result.transaction.id,
            nextMinVersion(result.transaction, 2),
          );
          return;
        }
        return;
      }
      // Cancel call failed — still wait briefly then override if needed.
      toast.error(result.error || "Cancel request failed — waiting for outcome");
      setIsBusy(false);
      await pollUntilStopped(
        transaction.id,
        nextMinVersion(transaction, 2),
      );
    } finally {
      setIsBusy(false);
    }
  }

  function handleOverrideYes() {
    const synthetic = buildMx51OverrideApprovedTransaction({
      id: transactionIdRef.current || transaction?.id,
      amountCents: amountCentsRef.current,
    });
    setPhase("finalised");
    onFinalisedRef.current?.(synthetic);
  }

  function handleOverrideNo() {
    stop();
    setPhase("error");
    setErrorMessage("Sale left open — you can retry the card payment.");
    onAbortRef.current?.();
  }

  async function handleResumePoll() {
    const id = transactionIdRef.current || transaction?.id;
    if (!id) {
      await startPurchase();
      return;
    }
    abortRef.current = false;
    loopGenRef.current += 1;
    setPhase("pending");
    setErrorMessage("");
    setIsBusy(false);
    lastSuccessAtRef.current = Date.now();
    const { recovered, transaction: recoveredTxn } =
      await tryRecoverFinalised(id);
    if (recovered) return;
    const minVersion = nextMinVersion(recoveredTxn || transaction, 2);
    await pollUntilStopped(id, minVersion);
  }

  const headline =
    phase === "override"
      ? "Outcome unknown"
      : phase === "error"
        ? "Connection issue"
        : phase === "awaiting_pos"
          ? "Action required"
          : phase === "starting"
            ? "Starting payment"
            : "Card payment";

  const message =
    phase === "override"
      ? overrideReason ||
        "Check the terminal screen or receipt, then confirm."
      : transaction?.message ||
        (phase === "starting"
          ? "Connecting to the terminal…"
          : phase === "pending"
            ? "Waiting for customer to present card…"
            : phase === "awaiting_pos"
              ? "Follow the steps below on this screen."
              : errorMessage || "—");

  const showWaitingChrome =
    phase === "starting" || phase === "pending" || phase === "finalised";

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-y-auto p-3 text-white md:p-5 ${className}`}
    >
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <Mx51StatusIcon phase={phase} />

        <h2 className="text-xl font-bold md:text-2xl">{headline}</h2>

        <p className="mt-3 max-w-sm text-base font-medium leading-snug text-white/95 md:mt-4 md:text-lg">
          {message}
        </p>

        {showWaitingChrome && (phase === "starting" || phase === "pending") ? (
          <div className="mt-5 flex items-center gap-2 text-sm text-white/75 md:mt-6 md:text-base">
            <Loader2 className="size-4 animate-spin md:size-5" aria-hidden />
            <span>Waiting on EFTPOS…</span>
          </div>
        ) : null}

        {phase === "awaiting_pos" &&
        transaction?.posInstructions?.action_form ? (
          <div className="mt-6 w-full max-w-sm text-left md:mt-8">
            <Mx51ActionForm
              actionForm={transaction.posInstructions.action_form}
              disabled={isBusy}
              onSubmitUrl={handleSubmitUrl}
              onLocalAction={handleLocalAction}
              buttonClassName="min-h-[3rem] w-full text-base md:min-h-[3.5rem] md:text-lg"
            />
          </div>
        ) : null}

        {phase === "override" ? (
          <div className="mt-6 w-full max-w-sm space-y-2.5 text-left md:mt-8">
            <p className="mb-1 text-center text-lg font-semibold text-white md:text-xl">
              Was the transaction successful?
            </p>
            <button
              type="button"
              onClick={handleOverrideYes}
              className="flex min-h-[3.25rem] w-full items-center justify-center rounded-lg bg-[#42ecaf] px-3 text-base font-bold text-[#0f583e] md:min-h-[3.75rem] md:text-lg"
            >
              Yes — close the sale
            </button>
            <button
              type="button"
              onClick={handleOverrideNo}
              className="flex min-h-[3.25rem] w-full items-center justify-center rounded-lg bg-white/15 px-3 text-base font-semibold text-white hover:bg-white/25 md:min-h-[3.75rem] md:text-lg"
            >
              No — leave sale open
            </button>
            <button
              type="button"
              onClick={handleResumePoll}
              className="flex min-h-[2.75rem] w-full items-center justify-center rounded-lg border border-white/30 bg-transparent px-3 text-sm font-medium text-white/90 md:text-base"
            >
              Try reconnect / poll again
            </button>
          </div>
        ) : null}

        {phase === "error" ? (
          <div className="mt-6 w-full max-w-sm space-y-2.5 text-left md:mt-8">
            <p className="rounded-lg bg-white/10 px-3 py-3 text-left text-sm text-white/95 md:text-base">
              {errorMessage || "Something went wrong"}
            </p>
            <button
              type="button"
              onClick={() => {
                startPurchase();
              }}
              className="flex min-h-[3.25rem] w-full items-center justify-center rounded-lg bg-white px-3 text-base font-bold text-[#984B28] md:min-h-[3.75rem]"
            >
              Retry purchase
            </button>
            {transactionIdRef.current || transaction?.id ? (
              <button
                type="button"
                onClick={() =>
                  enterOverride(
                    "Confirm the terminal outcome if the customer may already have been charged.",
                  )
                }
                className="flex min-h-[3rem] w-full items-center justify-center rounded-lg bg-white/15 px-3 text-sm font-semibold text-white md:text-base"
              >
                Confirm outcome (override)
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                stop();
                onAbortRef.current?.();
              }}
              className="flex min-h-[2.75rem] w-full items-center justify-center rounded-lg border border-white/30 px-3 text-sm font-medium text-white/90"
            >
              Close
            </button>
          </div>
        ) : null}

        {(transaction?.id || transactionIdRef.current) &&
        phase !== "error" ? (
          <p className="mt-5 max-w-sm break-all font-mono text-[10px] leading-snug text-white/45 md:mt-6 md:text-[11px]">
            {transaction?.id || transactionIdRef.current}
            {transaction?.version != null ? ` · v${transaction.version}` : ""}
          </p>
        ) : null}
      </div>

      {phase === "pending" || phase === "starting" ? (
        <button
          type="button"
          onClick={handleCancel}
          disabled={isBusy && phase === "starting"}
          className="mt-4 flex min-h-[3rem] w-full items-center justify-center rounded-lg border border-white/35 bg-white/10 text-sm font-bold uppercase tracking-wide text-white transition-colors hover:bg-white/15 disabled:opacity-60 md:mt-6 md:min-h-[3.75rem] md:text-base"
        >
          Cancel on terminal
        </button>
      ) : null}

      {phase === "awaiting_pos" ? (
        <p className="mt-4 text-center text-xs text-white/60 md:mt-5 md:text-sm">
          Follow the on-screen actions from Simple Cloud Integration.
        </p>
      ) : null}
    </div>
  );
}
