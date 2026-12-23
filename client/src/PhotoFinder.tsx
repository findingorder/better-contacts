import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Building2, ImageUp, Sparkles, UserRoundSearch } from "lucide-react";
import { colleagueLogo, colleaguesOf, drawLogos, findContactPhoto, findNewerLogo, lookUpLogo, lookUpPeople, lookUpWikipedia, openPhotoSource, photoOrigin, photoSourceNames, saveContactPhoto, searchWeb, type FoundPhoto, type PhotoCompany, type PhotoSource } from "./api";
import { fittedCrop, preparedPhoto, shownImage, withSuggestedCrop, withTransparentBackground } from "./contactPhoto";
import { PhotoCropper } from "./PhotoCropper";
import { ContactsContext } from "./contactsContext";

/** A found photo with an address to show it at, released when it is no longer shown. */
function usePhotoUrl(photo: FoundPhoto | undefined) {
  const image = photo && shownImage(photo);
  const url = useMemo(() => image && URL.createObjectURL(image), [image]);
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
  if (photo.source === "file") return <span className="photo-finder-origin">From {photo.foundFor}</span>;
  if (photo.drawn) return <span className="photo-finder-origin">Drawn by the AI model ({photo.drawn.toLowerCase()}): check it against the real logo</span>;
  if (photo.fromContact) return <span className="photo-finder-origin">Company logo from {photo.fromContact}’s contact</span>;
  if (photo.source === "web") {
    let site = photo.page;
    try { site = new URL(photo.page).hostname.replace(/^www\./, ""); } catch { /* shown as it is */ }
    return <span className="photo-finder-origin">Found by the AI model on {link(site)}</span>;
  }
  return <span className="photo-finder-origin">
    {photo.source === "logo" ? <>Company logo from {link(photo.foundFor)}</> : <>Found on {link(photoSourceNames[photo.source as PhotoSource] ?? photo.source)} for {photo.foundFor}</>}
  </span>;
}

/** The photo as it will be saved: the whole of it to crop from when it is not square, else the round avatar. */
function PhotoPreview({ photo, url, onCrop }: { photo: FoundPhoto; url: string; onCrop: (photo: FoundPhoto) => void }) {
  if (photo.crop) {
    return <PhotoCropper url={url} crop={photo.crop} background={photo.background} transparent={photo.transparent}
      onChange={(crop) => onCrop({ ...photo, crop })} />;
  }
  return <img className={photo.transparent ? "photo-finder-preview photo-transparent" : "photo-finder-preview"} src={url}
    alt="Photo found for this contact" style={photo.background && !photo.transparent ? { background: photo.background } : undefined} />;
}

/** Fits the round avatar to what is drawn within the crop, leaving out the background. */
function FitButton({ photo, disabled, onChange }: { photo: FoundPhoto; disabled?: boolean; onChange: (photo: FoundPhoto) => void }) {
  const [working, setWorking] = useState(false);
  async function fit() {
    setWorking(true);
    try {
      const crop = await fittedCrop(shownImage(photo), photo.crop);
      if (crop) onChange({ ...photo, crop });
    } catch {
      // Nothing to fit to; the crop stays as it was.
    } finally {
      setWorking(false);
    }
  }
  return <button type="button" className="photo-finder-fit" disabled={disabled || working} onClick={() => void fit()}
    title="Fit the avatar circle to the image, leaving out the background">Fit</button>;
}

/** The choices for how the photo is saved: its background, and fitting the circle to it. */
function PhotoTools({ photo, disabled, onChange }: { photo: FoundPhoto; disabled?: boolean; onChange: (photo: FoundPhoto) => void }) {
  return <div className="photo-finder-tools">
    <TransparentChoice photo={photo} disabled={disabled} onChange={onChange} />
    <FitButton photo={photo} disabled={disabled} onChange={onChange} />
  </div>;
}

/**
 * Save the photo with a transparent background: its own see-through parts kept rather than filled with white (or dark,
 * for a light logo), or, for an image without any, its plain background taken out.
 */
function TransparentChoice({ photo, disabled, onChange }: { photo: FoundPhoto; disabled?: boolean; onChange: (photo: FoundPhoto) => void }) {
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  async function choose(transparent: boolean) {
    setFailed(false);
    if (!transparent) { onChange({ ...photo, transparent: false }); return; }
    setWorking(true);
    try {
      onChange(await withTransparentBackground(photo));
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
    }
  }
  return <label className="photo-finder-choice">
    <input type="checkbox" checked={photo.transparent === true} disabled={disabled || working}
      onChange={(event) => void choose(event.target.checked)} /> Transparent background
    {working && <span className="photo-finder-origin"> Taking out the background…</span>}
    {failed && <span className="photo-finder-error" role="alert"> Could not take out the background.</span>}
  </label>;
}

/** A place Find photo looks in, and how that search went. */
interface Place {
  id: number;
  label: string;
  kind: "person" | "logo" | "other";
  /** "held": logos found but kept back, since a photo of the person was found. */
  status: "searching" | "found" | "none" | "held" | "failed";
  count?: number;
  message?: string;
}

const placeMarks: Record<Exclude<Place["status"], "searching">, string> = { found: "✓", held: "✓", none: "–", failed: "!" };

function placeStatus(place: Place) {
  if (place.status === "searching") return "searching…";
  if (place.status === "none") return "nothing found";
  if (place.status === "failed") return place.message ? `did not work: ${place.message}` : "did not work";
  const found = place.count === 1 ? "1 found" : `${place.count ?? 0} found`;
  return place.status === "held" ? `${found}, kept back since a photo of the person was found` : found;
}

/** A photo offered in Find photo, with an id to keep it apart from the others while it is edited. */
type Choice = FoundPhoto & { id: number };

type ChoiceGroup = "person" | "logo" | "drawn" | "file";

function groupOf(photo: FoundPhoto): ChoiceGroup {
  if (photo.source === "file") return "file";
  if (photo.drawn) return "drawn";
  if (photo.source === "logo" || photo.kind === "logo") return "logo";
  return "person";
}

const groupNames: Record<ChoiceGroup, string> = { person: "Person", logo: "Company logo", drawn: "AI drawings", file: "Your picture" };
const groupOrder: readonly ChoiceGroup[] = ["file", "person", "logo", "drawn"];

/**
 * How good a choice is to start on, lowest first: a picture the user chose, then a photo matched by email, then the
 * AI model's pick from the web (it checked the company), then Wikipedia (which may only match the name); then logos, a coworker's before the website's before the web's;
 * drawings last.
 */
function rank(photo: FoundPhoto) {
  if (photo.source === "file") return 0;
  if (photo.source === "gravatar" || photo.source === "github") return 1;
  if (photo.source === "web" && photo.kind === "person" && photo.aiPick) return 2;
  if (photo.source === "wikipedia") return 3;
  if (photo.source === "web" && photo.kind === "person") return 4;
  if (photo.fromContact) return 5;
  if (photo.source === "logo" && !photo.drawn) return 6;
  if (photo.source === "web") return photo.aiPick ? 7 : 8;
  return 9;
}

/** The photo as it would be saved, cropped and with its background, to show as a choice. */
function usePreparedUrl(photo: FoundPhoto) {
  const [prepared, setPrepared] = useState<{ photo: FoundPhoto; url: string }>();
  useEffect(() => {
    let url: string | undefined;
    let stale = false;
    preparedPhoto(photo).then((image) => {
      if (stale) return;
      url = URL.createObjectURL(image);
      setPrepared({ photo, url });
    }).catch(() => { /* the raw image is shown instead */ });
    return () => { stale = true; if (url) URL.revokeObjectURL(url); };
  }, [photo]);
  return prepared?.photo === photo ? prepared.url : undefined;
}

/** A choice, small and round, as the avatar would show it. */
function ChoiceThumb({ photo, selected, disabled, onSelect }: { photo: FoundPhoto; selected: boolean; disabled?: boolean; onSelect: () => void }) {
  const raw = usePhotoUrl(photo);
  const prepared = usePreparedUrl(photo);
  const url = prepared ?? raw;
  const label = photo.drawn ? `AI drawing: ${photo.drawn}` : photo.source === "file" ? photo.foundFor
    : photo.source === "web" ? `Found on the web${photo.note ? `: ${photo.note}` : ""}` : photo.fromContact ? `From ${photo.fromContact}’s contact`
      : photo.source === "logo" ? `Logo from ${photo.foundFor}` : `${photoSourceNames[photo.source as PhotoSource] ?? photo.source}`;
  return <button type="button" role="option" aria-selected={selected} className="photo-choice" disabled={disabled} title={label} aria-label={label}
    onClick={onSelect}>
    {url && <img src={url} alt="" className={photo.transparent ? "photo-transparent" : undefined}
      style={!prepared && photo.background && !photo.transparent ? { background: photo.background } : undefined} />}
    {photo.aiPick && <span className="photo-choice-badge" aria-hidden="true">AI</span>}
  </button>;
}

/**
 * Find photo: every source is asked at once, and each photo found joins a strip of choices as it arrives, grouped by
 * what it is. The one selected opens below to crop, fit, and save. With an AI model set up that can search the web, it
 * looks for the person and the company's logo as a person would, and picks among what it finds.
 */
export function FindPhoto({ contactId, mode, initial, person, emails, company, logoDomain, sources, onSaved, onClose, onUnauthenticated }: {
  contactId: string;
  mode: "photo" | "newer-logo";
  /** A photo to offer first, such as a picture file to crop; nothing is searched for. */
  initial?: FoundPhoto;
  /** The person's name and job title, for Wikipedia and the web search. */
  person: { name: string; jobTitle?: string | null };
  emails: readonly string[];
  company: PhotoCompany;
  /** For Find newer logo: the domain of the company whose logo the avatar shows. */
  logoDomain?: string;
  sources: readonly PhotoSource[];
  onSaved: () => void;
  onClose: () => void;
  onUnauthenticated: () => void;
}) {
  const contacts = useContext(ContactsContext);
  const [choices, setChoices] = useState<Choice[]>(() => initial ? [{ ...initial, id: 1 }] : []);
  const [selected, setSelected] = useState<{ id: number; byUser: boolean } | undefined>(() => initial ? { id: 1, byUser: true } : undefined);
  // What is still being searched, for the "searching" tile.
  const [places, setPlaces] = useState<Place[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [fileInput, setFileInput] = useState<HTMLInputElement | null>(null);
  const nextId = useRef(initial ? 2 : 1);
  // The person's face comes first: logos found while the person is still being searched for are held back, and offered
  // only once every person source is done and none found a face.
  const fallback = useRef({ personPending: 0, faceFound: false, logoDone: true, logos: [] as FoundPhoto[], settled: false });
  // Logos held back because a face was found, offered on asking.
  const [heldLogos, setHeldLogos] = useState<FoundPhoto[]>([]);
  const [noFace, setNoFace] = useState(mode === "newer-logo");
  const companyName = company.name?.trim() ?? "";
  const name = person.name.trim();
  const useAi = sources.includes("ai");
  const canDraw = companyName !== "" && useAi && noFace;
  const shown = choices.find((choice) => choice.id === selected?.id);
  const url = usePhotoUrl(shown);

  /** Adds photos as choices, and moves to the best one unless the user has picked one. */
  function offer(photos: readonly FoundPhoto[], select = false) {
    if (photos.length === 0) return;
    const added = photos.map((photo) => ({ ...photo, id: nextId.current++ }));
    setChoices((current) => {
      const all = [...current, ...added];
      setSelected((now) => {
        if (select) return { id: added[0].id, byUser: true };
        if (now?.byUser) return now;
        const best = [...all].sort((a, b) => rank(a) - rank(b))[0];
        return best ? { id: best.id, byUser: false } : now;
      });
      return all;
    });
  }

  /**
   * Once every person source is done: with no face found, offers the logos found, or has the AI model search the web
   * for one; with a face, keeps the logos for the Logo tile.
   */
  function settle(signal?: AbortSignal) {
    const state = fallback.current;
    if (state.settled || state.personPending > 0 || !state.logoDone) return;
    state.settled = true;
    if (state.faceFound) {
      setHeldLogos(state.logos);
      setPlaces((current) => current.map((place) => place.kind === "logo" && place.status === "found" ? { ...place, status: "held" } : place));
      return;
    }
    setNoFace(true);
    if (state.logos.length > 0) offer(state.logos);
    else if (useAi && companyName && sources.includes("logo")) {
      // Only now, with no face and no logo found, is the AI model paid to find the company's website or logo.
      search(`The web, searched by the AI model, for the ${companyName} logo`, async () => {
        const logo = await lookUpLogo(company, emails, true, signal);
        return logo ? [logo] : searchWeb("logo", { company: companyName, domain: logoDomain ?? company.website ?? "" }, signal);
      }, signal);
    }
  }

  /**
   * Runs one search, showing it as pending until it is done. A person search's photos are offered at once; a logo
   * search's wait for `settle`.
   */
  function search(label: string, run: () => Promise<FoundPhoto[]>, signal?: AbortSignal, kind: Place["kind"] = "other") {
    const placeId = nextId.current++;
    const report = (change: Partial<Place>) => setPlaces((current) => current.map((place) => place.id === placeId ? { ...place, ...change } : place));
    setPlaces((current) => [...current, { id: placeId, label, kind, status: "searching" }]);
    if (kind === "person") fallback.current.personPending += 1;
    if (kind === "logo") fallback.current.logoDone = false;
    run().then((photos) => Promise.all(photos.map(withSuggestedCrop)))
      .then((photos) => {
        if (signal?.aborted) return;
        report({ status: photos.length > 0 ? "found" : "none", count: photos.length });
        if (kind === "logo") { fallback.current.logos.push(...photos); return; }
        if (kind === "person" && photos.length > 0) fallback.current.faceFound = true;
        offer(photos);
      })
      .catch((caught: unknown) => {
        if (signal?.aborted) return;
        if (caught instanceof Error && caught.message === "UNAUTHENTICATED") { onUnauthenticated(); return; }
        // A source that fails is noted, and the others go on.
        report({ status: "failed", message: caught instanceof Error ? caught.message : undefined });
      })
      .finally(() => {
        if (signal?.aborted) return;
        if (kind === "person") fallback.current.personPending -= 1;
        if (kind === "logo") fallback.current.logoDone = true;
        if (kind !== "other") settle(signal);
      });
  }

  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    const { signal } = controller;
    const domain = logoDomain ?? company.website ?? "";
    if (mode === "newer-logo") {
      if (logoDomain) search(`Wikidata, for a newer ${companyName || logoDomain} logo`, async () => { const logo = await findNewerLogo(logoDomain, companyName, signal); return logo ? [logo] : []; }, signal);
      if (useAi && companyName) search(`The web, searched by the AI model, for a newer ${companyName} logo`, () => searchWeb("logo", { company: companyName, domain }, signal), signal);
      return () => controller.abort();
    }
    // A fresh start, also when React runs this twice in development.
    fallback.current = { personPending: 0, faceFound: false, logoDone: true, logos: [], settled: false };
    search("Gravatar and GitHub, by email address", () => lookUpPeople(emails, sources, signal), signal, "person");
    if (sources.includes("wikipedia") && name) {
      // Any one person with the name is offered; the user checks the article it links to.
      search(`Wikipedia, for ${name}`, async () => { const found = await lookUpWikipedia(name, companyName, false, signal); return found ? [found] : []; }, signal, "person");
    }
    if (useAi && name.split(/\s+/).length >= 2) {
      search(`The web, searched by the AI model, for ${name}`, () => searchWeb("person", { name, company: companyName, title: person.jobTitle ?? "", domain }, signal), signal, "person");
    }
    if (sources.includes("logo") && companyName) {
      search(`The company’s website, for the ${companyName} logo`, async () => {
        const [shared, own] = await Promise.all([
          colleagueLogo(colleaguesOf(contacts, companyName, contactId), signal),
          lookUpLogo(company, emails, false, signal),
        ]);
        return [shared, own].filter((logo): logo is FoundPhoto => logo !== null);
      }, signal, "logo");
    }
    settle(signal);
    return () => controller.abort();
    // Runs once per Find photo; the drawer gives each its own key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function update(photo: FoundPhoto) {
    if (!shown) return;
    setChoices((current) => current.map((choice) => choice.id === shown.id ? { ...photo, id: shown.id } : choice));
    setSelected({ id: shown.id, byUser: true });
  }

  function draw() {
    search(`The AI model, drawing the ${companyName} logo`, async () => {
      const domain = logoDomain ?? company.website ?? choices.find((choice) => choice.source === "logo")?.foundFor ?? "";
      return drawLogos(companyName, domain);
    });
  }

  async function chooseFile(file: File) {
    try {
      offer([await withSuggestedCrop({ image: file, source: "file", page: "", foundFor: file.name })], true);
    } catch {
      setError("Could not open that picture. Choose a JPEG, PNG, or WebP image.");
    }
  }

  async function accept(photo: FoundPhoto) {
    setSaving(true);
    setError(undefined);
    try {
      await saveContactPhoto(contactId, await preparedPhoto(photo), photoOrigin(photo));
      onSaved();
      onClose();
    } catch (caught) {
      if (caught instanceof Error && caught.message === "UNAUTHENTICATED") { onUnauthenticated(); return; }
      setError(caught instanceof Error ? caught.message : "Could not save the photo. Try again.");
      setSaving(false);
    }
  }

  const groups = groupOrder.map((group) => ({ group, items: choices.filter((choice) => groupOf(choice) === group).sort((a, b) => rank(a) - rank(b)) }))
    .filter(({ items }) => items.length > 0);
  const pending = places.filter((place) => place.status === "searching");
  const searching = pending.length > 0;
  const drawing = pending.some((place) => place.label.startsWith("The AI model, drawing"));

  return <div className="photo-picker" role="group" aria-label={mode === "newer-logo" ? "Find a newer logo" : "Find a photo"}>
    <div className="photo-picker-strip" role="listbox" aria-label="Photos to choose from">
      {groups.map(({ group, items }) => <div className="photo-picker-group" key={group}>
        <span className="photo-picker-group-name">{groupNames[group]}</span>
        <div className="photo-picker-row">
          {items.map((choice) => <ChoiceThumb key={choice.id} photo={choice} selected={choice.id === shown?.id} disabled={saving}
            onSelect={() => setSelected({ id: choice.id, byUser: true })} />)}
        </div>
      </div>)}
      <div className="photo-picker-group">
        <span className="photo-picker-group-name">{searching ? "Searching" : "More"}</span>
        <div className="photo-picker-row">
          {searching && <span className="photo-choice photo-choice-pending" role="status" title={`Still searching: ${pending.map((place) => place.label).join("; ")}`}
            aria-label="Still searching"><span className="contacts-spinner" aria-hidden="true" /></span>}
          {heldLogos.length > 0 && <button type="button" className="photo-choice photo-choice-action" disabled={saving}
            title="A photo of the person was found, so the company logo is not offered unless you ask"
            onClick={() => { offer(heldLogos, true); setHeldLogos([]); }}><Building2 size={16} aria-hidden="true" /><span>Logo</span></button>}
          {canDraw && !drawing && <button type="button" className="photo-choice photo-choice-action" disabled={saving}
            title="Have the AI model look the logo up and draw it" onClick={draw}><Sparkles size={16} aria-hidden="true" /><span>Draw</span></button>}
          <button type="button" className="photo-choice photo-choice-action" disabled={saving} title="Choose a picture file"
            onClick={() => fileInput?.click()}><ImageUp size={16} aria-hidden="true" /><span>File</span></button>
        </div>
      </div>
      <input ref={setFileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void chooseFile(file);
      }} />
    </div>
    {shown && url ? <div className="photo-finder">
      <PhotoPreview photo={shown} url={url} onCrop={update} />
      <div className="photo-finder-body">
        <PhotoOrigin photo={shown} />
        {shown.note && <span className="photo-finder-origin">AI: {shown.note}</span>}
        <PhotoTools photo={shown} disabled={saving} onChange={update} />
        {error && <span className="photo-finder-error" role="alert">{error}</span>}
        <div className="photo-finder-actions">
          <button type="button" className="photo-finder-use" disabled={saving} onClick={() => void accept(shown)}>{saving ? "Saving…" : "Use this photo"}</button>
          <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div> : <div className="photo-finder" role="status">
      <span className="photo-finder-message">{searching ? <><UserRoundSearch size={15} aria-hidden="true" /> Looking for photos in {pending.length === 1 ? "one place" : `${pending.length} places`}…</>
        : mode === "newer-logo" ? "No newer logo found." : canDraw ? "No photo or logo found. Draw the logo with the AI model, or choose a picture file." : "No photo or logo found. Choose a picture file."}</span>
      {error && <span className="photo-finder-error" role="alert">{error}</span>}
      <button type="button" onClick={onClose}>{searching ? "Cancel" : "Close"}</button>
    </div>}
    {/* Each place searched and how it went: while searching, and afterwards when it explains a fallback to the logo, or an empty or failed search. */}
    {places.length > 0 && (searching || !shown || (noFace && mode === "photo") || places.some((place) => place.status === "failed")) && <ul className="photo-picker-places" aria-label="Where photos are looked for">
      {places.map((place) => <li key={place.id} className={`photo-picker-place is-${place.status}`}>
        {place.status === "searching" ? <span className="contacts-spinner" aria-hidden="true" /> : <span className="photo-picker-place-mark" aria-hidden="true">{placeMarks[place.status]}</span>}
        <span>{place.label}</span>
        <span className="photo-picker-place-status">{placeStatus(place)}</span>
      </li>)}
    </ul>}
  </div>;
}

/**
 * On a new contact: looks for a photo as email addresses are filled in, and offers it to save with the contact.
 * `onChange` gets the photo to save, or `undefined` when there is none or it was declined.
 */
export function NewContactPhoto({ emails, person, company, sources, onChange }: {
  emails: readonly string[];
  /** The person's full name, for Wikipedia. */
  person: string;
  company: PhotoCompany;
  sources: readonly PhotoSource[];
  onChange: (photo: FoundPhoto | undefined) => void;
}) {
  const contacts = useContext(ContactsContext);
  const [found, setFound] = useState<{ key: string; photo: FoundPhoto | null }>();
  const [declined, setDeclined] = useState<FoundPhoto>();
  // The crop and background chosen for the photo found.
  const [edited, setEdited] = useState<{ photo: FoundPhoto; changes: Pick<FoundPhoto, "crop" | "transparent" | "cutout"> }>();
  const addresses = emails.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")).join(",");
  const companyKey = [company.name?.trim() ?? "", company.website?.trim() ?? ""].join(",");
  const lookFor = addresses || company.name?.trim() ? `${sources.join(",")}|${addresses}|${companyKey}|${person.trim()}` : "";

  useEffect(() => {
    if (!lookFor) return;
    const controller = new AbortController();
    // Waits for typing to pause, so each keystroke in an address is not looked up.
    const timer = window.setTimeout(() => {
      // Never the AI model here: this runs on its own as the form is filled in.
      findContactPhoto(emails, sources, { company, person: person.trim(), colleagues: colleaguesOf(contacts, company.name), signal: controller.signal })
        .then((photo) => photo && withSuggestedCrop(photo))
        .then((photo) => { if (!controller.signal.aborted) setFound({ key: lookFor, photo }); })
        .catch(() => { if (!controller.signal.aborted) setFound({ key: lookFor, photo: null }); });
    }, 700);
    return () => { controller.abort(); window.clearTimeout(timer); };
    // The key stands for the addresses and sources.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookFor]);

  const photo = found && found.key === lookFor ? found.photo ?? undefined : undefined;
  const use = photo !== undefined && declined !== photo;
  const changes = photo && edited?.photo === photo ? edited.changes : undefined;
  const chosen = useMemo(() => photo && (changes ? { ...photo, ...changes } : photo), [photo, changes]);
  const edit = (next: FoundPhoto) => { if (photo) setEdited({ photo, changes: { crop: next.crop, transparent: next.transparent, cutout: next.cutout } }); };
  useEffect(() => { onChange(use ? chosen : undefined); }, [onChange, chosen, use]);
  const url = usePhotoUrl(chosen);

  if (!photo || !chosen || !url) return null;
  return <div className="photo-finder photo-finder-new">
    <PhotoPreview photo={chosen} url={url} onCrop={edit} />
    <div className="photo-finder-body">
      <PhotoOrigin photo={photo} />
      <PhotoTools photo={chosen} onChange={edit} />
      <label className="photo-finder-choice">
        <input type="checkbox" checked={use} onChange={(event) => setDeclined(event.target.checked ? undefined : photo)} /> Save this photo with the contact
      </label>
    </div>
  </div>;
}
