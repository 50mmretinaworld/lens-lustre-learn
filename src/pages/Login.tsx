import { Link, useNavigate } from "react-router-dom";
import { useSiteLogo } from "@/hooks/core/useSiteLogo";
import { useT } from "@/i18n/I18nContext";
import { Loader2, Mail, ShieldCheck, ShieldX, Timer } from "lucide-react";
import PasswordEyeToggle from "@/components/auth/PasswordEyeToggle";
import { useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "@/hooks/core/useAuth";
import { useVisibilityInterval } from "@/lib/timers/visibilityInterval";
import { supabase } from "@/integrations/supabase/client";
import { signInWithOAuth } from "@/lib/oauthHelper";
import { takeReturnPath } from "@/lib/marketplace/returnTo";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { LoginViaAppButton } from "@/components/auth/LoginViaAppButton";
import { SavedAccounts } from "@/components/auth/SavedAccounts";
import { continueSavedLogin, listSavedLogins, removeSavedLogin } from "@/lib/savedLogins";
import { z } from "zod";
import SimpleCaptcha from "@/components/SimpleCaptcha";
import { useTrustedDevice } from "@/hooks/core/useTrustedDevice";
import { useAuthPageSettings } from "@/hooks/core/useAuthPageSettings";
import { getCaptchaToken } from "@/lib/turnstile";
import { declareSignOut } from "@/lib/sessionLossRecorder";
import {
  getLockedOutSeconds,
  getFailedAttempts,
  recordFailedAttempt,
  resetLockout,
} from "@/lib/passwordSecurity";

const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email").max(255),
  password: z.string().min(1, "Password is required").max(72),
});

const isNetworkError = (msg: string): boolean => {
  const lower = msg.toLowerCase();
  return lower.includes("failed to fetch") || lower.includes("networkerror") || lower.includes("load failed");
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const withNetworkRetry = async <T,>(operation: () => Promise<T>, retries = 2): Promise<T> => {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation();
    } catch (error: any) {
      const message = error?.message || "";
      if (!isNetworkError(message) || attempt === retries) {
        throw error;
      }
      await wait(800 * (attempt + 1));
    }
  }
  throw new Error("Network retry exhausted");
};

const friendlyError = (raw: string): string => {
  const lower = raw.toLowerCase();
  if (isNetworkError(raw))
    return "Unable to connect to the server. Please check your internet connection and try again.";
  if (lower.includes("invalid login credentials"))
    return "Incorrect email or password. Please try again.";
  if (lower.includes("email not confirmed"))
    return "Your email hasn't been verified yet. Please check your inbox.";
  if (lower.includes("too many requests") || lower.includes("rate limit"))
    return "Too many attempts. Please wait a moment before trying again.";
  return raw;
};

const Login = () => {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const siteLogo = useSiteLogo();
  const [loading, setLoading] = useState<"google" | "email" | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [failedAttempts, setFailedAttempts] = useState(() => getFailedAttempts());
  const [captchaVerified, setCaptchaVerified] = useState(false);
  const [showTrustPrompt, setShowTrustPrompt] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(() => getLockedOutSeconds());
  const [saved, setSaved] = useState(listSavedLogins);
  const [useAnother, setUseAnother] = useState(false);
  const [savedBusy, setSavedBusy] = useState<string | null>(null);
  /** One tap means one tap: this device was already chosen, so "Trust this device?" is not asked after it. */
  const tapped = useRef(false);
  const showSaved = saved.length > 0 && !useAnother;
  const { user } = useAuth();
  const navigate = useNavigate();
  // A buyer who came from a marketplace page goes back to it; everyone else lands on the feed. Read once and kept,
  // because both the effect and the trust prompt below may navigate.
  const landing = useRef<string | null>(null);
  const land = useCallback(() => {
    landing.current ??= (isNativeIOSApp() ? null : takeReturnPath()) ?? "/feed";   // only the shop asks to come back
    navigate(landing.current);
  }, [navigate]);
  const { isDeviceTrusted, trustDevice } = useTrustedDevice();
  const { settings: authSettings } = useAuthPageSettings();
  const cfg = authSettings.login;

  const needsCaptcha = failedAttempts >= 3;

  // Show suspension message if redirected from forced sign-out
  useEffect(() => {
    const msg = sessionStorage.getItem("suspension_message");
    if (msg) {
      setError(msg);
      sessionStorage.removeItem("suspension_message");
    }
  }, []);
  /* Countdown timer for lockout.
   * P10: the remaining time already comes from `getLockedOutSeconds()`, i.e.
   * from a stored timestamp, so nothing is lost by not ticking while hidden —
   * and `runOnVisible` means a member who tabs back sees the true remaining
   * time immediately rather than a value frozen when they left. The old effect
   * also re-created its interval on every tick, because `lockoutSeconds` was
   * its own dependency; passing the delay as null when there is no lockout
   * does the same job without rebuilding the timer once a second.
   */
  useVisibilityInterval(
    () => setLockoutSeconds(getLockedOutSeconds()),
    lockoutSeconds > 0 ? 1000 : null,
    { runOnVisible: true },
  );

  useEffect(() => {
    if (user && !showTrustPrompt) {
      if (tapped.current || isDeviceTrusted(user.id)) {
        land();
      } else {
        setShowTrustPrompt(true);
      }
    }
  }, [user, land, isDeviceTrusted, showTrustPrompt]);

  const handleTrustDecision = (trust: boolean) => {
    if (trust && user) {
      trustDevice(user.id);
    }
    setShowTrustPrompt(false);
    land();
  };

  const handleSaved = async (userId: string) => {
    setError(null);
    setSavedBusy(userId);
    tapped.current = true;
    const result = await continueSavedLogin(userId);
    if (result === "ok") return; // the effect above opens the feed
    tapped.current = false;
    setSavedBusy(null);
    setSaved(listSavedLogins());
    setError(result === "offline" ? friendlyError("Failed to fetch") : t("auth.savedOver"));
  };

  const handleOAuth = async (provider: "google") => {
    setError(null);
    setLoading(provider);
    try {
      try {
        // Not a session LOSS — this clears a stale local session a moment
        // before signing IN. Declared so the recorder cannot file the
        // sign-in flow itself as one of the owner's random sign-outs.
        declareSignOut("member_action", "Login.handleOAuth");
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Ignore
      }
      const { error } = await signInWithOAuth(provider);
      if (error) {
        setError(friendlyError(error instanceof Error ? error.message : String(error)));
        setLoading(null);
      }
    } catch (err: any) {
      setError(friendlyError(err?.message || "Something went wrong. Please try again."));
      setLoading(null);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Check lockout
    const remaining = getLockedOutSeconds();
    if (remaining > 0) {
      setLockoutSeconds(remaining);
      setError(`Account temporarily locked. Please wait ${formatTime(remaining)} before trying again.`);
      return;
    }

    const result = loginSchema.safeParse({ email, password });
    if (!result.success) {
      setError(result.error.errors[0].message);
      return;
    }

    if (needsCaptcha && !captchaVerified) {
      setError("Please complete the security check first.");
      return;
    }

    setLoading("email");

    try {
      // Not a session LOSS — this clears a stale local session a moment
      // before signing IN. Declared so the recorder cannot file the
      // sign-in flow itself as one of the owner's random sign-outs.
      declareSignOut("member_action", "Login.handleEmailSignIn");
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Ignore
    }

    try {
      // BUG-043: Supabase Auth enforces Turnstile server-side; a fresh
      // single-use token is required for every password attempt.
      const captchaToken = await getCaptchaToken();
      const res = await withNetworkRetry(
        () =>
          supabase.auth.signInWithPassword({
            email: result.data.email,
            password: result.data.password,
            options: { captchaToken },
          }),
        2
      );

      if (res.error) {
        if (!isNetworkError(res.error.message)) {
          const lockoutDuration = recordFailedAttempt();
          const attempts = getFailedAttempts();
          setFailedAttempts(attempts);
          setCaptchaVerified(false);

          if (lockoutDuration > 0) {
            setLockoutSeconds(lockoutDuration);
            setError(`Too many failed attempts. Account locked for ${formatTime(lockoutDuration)}. Please try again later.`);
          } else {
            setError(friendlyError(res.error.message));
          }
        } else {
          setError(friendlyError(res.error.message));
        }
      } else {
        // Success — reset lockout
        resetLockout();
        setFailedAttempts(0);
      }
    } catch (err: any) {
      const message = err?.message || "Something went wrong.";
      setError(friendlyError(message));
      if (!isNetworkError(message)) {
        const lockoutDuration = recordFailedAttempt();
        setFailedAttempts(getFailedAttempts());
        setCaptchaVerified(false);
        if (lockoutDuration > 0) setLockoutSeconds(lockoutDuration);
      }
    }
    setLoading(null);
  };

  const onCaptchaVerified = useCallback((v: boolean) => setCaptchaVerified(v), []);

  const isLockedOut = lockoutSeconds > 0;

  // Trust this device prompt
  if (showTrustPrompt) {
    return (
      <main className="min-h-screen bg-background text-foreground flex items-center justify-center px-6">
        <div className="max-w-sm w-full text-center space-y-8">
          <ShieldCheck className="h-12 w-12 text-primary mx-auto" />
          <h1 className="text-2xl font-light tracking-tight">
            Trust This <em className="italic text-primary">Device</em>?
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Would you like to remember this device? You won't be asked again on future logins from this browser.
          </p>
          <div className="space-y-3">
            <button
              onClick={() => handleTrustDecision(true)}
              className="w-full py-3.5 bg-primary text-primary-foreground text-xs hover:opacity-90 transition-opacity duration-500 flex items-center justify-center gap-2"
            >
              <ShieldCheck className="h-4 w-4" /> Yes, Trust This Device
            </button>
            <button
              onClick={() => handleTrustDecision(false)}
              className="w-full py-3.5 border border-border text-foreground text-xs hover:bg-muted transition-colors duration-500 flex items-center justify-center gap-2"
            >
              <ShieldX className="h-4 w-4" /> No, Don't Trust
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground/60">
            You can manage trusted devices from your profile settings.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="h-screen h-[100dvh] bg-background text-foreground flex overflow-hidden">
      {/* Left — Image */}
      <div className="hidden lg:block lg:w-1/2 relative overflow-hidden">
        {cfg.background_image ? (
          <img loading="eager" decoding="async" fetchPriority="high" src={cfg.background_image} alt="Photography by 50mm Retina World" className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full bg-muted" />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-background/60 to-transparent" />
      </div>

      {/* Right — Content */}
      {/* Scrolls when the keyboard (or a small phone) leaves less room than the form needs. The two
          flex-1 pseudo-elements centre the form when it fits and collapse when it does not, so the
          top is never cut off (justify-center + overflow-hidden used to hide the logo, the fields
          and the checkbox with no way to scroll to them: Owner 23 Nov 2026, iPhone sign-in/sign-up). */}
      <div className="w-full lg:w-1/2 flex flex-col items-center px-6 md:px-12 lg:px-16 py-3 overflow-y-auto overscroll-contain before:content-[''] before:flex-1 after:content-[''] after:flex-1">
        <div className="flex flex-col items-center text-center mb-3">
          {/* The logo is the way home: the "← Back" link was removed (Owner 26 Nov 2026, all three platforms).
              The iPhone app has no back gesture, so without this a member could not leave this screen. */}
          {cfg.show_logo && (
            <Link to="/" aria-label="50mm Retina World home" className="mb-2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <img loading="eager" decoding="async" fetchPriority="high" src={siteLogo} alt="50mm Retina World" style={{ height: 128, width: 128 }} className="object-contain" />
            </Link>
          )}
          <h1 className="text-2xl md:text-3xl font-light tracking-tight">
            {cfg.heading} <em className="italic text-primary">{cfg.heading_accent}</em>
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">{cfg.subtitle}</p>
        </div>

        {error && (
          <div className="mb-3 text-xs text-destructive border border-destructive/30 px-3 py-2 max-w-sm w-full text-center">
            {error}
          </div>
        )}

        {/* Lockout timer */}
        {isLockedOut && (
          <div className="mb-6 flex items-center gap-3 text-sm text-destructive border border-destructive/30 px-4 py-3 max-w-sm w-full">
            <Timer className="h-5 w-5 flex-shrink-0 animate-pulse" />
            <div>
              <span className="font-medium">Account locked</span>
              <span className="block text-xs text-muted-foreground mt-0.5">
                Try again in {formatTime(lockoutSeconds)}
              </span>
            </div>
          </div>
        )}

        {!isLockedOut && failedAttempts > 0 && failedAttempts < 3 && (
          <div className="mb-4 text-[10px] text-muted-foreground max-w-sm w-full text-center">
            {3 - failedAttempts} {`attempt${3 - failedAttempts > 1 ? "s" : ""} remaining before security check`}
          </div>
        )}

        {showSaved ? (
          <div className="max-w-sm w-full">
            <SavedAccounts
              accounts={saved}
              busyId={savedBusy}
              onContinue={(a) => void handleSaved(a.userId)}
              onRemove={(a) => setSaved(removeSavedLogin(a.userId))}
              onUseAnother={() => { setError(null); setUseAnother(true); }}
            />
          </div>
        ) : (
        <div className="space-y-4 max-w-sm w-full">
          {/* OAuth buttons. Not shown in the iOS app: Apple guideline 4.8 requires
              an equivalent privacy-preserving login (Sign in with Apple) next to any
              third-party login, and the owner has chosen not to offer one - so the
              iOS build offers email sign-in only. Web and Android are unchanged. */}
          <LoginViaAppButton path="/login" />

          {!isNativeIOSApp() && (
            <>
              <GoogleSignInButton
                onClick={() => handleOAuth("google")}
                loading={loading === "google"}
                disabled={isLockedOut}
              />

          {/* Divider */}
          <div className="flex items-center gap-4 py-2">
            <div className="flex-1 h-px bg-border" />
            <span className="text-[10px] text-muted-foreground">
              {t("auth.orSignInEmail")}
            </span>
            <div className="flex-1 h-px bg-border" />
          </div>
            </>
          )}

          {/* Email/Password form — two-step */}
          <form onSubmit={step === 1 ? (e) => { e.preventDefault(); setError(null); const trimmed = email.trim(); if (!z.string().email().safeParse(trimmed).success) { setError("Please enter a valid email"); return; } setEmail(trimmed); setStep(2); } : handleEmailLogin} className="space-y-4">
            {step === 1 ? (
              <>
                <div>
                  <label htmlFor="login-email" className="text-[10px] text-muted-foreground block mb-1.5">
                    {t("auth.email")}
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    required
                    maxLength={255}
                    disabled={isLockedOut}
                    autoFocus
                    className="w-full py-3 px-4 bg-transparent border border-border text-sm text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:border-primary transition-colors disabled:opacity-50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLockedOut}
                  className="w-full py-3.5 bg-primary text-primary-foreground text-xs hover:opacity-90 transition-opacity duration-500 disabled:opacity-50 flex items-center justify-center gap-3"
                >
                  <Mail className="h-4 w-4" /> {t("auth.proceed")}
                </button>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-xs text-muted-foreground truncate">{email}</span>
                  <button type="button" onClick={() => { setStep(1); setPassword(""); setError(null); }} className="text-[10px] text-primary hover:underline shrink-0">
                    {t("auth.change")}
                  </button>
                </div>
                <div>
                  <label htmlFor="login-password" className="text-[10px] text-muted-foreground block mb-1.5">
                    {t("auth.password")}
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t("auth.phPassword")}
                      required
                      maxLength={72}
                      disabled={isLockedOut}
                      autoFocus
                      className="w-full py-3 px-4 pr-14 bg-transparent border border-border text-sm text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:border-primary transition-colors disabled:opacity-50"
                    />
                    <PasswordEyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                  </div>
                </div>

                {needsCaptcha && !isLockedOut && (
                  <SimpleCaptcha onVerified={onCaptchaVerified} />
                )}

                <button
                  type="submit"
                  disabled={!!loading || (needsCaptcha && !captchaVerified) || isLockedOut}
                  className="w-full py-3.5 bg-primary text-primary-foreground text-xs hover:opacity-90 transition-opacity duration-500 disabled:opacity-50 flex items-center justify-center gap-3"
                >
                  {loading === "email" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                  {isLockedOut ? t("auth.locked") : t("auth.signIn")}
                </button>

                <div className="text-center">
                  <Link to="/forgot-password" className="text-[10px] text-primary hover:underline">
                    {t("auth.forgotPassword")}
                  </Link>
                </div>
              </>
            )}
          </form>
        </div>
        )}

        <p className="text-[10px] text-muted-foreground mt-4 text-center">
          {t("auth.noAccount")}{" "}
          <Link to="/signup" className="text-primary hover:underline underline underline-offset-2">{t("auth.createOne")}</Link>
        </p>

        <p className="text-[10px] text-muted-foreground mt-2 text-center max-w-sm">
          By signing in you agree to our{" "}
          <Link to="/community-guidelines" className="text-primary hover:underline underline underline-offset-2">Terms of Use &amp; Community Guidelines</Link>
          {" "}— no tolerance for objectionable content or abusive users.
        </p>
      </div>
    </main>
  );
};

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export default Login;
