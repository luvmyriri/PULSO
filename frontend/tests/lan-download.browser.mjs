// Actual landing/dialog controls with SAMPLE metadata and bytes; no LAN/server mutation.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const base = process.env.PULSO_NATIVE_REVIEW_URL || 'http://127.0.0.1:5173';
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir('../scratch/native-report-entry/lan-download', { recursive: true });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const host = '192.168.50.2', bytes = Buffer.from('SAMPLE package bytes; not an installable APK');
  const release = { applicationId: 'ph.gov.caloocan.pulso', versionCode: 999, versionName: '2.4.99',
    size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  const cors = { 'Access-Control-Allow-Origin': '*' };
  let available = true;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/system/network-ip') return route.fulfill({ json: { ip: host } });
    if (url.pathname === '/api/mobile/app-updates/latest') {
      return route.fulfill({ status: available && url.hostname !== '192.168.50.3' ? 200 : 503,
        json: available ? release : {}, headers: cors });
    }
    if (url.pathname === '/api/mobile/app-updates/download') {
      assert.equal(url.hostname, host);
      return route.fulfill({ body: bytes, headers: { ...cors, 'Content-Type': 'application/vnd.android.package-archive' } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
    return ['127.0.0.1', 'localhost'].includes(url.hostname) ? route.continue() : route.abort();
  });
  await page.goto(base);
  await page.getByRole('button', { name: 'View app download', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const download = dialog.getByRole('link', { name: 'Download Android APK', exact: true });
  await download.waitFor();
  const target = await download.getAttribute('href');
  assert.equal(target, `http://${host}:33159/api/mobile/app-updates/download`);
  assert.equal(await dialog.locator('a[href*="4174"]').count(), 0);
  const received = await page.evaluate(async url => Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), target);
  assert.equal(received.length, release.size);
  assert.equal(createHash('sha256').update(Buffer.from(received)).digest('hex'), release.sha256);
  await dialog.getByRole('button', { name: 'Change development address', exact: true }).click();
  const wifi = dialog.getByRole('textbox', { name: 'Development Wi-Fi address' });
  await wifi.fill('192.168.50.3');
  await dialog.getByRole('status').filter({ hasText: 'temporarily unavailable' }).waitFor();
  assert.equal(await download.count(), 0);
  await wifi.fill(host);
  await download.waitFor();
  available = false;
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: 'Open on phone', exact: true }).click();
  await dialog.getByRole('status').filter({ hasText: 'temporarily unavailable' }).waitFor();
  assert.equal(await download.count(), 0);
  available = true;
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click();
  await download.waitFor();
  await page.screenshot({ path: '../scratch/native-report-entry/lan-download/dialog.png' });
  assert.deepEqual(errors, []);
  console.log('PASS: verified-host LAN link, matching SAMPLE bytes, host changes, unavailable/retry states; no real APK published or downloaded.');
} finally { await browser.close(); }
