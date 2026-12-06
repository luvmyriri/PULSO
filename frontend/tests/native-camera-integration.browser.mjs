// Actual camera component; synthetic Chrome camera/GPS and advisory API only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Capacitor} from '@capacitor/core';
import {createInstance} from 'i18next';
import {I18nextProvider} from 'react-i18next';
import Camera from './src/components/IDCameraModal.jsx';
import en from './src/locales/en.json';
import tl from './src/locales/tl.json';
Capacitor.isNativePlatform=()=>true; Capacitor.getPlatform=()=>'android';
const i18n=createInstance();
await i18n.init({lng:new URLSearchParams(location.search).get('lang'),resources:{en,tl},fallbackLng:'en'});
const reportPoint=new URLSearchParams(window.location.search).has('selected')
  ? {lat:14.7566,lng:121.0451,structuredAddress:{barangay:'Barangay 171',city:'Caloocan City',houseNumber:'PRIVATE 88'}}
  : null;
createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}>
<Camera isOpen side="ISSUE" onClose={()=>{}} metadata={{location:reportPoint,categories:['Roads & Bridges','Drainage & Flooding']}}
onCapture={file=>{window.__capture={size:file.size,type:file.type,provenance:file.pulsoCapture};}}/>
</I18nextProvider>);`;
const built = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'jsx' },
  bundle: true, jsx: 'automatic', format: 'esm', write: false,
  define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{"DEV":true,"VITE_API_BASE_URL":"https://camera.example.invalid"}' } });
const assets = 'dist/assets';
const css = await readFile(join(assets, (await readdir(assets)).find(name => /^index-.*\.css$/.test(name))));
const server = createServer((request, response) => {
  response.setHeader('Content-Type', request.url === '/fixture.js' ? 'text/javascript' : request.url === '/style.css' ? 'text/css' : 'text/html');
  response.end(request.url === '/fixture.js' ? built.outputFiles[0].text : request.url === '/style.css' ? css
    : '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>');
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
await mkdir('../scratch/native-report-entry/camera', { recursive: true });
try {
  const cases = ['en', 'tl'].flatMap(language => [
    {language, denied:false}, {language, denied:true}, {language, denied:false, action:'retake_private'},
    {language, denied:false, action:'retake_dark'},
  ]);
  for (const {language, denied, action} of cases) {
    const selected = language === 'en' && !denied;
    const page = await browser.newPage({ viewport: { width: language === 'en' ? 390 : 320, height: 800 }, reducedMotion: 'reduce' });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(denied => {
      window.__paintedText = [];
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (...args) { window.__paintedText.push(args[0]); return original.apply(this, args); };
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        watchPosition(success, failure) { setTimeout(() => denied ? failure({ code: 1 }) : success({timestamp:Date.now(),
          coords:{latitude:14.7565,longitude:121.045,accuracy:12.5}}), 10); return 1; }, clearWatch() {},
      } });
      document.addEventListener('DOMContentLoaded', () => {
        document.documentElement.style.setProperty('--pulso-safe-top','24px');
        document.documentElement.style.setProperty('--pulso-safe-bottom','24px');
      });
    }, denied);
    let calls = 0;
    await page.route('https://camera.example.invalid/api/reports/analyze', route => {
      calls++;
      assert.ok(route.request().postDataBuffer().includes(Buffer.from('["Roads & Bridges","Drainage & Flooding"]')));
      if (action) return route.fulfill({ json: { analysis_status:action==='retake_dark'?'unavailable':'suggested',
        screening: { version:'pulso-relogic-screening-v1',outcome:'restricted_upload',submission_allowed:false,decision:{action,dismissible:false} } } });
      return route.fulfill({ json: { category: 'Roads', screening: { version:'pulso-relogic-screening-v1',provider_state:'suggested',
        outcome:'submit_for_review',submission_allowed:true,authenticity:'screen_suspected',category_fit:'mismatch_selected' } } });
    });
    await page.goto(`${base}?lang=${language}${selected ? '&selected' : ''}`);
    const shutter = page.getByRole('button',{name:'Take photo',exact:true});
    await shutter.waitFor();
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
    const deck = page.locator('footer[data-camera-live-controls]');
    const watermark = page.locator('[data-camera-watermark]');
    await watermark.waitFor();
    const expected = selected ? /Barangay 171, Caloocan City/ : denied ? /GPS unavailable|Walang GPS reading/ : /Lat 14\.756500 · Lng 121\.045000/;
    await page.waitForFunction(pattern => new RegExp(pattern).test(document.querySelector('[data-camera-watermark]')?.innerText), expected.source);
    assert.doesNotMatch(await watermark.innerText(), /PRIVATE/);
    assert.equal(await deck.evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.ok(await deck.locator('[role="status"]').evaluate(node => node.offsetHeight <= 1));
    const stamp = await watermark.boundingBox();
    const controls = await deck.boundingBox();
    const video = await page.locator('video').boundingBox();
    assert.ok(stamp.y + stamp.height <= controls.y + 1, 'The live watermark must be above the buttons.');
    assert.ok(video.y + video.height >= controls.y + controls.height - 1, 'Full mode must retain the camera feed behind the bottom controls.');
    if (!action) await page.screenshot({ path: `../scratch/native-report-entry/camera/${language}-${denied?'denied':'estimate'}.png` });
    await shutter.click();
    if (action) {
      const guidance = action==='retake_dark' ? /photo is too dark|Masyadong madilim/ : /private interior with no visible|Loob ng bahay ang nasa larawan/;
      await page.getByText(guidance).last().waitFor();
      assert.equal(await page.getByRole('button',{name:'Use this photo',exact:true}).count(),0);
      assert.equal(await shutter.count(),0);
      const retake=page.getByRole('button',{name:'Retake photo',exact:true});
      await retake.click();
      await shutter.waitFor();
      assert.equal(await page.evaluate(()=>window.__capture),undefined);
      assert.equal(calls,1);
      assert.deepEqual(errors,[]);
      await page.close();
      continue;
    }
    await page.waitForFunction(() => Boolean(window.__capture));
    assert.equal(await page.getByRole('button',{name:'Use this photo',exact:true}).count(),0);
    const capture = await page.evaluate(() => window.__capture);
    assert.ok(capture.size > 0 && capture.type === 'image/jpeg');
    assert.equal(capture.provenance.source,'camera');
    assert.ok(capture.provenance.capturedAt);
    assert.equal(Boolean(capture.provenance.deviceFix),!denied);
    assert.deepEqual(await page.evaluate(() => window.__paintedText),[],'Evidence contains no burned-in explanatory text.');
    assert.equal(calls,1);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('PASS: native camera controls, provenance, denied GPS, review, dark and private-interior retake; EN/TL.');
} finally { await browser.close(); await new Promise(done => server.close(done)); }
