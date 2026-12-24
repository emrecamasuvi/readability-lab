/**
 * Load every font face the page declares. Browsers fetch a face only when matching text appears, so without this,
 * a font request could reveal that private text contains, say, Turkish letters or italics.
 */
export function loadDeclaredFonts(): Promise<unknown> {
  return Promise.allSettled(Array.from(document.fonts, (face) => face.load()));
}
