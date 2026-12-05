import { useState } from "react";
import { useAuth } from "@finding-order/standard-layout/auth/client";

export function AccountSettings() {
  const { user, loginUrl, signOut } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const name = user?.name || user?.username || "Microsoft account";

  async function leave(next?: string) {
    setError(undefined);
    setBusy(true);
    try {
      await signOut();
      if (next) window.location.assign(next);
    } catch {
      setError("Could not sign out. Try again.");
      setBusy(false);
    }
  }

  return <section className="contacts-settings-page" aria-labelledby="account-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group account-settings">
        <h2 id="account-settings-heading">Account</h2>
        <div className="account-card">
          <span className="account-initial" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>
          <div className="account-identity">
            <strong>{name}</strong>
            {user?.username && user.username !== name && <span>{user.username}</span>}
            <span className="account-provider">Microsoft 365 · Outlook.com · Exchange</span>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="account-actions">
          <button type="button" disabled={busy} onClick={() => leave(`${loginUrl}?account=choose`)}>Use a different account</button>
          <button type="button" disabled={busy} onClick={() => leave()}>Sign out</button>
        </div>
        <p className="account-note">Your email address, password, and any verification codes are entered on Microsoft’s own sign-in page. Better Contacts never sees them. It keeps only a sign-in token on this computer, and signing out deletes it.</p>
      </section>
    </div>
  </section>;
}
