import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { NextAuthOptions } from "@/lib/auth/nextAuthOptions";
import { createTokenFromSession } from "@/lib/auth/tokenUtils";
import { getMainAppUrl } from "@/lib/api/mainAppServer";

/** POST /api/mx51/transaction/action — Action Framework submit_url proxy. */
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
    const submitUrl = String(body?.submitUrl || "").trim();
    if (!submitUrl) {
      return NextResponse.json(
        { error: "submitUrl is required" },
        { status: 400 },
      );
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/mx51/transaction/action`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify({
          submitUrl,
          body: body?.body && typeof body.body === "object" ? body.body : {},
        }),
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
            `mx51 action failed (${response.status})`,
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
    console.error("POST /api/mx51/transaction/action error:", error);
    return NextResponse.json(
      { error: error.message || "Failed to submit mx51 action" },
      { status: 500 },
    );
  }
}
