import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ImageUp, Search, Sparkles, X } from "lucide-react";
import { colleagueLogo, colleaguesOf, drawLogos, findContactPhoto, lookUpLogo, lookUpPeople, lookUpWikipedia, openPhotoSource, photoOrigin, photoSourceNames, searchWeb, type FoundPhoto, type PhotoCompany, type PhotoOrigin, type PhotoSource } from "./api";
import { fittedCrop, preparedPhoto, previewImage, saveContactImage, shownImage, stageMargin, withExtendedBackground, withSuggestedCrop, withTransparentBackground } from "./contactPhoto";
import { PhotoCropper } from "./PhotoCropper";
import { ContactsContext } from "./contactsContext";

/** A found image with an address to show it at, released when it is no longer shown. */
function usePhotoUrl(photo: FoundPhoto | undefined) {
  const image = photo && previewImage(photo);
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
  if (photo.current) return <span className="photo-finder-origin">The contact’s current image</span>;
  if (photo.source === "file") return <span className="photo-finder-origin">From {photo.foundFor}</span>;
  if (photo.drawn) return <span className="photo-finder-origin">Drawn by the AI agent ({photo.drawn.toLowerCase()}): check it against the real logo</span>;
  if (photo.fromContact) return <span className="photo-finder-origin">Company logo from {photo.fromContact}’s contact</span>;
  if (photo.source === "web") {
    let site = photo.page;
    try { site = new URL(photo.page).hostname.replace(/^www\./, ""); } catch { /* shown as it is */ }
    return <span className="photo-finder-origin">Found by the AI agent on {link(site)}</span>;
  }
  return <span className="photo-finder-origin">
    {photo.source === "logo" ? <>Company logo from {link(photo.foundFor)}</> : <>Found on {link(photoSourceNames[photo.source as PhotoSource] ?? photo.source)} for {photo.foundFor}</>}
  </span>;
}

/** The image as it will be saved: the whole of it to crop from when it is not square, else the round avatar. */
function PhotoPreview({ photo, url, onCrop }: { photo: FoundPhoto; url: string; onCrop: (photo: FoundPhoto) => void }) {
  if (photo.crop) {
    return <PhotoCropper url={url} crop={photo.crop} background={photo.background} transparent={photo.transparent}
      staged={photo.extend && photo.extended !== undefined}
      onChange={(crop) => onCrop({ ...photo, crop })} />;
  }
  return <img className={photo.transparent ? "photo-finder-preview photo-transparent" : "photo-finder-preview"} src={url}
    alt="Image found for this contact" style={photo.background && !photo.transparent ? { background: photo.background } : undefined} />;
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

/** The choices for how the image is saved: its background, and fitting the circle to it. */
function PhotoTools({ photo, disabled, onChange }: { photo: FoundPhoto; disabled?: boolean; onChange: (photo: FoundPhoto) => void }) {
  return <div className="photo-finder-tools">
    <TransparentChoice photo={photo} disabled={disabled} onChange={onChange} />
    <ExtendChoice photo={photo} disabled={disabled} onChange={onChange} />
    <FitButton photo={photo} disabled={disabled} onChange={onChange} />
  </div>;
}

/**
 * Save the image with a transparent background: its own see-through parts kept rather than filled with white (or dark,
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

/**
 * Save the image with its background carried out to the edges of the circle, filling the room around it and any
 * blank bars along its edges, rather than a plain white or black fill.
 */
function ExtendChoice({ photo, disabled, onChange }: { photo: FoundPhoto; disabled?: boolean; onChange: (photo: FoundPhoto) => void }) {
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  async function choose(extend: boolean) {
    setFailed(false);
    if (!extend) { onChange({ ...photo, extend: false }); return; }
    setWorking(true);
    try {
      onChange(await withExtendedBackground(photo));
    } catch {
      setFailed(true);
    } finally {
      setWorking(false);
    }
  }
  return <label className="photo-finder-choice" title="Fill empty space at the edges of the circle by carrying the background outward">
    <input type="checkbox" checked={photo.extend === true} disabled={disabled || working}
      onChange={(event) => void choose(event.target.checked)} /> Extend background
    {working && <span className="photo-finder-origin"> Extending the background…</span>}
    {failed && <span className="photo-finder-error" role="alert"> Could not extend the background.</span>}
  </label>;
}

/** One place Find Image looks, in the order they are tried. */
interface Step {
  /** What is shown while it runs: "Looking on Wikipedia for Ada Lovelace…". */
  looking: string;
  /** Its short name, for the Keep searching button's hint. */
  name: string;
  kind: "person" | "logo";
  /** Free and quick, so it is started at once in the background, to be ready when its turn comes. */
  free: boolean;
  run: (signal: AbortSignal) => Promise<FoundPhoto[]>;
}

/** An image offered in Find Image, with an id to keep it apart from the others while it is edited. */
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
 * How good a choice is to start on, lowest first: a picture the user chose, then an image matched by email, then the
 * AI agent's pick from the web (it checked the company), then Wikipedia (which may only match the name); then logos, a coworker's before the website's before the web's;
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

/** The image as it would be saved, cropped and with its background, to show as a choice. */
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
 * Find Image: looks in one place at a time, quickest first, and the person's face before any logo. At the first place
 * with a hit it stops and offers what it found, with Keep searching to go on to the next place. The free places are
 * asked in the background from the start, so going on to them is instant; the AI agent is only asked when its turn
 * comes. The image selected opens below to crop, fit, and save.
 */
export function FindPhoto({ contactId, initial, person, emails, company, skip, sources, onSaved, onClose, onUnauthenticated }: {
  contactId: string;
  /** An image to offer first, such as a picture file to crop; nothing is searched for. */
  initial?: FoundPhoto;
  /** The person's name and job title, for Wikipedia and the web search. */
  person: { name: string; jobTitle?: string | null };
  emails: readonly string[];
  company: PhotoCompany;
  /** For Find a Different Image: where the contact's current image came from, so the same one is passed over. */
  skip?: Partial<PhotoOrigin>;
  sources: readonly PhotoSource[];
  onSaved: () => void;
  onClose: () => void;
  onUnauthenticated: () => void;
}) {
  const contacts = useContext(ContactsContext);
  const [choices, setChoices] = useState<Choice[]>(() => initial ? [{ ...initial, id: 1 }] : []);
  const [selected, setSelected] = useState<{ id: number; byUser: boolean } | undefined>(() => initial ? { id: 1, byUser: true } : undefined);
  const companyName = company.name?.trim() ?? "";
  const name = person.name.trim();
  const useAi = sources.includes("ai");
  // The places to look, in order: built once, since a Find Image is for one contact as it was when opened.
  const [steps] = useState<Step[]>(() => {
    if (initial) return [];
    const domain = company.website ?? "";
    const one = (find: Promise<FoundPhoto | null>) => find.then((photo) => photo ? [photo] : []);
    const list: Step[] = [];
    if (emails.length > 0 && sources.some((source) => source === "gravatar" || source === "github")) {
      list.push({ looking: "Looking on Gravatar and GitHub…", name: "Gravatar and GitHub", kind: "person", free: true,
        run: (signal) => lookUpPeople(emails, sources, signal) });
    }
    if (sources.includes("wikipedia") && name.split(/\s+/).length >= 2) {
      // Any one person with the name is offered; the user checks the article it links to.
      list.push({ looking: `Looking on Wikipedia for ${name}…`, name: "Wikipedia", kind: "person", free: true,
        run: (signal) => one(lookUpWikipedia(name, companyName, false, signal)) });
    }
    if (useAi && name.split(/\s+/).length >= 2) {
      list.push({ looking: `AI agent is searching the web for ${name}…`, name: "the web, with the AI agent", kind: "person", free: false,
        run: (signal) => searchWeb("person", { name, company: companyName, title: person.jobTitle ?? "", domain }, signal) });
    }
    if (sources.includes("logo") && companyName) {
      const colleagues = colleaguesOf(contacts, companyName, contactId);
      if (colleagues.length > 0) {
        list.push({ looking: `Looking for the ${companyName} logo on coworkers’ contacts…`, name: "coworkers’ contacts", kind: "logo", free: true,
          run: (signal) => one(colleagueLogo(colleagues, signal)) });
      }
      list.push({ looking: `Looking on ${companyName}’s website for its logo…`, name: "the company’s website", kind: "logo", free: true,
        run: (signal) => one(lookUpLogo(company, emails, false, signal)) });
      if (useAi) {
        list.push({ looking: `AI agent is searching the web for the ${companyName} logo…`, name: "the web, with the AI agent", kind: "logo", free: false,
          run: async (signal) => {
            const logo = await lookUpLogo(company, emails, true, signal);
            return logo ? [logo] : searchWeb("logo", { company: companyName, domain }, signal);
          } });
      }
    }
    return list;
  });
  // The next place to look, and whether it is being looked in now.
  const [at, setAt] = useState(0);
  const [running, setRunning] = useState(!initial);
  const [faceFound, setFaceFound] = useState(false);
  const [drawing, setDrawing] = useState(false);
  // Images found and not yet shown, best first: each is shown alone, to use or to pass over with Keep Looking.
  const [toReview, setToReview] = useState<number[]>([]);
  // Editing the chosen image (cropping it and the like) before saving.
  const [editing, setEditing] = useState(Boolean(initial));
  const [notes, setNotes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [fileInput, setFileInput] = useState<HTMLInputElement | null>(null);
  const nextId = useRef(initial ? 2 : 1);
  const results = useRef(new Map<number, Promise<FoundPhoto[]>>());
  const controller = useRef<AbortController>(undefined);
  const firstLogo = steps.findIndex((step) => step.kind === "logo");
  const pastPeople = firstLogo < 0 ? at >= steps.length : at >= firstLogo;
  const canDraw = companyName !== "" && useAi && !faceFound && pastPeople;
  const shown = choices.find((choice) => choice.id === selected?.id);
  const url = usePhotoUrl(shown);

  /**
   * Adds images as choices, and moves to the best one unless the user has picked one. Found by the search, they are
   * also queued to be shown one at a time, best first.
   */
  function offer(photos: readonly FoundPhoto[], select = false, review = false) {
    if (photos.length === 0) return;
    const added = [...photos].sort((a, b) => rank(a) - rank(b)).map((photo) => ({ ...photo, id: nextId.current++ }));
    if (review) setToReview((current) => [...current, ...added.map((choice) => choice.id)]);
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

  /** The images found at one place, asked for once; a place that fails finds nothing, and says why. */
  function resultsOf(index: number, signal: AbortSignal) {
    let found = results.current.get(index);
    if (!found) {
      const step = steps[index];
      found = step.run(signal).then((photos) => Promise.all(photos.map(withSuggestedCrop))).catch((caught: unknown) => {
        if (signal.aborted) return [];
        if (caught instanceof Error && caught.message === "UNAUTHENTICATED") { onUnauthenticated(); return []; }
        setNotes((current) => [...current, `${step.name[0].toUpperCase()}${step.name.slice(1)} did not answer${caught instanceof Error && caught.message ? `: ${caught.message}` : "."}`]);
        return [];
      });
      results.current.set(index, found);
    }
    return found;
  }

  /**
   * Whether a found image is the one the contact already has: the same Gravatar, GitHub or Wikipedia image, or the
   * same company's logo. Images from the web may differ, so they are always shown.
   */
  function isCurrentImage(photo: FoundPhoto) {
    if (!skip?.source) return false;
    const origin = photoOrigin(photo);
    if (origin.source !== skip.source) return false;
    if (origin.source === "logo") return Boolean(skip.domain) && origin.domain === skip.domain;
    return origin.source === "gravatar" || origin.source === "github" || origin.source === "wikipedia";
  }

  /** Looks in each place from `start` on, until one has a hit. */
  async function lookFrom(start: number) {
    const signal = controller.current?.signal;
    if (!signal) return;
    setRunning(true);
    for (let index = start; index < steps.length; index++) {
      setAt(index);
      const photos = (await resultsOf(index, signal)).filter((photo) => !isCurrentImage(photo));
      if (signal.aborted) return;
      if (photos.length > 0) {
        if (steps[index].kind === "person") setFaceFound(true);
        offer(photos, false, true);
        setAt(index + 1);
        setRunning(false);
        return;
      }
    }
    setAt(steps.length);
    setRunning(false);
  }

  useEffect(() => {
    if (initial) return;
    const searching = new AbortController();
    controller.current = searching;
    results.current = new Map();
    // The free places are asked at once, so each is ready when its turn comes.
    steps.forEach((step, index) => { if (step.free) void resultsOf(index, searching.signal); });
    void lookFrom(0);
    return () => searching.abort();
    // Runs once per Find Image; the drawer gives each its own key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function update(photo: FoundPhoto) {
    if (!shown) return;
    setChoices((current) => current.map((choice) => choice.id === shown.id ? { ...photo, id: shown.id } : choice));
    setSelected({ id: shown.id, byUser: true });
  }

  function draw() {
    setDrawing(true);
    const domain = company.website ?? choices.find((choice) => choice.source === "logo")?.foundFor ?? "";
    drawLogos(companyName, domain)
      .then((drawings) => Promise.all(drawings.map(withSuggestedCrop)))
      .then((drawings) => { if (drawings.length === 0) setNotes((current) => [...current, "The AI agent could not draw the logo."]); offer(drawings, true); })
      .catch((caught: unknown) => {
        if (caught instanceof Error && caught.message === "UNAUTHENTICATED") { onUnauthenticated(); return; }
        setNotes((current) => [...current, caught instanceof Error ? caught.message : "The AI agent could not draw the logo."]);
      })
      .finally(() => setDrawing(false));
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
      await saveContactImage(contactId, photo);
      onSaved();
      onClose();
    } catch (caught) {
      if (caught instanceof Error && caught.message === "UNAUTHENTICATED") { onUnauthenticated(); return; }
      setError(caught instanceof Error ? caught.message : "Could not save the image. Try again.");
      setSaving(false);
    }
  }

  const reviewing = editing ? undefined : choices.find((choice) => choice.id === toReview[0]);
  const reviewUrl = usePhotoUrl(reviewing);

  /** Passes over the image shown: on to the next one found, or the next place to look, or else all those found. */
  function keepLooking() {
    setEditing(false);
    const rest = toReview.slice(1);
    setToReview(rest);
    if (rest.length === 0 && at < steps.length) void lookFrom(at);
  }

  /** Uses the image shown: opened to crop and choose how it is saved. One without a crop gets one of the whole image. */
  function chooseImage(choice: Choice) {
    if (!choice.crop) {
      const margin = stageMargin / (1 + 2 * stageMargin);
      const crop = { x: margin, y: margin, size: 1 - 2 * margin };
      setChoices((current) => current.map((item) => item.id === choice.id ? { ...item, crop } : item));
    }
    setSelected({ id: choice.id, byUser: true });
    setEditing(true);
  }

  const groups = groupOrder.map((group) => ({ group, items: choices.filter((choice) => groupOf(choice) === group).sort((a, b) => rank(a) - rank(b)) }))
    .filter(({ items }) => items.length > 0);
  const busy = running || drawing;
  const looking = drawing ? `AI agent is drawing the ${companyName} logo…` : running ? steps[at]?.looking : undefined;
  const next = !running && at < steps.length ? steps[at] : undefined;
  // What is being looked at now, or the button to look further.
  // What is being looked at now, across the whole width of the panel.
  const progress = looking && <span className="photo-picker-looking" role="status"><span className="contacts-spinner" aria-hidden="true" />{looking}</span>;
  const keepSearching = next && <button type="button" className="photo-picker-more" disabled={saving} title={`Next: ${next.name}`}
    onClick={() => void lookFrom(at)}><Search size={13} aria-hidden="true" /> Keep searching</button>;

  const canLookFurther = toReview.length > 1 || at < steps.length;
  const fileInputElement = <input ref={setFileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) { setEditing(true); void chooseFile(file); }
  }} />;
  const label = initial?.current ? "Adjust cropping" : "Find an image";
  const closeButton = <button type="button" className="photo-picker-close" aria-label="Close" title="Close" disabled={saving} onClick={onClose}>
    <X size={16} aria-hidden="true" />
  </button>;
  const closeOnEscape = (event: React.KeyboardEvent) => { if (event.key === "Escape" && !saving) { event.stopPropagation(); onClose(); } };

  // An image found: shown whole, with nothing but the choice to use it or keep looking.
  if (reviewing) {
    return <div className="photo-picker photo-review" role="group" aria-label={label} onKeyDown={closeOnEscape}>
      {closeButton}
      {reviewUrl && <img className={reviewing.hasTransparency ? "photo-review-image photo-transparent" : "photo-review-image"} src={reviewUrl}
        alt="Image found for this contact" style={reviewing.background && !reviewing.hasTransparency ? { background: reviewing.background } : undefined} />}
      <div className="photo-review-actions">
        <button type="button" className="photo-finder-use" onClick={() => chooseImage(reviewing)}>Use This Image</button>
        <button type="button" onClick={keepLooking}>Keep Looking</button>
      </div>
    </div>;
  }

  // The chosen image, to crop and adjust before saving.
  if (editing && shown && url) {
    return <div className="photo-picker" role="group" aria-label={label} onKeyDown={closeOnEscape}>
      {closeButton}
      <div className="photo-finder">
        <PhotoPreview photo={shown} url={url} onCrop={update} />
        <div className="photo-finder-body">
          <PhotoOrigin photo={shown} />
          {shown.note && <span className="photo-finder-origin">AI: {shown.note}</span>}
          <PhotoTools photo={shown} disabled={saving} onChange={update} />
          {error && <span className="photo-finder-error" role="alert">{error}</span>}
          <div className="photo-finder-actions">
            <button type="button" className="photo-finder-use" disabled={saving} onClick={() => void accept(shown)}>{saving ? "Saving…" : "Use this image"}</button>
            {!initial && canLookFurther && <button type="button" disabled={saving} onClick={keepLooking}>Keep Looking</button>}
          </div>
        </div>
      </div>
      {fileInputElement}
    </div>;
  }

  // Still looking: nothing but what is being looked at now, the same whether the search has just started or the user
  // chose Keep Looking. Done: every image found to choose from, with drawing and picture files.
  return <div className="photo-picker" role="group" aria-label={label} onKeyDown={closeOnEscape}>
    {closeButton}
    {!busy && <div className="photo-picker-strip" role="listbox" aria-label="Images to choose from">
      {groups.map(({ group, items }) => <div className="photo-picker-group" key={group}>
        <span className="photo-picker-group-name">{groupNames[group]}</span>
        <div className="photo-picker-row">
          {items.map((choice) => <ChoiceThumb key={choice.id} photo={choice} selected={choice.id === shown?.id} disabled={saving}
            onSelect={() => setSelected({ id: choice.id, byUser: true })} />)}
        </div>
      </div>)}
      <div className="photo-picker-group">
        <span className="photo-picker-group-name">More</span>
        <div className="photo-picker-row">
          {canDraw && !drawing && <button type="button" className="photo-choice photo-choice-action" disabled={saving}
            title="Have the AI agent look the logo up and draw it" onClick={draw}><Sparkles size={16} aria-hidden="true" /><span>Draw</span></button>}
          <button type="button" className="photo-choice photo-choice-action" disabled={saving} title="Choose a picture file"
            onClick={() => fileInput?.click()}><ImageUp size={16} aria-hidden="true" /><span>File</span></button>
        </div>
      </div>
    </div>}
    {fileInputElement}
    {shown && url && !busy ? <div className="photo-finder">
      <PhotoPreview photo={shown} url={url} onCrop={update} />
      <div className="photo-finder-body">
        <PhotoOrigin photo={shown} />
        {shown.note && <span className="photo-finder-origin">AI: {shown.note}</span>}
        <PhotoTools photo={shown} disabled={saving} onChange={update} />
        {error && <span className="photo-finder-error" role="alert">{error}</span>}
        <div className="photo-finder-actions">
          <button type="button" className="photo-finder-use" disabled={saving} onClick={() => void accept(shown)}>{saving ? "Saving…" : "Use this image"}</button>
          {keepSearching}
        </div>
      </div>
    </div> : <div className="photo-finder">
      {progress || <span className="photo-finder-message">{canDraw ? "No image or logo found. Draw the logo with the AI agent, or choose a picture file." : "No image or logo found. Choose a picture file."}</span>}
      {keepSearching}
      {error && <span className="photo-finder-error" role="alert">{error}</span>}
    </div>}

    {notes.length > 0 && !busy && <div className="photo-picker-notes">{notes.map((note, index) => <span key={index}>{note}</span>)}</div>}
  </div>;
}

/**
 * On a new contact: looks for an image as email addresses are filled in, and offers it to save with the contact.
 * `onChange` gets the image to save, or `undefined` when there is none or it was declined.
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
  // The crop and background chosen for the image found.
  const [edited, setEdited] = useState<{ photo: FoundPhoto; changes: Pick<FoundPhoto, "crop" | "transparent" | "cutout" | "extend" | "extended"> }>();
  const addresses = emails.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")).join(",");
  const companyKey = [company.name?.trim() ?? "", company.website?.trim() ?? ""].join(",");
  const lookFor = addresses || company.name?.trim() ? `${sources.join(",")}|${addresses}|${companyKey}|${person.trim()}` : "";

  useEffect(() => {
    if (!lookFor) return;
    const controller = new AbortController();
    // Waits for typing to pause, so each keystroke in an address is not looked up.
    const timer = window.setTimeout(() => {
      // Never the AI agent here: this runs on its own as the form is filled in.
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
  const edit = (next: FoundPhoto) => { if (photo) setEdited({ photo, changes: { crop: next.crop, transparent: next.transparent, cutout: next.cutout, extend: next.extend, extended: next.extended } }); };
  useEffect(() => { onChange(use ? chosen : undefined); }, [onChange, chosen, use]);
  const url = usePhotoUrl(chosen);

  if (!photo || !chosen || !url) return null;
  return <div className="photo-finder photo-finder-new">
    <PhotoPreview photo={chosen} url={url} onCrop={edit} />
    <div className="photo-finder-body">
      <PhotoOrigin photo={photo} />
      <PhotoTools photo={chosen} onChange={edit} />
      <label className="photo-finder-choice">
        <input type="checkbox" checked={use} onChange={(event) => setDeclined(event.target.checked ? undefined : photo)} /> Save this image with the contact
      </label>
    </div>
  </div>;
}
