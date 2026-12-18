/**
 * TEMPORARY test gate for mx51 SCI.
 *
 * mx51 is only available to the stores below while the integration is being
 * tested. Remove this file (and its call sites) to enable mx51 store-wide.
 * Mirrored in easymenu/lib/mx51/storeGate.js (the API enforces it).
 */
export const MX51_ALLOWED_MENU_LINKS = ["toki-toki"];

/**
 * @param {string | null | undefined} menuLink
 * @returns {boolean}
 */
export function isMx51AllowedStore(menuLink) {
  const link = String(menuLink ?? "").trim().toLowerCase();
  return MX51_ALLOWED_MENU_LINKS.includes(link);
}
