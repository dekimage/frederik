export const HERO_SLIDE_COUNT = 4;
export const HERO_SLIDE_INTERVAL_MS = 5000;
export const MAX_SITE_IMAGE_BYTES = 10 * 1000 * 1000;
export const SITE_IMAGE_FORMATS = ["jpg", "jpeg", "png", "webp", "avif", "gif"];

export function heroSlideAt(slides, legacyUrl, slot) {
  if (slot === 1 && slides?.[slot] === undefined && legacyUrl) {
    return { url: legacyUrl };
  }
  return slides?.[slot] ?? null;
}
