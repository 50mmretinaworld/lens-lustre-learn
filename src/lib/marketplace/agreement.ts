/**
 * Photo Marketplace — Seller Agreement text. ⚠ DRAFT: a lawyer must check it before the marketplace opens
 * (plan step 0). The version here must equal mp_settings.agreement_version (20261224_8000): mp_seller_apply()
 * refuses any other version, so a member can only ever accept the text this screen showed.
 * When the text changes: give it a new version here AND set the same version in Admin → Marketplace → Settings.
 */
export const AGREEMENT_VERSION = "2026-12-v1";
export const AGREEMENT_IS_DRAFT = true;

export const AGREEMENT_POINTS: readonly string[] = [
  "I took every photo I list, and I own its copyright, or I have written permission from the owner to sell licences for it.",
  "When a person can be recognised in a photo, I have their signed model release. When private property or artwork is the main subject, I have a property release where the law needs one.",
  "No photo I list copies someone else's work, breaks any law, or uses a trademark or logo without permission.",
  "50mm Retina World sells licences to use my photo. The copyright stays with me.",
  "For each sale, the payment fee (Razorpay on the website, Apple or Google in the apps) is taken first. 50mm Retina World keeps its commission, a percentage of the price shown to the buyer. I receive the rest in my 50mm Wallet. It stays pending for the hold period in the settings, then I can withdraw it under the Wallet's rules.",
  "A coupon is used only if I accept it. Its discount comes out of my share, not out of the commission.",
  "If a sale is refunded or the payment is reversed, my share of that sale is taken back.",
  "50mm Retina World may deduct any tax Indian law requires (for example TDS under section 194-O or GST TCS). I am responsible for my own taxes.",
  "If a photo is reported as stolen or unlawful, 50mm Retina World may remove it, hold the money from its sales, and suspend my seller account while it checks.",
  "I will help 50mm Retina World act under the Copyright Act, 1957 against anyone who uses my photos without a licence or removes the watermark or licence details.",
  "50mm Retina World may change this agreement. I will be asked to accept the new version before I can sell again.",
];
