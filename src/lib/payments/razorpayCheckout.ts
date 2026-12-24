/**
 * Razorpay Checkout in the browser — ONE loader for every payment screen (Wallet top-up, Photo Marketplace).
 * Not part of the iPhone app: every screen that imports this is replaced there (scripts/ios-no-payments.mjs).
 */

interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description: string;
  prefill?: { name?: string; email?: string };
  notes?: Record<string, string>;
}

type RazorpayCtor = new (o: Record<string, unknown>) => { open(): void };

let loading: Promise<void> | null = null;

/** Adds checkout.js once; later calls reuse it. */
export function loadRazorpay(): Promise<void> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve();
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { loading = null; reject(new Error("Failed to load Razorpay SDK")); };
      document.body.appendChild(s);
    });
  }
  return loading;
}

/** Opens Checkout. Resolves with Razorpay's answer when the buyer paid, or null when they closed it. */
export async function openRazorpay(o: RazorpayOptions): Promise<RazorpayResponse | null> {
  await loadRazorpay();
  const Ctor = (window as unknown as { Razorpay: RazorpayCtor }).Razorpay;
  return new Promise((resolve) => {
    let done = false;
    const rzp = new Ctor({
      ...o,
      handler: (resp: RazorpayResponse) => { done = true; resolve(resp); },
      modal: { ondismiss: () => { if (!done) resolve(null); } },
    });
    rzp.open();
  });
}
