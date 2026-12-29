import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { fadeUp } from "@/lib/motionVariants";
import { useNavigate } from "react-router-dom";
import { Wallet as WalletIcon, Plus, ArrowDownLeft, ArrowUpRight, Download, CreditCard, Loader2, Banknote, IndianRupee, AlertTriangle, Clock, ExternalLink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip, PageHeader, Panel } from "@/components/ui/page-kit";
import { fieldInputCls } from "@/components/settings/SettingsSection";
import { useAuth } from "@/hooks/core/useAuth";
import { useWallet, WalletTransaction } from "@/hooks/wallet/useWallet";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import { useWalletPageData } from "@/hooks/wallet/useWalletPageData";
import { useWalletDeposits } from "@/hooks/wallet/useWalletDeposits";
import { useWalletWithdrawals } from "@/hooks/wallet/useWalletWithdrawals";
import { toast } from "@/hooks/core/use-toast";
import { motion } from "framer-motion";
import jsPDF from "jspdf";
import { supabase } from "@/integrations/supabase/client";
import { formatINR, formatUSD, formatUSDFixed, formatINRFixed, formatINRShort } from "@/lib/currencyFormat";
import { queryKeys } from "@/lib/queryKeys";
import { fireConversion } from "@/lib/adConversionContext";
import { mySales } from "@/lib/marketplace/orders";
import { myPhotos, previewUrl } from "@/lib/marketplace/photos";
import { saleState, salesNotInWallet } from "@/lib/marketplace/ledger";
import { OnTheWay, SaleLine } from "@/components/wallet/PhotoSales";
import RewardedAdEntry from "@/components/ads/RewardedAdEntry";
import { useT } from "@/i18n/I18nContext";
import { saveBlob } from "@/lib/saveFile";


const txnTypeLabel: Record<string, string> = {
  deposit: "Deposit",
  competition_fee: "Competition Fee",
  course_purchase: "Course Purchase",
  prize_winning: "Prize Winnings",
  refund: "Refund",
  withdrawal: "Withdrawal",
  referral_earning: "Referral Reward",
  referral_bonus: "Referral Welcome Bonus",
  honorarium: "Judging Honorarium",
  gift: "Gift from Admin",
  gift_expiry: "Gift Expired",
  vote_reward: "Vote Reward",
  promo_credit: "Promo Credit",
  marketplace_sale: "Marketplace Sale",
  marketplace_refund: "Marketplace Refund",
};

const txnIcon = (type: string) => {
  const credit = ["deposit", "prize_winning", "refund", "referral_earning", "referral_bonus", "honorarium", "gift", "promo_credit", "vote_reward", "marketplace_sale"];
  return credit.includes(type) ? (
    <ArrowDownLeft className="h-4 w-4 text-primary" />
  ) : (
    <ArrowUpRight className="h-4 w-4 text-destructive" />
  );
};

const Wallet = () => {
  const { user, loading: authLoading } = useAuth();
  const { isAdmin } = useIsAdmin();
  const navigate = useNavigate();
  const { balance, transactions, exchangeRate, loading, toINR, refresh } = useWallet();
  const t = useT();
  const tr = t; // alias — the transaction list below shadows `t` as its map variable
  const { data: walletPageData } = useWalletPageData(user?.id);
  // photo sales still held: the database writes their wallet line only when the hold ends
  const { data: mySalesData, isError: salesFailed, refetch: readSales } = useQuery({ queryKey: queryKeys.walletPhotoSales(user?.id ?? ""), queryFn: async () => {
    const sales = await mySales();
    // the pictures are extra: a sale shows without one too
    const photos = salesNotInWallet(sales).length ? await myPhotos().catch(() => []) : [];
    return { sales, pictures: Object.fromEntries(photos.map((p) => [p.id, previewUrl(p.preview_key)])) as Record<string, string | null> };
  }, enabled: !!user?.id });
  const waitingSales = salesNotInWallet(mySalesData?.sales ?? []);
  const history = [...transactions.map((txn) => ({ at: txn.created_at, txn, sale: null })), ...waitingSales.map((sale) => ({ at: sale.paid_at, txn: null, sale }))]
    .sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  const { submitDeposit, isSubmitting: depositSubmitting } = useWalletDeposits();
  const { submitWithdrawal, isSubmitting: withdrawalSubmitting } = useWalletWithdrawals();

  const expiringBalance = walletPageData?.expiringBalance || { amount: 0, soonest: null, count: 0 };
  const paymentGateways = walletPageData?.paymentGateways as any;
  const [savedBankDetails, setSavedBankDetails] = useState<any>(null);
  const pendingWithdrawals = walletPageData?.pendingWithdrawals || [];

  // Sync saved bank details from query
  useEffect(() => {
    if (walletPageData?.savedBankDetails) {
      setSavedBankDetails(walletPageData.savedBankDetails);
    }
  }, [walletPageData?.savedBankDetails]);

  const [showAddMoney, setShowAddMoney] = useState(false);
  const [addAmount, setAddAmount] = useState("");
  const [addCurrency, setAddCurrency] = useState<"usd" | "inr">("usd");
  
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawCurrency, setWithdrawCurrency] = useState<"usd" | "inr">("usd");
  const [currencyDisplay, setCurrencyDisplay] = useState<"usd" | "inr">("usd");
  const [ledgerYears, setLedgerYears] = useState(1);
  const [upiStep, setUpiStep] = useState<"idle" | "details" | "submitting">("idle");
  const [upiTxnRef, setUpiTxnRef] = useState("");
  const [bankStep, setBankStep] = useState<"idle" | "details" | "submitting">("idle");
  const [bankTxnRef, setBankTxnRef] = useState("");
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false);
  const [wBankName, setWBankName] = useState("");
  const [wAccountName, setWAccountName] = useState("");
  const [wAccountNumber, setWAccountNumber] = useState("");
  const [wIfsc, setWIfsc] = useState("");
  const [gatewayLoading, setGatewayLoading] = useState<string | null>(null);
  const [returnBanner, setReturnBanner] = useState<
    | { kind: "success"; gateway: string; amount?: number }
    | { kind: "cancelled"; gateway: string }
    | { kind: "error"; gateway: string; message: string }
    | { kind: "processing"; gateway: string }
    | null
  >(null);

  useEffect(() => {
    if (!authLoading && !user) navigate("/login");
  }, [user, authLoading, navigate]);

  // Handle gateway return (PayPal capture, Stripe success/cancel)
  useEffect(() => {
    if (!user) return;
    const params = new URLSearchParams(window.location.search);
    const payment = params.get("payment");
    const paypalToken = params.get("token"); // PayPal returns ?token=<order_id>&PayerID=...
    const payerId = params.get("PayerID");

    const cleanUrl = () => {
      const url = new URL(window.location.href);
      ["payment", "token", "PayerID"].forEach((k) => url.searchParams.delete(k));
      window.history.replaceState({}, "", url.pathname + (url.search ? "?" + url.searchParams.toString() : ""));
    };

    // PayPal return — capture the order
    if (paypalToken && payerId) {
      setReturnBanner({ kind: "processing", gateway: "PayPal" });
      (async () => {
        try {
          const { data, error } = await supabase.functions.invoke("paypal-capture-order", {
            body: { order_id: paypalToken },
          });
          if (error || data?.error) {
            setReturnBanner({ kind: "error", gateway: "PayPal", message: data?.error || error?.message || "Capture failed" });
          } else {
            setReturnBanner({ kind: "success", gateway: "PayPal", amount: data?.amount });
            fireConversion("payment_success", { gateway: "paypal", amount: data?.amount });
            await refresh();
          }
        } catch (err: any) {
          setReturnBanner({ kind: "error", gateway: "PayPal", message: err.message || "Capture failed" });
        } finally {
          cleanUrl();
        }
      })();
      return;
    }

    // Stripe (and PayPal cancel) return banner
    if (payment === "success") {
      setReturnBanner({ kind: "success", gateway: "Stripe" });
      fireConversion("payment_success", { gateway: "stripe" });
      refresh();
      cleanUrl();
    } else if (payment === "cancelled") {
      setReturnBanner({ kind: "cancelled", gateway: "Payment" });
      cleanUrl();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  if (authLoading || loading) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-xs text-muted-foreground animate-pulse">{t("common.loading")}</div>
      </main>
    );
  }

  if (!user) { navigate("/login"); return null; }

  const formatCurrency = (amount: number) => {
    if (currencyDisplay === "inr") {
      return formatINR(toINR(amount));
    }
    return formatUSD(amount);
  };

  // Check which gateways are enabled
  const hasAnyGateway = paymentGateways && (
    paymentGateways.stripe?.enabled ||
    paymentGateways.paypal?.enabled ||
    paymentGateways.razorpay?.enabled ||
    paymentGateways.upi?.enabled ||
    paymentGateways.bank?.enabled
  );

  // Convert entered amount to USD regardless of input currency
  const getAmountInUSD = (raw?: string): number => {
    const val = parseFloat(raw || addAmount);
    if (!val || val <= 0) return 0;
    return addCurrency === "inr" ? val / exchangeRate.rate : val;
  };

  const handleGatewayPayment = async (gateway: string) => {
    const amtUSD = getAmountInUSD();
    if (!amtUSD || amtUSD <= 0) {
      toast({ title: t("wal.enterValidAmount"), variant: "destructive" });
      return;
    }
    if (gateway === "UPI") {
      setUpiStep("details");
      return;
    }
    if (gateway === "Bank Transfer") {
      setBankStep("details");
      return;
    }

    const gatewayKey = gateway.toLowerCase() as "stripe" | "razorpay" | "paypal";
    setGatewayLoading(gateway);

    try {
      const { data, error } = await supabase.functions.invoke("create-payment-session", {
        body: { amount: amtUSD, currency: "usd", gateway: gatewayKey },
      });

      if (error || data?.error) {
        toast({ title: t("wal.paymentFailedTitle"), description: data?.error || error?.message || t("wal.noSession"), variant: "destructive" });
        setGatewayLoading(null);
        return;
      }

      if (gatewayKey === "stripe" && data?.url) {
        // Conversion tracked on return via useGlobalConversionTracker
        window.location.href = data.url;
        return;
      }

      if (gatewayKey === "razorpay" && data?.order_id) {
        // Load Razorpay script dynamically
        if (!(window as any).Razorpay) {
          const script = document.createElement("script");
          script.src = "https://checkout.razorpay.com/v1/checkout.js";
          script.async = true;
          await new Promise<void>((resolve, reject) => {
            script.onload = () => resolve();
            script.onerror = () => reject(new Error("Failed to load Razorpay SDK"));
            document.body.appendChild(script);
          });
        }
        const rzp = new (window as any).Razorpay({
          key: data.key_id,
          amount: data.amount,
          currency: data.currency,
          order_id: data.order_id,
          name: "50mm Retina World",
          description: "Wallet Top-up",
          handler: async (resp: any) => {
            setReturnBanner({ kind: "processing", gateway: "Razorpay" });
            try {
              const { data: vData, error: vErr } = await supabase.functions.invoke("razorpay-verify-payment", {
                body: {
                  razorpay_order_id: resp.razorpay_order_id,
                  razorpay_payment_id: resp.razorpay_payment_id,
                  razorpay_signature: resp.razorpay_signature,
                },
              });
              if (vErr || vData?.error) {
                setReturnBanner({ kind: "error", gateway: "Razorpay", message: vData?.error || vErr?.message || "Verification failed" });
                return;
              }
              setReturnBanner({ kind: "success", gateway: "Razorpay", amount: vData?.amount });
              fireConversion("payment_success", { gateway: "razorpay", amount: vData?.amount });
              await refresh();
            } catch (e: any) {
              setReturnBanner({ kind: "error", gateway: "Razorpay", message: e.message || "Verification failed" });
            } finally {
              setShowAddMoney(false);
              setAddAmount("");
            }
          },
          modal: {
            ondismiss: () => setGatewayLoading(null),
          },
        });
        rzp.open();
        setGatewayLoading(null);
        return;
      }

      if (gatewayKey === "paypal" && data?.url) {
        // Conversion tracked on return via useGlobalConversionTracker
        window.location.href = data.url;
        return;
      }

      toast({ title: t("wal.unexpectedResponse"), variant: "destructive" });
    } catch (err: any) {
      toast({ title: t("wal.paymentError"), description: err.message || t("common.somethingWrong"), variant: "destructive" });
    }
    setGatewayLoading(null);
  };

  const handleUpiConfirm = async () => {
    const amt = getAmountInUSD();
    if (!amt || amt <= 0) {
      toast({ title: t("wal.enterValidAmount"), variant: "destructive" });
      return;
    }
    if (!upiTxnRef.trim()) {
      toast({ title: t("wal.enterUpiRef"), variant: "destructive" });
      return;
    }
    setUpiStep("submitting");
    try {
      await submitDeposit({
        amountUSD: amt,
        gateway: "upi",
        reference: upiTxnRef.trim(),
        metadata: {
          upi_reference: upiTxnRef.trim(),
          upi_id: paymentGateways?.upi?.upi_id || "",
          amount_inr: toINR(amt),
        },
      });
      setUpiStep("idle");
      setUpiTxnRef("");
      setAddAmount("");
      setShowAddMoney(false);
      await refresh();
    } catch {
      setUpiStep("details");
    }
  };

  const handleBankConfirm = async () => {
    const amt = getAmountInUSD();
    if (!amt || amt <= 0) {
      toast({ title: t("wal.enterValidAmount"), variant: "destructive" });
      return;
    }
    if (!bankTxnRef.trim()) {
      toast({ title: t("wal.enterBankRef"), variant: "destructive" });
      return;
    }
    setBankStep("submitting");
    try {
      await submitDeposit({
        amountUSD: amt,
        gateway: "bank_transfer",
        reference: bankTxnRef.trim(),
        metadata: {
          bank_reference: bankTxnRef.trim(),
          bank_name: paymentGateways?.bank?.bank_name || "",
          amount_inr: toINR(amt),
        },
      });
      setBankStep("idle");
      setBankTxnRef("");
      setAddAmount("");
      setShowAddMoney(false);
      await refresh();
    } catch {
      setBankStep("details");
    }
  };

  const getWithdrawAmountUSD = (): number => {
    const val = parseFloat(withdrawAmount);
    if (!val || val <= 0) return 0;
    return withdrawCurrency === "inr" ? val / exchangeRate.rate : val;
  };

  const handleWithdraw = async () => {
    const amt = getWithdrawAmountUSD();
    if (!amt || amt < 1) {
      toast({ title: `${t("wal.minWithdrawal")} ${formatUSD(1)}`, variant: "destructive" });
      return;
    }
    if (amt > balance) {
      toast({ title: t("wal.insufficientBalance"), description: `${t("wal.yourBalanceIs")} ${formatUSDFixed(balance)}`, variant: "destructive" });
      return;
    }
    const bankInfo = savedBankDetails?.bank_account_number?.trim()
      ? {
          bank_name: savedBankDetails.bank_name,
          account_name: savedBankDetails.bank_account_name,
          account_number: savedBankDetails.bank_account_number,
          ifsc: savedBankDetails.bank_ifsc,
        }
      : {
          bank_name: wBankName.trim(),
          account_name: wAccountName.trim(),
          account_number: wAccountNumber.trim(),
          ifsc: wIfsc.trim(),
        };
    if (!bankInfo.account_number) {
      toast({ title: t("wal.enterAccountNumber"), variant: "destructive" });
      return;
    }
    if (!bankInfo.account_name) {
      toast({ title: t("wal.enterAccountHolder"), variant: "destructive" });
      return;
    }
    if (pendingWithdrawals.length > 0) {
      toast({ title: t("wal.alreadyPending"), description: t("wal.waitForAdmin"), variant: "destructive" });
      return;
    }
    setWithdrawSubmitting(true);
    try {
      const needsSave = !savedBankDetails?.bank_account_number?.trim() && !!bankInfo.account_number;
      await submitWithdrawal({
        amountUSD: amt,
        bankInfo,
        saveBankDetails: needsSave,
      });
      if (needsSave) {
        setSavedBankDetails({
          bank_name: bankInfo.bank_name,
          bank_account_name: bankInfo.account_name,
          bank_account_number: bankInfo.account_number,
          bank_ifsc: bankInfo.ifsc,
        });
      }
      setShowWithdraw(false);
      setWithdrawAmount("");
      await refresh();
    } catch {
      // error handled by hook
    }
    setWithdrawSubmitting(false);
  };

  const generateLedgerPDF = async () => {
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - ledgerYears);
    const filtered = history.filter(h => new Date(h.at) >= cutoff);

    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text("Wallet Transaction Ledger", 14, 22);
    doc.setFontSize(10);
    doc.text(`Generated: ${new Date().toLocaleDateString()}`, 14, 30);
    doc.text(`Period: Last ${ledgerYears} year(s) | ${filtered.length} transactions`, 14, 36);
    doc.text(`Exchange Rate: 1 USD = ${formatINRFixed(exchangeRate.rate)}`, 14, 42);

    let y = 52;
    doc.setFontSize(8);
    doc.text("Date", 14, y);
    doc.text("Type", 50, y);
    doc.text("USD", 110, y);
    doc.text("INR", 140, y);
    doc.text("Balance (USD)", 165, y);
    y += 2;
    doc.line(14, y, 196, y);
    y += 6;

    for (const { txn: t, sale } of filtered) {
      if (y > 280) { doc.addPage(); y = 20; }
      if (sale) {
        const part = sale.photographer_minor / 100;
        doc.text(new Date(sale.paid_at).toLocaleDateString(), 14, y);
        doc.text(`Marketplace Sale ${sale.licence_no}`, 50, y);
        if (sale.currency === "usd") doc.text(formatUSDFixed(part), 110, y);
        else doc.text(formatINRFixed(part), 140, y);
        doc.text(saleState(sale).kind === "back" ? "Given back" : "Held", 165, y);
        y += 6;
        continue;
      }
      const date = new Date(t.created_at).toLocaleDateString();
      doc.text(date, 14, y);
      doc.text(txnTypeLabel[t.type] || t.type, 50, y);
      doc.text(formatUSDFixed(Number(t.amount)), 110, y);
      doc.text(formatINRFixed(Number(t.amount) * exchangeRate.rate), 140, y);
      doc.text(formatUSDFixed(Number(t.balance_after)), 165, y);
      y += 6;
    }

    // NOT doc.save() — see saveFile.ts. jsPDF's save() clicks an <a download>,
    // which an Android WebView drops on the floor with no error at all.
    if (await saveBlob(doc.output("blob"), `wallet-ledger-${ledgerYears}yr.pdf`)) toast({ title: t("wal.ledgerDownloaded") });
  };

  const statusTag = "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]";
  // A payment-method choice: the shared Button, drawn as a tall left-aligned option.
  const optionCls = "h-auto w-full justify-start gap-3 whitespace-normal px-4 py-3 text-left";

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="container mx-auto max-w-3xl space-y-4 px-3 py-4 md:px-4 md:py-8">
        <PageHeader
          back={{ to: "/dashboard", label: "Your account" }}
          title={t("wal.walletWord")}
          subtitle="Your balance, adding money, withdrawals and every transaction."
        />

        {/* Rewarded ad — opt-in earn (self-hides until an admin sets amount + creative) */}
        <RewardedAdEntry onCredited={refresh} />

        {/* Payment return banner */}
        {returnBanner && (
          <motion.div
            initial={{ opacity: 1, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className={
              "flex flex-col gap-3 rounded-xl border p-4 md:flex-row md:items-center md:justify-between " +
              (returnBanner.kind === "success"
                ? "border-primary/40 bg-primary/5"
                : returnBanner.kind === "processing"
                ? "border-border bg-muted/30"
                : returnBanner.kind === "cancelled"
                ? "border-yellow-500/40 bg-yellow-500/5"
                : "border-destructive/40 bg-destructive/5")
            }
          >
            <div className="flex items-start gap-3">
              {returnBanner.kind === "processing" ? (
                <Loader2 className="h-5 w-5 text-muted-foreground animate-spin shrink-0 mt-0.5" />
              ) : returnBanner.kind === "success" ? (
                <ArrowDownLeft className="h-5 w-5 text-primary shrink-0 mt-0.5" />
              ) : returnBanner.kind === "cancelled" ? (
                <Clock className="h-5 w-5 text-yellow-500 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
              )}
              <div>
                <p className="text-sm font-medium">
                  {returnBanner.kind === "success"
                    ? `${returnBanner.gateway} — ${t("wal.paymentReceived")}`
                    : returnBanner.kind === "processing"
                    ? `${returnBanner.gateway} — ${t("wal.confirmingPayment")}`
                    : returnBanner.kind === "cancelled"
                    ? `${returnBanner.gateway} — ${t("wal.paymentCancelled")}`
                    : `${returnBanner.gateway} — ${t("wal.paymentFailed")}`}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {returnBanner.kind === "success"
                    ? `${t("wal.credited")}${returnBanner.amount ? ` · ${formatUSDFixed(returnBanner.amount)}` : ""}`
                    : returnBanner.kind === "processing"
                    ? t("wal.dontClose")
                    : returnBanner.kind === "cancelled"
                    ? t("wal.noCharge")
                    : returnBanner.message}
                </p>
              </div>
            </div>
            {returnBanner.kind !== "processing" && (
              <div className="flex gap-2 shrink-0">
                <Button type="button" variant="outline" size="sm" onClick={() => setReturnBanner(null)}>
                  {t("wallet.dismiss")}
                </Button>
                <Button type="button" size="sm" onClick={() => navigate("/")}>
                  {t("wal.returnHome")}
                </Button>
              </div>
            )}
          </motion.div>
        )}

        {/* Balance card: the number, then the actions */}
        <motion.div initial="hidden" animate="visible" variants={fadeUp} custom={0}>
          <Panel divided>
            <div className="px-4 py-4 md:px-5">
              <p className="text-sm text-muted-foreground">{t("wallet.availableBalance")}</p>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-3xl font-semibold tabular-nums md:text-4xl">
                  {formatUSDFixed(Number(balance))}
                </span>
                <span className="text-sm text-muted-foreground">
                  ≈ {formatINR(toINR(balance))}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                1 USD ≈ {formatINRFixed(exchangeRate.rate)}
              </p>
              <OnTheWay sales={waitingSales} />
              {expiringBalance.amount > 0 && (
                <div className="mt-3 flex items-start gap-2 rounded-md border border-yellow-500/40 bg-yellow-500/5 px-3 py-2">
                  <AlertTriangle className="h-4 w-4 text-yellow-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-medium text-yellow-700 dark:text-yellow-400">
                      {formatUSDFixed(expiringBalance.amount)} {t("wal.expiringSoon")}
                    </p>
                    <p className="text-xs text-yellow-700/80 dark:text-yellow-500/80">
                      {expiringBalance.count} {t("wal.giftCreditsExpiry")}
                      {expiringBalance.soonest && (
                        <> · {t("wal.next")} {new Date(expiringBalance.soonest).toLocaleDateString()}</>
                      )}
                    </p>
                  </div>
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="button" onClick={() => setShowAddMoney(true)}>
                  <Plus /> {t("wallet.addMoney")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setShowWithdraw(true)}>
                  <Banknote /> {t("wallet.withdraw")}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setCurrencyDisplay(c => c === "usd" ? "inr" : "usd")}>
                  {currencyDisplay === "usd" ? <IndianRupee /> : <CreditCard />}
                  {currencyDisplay === "usd" ? t("wal.showInr") : t("wal.showUsd")}
                </Button>
              </div>
            </div>
            <p className="px-4 py-2 text-center text-xs text-muted-foreground md:px-5">
              {t("wal.poweredBy")} <span className="text-primary">Payeliana</span>
            </p>
          </Panel>
        </motion.div>

        {/* Add Money Form */}
        {showAddMoney && (
          <motion.div initial={{ opacity: 1, y: -10 }} animate={{ opacity: 1, y: 0 }}>
            <Panel className="space-y-4 px-4 py-4 md:px-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold">{t("wallet.addMoney")}</h2>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => setShowAddMoney(false)} aria-label="Close">
                  <X />
                </Button>
              </div>
              {/* Currency Toggle */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{t("wal.enterAmountIn")}</span>
                <Chip on={addCurrency === "usd"} onClick={() => { setAddCurrency("usd"); setAddAmount(""); }}>$ USD</Chip>
                <Chip on={addCurrency === "inr"} onClick={() => { setAddCurrency("inr"); setAddAmount(""); }}>₹ INR</Chip>
              </div>

              {/* Quick Amount Buttons */}
              <div className="flex flex-wrap gap-2">
                {addCurrency === "usd"
                  ? [10, 25, 50, 100].map(amt => (
                      <Chip key={amt} on={addAmount === String(amt)} onClick={() => setAddAmount(String(amt))}>
                        {formatUSDFixed(amt, 0)}
                      </Chip>
                    ))
                  : [500, 1000, 2500, 5000].map(amt => (
                      <Chip key={amt} on={addAmount === String(amt)} onClick={() => setAddAmount(String(amt))}>
                        {formatINRShort(amt)}
                      </Chip>
                    ))
                }
              </div>
              <input
                type="number" min="1" step="0.01"
                placeholder={addCurrency === "usd" ? `${t("wal.customAmount")} ($)` : `${t("wal.customAmount")} (₹)`}
                value={addAmount} onChange={e => setAddAmount(e.target.value)}
                className={fieldInputCls}
              />
              {addAmount && parseFloat(addAmount) > 0 && (
                <p className="text-xs text-muted-foreground">
                  {addCurrency === "usd"
                    ? <>≈ {formatINR(toINR(parseFloat(addAmount)))}</>
                    : <>≈ {formatUSD(parseFloat(addAmount) / exchangeRate.rate)}</>
                  }
                </p>
              )}
              {/* Payment Methods */}
              {!hasAnyGateway ? (
                <div className="rounded-md bg-muted/40 p-4 text-center">
                  <AlertTriangle className="h-5 w-5 text-muted-foreground/60 mx-auto mb-2" />
                  <p className="text-sm text-muted-foreground">
                    {t("wal.noGateways")}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium">
                    {t("wallet.choosePayment")}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {paymentGateways?.stripe?.enabled && (
                      <Button type="button" variant="outline" className={optionCls} onClick={() => handleGatewayPayment("Stripe")} disabled={gatewayLoading === "Stripe"}>
                        {gatewayLoading === "Stripe" ? <Loader2 className="text-primary animate-spin" /> : <CreditCard className="text-primary" />}
                        <span>
                          <span className="block text-sm">Stripe</span>
                          <span className="block text-xs font-normal text-muted-foreground">Cards, Apple Pay, Google Pay</span>
                        </span>
                      </Button>
                    )}
                    {paymentGateways?.paypal?.enabled && (
                      <Button type="button" variant="outline" className={optionCls} onClick={() => handleGatewayPayment("PayPal")} disabled={gatewayLoading === "PayPal"}>
                        {gatewayLoading === "PayPal" ? <Loader2 className="text-primary animate-spin" /> : <ExternalLink className="text-primary" />}
                        <span>
                          <span className="block text-sm">PayPal</span>
                          <span className="block text-xs font-normal text-muted-foreground">PayPal Checkout</span>
                        </span>
                      </Button>
                    )}
                    {paymentGateways?.razorpay?.enabled && (
                      <Button type="button" variant="outline" className={optionCls} onClick={() => handleGatewayPayment("Razorpay")} disabled={gatewayLoading === "Razorpay"}>
                        {gatewayLoading === "Razorpay" ? <Loader2 className="text-primary animate-spin" /> : <IndianRupee className="text-primary" />}
                        <span>
                          <span className="block text-sm">Razorpay</span>
                          <span className="block text-xs font-normal text-muted-foreground">UPI, Cards, NetBanking</span>
                        </span>
                      </Button>
                    )}
                    {paymentGateways?.upi?.enabled && upiStep === "idle" && (
                      <Button type="button" variant="outline" className={optionCls} onClick={() => handleGatewayPayment("UPI")}>
                        <Banknote className="text-primary" />
                        <span>
                          <span className="block text-sm">UPI</span>
                          <span className="block text-xs font-normal text-muted-foreground">
                            {paymentGateways.upi.upi_id || t("wal.directUpi")}
                          </span>
                        </span>
                      </Button>
                    )}
                    {paymentGateways?.upi?.enabled && upiStep !== "idle" && (
                      <div className="sm:col-span-2 space-y-4 rounded-xl border border-primary/40 p-4">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-primary">{t("wal.payViaUpi")}</span>
                          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setUpiStep("idle"); setUpiTxnRef(""); }} aria-label="Close">
                            <X />
                          </Button>
                        </div>
                        <div className="space-y-1 rounded-md bg-muted/40 p-4">
                          <p className="text-xs text-muted-foreground">{t("wal.sendToUpi")}</p>
                          <p className="text-lg font-medium text-foreground">
                            {paymentGateways.upi.upi_id || "—"}
                          </p>
                          <p className="text-sm text-primary font-medium">
                            {t("wal.amount")} {formatINR(toINR(getAmountInUSD()))} ({formatUSDFixed(getAmountInUSD())})
                          </p>
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs text-muted-foreground block" htmlFor="wallet-upi-ref">
                            {t("wal.upiRefLabel")}
                          </label>
                          <input
                            id="wallet-upi-ref"
                            type="text"
                            value={upiTxnRef}
                            onChange={e => setUpiTxnRef(e.target.value)}
                            placeholder="e.g. 412345678901"
                            maxLength={50}
                            className={fieldInputCls}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t("wal.upiInstructions")}
                        </p>
                        <Button type="button" onClick={handleUpiConfirm} disabled={upiStep === "submitting" || depositSubmitting || !upiTxnRef.trim()}>
                          {upiStep === "submitting" ? <Loader2 className="animate-spin" /> : <Banknote />}
                          {t("wal.confirmPayment")}
                        </Button>
                      </div>
                    )}
                    {paymentGateways?.bank?.enabled && bankStep === "idle" && (
                      <Button type="button" variant="outline" className={`${optionCls} sm:col-span-2`} onClick={() => handleGatewayPayment("Bank Transfer")}>
                        <Banknote className="text-primary" />
                        <span>
                          <span className="block text-sm">Bank Transfer</span>
                          <span className="block text-xs font-normal text-muted-foreground">
                            {paymentGateways.bank.bank_name ? `${paymentGateways.bank.bank_name} — NEFT/IMPS` : t("wal.manualBank")}
                          </span>
                        </span>
                      </Button>
                    )}
                    {paymentGateways?.bank?.enabled && bankStep !== "idle" && (
                      <div className="sm:col-span-2 space-y-4 rounded-xl border border-primary/40 p-4">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-primary">{t("wal.payViaBank")}</span>
                          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setBankStep("idle"); setBankTxnRef(""); }} aria-label="Close">
                            <X />
                          </Button>
                        </div>
                        <div className="space-y-1 rounded-md bg-muted/40 p-4">
                          <p className="text-xs text-muted-foreground">{t("wal.transferToBank")}</p>
                          {paymentGateways.bank.bank_name && (
                            <p className="text-sm text-foreground">
                              <strong>Bank:</strong> {paymentGateways.bank.bank_name}
                            </p>
                          )}
                          {paymentGateways.bank.account_number && (
                            <p className="text-sm text-foreground">
                              <strong>Account:</strong> {paymentGateways.bank.account_number}
                            </p>
                          )}
                          {paymentGateways.bank.ifsc && (
                            <p className="text-sm text-foreground">
                              <strong>IFSC:</strong> {paymentGateways.bank.ifsc}
                            </p>
                          )}
                          {paymentGateways.bank.account_name && (
                            <p className="text-sm text-foreground">
                              <strong>Name:</strong> {paymentGateways.bank.account_name}
                            </p>
                          )}
                          <p className="text-sm text-primary font-medium">
                            {t("wal.amount")} {formatINR(toINR(parseFloat(addAmount) || 0))} ({formatUSDFixed(parseFloat(addAmount || "0"))})
                          </p>
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs text-muted-foreground block" htmlFor="wallet-bank-ref">
                            {t("wal.bankRefLabel")}
                          </label>
                          <input
                            id="wallet-bank-ref"
                            type="text"
                            value={bankTxnRef}
                            onChange={e => setBankTxnRef(e.target.value)}
                            placeholder="e.g. NEFT/IMPS reference number"
                            maxLength={50}
                            className={fieldInputCls}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {t("wal.bankInstructions")}
                        </p>
                        <Button type="button" onClick={handleBankConfirm} disabled={bankStep === "submitting" || depositSubmitting || !bankTxnRef.trim()}>
                          {bankStep === "submitting" ? <Loader2 className="animate-spin" /> : <Banknote />}
                          {t("wal.confirmPayment")}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </Panel>
          </motion.div>
        )}

        {/* Pending Withdrawals */}
        {pendingWithdrawals.length > 0 && (
          <motion.div initial={{ opacity: 1, y: -10 }} animate={{ opacity: 1, y: 0 }} className="space-y-2 rounded-xl border border-yellow-500/30 bg-yellow-500/5 px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-medium text-yellow-700 dark:text-yellow-400">
              <Clock className="h-4 w-4" /> {t("wal.pendingWithdrawals")}
            </p>
            {pendingWithdrawals.map(w => (
              <div key={w.id} className="flex items-center justify-between border-t border-yellow-500/20 pt-2 text-sm">
                <span>
                  {formatUSDFixed(Number(w.amount))} · {new Date(w.created_at).toLocaleDateString()}
                </span>
                <span className={`${statusTag} border-yellow-500/30 text-yellow-700 dark:text-yellow-400`}>
                  {w.status}
                </span>
              </div>
            ))}
          </motion.div>
        )}

        {/* Withdraw Form */}
        {showWithdraw && (
          <motion.div initial={{ opacity: 1, y: -10 }} animate={{ opacity: 1, y: 0 }}>
            <Panel className="space-y-4 px-4 py-4 md:px-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold">{t("wal.withdrawToBank")}</h2>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => setShowWithdraw(false)} aria-label="Close">
                  <X />
                </Button>
              </div>

              {/* Currency Toggle */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{t("wal.enterAmountIn")}</span>
                <Chip on={withdrawCurrency === "usd"} onClick={() => { setWithdrawCurrency("usd"); setWithdrawAmount(""); }}>$ USD</Chip>
                <Chip on={withdrawCurrency === "inr"} onClick={() => { setWithdrawCurrency("inr"); setWithdrawAmount(""); }}>₹ INR</Chip>
              </div>

              <input
                type="number" min="1" step="0.01"
                placeholder={withdrawCurrency === "usd" ? `${t("wal.amount")} ($) — min $1.00` : `${t("wal.amount")} (₹)`}
                value={withdrawAmount} onChange={e => setWithdrawAmount(e.target.value)}
                className={fieldInputCls}
              />
              {withdrawAmount && parseFloat(withdrawAmount) > 0 && (
                <p className="text-xs text-muted-foreground">
                  {withdrawCurrency === "usd"
                    ? <>≈ {formatINR(toINR(parseFloat(withdrawAmount)))}</>
                    : <>≈ {formatUSD(parseFloat(withdrawAmount) / exchangeRate.rate)}</>
                  }
                  {" "}· {t("wal.available")} {formatUSDFixed(balance)}
                </p>
              )}

              {/* Saved Bank Details Preview */}
              {savedBankDetails?.bank_account_number ? (
                <div className="space-y-1 rounded-md bg-muted/40 p-4">
                  <p className="text-xs text-muted-foreground mb-1">{t("wal.withdrawingTo")}</p>
                  {savedBankDetails.bank_name && (
                    <p className="text-sm text-foreground">
                      <strong>Bank:</strong> {savedBankDetails.bank_name}
                    </p>
                  )}
                  <p className="text-sm text-foreground">
                    <strong>Account:</strong> ••••{savedBankDetails.bank_account_number.slice(-4)}
                  </p>
                  {savedBankDetails.bank_account_name && (
                    <p className="text-sm text-foreground">
                      <strong>Name:</strong> {savedBankDetails.bank_account_name}
                    </p>
                  )}
                  {savedBankDetails.bank_ifsc && (
                    <p className="text-sm text-foreground">
                      <strong>IFSC:</strong> {savedBankDetails.bank_ifsc}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm font-medium">{t("wal.enterBankDetails")}</p>
                  <input type="text" placeholder={t("wal.phAccountHolder")} value={wAccountName} onChange={e => setWAccountName(e.target.value)} maxLength={150}
                    className={fieldInputCls} />
                  <input type="text" placeholder={t("wal.phAccountNumber")} value={wAccountNumber} onChange={e => setWAccountNumber(e.target.value)} maxLength={30}
                    className={fieldInputCls} />
                  <div className="grid grid-cols-2 gap-3">
                    <input type="text" placeholder={t("wal.phBankName")} value={wBankName} onChange={e => setWBankName(e.target.value)} maxLength={100}
                      className={fieldInputCls} />
                    <input type="text" placeholder={t("wal.phIfsc")} value={wIfsc} onChange={e => setWIfsc(e.target.value)} maxLength={20}
                      className={fieldInputCls} />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {t("wal.detailsSaved")}
                  </p>
                </div>
              )}

              {pendingWithdrawals.length > 0 && (
                <div className="flex items-center gap-2 rounded-md border border-yellow-500/30 bg-yellow-500/5 p-3">
                  <Clock className="h-4 w-4 text-yellow-600 shrink-0" />
                  <p className="text-xs text-yellow-700 dark:text-yellow-400">
                    {t("wal.pendingNote")}
                  </p>
                </div>
              )}

              <Button type="button" onClick={handleWithdraw} disabled={withdrawSubmitting || withdrawalSubmitting || pendingWithdrawals.length > 0}>
                {withdrawSubmitting ? <Loader2 className="animate-spin" /> : <Banknote />}
                {t("wallet.submitWithdrawal")}
              </Button>
            </Panel>
          </motion.div>
        )}

        {/* Transaction History, with the ledger download in its header */}
        <motion.div initial="hidden" animate="visible" variants={fadeUp} custom={1} className="space-y-2">
          <h2 className="text-[15px] font-semibold">
            {t("wal.txnHistory")} <span className="font-normal text-muted-foreground">({history.length})</span>
          </h2>

          <Panel className="flex flex-wrap items-center gap-2 px-4 py-3">
            <Download className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span className="mr-1 text-sm text-muted-foreground">{t("wal.downloadLedger")}</span>
            {[1, 2, 3, 5].map(yr => (
              <Chip key={yr} on={ledgerYears === yr} onClick={() => setLedgerYears(yr)}>
                {yr}yr
              </Chip>
            ))}
            <div className="flex gap-2 sm:ml-auto">
              <Button type="button" size="sm" onClick={generateLedgerPDF}>
                <Download /> PDF (USD)
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => { setCurrencyDisplay("inr"); generateLedgerPDF(); setCurrencyDisplay("usd"); }}>
                <IndianRupee /> PDF (INR)
              </Button>
            </div>
          </Panel>

          {salesFailed && (
            <Panel className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
              Your photo sales did not load. <Button type="button" size="sm" variant="outline" onClick={() => void readSales()}>Try again</Button>
            </Panel>
          )}
          {history.length === 0 ? (
            <Panel className="px-4 py-8 text-center">
              <WalletIcon className="h-8 w-8 text-muted-foreground/40 mx-auto mb-3" />
              <p className="text-sm text-muted-foreground">{t("wal.noTxns")}</p>
            </Panel>
          ) : (
            <Panel divided className="overflow-hidden">
              {history.map(({ txn: t, sale }) => sale ? <SaleLine key={sale.id} sale={sale} picture={sale.photo_id ? mySalesData?.pictures[sale.photo_id] : null} /> : (
                <div key={t.id} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/30 transition-colors">
                  <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center shrink-0">
                    {txnIcon(t.type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">
                      {tr("wal.txn." + t.type, txnTypeLabel[t.type] || t.type)}
                    </p>
                    {t.description && (
                      <p className="text-xs text-muted-foreground truncate">{t.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 mt-0.5">
                      <p className="text-xs text-muted-foreground">
                        {new Date(t.created_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </p>
                      {t.type === "gift" && t.metadata?.expires_at && (
                        <span className={`${statusTag} ${t.status === "expired" || t.metadata?.is_expired ? "border-destructive/40 text-destructive bg-destructive/5" : "border-yellow-500/40 text-yellow-700 bg-yellow-500/5"}`}>
                          {t.status === "expired" || t.metadata?.is_expired ? tr("wal.expired") : <>{tr("wal.expires")} {new Date(t.metadata.expires_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</>}
                        </span>
                      )}
                      {t.type === "gift" && !t.metadata?.expires_at && (
                        <span className={`${statusTag} border-primary/30 text-primary bg-primary/5`}>{tr("wal.noExpiry")}</span>
                      )}
                      {t.status === "pending" && (
                        <span className={`${statusTag} border-yellow-500/40 text-yellow-700 bg-yellow-500/5`}>
                          <Clock className="h-3 w-3" /> {tr("wal.pendingApproval")}
                        </span>
                      )}
                      {t.status === "rejected" && (
                        <span className={`${statusTag} border-destructive/40 text-destructive bg-destructive/5`}>{tr("dash.status.rejected")}</span>
                      )}
                      {t.status === "approved" && (
                        <span className={`${statusTag} border-primary/40 text-primary bg-primary/5`}>{tr("dash.status.approved")}</span>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={`text-sm font-semibold tabular-nums ${Number(t.amount) >= 0 ? "text-primary" : "text-destructive"}`}>
                      {Number(t.amount) >= 0 ? "+" : ""}{formatCurrency(Number(t.amount))}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {tr("wal.bal")} {formatCurrency(Number(t.balance_after))}
                    </p>
                  </div>
                </div>
              ))}
            </Panel>
          )}
        </motion.div>
      </div>
    </main>
  );
};

export default Wallet;
