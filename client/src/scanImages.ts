/** Turns image files and scanned-card PDFs into JPEG card scans, and into smaller copies for the AI model to read. */

/** Scans are shrunk to this many pixels on the long edge, plenty to read the small print on a card. */
const SCAN_EDGE = 2400;
/** Below the server's 2.5 MB limit. */
const SCAN_BYTES = 2_300_000;
/** Claude reads images at up to about 1568 pixels on the long edge and shrinks larger ones itself. */
const READING_EDGE = 1568;
/** Below the card reader's 1 MB limit per image. */
const READING_BYTES = 950_000;
/** A card has a front and a back: later pages of a PDF are ignored. */
const MAX_PDF_PAGES = 2;

/** A failure with a message for the user. */
export class ScanError extends Error {}

type Picture = { source: CanvasImageSource; width: number; height: number };

async function encodeJpeg({ source, width, height }: Picture, maxEdge: number, maxBytes: number, name: string): Promise<Blob> {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new ScanError("Could not prepare the image.");
  context.fillStyle = "#fff"; // Transparent PNG areas would otherwise turn black.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.88, 0.78, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= maxBytes) return blob;
  }
  throw new ScanError(`${name} is too detailed to save. Try a smaller image.`);
}

async function imagePicture(file: File): Promise<Picture & { close: () => void }> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  } catch {
    throw new ScanError(`${file.name} is not an image this app can read. Use a JPEG, PNG, or WebP image.`);
  }
}

/** Re-encodes an image as a JPEG small enough to upload, the right way up, without camera metadata such as location. */
export async function prepareScan(file: File): Promise<Blob> {
  const picture = await imagePicture(file);
  try {
    return await encodeJpeg(picture, SCAN_EDGE, SCAN_BYTES, file.name);
  } finally {
    picture.close();
  }
}

export function isPdf(file: File) {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

/** pdf.js is loaded only when a PDF is opened. */
async function loadPdfjs() {
  const [pdfjs, { default: workerSrc }] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  return pdfjs;
}

/** A JPEG of a PDF's first page, at most `maxEdge` pixels on its long edge, for a thumbnail. */
export async function pdfThumbnail(url: string, maxEdge: number): Promise<Blob> {
  const pdfjs = await loadPdfjs();
  const loading = pdfjs.getDocument({ url });
  try {
    const document = await loading.promise;
    const page = await document.getPage(1);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: maxEdge / Math.max(size.width, size.height) });
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    if (!blob) throw new Error("Could not draw the thumbnail.");
    return blob;
  } finally {
    void loading.destroy();
  }
}

/** Draws the first pages of a PDF, each at the size of a card scan. */
async function pdfPictures(file: File): Promise<Picture[]> {
  const pdfjs = await loadPdfjs();
  const loading = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    let document;
    try {
      document = await loading.promise;
    } catch (error) {
      const reason = error instanceof Error && error.name === "PasswordException" ? "is protected by a password" : "is not a PDF this app can read";
      throw new ScanError(`${file.name} ${reason}.`);
    }
    const pictures: Picture[] = [];
    for (let number = 1; number <= Math.min(document.numPages, MAX_PDF_PAGES); number++) {
      const page = await document.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: SCAN_EDGE / Math.max(size.width, size.height) });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      pictures.push({ source: canvas, width: canvas.width, height: canvas.height });
    }
    return pictures;
  } finally {
    void loading.destroy();
  }
}

export interface CardPage {
  /** The card scan to keep with the contact. */
  scan: Blob;
  /** A smaller copy for the AI model to read. */
  reading: Blob;
}

/** The card's front and, when the file has one, its back: from the first two pages of a PDF, or from one image. */
export async function cardPages(file: File): Promise<CardPage[]> {
  if (!isPdf(file)) {
    const picture = await imagePicture(file);
    try {
      return [{
        scan: await encodeJpeg(picture, SCAN_EDGE, SCAN_BYTES, file.name),
        reading: await encodeJpeg(picture, READING_EDGE, READING_BYTES, file.name),
      }];
    } finally {
      picture.close();
    }
  }
  const pictures = await pdfPictures(file);
  if (!pictures.length) throw new ScanError(`${file.name} has no pages.`);
  return Promise.all(pictures.map(async (picture) => ({
    scan: await encodeJpeg(picture, SCAN_EDGE, SCAN_BYTES, file.name),
    reading: await encodeJpeg(picture, READING_EDGE, READING_BYTES, file.name),
  })));
}
