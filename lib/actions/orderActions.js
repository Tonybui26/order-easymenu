"use server";

import { getServerSession } from "next-auth";
import { NextAuthOptions } from "@/lib/auth/nextAuthOptions";
import { createTokenFromSession } from "@/lib/auth/tokenUtils";
import { getMainAppUrl, readMainAppApiError } from "@/lib/api/mainAppServer";
import {
  OM_CLIENT,
  OM_PURPOSE,
  omPollHeaders,
} from "@/lib/api/omPollHeaders";

const MAIN_APP_URL_API =
  process.env.NODE_ENV === "development"
    ? "http://localhost:3000"
    : getMainAppUrl();

/** Upstream easymenu GET /api/orders — keep ≤ client ORDERS_FETCH_TIMEOUT_MS. */
const FETCH_ORDERS_UPSTREAM_TIMEOUT_MS = 10000;

/**
 * @param {{ client?: string, purpose?: string }} [pollMeta]
 */
export async function fetchOrdersAction(pollMeta = {}) {
  const session = await getServerSession(NextAuthOptions);

  if (!session) {
    throw new Error("Not authenticated");
  }

  // Create JWT token for API authentication (server-side only)
  const jwtToken = createTokenFromSession(session);

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    FETCH_ORDERS_UPSTREAM_TIMEOUT_MS,
  );

  try {
    // Add timestamp to prevent caching
    const timestamp = new Date().getTime();
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/orders?t=${timestamp}`,
      {
        method: "GET",
        headers: omPollHeaders(
          {
            client: pollMeta.client || OM_CLIENT.ORDER_TERMINAL,
            purpose: pollMeta.purpose || OM_PURPOSE.LIVE_ORDERS,
          },
          { Authorization: `Bearer ${jwtToken}` },
        ),
        cache: "no-store",
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      if (response.status === 401) {
        const body = await response.json().catch(() => ({}));
        // Return a structured result — do not throw. Next.js production
        // sanitizes Server Action Error messages, which hid SESSION_REVOKED
        // and left revoked devices stuck on "Connection lost".
        if (body?.code === "SESSION_REVOKED") {
          console.warn(
            "[fetchOrdersAction] SESSION_REVOKED",
            session?.user?.menuLink,
            session?.user?.sessionId,
          );
          return { ok: false, code: "SESSION_REVOKED" };
        }
      }
      throw new Error(`Error: ${response.status}`);
    }

    return await response.json();
  } catch (error) {
    if (error?.name === "AbortError") {
      console.error("Error fetching orders: upstream timed out");
      throw new Error("Orders fetch timed out");
    }
    console.error("Error fetching orders:", error);
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchCompletedOrdersAction(
  startDate = null,
  endDate = null,
  limit = null,
  options = {},
) {
  const session = await getServerSession(NextAuthOptions);
  if (!session) {
    throw new Error("Not authenticated");
  }

  const jwtToken = createTokenFromSession(session);
  const baseUrl = MAIN_APP_URL_API;
  const params = new URLSearchParams();

  // Send start date (UTC ISO string) for precise range filtering
  if (startDate) {
    params.append("startDate", startDate);
  }

  // Send end date (UTC ISO string) for precise range filtering
  if (endDate) {
    params.append("endDate", endDate);
  }

  if (limit != null && Number.isFinite(limit) && limit > 0) {
    params.append("limit", limit.toString());
  }
  if (options.includeUnpaid) {
    params.append("includeUnpaid", "true");
  }

  const purpose =
    options.purpose ||
    (options.includeUnpaid
      ? OM_PURPOSE.KDS_COMPLETED
      : OM_PURPOSE.COMPLETED_ORDERS);

  const response = await fetch(
    `${baseUrl}/api/orders/completed?${params.toString()}`,
    {
      method: "GET",
      headers: omPollHeaders(
        {
          client: options.client || OM_CLIENT.ORDER_TERMINAL,
          purpose,
        },
        { Authorization: `Bearer ${jwtToken}` },
      ),
    },
  );

  if (!response.ok) {
    const errorDetails = await response.json();
    throw new Error(`${errorDetails.message || response.statusText}`);
  }
  return await response.json();
}

export async function fetchGetMenuByOwnerEmailAction(ownerEmail) {
  const baseUrl = MAIN_APP_URL_API;
  const queryParams = new URLSearchParams({ ownerEmail }).toString();
  const res = await fetch(`${baseUrl}/api/menu/get-menu?${queryParams}`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const errorDetails = await res.json();
    if (res.status === 404) {
      return null;
    }
    throw new Error(`${errorDetails.message || res.statusText}`);
  }
  const { menu } = await res.json();
  return menu;
}

export async function updateOrderStatusAction(orderId, status, options = {}) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);

    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(`${baseUrl}/api/orders/${orderId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({
        status,
        cancelReason: options.cancelReason,
        requireCancelReason: options.requireCancelReason,
        ...(options.autoPrintClaim === true ? { autoPrintClaim: true } : {}),
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      if (
        response.status === 409 &&
        errorData?.code === "AUTO_PRINT_CLAIM_LOST"
      ) {
        const claimLostError = new Error(
          errorData.message ||
            errorData.error ||
            "Auto-print claim lost",
        );
        claimLostError.code = "AUTO_PRINT_CLAIM_LOST";
        claimLostError.order = errorData.order || null;
        claimLostError.autoPrintedAt = errorData.autoPrintedAt || null;
        claimLostError.status = errorData.status || null;
        throw claimLostError;
      }
      throw new Error(
        errorData.message || errorData.error || "Failed to update order",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating order:", error);
    throw error;
  }
}

export async function updateOrderItemKdsDoneAction(orderId, itemId, done) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(`${MAIN_APP_URL_API}/api/orders/${orderId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({
        kdsItem: { itemId, done: Boolean(done) },
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.message || errorData.error || "Failed to update kitchen item",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating kitchen item:", error);
    throw error;
  }
}

export async function recallKdsOrderAction(orderId, { scope, itemId } = {}) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(`${MAIN_APP_URL_API}/api/orders/${orderId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({
        kdsRecall: {
          scope,
          itemId: itemId ? String(itemId) : undefined,
        },
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(
        errorData.message || errorData.error || "Failed to recall kitchen ticket",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error recalling kitchen ticket:", error);
    throw error;
  }
}

export async function updateMenuConfigAction(menuConfig) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);

    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(
      `${baseUrl}/api/order-app/update-menu-config`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify(menuConfig),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.message || errorData.error || "Failed to update menu config",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating menu config:", error);
    throw error;
  }
}

export async function updatePosLayoutsAction(posLayouts) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/update-pos-layouts`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify({ posLayouts }),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      const message = await readMainAppApiError(response);
      throw new Error(message || "Failed to save the POS menu");
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating POS layouts:", error);
    throw error;
  }
}

export async function createPosProductAction(payload) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/create-pos-product`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify(payload || {}),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      const message = await readMainAppApiError(response);
      throw new Error(message || "Failed to create the product");
    }

    return await response.json();
  } catch (error) {
    console.error("Error creating POS product:", error);
    throw error;
  }
}

export async function updatePosProductAction(payload) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/update-pos-product`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify(payload || {}),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      const message = await readMainAppApiError(response);
      throw new Error(message || "Failed to update the product");
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating POS product:", error);
    throw error;
  }
}

export async function updateModifierOptionAvailabilityAction(
  sourceType,
  groupKey,
  optionId,
  available,
  restockTomorrow,
) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);

    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(
      `${baseUrl}/api/order-app/update-modifier-option-availability`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify({
          sourceType,
          groupKey,
          optionId,
          available,
          restockTomorrow,
        }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.message ||
          errorData.error ||
          "Failed to update option availability",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating modifier option availability:", error);
    throw error;
  }
}

export async function updateMenuItemSoldOutAction(
  menuItemId,
  soldOut,
  restockTomorrow,
) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);

    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(
      `${baseUrl}/api/order-app/update-menu-item-sold-out`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify({ menuItemId, soldOut, restockTomorrow }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.message ||
          errorData.error ||
          "Failed to update sold out status",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating menu item sold out:", error);
    throw error;
  }
}

export async function fetchSoldOutAvailabilityAction() {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/sold-out-availability`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        cache: "no-store",
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.message ||
          errorData.error ||
          "Failed to load sold out availability",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error loading sold out availability:", error);
    throw error;
  }
}

/**
 * Staff-only: POST to main app to send (or re-send) order receipt HTML to a chosen address.
 * Uses easymenu `sendOrderReceiptToCustomerManually` — does not use the Stripe webhook idempotency claim.
 */
export async function sendOrderReceiptEmailAction(orderId, customerEmail) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);

    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(
      `${baseUrl}/api/order-app/send-order-receipt-email`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify({ orderId, customerEmail }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.message ||
          errorData.error ||
          "Failed to send receipt email",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error sending order receipt email:", error);
    throw error;
  }
}

/** Staff-only: issue full or partial refund (same flow as admin backoffice). */
export async function refundOrderAction(refundData) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      return { success: false, error: "Not authenticated" };
    }

    const jwtToken = createTokenFromSession(session);
    const baseUrl = getMainAppUrl();
    const payload = {
      ...refundData,
      amount: Number(refundData.amount),
      originalAmount: Number(refundData.originalAmount),
    };

    const response = await fetch(`${baseUrl}/api/order-app/refund`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify(payload),
      cache: "no-store",
    });

    if (!response.ok) {
      const error = await readMainAppApiError(response);
      console.error("Refund API error:", response.status, error);
      return { success: false, error };
    }

    const result = await response.json();
    return {
      success: true,
      refund: result.refund ?? null,
      order: result.order ?? null,
    };
  } catch (error) {
    console.error("Error processing refund:", error);
    return {
      success: false,
      error:
        error.message ||
        "Could not reach the main app. Check MAIN_APP_URL / NEXT_PUBLIC_MAIN_APP_URL.",
    };
  }
}

/** Staff-only: send refund confirmation email to a customer. */
export async function sendRefundConfirmationEmailAction(orderId, customerEmail) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(
      `${baseUrl}/api/order-app/send-refund-confirmation`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify({ orderId, customerEmail }),
      },
    );

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.error ||
          errorData.message ||
          "Failed to send refund confirmation",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error sending refund confirmation email:", error);
    throw error;
  }
}

export async function updateOrderPaymentStatusAction(
  orderId,
  paymentStatus,
  paymentMethod,
) {
  const session = await getServerSession(NextAuthOptions);

  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);

    const baseUrl = MAIN_APP_URL_API;
    const requestBody = { orderId, paymentStatus };

    // Include payment method if provided
    if (paymentMethod) {
      requestBody.paymentMethod = paymentMethod;
    }

    const response = await fetch(`${baseUrl}/api/orders`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.message ||
          errorData.error ||
          "Failed to update payment status",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating payment status:", error);
    throw error;
  }
}

export async function markOrderPayLaterAction(
  orderId,
  payLaterAtCounterEnabled = false,
) {
  const session = await getServerSession(NextAuthOptions);

  try {
    if (!payLaterAtCounterEnabled) {
      throw new Error("Pay later at counter is not enabled for this store");
    }

    if (!session) {
      throw new Error("Not authenticated");
    }

    const jwtToken = createTokenFromSession(session);
    const baseUrl = MAIN_APP_URL_API;

    const response = await fetch(`${baseUrl}/api/orders`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({ orderId, isPayLater: true }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(
        errorData.message || errorData.error || "Failed to mark order pay later",
      );
    }

    return await response.json();
  } catch (error) {
    console.error("Error marking order pay later:", error);
    throw error;
  }
}

export async function deletePrinterAction(printerId) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);

    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(`${baseUrl}/api/printers?id=${printerId}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || "Failed to delete printer");
    }

    return await response.json();
  } catch (error) {
    console.error("Error deleting printer:", error);
    throw error;
  }
}

export async function addPrinterAction(printerData) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);
    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(`${baseUrl}/api/printers`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify(printerData),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || "Failed to create printer");
    }

    return await response.json();
  } catch (error) {
    console.error("Error creating printer:", error);
    throw error;
  }
}

export async function updatePrinterAction(printerId, printerData) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);
    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(`${baseUrl}/api/printers`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify({ id: printerId, ...printerData }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || "Failed to update printer");
    }

    return await response.json();
  } catch (error) {
    console.error("Error updating printer:", error);
    throw error;
  }
}

export async function createPrintJobsForOrderAction(
  order,
  menuLink,
  ownerEmail,
  storeId,
  printers = null,
) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);
    const baseUrl = MAIN_APP_URL_API;

    let applicablePrinters = printers;

    // If printers not provided, fetch them
    // if (!applicablePrinters) {
    //   const printersResponse = await fetch(`${baseUrl}/api/printers`, {
    //     method: "GET",
    //     headers: {
    //       "Content-Type": "application/json",
    //     },
    //   });

    //   if (!printersResponse.ok) {
    //     throw new Error("Failed to fetch printers");
    //   }

    //   const printersData = await printersResponse.json();
    //   const allPrinters = printersData.printers || [];

    //   if (allPrinters.length === 0) {
    //     console.log("No printers configured for this store");
    //     return { success: true, message: "No printers configured" };
    //   }

    //   // Determine order type
    //   const isTakeaway = order.table === "takeaway";
    //   const orderType = isTakeaway ? "takeaway" : "dinein";

    //   // Filter printers based on order type
    //   applicablePrinters = allPrinters.filter((printer) => {
    //     if (orderType === "takeaway") {
    //       return printer.forTakeaway === true;
    //     } else {
    //       return printer.forDineIn === true;
    //     }
    //   });
    // }

    if (applicablePrinters.length === 0) {
      console.log("No applicable printers found for this order type");
      return { success: true, message: "No applicable printers found" };
    }

    // Get printer IDs for the print job
    const printerIds = applicablePrinters.map((printer) => printer._id);

    // Create print job data
    const printJobData = {
      orderData: order,
      printerId: printerIds,
      menuLink: menuLink,
      ownerEmail: ownerEmail,
      storeId: storeId, // Add storeId to the print job data
    };

    // Create the print job
    const response = await fetch(`${baseUrl}/api/printers/print`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
      body: JSON.stringify(printJobData),
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || "Failed to create print job");
    }

    const result = await response.json();
    console.log("Print jobs created successfully:", result);
    return result;
  } catch (error) {
    console.error("Error creating print jobs for order:", error);
    // Don't throw error - we don't want to block order preparation if printing fails
    return { success: false, message: error.message };
  }
}

export async function fetchPrintersAction() {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);
    const baseUrl = MAIN_APP_URL_API;
    const response = await fetch(`${baseUrl}/api/printers`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
    });

    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.error || "Failed to fetch printers");
    }

    return await response.json();
  } catch (error) {
    console.error("Error fetching printers:", error);
    throw error;
  }
}
export async function checkPrinterAvailabilityAction(orderType) {
  const session = await getServerSession(NextAuthOptions);
  try {
    if (!session) {
      throw new Error("Not authenticated");
    }

    // Create JWT token for API authentication (server-side only)
    const jwtToken = createTokenFromSession(session);
    const baseUrl = MAIN_APP_URL_API;

    // Fetch all printers for this store
    const printersResponse = await fetch(`${baseUrl}/api/printers`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${jwtToken}`,
      },
    });

    if (!printersResponse.ok) {
      throw new Error("Failed to fetch printers");
    }

    const printersData = await printersResponse.json();
    const printers = printersData.printers || [];

    if (printers.length === 0) {
      return {
        available: false,
        count: 0,
        message: "No printers configured for this store",
      };
    }

    // Filter printers based on order type
    const applicablePrinters = printers.filter((printer) => {
      if (orderType === "takeaway") {
        return printer.forTakeaway === true;
      } else if (orderType === "dinein") {
        return printer.forDineIn === true;
      }
      return false;
    });

    if (applicablePrinters.length === 0) {
      return {
        available: false,
        count: 0,
        message: `No printers configured for ${orderType} orders`,
      };
    }

    return {
      available: true,
      count: applicablePrinters.length,
      message: `${applicablePrinters.length} printer(s) available for ${orderType} orders`,
      printers: applicablePrinters,
    };
  } catch (error) {
    console.error("Error checking printer availability:", error);
    return {
      available: false,
      count: 0,
      message: "Error checking printer availability",
    };
  }
}

export async function getJWTTokenAction() {
  const session = await getServerSession(NextAuthOptions);

  if (!session) {
    throw new Error("Not authenticated");
  }

  return createTokenFromSession(session);
}

/**
 * Fire-and-forget friendly: never throws. Persists a local print failure on easymenu.
 */
export async function logPrintErrorAction(payload) {
  const session = await getServerSession(NextAuthOptions);

  try {
    if (!session) {
      console.error("logPrintErrorAction: Not authenticated");
      return { success: false, message: "Not authenticated" };
    }

    const jwtToken = createTokenFromSession(session);
    const response = await fetch(
      `${MAIN_APP_URL_API}/api/order-app/print-error-log`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${jwtToken}`,
        },
        body: JSON.stringify(payload ?? {}),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      const errorText = await readMainAppApiError(response);
      console.error("logPrintErrorAction failed:", response.status, errorText);
      return { success: false, message: errorText || `Error: ${response.status}` };
    }

    return await response.json();
  } catch (error) {
    console.error("Error logging print error:", error);
    return { success: false, message: error.message || "Unknown error" };
  }
}
