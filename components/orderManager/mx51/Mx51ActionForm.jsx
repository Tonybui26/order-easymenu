"use client";

import { useMemo, useState } from "react";

/** Drop leading SCI status emoji/symbols — panel already shows a center status icon. */
function stripSciStatusDecorators(text) {
  return String(text || "")
    .replace(
      /^(?:[\s\uFE0F\u200D]*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}✅❌✔️✓✖✕⚠️🟢🔴])+[\s]*/gu,
      "",
    )
    .replace(/^\([^)]+\)\s*/g, "")
    .trim();
}

function simplifySciText(text) {
  const cleaned = stripSciStatusDecorators(text);
  if (/transaction[_\s-]?cancelled|user cancelled/i.test(String(text || ""))) {
    return "Transaction cancelled";
  }
  return cleaned;
}

function isCancelLike(key, label, action) {
  const blob = `${key || ""} ${label || ""} ${action || ""}`.toLowerCase();
  return /cancel/.test(blob);
}

/**
 * Renders SCI Action Framework action_form (layout + properties + details).
 * Buttons with submit_url call onSubmitUrl; local `action` values call onLocalAction.
 */
export default function Mx51ActionForm({
  actionForm,
  disabled = false,
  hideCancel = false,
  hideDetails = false,
  onSubmitUrl,
  onLocalAction,
  className = "",
  buttonClassName = "",
}) {
  const [inputValues, setInputValues] = useState({});
  const layout = Array.isArray(actionForm?.layout) ? actionForm.layout : [];
  const properties =
    actionForm?.properties && typeof actionForm.properties === "object"
      ? actionForm.properties
      : {};
  const details =
    actionForm?.details && typeof actionForm.details === "object"
      ? actionForm.details
      : null;

  const detailEntries = useMemo(
    () =>
      details
        ? Object.entries(details).filter(
            ([, value]) => value != null && String(value).trim() !== "",
          )
        : [],
    [details],
  );

  function renderProperty(key, label) {
    const prop = properties[key];
    if (!prop || typeof prop !== "object") return null;
    const type = String(prop.type || "").toLowerCase();

    if (type === "text") {
      const text = simplifySciText(prop.text || "");
      if (!text) return null;
      return (
        <p key={key} className="text-base leading-snug text-white md:text-lg">
          {label ? <span className="font-semibold">{label}: </span> : null}
          {text}
        </p>
      );
    }

    if (type === "input") {
      const name = String(prop.name || key);
      return (
        <label key={key} className="block space-y-1.5 text-base text-white">
          <span className="font-semibold">{label || name}</span>
          <input
            type="text"
            value={inputValues[name] || ""}
            disabled={disabled}
            onChange={(e) =>
              setInputValues((prev) => ({ ...prev, [name]: e.target.value }))
            }
            className="w-full rounded-lg border border-white/30 bg-white px-3 py-3 text-base text-neutral-900 disabled:opacity-50"
          />
        </label>
      );
    }

    if (type === "image") {
      const mime = String(prop.mime || "image/png");
      const data = String(prop.data || "");
      if (!data) return null;
      // Skip tiny status-style images; signature / receipt images still show.
      const keyBlob = `${key} ${label || ""}`.toLowerCase();
      if (/status|icon|result|approved|declined|cancel/.test(keyBlob)) {
        return null;
      }
      const src =
        String(prop.encoding || "").toLowerCase() === "base64"
          ? `data:${mime};base64,${data}`
          : data;
      return (
        <div key={key} className="space-y-1">
          {label ? <p className="text-sm font-medium">{label}</p> : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={label || "SCI image"}
            className="max-h-48 w-full rounded-md object-contain bg-white"
          />
        </div>
      );
    }

    if (type === "button") {
      const submitUrl = prop.submit_url ? String(prop.submit_url) : "";
      const action = prop.action ? String(prop.action) : "";
      const isCancel = isCancelLike(key, label, action);
      // After Cancel is tapped (or while busy), hide Cancel until the terminal finishes.
      if (isCancel && (hideCancel || disabled)) return null;

      const isPrimary =
        /approve/i.test(key) ||
        /approve/i.test(label || "") ||
        action === "TRANSACTION_COMPLETE";
      const isDanger =
        /decline|cancel|reject/i.test(key) ||
        /decline|cancel|reject/i.test(label || "");

      return (
        <button
          key={key}
          type="button"
          disabled={disabled}
          onClick={() => {
            if (submitUrl) {
              onSubmitUrl?.({ submitUrl, inputValues, key, label });
              return;
            }
            if (action) {
              onLocalAction?.({ action, key, label });
            }
          }}
          className={`${buttonClassName} flex items-center justify-center rounded-lg px-3 py-3 text-base font-bold disabled:opacity-50 ${
            isDanger
              ? "bg-white/15 text-white hover:bg-white/25"
              : isPrimary
                ? "bg-[#42ecaf] text-[#0f583e]"
                : "bg-white text-neutral-900"
          }`}
        >
          {label || key}
        </button>
      );
    }

    return null;
  }

  return (
    <div className={`space-y-4 ${className}`}>
      {layout.map((container, index) => {
        const elements = Array.isArray(container?.elements)
          ? container.elements
          : [];
        const isHorizontal =
          String(container?.type || "") === "horizontal_layout";
        return (
          <div
            key={`layout-${index}`}
            className={
              isHorizontal
                ? "flex flex-wrap gap-2"
                : "flex flex-col gap-3"
            }
          >
            {elements.map((el) =>
              renderProperty(String(el?.key || ""), el?.label || ""),
            )}
          </div>
        );
      })}

      {/* Fallback: if layout is empty but properties exist, render buttons/text. */}
      {layout.length === 0
        ? Object.entries(properties).map(([key, prop]) =>
            renderProperty(key, key),
          )
        : null}

      {!hideDetails && detailEntries.length > 0 ? (
        <dl className="space-y-1.5 border-t border-white/20 pt-3 text-xs text-white/70 md:text-sm">
          {detailEntries.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt>{k}</dt>
              <dd className="break-all text-right font-mono">{String(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
