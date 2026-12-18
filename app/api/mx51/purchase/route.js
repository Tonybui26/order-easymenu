import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { NextAuthOptions } from "@/lib/auth/nextAuthOptions";
import { createTokenFromSession } from "@/lib/auth/tokenUtils";
import { getMainAppUrl } from "@/lib/api/mainAppServer";

/**
 * POST /api/mx51/purchase
 * Creates an SCI purchase via easymenu (does not wait for FINALISED).
 */
export const maxDuration = 60;

const MAIN_APP_URL_API =
  process.env.NODE_ENV === "development"
    ? "http://localhost:3000"
    : getMainAppUrl();

export async function POST(request) {
  try {
    const session = await getServerSession(NextAuthOptions);
    if (!session) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const body = await request.json();
    const amountCents = Math.round(Number(body?.amountCents));
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      return NextResponse.json(
        { error: "amountCents must be a positive integer (cents)" },
        { status: 400 },
      );
    }

    const jwtToken = createTokenFromSession(session);
    const payload = { amountCents };
    if (body?.tipAmountCents != null) {
      payload.tipAmountCents = Math.round(Number(body.tipAmountCents));
    }
    if (body?.surchargeAmountCents != null) {
      payload.surchargeAmountCents = Math.round(
        Number(body.surchargeAmountCents),
      );
    }

    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/mx51/purchase`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify(payload),
        cache: "no-store",
      },
    );

    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }

    if (!response.ok) {
      return NextResponse.json(
        {
          error:
            data.error ||
            data.message ||
            `mx51 purchase failed (${response.status})`,
          code: data.code,
        },
        { status: response.status },
      );
    }

    return NextResponse.json({
      success: true,
      transaction: data.transaction ?? null,
      message: data.message,
    });
  } catch (error) {
    console.error("POST /api/mx51/purchase error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to create mx51 purchase" },
      { status: 500 },
    );
  }
}
