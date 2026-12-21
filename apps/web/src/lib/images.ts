import imageCompression from "browser-image-compression";

/** Image types we shrink to WebP before upload (screenshots, photos). GIF and SVG are kept as they are. */
const COMPRESSIBLE = new Set(["image/png", "image/jpeg", "image/webp", "image/bmp"]);

export function isCompressibleImage(file: File) {
  return COMPRESSIBLE.has(file.type);
}

/** A screenshot or photo → WebP, at most about 1 MB and 2400 px. */
export async function toWebp(file: File) {
  const webp = await imageCompression(file, {
    maxSizeMB: 1, maxWidthOrHeight: 2400, fileType: "image/webp", useWebWorker: true,
  });
  const name = `${file.name.replace(/\.[^.]+$/, "") || "image"}.webp`;
  return new File([webp], name, { type: "image/webp" });
}
