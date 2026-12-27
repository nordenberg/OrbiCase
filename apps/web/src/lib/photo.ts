import imageCompression from "browser-image-compression";

/** A profile photo → a small square-ish WebP (at most 256 px, about 60 kB). */
export async function toProfilePhoto(file: File) {
  const webp = await imageCompression(file, {
    // No web worker: it would load a script from a public CDN (see images.ts).
    maxSizeMB: 0.06, maxWidthOrHeight: 256, fileType: "image/webp", useWebWorker: false,
  });
  return new File([webp], "photo.webp", { type: "image/webp" });
}
