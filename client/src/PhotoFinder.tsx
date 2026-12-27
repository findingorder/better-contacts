import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ImageUp, Search, Sparkles, X } from "lucide-react";
import { colleagueLogo, colleaguesOf, drawLogos, findContactPhoto, lookUpLogo, lookUpLogos, lookUpPeople, lookUpWikipedia, openPhotoSource, photoOrigin, photoSourceNames, searchWeb, type FoundPhoto, type PhotoCompany, type PhotoCrop, type PhotoOrigin, type PhotoSource } from "./api";
import { fittedCrop, previewImage, saveContactImage, shownImage, wholeImageCrop, withExtendedBackground, withSuggestedCrop, withTransparentBackground } from "./contactPhoto";
import { PhotoCropper } from "./PhotoCropper";
import { ContactsContext } from "./contactsContext";

/** A found image with an address to show it at, released when it is no longer shown. */
function usePhotoUrl(photo: FoundPhoto | undefined) {
  const image = photo && previewImage(photo);
  // Made and revoked by the same effect: one made while rendering was revoked by React's trial unmount in development,
  // so an image the panel opened with (Paste Image, Adjust Cropping) never showed.
  const [made, setMade] = useState<{ image: Blob; url: string }>();
  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(image);
    // eslint-disable-next-line react/set-state-in-effect -- the address is outside React, made here so it is revoked here
    setMade({ image, url });
    return () => URL.revokeObjectURL(url);
  }, [image]);
  return made && made.image === image ? made.url : undefined;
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
  if (photo.source === "linkedin") return <span className="photo-finder-origin">From {link("the LinkedIn profile")} of {photo.foundFor}</span>;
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

/**
 * Fits the round avatar to what is drawn within the crop, leaving out the background: with Add Padding, a slight margin
 * around the drawing; without, tight to it. Changing Add Padding right after a fit fits again.
 */
function FitChoice({ photo, disabled, onChange }: { photo: FoundPhoto; disabled?: boolean; onChange: (photo: FoundPhoto) => void }) {
  const [working, setWorking] = useState(false);
  const [padding, setPadding] = useState(true);
  // The last fit: the crop it started from and the crop it made, so a change of padding can fit again from the start.
  const [lastFit, setLastFit] = useState<{ from?: PhotoCrop; made: PhotoCrop }>();
  async function fit(withPadding: boolean, from = photo.crop) {
    setWorking(true);
    try {
      const crop = await fittedCrop(shownImage(photo), from, withPadding);
      if (crop) { setLastFit({ from, made: crop }); onChange({ ...photo, crop }); }
    } catch {
      // Nothing to fit to; the crop stays as it was.
    } finally {
      setWorking(false);
    }
  }
  const justFitted = lastFit !== undefined && photo.crop !== undefined && sameCrop(lastFit.made, photo.crop);
  return <div className="photo-finder-fit-row">
    <button type="button" className="photo-finder-fit" disabled={disabled || working} onClick={() => void fit(padding)}
      title="Fit the avatar circle to the image, leaving out the background">Fit</button>
    <label className="photo-finder-choice">
      <input type="checkbox" checked={padding} disabled={disabled || working} onChange={(event) => {
        setPadding(event.target.checked);
        if (justFitted) void fit(event.target.checked, lastFit.from);
      }} /> Add Padding
    </label>
  </div>;
}

function sameCrop(a: PhotoCrop, b: PhotoCrop) {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9 && Math.abs(a.size - b.size) < 1e-9;
}

function PhotoTools({ photo, disabled, onChange }: { photo: FoundPhoto; disabled?: boolean; onChange: (photo: FoundPhoto) => void }) {
  return <div className="photo-finder-tools">
    <TransparentChoice photo={photo} disabled={disabled} onChange={onChange} />
    <ExtendChoice photo={photo} disabled={disabled} onChange={onChange} />
    <FitChoice photo={photo} disabled={disabled} onChange={onChange} />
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

/** The names Find Image searches for, and where it starts: every place, or only the places for the company's logo. */
type SearchNames = { person: string; company: string; companyChanged: boolean; from: "person" | "logo" };

/** Whether an image found is a logo rather than an image of the person. */
function isLogo(photo: FoundPhoto) {
  return photo.source === "logo" || photo.kind === "logo" || Boolean(photo.drawn);
}

/** An image offered in Find Image, with an id to keep it apart from the others while it is edited. */
type Choice = FoundPhoto & { id: number };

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

/**
 * Find Image: looks in one place at a time, quickest first, and the person's face before any logo, showing only where
 * it is looking. At the first place with a hit it stops and shows each image found alone, to use or keep looking past.
 * The free places are asked in the background from the start, so going on to them is instant; the AI agent is only
 * asked when its turn comes. An image chosen opens to crop, fit, and save.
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
  // The names searched for: the contact's, until the user changes one with Update Search Name. A company name the
  // user typed is looked up by name alone, since the contact's website and email domains may be what misled the search.
  const [search, setSearch] = useState<SearchNames>(() => ({ person: person.name.trim(), company: company.name?.trim() ?? "", companyChanged: false, from: "person" }));
  const companyName = search.company;
  const name = search.person;
  const useAi = sources.includes("ai");
  // The places to look, in order: built anew only when the user changes a name to search for.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const steps = useMemo(() => makeSteps(), [search]);
  function makeSteps(): Step[] {
    if (initial) return [];
    const logoCompany: PhotoCompany = search.companyChanged ? { name: search.company } : company;
    const logoEmails = search.companyChanged ? [] : emails;
    const domain = logoCompany.website ?? "";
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
        run: (signal) => lookUpLogos("site", logoCompany, logoEmails, signal) });
      list.push({ looking: `Looking on Wikimedia Commons for the ${companyName} logo…`, name: "Wikimedia Commons", kind: "logo", free: true,
        run: (signal) => lookUpLogos("commons", logoCompany, logoEmails, signal) });
      if (useAi) {
        // The AI agent finds the website of a company whose domain is not known, and searches the web for its logo.
        list.push({ looking: `AI agent is searching the web for the ${companyName} logo…`, name: "the web, with the AI agent", kind: "logo", free: false,
          run: async (signal) => {
            const [logo, found] = await Promise.all([
              lookUpLogo(logoCompany, logoEmails, true, signal).catch(() => null), searchWeb("logo", { company: companyName, domain }, signal),
            ]);
            return logo ? [logo, ...found] : found;
          } });
      }
    }
    return list;
  }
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
  // Update Search Name: which name is being changed, and the text typed.
  const [renaming, setRenaming] = useState<{ kind: "person" | "logo"; text: string }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [fileInput, setFileInput] = useState<HTMLInputElement | null>(null);
  const nextId = useRef(initial ? 2 : 1);
  const results = useRef(new Map<number, Promise<FoundPhoto[]>>());
  /** Digests of the images offered so far, so none is shown twice. */
  const seen = useRef(new Set<string>());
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

  /** The images not offered already: the same logo is often found in several places. */
  async function unseen(photos: readonly FoundPhoto[]) {
    const fresh: FoundPhoto[] = [];
    for (const photo of photos) {
      const digest = await crypto.subtle.digest("SHA-256", await photo.image.arrayBuffer());
      const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      if (seen.current.has(key)) continue;
      seen.current.add(key);
      fresh.push(photo);
    }
    return fresh;
  }

  /** Looks in each place from `start` on, until one has a hit. */
  async function lookFrom(start: number) {
    const signal = controller.current?.signal;
    if (!signal) return;
    setRunning(true);
    for (let index = start; index < steps.length; index++) {
      setAt(index);
      const photos = await unseen((await resultsOf(index, signal)).filter((photo) => !isCurrentImage(photo)));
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
    const firstLogo = steps.findIndex((step) => step.kind === "logo");
    void lookFrom(search.from === "person" ? 0 : firstLogo < 0 ? steps.length : firstLogo);
    return () => searching.abort();
    // Runs once per Find Image, and again with each name the user types to search for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps]);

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
      .then((drawings) => { if (drawings.length === 0) setNotes((current) => [...current, "The AI agent could not draw the logo."]); offer(drawings, false, true); })
      .catch((caught: unknown) => {
        if (caught instanceof Error && caught.message === "UNAUTHENTICATED") { onUnauthenticated(); return; }
        setNotes((current) => [...current, caught instanceof Error ? caught.message : "The AI agent could not draw the logo."]);
      })
      .finally(() => setDrawing(false));
  }

  /** Opens a picture file, or a pasted image, to crop, once it is ready: until then the view stays as it was. */
  async function chooseFile(file: File, foundFor = file.name) {
    setError(undefined);
    try {
      // Read at once: a pasted image may not be readable once the paste is over.
      const image = new Blob([await file.arrayBuffer()], { type: file.type });
      const photo = await withSuggestedCrop({ image, source: "file", page: "", foundFor });
      setRenaming(undefined);
      offer([{ ...photo, crop: photo.crop ?? wholeImageCrop() }], true);
      setEditing(true);
    } catch {
      setError("Could not open that picture. Choose a JPEG, PNG, or WebP image.");
    }
  }

  // An image pasted anywhere in the app while Find Image is open, such as one copied from a web page with Copy Image,
  // opens to crop. Pasting into a text box is left alone.
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const target = event.target as HTMLElement | null;
      if (saving || target?.closest("input, textarea, [contenteditable='true']")) return;
      // Some browsers list a pasted image only among the clipboard's items, not its files.
      const file = Array.from(event.clipboardData?.files ?? []).find((item) => item.type.startsWith("image/"))
        ?? Array.from(event.clipboardData?.items ?? []).find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile()
        ?? undefined;
      if (!file) {
        if (event.clipboardData?.types.includes("text/plain")) setError("The clipboard has no image. In the browser, right-click the image and choose Copy Image, then paste.");
        return;
      }
      event.preventDefault();
      void chooseFile(file, "a pasted image");
    }
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  });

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

  /**
   * Searches again with a name the user typed: the person's name searches every place again, the company's name only
   * the places for its logo. Images already shown are not shown again.
   */
  function searchAgain(kind: "person" | "logo", typed: string) {
    setRenaming(undefined);
    setEditing(false);
    setNotes([]);
    setToReview([]);
    setAt(0);
    setRunning(true);
    if (kind === "person") {
      setFaceFound(false);
      setSearch((current) => ({ ...current, person: typed, from: "person" }));
    } else {
      setSearch((current) => ({ ...current, company: typed, companyChanged: true, from: "logo" }));
    }
  }

  /** Passes over the image shown: on to the next one found, or the next place to look, or else all those found. */
  function keepLooking() {
    const current = editing ? shown?.id : toReview[0];
    setEditing(false);
    const rest = toReview.filter((id) => id !== current);
    setToReview(rest);
    if (rest.length === 0 && at < steps.length) void lookFrom(at);
  }

  /** Uses the image shown: opened to crop and choose how it is saved. One without a crop gets one of the whole image. */
  function chooseImage(choice: Choice) {
    if (!choice.crop) {
      const crop = wholeImageCrop();
      setChoices((current) => current.map((item) => item.id === choice.id ? { ...item, crop } : item));
    }
    setSelected({ id: choice.id, byUser: true });
    setEditing(true);
  }

  const busy = running || drawing;
  const looking = drawing ? `AI agent is drawing the ${companyName} logo…` : running ? steps[at]?.looking : undefined;
  // What is being looked at now, across the whole width of the panel.
  const progress = looking && <span className="photo-picker-looking" role="status"><span className="contacts-spinner" aria-hidden="true" />{looking}</span>;

  const canLookFurther = toReview.length > 1 || at < steps.length;
  const fileInputElement = <input ref={setFileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void chooseFile(file);
  }} />;
  const label = initial?.current ? "Adjust cropping" : "Find an image";
  const closeButton = <button type="button" className="photo-picker-close" aria-label="Close" title="Close" disabled={saving} onClick={onClose}>
    <X size={16} aria-hidden="true" />
  </button>;
  const closeOnEscape = (event: React.KeyboardEvent) => { if (event.key === "Escape" && !saving) { event.stopPropagation(); onClose(); } };

  const pasteKeys = /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘V" : "Ctrl+V";

  function startRenaming(kind: "person" | "logo") {
    setRenaming({ kind, text: kind === "logo" ? companyName : name });
  }

  // Update Search Name: the name to search for instead, for the person or for the company's logo.
  const renameForm = renaming && <form className="photo-search-name" onSubmit={(event) => {
    event.preventDefault();
    const typed = renaming.text.trim();
    if (typed) searchAgain(renaming.kind, typed);
  }} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setRenaming(undefined); } }}>
    <label>
      <span>{renaming.kind === "logo" ? "Company name to search for" : "Text to search for"}</span>
      {/* eslint-disable-next-line jsx-a11y/no-autofocus -- it opens at the user's click, to type in */}
      <input type="text" autoFocus value={renaming.text} onChange={(event) => setRenaming({ ...renaming, text: event.target.value })} />
    </label>
    <div className="photo-search-name-actions">
      <button type="submit" className="photo-finder-use" disabled={!renaming.text.trim()}>Search</button>
      <button type="button" onClick={() => setRenaming(undefined)}>Cancel</button>
    </div>
  </form>;

  // An image found: shown whole, with nothing but the choice to use it or keep looking.
  if (reviewing) {
    return <div className="photo-picker photo-review" role="group" aria-label={label} onKeyDown={closeOnEscape}>
      {closeButton}
      {reviewUrl && <img className={reviewing.hasTransparency ? "photo-review-image photo-transparent" : "photo-review-image"} src={reviewUrl}
        alt="Image found for this contact" style={reviewing.background && !reviewing.hasTransparency ? { background: reviewing.background } : undefined} />}
      {renaming ? renameForm : <div className="photo-review-actions">
        <button type="button" className="photo-finder-use" onClick={() => chooseImage(reviewing)}>Use This Image</button>
        <button type="button" onClick={keepLooking}>Keep Looking</button>
        <button type="button" onClick={() => startRenaming(isLogo(reviewing) ? "logo" : "person")}>Update Search Name</button>
        <span className="photo-review-hint">Or paste an image you copied ({pasteKeys}).</span>
      </div>}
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
  // chose Keep Looking. When there is nowhere left to look: drawing the logo, or an image file.
  const nothingFound = choices.length === 0 ? "No image found." : "No more images found.";
  return <div className="photo-picker" role="group" aria-label={label} onKeyDown={closeOnEscape}>
    {closeButton}
    {fileInputElement}
    <div className="photo-finder photo-finder-searching">
      {progress || <span className="photo-finder-message">
        {`${nothingFound} ${canDraw ? "Have the AI agent draw the logo, choose an image file, or paste an image you copied." : "Choose an image file, or paste an image you copied."}`}
      </span>}
      {!busy && renaming && renameForm}
      {!busy && !renaming && <div className="photo-finder-actions">
        {canDraw && <button type="button" className="photo-picker-action" disabled={saving} title="Have the AI agent look the logo up and draw it" onClick={draw}>
          <Sparkles size={13} aria-hidden="true" /> Draw the Logo</button>}
        <button type="button" className="photo-picker-action" disabled={saving} onClick={() => fileInput?.click()}><ImageUp size={13} aria-hidden="true" /> Choose Image File…</button>
        <button type="button" className="photo-picker-action" disabled={saving}
          onClick={() => startRenaming(steps.at(-1)?.kind === "logo" && companyName ? "logo" : "person")}><Search size={13} aria-hidden="true" /> Update Search Name</button>
      </div>}
      {error && <span className="photo-finder-error" role="alert">{error}</span>}
    </div>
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
