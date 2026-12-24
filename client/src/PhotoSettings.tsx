import type { PhotoSource } from "./api";

const sources: { value: PhotoSource; label: string; description: string }[] = [
  {
    value: "gravatar", label: "Gravatar",
    description: "Images people publish for their email address. Gravatar is sent a scrambled form of the address, not the address itself.",
  },
  {
    value: "github", label: "GitHub",
    description: "The profile picture of a GitHub account that shows exactly this address as its public email. GitHub is sent the address itself.",
  },
  {
    value: "wikipedia", label: "Wikipedia",
    description: "The image on Wikipedia and Wikidata of a notable person with the contact’s name. New contacts only get one when the entry names their company; Find image offers any match to check. Wikipedia is sent the name and company.",
  },
  {
    value: "logo", label: "Company logos",
    description: "When no image of the person is found, the icon their company publishes on its own website. The site comes from the contact’s business home page or work email address.",
  },
  {
    value: "ai", label: "Search the web with the AI agent",
    description: "In Find image, the AI agent set up under Settings → AI agent searches the web for images of the person and their company’s logo, looks at what it finds, and offers the ones it judges right, best first. It can also draw a logo, and find a company’s website. It is sent the contact’s name, job title, and company, never their email address. It is sent the company’s website when known. This needs a Claude model, and each search is billed to your AI account.",
  },
];

/** Where images are looked up for contacts without one. */
export function PhotoSettings({ enabled, onChange }: {
  enabled: readonly PhotoSource[];
  onChange: (source: PhotoSource, on: boolean) => void;
}) {
  return <section className="contacts-settings-page" aria-labelledby="photo-settings-heading">
    <div className="contacts-settings">
      <section className="settings-group">
        <h2 id="photo-settings-heading">Contact images</h2>
        <div className="contacts-setting-label" id="photo-sources-label">Look for images on</div>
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
          Images are looked for when you add a contact, and when you choose Find image on a contact without one. Nothing is saved until you accept an image, which is then stored on the Outlook contact.
        </p>
      </section>
    </div>
  </section>;
}
