import type { BrowserLiveEvent } from '../host/client';

type Stream = (receive: (event: BrowserLiveEvent) => void, signal: AbortSignal) => Promise<void>;

/** Start with the article/JPEG stream. Only replace it after a matching decoded video frame. */
export async function browserTransport(live: Stream, video: Stream | null, receive: (event: BrowserLiveEvent) => void,
  signal: AbortSignal, now = () => performance.now()) {
  if (!video || signal.aborted) return signal.aborted ? undefined : live(receive, signal);
  const pixels = new AbortController();
  const media = new AbortController();
  const stop = () => { pixels.abort(); media.abort(); };
  signal.addEventListener('abort', stop, { once: true });
  let playing = false, page = '', size = '', count = 0, start = now();
  let trial: Promise<void> | undefined;
  const fromVideo = (event: BrowserLiveEvent) => {
    if (media.signal.aborted) return;
    if (event.type === 'page' && event.url !== page) return media.abort();
    if (event.type === 'frame') {
      if (`${event.width}:${event.height}` !== size) return media.abort();
      playing = true;
      pixels.abort();
    }
    if (playing) receive(event);
  };
  try {
    await live(event => {
      if (pixels.signal.aborted) return;
      receive(event);
      if (event.type === 'page' && page !== event.url) {
        page = event.url;
        count = 0;
        if (trial) media.abort();
      }
      if (event.type === 'mirror') { count = 0; if (trial) media.abort(); }
      if (event.type !== 'frame' || !page) return;
      const time = now(), next = `${event.width}:${event.height}`;
      if (size !== next || time - start > 1200) { size = next; start = time; count = 0; }
      // Ignore initial layout bursts, static pages and occasional updates.
      if (!trial && ++count >= 12 && time - start >= 600 && !signal.aborted) {
        trial = video(fromVideo, media.signal).catch(() => {}).finally(() => media.abort());
      }
    }, pixels.signal).catch(error => { if (!pixels.signal.aborted) throw error; });
    if (playing) {
      await trial;
      // A resize, navigation or lost peer returns to normal without another ICE loop.
      if (!signal.aborted) await live(receive, signal);
    }
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
