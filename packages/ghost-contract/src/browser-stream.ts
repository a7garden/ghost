// Ordered HTTP response: big-endian payload length, CSS width and height.
// Zero dimensions identify a UTF-8 control record; all other payloads are JPEGs.
export const BROWSER_STREAM = 'application/vnd.ghost.browser-v1';
const HEADER = 8;
const MAX_BYTES = 8 * 1024 * 1024;

function checkRecord(size: number, width: number, height: number) {
  if (!size || size > MAX_BYTES || !Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0 || width > 2560 || height > 2560 || width * height > 2560 * 1600 || (width === 0) !== (height === 0)) {
    throw new Error('Invalid browser stream record');
  }
}

export function browserRecord(bytes: Uint8Array, width = 0, height = 0) {
  checkRecord(bytes.length, width, height);
  const record = new Uint8Array(HEADER + bytes.length);
  const header = new DataView(record.buffer);
  header.setUint32(0, bytes.length);
  header.setUint16(4, width);
  header.setUint16(6, height);
  record.set(bytes, HEADER);
  return record;
}

/** HTTP chunks may split anywhere. Copy each fragment once, never concatenate partial frames. */
export class BrowserRecords {
  private header = new Uint8Array(HEADER);
  private payload?: Uint8Array<ArrayBuffer>;
  private used = 0;
  private width = 0;
  private height = 0;

  push(chunk: Uint8Array, emit: (bytes: Uint8Array<ArrayBuffer>, width: number, height: number) => void) {
    let offset = 0;
    while (offset < chunk.length) {
      const target = this.payload ?? this.header;
      const take = Math.min(target.length - this.used, chunk.length - offset);
      target.set(chunk.subarray(offset, offset + take), this.used);
      offset += take;
      this.used += take;
      if (this.used !== target.length) continue;
      this.used = 0;
      if (this.payload) {
        const bytes = this.payload;
        this.payload = undefined;
        emit(bytes, this.width, this.height);
      } else {
        const header = new DataView(this.header.buffer);
        const size = header.getUint32(0);
        this.width = header.getUint16(4);
        this.height = header.getUint16(6);
        checkRecord(size, this.width, this.height);
        this.payload = new Uint8Array(size);
      }
    }
  }
}
