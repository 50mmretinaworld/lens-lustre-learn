import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/core/useAuth";
import { useFeatureAnswer } from "@/hooks/core/useFeatureAllowed";
import { useProfileCore } from "@/hooks/profile/useProfileData";
import { useUserRoles } from "@/hooks/profile/useUserRoles";
import { ownDisplayName } from "@/lib/ownDisplayName";
import { mayBeSaved } from "@/lib/savedLogins";
import { SaveLoginDialog } from "@/components/auth/SaveLoginDialog";

/** A slow or dead network must not hold Logout: after this it goes ahead without asking. */
const SWITCH_WAIT_MS = 3_000;

/** Mounted only from the press of Logout until it is answered, so it costs nothing on any other page view. */
export default function LogoutFlow({ onDone }: { onDone: () => void }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { roles, loading: rolesLoading } = useUserRoles();
  const switchedOn = useFeatureAnswer("saved_login"); // undefined = not known yet, which is not "Off"
  const [waitOver, setWaitOver] = useState(false);
  const { data: profile } = useProfileCore(user?.id);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const name = ownDisplayName(profile?.full_name, user);
  const avatarUrl = profile?.avatar_url ?? null;
  const maySave = !rolesLoading && mayBeSaved(roles) && name !== "";
  const ask = switchedOn === true && maySave && !waitOver;
  const waiting = rolesLoading || (maySave && switchedOn === undefined && !waitOver);

  useEffect(() => {
    if (switchedOn !== undefined) return;
    const timer = setTimeout(() => setWaitOver(true), SWITCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [switchedOn]);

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
    if (!waiting && !ask) void finish(false);
  }, [waiting, ask, finish]);

  if (!ask) return null;
  return <SaveLoginDialog open name={name} avatarUrl={avatarUrl} busy={busy} onChoose={(save) => void finish(save)} onCancel={onDone} />;
}
