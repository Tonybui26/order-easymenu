"use client";

/**
 * Owns the SCI purchase polling loop + Action Framework UI + recovery override.
 * Does not mark orders paid — caller handles FINALISED APPROVED / override Yes.
 *
 * Callback props are read via refs so parent re-renders do not abort polling.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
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

  const message =
    phase === "override"
      ? "Outcome unknown"
      : transaction?.message ||
        (phase === "starting"
          ? "Starting purchase…"
          : phase === "pending"
            ? "Waiting for terminal…"
            : phase === "awaiting_pos"
              ? "Action required"
              : errorMessage || "—");

  return (
    <div className={`flex min-h-0 flex-1 flex-col gap-4 ${className}`}>
      <div className="space-y-1 text-center">
        <p className="text-lg font-semibold">EFTPOS</p>
        <p className="text-sm opacity-90">{message}</p>
        {transaction?.id || transactionIdRef.current ? (
          <p className="font-mono text-[11px] opacity-70">
            {transaction?.id || transactionIdRef.current}
            {transaction?.version != null ? ` · v${transaction.version}` : ""}
          </p>
        ) : null}
      </div>

      {phase === "awaiting_pos" && transaction?.posInstructions?.action_form ? (
        <Mx51ActionForm
          actionForm={transaction.posInstructions.action_form}
          disabled={isBusy}
          onSubmitUrl={handleSubmitUrl}
          onLocalAction={handleLocalAction}
        />
      ) : null}

      {phase === "override" ? (
        <div className="space-y-4 rounded-lg bg-amber-50 px-3 py-4 text-amber-950">
          <p className="text-sm font-semibold">Was the transaction successful?</p>
          <p className="text-sm opacity-90">
            {overrideReason ||
              "Check the terminal screen or receipt, then confirm."}
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={handleOverrideYes}
              className="rounded-lg bg-emerald-500 px-3 py-3 text-sm font-bold text-emerald-950"
            >
              Yes — close the sale
            </button>
            <button
              type="button"
              onClick={handleOverrideNo}
              className="rounded-lg border border-amber-300 bg-white px-3 py-3 text-sm font-semibold"
            >
              No — leave sale open
            </button>
            <button
              type="button"
              onClick={handleResumePoll}
              className="rounded-lg bg-amber-200/80 px-3 py-2 text-sm font-medium"
            >
              Try reconnect / poll again
            </button>
          </div>
        </div>
      ) : null}

      {phase === "error" ? (
        <div className="space-y-3 rounded-lg bg-red-50 px-3 py-3 text-sm text-red-800">
          <p>{errorMessage || "Something went wrong"}</p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                startPurchase();
              }}
              className="rounded-md bg-red-800 px-3 py-2 font-medium text-white"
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
                className="rounded-md border border-red-300 bg-white px-3 py-2 font-medium"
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
              className="rounded-md border border-red-300 bg-white px-3 py-2 font-medium"
            >
              Close
            </button>
          </div>
        </div>
      ) : null}

      {phase === "pending" || phase === "starting" ? (
        <button
          type="button"
          onClick={handleCancel}
          disabled={isBusy && phase === "starting"}
          className="mt-auto rounded-lg border border-white/40 bg-white/10 px-3 py-3 text-sm font-semibold"
        >
          Cancel on terminal
        </button>
      ) : null}

      {phase === "awaiting_pos" ? (
        <p className="text-center text-xs opacity-70">
          Follow the on-screen actions from Simple Cloud Integration.
        </p>
      ) : null}
    </div>
  );
}
