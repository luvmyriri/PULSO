import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const base = process.env.PULSO_NATIVE_REVIEW_URL || 'http://127.0.0.1:5188';
const publicOrigin = 'https://srv1857115.hstgr.cloud';
const provider = `window.grecaptcha={render(node,options){window.__SAMPLE_options=options;node.textContent='SAMPLE provider challenge';return 1;},reset(){},getResponse(){return 'SAMPLE-token';}}; const callback=new URL(document.currentScript.src).searchParams.get('onload'); if(callback) setTimeout(()=>window[callback]?.(),0);`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const results = [];
await mkdir('../scratch/resident-regression-2026-11-21/browser', { recursive: true });
try {
  for (const language of ['en', 'tl']) {
    const context = await browser.newContext({ viewport: { width: 320, height: 900 }, reducedMotion: 'reduce' });
    await context.addInitScript(language => {
      localStorage.setItem('pulso_language', language); localStorage.setItem('i18nextLng', language);
    }, language);
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname.includes('google.com') && url.pathname.endsWith('/api.js')) return route.fulfill({ contentType: 'application/javascript', body: provider });
      if (['localhost', 'srv1857115.hstgr.cloud'].includes(url.hostname)) {
        const path = ['/mobile/security-check', '/sample'].includes(url.pathname) ? '/tests/native-captcha.html' : url.pathname;
        const response = await route.fetch({ url: base + path + url.search });
        return route.fulfill({ response });
      }
      return route.abort();
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('https://localhost/sample');
    const open = page.getByRole('button', { name: /Complete security check|Kumpletuhin ang security check/ });
    await open.click();
    await page.getByRole('dialog').waitFor();
    const frame = await (await page.locator('iframe').elementHandle()).contentFrame();
    await frame.waitForURL(publicOrigin + '/mobile/security-check?**');
    try { await frame.waitForFunction(() => window.__SAMPLE_options, null, { timeout: 10000 }); }
    catch (error) { console.log(JSON.stringify({ errors, frame: frame.url(), body: await frame.locator('body').innerText() })); throw error; }
    const nonce = new URL(frame.url()).searchParams.get('nonce');
    // Right payload from the wrong source/origin must not unlock sign-in.
    await page.evaluate(nonce => window.postMessage({ type: 'pulso-native-captcha', nonce, status: 'verified', token: 'SAMPLE-forged' }, '*'), nonce);
    await frame.evaluate(() => parent.postMessage({ type: 'pulso-native-captcha', nonce: 'wrong-session', status: 'verified', token: 'SAMPLE-forged' }, 'https://localhost'));
    assert.equal(await page.locator('[data-token]').textContent(), 'none');
    await page.screenshot({ path: `../scratch/resident-regression-2026-11-21/browser/security-${language}.png` });
    await frame.evaluate(() => window.__SAMPLE_options.callback('SAMPLE-provider-token'));
    await page.waitForFunction(() => document.querySelector('[data-token]').textContent === 'SAMPLE-provider-token');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByRole('button', { name: 'SAMPLE reset' }).click();
    assert.equal(await page.locator('[data-token]').textContent(), 'none');
    await open.click();
    const retryFrame = await (await page.locator('iframe').elementHandle()).contentFrame();
    await retryFrame.waitForURL(publicOrigin + '/mobile/security-check?**');
    await retryFrame.waitForFunction(() => window.__SAMPLE_options);
    await retryFrame.evaluate(() => window.__SAMPLE_options['error-callback']());
    await page.locator('[data-error]').filter({ hasText: 'true' }).waitFor();
    assert.equal(await page.locator('[data-token]').textContent(), 'none');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.goto('https://localhost/sample?login=1');
    await page.getByPlaceholder('Enter password').fill('SAMPLE-not-a-real-password');
    await page.getByRole('button', { name: /Complete security check|Kumpletuhin ang security check/ }).click();
    const loginFrame = await (await page.locator('iframe').elementHandle()).contentFrame();
    await loginFrame.waitForURL(publicOrigin + '/mobile/security-check?**');
    await loginFrame.waitForFunction(() => window.__SAMPLE_options);
    const box = await page.locator('iframe').boundingBox();
    assert.ok(box.width >= 304 && box.x >= -1 && box.x + box.width <= 321, 'Actual sign-in challenge fits a narrow phone');
    await page.screenshot({ path: `../scratch/resident-regression-2026-11-21/browser/sign-in-security-${language}.png` });
    await loginFrame.evaluate(() => window.__SAMPLE_options.callback('SAMPLE-provider-token'));
    await page.getByRole('button', { name: /Security check complete|Kumpleto na ang security check/ }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.deepEqual(errors, []);
    results.push({ language, public_origin_challenge: true, forged_messages_rejected: true, reset_and_failure: true });
    await context.close();
  }
  await writeFile('../scratch/resident-regression-2026-11-21/captcha-browser-results.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} finally { await browser.close(); }
