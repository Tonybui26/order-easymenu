"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import {
  computeIncludedTaxFromInclusiveTotal,
  DEFAULT_TAX_PERCENTAGE,
} from "@/lib/helper/includedTax";
import logoIcon from "../../public/images/logo.svg";

function formatMoney(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

function formatDiscountValue(payload) {
  const amount = Number(payload?.discountAmount || 0);
  if (amount <= 0) return null;
  if (payload?.discountType === "percent" && payload?.discountPercent != null) {
    return `−${Number(payload.discountPercent).toFixed(2)}%`;
  }
  return `−${formatMoney(amount)}`;
}

function getHeaderIdentity(payload) {
  const kind = String(payload?.headerKind || "").trim();
  const value = String(payload?.headerValue || "").trim();
  const tableNumber = String(payload?.tableNumber || "").trim();
  const customerName = String(payload?.customerName || "").trim();

  if (kind && value && value !== "--") {
    return { kind, value };
  }
  if (tableNumber) {
    return { kind: "Table", value: tableNumber };
  }
  if (customerName) {
    return { kind: "Guest", value: customerName };
  }
  return null;
}

function getOrderTypeLabel(payload) {
  const headerType = String(payload?.headerType || "").trim();
  if (headerType && !/dine in or take away|select order type/i.test(headerType)) {
    return headerType;
  }
  const orderType = String(payload?.orderType || "").trim();
  if (orderType === "dine-in") return "DINE-IN";
  if (orderType === "takeaway") return "TAKEAWAY";
  if (orderType === "delivery") return "DELIVERY";
  if (orderType === "buzzer") return "BUZZER";
  return "";
}

function TotalsRow({ label, value, muted = false }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={muted ? "text-neutral-400" : "text-neutral-500"}>
        {label}
      </span>
      <span className="tabular-nums text-neutral-700">{value}</span>
    </div>
  );
}

/**
 * Rear-display cart layout: pinned order identity on top, items in the
 * middle, pinned amount due underneath. Visual language follows the POS
 * left order panel without staff actions.
 */
export default function CustomerDisplayOrderView({
  payload,
  taxPercentage = DEFAULT_TAX_PERCENTAGE,
}) {
  const lines = Array.isArray(payload?.lines) ? payload.lines : [];
  const identity = getHeaderIdentity(payload);
  const orderTypeLabel = getOrderTypeLabel(payload);
  const customerName = String(payload?.customerName || "").trim();
  const showCustomerName =
    Boolean(customerName) && customerName !== identity?.value;
  const discountValue = formatDiscountValue(payload);
  const subtotal = Number(payload?.subtotal || 0);
  const surchargeLines = Array.isArray(payload?.surcharges)
    ? payload.surcharges.filter((entry) => Number(entry?.amount || 0) > 0)
    : [];
  const surchargeAmount = Number(payload?.surchargeAmount || 0);
  const total = Number(payload?.total ?? payload?.subtotal ?? 0);
  const taxAmount = computeIncludedTaxFromInclusiveTotal(total, taxPercentage);
  const listRef = useRef(null);
  const linesScrollKey = lines
    .map(
      (line) =>
        `${line.id || ""}:${line.quantity || 1}:${(line.options || []).join(",")}`,
    )
    .join("|");

  useEffect(() => {
    const listEl = listRef.current;
    if (!listEl) return undefined;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) return undefined;

    let direction = 1;
    let lastTs = performance.now();
    let pauseUntil = lastTs + 600;
    const speedPxPerSec = 40;
    const pauseMs = 900;
    const overflowSlackPx = 4;

    function maxScroll() {
      return Math.max(0, listEl.scrollHeight - listEl.clientHeight);
    }

    function tick(ts) {
      const deltaSec = Math.min(1, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;

      const limit = maxScroll();
      if (limit <= overflowSlackPx) {
        listEl.scrollTop = 0;
        return;
      }

      if (ts < pauseUntil) return;

      listEl.scrollTop += direction * speedPxPerSec * deltaSec;

      if (direction > 0 && listEl.scrollTop >= limit - 0.5) {
        listEl.scrollTop = limit;
        direction = -1;
        pauseUntil = ts + pauseMs;
      } else if (direction < 0 && listEl.scrollTop <= 0.5) {
        listEl.scrollTop = 0;
        direction = 1;
        pauseUntil = ts + pauseMs;
      }
    }

    listEl.scrollTop = 0;
    const intervalId = window.setInterval(() => tick(performance.now()), 32);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [linesScrollKey]);

  return (
    <main className="flex h-[100dvh] flex-col overflow-hidden bg-[#f2f2f2] text-neutral-900">
      <header className="flex h-14 shrink-0 items-stretch border-b border-neutral-200 bg-[#f2f2f2] sm:h-16">
        {identity ? (
          <div className="flex min-w-16 flex-col items-center justify-center bg-[#301C0F] px-2 text-white sm:min-w-[4.5rem]">
            <span className="text-[10px] font-medium uppercase tracking-wide text-white/70 sm:text-[11px]">
              {identity.kind}
            </span>
            <span className="mt-0.5 max-w-[7rem] truncate text-center text-lg font-bold leading-none tracking-tight sm:text-xl">
              {identity.value}
            </span>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col justify-center bg-white px-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-neutral-400">
            Your order
          </p>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            {orderTypeLabel ? (
              <p className="text-sm font-bold tracking-wide text-[#301C0F] sm:text-base">
                {orderTypeLabel}
              </p>
            ) : (
              <p className="text-sm font-bold tracking-wide text-[#301C0F] sm:text-base">
                Order
              </p>
            )}
            {showCustomerName ? (
              <p className="truncate text-xs font-medium text-neutral-600 sm:text-sm">
                {customerName}
              </p>
            ) : null}
          </div>
        </div>
      </header>

      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
      >
        {lines.length === 0 ? (
          <p className="rounded-xl bg-white px-4 py-6 text-center text-sm text-neutral-500">
            No items yet
          </p>
        ) : (
          <ul className="overflow-hidden rounded-xl bg-white">
            {lines.map((line, index) => (
              <li
                key={line.id || `${line.name}-${line.quantity}-${index}`}
                className="flex items-start justify-between gap-4 border-b border-neutral-100 px-4 py-3 last:border-b-0 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold leading-snug sm:text-sm">
                    <span className="mr-2 tabular-nums text-neutral-400">
                      {line.quantity}×
                    </span>
                    {line.name}
                  </p>
                  {Array.isArray(line.options) && line.options.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 pl-7 text-[13px] leading-snug text-neutral-500 sm:text-sm">
                      {line.options.map((option) => (
                        <li key={`${line.id}-${option}`}>{option}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <p className="shrink-0 text-[13px] font-semibold tabular-nums sm:text-sm">
                  {formatMoney(line.lineTotal)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      <footer className="shrink-0 border-t border-neutral-200 bg-[#f2f2f2] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
        <div className="overflow-hidden rounded-xl bg-white shadow-[0_4px_18px_rgba(48,28,15,0.08)]">
          <div className="grid grid-cols-[1.2fr_0.9fr]">
            <div className="space-y-1 border-r border-neutral-100 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide sm:px-5 sm:text-sm">
              {discountValue ? (
                <TotalsRow label="Discount" value={discountValue} muted />
              ) : null}
              <TotalsRow label="Subtotal" value={formatMoney(subtotal)} muted />
              {surchargeLines.length > 0
                ? surchargeLines.map((entry) => (
                    <TotalsRow
                      key={`${entry.label}-${entry.amount}`}
                      label={entry.label}
                      value={formatMoney(entry.amount)}
                      muted
                    />
                  ))
                : surchargeAmount > 0 ? (
                    <TotalsRow
                      label="Surcharge"
                      value={formatMoney(surchargeAmount)}
                      muted
                    />
                  ) : null}
              <TotalsRow
                label="Tax (GST) included"
                value={formatMoney(taxAmount)}
                muted
              />
            </div>

            <div className="flex flex-col items-center justify-center px-4 py-3 text-center">
              <span className="text-xs font-bold uppercase tracking-wide text-neutral-900 sm:text-sm">
                Total due
              </span>
              <span className="mt-0.5 text-xl font-bold tabular-nums text-[#e72a2a] sm:text-2xl">
                {formatMoney(total)}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-3 flex items-center justify-center gap-2 text-[#301C0F]/70">
          <Image
            src={logoIcon}
            alt=""
            className="h-5 w-auto"
            priority
          />
          <span className="text-sm font-semibold">
            Powered by Easy<span className="text-brand_accent">Menu</span>
          </span>
        </div>
      </footer>
    </main>
  );
}
