import { useEffect, useState } from "react";
import { fetchAppInfo, openWebAddress } from "./api";

const repository = "https://github.com/findingorder/better-contacts";
const license = `${repository}/blob/main/LICENSE`;
const notices = `${repository}/blob/main/THIRD-PARTY-NOTICES.txt`;
const agplPage = "https://www.gnu.org/licenses/agpl-3.0.html";

/** The version, where the source is, and the copyright and license. */
export function AboutSettings() {
  const [version, setVersion] = useState<string>();
  useEffect(() => {
    fetchAppInfo().then((info) => setVersion(info.version)).catch(() => undefined);
  }, []);
  const link = (url: string, text: string) =>
    <button type="button" className="about-settings-link" onClick={() => void openWebAddress(url)}>{text}</button>;

  return <section className="contacts-settings-page" aria-labelledby="about-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group about-settings">
        <h2 id="about-settings-heading">About Better Contacts</h2>
        <p className="about-settings-version">Version {version ?? "…"}</p>
        <p>Source code: {link(repository, "github.com/findingorder/better-contacts")}</p>
        <p>Copyright © 2026 Finding Order Software LLC.</p>
        <p>
          Better Contacts is free software: you can redistribute it and/or modify it under the terms of
          the {link(agplPage, "GNU Affero General Public License")} as published by the Free Software Foundation, either
          version 3 of the License, or (at your option) any later version. It is distributed WITHOUT ANY WARRANTY. See
          the {link(license, "full license")} for details.
        </p>
        <p>It includes open-source packages by others, under {link(notices, "their own licenses")}.</p>
      </section>
    </div>
  </section>;
}
