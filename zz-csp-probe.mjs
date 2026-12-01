import { chromium } from '@playwright/test';
const b = await chromium.launch(); const p = await b.newPage();
const msgs = [];
p.on('console', (m) => msgs.push(`${m.type()}: ${m.text().slice(0, 200)}`));
p.on('pageerror', (e) => msgs.push('pageerror: ' + e.message.slice(0, 200)));
await p.goto('http://localhost:4174/yanota/'); await p.waitForTimeout(2500);
console.log('URL', p.url()); console.log(msgs.join('\n'));
await b.close();
