import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/core/useAuth";
import { useFeatureAllowed } from "@/hooks/core/useFeatureAllowed";
import { useProfileCore } from "@/hooks/profile/useProfileData";
import { useUserRoles } from "@/hooks/profile/useUserRoles";
import { ownDisplayName } from "@/lib/ownDisplayName";
import { mayBeSaved } from "@/lib/savedLogins";
// Not lazy: a file that fails to download must never stand between a member and Logout.
import { SaveLoginDialog } from "@/components/auth/SaveLoginDialog";

const AskContext = createContext<(() => void) | null>(null);

/** Every Logout button calls this. It asks "Save your login on this device?" when the member may save it. */
export function useLogout(): () => void {
  const ask = useContext(AskContext);
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const plain = useCallback(() => { void signOut().then(() => navigate("/")); }, [signOut, navigate]);
  return ask ?? plain;
}

/** Mounted only from the press of Logout until it is answered, so it costs nothing on any other page view. */
function LogoutFlow({ onDone }: { onDone: () => void }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { roles, loading: rolesLoading } = useUserRoles();
  const switchedOn = useFeatureAllowed("saved_login");
  const { data: profile } = useProfileCore(user?.id);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const name = ownDisplayName(profile?.full_name, user);
  const avatarUrl = profile?.avatar_url ?? null;
  const ask = switchedOn && !rolesLoading && mayBeSaved(roles) && name !== "";

  const finish = useCallback(async (save: boolean) => {
    if (started.current) return;
    started.current = true;
    setBusy(true);
    try {
      const saved = await signOut(save ? { saveAs: { name, avatarUrl } } : undefined);
      navigate(saved ? "/login" : "/");
    } finally {
      onDone();
    }
  }, [signOut, navigate, onDone, name, avatarUrl]);

  // Switch off, a staff account: log out at once, exactly as before.
  useEffect(() => {
    if (!rolesLoading && !ask) void finish(false);
  }, [rolesLoading, ask, finish]);

  if (!ask) return null;
  return <SaveLoginDialog open name={name} avatarUrl={avatarUrl} busy={busy} onChoose={(save) => void finish(save)} onCancel={onDone} />;
}

export function LogoutProvider({ children }: { children: ReactNode }) {
  const [asking, setAsking] = useState(false);
  const ask = useCallback(() => setAsking(true), []);
  const done = useCallback(() => setAsking(false), []);
  return (
    <AskContext.Provider value={ask}>
      {children}
      {asking && <LogoutFlow onDone={done} />}
    </AskContext.Provider>
  );
}
