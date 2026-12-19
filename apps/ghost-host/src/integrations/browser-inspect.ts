import type { BrowserInspection, BrowserPoint } from "@ghost/contract";

// A fixed function in the isolated main-frame world. Never serialize attributes,
// text, values, URLs, request details, console arguments or page-provided CSS.
export const inspectElement = `function (p) {
  if (innerWidth !== p.width || innerHeight !== p.height || self !== top) return null;
  const el = document.elementFromPoint(p.x,p.y);
  if (!el || el.closest("input,textarea,select,iframe,object,embed,[contenteditable]")) return null;
  const path = [];
  for (let n = el; n && path.length < 8; n = n.parentElement) {
    let i = 1;
    for (let sibling = n.previousElementSibling; sibling; sibling = sibling.previousElementSibling)
      if (++i > 9999) return null;
    const tag = /^[a-z]{1,16}$/.test(n.localName) && n instanceof HTMLElement && !(n instanceof HTMLUnknownElement) ? n.localName : "*";
    path.unshift(tag + ":nth-child(" + i + ")");
  }
  const style = getComputedStyle(el), rect = el.getBoundingClientRect();
  const resources = performance.getEntriesByType("resource");
  const nav = performance.getEntriesByType("navigation")[0];
  const px = value => Math.round(parseFloat(value) || 0);
  const color = value => /^rgba?\\([0-9., ]{1,48}\\)$/.test(value) ? value : "";
  return {
    selector:path.join(" > "), x:Math.round(rect.x), y:Math.round(rect.y),
    width:Math.round(rect.width), height:Math.round(rect.height),
    display:style.display, fontSize:px(style.fontSize), color:color(style.color), background:color(style.backgroundColor),
    padding:[style.paddingTop,style.paddingRight,style.paddingBottom,style.paddingLeft].map(px),
    requests:resources.length, failures:resources.filter(e=>e.responseStatus>=400).length,
    transferred:resources.reduce((n,e)=>n + e.transferSize,0), load:Math.round(nav?.loadEventEnd || 0)
  };
}`;

export function isPoint(input: unknown): input is BrowserPoint {
  if (!input || typeof input !== "object") return false;
  const { x,y,width,height } = input as BrowserPoint;
  return [x,y,width,height].every(Number.isSafeInteger) && x >= 0 && y >= 0 &&
    width > x && height > y && width <= 16384 && height <= 16384;
}

export function isInspection(input: unknown): input is BrowserInspection {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 14) return false;
  const i = input as BrowserInspection;
  return typeof i.selector === "string" && /^(?:[a-z]{1,16}|\*):nth-child\(\d{1,4}\)(?: > (?:[a-z]{1,16}|\*):nth-child\(\d{1,4}\)){0,7}$/.test(i.selector)
    && typeof i.display === "string" && /^[a-z -]{1,32}$/.test(i.display)
    && [i.color,i.background].every(s=>typeof s === "string" && /^(?:rgba?\([0-9., ]{1,48}\))?$/.test(s))
    && Array.isArray(i.padding) && i.padding.length === 4
    && [i.x,i.y,i.width,i.height,i.fontSize,...i.padding,i.requests,i.failures,i.transferred,i.load].every(Number.isSafeInteger);
}
