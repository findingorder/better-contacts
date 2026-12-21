import type { FoundPhoto } from "./api";

/** A found photo ready to save: a person's photo cropped, a company logo fitted whole. */
export function preparedPhoto(photo: FoundPhoto) {
  return toContactPhoto(photo.image, photo.source === "logo" ? "contain" : "cover");
}

/** The size photos are saved at: Outlook shows contact photos small, and phones crop them to a circle. */
const photoSize = 360;

/**
 * A square JPEG, the shape and format Outlook keeps contact photos in: the middle of a photo, or a whole logo, fitted
 * inside with a margin so a wide one is not cut off.
 */
export async function toContactPhoto(image: Blob, fit: "cover" | "contain" = "cover"): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const size = fit === "contain" ? photoSize : Math.min(photoSize, side);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the photo.");
    // JPEG has no transparency; a white background keeps transparent avatars from turning black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size, size);
    if (fit === "contain") {
      const room = size * 0.76;
      const scale = room / Math.max(bitmap.width, bitmap.height);
      const width = bitmap.width * scale;
      const height = bitmap.height * scale;
      context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
    } else {
      context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error("Could not prepare the photo.");
    return blob;
  } finally {
    bitmap.close();
  }
}
