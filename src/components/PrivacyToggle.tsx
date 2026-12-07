import { Globe, Users, Lock } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type PrivacyLevel = "public" | "friends" | "only_me";

interface PrivacyToggleProps {
  value: PrivacyLevel;
  onChange: (value: PrivacyLevel) => void;
  compact?: boolean;
}

const OPTIONS: { value: PrivacyLevel; icon: typeof Globe; label: string }[] = [
  { value: "public", icon: Globe, label: "Public" },
  { value: "friends", icon: Users, label: "Friends" },
  { value: "only_me", icon: Lock, label: "Only Me" },
];

const PrivacyToggle = ({ value, onChange, compact }: PrivacyToggleProps) => {
  const current = OPTIONS.find((o) => o.value === value) || OPTIONS[0];
  const CurrentIcon = current.icon;

  const cycle = () => {
    const idx = OPTIONS.findIndex((o) => o.value === value);
    const next = OPTIONS[(idx + 1) % OPTIONS.length];
    onChange(next.value);
  };

  return (
    <button
      type="button"
      onClick={cycle}
      // One corner size with every other button (Owner 30 Nov 2026: "one button style").
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-7 gap-1 px-2 text-xs hover:border-primary/50", value === "public" ? "bg-primary/5 text-primary" : value === "friends" ? "bg-accent/10 text-accent-foreground" : "bg-muted/50 text-muted-foreground")}
      title={`Visibility: ${current.label}. Click to change.`}
    >
      <CurrentIcon className="h-3 w-3" />
      {!compact && <span>{current.label}</span>}
    </button>
  );
};

export default PrivacyToggle;

/**
 * "Who can see this" as three clear choices (Owner 30 Nov 2026: very user friendly) — used in the Personal info
 * editors instead of the click-to-cycle PrivacyToggle. Same corner as every button.
 */
export function PrivacyChoice({ value, onChange, label = "Who can see this" }: { value: PrivacyLevel; onChange: (v: PrivacyLevel) => void; label?: string }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-1.5">
        {OPTIONS.map((o) => {
          const Icon = o.icon;
          const on = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(o.value)}
              className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md border text-sm transition-colors ${
                on ? "border-primary bg-primary/10 text-primary font-medium" : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {o.label === "Only Me" ? "Only me" : o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Small icon only, for rows: shows who can see a field. */
export function PrivacyIcon({ value }: { value: PrivacyLevel }) {
  const o = OPTIONS.find((x) => x.value === value) || OPTIONS[0];
  const Icon = o.icon;
  return <Icon className="h-3.5 w-3.5" aria-label={`Visible to: ${o.label}`} />;
}

/** Read-only "who sees this" note for a text view: small icon + word. */
export function PrivacyNote({ value }: { value: PrivacyLevel }) {
  const o = OPTIONS.find((x) => x.value === value) || OPTIONS[0];
  const Icon = o.icon;
  return (
    <span className="inline-flex items-center gap-1" title={`Visible to: ${o.label}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {o.label}
    </span>
  );
}

export const DEFAULT_PRIVACY: Record<string, PrivacyLevel> = {
  avatar: "public",
  bio: "public",
  phone: "only_me",
  whatsapp: "only_me",
  email: "only_me",
  city_country: "public",
  social_links: "public",
  portfolio: "public",
  interests: "public",
  member_since: "only_me",
  pronouns: "public",
  workplace: "public",
  education: "public",
  certificates: "public",
};

export function getPrivacy(settings: Record<string, string> | null | undefined, field: string): PrivacyLevel {
  if (!settings || !settings[field]) return DEFAULT_PRIVACY[field] || "public";
  return settings[field] as PrivacyLevel;
}

export function canViewField(
  privacy: PrivacyLevel,
  isOwner: boolean,
  isFriend: boolean
): boolean {
  if (isOwner) return true;
  if (privacy === "public") return true;
  if (privacy === "friends" && isFriend) return true;
  return false;
}
