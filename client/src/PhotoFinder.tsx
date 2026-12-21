import { useEffect, useMemo, useState } from "react";
import { UserRoundSearch } from "lucide-react";
import { findContactPhoto, openPhotoSource, photoSourceNames, saveContactPhoto, type FoundPhoto, type PhotoCompany, type PhotoSource } from "./api";
import { preparedPhoto } from "./contactPhoto";

/** A found photo with an address to show it at, released when it is no longer shown. */
function usePhotoUrl(photo: FoundPhoto | undefined) {
  const url = useMemo(() => photo && URL.createObjectURL(photo.image), [photo]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

/**
 * "Found on Gravatar for ada@example.com" or "Company logo from acme.com", with the page it came from one click away
 * to check whose it is.
 */
function PhotoOrigin({ photo }: { photo: FoundPhoto }) {
  const link = (label: string) => photo.page
    ? <button type="button" className="photo-finder-link" title={photo.page} onClick={() => void openPhotoSource(photo.page)}>{label}</button>
    : label;
  return <span className="photo-finder-origin">
    {photo.source === "logo" ? <>Company logo from {link(photo.foundFor)}</> : <>Found on {link(photoSourceNames[photo.source])} for {photo.foundFor}</>}
  </span>;
}

function sourceList(sources: readonly PhotoSource[]) {
  return sources.filter((source) => source !== "ai").map((source) => photoSourceNames[source]).join(" or ");
}

type Search =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "found"; photo: FoundPhoto }
  | { status: "saving"; photo: FoundPhoto }
  | { status: "none" }
  | { status: "failed"; message: string; photo?: FoundPhoto };

/**
 * For a contact without a photo: looks one up from its email addresses when asked, and saves it to the contact only
 * when accepted.
 */
export function FindPhoto({ contactId, emails, company, sources, onSaved, onUnauthenticated }: {
  contactId: string;
  emails: readonly string[];
  company: PhotoCompany;
  sources: readonly PhotoSource[];
  onSaved: () => void;
  onUnauthenticated: () => void;
}) {
  const [search, setSearch] = useState<Search>({ status: "idle" });
  const shown = "photo" in search ? search.photo : undefined;
  const url = usePhotoUrl(shown);

  async function find() {
    setSearch({ status: "searching" });
    try {
      // Asked for, so the AI model may be used to find the company's website.
      const photo = await findContactPhoto(emails, sources, { company, allowAi: true });
      setSearch(photo ? { status: "found", photo } : { status: "none" });
    } catch {
      setSearch({ status: "failed", message: "Could not look for a photo. Try again." });
    }
  }

  async function accept(photo: FoundPhoto) {
    setSearch({ status: "saving", photo });
    try {
      await saveContactPhoto(contactId, await preparedPhoto(photo));
      onSaved();
    } catch (error) {
      if (error instanceof Error && error.message === "UNAUTHENTICATED") { onUnauthenticated(); return; }
      setSearch({ status: "failed", photo, message: error instanceof Error ? error.message : "Could not save the photo. Try again." });
    }
  }

  if (search.status === "idle" || search.status === "searching") {
    return <div className="photo-finder">
      <button type="button" className="photo-finder-find" disabled={search.status === "searching"} onClick={() => void find()}
        title={`Look for a photo on ${sourceList(sources)}`}>
        <UserRoundSearch size={15} aria-hidden="true" /> {search.status === "searching" ? "Looking for a photo…" : "Find photo"}
      </button>
    </div>;
  }
  if (search.status === "none") {
    return <div className="photo-finder" role="status">
      <span className="photo-finder-message">No photo found on {sourceList(sources)}.</span>
      <button type="button" className="photo-finder-dismiss" onClick={() => setSearch({ status: "idle" })}>OK</button>
    </div>;
  }
  return <div className="photo-finder" role="status">
    {url && <img className="photo-finder-preview" src={url} alt="Photo found for this contact" />}
    <div className="photo-finder-body">
      {shown && <PhotoOrigin photo={shown} />}
      {search.status === "failed" && <span className="photo-finder-error" role="alert">{search.message}</span>}
      <div className="photo-finder-actions">
        {shown && <button type="button" className="photo-finder-use" disabled={search.status === "saving"} onClick={() => void accept(shown)}>
          {search.status === "saving" ? "Saving…" : "Use this photo"}</button>}
        <button type="button" disabled={search.status === "saving"} onClick={() => setSearch({ status: "idle" })}>{shown ? "Not this one" : "OK"}</button>
      </div>
    </div>
  </div>;
}

/**
 * On a new contact: looks for a photo as email addresses are filled in, and offers it to save with the contact.
 * `onChange` gets the photo to save, or `undefined` when there is none or it was declined.
 */
export function NewContactPhoto({ emails, company, sources, onChange }: {
  emails: readonly string[];
  company: PhotoCompany;
  sources: readonly PhotoSource[];
  onChange: (photo: FoundPhoto | undefined) => void;
}) {
  const [found, setFound] = useState<{ key: string; photo: FoundPhoto | null }>();
  const [declined, setDeclined] = useState<FoundPhoto>();
  const addresses = emails.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")).join(",");
  const companyKey = [company.name?.trim() ?? "", company.website?.trim() ?? ""].join(",");
  const lookFor = addresses || company.name?.trim() ? `${sources.join(",")}|${addresses}|${companyKey}` : "";

  useEffect(() => {
    if (!lookFor) return;
    const controller = new AbortController();
    // Waits for typing to pause, so each keystroke in an address is not looked up.
    const timer = window.setTimeout(() => {
      // Never the AI model here: this runs on its own as the form is filled in.
      findContactPhoto(emails, sources, { company, signal: controller.signal })
        .then((photo) => { if (!controller.signal.aborted) setFound({ key: lookFor, photo }); })
        .catch(() => { if (!controller.signal.aborted) setFound({ key: lookFor, photo: null }); });
    }, 700);
    return () => { controller.abort(); window.clearTimeout(timer); };
    // The key stands for the addresses and sources.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookFor]);

  const photo = found && found.key === lookFor ? found.photo ?? undefined : undefined;
  const use = photo !== undefined && declined !== photo;
  useEffect(() => { onChange(use ? photo : undefined); }, [onChange, photo, use]);
  const url = usePhotoUrl(photo);

  if (!photo || !url) return null;
  return <div className="photo-finder photo-finder-new">
    <img className="photo-finder-preview" src={url} alt="Photo found for this contact" />
    <div className="photo-finder-body">
      <PhotoOrigin photo={photo} />
      <label className="photo-finder-choice">
        <input type="checkbox" checked={use} onChange={(event) => setDeclined(event.target.checked ? undefined : photo)} /> Save this photo with the contact
      </label>
    </div>
  </div>;
}
