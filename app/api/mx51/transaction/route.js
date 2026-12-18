import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { NextAuthOptions } from "@/lib/auth/nextAuthOptions";
import { createTokenFromSession } from "@/lib/auth/tokenUtils";
import { getMainAppUrl } from "@/lib/api/mainAppServer";

/**
 * GET /api/mx51/transaction?transactionId=&minVersion=
 * Long-poll proxy — keep maxDuration high for SCI hold-open behaviour.
 */
export const maxDuration = 300;

const MAIN_APP_URL_API =
  process.env.NODE_ENV === "development"
    ? "http://localhost:3000"
    : getMainAppUrl();

export async function GET(request) {
  try {
    const session = await getServerSession(NextAuthOptions);
    if (!session) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const transactionId = String(
      searchParams.get("transactionId") || "",
    ).trim();
    const minVersion = String(searchParams.get("minVersion") || "1").trim();
    if (!transactionId) {
      return NextResponse.json(
        { error: "transactionId is required" },
        { status: 400 },
      );
    }

    const jwtToken = createTokenFromSession(session);
    const qs = new URLSearchParams({ transactionId, minVersion });
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/mx51/transaction?${qs.toString()}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${jwtToken}`,
          Accept: "application/json",
        },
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
            `mx51 get transaction failed (${response.status})`,
          code: data.code,
        },
        { status: response.status },
      );
    }

    return NextResponse.json({
      success: true,
      timedOut: Boolean(data.timedOut),
      transaction: data.transaction ?? null,
    });
  } catch (error) {
    console.error("GET /api/mx51/transaction error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to get mx51 transaction" },
      { status: 500 },
    );
  }
}
