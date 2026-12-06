"use client";

/**
 * Owns the SCI purchase polling loop + Action Framework UI.
 * Does not mark orders paid — caller handles FINALISED APPROVED.
 *
 * IMPORTANT: callback props are read via refs so parent re-renders do not
 * abort the in-flight poll loop (that previously left the UI stuck on
 * "Waiting for customer to present card" after the terminal approved).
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
import Mx51ActionForm from "./Mx51ActionForm";

const IDLE_TIMEOUT_MS = 120_000;
/** After this many long-poll timeouts, re-fetch from min_version=1 to catch FINALISED. */
const RECOVERY_EVERY_TIMEOUTS = 2;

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
  const [phase, setPhase] = useState("starting"); // starting | pending | awaiting_pos | finalised | error
  const [errorMessage, setErrorMessage] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const abortRef = useRef(false);
  const loopGenRef = useRef(0);
  const lastSuccessAtRef = useRef(Date.now());
  const onFinalisedRef = useRef(onFinalised);
  const onAbortRef = useRef(onAbort);
  const amountCentsRef = useRef(amountCents);

  onFinalisedRef.current = onFinalised;
  onAbortRef.current = onAbort;
  amountCentsRef.current = amountCents;

  const stop = useCallback(() => {
    abortRef.current = true;
    loopGenRef.current += 1;
  }, []);

  const applyTransaction = useCallback(async (txn) => {
    if (!txn) return null;
    setTransaction(txn);
    lastSuccessAtRef.current = Date.now();
    await runAutoActions(txn);

    const status = String(txn.status || "").toUpperCase();
    if (status === "FINALISED") {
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

  const pollUntilStopped = useCallback(
    async (transactionId, startMinVersion) => {
      const gen = loopGenRef.current;
      let minVersion = Math.max(1, Number(startMinVersion) || 1);
      let consecutiveTimeouts = 0;

      while (!abortRef.current && loopGenRef.current === gen) {
        if (Date.now() - lastSuccessAtRef.current > IDLE_TIMEOUT_MS) {
          // Last chance recovery before surfacing idle error.
          const recovery = await pollMx51Transaction({
            transactionId,
            minVersion: 1,
          });
          if (
            !abortRef.current &&
            loopGenRef.current === gen &&
            recovery.success &&
            recovery.transaction?.status === "FINALISED"
          ) {
            await applyTransaction(recovery.transaction);
            return;
          }
          setPhase("error");
          setErrorMessage(
            "No response from the terminal. Check network connections, then retry.",
          );
          return;
        }

        const result = await pollMx51Transaction({
          transactionId,
          minVersion,
        });

        if (abortRef.current || loopGenRef.current !== gen) return;

        if (!result.success) {
          setPhase("error");
          setErrorMessage(result.error || "Polling failed");
          return;
        }

        // Connectivity is alive even on expected long-poll timeouts.
        lastSuccessAtRef.current = Date.now();

        if (result.timedOut || !result.transaction) {
          consecutiveTimeouts += 1;
          // SCI may not apply min_version after FINALISED — recover periodically.
          if (consecutiveTimeouts >= RECOVERY_EVERY_TIMEOUTS) {
            consecutiveTimeouts = 0;
            const recovery = await pollMx51Transaction({
              transactionId,
              minVersion: 1,
            });
            if (abortRef.current || loopGenRef.current !== gen) return;
            if (recovery.success && recovery.transaction) {
              const recovered = recovery.transaction;
              if (String(recovered.status || "").toUpperCase() === "FINALISED") {
                await applyTransaction(recovered);
                return;
              }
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
    [applyTransaction],
  );

  const startPurchase = useCallback(async () => {
    abortRef.current = false;
    loopGenRef.current += 1;
    const gen = loopGenRef.current;
    const cents = Math.round(Number(amountCentsRef.current));
    setIsBusy(true);
    setErrorMessage("");
    setPhase("starting");
    setTransaction(null);
    lastSuccessAtRef.current = Date.now();

    try {
      const created = await createMx51Purchase({ amountCents: cents });
      if (abortRef.current || loopGenRef.current !== gen) return;
      if (!created.success || !created.transaction?.id) {
        setPhase("error");
        setErrorMessage(created.error || "Failed to start purchase");
        return;
      }

      const txn = created.transaction;
      const state = await applyTransaction(txn);
      if (state === "finalised" || state === "awaiting_pos") return;

      await pollUntilStopped(txn.id, nextMinVersion(txn, 2));
    } catch (error) {
      if (abortRef.current || loopGenRef.current !== gen) return;
      setPhase("error");
      setErrorMessage(error?.message || "Purchase failed");
    } finally {
      if (loopGenRef.current === gen) setIsBusy(false);
    }
  }, [applyTransaction, pollUntilStopped]);

  // Start once per mount / amountCents. Callback identity must NOT retrigger this.
  useEffect(() => {
    if (!autoStart) return undefined;
    abortRef.current = false;
    startPurchase();
    return () => {
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: avoid aborting poll on parent re-render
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
      toast.error(result.error || "Cancel failed");
      stop();
      onAbortRef.current?.();
    } finally {
      setIsBusy(false);
    }
  }

  const message =
    transaction?.message ||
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
        {transaction?.id ? (
          <p className="font-mono text-[11px] opacity-70">
            {transaction.id}
            {transaction.version != null ? ` · v${transaction.version}` : ""}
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

      {phase === "error" ? (
        <div className="space-y-3 rounded-lg bg-red-50 px-3 py-3 text-sm text-red-800">
          <p>{errorMessage || "Something went wrong"}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                startPurchase();
              }}
              className="rounded-md bg-red-800 px-3 py-2 font-medium text-white"
            >
              Retry
            </button>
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
