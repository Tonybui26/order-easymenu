/**
 * Browser client for OM → easymenu mx51 SCI proxies (Route Handlers).
 */

async function readJson(response) {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

export async function createMx51Purchase({ amountCents, tipAmountCents, surchargeAmountCents }) {
  const response = await fetch("/api/mx51/purchase", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      amountCents,
      tipAmountCents,
      surchargeAmountCents,
    }),
    cache: "no-store",
  });
  const data = await readJson(response);
  if (!response.ok) {
    return {
      success: false,
      error: data.error || `Purchase failed (${response.status})`,
      code: data.code,
      status: response.status,
    };
  }
  return {
    success: true,
    transaction: data.transaction ?? null,
    message: data.message,
  };
}

export async function pollMx51Transaction({ transactionId, minVersion }) {
  const qs = new URLSearchParams({
    transactionId: String(transactionId || "").trim(),
    minVersion: String(minVersion || 1),
  });
  const response = await fetch(`/api/mx51/transaction?${qs.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  const data = await readJson(response);
  if (!response.ok) {
    return {
      success: false,
      error: data.error || `Get transaction failed (${response.status})`,
      code: data.code,
      status: response.status,
    };
  }
  return {
    success: true,
    timedOut: Boolean(data.timedOut),
    transaction: data.transaction ?? null,
  };
}

export async function submitMx51Action({ submitUrl, body }) {
  const response = await fetch("/api/mx51/transaction/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ submitUrl, body }),
    cache: "no-store",
  });
  const data = await readJson(response);
  if (!response.ok) {
    return {
      success: false,
      error: data.error || `Action failed (${response.status})`,
      code: data.code,
      status: response.status,
    };
  }
  return {
    success: true,
    transaction: data.transaction ?? null,
    message: data.message,
  };
}

export async function cancelMx51Transaction({ transactionId }) {
  const response = await fetch("/api/mx51/transaction/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transactionId }),
    cache: "no-store",
  });
  const data = await readJson(response);
  if (!response.ok) {
    return {
      success: false,
      error: data.error || `Cancel failed (${response.status})`,
      code: data.code,
      status: response.status,
    };
  }
  return {
    success: true,
    transaction: data.transaction ?? null,
    message: data.message,
  };
}
