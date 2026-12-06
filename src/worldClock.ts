/** Shared 10-minute UTC world-clock period so all 5 exhibition surfaces stay aligned. */
export const SYNC_PERIOD_MS = 600_000;

let clockOffsetMs = 0;

/** Current UTC timestamp in ms, corrected against the origin server if the local clock is skewed > 1.5 s. */
export function worldNow(): number {
  return Date.now() + clockOffsetMs;
}

/**
 * Calibrates against the origin's HTTP Date header (zero external dependencies, same-origin).
 * Keeps millisecond-accurate local NTP time when skew is <= 1.5 s, and corrects skewed machines otherwise.
 */
export function calibrateWorldClock(onAdjust?: () => void): void {
  const t0 = Date.now();
  fetch(location.pathname, { method: 'HEAD', cache: 'no-store' })
    .then((res) => {
      const hdr = res.headers.get('date');
      if (!hdr) return;
      const serverMs = Date.parse(hdr);
      if (!Number.isFinite(serverMs)) return;
      const t1 = Date.now();
      // HTTP Date has 1 s resolution; midpoint (+500 ms) plus half RTT estimates true UTC.
      const estUtc = serverMs + 500 + (t1 - t0) / 2;
      const delta = estUtc - t1;
      if (Math.abs(delta) > 1500) {
        clockOffsetMs = delta;
        onAdjust?.();
      }
    })
    .catch(() => {
      // Offline or blocked: fall back to local Date.now().
    });
}
