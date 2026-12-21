import type { PhotoSource } from "./api";

const sources: { value: PhotoSource; label: string; description: string }[] = [
  {
    value: "gravatar", label: "Gravatar",
    description: "Photos people publish for their email address. Gravatar is sent a scrambled form of the address, not the address itself.",
  },
  {
    value: "github", label: "GitHub",
    description: "The profile picture of a GitHub account that shows exactly this address as its public email. GitHub is sent the address itself.",
  },
  {
    value: "logo", label: "Company logos",
    description: "When no photo of the person is found, the icon their company publishes on its own website. The site comes from the contact’s business home page or work email address.",
  },
  {
    value: "ai", label: "Ask the AI model for company websites",
    description: "When you choose Find photo and the contact has no web address or work email, the AI model chosen under AI model is asked for the company’s website. Only the company name is sent. Each request is billed to your AI account.",
  },
];

/** Where photos are looked up for contacts without one. */
export function PhotoSettings({ enabled, onChange }: {
  enabled: readonly PhotoSource[];
  onChange: (source: PhotoSource, on: boolean) => void;
}) {
  return <section className="contacts-settings-page" aria-labelledby="photo-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group">
        <h2 id="photo-settings-heading">Contact photos</h2>
        <div className="contacts-setting-label" id="photo-sources-label">Look for photos on</div>
        <div className="card-settings-choices" role="group" aria-labelledby="photo-sources-label">
          {sources.map((source) => {
            // Asking for a website only helps find a logo.
            const unavailable = source.value === "ai" && !enabled.includes("logo");
            return <label key={source.value} className={enabled.includes(source.value) && !unavailable ? "selected" : undefined}>
            <input type="checkbox" checked={enabled.includes(source.value) && !unavailable} disabled={unavailable}
              onChange={(event) => onChange(source.value, event.target.checked)} />
            <span><strong>{source.label}</strong><span>{source.description}</span></span>
          </label>;
          })}
        </div>
        <p className="card-settings-note">
          Photos are looked for when you add a contact, and when you choose Find photo on a contact without one. Nothing is saved until you accept a photo, which is then stored on the Outlook contact.
        </p>
      </section>
    </div>
  </section>;
}
