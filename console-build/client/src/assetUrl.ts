/** Resolve a bundled file URL against this module, not the page.
 *  Bun emits `./file-[hash].ext`. `fetch("./file")` and `<img src>` are
 *  resolved from `http://localhost:8000/`, so the console returns
 *  index.html and the script dies with "Unexpected token '<'". */
export function assetUrl(url: string): string {
  if (/^(https?:|blob:|data:)/i.test(url) || url.startsWith("/")) return url;
  try {
    return new URL(url, import.meta.url).href;
  } catch {
    return url;
  }
}
