export const TARGET_GPS_ACCURACY_M = 15;
export const COARSE_GPS_ACCURACY_M = 25;
export const GPS_REFINE_WINDOW_MS = 6000;

function validCoords(position) {
  const lat = position?.coords?.latitude;
  const lng = position?.coords?.longitude;
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function normalizedAccuracy(position) {
  const acc = position?.coords?.accuracy;
  return Number.isFinite(acc) && acc > 0 ? acc : null;
}

/**
 * Return true when candidate should replace current during an active GPS acquisition window.
 */
export function isBetterDeviceFix(candidate, current, targetAccuracyM = TARGET_GPS_ACCURACY_M) {
  if (!validCoords(candidate)) return false;
  if (!current) return true;

  const nextAcc = normalizedAccuracy(candidate);
  const prevAcc = normalizedAccuracy(current);
  if (nextAcc !== null && (prevAcc === null || nextAcc < prevAcc)) {
    return true;
  }

  const nextTs = Number.isFinite(candidate?.timestamp) ? candidate.timestamp : 0;
  const prevTs = Number.isFinite(current?.timestamp) ? current.timestamp : 0;
  if (
    nextAcc !== null &&
    prevAcc !== null &&
    nextAcc <= targetAccuracyM &&
    nextAcc <= prevAcc + 2 &&
    nextTs > prevTs
  ) {
    return true;
  }

  return false;
}

/**
 * Acquire device geolocation via bounded watchPosition refinement, emitting the first fix
 * right away and automatically upgrading to tighter accuracy fixes until targetAccuracyM or deadline.
 */
export function acquireBestDeviceLocation({
  geolocation = globalThis.navigator?.geolocation,
  onFix,
  onSettled,
  onError,
  targetAccuracyM = TARGET_GPS_ACCURACY_M,
  maxDurationMs = GPS_REFINE_WINDOW_MS,
} = {}) {
  let cancelled = false;
  let watchId = null;
  let timerId = null;
  let bestPosition = null;
  let settled = false;

  const cleanup = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (watchId !== null && typeof geolocation?.clearWatch === 'function') {
      try {
        geolocation.clearWatch(watchId);
      } catch {
        // Ignore provider clearWatch errors on teardown
      }
      watchId = null;
    }
  };

  const cancel = () => {
    cancelled = true;
    cleanup();
  };

  const settle = (pos) => {
    if (cancelled || settled) return;
    settled = true;
    cleanup();
    onSettled?.(pos || bestPosition || null);
  };

  if (!geolocation) {
    onError?.({ code: 0, message: 'Geolocation unavailable' });
    return cancel;
  }

  // Fallback for environments or test doubles that only implement getCurrentPosition.
  if (typeof geolocation.watchPosition !== 'function') {
    if (typeof geolocation.getCurrentPosition !== 'function') {
      onError?.({ code: 0, message: 'Geolocation unavailable' });
      return cancel;
    }
    try {
      geolocation.getCurrentPosition(
        (position) => {
          if (cancelled || !validCoords(position)) return;
          bestPosition = position;
          onFix?.(position, { isFinal: true, isRefining: false });
          settle(position);
        },
        (err) => {
          if (!cancelled) onError?.(err);
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
      );
    } catch (err) {
      if (!cancelled) onError?.(err || { code: 2 });
    }
    return cancel;
  }

  timerId = setTimeout(() => {
    if (cancelled || settled) return;
    if (bestPosition) {
      settle(bestPosition);
      return;
    }
    cleanup();
    if (typeof geolocation.getCurrentPosition === 'function') {
      try {
        geolocation.getCurrentPosition(
          (fallbackPos) => {
            if (cancelled || settled) return;
            if (!validCoords(fallbackPos)) {
              onError?.({ code: 3 });
              return;
            }
            bestPosition = fallbackPos;
            onFix?.(fallbackPos, { isFinal: true, isRefining: false });
            settle(fallbackPos);
          },
          (fallbackErr) => {
            if (!cancelled && !settled) onError?.(fallbackErr || { code: 3 });
          },
          { enableHighAccuracy: false, timeout: 6000, maximumAge: 30000 },
        );
      } catch (err) {
        if (!cancelled && !settled) onError?.(err || { code: 3 });
      }
    } else {
      onError?.({ code: 3 });
    }
  }, maxDurationMs);

  try {
    const id = geolocation.watchPosition(
      (position) => {
        if (cancelled || settled || !validCoords(position)) return;
        const acc = normalizedAccuracy(position);
        const reachedTarget = acc !== null && acc <= targetAccuracyM;
        const firstOrBetter = isBetterDeviceFix(position, bestPosition, targetAccuracyM);
        if (!firstOrBetter) {
          return;
        }
        bestPosition = position;
        onFix?.(position, { isFinal: reachedTarget, isRefining: !reachedTarget });
        if (reachedTarget) {
          settle(position);
        }
      },
      (err) => {
        if (cancelled || settled) return;
        if (err?.code === 1) {
          cancelled = true;
          cleanup();
          onError?.(err);
          return;
        }
        if (bestPosition) {
          settle(bestPosition);
          return;
        }
        // Keep waiting until timer deadline on transient error unless no getCurrentPosition exists
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
    if (!cancelled && !settled) {
      watchId = id;
    } else if (id !== undefined && id !== null && typeof geolocation.clearWatch === 'function') {
      geolocation.clearWatch(id);
    }
  } catch (err) {
    cleanup();
    if (!cancelled && !settled) onError?.(err || { code: 2 });
  }

  return cancel;
}
