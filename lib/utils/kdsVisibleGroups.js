/**
 * Device-local Kitchen Display item-group filter.
 * Default is every menu group (Food / Drink / Misc) so existing boards stay unchanged.
 */

import { DEFAULT_ITEM_GROUP_IDS } from "@/lib/constants/itemGroups";

export const KDS_VISIBLE_GROUP_IDS_STORAGE_KEY =
  "orderManagerKdsVisibleGroupIds";

export const KDS_VISIBLE_GROUP_IDS_CHANGED_EVENT =
  "order-manager-kds-visible-group-ids-changed";

export function normalizeKdsVisibleGroupIds(ids) {
  const allowed = new Set(DEFAULT_ITEM_GROUP_IDS);
  const next = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    if (typeof id !== "string") continue;
    const groupId = id.trim();
    if (!allowed.has(groupId) || next.includes(groupId)) continue;
    next.push(groupId);
  }
  return next.length > 0 ? next : [...DEFAULT_ITEM_GROUP_IDS];
}

export function getKdsVisibleGroupIds() {
  if (typeof window === "undefined") return [...DEFAULT_ITEM_GROUP_IDS];
  try {
    const raw = localStorage.getItem(KDS_VISIBLE_GROUP_IDS_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ITEM_GROUP_IDS];
    return normalizeKdsVisibleGroupIds(JSON.parse(raw));
  } catch {
    return [...DEFAULT_ITEM_GROUP_IDS];
  }
}

export function setKdsVisibleGroupIds(ids) {
  if (typeof window === "undefined") return;
  const next = normalizeKdsVisibleGroupIds(ids);
  localStorage.setItem(KDS_VISIBLE_GROUP_IDS_STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(
    new CustomEvent(KDS_VISIBLE_GROUP_IDS_CHANGED_EVENT, {
      detail: { groupIds: next },
    }),
  );
}

export function isKdsShowingAllGroups(selectedGroupIds) {
  const selected = new Set(normalizeKdsVisibleGroupIds(selectedGroupIds));
  return DEFAULT_ITEM_GROUP_IDS.every((id) => selected.has(id));
}
