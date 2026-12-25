/**
 * Which lane is this function running on? (Photo Marketplace hardening, 25 Dec)
 *
 * Money rules that differ by lane:
 *   · staging must never take real money  → only a Razorpay TEST key (rzp_test_) is used there;
 *   · production must never record a fake sale → only a LIVE key (rzp_live_) is used there;
 *   · production refuses App Store sandbox / TestFlight and Google Play licence-tester purchases.
 * The lane is read from the function's own SUPABASE_URL, never from a request.
 */
const STAGING_REF = "fpszggreishhuvdpkmdr"; // isolation-allow: this file must NAME the staging ref to tell the lanes apart (test key only there); any other lane gets the strict live-money rules

export function isStagingLane(url: string = Deno.env.get("SUPABASE_URL") ?? ""): boolean {
  return url.includes(STAGING_REF);
}

/** True when the Razorpay key matches the lane (test key on staging, live key everywhere else). */
export function razorpayKeyFitsLane(keyId: string, staging: boolean = isStagingLane()): boolean {
  return staging ? keyId.startsWith("rzp_test_") : keyId.startsWith("rzp_live_");
}
