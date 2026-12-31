/**
 * The demo's own photos are served as pre-sized WebP files (scripts/build.ts makes them);
 * on Shopify, the CDN resizes by query string instead. Widths match the srcset widths the
 * runner's image_tag emits, so every srcset candidate is a real file of that width.
 */
export const IMAGE_WIDTHS = [352, 540, 720, 960, 1200, 1600, 1920];

/** The widths generated for an image of the given width: every standard width under it, plus its own. */
export function widthsFor(imageWidth: number): number[] {
  return [...IMAGE_WIDTHS.filter((width) => width < imageWidth), imageWidth];
}

// The ?v= content hash (load.ts mediaVersions) carries over to every width of the photo.
const LOCAL = /^\/cdn\/images\/([a-z0-9-]+)\.jpg(\?v=[0-9a-f]+)?$/;

/** The file for a demo photo at a requested width (the smallest generated width that covers it). */
export function localImageUrl(src: string, width: number | null, imageWidth: number | null): string | null {
  const match = LOCAL.exec(src);
  if (!match) return null;
  const full = imageWidth ?? 1440;
  const chosen = widthsFor(full).find((candidate) => candidate >= (width ?? full)) ?? full;
  return `/cdn/images/${match[1]}-${chosen}.webp${match[2] ?? ''}`;
}
