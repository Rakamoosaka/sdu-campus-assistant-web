// Builds the Final Project Document and the sample timetable PDF for the exam commission.
// Run from this folder: node build.mjs
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

// A schedule laid out like the SDU portal's PDF, so testers can upload a timetable without a portal account.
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
const page = await browser.newPage();
await page.setContent(portalSchedule());
await page.pdf({ path: here + 'sample-schedule.pdf', landscape: true });

await page.goto('file://' + here + 'index.html');
await page.waitForLoadState('networkidle');
await page.pdf({ path: here + 'Project 1.14 final project document - 05P.pdf', format: 'A4', preferCSSPageSize: true,
  printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
  footerTemplate: '<div style="width:100%;text-align:center;font-family:Times New Roman;font-size:10pt"><span class="pageNumber"></span></div>' });
await browser.close();
