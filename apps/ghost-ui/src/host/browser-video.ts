import type { BrowserLiveEvent } from './client';

// Signaling stays on the authenticated Host stream. Only a receive-only video
// track travels over DTLS/SRTP; the peer never gets a microphone or input channel.
export async function receiveBrowserVideo(
  request: (offer: string, signal: AbortSignal) => Promise<Response>,
  event: (value: BrowserLiveEvent) => void, signal: AbortSignal,
) {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timeout = setTimeout(stop, 9500);
  let width = 0, height = 0, callback = 0;
  const draw = () => {
    if (abort.signal.aborted) return;
    if (width && height) {
      if (video.videoWidth !== width + width % 2 || video.videoHeight !== height + height % 2) return stop();
      clearTimeout(timeout);
      event({ type: 'frame', width, height, data: video });
    }
    callback = video.requestVideoFrameCallback(draw);
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted || !video.requestVideoFrameCallback) return;
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === 'complete' && !pc.localDescription?.sdp.includes('a=candidate:')) stop();
    };
    pc.onconnectionstatechange = () => { if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) stop(); };
    pc.ontrack = ({ track }) => {
      track.onended = stop;
      video.srcObject = new MediaStream([track]);
      callback = video.requestVideoFrameCallback(draw);
      void video.play().catch(stop);
    };
    pc.addTransceiver('video', { direction: 'recvonly' });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    // No trickled addresses: the viewer initiates connectivity checks.
    const response = await request(offer.sdp!, abort.signal);
    if (!response.ok || !response.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      const lines = (buffer + chunk.value).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        const msg = JSON.parse(line);
        if (msg.type === 'answer') await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        if (msg.type === 'page') event(msg);
        if (msg.type === 'size') { width = msg.width; height = msg.height; }
      }
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
    stop();
    if (callback) video.cancelVideoFrameCallback(callback);
    video.srcObject = null;
    pc.close();
  }
}
