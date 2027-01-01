"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { isSupabaseConfigured, missingPublicSupabaseEnvNames } from "@/lib/supabase/config";
import { accountFlightApplies, captureAccountFlight } from "@/lib/my-senior/account-upload";
import { ACCOUNT_PLAN_RELEASE_COOKIE } from "@/lib/my-senior/account-plan-release-cookie";
import {
  applyExternalAuthStorageEvent,
  applyServerAccountPlanRelease,
  clearReleasedAccountMarker,
  handleSeniorAuthIdentity,
  releasedAccountMatchesActive,
} from "@/lib/my-senior/account-tab";
import {
  identityCheckFinished,
  markIdentityCheckFinished,
  markIdentityCheckPending,
} from "@/lib/my-senior/plan-owner";
import { getMySeniorStorageMode, registerMySeniorCloudPush } from "@/lib/my-senior/storage";
import {
  pullMySeniorWorkspace,
  scheduleMySeniorCloudPush,
  type SyncPullResult,
} from "@/lib/my-senior/sync";

export type WorkspaceStorageInfo = {
  mode: "guest" | "signed_in";
  syncStatus: "idle" | "syncing" | "synced" | "local_only" | "error";
  lastPull?: SyncPullResult;
};

type MySeniorContextValue = {
  user: User | null;
  loading: boolean;
  configured: boolean;
  missingEnv: string[];
  workspaceStorage: WorkspaceStorageInfo;
  signOutLocal: () => Promise<void>;
};

const MySeniorContext = createContext<MySeniorContextValue | null>(null);

export function MySeniorProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [configured] = useState(() => isSupabaseConfigured());
  const [missingEnv] = useState(() => missingPublicSupabaseEnvNames());
  const [workspaceStorage, setWorkspaceStorage] = useState<WorkspaceStorageInfo>({
    mode: "guest",
    syncStatus: "local_only",
  });

  if (typeof window !== "undefined" && configured && !identityCheckFinished()) {
    markIdentityCheckPending();
  }

  useEffect(() => {
    registerMySeniorCloudPush((userId, state) => {
      scheduleMySeniorCloudPush(userId, state);
      setWorkspaceStorage((prev) => ({
        ...prev,
        mode: "signed_in",
        syncStatus: prev.syncStatus === "error" ? "error" : "synced",
      }));
    });
    return () => registerMySeniorCloudPush(null);
  }, []);

  useEffect(() => {
    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      handleSeniorAuthIdentity(null);
      markIdentityCheckFinished();
      const finishLoading = window.setTimeout(() => setLoading(false), 0);
      return () => window.clearTimeout(finishLoading);
    }

    let mounted = true;
    markIdentityCheckPending();

    function applyIdentity(nextUser: User | null) {
      const identity = handleSeniorAuthIdentity(nextUser?.id ?? null);
      const flight = captureAccountFlight();
      if (!nextUser) {
        if (!mounted || !accountFlightApplies(flight)) return;
        setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
        return;
      }
      if (!mounted) return;
      setWorkspaceStorage({ mode: identity.mode, syncStatus: "syncing" });
      void pullMySeniorWorkspace(nextUser.id).then((result) => {
        if (!mounted || !accountFlightApplies(flight)) return;
        setWorkspaceStorage({
          mode: getMySeniorStorageMode(),
          syncStatus: result === "error" ? "error" : result === "skipped" ? "local_only" : "synced",
          lastPull: result,
        });
      });
    }

    const flightAtLoad = captureAccountFlight();
    supabase.auth.getUser().then(({ data }: { data: { user: User | null } }) => {
      if (!mounted || !accountFlightApplies(flightAtLoad)) return;
      const next = data.user ?? null;
      setUser(next);
      setLoading(false);
      applyIdentity(next);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      setLoading(false);
      applyIdentity(nextUser);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    function hideReleasedPartition() {
      if (!releasedAccountMatchesActive()) return;
      clearReleasedAccountMarker();
      handleSeniorAuthIdentity(null);
      setUser(null);
      setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
    }

    function onStorage(event: StorageEvent) {
      if (applyExternalAuthStorageEvent(event.key, event.newValue)) {
        setUser(null);
        setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
      }
    }

    function onFocus() {
      const released = applyServerAccountPlanRelease(document.cookie, () => {
        document.cookie = `${ACCOUNT_PLAN_RELEASE_COOKIE}=; Path=/; Max-Age=0`;
      });
      if (released) hideReleasedPartition();
    }

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const signOutLocal = useCallback(async () => {
    const flight = captureAccountFlight();
    const supabase = createBrowserSupabaseClient();
    await supabase?.auth.signOut();
    if (!accountFlightApplies(flight)) return;
    setUser(null);
    handleSeniorAuthIdentity(null);
    setWorkspaceStorage({ mode: "guest", syncStatus: "local_only" });
  }, []);

  const value = useMemo<MySeniorContextValue>(
    () => ({
      user,
      loading,
      configured,
      missingEnv,
      workspaceStorage,
      signOutLocal,
    }),
    [user, loading, configured, missingEnv, workspaceStorage, signOutLocal],
  );

  return <MySeniorContext.Provider value={value}>{children}</MySeniorContext.Provider>;
}

export function useMySenior() {
  const ctx = useContext(MySeniorContext);
  if (!ctx) {
    throw new Error("useMySenior must be used within MySeniorProvider");
  }
  return ctx;
}

export function useMySeniorOptional() {
  return useContext(MySeniorContext);
}
