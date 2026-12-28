"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import InputText from "@/components/InputText";

function parsePriceInput(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return null;
  const amount = Number(trimmed);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100) / 100;
}

function formatPriceInput(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : "0.00";
}

/**
 * Minimal modal for changing an unsent POS cart line price.
 */
export default function PosLinePriceModal({
  isOpen,
  itemName = "",
  initialPrice = 0,
  onClose,
  onSave,
}) {
  const [price, setPrice] = useState(() => formatPriceInput(initialPrice));
  const inputRef = useRef(null);
  const parsedPrice = parsePriceInput(price);
  const canSave = parsedPrice != null;

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  function handleSave() {
    if (!canSave) return;
    onSave?.(parsedPrice);
  }

  if (!isOpen) return null;

  return (
    <dialog className="modal modal-open">
      <div className="modal-box w-80 max-w-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-gray-900">Item price</h3>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-circle btn-ghost btn-sm"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {itemName ? (
          <p className="mb-3 truncate text-sm text-gray-600">{itemName}</p>
        ) : null}

        <label className="mb-5 block">
          <span className="mb-1.5 block text-sm font-medium text-neutral-700">
            Price
          </span>
          <InputText
            ref={inputRef}
            inputMode="decimal"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleSave();
              }
            }}
            className="text-base"
            autoComplete="off"
            aria-label="Item price"
          />
        </label>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost h-12 flex-1 text-base"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            className="btn btn-primary h-12 flex-1 text-base"
          >
            Save
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button type="button" onClick={onClose}>
          close
        </button>
      </form>
    </dialog>
  );
}
