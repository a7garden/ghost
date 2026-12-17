export type SearchHit = { url: string; title: string; snippet: string };

export function webDestination(input: string) {
  const value = input.trim();
  if (!value) return '';
  if (/^(?:localhost|127\.0\.0\.1):\d+(?:[/?#]|$)/i.test(value)) return 'http://' + value;
  if (/^[a-z][\w+.-]*:/i.test(value)) return value;
  return /\s/.test(value) || (!/[./]/.test(value) && value !== 'localhost') ? null : 'https://' + value;
}

export function BrowserSearch({ hits, open, close, busy }: {
  hits: SearchHit[]; open(url: string): void; close(): void; busy: boolean;
}) {
  return <section className="browser-results" aria-label="웹 검색 결과">
    <button type="button" disabled={busy} onClick={close}>검색 결과 닫기</button>
    {!hits.length && <p>검색 결과가 없습니다.</p>}
    {hits.map(({ title, url, snippet }, index) => <button type="button" disabled={busy}
      key={index} onClick={() => open(url)}>
      <small>{new URL(url).hostname}</small>
      <strong>{title}</strong>
      {snippet && <span>{snippet}</span>}
    </button>)}
  </section>;
}
