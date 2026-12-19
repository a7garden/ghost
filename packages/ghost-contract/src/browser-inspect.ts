/** CSS pixels from a live owner frame. No DOM handles or page-authored text. */
export interface BrowserPoint { x: number; y: number; width: number; height: number }
export interface BrowserInspection extends BrowserPoint {
  selector: string;
  display: string;
  fontSize: number;
  color: string;
  background: string;
  padding: number[];
  requests: number;
  failures: number;
  transferred: number;
  load: number;
}
