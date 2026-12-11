/** Client-side defaults for menu.config.posPayments (mirrors easymenu). */

export const DEFAULT_TYRO_POS_PAYMENT_CONFIG = {
  enabled: false,
  mid: "",
  tid: "",
  integrationKey: "",
  pairedAt: null,
  integratedReceipt: false,
  enableSurcharge: true,
  printMerchantCopy: false,
};

/**
 * Linkly Cloud — mirrors easymenu/lib/pos/posPaymentsConfig.js
 * REVIEW: `secret` may be present on menuConfig loaded into OM for status checks.
 * Do not display it in the UI. Prefer server-side pair/transaction APIs.
 */
export const DEFAULT_LINKLY_POS_PAYMENT_CONFIG = {
  enabled: false,
  username: "",
  secret: "",
  pairedAt: null,
  environment: "",
  posId: "",
  pendingSessionId: "",
  pendingTxnKind: "",
  pendingStartedAt: null,
  lastSessionId: "",
  lastTxnRef: "",
};

/**
 * mx51 SCI — mirrors easymenu. Do not display signingSecretPartB in the UI.
 */
export const DEFAULT_MX51_POS_PAYMENT_CONFIG = {
  enabled: false,
  pairedAt: null,
  pairingId: "",
  keyId: "",
  signingSecretPartB: "",
  sciApiBaseUrl: "",
  tid: "",
  pairingNickname: "",
  terminalNickname: "",
  verifySignatureOnTerminal: false,
  posAutoPrintSignatureReceipt: true,
  printMerchantReceipt: true,
  promptCustomerReceipt: true,
  pendingTransactionId: "",
  pendingTxnKind: "",
  pendingStartedAt: null,
  lastTransactionId: "",
};

export const DEFAULT_POS_PAYMENTS_CONFIG = {
  tyro: { ...DEFAULT_TYRO_POS_PAYMENT_CONFIG },
  linkly: { ...DEFAULT_LINKLY_POS_PAYMENT_CONFIG },
  mx51: { ...DEFAULT_MX51_POS_PAYMENT_CONFIG },
};

/**
 * @param {object} [menuConfig]
 * @returns {typeof DEFAULT_POS_PAYMENTS_CONFIG}
 */
export function resolvePosPaymentsConfig(menuConfig) {
  const stored =
    menuConfig?.posPayments && typeof menuConfig.posPayments === "object"
      ? menuConfig.posPayments
      : {};

  return {
    tyro: {
      ...DEFAULT_TYRO_POS_PAYMENT_CONFIG,
      ...(stored.tyro && typeof stored.tyro === "object" ? stored.tyro : {}),
    },
    linkly: {
      ...DEFAULT_LINKLY_POS_PAYMENT_CONFIG,
      ...(stored.linkly && typeof stored.linkly === "object"
        ? stored.linkly
        : {}),
    },
    mx51: {
      ...DEFAULT_MX51_POS_PAYMENT_CONFIG,
      ...(stored.mx51 && typeof stored.mx51 === "object" ? stored.mx51 : {}),
    },
  };
}

/**
 * Merge Tyro headless pairing result into a full menu config for PATCH.
 * @param {object} menuConfig
 * @param {{ mid: string, tid: string, integrationKey: string }} pairing
 */
export function buildMenuConfigWithTyroPairing(menuConfig, pairing) {
  const posPayments = resolvePosPaymentsConfig(menuConfig);

  return {
    ...menuConfig,
    posPayments: {
      ...posPayments,
      tyro: {
        ...posPayments.tyro,
        mid: String(pairing.mid ?? "").trim(),
        tid: String(pairing.tid ?? "").trim(),
        integrationKey: String(pairing.integrationKey ?? "").trim(),
        pairedAt: new Date().toISOString(),
      },
    },
  };
}

/** Merge Tyro transaction/receipt toggles into a full menu config for PATCH. */
export function buildMenuConfigWithTyroSettings(menuConfig, tyroPatch) {
  const posPayments = resolvePosPaymentsConfig(menuConfig);

  return {
    ...menuConfig,
    posPayments: {
      ...posPayments,
      tyro: {
        ...posPayments.tyro,
        ...(tyroPatch && typeof tyroPatch === "object" ? tyroPatch : {}),
      },
    },
  };
}

export function tyroSettingsDraftEquals(a, b) {
  return (
    Boolean(a?.integratedReceipt) === Boolean(b?.integratedReceipt) &&
    Boolean(a?.enableSurcharge) === Boolean(b?.enableSurcharge) &&
    Boolean(a?.printMerchantCopy) === Boolean(b?.printMerchantCopy)
  );
}

export function pickTyroSettingsDraft(tyroConfig) {
  return {
    integratedReceipt: Boolean(tyroConfig?.integratedReceipt),
    enableSurcharge: tyroConfig?.enableSurcharge !== false,
    printMerchantCopy: Boolean(tyroConfig?.printMerchantCopy),
  };
}

export function isTyroPosPaymentPaired(tyroConfig) {
  const mid = String(tyroConfig?.mid ?? "").trim();
  const tid = String(tyroConfig?.tid ?? "").trim();
  const integrationKey = String(tyroConfig?.integrationKey ?? "").trim();
  return Boolean(mid && tid && integrationKey);
}

/** Store uses Tyro for POS card and a terminal has been authorised. */
export function isTyroPosCardReady(menuConfig) {
  const tyro = resolvePosPaymentsConfig(menuConfig).tyro;
  return Boolean(tyro.enabled) && isTyroPosPaymentPaired(tyro);
}

export function isLinklyPosPaymentPaired(linklyConfig) {
  return Boolean(String(linklyConfig?.secret ?? "").trim());
}

/** Store uses Linkly Cloud for POS card and a terminal has been paired. */
export function isLinklyPosCardReady(menuConfig) {
  const linkly = resolvePosPaymentsConfig(menuConfig).linkly;
  return Boolean(linkly.enabled) && isLinklyPosPaymentPaired(linkly);
}

/** Credentials stored after progress-pairing (terminal confirm may still be pending). */
export function hasMx51PairingCredentials(mx51Config) {
  const pairingId = String(mx51Config?.pairingId ?? "").trim();
  const keyId = String(mx51Config?.keyId ?? "").trim();
  const signingSecretPartB = String(mx51Config?.signingSecretPartB ?? "").trim();
  const sciApiBaseUrl = String(mx51Config?.sciApiBaseUrl ?? "").trim();
  return Boolean(pairingId && keyId && signingSecretPartB && sciApiBaseUrl);
}

/**
 * Fully paired for card payments: credentials exist and pairing-info has succeeded
 * (pairedAt set after merchant confirms on the terminal).
 */
export function isMx51PosPaymentPaired(mx51Config) {
  return (
    hasMx51PairingCredentials(mx51Config) &&
    Boolean(mx51Config?.pairedAt)
  );
}

/** Store uses mx51 SCI for POS card and a terminal has been paired. */
export function isMx51PosCardReady(menuConfig) {
  const mx51 = resolvePosPaymentsConfig(menuConfig).mx51;
  return Boolean(mx51.enabled) && isMx51PosPaymentPaired(mx51);
}

/**
 * Clear Linkly pairing from a full menu config (keeps enabled + username).
 * Used by Order Manager "Unpair" — secrets are cleared via update-menu-config.
 * @param {object} menuConfig
 */
export function buildMenuConfigWithLinklyUnpair(menuConfig) {
  const posPayments = resolvePosPaymentsConfig(menuConfig);

  return {
    ...menuConfig,
    posPayments: {
      ...posPayments,
      linkly: {
        ...posPayments.linkly,
        secret: "",
        pairedAt: null,
        environment: "",
        pendingSessionId: "",
        pendingTxnKind: "",
        pendingStartedAt: null,
        lastSessionId: "",
        lastTxnRef: "",
      },
    },
  };
}
