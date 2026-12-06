"use client";

import { useMemo, useState } from "react";

/**
 * Renders SCI Action Framework action_form (layout + properties + details).
 * Buttons with submit_url call onSubmitUrl; local `action` values call onLocalAction.
 */
export default function Mx51ActionForm({
  actionForm,
  disabled = false,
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
      return (
        <p key={key} className="text-sm leading-snug">
          {label ? <span className="font-medium">{label}: </span> : null}
          {String(prop.text || "")}
        </p>
      );
    }

    if (type === "input") {
      const name = String(prop.name || key);
      return (
        <label key={key} className="block space-y-1 text-sm">
          <span className="font-medium">{label || name}</span>
          <input
            type="text"
            value={inputValues[name] || ""}
            disabled={disabled}
            onChange={(e) =>
              setInputValues((prev) => ({ ...prev, [name]: e.target.value }))
            }
            className="w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-neutral-900 disabled:opacity-50"
          />
        </label>
      );
    }

    if (type === "image") {
      const mime = String(prop.mime || "image/png");
      const data = String(prop.data || "");
      if (!data) return null;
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
          className={`${buttonClassName} rounded-lg px-3 py-3 text-sm font-semibold disabled:opacity-50 ${
            isDanger
              ? "bg-red-100 text-red-800"
              : isPrimary
                ? "bg-emerald-400 text-emerald-950"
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

      {detailEntries.length > 0 ? (
        <dl className="space-y-1 border-t border-white/20 pt-3 text-xs opacity-80">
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
