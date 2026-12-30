#!/usr/bin/env node
// Render the real panel.html with a test Twitch helper and save the store
// screenshot (1024 x 768 PNG, 4:3).
//
// Needs Playwright with Chromium:
//   npm i --no-save playwright
//   npx playwright install chromium
//
// Run from the repo root:
//   node twitch-extension/tools/render_screenshot.mjs
//
// The page is the live test copy of the extension at /ext/panel.html (same
// files as twitch-extension/src/). Set PANEL_URL to use a local server.

import { chromium } from 'playwright';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'assets', 'screenshot-1024x768.png');
const PANEL_URL = process.env.PANEL_URL || 'https://www.pixelclip.tech/ext/panel.html';

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 512, height: 384 },
  deviceScaleFactor: 2,
});

// Test Twitch Extension Helper. This makes Bits active and sends four boosts.
await context.addInitScript(() => {
  const products = [
    { sku: 'boost100', displayName: 'Boost', cost: { amount: 100 } },
    { sku: 'boost500', displayName: 'Super Boost', cost: { amount: 500 } },
    { sku: 'boost1000', displayName: 'Mega Boost', cost: { amount: 1000 } },
  ];
  window.__products = products;
  window.Twitch = {
    ext: {
      onAuthorized(cb) {
        setTimeout(() => cb({ channelId: '1', clientId: 'test', token: 'test' }), 0);
      },
      features: {
        isBitsEnabled: true,
        onChanged(cb) {
          window.__featuresChanged = cb;
        },
      },
      bits: {
        getProducts() {
          return Promise.resolve(products);
        },
        onTransactionComplete(cb) {
          window.__txComplete = cb;
        },
        onTransactionCancelled(cb) {
          window.__txCancelled = cb;
        },
        useBits() {},
        showBitsBalance() {},
      },
    },
  };
});

const page = await context.newPage();
await page.goto(PANEL_URL, { waitUntil: 'networkidle' });
await page.waitForSelector('.boost-btn');

await page.evaluate(async () => {
  const p = window.__products;
  const sends = [
    { transactionID: 't1', initiator: 'other_user', displayName: 'pixelpal', product: p[0] },
    { transactionID: 't2', initiator: 'other_user', displayName: 'nightowl', product: p[1] },
    { transactionID: 't3', initiator: 'other_user', displayName: 'mika', product: p[0] },
    { transactionID: 't4', initiator: 'current_user', displayName: '', product: p[2] },
  ];
  for (const tx of sends) window.__txComplete(tx);
  await new Promise((r) => setTimeout(r, 900));

  // Show the panel at its Twitch size (320 x 300) on a neutral dark page.
  document.documentElement.style.background = '#0e0e10';
  document.body.style.cssText =
    'margin:0;width:100%;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0e0e10;';
  const panel = document.getElementById('panel');
  panel.style.width = '320px';
  panel.style.height = '300px';
  panel.style.minHeight = '0';
  panel.style.borderRadius = '8px';
  panel.style.boxShadow =
    '0 0 0 1px rgba(255,255,255,0.08), 0 10px 30px rgba(0,0,0,0.45)';
});

await page.screenshot({ path: OUT, type: 'png' });
await browser.close();
console.log('wrote', OUT);
