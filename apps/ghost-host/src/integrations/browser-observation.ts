/** Only fixed reads run in Chrome's isolated world. Arguments are CDP values,
 * never interpolated into source. Refs, writes and multi-tab selection stay
 * with the agent-browser daemon. */
export const pageObservation = `function (kind, needle) {
  if (document.visibilityState !== "visible") return null;
  if (kind === "url") return location.href.length <= 48000 ? location.href : null;
  if (kind === "title") return document.title.slice(0, 48000);
  if (kind === "text") {
    // Empty/oversized bodies retain the daemon's fallback and output budget.
    const text = document.body?.innerText;
    return text && text.length <= 48000 ? text : null;
  }
  if (kind !== "wait" || !needle) return null;
  const matches = () => !!document.body?.innerText.includes(needle);
  if (matches()) return true;
  return new Promise(resolve => {
    let pending = 0;
    const finish = result => {
      observer.disconnect();
      clearTimeout(timer);
      clearTimeout(pending);
      resolve(result);
    };
    const observer = new MutationObserver(() => {
      if (!pending) pending = setTimeout(() => {
        pending = 0;
        if (matches()) finish(true);
      }, 0);
    });
    const timer = setTimeout(() => finish(false), 3500);
    observer.observe(document, { subtree: true, attributes: true, childList: true, characterData: true });
  });
}`;
