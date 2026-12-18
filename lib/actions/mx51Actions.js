"use server";

import { getServerSession } from "next-auth";
import { NextAuthOptions } from "@/lib/auth/nextAuthOptions";
import { createTokenFromSession } from "@/lib/auth/tokenUtils";
import { getMainAppUrl, readMainAppApiError } from "@/lib/api/mainAppServer";

const MAIN_APP_URL_API =
  process.env.NODE_ENV === "development"
    ? "http://localhost:3000"
    : getMainAppUrl();

/**
 * Pair an mx51 SCI terminal via easymenu progress-pairing.
 *
 * @param {{ pairingCode: string, pairingNickname?: string }} payload
 */
export async function pairMx51TerminalAction(payload) {
  try {
    const session = await getServerSession(NextAuthOptions);
    if (!session) {
      return { success: false, error: "Not authenticated" };
    }

    const pairingCode = String(payload?.pairingCode ?? "").trim();
    const pairingNickname = String(payload?.pairingNickname ?? "").trim();

    if (!pairingCode) {
      return {
        success: false,
        error: "Pairing code is required",
      };
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(`${MAIN_APP_URL_API}/api/order-app/mx51/pair`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({
        pairingCode,
        ...(pairingNickname ? { pairingNickname } : {}),
      }),
      cache: "no-store",
    });

    if (!response.ok) {
      const error = await readMainAppApiError(response);
      return {
        success: false,
        error: error || "mx51 pairing failed",
        status: response.status,
      };
    }

    const data = await response.json();
    return {
      success: true,
      mx51: data.mx51 ?? null,
      confirmationCode: data.confirmationCode ?? null,
      message: data.message,
    };
  } catch (error) {
    console.error("pairMx51TerminalAction error:", error);
    return {
      success: false,
      error: error.message || "Failed to pair mx51 terminal",
    };
  }
}

/**
 * Certification test — GET pairing-info via easymenu.
 */
export async function getMx51PairingInfoAction() {
  try {
    const session = await getServerSession(NextAuthOptions);
    if (!session) {
      return { success: false, error: "Not authenticated" };
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/mx51/pairing-info`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${jwtToken}`,
          Accept: "application/json",
        },
        cache: "no-store",
      },
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const error =
        data?.error ||
        (await readMainAppApiError(response)) ||
        "Failed to check pairing";
      return {
        success: false,
        error,
        code: data?.code,
        active: false,
        status: response.status,
        mx51: data?.mx51 ?? null,
      };
    }

    return {
      success: true,
      active: Boolean(data.active),
      pairingInfo: data.pairingInfo ?? null,
      mx51: data.mx51 ?? null,
      message: data.message,
    };
  } catch (error) {
    console.error("getMx51PairingInfoAction error:", error);
    return {
      success: false,
      error: error.message || "Failed to check mx51 pairing",
      active: false,
    };
  }
}

/**
 * Unpair via SCI then clear local pairing on easymenu.
 */
export async function unpairMx51TerminalAction() {
  try {
    const session = await getServerSession(NextAuthOptions);
    if (!session) {
      return { success: false, error: "Not authenticated" };
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/mx51/unpair`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify({}),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      const error = await readMainAppApiError(response);
      return {
        success: false,
        error: error || "mx51 unpair failed",
        status: response.status,
      };
    }

    const data = await response.json();
    return {
      success: true,
      mx51: data.mx51 ?? null,
      warning: data.warning ?? null,
      message: data.message,
    };
  } catch (error) {
    console.error("unpairMx51TerminalAction error:", error);
    return {
      success: false,
      error: error.message || "Failed to unpair mx51 terminal",
    };
  }
}
