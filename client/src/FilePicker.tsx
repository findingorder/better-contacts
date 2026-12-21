import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronRight, FileText, Folder, HardDrive, House, LoaderCircle, X } from "lucide-react";
import { fetchFilePickerSession, fetchFilePlaces, fetchFolder, fileContentUrl, filePickerOutcomeUrl, fileThumbnailUrl, folderIconUrl, openLocalFile, reportFilePicker, uploadToFilePicker, type FilePlace, type FilePlaces, type FolderEntry, type FolderListing } from "./api";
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
 * dialogs differ between platforms and some can only list names, so the picker is part of the app. This is its
 * content, shown in a window of its own ({@link FilePickerWindow}) or, failing that, a dialog ({@link FilePicker}).
 */
function FilePickerPanel({ onChoose, onSystemDialog, onCancel }: {
  /** Takes the chosen file; the picker shows "Opening…" until it settles, and the error if it fails. */
  onChoose: (entry: FolderEntry) => Promise<void>;
  onSystemDialog: () => void;
  onCancel: () => void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [places, setPlaces] = useState<FilePlaces>();
  const [folder, setFolder] = useState<string>();
  const [listing, setListing] = useState<FolderListing>();
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [opening, setOpening] = useState(false);
  const [sort, setSort] = useState<Sort>(() => localStorage.getItem(SORT_KEY) === "name" ? "name" : "newest");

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
      await onChoose(entry);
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

  return <>
    <div className="file-picker-body">
      <nav className="file-picker-places" aria-label="Places">
        {places && <>
          <ul>{places.places.map((place) => placeButton(place, <FolderIcon path={place.path} size={18} fallback={place.name === "Home" ? <House size={15} /> : <Folder size={15} />} />))}</ul>
          {places.drives.length > 0 && <><h3>Drives</h3><ul>{places.drives.map((place) => placeButton(place, <FolderIcon path={place.path} size={18} fallback={<HardDrive size={15} />} />))}</ul></>}
        </>}
      </nav>
      <div className="file-picker-main">
        <div className="file-picker-toolbar">
          <ol className="file-picker-crumbs" aria-label="Folder path">
            {listing?.crumbs.map((crumb, index) => <li key={crumb.path}>
              {index > 0 && <ChevronRight size={13} aria-hidden="true" />}
              <button type="button" title={crumb.path} onClick={() => setFolder(crumb.path)} aria-current={index === listing.crumbs.length - 1 ? "location" : undefined}>{crumb.name}</button>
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
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="button" className="primary" disabled={!chosen || opening} onClick={() => chosen && void pick(chosen)}>
        {opening ? <><LoaderCircle size={14} className="file-picker-spin" /> Opening…</> : "Open"}
      </button>
    </footer>
  </>;
}

/** The picker as a dialog inside the main window, for when it cannot have a window of its own. */
export function FilePicker({ onPick, onSystemDialog, onClose }: {
  onPick: (file: File) => void;
  /** Closes the picker and opens the system file dialog instead. */
  onSystemDialog: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog className="file-picker" ref={dialogRef} aria-labelledby="file-picker-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}>
    <header className="file-picker-header">
      <h2 id="file-picker-title">Choose a business card</h2>
      <button type="button" className="file-picker-close" aria-label="Close" onClick={onClose}><X size={18} /></button>
    </header>
    <FilePickerPanel onChoose={async (entry) => onPick(await openLocalFile(entry))} onSystemDialog={onSystemDialog} onCancel={onClose} />
  </dialog>;
}

const cardFileTypes = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

/**
 * The picker in a window of its own, which can be moved and resized. It reports the file chosen to the server, and
 * the main window, waiting there, makes the contact from it.
 */
export function FilePickerWindow({ id }: { id: string }) {
  const [ready, setReady] = useState(false);
  const [closedMessage, setClosedMessage] = useState<string>();
  const [uploadError, setUploadError] = useState<string>();
  const finished = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = "Choose a business card";
    fetchFilePickerSession(id).then(({ theme }) => {
      for (const [name, value] of Object.entries(theme)) document.documentElement.style.setProperty(name, value);
      setReady(true);
    }).catch((reason: unknown) => setClosedMessage(reason instanceof Error ? reason.message : "This file picker has been closed."));
    // Closing a browser popup is the same as Cancel. The desktop app also notices its window closing.
    const cancelOnClose = () => { if (!finished.current) navigator.sendBeacon(filePickerOutcomeUrl(id), JSON.stringify({ path: null })); };
    window.addEventListener("pagehide", cancelOnClose);
    return () => window.removeEventListener("pagehide", cancelOnClose);
  }, [id]);

  async function finish(report: () => Promise<void>) {
    finished.current = true;
    try {
      await report();
    } catch (reason) {
      finished.current = false;
      throw reason;
    }
    // The desktop app closes its window itself; a browser popup closes here.
    window.close();
  }

  const cancel = () => void finish(() => reportFilePicker(id, null)).catch(() => window.close());

  if (closedMessage) return <div className="file-picker file-picker-window"><p className="file-picker-closed">{closedMessage}</p></div>;
  if (!ready) return <div className="file-picker file-picker-window" />;
  return <div className="file-picker file-picker-window" onKeyDown={(event) => { if (event.key === "Escape") cancel(); }}>
    <FilePickerPanel onChoose={(entry) => finish(() => reportFilePicker(id, entry.path))}
      onSystemDialog={() => inputRef.current?.click()} onCancel={cancel} />
    {uploadError && <p className="file-picker-upload-error" role="alert">{uploadError}</p>}
    <input ref={inputRef} type="file" accept="application/pdf,.pdf,image/jpeg,image/png,image/webp" hidden onChange={(event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      if (!cardFileTypes.includes(file.type) && !file.name.toLowerCase().endsWith(".pdf")) return;
      setUploadError(undefined);
      void finish(() => uploadToFilePicker(id, file))
        .catch((reason: unknown) => setUploadError(reason instanceof Error ? reason.message : `Could not open ${file.name}.`));
    }} />
  </div>;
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
    {entry.kind === "folder" ? <FolderIcon path={entry.path} size={112} fallback={<Folder size={56} strokeWidth={1.25} />} />
      : src && !failed ? <img src={src} alt="" loading="lazy" decoding="async" onError={showFallback} />
      : <FileText size={48} strokeWidth={1.25} />}
    {entry.kind === "pdf" && <span className="file-picker-badge">PDF</span>}
  </span>;
}

/** The operating system's icon for a folder, as its file manager shows it, or `fallback` when it has none. */
function FolderIcon({ path, size, fallback }: { path: string; size: number; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;
  // Asks for enough pixels for sharp edges on high-density screens.
  const pixels = Math.min(512, Math.ceil(size * Math.max(1, window.devicePixelRatio || 1)));
  return <img className="file-picker-folder-icon" src={folderIconUrl(path, pixels)} alt="" width={size} height={size}
    loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />;
}
