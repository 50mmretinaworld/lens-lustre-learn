import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/core/useAuth";
import { withoutStaleReload } from "@/lib/staleChunkReload";

type Flow = ComponentType<{ onDone: () => void }>;

/** How long Logout waits for the file with the question before it signs out without asking. */
const FILE_WAIT_MS = 3_000;

/**
 * The question, its window and the saved-login code are their own file, so visitors never download them (the first
 * download has a byte ceiling, P13). That file must never stand between a member and Logout: missing after a new
 * release, offline or slow, the answer is null and Logout goes ahead. The reload that normally follows a missing
 * file is held back meanwhile, because it would swallow the press and leave the member signed in.
 */
const loadFlow = (): Promise<Flow | null> =>
  withoutStaleReload(() => import("@/components/auth/LogoutFlow")).then((m) => m?.default ?? null, () => null);

const AskContext = createContext<(() => void) | null>(null);

function usePlainLogout(): () => void {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  return useCallback(() => { void signOut().then(() => navigate("/")); }, [signOut, navigate]);
}

/**
 * Every Logout button calls this. It asks "Save your login on this device?" when the member may save it.
 * `menuOpen`: the menu holding the button is open, so the file is fetched before the press.
 */
export function useLogout(menuOpen = false): () => void {
  const ask = useContext(AskContext);
  const plain = usePlainLogout();
  useEffect(() => { if (menuOpen) void loadFlow(); }, [menuOpen]);
  return ask ?? plain;
}

export function LogoutProvider({ children }: { children: ReactNode }) {
  const [Asking, setAsking] = useState<Flow | null>(null);
  const plain = usePlainLogout();
  const latestPlain = useRef(plain);
  latestPlain.current = plain;
  const loading = useRef(false);

  const ask = useCallback(() => {
    if (loading.current) return;
    loading.current = true;
    const late = new Promise<null>((resolve) => { setTimeout(() => resolve(null), FILE_WAIT_MS); });
    void Promise.race([loadFlow(), late]).then((flow) => {
      loading.current = false;
      if (flow) setAsking(() => flow);
      else latestPlain.current();
    });
  }, []);
  const done = useCallback(() => setAsking(null), []);

  return (
    <AskContext.Provider value={ask}>
      {children}
      {Asking && <Asking onDone={done} />}
    </AskContext.Provider>
  );
}
