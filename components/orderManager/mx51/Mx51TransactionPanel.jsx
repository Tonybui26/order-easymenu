"use client";

/**
 * Owns the SCI purchase polling loop + Action Framework UI + recovery override.
 * Does not mark orders paid — caller handles FINALISED APPROVED / override Yes.
 *
 * Callback props are read via refs so parent re-renders do not abort polling.
 * Cancel and Done/Retry come from Action Framework only (no hardcoded Cancel).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Nfc,
  PenLine,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useMenuContext } from "@/components/context/MenuContext";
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
import { resolvePosPaymentsConfig } from "@/lib/pos/posPaymentsConfig";
import Mx51ActionForm from "./Mx51ActionForm";

function Mx51StatusIcon({ phase }) {
  const wrapClass =
    "relative mb-5 flex size-20 items-center justify-center rounded-full bg-white/15 md:mb-6 md:size-24";

  if (phase === "cancelled" || phase === "declined") {
    return (
      <div className={wrapClass}>
        <XCircle className="size-10 text-red-200 md:size-12" strokeWidth={1.75} />
      </div>
    );
  }

  if (phase === "approved") {
    return (
      <div className={wrapClass}>
        <CheckCircle2 className="size-10 text-emerald-300 md:size-12" strokeWidth={1.75} />
      </div>
    );
  }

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

function hasActionForm(transaction) {
  const form = transaction?.posInstructions?.action_form;
  if (!form || typeof form !== "object") return false;
  const properties =
    form.properties && typeof form.properties === "object"
      ? form.properties
      : {};
  const layout = Array.isArray(form.layout) ? form.layout : [];
  return Object.keys(properties).length > 0 || layout.length > 0;
}

/** Done / Retry / print actions that must stay on screen after FINALISED. */
function hasMerchantCompletionActions(transaction) {
  const properties = transaction?.posInstructions?.action_form?.properties;
  if (!properties || typeof properties !== "object") return false;
  return Object.values(properties).some((prop) => {
    const action = String(prop?.action || "");
    return (
      action === "TRANSACTION_COMPLETE" ||
      action === "RETRY_TRANSACTION" ||
      action === "PRINT_MERCHANT_RECEIPT" ||
      action === "PRINT_CUSTOMER_RECEIPT" ||
      action === "TEST_ACTION"
    );
  });
}

function isCancelLike({ key, label, action }) {
  const blob = `${key || ""} ${label || ""} ${action || ""}`.toLowerCase();
  return /cancel/.test(blob);
}

/** Drop leading SCI status emoji/symbols — the panel already has a center status icon. */
function stripSciStatusDecorators(text) {
  return String(text || "")
    .replace(
      /^(?:[\s\uFE0F\u200D]*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}✅❌✔️✓✖✕⚠️🟢🔴])+[\s]*/gu,
      "",
    )
    .trim();
}

/** SCI puts the host/response code in parentheses, e.g. "(000) APPROVED". */
function extractSciResponseCode(text) {
  const match = String(text || "").match(/\(([^)]+)\)/);
  return String(match?.[1] || "").trim();
}

/** Simplify SCI outcome copy, e.g. "(TRANSACTION_CANCELLED) Transaction user cancelled". */
function simplifySciMessage(text, transaction) {
  const cleaned = stripSciStatusDecorators(text)
    .replace(/^\([^)]+\)\s*/g, "")
    .trim();

  if (
    transaction?.cancelled ||
    /transaction[_\s-]?cancelled|user cancelled/i.test(String(text || ""))
  ) {
    return "Transaction cancelled";
  }
  if (transaction?.declined) {
    return cleaned || "Transaction declined";
  }
  if (transaction?.approved) {
    return cleaned || "Approved";
  }
  return cleaned;
}

function resolveStatusIconPhase(phase, transaction) {
  if (
    (phase === "awaiting_pos" || phase === "finalised") &&
    transaction?.status === "FINALISED"
  ) {
    if (transaction.cancelled) return "cancelled";
    if (transaction.declined) return "declined";
    if (transaction.approved) return "approved";
  }
  return phase;
}

async function printReceiptSafe(receiptText, documentTitle) {
  const result = await printSciReceiptText(receiptText, { documentTitle });
  if (!result?.success) {
    toast.error(result?.message || "Receipt print failed");
  }
  return result;
}

async function runAutoActions(transaction, printedRefs) {
  const actions = Array.isArray(transaction?.posInstructions?.auto_actions)
    ? transaction.posInstructions.auto_actions
    : [];
  for (const action of actions) {
    const name = String(action || "");
    if (name === "PRINT_MERCHANT_RECEIPT") {
      printedRefs.merchant.current = true;
      await printReceiptSafe(transaction.merchantReceipt, "MERCHANT RECEIPT");
    } else if (name === "PRINT_CUSTOMER_RECEIPT") {
      printedRefs.customer.current = true;
      await printReceiptSafe(transaction.customerReceipt, "CUSTOMER RECEIPT");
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
  const { menuConfig } = useMenuContext();
  const mx51Config = useMemo(
    () => resolvePosPaymentsConfig(menuConfig).mx51,
    [menuConfig],
  );

  const [transaction, setTransaction] = useState(null);
  // starting | pending | awaiting_pos | finalised | error | override
  const [phase, setPhase] = useState("starting");
  const [errorMessage, setErrorMessage] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  /** After Cancel is tapped, keep Cancel hidden until this purchase ends / restarts. */
  const [cancelRequested, setCancelRequested] = useState(false);

  const abortRef = useRef(false);
  const loopGenRef = useRef(0);
  const lastSuccessAtRef = useRef(Date.now());
  const cancelStartedAtRef = useRef(null);
  const onFinalisedRef = useRef(onFinalised);
  const onAbortRef = useRef(onAbort);
  const amountCentsRef = useRef(amountCents);
  const transactionIdRef = useRef("");
  const printedMerchantRef = useRef(false);
  const printedCustomerRef = useRef(false);

  onFinalisedRef.current = onFinalised;
  onAbortRef.current = onAbort;
  amountCentsRef.current = amountCents;

  const stop = useCallback(() => {
    abortRef.current = true;
    loopGenRef.current += 1;
  }, []);

  const enterOverride = useCallback(
    (reason) => {
      stop();
      setOverrideReason(
        reason ||
          "No confirmed outcome from the terminal. Check the terminal or receipt, then confirm below.",
      );
      setPhase("override");
      setIsBusy(false);
    },
    [stop],
  );

  const applyTransaction = useCallback(async (txn) => {
    if (!txn) return null;
    setTransaction(txn);
    if (txn.id) transactionIdRef.current = String(txn.id);
    lastSuccessAtRef.current = Date.now();
    await runAutoActions(txn, {
      merchant: printedMerchantRef,
      customer: printedCustomerRef,
    });

    const status = String(txn.status || "").toUpperCase();
    if (status === "FINALISED") {
      cancelStartedAtRef.current = null;
      // Keep Done / Retry Action Framework buttons on cancel/timeout finals.
      if (hasMerchantCompletionActions(txn)) {
        setPhase("awaiting_pos");
        return "awaiting_pos";
      }
      setPhase("finalised");
      onFinalisedRef.current?.(txn);
      return "finalised";
    }
    // AWAITING_POS (e.g. signature) stops the long-poll until the merchant acts.
    // PENDING may still include Cancel via action_form — keep polling.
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
      return {
        recovered: false,
        result: recovery,
        transaction: recovery.transaction,
      };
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
              : "No update from the terminal. Check the terminal or receipt — was the transaction successful?",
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
            const { recovered } = await tryRecoverFinalised(transactionId);
            if (abortRef.current || loopGenRef.current !== gen) return;
            if (recovered) return;
            enterOverride(
              "The terminal is not connected. Check the terminal or receipt — was the transaction successful?",
            );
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

          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }

        consecutiveFailures = 0;
        // A long-poll timeout proves the API is up, but it is not transaction
        // progress. Leave the idle clock so a silent terminal still times out.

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
    printedMerchantRef.current = false;
    printedCustomerRef.current = false;
    setCancelRequested(false);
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
      // Allow Action Framework Cancel while waiting for card (don't keep form disabled).
      if (loopGenRef.current === gen) setIsBusy(false);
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

  async function handleSubmitUrl({ submitUrl, inputValues, key, label }) {
    if (!transaction?.id || isBusy) return;
    if (isCancelLike({ key, label })) {
      cancelStartedAtRef.current = Date.now();
      setCancelRequested(true);
    }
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

  async function handleLocalAction({ action, key, label }) {
    const name = String(action || "");
    if (isCancelLike({ key, label, action: name })) {
      cancelStartedAtRef.current = Date.now();
      setCancelRequested(true);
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
        toast.error(result.error || "Cancel request failed — waiting for outcome");
        setIsBusy(false);
        await pollUntilStopped(
          transaction.id,
          nextMinVersion(transaction, 2),
        );
      } finally {
        setIsBusy(false);
      }
      return;
    }

    if (name === "PRINT_MERCHANT_RECEIPT") {
      printedMerchantRef.current = true;
      await printReceiptSafe(transaction?.merchantReceipt, "MERCHANT RECEIPT");
      return;
    }
    if (name === "PRINT_CUSTOMER_RECEIPT") {
      printedCustomerRef.current = true;
      await printReceiptSafe(transaction?.customerReceipt, "CUSTOMER RECEIPT");
      return;
    }
    if (name === "TRANSACTION_COMPLETE" || name === "TEST_ACTION") {
      if (String(transaction?.status || "").toUpperCase() === "FINALISED") {
        // Print remaining receipts before handing off (integrated txn requirement).
        if (transaction?.merchantReceipt && !printedMerchantRef.current) {
          printedMerchantRef.current = true;
          await printReceiptSafe(
            transaction.merchantReceipt,
            "MERCHANT RECEIPT",
          );
        }
        if (transaction?.customerReceipt && !printedCustomerRef.current) {
          printedCustomerRef.current = true;
          await printReceiptSafe(
            transaction.customerReceipt,
            "CUSTOMER RECEIPT",
          );
        }
        setPhase("finalised");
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

  const isFinalOutcome =
    String(transaction?.status || "").toUpperCase() === "FINALISED";

  const headline =
    phase === "override"
      ? "Outcome unknown"
      : phase === "error"
        ? "Connection issue"
        : cancelRequested && (phase === "pending" || phase === "starting")
          ? "Cancelling"
          : isFinalOutcome && transaction?.cancelled
            ? "Cancelled"
            : isFinalOutcome && transaction?.declined
              ? "Declined"
              : isFinalOutcome && transaction?.approved
                ? "Approved"
                : phase === "awaiting_pos"
                  ? "Action required"
                  : phase === "starting"
                    ? "Starting payment"
                    : phase === "finalised"
                      ? "Payment complete"
                      : "Card payment";

  const rawMessage =
    phase === "override"
      ? overrideReason ||
        "Check the terminal screen or receipt, then confirm."
      : cancelRequested && (phase === "pending" || phase === "starting")
        ? "Cancelling transaction on the terminal…"
        : transaction?.message ||
          (phase === "starting"
            ? "Connecting to the terminal…"
            : phase === "pending"
              ? "Waiting for customer to present card…"
              : phase === "awaiting_pos"
                ? "Follow the steps below on this screen."
                : errorMessage || "—");
  const message = simplifySciMessage(rawMessage, transaction);
  const statusIconPhase = resolveStatusIconPhase(phase, transaction);
  const responseCode =
    isFinalOutcome &&
    (transaction?.approved || transaction?.declined || transaction?.cancelled)
      ? extractSciResponseCode(transaction?.message)
      : "";

  const showWaitingChrome =
    (phase === "starting" || phase === "pending") &&
    (cancelRequested || !hasActionForm(transaction));
  const showActionForm =
    (phase === "awaiting_pos" || phase === "pending") &&
    hasActionForm(transaction);

  const detailRows = [
    {
      label: "Pairing ID",
      value: mx51Config.pairingId || "—",
    },
    {
      label: "TID",
      value: mx51Config.tid || "—",
    },
    {
      label: "Transaction ID",
      value: transaction?.id || transactionIdRef.current || "—",
    },
    {
      label: "Transaction Version",
      value:
        transaction?.version != null && Number.isFinite(Number(transaction.version))
          ? String(transaction.version)
          : "—",
    },
  ];

  // Merge SCI action_form.details when present (prefer SCI values for matching keys).
  const sciDetails =
    transaction?.posInstructions?.action_form?.details &&
    typeof transaction.posInstructions.action_form.details === "object"
      ? transaction.posInstructions.action_form.details
      : null;

  const footerRows = sciDetails
    ? [
        {
          label: "Pairing ID",
          value:
            sciDetails["Pairing ID"] ||
            sciDetails.pairing_id ||
            sciDetails.pairingId ||
            mx51Config.pairingId ||
            "—",
        },
        {
          label: "TID",
          value:
            sciDetails.TID ||
            sciDetails.tid ||
            sciDetails["Terminal ID"] ||
            mx51Config.tid ||
            "—",
        },
        {
          label: "Transaction ID",
          value:
            sciDetails["Transaction ID"] ||
            sciDetails.transaction_id ||
            sciDetails.transactionId ||
            transaction?.id ||
            transactionIdRef.current ||
            "—",
        },
        {
          label: "Transaction Version",
          value:
            sciDetails["Transaction Version"] ||
            sciDetails.transaction_version ||
            sciDetails.version ||
            (transaction?.version != null
              ? String(transaction.version)
              : "—"),
        },
      ]
    : detailRows;

  return (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-y-auto p-3 text-white md:p-5 ${className}`}
    >
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <Mx51StatusIcon phase={statusIconPhase} />

        <h2 className="text-xl font-bold md:text-2xl">{headline}</h2>

        <p className="mt-3 max-w-sm text-base font-medium leading-snug text-white/95 md:mt-4 md:text-lg">
          {message}
        </p>
        {responseCode ? (
          <p className="mt-2 text-sm font-semibold tracking-wide text-white/90 md:text-base">
            Response code {responseCode}
          </p>
        ) : null}

        {showWaitingChrome ? (
          <div className="mt-5 flex items-center gap-2 text-sm text-white/75 md:mt-6 md:text-base">
            <Loader2 className="size-4 animate-spin md:size-5" aria-hidden />
            <span>
              {cancelRequested ? "Waiting for terminal…" : "Waiting on EFTPOS…"}
            </span>
          </div>
        ) : null}

        {showActionForm ? (
          <div className="mt-6 w-full max-w-sm text-left md:mt-8">
            <Mx51ActionForm
              actionForm={transaction.posInstructions.action_form}
              disabled={isBusy}
              hideCancel={cancelRequested}
              hideDetails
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
      </div>

      {/* Always-visible certification footer */}
      <dl className="mt-4 space-y-1 border-t border-white/20 pt-3 text-left text-[11px] text-white/65 md:mt-5 md:text-xs">
        {footerRows.map((row) => (
          <div key={row.label} className="flex justify-between gap-3">
            <dt>{row.label}</dt>
            <dd className="break-all text-right font-mono">{String(row.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
