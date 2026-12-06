// Real native UI components with synthetic device/API fixtures; no real submission.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const base = process.env.PULSO_NATIVE_REVIEW_URL || 'http://127.0.0.1:5173';
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
await mkdir('../scratch/native-report-entry', { recursive: true });
try {
  for (const [language, dark, width, accuracy] of [['en', true, 390, 119], ['tl', false, 320, 8], ['en', false, 320, 5], ['tl', true, 390, 119]]) {
    const reducedMotion = dark ? 'reduce' : 'no-preference';
    const context = await browser.newContext({ viewport: { width, height: 850 }, reducedMotion });
    await context.addInitScript(({ language, dark }) => {
      localStorage.setItem('pulso_language', language);
      localStorage.setItem('i18nextLng', language);
      localStorage.setItem('pulso_theme_mode', dark ? 'dark' : 'light');
    }, { language, dark });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const fixture = `${base}/tests/native-report-entry.html?accuracy=${accuracy}`;
    await page.goto(fixture);
    const report = page.locator('.native-home__report');
    assert.ok(await page.locator('a[href="/login"]').count(), 'Sign-in remains available separately');
    await report.click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor();
    assert.equal(await page.locator('[data-review-route]').textContent(), '/');
    assert.equal(await sheet.evaluate(node => getComputedStyle(node).animationName),
      reducedMotion === 'reduce' ? 'none' : 'native-guest-report-enter');
    assert.equal(await sheet.getByRole('link').count(), 2);
    assert.equal(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
    await page.keyboard.press('Tab');
    assert.ok(await sheet.evaluate(node => node.contains(document.activeElement)));
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    assert.ok(await report.evaluate(node => document.activeElement === node), 'Dismissal returns focus to Report');

    await report.click();
    assert.ok(await page.evaluate(() => window.__SAMPLE_nativeBack()), 'Android Back dismisses the choice');
    await sheet.waitFor({ state: 'hidden' });
    await report.click();
    await sheet.locator('a[href^="/login"]').click();
    await page.waitForFunction(() => document.querySelector('[data-review-route]')?.textContent === '/login?returnTo=%2Freport');

    await page.goto(fixture);
    await report.click();
    await sheet.getByRole('link', { name: /Report as a guest|Mag-ulat bilang bisita/ }).click();
    await page.waitForFunction(() => document.querySelector('[data-review-route]')?.textContent === '/report?source=guest');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.getByText(new RegExp(`±${accuracy}m`)).waitFor();
    const alignment = await page.locator('[data-report-location-card]').evaluate(node => {
      const pin = node.firstElementChild.getBoundingClientRect();
      const address = node.querySelector('section').getBoundingClientRect();
      const coordinates = node.querySelector('[data-location-coordinates]').getBoundingClientRect();
      return { pin: { right: pin.right, top: pin.top }, address: { left: address.left, top: address.top, bottom: address.bottom }, coordinates: { top: coordinates.top } };
    });
    assert.ok(alignment.address.left > alignment.pin.right && Math.abs(alignment.address.top - alignment.pin.top) < 6, 'Address sits beside pin');
    assert.ok(alignment.coordinates.top >= alignment.address.bottom, 'Coordinates stay below the address');
    assert.equal(await page.getByText(/GPS selected|Napiling GPS/i).count(), 0);
    assert.equal(await page.getByRole('button', { name: /Change location|Baguhin ang lokasyon|Resync GPS/i }).count(), 0);
    assert.equal(await page.getByText(/selected location is kept|Nananatili ang napiling lokasyon/i).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.screenshot({ path: `../scratch/native-report-entry/report-${language}-${dark ? 'dark' : 'light'}.png`, fullPage: true });
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.deepEqual(errors, []);
    await context.close();
  }
  for (const query of ['signedIn=1', 'denied=1']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 850 } });
    const page = await context.newPage();
    await page.goto(`${base}/tests/native-report-entry.html?${query}`);
    await page.locator('.native-home__report').click();
    if (query === 'denied=1') {
      await page.getByRole('dialog').locator('a[href^="/report"]').click();
    } else {
      await page.waitForFunction(() => document.querySelector('[data-review-route]')?.textContent === '/report');
    }
    await page.locator('footer button').last().waitFor();
    assert.equal(await page.getByRole('dialog').count(), 0);
    if (query === 'denied=1') await page.locator('#report-location-editor').waitFor();
    await context.close();
  }
  console.log('PASS: guest and sign-in choices, slide-up and reduced motion, dismissal with keyboard and Android Back, signed-in shortcut, GPS fallback, EN/TL and narrow reflow.');
} finally { await browser.close(); }
