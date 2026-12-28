"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useMenuContext } from "@/components/context/MenuContext";
import { subscribeCustomerDisplayCartPreview } from "@/lib/customerDisplay/customerDisplay";
import { getCfdIdleBackgroundImageUrl } from "@/lib/pos/posConfig";
import logoIcon from "../../public/images/logo.svg";

const IDLE_PAYLOAD = { mode: "idle", lines: [] };

/** Flip to `true` to preview the cart layout without live POS updates. */
const USE_SAMPLE_CART = false;

const SAMPLE_CART_PAYLOAD = {
  mode: "cart",
  lines: [
    {
      id: "sample-1",
      name: "Pad Thai",
      quantity: 2,
      unitPrice: 18.5,
      lineTotal: 37,
      options: ["Chicken", "No peanuts", "Extra lime"],
    },
    {
      id: "sample-2",
      name: "Green Curry",
      quantity: 1,
      unitPrice: 22,
      lineTotal: 22,
      options: ["Medium spice", "Jasmine rice"],
    },
    {
      id: "sample-3",
      name: "Mango Sticky Rice",
      quantity: 1,
      unitPrice: 12,
      lineTotal: 12,
      options: [],
    },
    {
      id: "sample-4",
      name: "Thai Iced Tea",
      quantity: 2,
      unitPrice: 5.5,
      lineTotal: 11,
      options: ["Less sugar"],
    },
  ],
  subtotal: 82,
  discountAmount: 5,
  total: 77,
};

function getTimeGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return "Good Morning ☀️";
  if (hour < 17) return "Good Afternoon ⛅️";
  return "Good Evening 🌙";
}

function formatMoney(amount) {
  return `$${Number(amount || 0).toFixed(2)}`;
}

function CustomerDisplayPoweredByFooter() {
  return (
    <footer className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-center justify-center bg-black/35 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="inline-flex items-center gap-2.5 text-left">
        <Image
          src={logoIcon}
          alt=""
          className="h-9 w-auto brightness-0 invert sm:h-10"
          priority
        />
        <div className="flex flex-col leading-tight">
          <span className="text-sm font-semibold text-white/60">
            Powered by
          </span>
          <span className="font-brand text-xl font-extrabold leading-[1.05] text-white sm:text-2xl sm:leading-[1.05]">
            Easy<span className="text-brand_accent">Menu</span>
          </span>
        </div>
      </div>
    </footer>
  );
}

/**
 * Customer-facing rear display page (loaded in Presentation WebView).
 * Receives cart snapshots from the main POS via CustomEvent / global hook.
 * Laptop testing uses a same-browser preview channel to a second tab.
 */
export default function CustomerDisplayPage() {
  const { menuConfig } = useMenuContext();
  const idleBackgroundUrl = getCfdIdleBackgroundImageUrl(menuConfig);
  const [payload, setPayload] = useState(
    USE_SAMPLE_CART ? SAMPLE_CART_PAYLOAD : IDLE_PAYLOAD,
  );
  // Empty until mount. The server (UTC on Vercel) and the terminal clock
  // disagree, and a server-rendered greeting becomes a hydration error.
  const [greeting, setGreeting] = useState("");

  useEffect(() => {
    if (USE_SAMPLE_CART) return undefined;

    function apply(next) {
      if (!next || typeof next !== "object") {
        setPayload(IDLE_PAYLOAD);
        return;
      }
      setPayload(next);
    }

    function onCartEvent(event) {
      apply(event?.detail);
    }

    window.addEventListener("customer-display-cart", onCartEvent);
    window.__onCustomerDisplayCart = apply;
    const unsubscribePreview = subscribeCustomerDisplayCartPreview(apply);

    return () => {
      window.removeEventListener("customer-display-cart", onCartEvent);
      if (window.__onCustomerDisplayCart === apply) {
        delete window.__onCustomerDisplayCart;
      }
      unsubscribePreview();
    };
  }, []);

  useEffect(() => {
    function refreshGreeting() {
      setGreeting(getTimeGreeting());
    }

    refreshGreeting();
    const intervalId = window.setInterval(refreshGreeting, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const isCart =
    payload?.mode === "cart" &&
    Array.isArray(payload.lines) &&
    payload.lines.length > 0;
  const lines = isCart ? payload.lines : [];
  const discountAmount = Number(payload?.discountAmount || 0);
  const total = Number(payload?.total ?? payload?.subtotal ?? 0);

  if (!isCart) {
    if (idleBackgroundUrl) {
      return (
        <main className="relative min-h-[100dvh] overflow-hidden bg-[#301C0F] text-white">
          <Image
            src={idleBackgroundUrl}
            alt=""
            fill
            priority
            sizes="100vw"
            className="object-cover"
          />
          <CustomerDisplayPoweredByFooter />
        </main>
      );
    }

    return (
      <main className="relative flex min-h-[100dvh] flex-col bg-[#301C0F] text-center text-white">
        <div className="flex flex-1 items-center justify-center px-8">
          <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
            {greeting || "\u00a0"}
          </h1>
        </div>
        <CustomerDisplayPoweredByFooter />
      </main>
    );
  }

  return (
    <main className="relative flex min-h-[100dvh] flex-col bg-white text-neutral-900">
      <header className="border-b border-neutral-200 px-6 py-4">
        <h1 className="text-2xl font-semibold tracking-tight">Your order</h1>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-4">
        <ul className="space-y-4">
          {lines.map((line) => (
            <li
              key={line.id || `${line.name}-${line.quantity}`}
              className="flex items-start justify-between gap-4"
            >
              <div className="min-w-0 flex-1">
                <p className="text-lg font-medium leading-snug">
                  <span className="tabular-nums text-neutral-500">
                    {line.quantity}×
                  </span>{" "}
                  {line.name}
                </p>
                {Array.isArray(line.options) && line.options.length > 0 ? (
                  <ul className="mt-1 space-y-0.5 pl-1 text-sm text-neutral-500">
                    {line.options.map((option) => (
                      <li key={`${line.id}-${option}`}>{option}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <p className="shrink-0 text-lg font-medium tabular-nums">
                {formatMoney(line.lineTotal)}
              </p>
            </li>
          ))}
        </ul>
      </div>

      <div className="shrink-0 border-t border-neutral-200 px-6 py-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))]">
        {discountAmount > 0 ? (
          <div className="mb-2 flex items-center justify-between text-base text-neutral-500">
            <span>Discount</span>
            <span className="tabular-nums">−{formatMoney(discountAmount)}</span>
          </div>
        ) : null}
        <div className="flex items-center justify-between">
          <span className="text-xl font-semibold">Total</span>
          <span className="text-3xl font-bold tabular-nums">
            {formatMoney(total)}
          </span>
        </div>
      </div>

      <CustomerDisplayPoweredByFooter />
    </main>
  );
}
