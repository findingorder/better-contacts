import { useEffect, useRef, useState, type DragEvent } from "react";
import { ImagePlus, Trash2, X } from "lucide-react";
import { addCardScan, cardScanUrl, deleteCardScan, fetchCardScans, type CardScan } from "./api";
import { ConfirmDialog } from "./ContactMenus";
import { prepareScan } from "./scanImages";

function isUnauthorized(error: unknown) {
  return error instanceof Error && error.message === "UNAUTHENTICATED";
}

/** Escape inside a dialog closes the dialog, not the contact drawer around it. */
function keepEscapeInside(event: { key: string; stopPropagation: () => void }) {
  if (event.key === "Escape") event.stopPropagation();
}

export function CardScans({ contactId, contactName, hasScans, onScansChange, onUnauthenticated }: {
  contactId: string;
  contactName: string;
  /** Whether the contact list says it has scans: the section starts open if so, before they have loaded. */
  hasScans: boolean;
  /** The contact's scans once loaded, and after each one added or deleted. */
  onScansChange?: (scans: readonly CardScan[]) => void;
  onUnauthenticated: () => void;
}) {
  const [scans, setScans] = useState<CardScan[]>();
  // Open when the contact has scans, closed when not, until opened or closed by hand.
  const [open, setOpen] = useState<boolean>();
  const hasCard = scans ? scans.length > 0 : hasScans;
  const isOpen = open ?? hasCard;
  const onScansChangeRef = useRef(onScansChange);
  useEffect(() => { onScansChangeRef.current = onScansChange; });
  useEffect(() => { if (scans) onScansChangeRef.current?.(scans); }, [scans]);
  const [loadError, setLoadError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string>();
  const [viewing, setViewing] = useState<CardScan>();
  const [pendingDelete, setPendingDelete] = useState<{ scan: CardScan; busy: boolean; error?: string }>();
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchCardScans(contactId, controller.signal).then((result) => {
      if (!controller.signal.aborted) setScans(result);
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      if (isUnauthorized(reason)) onUnauthenticated();
      else setLoadError("Could not load the card scans.");
    });
    return () => controller.abort();
  }, [contactId, attempt, onUnauthenticated]);

  async function upload(files: readonly File[]) {
    if (!files.length) return;
    setError(undefined);
    setOpen(true);
    setUploading((count) => count + files.length);
    // One at a time: the server keeps the contact's list of scans in a single record.
    for (const file of files) {
      try {
        const scan = await addCardScan(contactId, await prepareScan(file));
        setScans((current) => [...(current ?? []), scan]);
      } catch (reason) {
        if (isUnauthorized(reason)) { onUnauthenticated(); return; }
        setError(reason instanceof Error && reason.message !== "Failed to fetch" ? reason.message : "Could not save the card scan. Try again.");
      } finally {
        setUploading((count) => count - 1);
      }
    }
  }

  async function confirmDelete() {
    if (!pendingDelete || pendingDelete.busy) return;
    const { scan } = pendingDelete;
    setPendingDelete({ scan, busy: true });
    try {
      await deleteCardScan(contactId, scan.id);
      setScans((current) => current?.filter((entry) => entry.id !== scan.id));
      setPendingDelete(undefined);
      if (viewing?.id === scan.id) setViewing(undefined);
    } catch (reason) {
      if (isUnauthorized(reason)) { setPendingDelete(undefined); onUnauthenticated(); return; }
      setPendingDelete({ scan, busy: false, error: "Could not delete the card scan. Try again." });
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void upload(Array.from(event.dataTransfer.files).filter((file) => file.type.startsWith("image/")));
  }

  const label = (index: number) => `Business card scan ${index + 1} of ${contactName}`;

  return <details className={`contact-editor-group card-scans${hasCard ? "" : " no-card"}${dragging ? " dragging" : ""}`} open={isOpen}
    onToggle={(event) => setOpen(event.currentTarget.open)}
    onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
    onDrop={drop}>
    <summary><h3>Business card</h3>{!isOpen && scans && scans.length > 0 && <span className="card-scans-count">{scans.length === 1 ? "1 scan" : `${scans.length} scans`}</span>}</summary>
    {loadError ? <p className="card-scans-message" role="alert">{loadError} <button type="button" onClick={() => { setLoadError(undefined); setAttempt((value) => value + 1); }}>Try again</button></p>
      : !scans ? <p className="card-scans-message" role="status">Loading card scans…</p>
      : <div className="card-scans-grid">
        {scans.map((scan, index) => <div className="card-scan" key={scan.id}>
          <button type="button" className="card-scan-image" aria-label={`View ${label(index).toLowerCase()}`} onClick={() => setViewing(scan)}>
            <img src={cardScanUrl(contactId, scan.id)} alt="" loading="lazy" />
          </button>
          <button type="button" className="card-scan-delete" aria-label={`Delete ${label(index).toLowerCase()}`} title="Delete scan"
            onClick={() => setPendingDelete({ scan, busy: false })}><Trash2 size={14} /></button>
        </div>)}
        {Array.from({ length: uploading }, (_, index) => <div className="card-scan card-scan-uploading" key={`uploading-${index}`} role="status" aria-label="Saving card scan">
          <span className="contacts-spinner" aria-hidden="true" />
        </div>)}
        <button type="button" className="card-scan-add" onClick={() => inputRef.current?.click()}>
          <ImagePlus size={20} aria-hidden="true" />
          <span>Add scan</span>
          <span className="card-scan-hint">or drop an image here</span>
        </button>
      </div>}
    {error && <p className="card-scans-message contact-editor-error" role="alert">{error}</p>}
    <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      void upload(files);
    }} />
    {viewing && <ScanViewer src={cardScanUrl(contactId, viewing.id)} label={label(scans?.findIndex((scan) => scan.id === viewing.id) ?? 0)}
      onClose={() => setViewing(undefined)} />}
    {pendingDelete && <div onKeyDown={keepEscapeInside}>
      <ConfirmDialog title="Delete this card scan?" message={`The scan will be deleted from your ${pendingDelete.scan.store === "oneDrive" ? "OneDrive" : "mailbox"}.`}
        confirmLabel="Delete" busyLabel="Deleting…" busy={pendingDelete.busy} error={pendingDelete.error}
        onConfirm={() => void confirmDelete()} onCancel={() => setPendingDelete(undefined)} />
    </div>}
  </details>;
}

export function ScanViewer({ src, label, onClose }: { src: string; label: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog className="card-scan-viewer" ref={dialogRef} aria-label={label} onKeyDown={keepEscapeInside}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <img src={src} alt={label} />
    <button type="button" className="card-scan-viewer-close" aria-label="Close" onClick={onClose} autoFocus><X size={18} /></button>
  </dialog>;
}
