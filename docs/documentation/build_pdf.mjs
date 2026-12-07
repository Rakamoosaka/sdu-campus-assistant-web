// Builds the PDF from index.html. Run from this folder: node build_pdf.mjs
import { chromium } from '../../web/node_modules/playwright/index.mjs';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const b = await chromium.launch();
const p = await b.newPage();
await p.goto('file://' + here + 'index.html');
await p.waitForLoadState('networkidle');
await p.pdf({ path: here + 'Project 1.14 documentation - 05P.pdf', format: 'A4', preferCSSPageSize: true, printBackground: true,
  displayHeaderFooter: true, headerTemplate: '<span></span>',
  footerTemplate: '<div style="width:100%;text-align:center;font-family:Times New Roman;font-size:10pt"><span class="pageNumber"></span></div>' });
await b.close();
