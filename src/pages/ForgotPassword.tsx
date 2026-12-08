import { Link } from "react-router-dom";
import { publicUrl } from "@/lib/publicUrl";
import { ArrowLeft, Loader2, Mail } from "lucide-react";
import { useState } from "react";
import { useT } from "@/i18n/I18nContext";
import { supabase } from "@/integrations/supabase/client";
import { z } from "zod";
import { getCaptchaToken } from "@/lib/turnstile";

const emailSchema = z.string().trim().email("Please enter a valid email").max(255);

const ForgotPassword = () => {
  const t = useT();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trap, setTrap] = useState("");
  const [renderedAt] = useState(() => Date.now());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Honeypot + time trap. A scraping bot fills every input it finds and posts
    // immediately; a human can neither see `trap` nor submit inside 1.2s. Either
    // signal renders the normal success view and sends nothing. Never surface an
    // error here - an error tells the bot it was caught and it retries clean.
    if (trap !== "" || Date.now() - renderedAt < 1200) {
      setLoading(false);
      setSent(true);
      return;
    }
    setError(null);

    const result = emailSchema.safeParse(email);
    if (!result.success) {
      setError(result.error.errors[0].message);
      return;
    }

    setLoading(true);

    const captchaToken = await getCaptchaToken(); // BUG-043
    const { error } = await supabase.auth.resetPasswordForEmail(result.data, {
      redirectTo: publicUrl("/reset-password"),
      captchaToken,
    });

    if (error) {
      setError(error.message);
    } else {
      setSent(true);
    }
    setLoading(false);
  };

  if (sent) {
    return (
      <main className="min-h-screen bg-background text-foreground flex items-center justify-center px-6">
        <div className="max-w-md text-center">
          <Mail className="h-10 w-10 text-primary mx-auto mb-6" />
          <h1 className="text-3xl font-light tracking-tight mb-4">
            Check Your <em className="italic text-primary">Email</em>
          </h1>
          <p className="text-sm text-muted-foreground mb-8">
            We've sent a password reset link to <strong className="text-foreground">{email}</strong>. Open it to set a new password.
          </p>
          <Link to="/login" className="text-xs text-primary hover:underline">
            Back to Login
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-background text-foreground flex items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <Link to="/login" className="inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground transition-colors duration-500 mb-12">
          <ArrowLeft className="h-3 w-3" /> Back to Login
        </Link>

        <h1 className="text-3xl md:text-4xl font-light tracking-tight mb-3">
          Forgot <em className="italic text-primary">Password?</em>
        </h1>
        <p className="text-sm text-muted-foreground mb-8">
          {t("reset.forgotSubtitle")}
        </p>

        {error && (
          <div className="mb-6 text-sm text-destructive border border-destructive/30 px-4 py-3">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-[10px] text-muted-foreground block mb-1.5">
              {t("auth.email")}
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
              maxLength={255}
              className="w-full py-3 px-4 bg-transparent border border-border text-sm text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:border-primary transition-colors"
            />
          </div>
          {/* Honeypot. Deliberately NOT type="hidden" - bots skip those and fill
              visible text inputs. Positioned off-screen, untabbable and aria-hidden
              so no keyboard or screen-reader user can ever reach it. The field name
              avoids anything a password manager autofills (email/name/phone/address),
              which would silently reject real people. */}
          <div
            aria-hidden="true"
            style={{ position: "absolute", left: "-9999px", width: 1, height: 1, overflow: "hidden" }}
          >
            <input
              id="company_fax"
              name="company_fax"
              type="text"
              value={trap}
              onChange={(e) => setTrap(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 bg-primary text-primary-foreground text-xs hover:opacity-90 transition-opacity duration-500 disabled:opacity-50 flex items-center justify-center gap-3"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {t("reset.sendResetLink")}
          </button>
        </form>
      </div>
    </main>
  );
};

export default ForgotPassword;
