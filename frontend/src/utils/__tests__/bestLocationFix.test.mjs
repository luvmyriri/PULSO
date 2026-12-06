import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireBestDeviceLocation, isBetterDeviceFix } from '../bestLocationFix.js';

test('isBetterDeviceFix upgrades coarse readings and rejects coarser jitter', () => {
  const coarse = { coords: { latitude: 14.754, longitude: 121.031, accuracy: 120 }, timestamp: 1000 };
  const medium = { coords: { latitude: 14.7545, longitude: 121.0309, accuracy: 40 }, timestamp: 2000 };
  const jitter = { coords: { latitude: 14.7549, longitude: 121.0315, accuracy: 90 }, timestamp: 3000 };
  const tight = { coords: { latitude: 14.7546, longitude: 121.03091, accuracy: 12 }, timestamp: 4000 };

  assert.equal(isBetterDeviceFix(coarse, null), true);
  assert.equal(isBetterDeviceFix(medium, coarse), true);
  assert.equal(isBetterDeviceFix(jitter, medium), false);
  assert.equal(isBetterDeviceFix(tight, medium), true);
});

test('acquireBestDeviceLocation emits first coarse fix, upgrades to tightest fix, and stops at target accuracy', () => {
  let watchCallback = null;
  let clearedId = null;
  const fixes = [];
  let settledWith = null;

  const cancel = acquireBestDeviceLocation({
    geolocation: {
      watchPosition(ok) {
        watchCallback = ok;
        return 42;
      },
      clearWatch(id) {
        clearedId = id;
      },
    },
    targetAccuracyM: 15,
    maxDurationMs: 5000,
    onFix: (pos, meta) => fixes.push({ acc: pos.coords.accuracy, ...meta }),
    onSettled: (pos) => { settledWith = pos; },
  });

  watchCallback({ coords: { latitude: 14.75, longitude: 121.03, accuracy: 120 }, timestamp: 1000 });
  watchCallback({ coords: { latitude: 14.754, longitude: 121.0309, accuracy: 40 }, timestamp: 2000 });
  watchCallback({ coords: { latitude: 14.759, longitude: 121.039, accuracy: 90 }, timestamp: 2500 });
  watchCallback({ coords: { latitude: 14.75458, longitude: 121.03091, accuracy: 12 }, timestamp: 3000 });

  assert.deepEqual(fixes, [
    { acc: 120, isFinal: false, isRefining: true },
    { acc: 40, isFinal: false, isRefining: true },
    { acc: 12, isFinal: true, isRefining: false },
  ]);
  assert.equal(settledWith?.coords?.accuracy, 12);
  assert.equal(clearedId, 42);
  cancel();
});

test('acquireBestDeviceLocation cancel suppresses late GPS updates and cleans up watch', () => {
  let watchCallback = null;
  let cleared = 0;
  const fixes = [];

  const cancel = acquireBestDeviceLocation({
    geolocation: {
      watchPosition(ok) {
        watchCallback = ok;
        return 9;
      },
      clearWatch() {
        cleared += 1;
      },
    },
    maxDurationMs: 5000,
    onFix: (pos) => fixes.push(pos),
  });

  watchCallback({ coords: { latitude: 14.75, longitude: 121.03, accuracy: 111 }, timestamp: 1000 });
  cancel();
  watchCallback({ coords: { latitude: 14.754, longitude: 121.031, accuracy: 10 }, timestamp: 2000 });

  assert.equal(fixes.length, 1);
  assert.equal(cleared, 1);
});

test('acquireBestDeviceLocation falls back to getCurrentPosition and stops immediately on permission denied', () => {
  const singleFixes = [];
  let errorCode = null;

  acquireBestDeviceLocation({
    geolocation: {
      getCurrentPosition(ok) {
        ok({ coords: { latitude: 14.75, longitude: 121.03, accuracy: 55 }, timestamp: 1000 });
      },
    },
    onFix: (pos, meta) => singleFixes.push({ acc: pos.coords.accuracy, ...meta }),
  });
  assert.deepEqual(singleFixes, [{ acc: 55, isFinal: true, isRefining: false }]);

  let failCb = null;
  let clearedOnDeny = false;
  acquireBestDeviceLocation({
    geolocation: {
      watchPosition(_ok, err) {
        failCb = err;
        return 5;
      },
      clearWatch() {
        clearedOnDeny = true;
      },
    },
    maxDurationMs: 5000,
    onError: (e) => { errorCode = e.code; },
  });
  failCb({ code: 1 });
  assert.equal(errorCode, 1);
  assert.equal(clearedOnDeny, true);
});
