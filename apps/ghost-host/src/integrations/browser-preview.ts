import type { BrowserPort } from "./ports.ts";

/** A preview is a separate browser, not a localhost exception in public browsing.
 * Normalize the two supported spellings to one origin for cookies, HMR and policy. */
export function previewUrl(browser: Pick<BrowserPort, "canPreviewPort">, input: string): URL | null {
  if (!/^http:\/\/(?:localhost|127\.0\.0\.1):[1-9]\d{3,4}(?:[/?#]|$)/i.test(input)) return null;
  const url = URL.parse(input);
  if (!url || url.username || url.password || !browser.canPreviewPort?.(Number(url.port))) return null;
  url.hostname = "127.0.0.1";
  return url;
}

export function isPreviewPort(port: number, hostPort: number) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535 && port !== 62062 && port !== hostPort;
}

// Configured ports are shortcuts, not an access list.
export function configuredPreviews(ports: unknown, hostPort: number) {
  if (!Array.isArray(ports)) return [];
  return [...new Set(ports.filter(port => isPreviewPort(port, hostPort)))].slice(0, 16);
}
