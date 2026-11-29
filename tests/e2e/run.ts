/**
 * End-to-end + accessibility suite. Serves the production build exactly like Netlify (headers,
 * CSP, SPA fallback), mocks every upstream API, drives each feature like a user, and runs an
 * axe-core WCAG 2.2 AA audit of every screen in light and dark mode.
 *
 *   npm run build && npm run test:e2e
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, ConsoleMessage, Dialog, Page, Request, Response, Route } from 'playwright';
import { startStatic } from './static-server.ts';
import { buildHourly, VALID_GEMINI_KEY } from '../helpers/mock-upstream.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SP = fs.mkdtempSync(path.join(os.tmpdir(), 'breathewise-e2e-'));
const shots = process.env.E2E_SHOTS || path.join(SP, 'shots');
fs.mkdirSync(shots, { recursive: true });
const PORT = Number(process.env.E2E_PORT || 4995);
const server = await startStatic(path.join(ROOT, 'dist'), PORT);
const base = `http://127.0.0.1:${PORT}`;
const AXE_SOURCE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const SCREENS = ['Overview', 'Trends', 'Health Advisor', 'Action Planner', 'Challenges', 'Workouts', 'Share Progress', 'API Keys', 'Privacy & Display'];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const problems: string[] = [];
const passed: string[] = [];
let aqRequests = 0;

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });

async function setupRoutes(context: BrowserContext) {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route: Route) => {
    const host = new URL(route.request().url()).hostname;
    if (!host.includes('fonts.g')) problems.push(`[unexpected request] ${route.request().url()}`);
    return route.abort();
  });
  await context.route(/open-meteo\.com\//, (route: Route) => {
    const url = new URL(route.request().url());
    if (url.hostname.includes('geocoding')) {
      const n = (url.searchParams.get('name') || '').toLowerCase();
      if (n.startsWith('lond')) return json(route, { results: [{ name: 'London', admin1: 'England', country: 'United Kingdom', latitude: 51.50853, longitude: -0.12574 }] });
      if (n.startsWith('kra')) return json(route, { results: [{ name: 'Krakow', admin1: 'Lesser Poland', country: 'Poland', latitude: 50.06, longitude: 19.94 }] });
      return json(route, {});
    }
    const h = buildHourly(Number(url.searchParams.get('latitude')));
    if (url.hostname.includes('air-quality')) {
      aqRequests++;
      return json(route, {
        current: { time: h.currentTime, us_aqi: Math.round(h.base * 1.4 + 20), european_aqi: Math.round(h.base * 0.8), pm2_5: h.base, pm10: h.base * 1.6, nitrogen_dioxide: h.base * 0.4, sulphur_dioxide: 6, ozone: 48, carbon_monoxide: 410 },
        hourly: { time: h.time, pm2_5: h.series.pm25, pm10: h.series.pm10, us_aqi: h.series.usAqi, european_aqi: h.series.euAqi, nitrogen_dioxide: h.series.no2, sulphur_dioxide: h.series.pm25.map(() => 6), ozone: h.series.ozone },
      });
    }
    return json(route, { current: { temperature_2m: 4.2, relative_humidity_2m: 71, wind_speed_10m: 5.5 }, hourly: { time: h.time, wind_speed_10m: h.series.wind } });
  });
  await context.route('https://generativelanguage.googleapis.com/**', (route: Route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (req.headers()['x-goog-api-key'] !== VALID_GEMINI_KEY) return json(route, { error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT' } }, 400);
    if (new URL(req.url()).pathname.endsWith('/models')) return json(route, { models: [{ name: 'models/gemini-flash-test', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-pro-test', supportedGenerationMethods: ['generateContent'] }] });
    return json(route, { candidates: [{ content: { role: 'model', parts: [{ text: '[]' }] } }] });
  });
}

function watch(page: Page, tag: string) {
  page.on('dialog', async (d: Dialog) => {
    problems.push(`[${tag}] native ${d.type()} dialog used: "${d.message()}"`);
    await d.dismiss();
  });
  page.on('console', (m: ConsoleMessage) => {
    const t = m.text();
    if ((m.type() === 'error' || m.type() === 'warning') && !/Failed to load resource: (the server responded with a status of 400|net::ERR_FAILED)/.test(t)) problems.push(`[${tag} console.${m.type()}] ${t}`);
  });
  page.on('requestfailed', (r: Request) => {
    if (!r.url().includes('fonts.g')) problems.push(`[${tag} requestfailed] ${r.url()} ${r.failure()?.errorText}`);
  });
  page.on('pageerror', (e: Error) => problems.push(`[${tag} pageerror] ${e.message}`));
  page.on('response', (r: Response) => {
    if (r.url().startsWith(base) && r.status() >= 400) problems.push(`[${tag} http ${r.status()}] ${r.url()}`);
  });
}

async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed.push(name);
  } catch (err) {
    problems.push(`[FAILED] ${name}: ${(err as Error).message.split('\n').filter((l) => l.trim()).slice(0, 4).join(' | ')}`);
    await page.screenshot({ path: path.join(shots, `fail-${name.slice(0, 20).replace(/\W+/g, '_')}.png`) }).catch(() => undefined);
    await page.keyboard.press('Escape').catch(() => undefined);
  }
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
await setupRoutes(ctx);
const page = await ctx.newPage();
watch(page, 'main');
await page.addInitScript(() => {
  document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP violation: ${(e as SecurityPolicyViolationEvent).violatedDirective} ${(e as SecurityPolicyViolationEvent).blockedURI}`));
});
const nav = (label: string) => page.getByRole('navigation', { name: 'Main' }).first().getByRole('button', { name: label, exact: true }).click();
const toast = (re: RegExp) => page.getByText(re).first().waitFor({ timeout: 10000 });
const mobileOverflow: Record<string, number> = {};

await step('onboarding: validation errors, keyboard city combobox, create profile', async () => {
  await page.goto(`${base}/deep/link`);
  await page.getByRole('button', { name: 'Create my profile' }).click();
  await page.getByText('Enter at least 2 characters.').waitFor();
  await page.getByLabel('Your name').fill('Priya Sharma');
  const city = page.getByRole('combobox', { name: 'City' });
  await city.fill('Lond');
  await page.getByRole('option', { name: /London/ }).waitFor();
  await city.press('Enter');
  await page.getByRole('button', { name: 'Create my profile' }).click();
  await page.getByRole('heading', { name: 'What to do now' }).waitFor({ timeout: 15000 });
  if (!(await page.getByRole('heading', { level: 2, name: /^London/ }).isVisible())) throw new Error('city not London');
});

await step('overview: Refresh really refetches live data', async () => {
  await page.waitForTimeout(300);
  const before = aqRequests;
  await page.getByRole('button', { name: 'Refresh live air data' }).click();
  await page.waitForFunction(() => !document.body.textContent.includes('Refreshing…'));
  await page.waitForTimeout(300);
  if (aqRequests <= before) throw new Error(`no new request (before ${before}, after ${aqRequests})`);
});

await step('overview: change city via picker updates the neighborhood too', async () => {
  await page.getByRole('button', { name: 'Change', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search for a city' }).fill('Kra');
  await page.getByRole('option', { name: /Krakow/ }).click();
  await page.getByRole('heading', { level: 2, name: /^Krakow/ }).waitFor();
  const h = (await page.getByRole('heading', { level: 2, name: /^Krakow/ }).textContent()) ?? '';
  if (!/Lesser Poland/.test(h)) throw new Error(`neighborhood not updated: ${h}`);
  await toast(/Location set to Krakow/);
  await page.getByRole('button', { name: 'Get my daily plan' }).click();
  await page.getByRole('heading', { name: 'Action planner' }).waitFor();
  await nav('Overview');
  await page.getByRole('button', { name: 'Hourly values' }).click();
  await page.locator('table tbody tr').first().waitFor();
});

await step('trends: refresh, range, layers, heatmap keys, compare', async () => {
  await nav('Trends');
  await page.getByRole('heading', { name: 'Air trends' }).waitFor();
  const before = aqRequests;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.waitForTimeout(500);
  if (aqRequests <= before) throw new Error('trends refresh did not refetch');
  await page.getByRole('radio', { name: '7 days' }).click();
  await page.getByRole('button', { name: /NO₂/ }).click();
  if ((await page.getByRole('button', { name: /NO₂/ }).getAttribute('aria-pressed')) !== 'true') throw new Error('layer toggle');
  await page.getByRole('radio', { name: '48h' }).click();
  const checked = page.getByRole('radiogroup', { name: 'Hour' }).getByRole('radio', { checked: true });
  await checked.focus();
  const firstLabel = await checked.getAttribute('aria-label');
  await page.keyboard.press('ArrowRight');
  const secondLabel = await page.getByRole('radiogroup', { name: 'Hour' }).getByRole('radio', { checked: true }).getAttribute('aria-label');
  if (firstLabel === secondLabel) throw new Error('heatmap arrow key');
  await page.getByLabel('Compare with').selectOption('London');
  await page.waitForTimeout(600);
});

await step('health: profile edit/save, custom trigger, generate, memory add/delete, chat', async () => {
  await nav('Health Advisor');
  await page.getByRole('heading', { name: 'Health advisor' }).waitFor();
  await page.getByRole('button', { name: 'Asthma', exact: true }).click();
  await page.getByText('Unsaved changes').waitFor();
  await page.getByLabel('Add a trigger (e.g. pollen)').fill('Birch pollen');
  await page.getByLabel('Add a trigger (e.g. pollen)').press('Enter');
  await page.getByRole('button', { name: 'Birch pollen' }).waitFor();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await toast(/Health profile saved/);
  await page.getByRole('button', { name: /Generate forecast|Update forecast/ }).first().click();
  await page.getByText('Day by day').waitFor({ timeout: 15000 });
  await page.getByLabel('Detail to remember').fill('Allergic to cat dander');
  await page.getByRole('button', { name: 'Add detail' }).click();
  await page.getByText('Allergic to cat dander').waitFor();
  await page.getByRole('button', { name: 'Forget: Allergic to cat dander' }).click();
  await page.getByText('Allergic to cat dander').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /I have asthma triggered by PM2.5/ }).click();
  await page.getByText(/Built-in guidance answered/).waitFor({ timeout: 15000 });
});

await step('planner: household dialog (clearable number), build plan, add challenge, chat clear via dialog', async () => {
  await nav('Action Planner');
  await page.getByRole('button', { name: 'Household' }).click();
  const size = page.getByLabel('People in household');
  await size.fill('');
  if ((await size.inputValue()) !== '') throw new Error('number field snapped back');
  await page.getByRole('button', { name: 'Save household' }).click();
  await page.getByText('Enter a whole number from 1 to 20.').waitFor();
  await size.fill('5');
  await page.getByRole('button', { name: 'Save household' }).click();
  await toast(/Household saved/);
  await page.getByRole('button', { name: /Build my plan|Regenerate plan/ }).first().click();
  await page.getByText('Today’s routines').waitFor({ timeout: 15000 });
  await page.getByRole('radio', { name: 'Free' }).click();
  await page.getByRole('button', { name: 'Add challenge' }).click();
  await page.getByRole('button', { name: 'Added' }).waitFor();
  await page.getByLabel('Message the advisor').fill('Should I open the windows?');
  await page.getByLabel('Message the advisor').press('Enter');
  await page.getByText('Should I open the windows?').waitFor();
  await page.getByRole('button', { name: 'Clear conversation' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear conversation' }).click();
  await toast(/Conversation cleared/);
});

await step('challenges: log, create (validation), delete via dialog, leaderboard', async () => {
  await nav('Challenges');
  await page.getByRole('heading', { name: 'Challenges', exact: true }).waitFor();
  await page.getByRole('button', { name: /^Log / }).first().click();
  await toast(/\+\d+ points/);
  await page.getByRole('button', { name: 'New challenge' }).first().click();
  await page.getByRole('button', { name: 'Create challenge' }).click();
  await page.getByText('Use at least 4 characters.').first().waitFor();
  await page.getByLabel('Points').fill('');
  await page.getByLabel('Title').fill('Car-free Sunday');
  await page.getByLabel('What to do').fill('Leave the car at home for the whole day.');
  await page.getByLabel('Points').fill('80');
  await page.getByLabel('Air quality impact').fill('Fewer engines on our street.');
  await page.getByRole('button', { name: 'Create challenge' }).click();
  await toast(/Created “Car-free Sunday”/);
  await page.getByRole('button', { name: 'Delete Car-free Sunday' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await toast(/Challenge deleted/);
  await page.getByRole('radio', { name: 'Leaderboard' }).click();
  await page.getByText('You', { exact: true }).waitFor();
  await page.getByRole('radio', { name: 'Krakow' }).click();
  await page.waitForTimeout(300);
});

await step('workouts: clearable inputs, log, CSV + GPX import, delete via dialog, strap fallback', async () => {
  await nav('Workouts');
  await page.getByRole('heading', { name: 'Workouts' }).waitFor();
  const minutes = page.getByLabel('Minutes');
  await minutes.fill('');
  if ((await minutes.inputValue()) !== '') throw new Error('minutes snapped back');
  await page.getByRole('button', { name: 'Save workout' }).click();
  await page.getByText(/1–600 minutes/).waitFor();
  await minutes.fill('45');
  await page.getByLabel('Title').fill('E2E Tempo Run');
  await page.getByRole('button', { name: 'Save workout' }).click();
  await toast(/Workout saved/);
  const csv = path.join(SP, 'w.csv');
  fs.writeFileSync(csv, 'Activity Name,Activity Type,Elapsed Time,Distance\n"Evening Ride",Ride,3600,22.5\nTreadmill,Run,1500,4\n');
  await page.locator('input[type=file]').setInputFiles(csv);
  await toast(/Imported 2 workouts/);
  const gpx = path.join(SP, 'w.gpx');
  const now = Date.now() - 86400000;
  fs.writeFileSync(gpx, `<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"><trk><name>Canal Loop</name><trkseg>${[0, 1, 2, 3]
    .map((i) => `<trkpt lat="${51.5 + i * 0.01}" lon="-0.12"><time>${new Date(now + i * 600000).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${140 + i}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`)
    .join('')}</trkseg></trk></gpx>`);
  await page.locator('input[type=file]').setInputFiles(gpx);
  await toast(/Imported “Canal Loop”/);
  await page.getByText(/30 min.*14[12] BPM/).waitFor();
  await page.getByRole('button', { name: 'Delete E2E Tempo Run' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await toast(/Workout deleted/);
  await page.getByRole('button', { name: 'Pair heart-rate strap' }).click();
  await toast(/Bluetooth pairing needs Chrome or Edge|Bluetooth/);
});

await step('share: theme/format, download PNG, copy caption', async () => {
  await nav('Share Progress');
  await page.getByRole('radio', { name: 'Pine' }).click();
  await page.getByRole('radio', { name: 'Square' }).click();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  if (!(await dl).suggestedFilename().endsWith('.png')) throw new Error('png name');
  await page.getByRole('button', { name: 'Copy caption' }).click();
  await page.getByRole('button', { name: 'Copied' }).waitFor();
});

await step('api keys: bad key error, good key saved + model list, remove, remember switch', async () => {
  await nav('API Keys');
  await page.getByText('Live data reachable (free tier, no key needed).').waitFor({ timeout: 10000 });
  await page.getByLabel('API key', { exact: true }).fill('AIza-wrong');
  await page.getByRole('button', { name: 'Test & save' }).first().click();
  await page.getByText(/key was rejected/).waitFor();
  await page.getByLabel('API key', { exact: true }).fill(VALID_GEMINI_KEY);
  await page.getByRole('button', { name: 'Test & save' }).first().click();
  await page.getByText('Key verified. Answers will use gemini-flash-test.').waitFor();
  await page.getByLabel('Model').selectOption('gemini-pro-test');
  await page.getByText('Answers will use gemini-pro-test.').waitFor();
  await page.getByRole('switch', { name: 'Remember keys on this device' }).click();
  if ((await page.getByRole('switch', { name: 'Remember keys on this device' }).getAttribute('aria-checked')) !== 'false') throw new Error('switch');
  await page.getByRole('switch', { name: 'Remember keys on this device' }).click();
  await page.getByRole('button', { name: 'Remove key' }).click();
  await toast(/Gemini key removed/);
});

await step('privacy: name, theme, accent keyboard, switches, export, clear chats, restore, delete', async () => {
  await nav('Privacy & Display');
  await page.getByLabel('Display name').fill('Priya S.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await toast(/Name updated/);
  await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  await page.getByRole('radio', { name: 'Teal' }).focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.documentElement.getAttribute('data-accent') === 'nordic');
  await page.getByRole('switch', { name: 'Anonymous mode' }).click();
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-checked="true"]') !== null);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const backup = path.join(SP, 'backup-full.json');
  await (await dl).saveAs(backup);
  await page.getByRole('button', { name: 'Clear conversations' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear conversations' }).click();
  await toast(/Conversations cleared/);
  await page.locator('input[type=file]').setInputFiles(backup);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore backup' }).click();
  await page.getByRole('heading', { name: 'What to do now' }).waitFor({ timeout: 15000 });
  await nav('Privacy & Display');
  await page.getByRole('button', { name: 'Delete all data' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete permanently' }).click();
  await page.getByText('Saved API keys were kept.').waitFor();
});

await step('sample data → "Start my own profile" via confirm dialog', async () => {
  await page.getByRole('button', { name: 'Explore sample data' }).click();
  await page.getByRole('heading', { name: 'What to do now' }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Start my own profile' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear sample data' }).click();
  await page.getByRole('heading', { name: 'Set up your workspace' }).waitFor();
});

await step('mobile: every screen without horizontal overflow; drawer works', async () => {
  await page.getByRole('button', { name: 'Explore sample data' }).click();
  await page.getByRole('heading', { name: 'What to do now' }).waitFor({ timeout: 15000 });
  await page.setViewportSize({ width: 375, height: 812 });
  for (const label of SCREENS) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('dialog', { name: 'Navigation menu' }).getByRole('button', { name: label, exact: true }).click();
    await page.waitForTimeout(700);
    mobileOverflow[label] = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.screenshot({ path: path.join(shots, `m-${label.replace(/\W+/g, '_')}.png`), fullPage: true });
  }
  const bad = Object.entries(mobileOverflow).filter(([, v]) => v > 0);
  if (bad.length) throw new Error(`overflow: ${JSON.stringify(bad)}`);
});


/** Injected via CDP evaluate (not a <script> tag) so the page's strict CSP stays enforced. */
async function audit(label: string, theme: string) {
  const hasAxe = await page.evaluate(() => 'axe' in window);
  if (!hasAxe) await page.evaluate(AXE_SOURCE);
  const violations = await page.evaluate(async () => {
    // biome-ignore lint/suspicious/noExplicitAny: axe is injected at runtime
    const res = await (window as any).axe.run(document, { preload: false, runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } });
    return res.violations.map((v: { id: string; impact: string; nodes: Array<{ target: string[] }> }) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  });
  for (const v of violations) problems.push(`[axe ${theme} ${label}] ${v}`);
}

await step('accessibility: axe WCAG 2.2 AA on every screen, light and dark', async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const theme of ['Light', 'Dark']) {
    await nav('Privacy & Display');
    await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: theme }).click();
    await page.waitForTimeout(300);
    for (const label of SCREENS) {
      await nav(label);
      await page.waitForTimeout(900);
      await audit(label, theme);
    }
  }
  await nav('Privacy & Display');
  await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Light' }).click();
});

await step('desktop screenshots of every screen (light)', async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const label of SCREENS) {
    await nav(label);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(shots, `d-${label.replace(/\W+/g, '_')}.png`), fullPage: true });
  }
});

await browser.close();
server.close();
console.log(passed.map((p) => `PASS  ${p}`).join('\n'));
console.log(`--- problems (${problems.length}) ---`);
console.log(problems.length ? problems.join('\n') : 'none');
console.log(`screenshots: ${shots}`);
process.exit(problems.length ? 1 : 0);
