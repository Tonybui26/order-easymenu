/**
 * Kitchen Display line visibility from Food / Drink / Misc membership.
 * Ungrouped lines stay visible so a missing group assignment cannot hide kitchen work.
 */

import {
  buildItemToGroupsMap,
  groupsForOrderItem,
} from "@/lib/helper/printerGroupRouting";
import {
  isKdsShowingAllGroups,
  normalizeKdsVisibleGroupIds,
} from "@/lib/utils/kdsVisibleGroups";

export function buildKdsView(itemGroups, selectedGroupIds, options = {}) {
  return {
    itemToGroups: buildItemToGroupsMap(itemGroups),
    selectedGroupIds: normalizeKdsVisibleGroupIds(selectedGroupIds),
    autoCompleteHiddenGroups: Boolean(options.autoCompleteHiddenGroups),
  };
}

export function isItemVisibleOnKds(item, kdsView) {
  if (!kdsView || isKdsShowingAllGroups(kdsView.selectedGroupIds)) return true;

  const groups = groupsForOrderItem(item, kdsView.itemToGroups);
  if (!groups || groups.size === 0) return true;

  const selected = new Set(kdsView.selectedGroupIds);
  for (const groupId of groups) {
    if (selected.has(groupId)) return true;
  }
  return false;
}

export function getVisibleKdsItemEntries(order, kdsView) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const entries = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (isItemVisibleOnKds(item, kdsView)) entries.push({ item, index });
  }
  return entries;
}

export function hasVisibleKdsItems(order, kdsView) {
  return getVisibleKdsItemEntries(order, kdsView).length > 0;
}

export function hasHiddenKdsLines(order, kdsView) {
  if (!kdsView || isKdsShowingAllGroups(kdsView.selectedGroupIds)) return false;
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.some((item) => !isItemVisibleOnKds(item, kdsView));
}

export function getUnfinishedHiddenKdsItems(order, kdsView) {
  if (!hasHiddenKdsLines(order, kdsView)) return [];
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.filter(
    (item) =>
      item?._id &&
      item?.kdsDone !== true &&
      !isItemVisibleOnKds(item, kdsView),
  );
}

export function hasUnfinishedVisibleKdsLine(order, kdsView) {
  return getVisibleKdsItemEntries(order, kdsView).some(
    ({ item }) => item?.kdsDone !== true,
  );
}

export function areVisibleKdsItemsDone(order, kdsView) {
  const visible = getVisibleKdsItemEntries(order, kdsView);
  if (visible.length === 0) return false;
  return visible.every(({ item }) => item?.kdsDone === true);
}

/** Kitchen finished its visible lines, but hidden lines keep the order open. */
export function isKdsStationDonePreparing(order, kdsView) {
  if (
    order?.status !== "preparing" ||
    !hasHiddenKdsLines(order, kdsView) ||
    !areVisibleKdsItemsDone(order, kdsView)
  ) {
    return false;
  }
  if (!kdsView?.autoCompleteHiddenGroups) return true;
  const items = Array.isArray(order?.items) ? order.items : [];
  return items.length > 0 && items.every((item) => item?.kdsDone === true);
}
