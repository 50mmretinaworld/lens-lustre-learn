/** The pieces of a full-screen writing page (articles and courses): who may write, growing text fields, view buttons. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "@/hooks/core/useAuth";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

/** Admins and content editors may write. `may` is null while we do not know yet. */
export function useMayWrite() {
  const { user, loading } = useAuth();
  const { isAdmin, loading: adminLoading } = useIsAdmin();
  const [editor, setEditor] = useState<boolean | null>(null);
  useEffect(() => {
    if (loading || adminLoading || !user || isAdmin) return;
    let live = true;
    void supabase.from("user_roles").select("role").eq("user_id", user.id).eq("role", "content_editor").maybeSingle()
      .then(({ data }) => { if (live) setEditor(!!data); });
    return () => { live = false; };
  }, [user, loading, isAdmin, adminLoading]);
  return { user, isAdmin, may: isAdmin ? true : loading || adminLoading ? null : user ? editor : false };
}

/** A field that is as tall as its text, on every browser. */
export function GrowingText({ value, onChange, className, ...rest }: { value: string; onChange: (v: string) => void } & Omit<ComponentProps<"textarea">, "value" | "onChange">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(fit, [value, fit]);
  useEffect(() => { window.addEventListener("resize", fit); return () => window.removeEventListener("resize", fit); }, [fit]);
  return <textarea ref={ref} rows={1} value={value} onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))} className={cn("block w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted-foreground/60", className)} {...rest} />;
}

export function ViewButton({ icon: Icon, label, on, onClick }: { icon: LucideIcon; label: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} title={label} onClick={onClick}
      className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium transition-colors", on ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
      <Icon className="h-4 w-4" /> <span className="hidden xl:inline">{label}</span>
    </button>
  );
}

export const clock = (d: Date) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const Centre = ({ children }: { children: ReactNode }) => (
  <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center text-muted-foreground">{children}</main>
);
