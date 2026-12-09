import { useEffect, useRef, useState, type DragEvent } from "react";
import { ImagePlus, Trash2, X } from "lucide-react";
import { addCardScan, cardScanUrl, deleteCardScan, fetchCardScans, type CardScan } from "./api";
import { ConfirmDialog } from "./ContactMenus";

/** Scans are shrunk to this many pixels on the long edge, plenty to read the small print on a card. */
const MAX_EDGE = 2400;
/** Below the server's 2.5 MB limit. */
const MAX_BYTES = 2_300_000;

class ScanError extends Error {}

/** Re-encodes an image as a JPEG small enough to upload, the right way up, without camera metadata such as location. */
async function prepareScan(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ScanError(`${file.name} is not an image this app can read. Use a JPEG, PNG, or WebP image.`);
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new ScanError("Could not prepare the image.");
  context.fillStyle = "#fff"; // Transparent PNG areas would otherwise turn black.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.88, 0.78, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new ScanError(`${file.name} is too detailed to save. Try a smaller image.`);
}

function isUnauthorized(error: unknown) {
  return error instanceof Error && error.message === "UNAUTHENTICATED";
}

/** Escape inside a dialog closes the dialog, not the contact drawer around it. */
function keepEscapeInside(event: { key: string; stopPropagation: () => void }) {
  if (event.key === "Escape") event.stopPropagation();
}

export function CardScans({ contactId, contactName, onUnauthenticated }: {
  contactId: string;
  contactName: string;
  onUnauthenticated: () => void;
}) {
  const [scans, setScans] = useState<CardScan[]>();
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

  return <section className={`contact-editor-group card-scans${dragging ? " dragging" : ""}`} aria-labelledby="card-scans-title"
    onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }}
    onDrop={drop}>
    <h3 id="card-scans-title">Business card</h3>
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
  </section>;
}

function ScanViewer({ src, label, onClose }: { src: string; label: string; onClose: () => void }) {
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
