"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import toast from "react-hot-toast";

import { useMenuContext } from "@/components/context/MenuContext";
import { formatPosItemDisplayName } from "@/lib/helper/printNameAlias";

function hasRestockDate(value) {
  return typeof value === "string" && value.length > 0;
}

/**
 * POS modal for marking a product sold out, including restock-tomorrow.
 */
export default function PosSoldOutModal({
  item,
  useKitchenPrintAliases = false,
  onClose,
}) {
  const { patchItemSoldOut } = useMenuContext();
  const [draftSoldOut, setDraftSoldOut] = useState(false);
  const [draftRestockTomorrow, setDraftRestockTomorrow] = useState(true);
  const [saving, setSaving] = useState(false);
  const ignoreCloseUntilRef = useRef(0);

  const isOpen = Boolean(item?.id);
  const itemTitle =
    formatPosItemDisplayName(item?.title, { useKitchenPrintAliases }) ||
    "Untitled";
  const currentSoldOut = item?.soldOut === true;
  const currentRestockTomorrow = currentSoldOut
    ? hasRestockDate(item?.soldOutRestockOn)
    : true;
  const isDirty =
    isOpen &&
    (draftSoldOut !== currentSoldOut ||
      (draftSoldOut && draftRestockTomorrow !== currentRestockTomorrow));

  useEffect(() => {
    if (!item?.id) return;
    const soldOut = item.soldOut === true;
    setDraftSoldOut(soldOut);
    setDraftRestockTomorrow(
      soldOut ? hasRestockDate(item.soldOutRestockOn) : true,
    );
    setSaving(false);
    ignoreCloseUntilRef.current = Date.now() + 400;
  }, [item?.id, item?.soldOut, item?.soldOutRestockOn]);

  function handleClose() {
    if (saving) return;
    if (Date.now() < ignoreCloseUntilRef.current) return;
    onClose?.();
  }

  async function handleSave() {
    if (!item?.id || !isDirty || saving) return;
    setSaving(true);
    const result = await patchItemSoldOut(
      item.id,
      draftSoldOut,
      draftSoldOut ? draftRestockTomorrow : false,
    );
    setSaving(false);
    if (!result.success) {
      toast.error(
        result.error?.message ||
          (typeof result.error === "string" ? result.error : null) ||
          "Could not save. Check your connection.",
      );
      return;
    }
    toast.success("Saved");
    onClose?.();
  }

  if (!isOpen) return null;

  return (
    <dialog className="modal modal-open">
      <div className="modal-box max-w-md border border-neutral-200 bg-white text-gray-900">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold leading-snug">{itemTitle}</h3>
            <p className="mt-1 text-sm text-gray-500">Product availability</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="btn btn-circle btn-ghost btn-sm shrink-0"
            aria-label="Close"
            disabled={saving}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-5">
          <span className="text-base font-semibold">Sold out</span>
          <input
            type="checkbox"
            className="toggle toggle-error"
            checked={draftSoldOut}
            onChange={(event) => {
              const checked = event.target.checked;
              setDraftSoldOut(checked);
              if (checked) setDraftRestockTomorrow(true);
            }}
          />
        </label>

        {draftSoldOut ? (
          <label className="mt-3 flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-gray-200 bg-gray-50 px-4 py-5">
            <span>
              <span className="block text-base font-semibold">
                Restock tomorrow
              </span>
              <span className="mt-1 block text-sm text-gray-500">
                {draftRestockTomorrow
                  ? "Available again at the start of the next day."
                  : "Stays sold out until you restock it."}
              </span>
            </span>
            <input
              type="checkbox"
              className="toggle toggle-success mt-1 shrink-0"
              checked={draftRestockTomorrow}
              onChange={(event) => setDraftRestockTomorrow(event.target.checked)}
            />
          </label>
        ) : null}

        <div className="modal-action mt-6">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary btn border-none"
            onClick={handleSave}
            disabled={!isDirty || saving}
          >
            {saving ? (
              <span className="loading loading-spinner loading-sm" />
            ) : (
              "Save"
            )}
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button type="button" onClick={handleClose} disabled={saving}>
          close
        </button>
      </form>
    </dialog>
  );
}
