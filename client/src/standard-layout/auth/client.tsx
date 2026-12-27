import { createContext, useCallback, useContext, useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import "../lib/styles.css";
import { resolveTheme } from "../lib/theme";
import type { WorkbenchTheme } from "../lib/types";

export interface AuthUser {
  name: string | null;
  username: string | null;
}

export interface MicrosoftAuthSetup {
  configured: boolean;
  applicationName: string;
  defaultRedirectUri: string;
  scopes: string[];
  authorityUrl: string;
  instructions: string[];
}

export type AuthenticationState =
  | { status: "loading"; user: null; setup: null; error: null }
  | { status: "setup-required"; user: null; setup: MicrosoftAuthSetup; error: null }
  | { status: "authenticated"; user: AuthUser; setup: null; error: null }
  | { status: "unauthenticated"; user: null; setup: null; error: string | null };

export type AuthContextValue = AuthenticationState & {
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  markUnauthenticated: () => void;
  configure: (configuration: { clientId: string; tenantId: string; redirectUri: string }) => Promise<void>;
  loginUrl: string;
};

export interface AuthProviderProps {
  children: ReactNode;
  basePath?: string;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function fetchAuthenticationState(basePath: string): Promise<AuthenticationState> {
  try {
    const response = await fetch(`${basePath}/status`);
    if (response.status === 428) {
      const setup = await response.json() as MicrosoftAuthSetup;
      return { status: "setup-required", user: null, setup, error: null };
    }
    if (!response.ok) throw new Error("Unable to check authentication status");
    const result = await response.json() as { loggedIn: boolean; name: string | null; username: string | null };
    return result.loggedIn
      ? { status: "authenticated", user: { name: result.name, username: result.username }, setup: null, error: null }
      : { status: "unauthenticated", user: null, setup: null, error: null };
  } catch (error) {
    return { status: "unauthenticated", user: null, setup: null, error: error instanceof Error ? error.message : "Authentication failed" };
  }
}

export function AuthProvider({ children, basePath = "/auth" }: AuthProviderProps) {
  const [state, setState] = useState<AuthenticationState>({ status: "loading", user: null, setup: null, error: null });

  const refresh = useCallback(async () => {
    setState({ status: "loading", user: null, setup: null, error: null });
    setState(await fetchAuthenticationState(basePath));
  }, [basePath]);

  useEffect(() => {
    let active = true;
    void fetchAuthenticationState(basePath).then((nextState) => {
      if (active) setState(nextState);
    });
    return () => { active = false; };
  }, [basePath]);

  const signOut = useCallback(async () => {
    const response = await fetch(`${basePath}/logout`, { method: "POST" });
    if (!response.ok) throw new Error("Unable to sign out");
    setState({ status: "unauthenticated", user: null, setup: null, error: null });
  }, [basePath]);

  const markUnauthenticated = useCallback(() => {
    setState({ status: "unauthenticated", user: null, setup: null, error: null });
  }, []);

  const configure = useCallback(async (configuration: { clientId: string; tenantId: string; redirectUri: string }) => {
    const response = await fetch(`${basePath}/setup`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(configuration),
    });
    if (!response.ok) {
      const result = await response.json().catch(() => null) as { error?: string } | null;
      throw new Error(result?.error ?? "Unable to save Microsoft authentication settings");
    }
    setState({ status: "unauthenticated", user: null, setup: null, error: null });
  }, [basePath]);

  const value = useMemo<AuthContextValue>(() => ({
    ...state,
    refresh,
    signOut,
    markUnauthenticated,
    configure,
    loginUrl: `${basePath}/login`,
  }), [basePath, configure, markUnauthenticated, refresh, signOut, state]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthProvider");
  return value;
}

export interface AuthGateProps {
  children: ReactNode;
  logo?: ReactNode;
  appName: string;
  headline?: string;
  signInLabel?: string;
  loadingLabel?: string;
  theme?: WorkbenchTheme;
}

function authTheme(theme: WorkbenchTheme) {
  const resolved = resolveTheme(theme);
  const source = resolved.style as Record<string, string | undefined>;
  return {
    className: resolved.className,
    style: {
      ...resolved.style,
      "--fo-auth-bg": source["--fo-status-background"] ?? source["--fo-editor"],
      "--fo-auth-panel": source["--fo-sidebar"],
      "--fo-auth-border": source["--fo-editor-group-border"],
      "--fo-auth-text": source["--fo-editor-foreground"] ?? source["--fo-text"],
    } as CSSProperties,
  };
}

export function AuthGate({ children, logo, appName, headline = "Welcome back.", signInLabel = "Sign in with Microsoft", loadingLabel = "Loading", theme = "system" }: AuthGateProps) {
  const auth = useAuth();
  const presentation = authTheme(theme);
  if (auth.status === "loading") {
    return <div className={`fo-auth-screen ${presentation.className}`} style={presentation.style}><div className="fo-auth-loading">{loadingLabel}</div></div>;
  }
  if (auth.status === "unauthenticated") {
    return <div className={`fo-auth-screen ${presentation.className}`} style={presentation.style}><main className="fo-auth-panel">{logo && <div className="fo-auth-logo">{logo}</div>}<div><p className="fo-auth-app-name">{appName}</p><h1>{headline}</h1></div>{auth.error && <p className="fo-auth-error">{auth.error}</p>}<a href={auth.loginUrl} className="fo-auth-button">{signInLabel}</a></main></div>;
  }
  if (auth.status === "setup-required") {
    return <EntraSetup auth={auth} logo={logo} theme={theme} />;
  }
  return children;
}

function EntraSetup({ auth, logo, theme }: { auth: AuthContextValue & { status: "setup-required" }; logo?: ReactNode; theme: WorkbenchTheme }) {
  const [clientId, setClientId] = useState("");
  const [tenantId, setTenantId] = useState("");
  const [redirectUri, setRedirectUri] = useState(auth.setup.defaultRedirectUri);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const presentation = authTheme(theme);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await auth.configure({ clientId: clientId.trim(), tenantId: tenantId.trim(), redirectUri: redirectUri.trim() });
      window.location.assign(auth.loginUrl);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Unable to save configuration");
      setSaving(false);
    }
  }

  return (
    <div className={`fo-auth-screen fo-setup-screen ${presentation.className}`} style={presentation.style}>
      <main className="fo-setup-panel">
        <header className="fo-setup-header">{logo && <div className="fo-auth-logo">{logo}</div>}<div><p className="fo-auth-app-name">First-run setup</p><h1>Connect {auth.setup.applicationName} to Microsoft</h1><p>Register this local app in Microsoft Entra, then provide its identifiers below.</p></div></header>
        <section className="fo-setup-instructions" aria-labelledby="fo-setup-steps"><h2 id="fo-setup-steps">Microsoft Entra setup</h2><ol>{auth.setup.instructions.map((instruction) => <li key={instruction}>{instruction}</li>)}</ol><a href={auth.setup.authorityUrl} target="_blank" rel="noreferrer">Open Microsoft Entra admin center ↗</a></section>
        <section className="fo-setup-requirements"><div><span>Redirect URI</span><code>{auth.setup.defaultRedirectUri}</code></div><div><span>Delegated permissions</span><ul>{auth.setup.scopes.map((scope) => <li key={scope}><code>{scope.split("/").at(-1)}</code></li>)}</ul></div></section>
        <form className="fo-setup-form" onSubmit={submit}>
          <label><span>Application (client) ID</span><input value={clientId} onChange={(event) => setClientId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" required autoComplete="off" /></label>
          <label><span>Directory (tenant) ID</span><input value={tenantId} onChange={(event) => setTenantId(event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" required autoComplete="off" /></label>
          <label><span>Redirect URI</span><input value={redirectUri} onChange={(event) => setRedirectUri(event.target.value)} type="url" required /></label>
          {error && <p className="fo-auth-error" role="alert">{error}</p>}
          <button type="submit" className="fo-auth-button" disabled={saving}>{saving ? "Saving…" : "Save and sign in with Microsoft"}</button>
        </form>
        <p className="fo-setup-security">Configuration is stored only on this machine with owner-only file permissions. No client secret is required.</p>
      </main>
    </div>
  );
}
