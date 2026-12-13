// Retakes the Section 5 screenshots from a local copy of the hosted app (sample data).
// Needs the API (SHOWCASE_DATA=1, optionally USE_AI=1) on :8001 and the web app on :5174.
// Run from this folder: node grab_screens.mjs [name ...]   (no names = all)
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE || 'http://localhost:5174';
const IMG = fileURLToPath(new URL('img/', import.meta.url));
const PASSWORD = 'Campus123!'; // demo accounts, listed in section 6.4
const STUDENT = '240103049', ADMIN = '240000002';
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 };
const PHONE = { viewport: { width: 370, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

// The same sample portal schedule as the browser tests (web/e2e/campus.spec.ts), with a fuller week.
function portalSchedule() {
  const cells = {
    'Mo 08:30': 'INF 304 [04-P]|F202', 'Mo 10:30': 'MDE 162 [05-P]|G302', 'Tu 09:30': 'INF 376 [03-N]|D201',
    'Tu 10:30': 'INF 376 [03-N]|D201', 'We 08:30': 'CSS 280 [02-N]|G104', 'Th 09:30': 'MDE 162 [05-P]|G104',
    'Th 11:30': 'INF 321 [01-N]|F202', 'Fr 10:30': 'INF 304 [04-N]|D113/C1', 'Sa 10:30': 'CSS 280 [02-N]|VR 74',
  };
  const days = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  const rows = ['08', '09', '10', '11'].map((hour) => {
    const end = String(Number(hour) + 1).padStart(2, '0');
    return `<tr><th>${hour}:30<br><small>${end}:20</small></th>${days.map((day) => {
      const [course, room] = (cells[`${day} ${hour}:30`] ?? '').split('|');
      return `<td>${course ? `<b>${course}</b><br><span>: ${room}</span>` : ''}</td>`;
    }).join('')}</tr>`;
  });
  return `<style>body{font:16px Arial;margin:10px}table{border-collapse:collapse}
    th,td{border:1px solid #f0d070;min-width:150px;height:78px;text-align:center}</style>
    <b>2026-2027 1 term</b><table><tr><th>Day/Hour</th>${days.map((d) => `<th>${d}</th>`).join('')}</tr>${rows.join('')}</table>`;
}

const browser = await chromium.launch();

async function open(options, login) {
  const context = await browser.newContext({ ...options, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(BASE + '/');
  if (login) {
    await page.getByLabel('SDU ID').fill(login);
    await page.getByPlaceholder('At least 8 characters').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Continue as guest' }).click();
  }
  await page.waitForURL(/\/(map|admin)/);
  await page.waitForLoadState('networkidle');
  return page;
}
const settle = (page, ms = 800) => page.waitForLoadState('networkidle').then(() => page.waitForTimeout(ms));
const shot = (page, name) => page.screenshot({ path: IMG + name + '.png' });
async function openPlace(page, query, name) {
  const box = page.getByLabel('Search campus');
  if (!(await box.isVisible())) await page.getByRole('button', { name: 'Explore' }).click();
  await page.getByLabel('Search campus').fill(query);
  await page.getByRole('button', { name: new RegExp('^' + name) }).first().click();
  await settle(page);
}

const SHOTS = {
  // Route with the Report button in the map's top-right corner.
  async rep1() {
    const page = await open(DESKTOP, STUDENT);
    await openPlace(page, 'G302', 'G302');
    await page.getByRole('button', { name: 'Find route' }).click();
    await settle(page, 1200);
    await shot(page, 'rep1');
  },
  // Place card with opening hours.
  async 's-about'() {
    const page = await open(DESKTOP);
    await openPlace(page, 'Print', 'Print & Stationery');
    await shot(page, 's-about');
  },
  // Assistant: a question with several answers, and the saved chats beside it.
  async 's-assistant'() {
    const page = await open(DESKTOP, STUDENT);
    await page.goto(BASE + '/assistant');
    const ask = async (q) => {
      await page.getByLabel('Ask the campus assistant').fill(q);
      await page.keyboard.press('Enter');
      await page.waitForResponse((r) => r.url().includes('/assistant/query'), { timeout: 90000 });
      await settle(page, 1500);
    };
    await ask('Where can I print my essay?');
    await page.getByRole('button', { name: 'New chat' }).click();
    await ask('Where can I eat on campus?');
    await shot(page, 's-assistant');
  },
  async 'adm-places'() {
    const page = await open(DESKTOP, ADMIN);
    await page.goto(BASE + '/admin/places');
    await settle(page);
    await shot(page, 'adm-places');
  },
  async 'adm-reports'() {
    const page = await open(DESKTOP, ADMIN);
    await page.goto(BASE + '/admin/reports');
    await settle(page);
    await shot(page, 'adm-reports');
  },
  // "Show on map" draws the reported path in red.
  async 'adm-map'() {
    const page = await open(DESKTOP, ADMIN);
    await page.goto(BASE + '/admin/reports');
    await settle(page);
    // The blocked-corridor report, not a place report.
    await page.locator('article').filter({ hasText: /Blocked path/ })
      .getByRole('button', { name: /Show on map/ }).first().click();
    await settle(page, 1500);
    await shot(page, 'adm-map');
  },
  async 'adm-users'() {
    const page = await open(DESKTOP, ADMIN);
    await page.goto(BASE + '/admin/users');
    await settle(page);
    await shot(page, 'adm-users');
  },
  async 'adm-insights'() {
    const page = await open(DESKTOP, ADMIN);
    await page.goto(BASE + '/admin/insights');
    await settle(page, 1500);
    await shot(page, 'adm-insights');
  },
  async 'adm-insights-charts'() {
    const page = await open(DESKTOP, ADMIN);
    await page.goto(BASE + '/admin/insights');
    await settle(page, 1500);
    await page.mouse.wheel(0, 900);
    await settle(page, 800);
    await shot(page, 'adm-insights-charts');
  },
  // The administrator's own menu and the switch to the student view.
  async 'adm-menu'() {
    const page = await open(DESKTOP, ADMIN);
    await settle(page);
    await page.getByRole('button', { name: /Campus Admin|Your account|account/i }).last().click();
    await settle(page, 600);
    await shot(page, 'adm-menu');
  },
  // Upload the portal PDF (tt2: checking the recognised classes), save, then the week (tt1).
  async tt1() {
    const page = await open(DESKTOP, STUDENT);
    const source = await page.context().newPage();
    await source.setContent(portalSchedule());
    const pdf = await source.pdf({ landscape: true });
    await source.close();
    await page.goto(BASE + '/schedule');
    await settle(page);
    await page.getByRole('button', { name: 'Upload schedule' }).first().click();
    await page.getByLabel('Schedule file').setInputFiles({ name: 'Schedule.pdf', mimeType: 'application/pdf', buffer: pdf });
    await page.getByRole('heading', { name: 'Check your classes' }).waitFor({ timeout: 60000 });
    await settle(page, 600);
    await shot(page, 'tt2');
    await page.getByRole('button', { name: 'Save timetable' }).click();
    await settle(page, 1200);
    await page.keyboard.press('Escape');
    await settle(page, 600);
    await shot(page, 'tt1');
  },
  async tt3() {
    const page = await open(DESKTOP, STUDENT);
    await page.goto(BASE + '/announcements');
    await settle(page);
    await shot(page, 'tt3');
  },
  // Writing an announcement on the administrator's Announcements page.
  async tt4() {
    const page = await open(DESKTOP, ADMIN);
    await page.goto(BASE + '/admin/announcements');
    await settle(page);
    await page.getByRole('button', { name: 'New announcement' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Title').fill('Printing is free during exam week');
    await dialog.getByLabel('Message').fill('From Monday to Friday, Print & Stationery prints up to 20 pages a day for free. Bring your student card.');
    await settle(page, 600);
    await shot(page, 'tt4');
  },
  // Phone: place details, with the flag icon on the map.
  async tt9() {
    const page = await open(PHONE, STUDENT);
    await openPlace(page, 'D201', 'D201');
    await shot(page, 'tt9');
  },
};

const wanted = process.argv.slice(2);
for (const [name, take] of Object.entries(SHOTS)) {
  if (wanted.length && !wanted.includes(name)) continue;
  try { await take(); console.log('ok', name); }
  catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); }
}
await browser.close();
