import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, FileText, Folder, HardDrive, House, LoaderCircle, X } from "lucide-react";
import { fetchFilePlaces, fetchFolder, fileContentUrl, fileThumbnailUrl, openLocalFile, type FilePlace, type FilePlaces, type FolderEntry, type FolderListing } from "./api";
import { pdfThumbnail } from "./scanImages";

/** The folder the picker last showed, so the next card opens where the last one was. */
const LAST_FOLDER_KEY = "betterContacts.cardPickerFolder";
const SORT_KEY = "betterContacts.cardPickerSort";
/** Twice the tile's width, for sharp thumbnails on high-density screens, when the system has no thumbnail. */
const THUMBNAIL_EDGE = 400;
/** PDFs drawn at once, so a folder of many PDFs does not stall the app. */
const MAX_DRAWING = 2;

type Sort = "newest" | "name";

const thumbnails = new Map<string, Promise<string>>();
let drawing = 0;
const waiting: (() => void)[] = [];

/** A PDF's first page as an object URL, drawn here when the system has no thumbnail; kept for the session. */
function pdfThumbnailUrl(entry: FolderEntry): Promise<string> {
  const key = `${entry.path}\n${entry.modified}`;
  let thumbnail = thumbnails.get(key);
  if (!thumbnail) {
    thumbnail = (async () => {
      if (drawing >= MAX_DRAWING) await new Promise<void>((resolve) => waiting.push(resolve));
      drawing++;
      try {
        return URL.createObjectURL(await pdfThumbnail(fileContentUrl(entry.path), THUMBNAIL_EDGE));
      } finally {
        drawing--;
        waiting.shift()?.();
      }
    })();
    thumbnail.catch(() => thumbnails.delete(key));
    thumbnails.set(key, thumbnail);
  }
  return thumbnail;
}

function sorted(entries: FolderEntry[], sort: Sort) {
  const byName = (a: FolderEntry, b: FolderEntry) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  return [...entries].sort((a, b) => {
    if ((a.kind === "folder") !== (b.kind === "folder")) return a.kind === "folder" ? -1 : 1;
    return sort === "newest" && a.kind !== "folder" ? b.modified - a.modified || byName(a, b) : byName(a, b);
  });
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Chooses a business card scan from this computer, showing PDFs and images as large thumbnails. The system file
 * dialogs differ between platforms and some can only list names, so the picker is part of the app.
 */
export function FilePicker({ onPick, onSystemDialog, onClose }: {
  onPick: (file: File) => void;
  /** Closes the picker and opens the system file dialog instead. */
  onSystemDialog: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [places, setPlaces] = useState<FilePlaces>();
  const [folder, setFolder] = useState<string>();
  const [listing, setListing] = useState<FolderListing>();
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [opening, setOpening] = useState(false);
  const [sort, setSort] = useState<Sort>(() => localStorage.getItem(SORT_KEY) === "name" ? "name" : "newest");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchFilePlaces().then((result) => {
      if (cancelled) return;
      setPlaces(result);
      setFolder(localStorage.getItem(LAST_FOLDER_KEY) ?? result.start ?? undefined);
    }).catch((reason: unknown) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not find your folders.");
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!folder) return;
    const controller = new AbortController();
    fetchFolder(folder, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setListing(result);
      setError(undefined);
      setSelected(undefined);
      localStorage.setItem(LAST_FOLDER_KEY, result.path);
      gridRef.current?.scrollTo({ top: 0 });
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      // The folder remembered from last time may be gone, or on a drive that is not plugged in.
      if (folder === localStorage.getItem(LAST_FOLDER_KEY) && places?.start && folder !== places.start) {
        localStorage.removeItem(LAST_FOLDER_KEY);
        setFolder(places.start);
        return;
      }
      setError(reason instanceof Error ? reason.message : "Could not open the folder.");
    });
    return () => controller.abort();
  }, [folder, places]);

  function changeSort(next: Sort) {
    setSort(next);
    localStorage.setItem(SORT_KEY, next);
  }

  async function pick(entry: FolderEntry) {
    if (opening) return;
    setOpening(true);
    setError(undefined);
    try {
      onPick(await openLocalFile(entry));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `Could not open ${entry.name}.`);
      setOpening(false);
    }
  }

  function activate(entry: FolderEntry) {
    if (entry.kind === "folder") setFolder(entry.path);
    else void pick(entry);
  }

  /** Arrow keys move between tiles, row by row as the grid wraps. */
  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const tiles = Array.from(gridRef.current?.querySelectorAll<HTMLButtonElement>(".file-picker-tile") ?? []);
    const index = tiles.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const columns = Math.max(1, Math.round((gridRef.current?.clientWidth ?? 0) / tiles[0].offsetWidth) || 1);
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[event.key];
    if (step == null) return;
    event.preventDefault();
    const next = tiles[Math.min(tiles.length - 1, Math.max(0, index + step))];
    next.focus();
    next.click();
  }

  const entries = listing ? sorted(listing.entries, sort) : [];
  const chosen = entries.find((entry) => entry.path === selected && entry.kind !== "folder");

  const placeButton = (place: FilePlace, icon: ReactNode) => <li key={place.path}>
    <button type="button" className={listing?.path === place.path ? "current" : undefined} aria-current={listing?.path === place.path || undefined}
      onClick={() => setFolder(place.path)} title={place.path}>{icon}<span>{place.name}</span></button>
  </li>;

  return <dialog className="file-picker" ref={dialogRef} aria-labelledby="file-picker-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
    <header className="file-picker-header">
      <h2 id="file-picker-title">Choose a business card</h2>
      <button type="button" className="file-picker-close" aria-label="Close" onClick={onClose}><X size={18} /></button>
    </header>
    <div className="file-picker-body">
      <nav className="file-picker-places" aria-label="Places">
        {places && <>
          <ul>{places.places.map((place) => placeButton(place, place.name === "Home" ? <House size={15} /> : <Folder size={15} />))}</ul>
          {places.drives.length > 0 && <><h3>Drives</h3><ul>{places.drives.map((place) => placeButton(place, <HardDrive size={15} />))}</ul></>}
        </>}
      </nav>
      <div className="file-picker-main">
        <div className="file-picker-toolbar">
          <ol className="file-picker-crumbs" aria-label="Folder path">
            {listing?.crumbs.map((crumb, index) => <li key={crumb.path}>
              {index > 0 && <ChevronRight size={13} aria-hidden="true" />}
              <button type="button" onClick={() => setFolder(crumb.path)} aria-current={index === listing.crumbs.length - 1 ? "location" : undefined}>{crumb.name}</button>
            </li>)}
          </ol>
          <label className="file-picker-sort">Sort
            <select value={sort} onChange={(event) => changeSort(event.target.value as Sort)}>
              <option value="newest">Newest first</option>
              <option value="name">Name</option>
            </select>
          </label>
        </div>
        <div className="file-picker-grid" ref={gridRef} role="listbox" aria-label={listing ? `Files in ${listing.crumbs.at(-1)?.name ?? "folder"}` : "Files"}
          onKeyDown={moveFocus}>
          {!listing && !error && <p className="file-picker-message" role="status">Loading…</p>}
          {listing && !entries.length && <p className="file-picker-message">No folders, PDFs, or images here.</p>}
          {entries.map((entry) => <button key={entry.path} type="button" role="option" aria-selected={entry.path === selected}
            className="file-picker-tile" title={entry.name}
            onClick={() => setSelected(entry.path)} onDoubleClick={() => activate(entry)}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); activate(entry); } }}>
            <Thumbnail entry={entry} />
            <span className="file-picker-name">{entry.name}</span>
            {entry.kind !== "folder" && <span className="file-picker-date">{dateFormat.format(entry.modified)}</span>}
          </button>)}
          {listing?.truncated && <p className="file-picker-message">This folder holds more files than can be shown. Only the newest are listed.</p>}
        </div>
      </div>
    </div>
    <footer className="file-picker-footer">
      <button type="button" className="file-picker-system" onClick={onSystemDialog}>System dialog…</button>
      {error && <p className="file-picker-error" role="alert">{error}</p>}
      <button type="button" onClick={onClose}>Cancel</button>
      <button type="button" className="primary" disabled={!chosen || opening} onClick={() => chosen && void pick(chosen)}>
        {opening ? <><LoaderCircle size={14} className="file-picker-spin" /> Opening…</> : "Open"}
      </button>
    </footer>
  </dialog>;
}

/**
 * The operating system's thumbnail of a PDF or image, which its file manager has usually already made. When it has
 * none, a PDF's first page is drawn here and an image is shown from the file itself.
 */
function Thumbnail({ entry }: { entry: FolderEntry }) {
  const [fallback, setFallback] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [usingFallback, setUsingFallback] = useState(false);

  function showFallback() {
    if (usingFallback) { setFailed(true); return; }
    setUsingFallback(true);
    if (entry.kind === "image") setFallback(fileContentUrl(entry.path));
    else pdfThumbnailUrl(entry).then(setFallback, () => setFailed(true));
  }

  const src = entry.kind === "folder" ? undefined : usingFallback ? fallback : fileThumbnailUrl(entry.path, entry.modified);
  return <span className="file-picker-thumbnail" aria-hidden="true">
    {entry.kind === "folder" ? <Folder size={56} strokeWidth={1.25} />
      : src && !failed ? <img src={src} alt="" loading="lazy" decoding="async" onError={showFallback} />
      : <FileText size={48} strokeWidth={1.25} />}
    {entry.kind === "pdf" && <span className="file-picker-badge">PDF</span>}
  </span>;
}
