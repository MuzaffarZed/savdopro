import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  ensureLocalDB,
  getSyncNetworkConfig,
  subscribeLocalDB,
  type SyncNetworkConfig,
} from "./local-db";

export type AppRole = "super_admin" | "branch_user";

export interface Profile {
  id: string;
  name: string;
  phone: string | null;
  username: string | null;
  branch_id: string | null;
}

const LOCAL_OWNER_USER = {
  id: "local-owner",
  email: "muzaffarzed@local",
  app_metadata: {},
  user_metadata: { name: "Muzaffar" },
  aud: "authenticated",
  created_at: new Date().toISOString(),
} as unknown as User;

const LOCAL_OWNER_PROFILE: Profile = {
  id: "local-owner",
  name: "Muzaffar (Mustaqil)",
  phone: null,
  username: "MuzaffarZed",
  branch_id: null,
};

interface AuthCtx {
  session: Session | null;
  cloudSession: Session | null;
  user: User;
  profile: Profile;
  roles: AppRole[];
  loading: boolean;
  isSuperAdmin: boolean;
  isAutonomousMode: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [cloudSession, setCloudSession] = useState<Session | null>(null);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudProfile, setCloudProfile] = useState<Profile | null>(null);
  const [syncCfg, setSyncCfg] = useState<SyncNetworkConfig | null>(null);
  const [roles, setRoles] = useState<AppRole[]>(["super_admin"]);
  const [loading, setLoading] = useState(true);

  const loadCloudProfile = async (uid: string) => {
    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      const [{ data: prof }, { data: roleRows }] = await Promise.all([
        supabase.from("profiles").select("id,name,phone,username,branch_id").eq("id", uid).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", uid),
      ]);
      if (prof) setCloudProfile(prof as Profile);
      if (roleRows?.length) {
        setRoles((roleRows as { role: AppRole }[]).map((r) => r.role));
      }
    } catch {
      // Offline / unreachable cloud -> keep sovereign local super_admin cleanly
    }
  };

  useEffect(() => {
    let mounted = true;
    const loadWorkerIdentity = async () => {
      try {
        const cfg = await getSyncNetworkConfig();
        if (mounted) setSyncCfg(cfg);
      } catch {
        // ignore
      }
    };

    // Initialize local IndexedDB immediately without waiting for network
    void ensureLocalDB()
      .then(() => loadWorkerIdentity())
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const unsubLocal = subscribeLocalDB((store) => {
      if (!store || store === "meta") {
        void loadWorkerIdentity();
      }
    });

    let subscription: { unsubscribe: () => void } | null = null;
    try {
      const authSub = supabase.auth.onAuthStateChange((_event, s) => {
        setCloudSession(s);
        setCloudUser(s?.user ?? null);
        if (s?.user) {
          setTimeout(() => void loadCloudProfile(s.user.id), 0);
        } else {
          setCloudProfile(null);
        }
      });
      subscription = authSub.data.subscription;

      supabase.auth
        .getSession()
        .then(({ data: { session: s } }) => {
          if (!mounted) return;
          setCloudSession(s);
          setCloudUser(s?.user ?? null);
          if (s?.user) void loadCloudProfile(s.user.id);
        })
        .catch(() => {
          // Offline safe
        });
    } catch {
      // Missing/unavailable Supabase configuration -> remain in local sovereign mode cleanly
    }

    return () => {
      mounted = false;
      unsubLocal();
      subscription?.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message ?? null };
  };

  const signOut = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // offline safe
    }
    setCloudSession(null);
    setCloudUser(null);
    setCloudProfile(null);
  };

  const refresh = async () => {
    if (cloudUser) await loadCloudProfile(cloudUser.id);
    try {
      setSyncCfg(await getSyncNetworkConfig());
    } catch {
      // ignore
    }
  };

  const localIdentityUser = syncCfg
    ? ({
        ...LOCAL_OWNER_USER,
        id: syncCfg.workerId || "local-owner",
        user_metadata: { name: syncCfg.workerName || "Muzaffar", role: syncCfg.workerRole },
      } as unknown as User)
    : LOCAL_OWNER_USER;

  const localIdentityProfile: Profile = syncCfg
    ? {
        id: syncCfg.workerId || "local-owner",
        name: syncCfg.workerName || "Muzaffar (Mustaqil)",
        phone: null,
        username: syncCfg.branchLabel || "MuzaffarZed",
        branch_id: null,
      }
    : LOCAL_OWNER_PROFILE;

  // Sovereign synthetic session ensures the offline/standalone APK NEVER blocks on /login!
  const effectiveUser = cloudUser ?? localIdentityUser;
  const effectiveProfile = cloudProfile ?? localIdentityProfile;
  const effectiveSession =
    cloudSession ??
    ({
      access_token: "local-sovereign-token",
      refresh_token: "local-sovereign-refresh",
      expires_in: 99999999,
      token_type: "bearer",
      user: effectiveUser,
    } as Session);

  return (
    <Ctx.Provider
      value={{
        session: effectiveSession,
        cloudSession,
        user: effectiveUser,
        profile: effectiveProfile,
        roles,
        loading,
        isSuperAdmin: true, // Mutlaq erkinlik: cheklovlar olib tashlangan
        isAutonomousMode: true,
        signIn,
        signOut,
        refresh,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
