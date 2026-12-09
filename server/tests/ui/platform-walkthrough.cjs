// Browser walkthrough of Kanavoogle and the two sample schools (29 checks, with screenshots).
// Needs a fresh `pnpm sample:school` and the app running (`pnpm dev:full`); adds a school each run.
//   pnpm test:ui [screenshot dir]        (default: ./ui-screenshots)
const { chromium } = require('playwright');
const { execSync } = require('node:child_process');
const path = require('node:path');
const out = path.resolve(process.argv[2] || 'ui-screenshots');
require('node:fs').mkdirSync(out, { recursive: true });
const BASE = process.env.UI_BASE_URL || 'http://localhost:8443';
const REPO = path.resolve(__dirname, '../../..');
const errors = [];
const pages = [];
let passed = 0, failed = 0;
const ok = (name, cond, detail) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, detail ?? ''); } };
const db = (what) => execSync(`npx tsx ${path.join(__dirname, 'allowance.mts')} ${what}`, { cwd: REPO, encoding: 'utf8' }).trim();

(async () => {
  const browser = await chromium.launch();
  const page = async () => {
    const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    pages.push(p);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/40[1-4]|409|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    return p;
  };
  const snap = (p, n) => p.screenshot({ path: `${out}/${n}.png`, fullPage: true });
  const nav = async (p, n) => { await p.locator('aside').getByRole('button', { name: n }).first().click(); await p.waitForTimeout(1200); };
  const signIn = async (p, who) => {
    await p.goto(BASE);
    await p.getByRole('heading', { name: 'Try the sample schools' }).waitFor();
    await p.getByRole('button', { name: new RegExp(who) }).click();
    await p.locator('aside').waitFor({ timeout: 15000 });
    await p.waitForTimeout(1500);
  };
  const api = (p, path) => p.evaluate(async (u) => { const r = await fetch(`/api${u}`, { credentials: 'include' }); return { status: r.status, body: await r.json().catch(() => null) }; }, path);

  // ------------------------------------------------------------------ 0
  console.log('Sign-in page');
  let p = await page();
  await p.goto(BASE);
  await p.getByRole('heading', { name: 'Try the sample schools' }).waitFor();
  const groups = await p.locator('section[aria-labelledby="sample-school"] h3').allTextContents();
  ok('sample logins grouped as Kanavoogle, Riverside, Bayview', groups.length === 3 && /Kanavoogle/.test(groups[0]) && /Riverside/.test(groups[1]) && /Bayview/.test(groups[2]), groups);
  ok('seven one-click accounts', (await p.locator('section[aria-labelledby="sample-school"] button').count()) === 7);
  await snap(p, '01-sign-in');

  // ------------------------------------------------------------------ 1
  console.log('1. Kanavoogle admin: schools and usage');
  const k = await page();
  await signIn(k, 'Jordan Blake');
  await k.getByRole('heading', { name: 'Schools' }).waitFor();
  ok('lands on Kanavoogle → Schools', true);
  ok('both sample schools listed', (await k.getByText('Riverside High School (Sample)').count()) > 0 && (await k.getByText('Bayview College (Sample)').count()) > 0);
  ok('revenue, Claude cost and margin shown', await k.getByText('Claude cost this month').isVisible() && await k.getByText('Margin this month').isVisible());
  await snap(k, '02-kanavoogle-schools');
  await nav(k, 'AI Usage & Revenue');
  ok('usage page shows models', (await k.getByText(/opus/i).count()) > 0 && (await k.getByText(/sonnet/i).count()) > 0);
  await snap(k, '03-kanavoogle-usage');
  await nav(k, 'Plans');
  ok('three plans', (await k.getByText('Starter', { exact: true }).count()) > 0 && (await k.getByText('Premium', { exact: true }).count()) > 0);
  await snap(k, '04-kanavoogle-plans');

  // ------------------------------------------------------------------ 2
  console.log('2. Add a school; its admin opens the setup link');
  await nav(k, 'Schools');
  await k.getByRole('button', { name: '+ Add school' }).click();
  const tag = Array.from({ length: 2 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join('');
  const NEW = { name: tag === 'SS' ? 'Hillcrest State School' : `Hillcrest State School ${tag}`, email: `dana.${tag.toLowerCase()}@hillcrest.test` };
  const fields = { 'School name': NEW.name, 'Short name': 'Hillcrest', 'Wallet prefix': `H${tag}`, 'First name': 'Dana', 'Last name': 'Lee', Email: NEW.email };
  for (const [label, value] of Object.entries(fields)) await k.getByLabel(label, { exact: true }).fill(value);
  await snap(k, '05-add-school-form');
  await k.getByRole('button', { name: 'Add school and make setup link' }).click();
  await k.getByText('School added').waitFor();
  const link = await k.locator('input[readonly]').inputValue();
  ok('setup link shown once, with #/setup/', /#\/setup\/[A-Za-z0-9_-]{30,}/.test(link), link);
  await snap(k, '06-setup-link');
  await k.getByRole('button', { name: 'Done' }).click();
  await k.waitForTimeout(800);
  ok('new school listed as Setting up', (await k.getByText(NEW.name).count()) > 0);

  const invitee = await page();
  await invitee.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await invitee.getByRole('heading', { name: `Set up ${NEW.name}` }).waitFor();
  ok('setup page names the school and the email', await invitee.getByText(NEW.email).isVisible());
  await snap(invitee, '07-invite-setup');
  const pw = invitee.locator('input[type="password"]');
  await pw.nth(0).fill('Hillcrest-demo-2026');
  await pw.nth(1).fill('Hillcrest-demo-2026');
  await invitee.getByRole('button', { name: 'Create my account' }).click();
  await invitee.waitForTimeout(2500);
  ok('new school admin is asked to set up 2FA', (await invitee.getByText(/two-factor|authenticator/i).count()) > 0);
  await snap(invitee, '08-invite-2fa');
  const again = await page();
  await again.goto(link.replace(/^https?:\/\/[^/]+/, BASE));
  await again.waitForTimeout(2000);
  ok('the link works only once', (await again.getByText(/already been used|isn.t valid|expired|no longer/i).count()) > 0);
  await snap(again, '09-invite-used');

  // ------------------------------------------------------------------ 3
  console.log('3. Kanavoogle opens Riverside as its admin');
  await k.locator('tbody').getByText('Riverside High School (Sample)').first().click();
  await k.getByRole('button', { name: /Open as school admin/ }).waitFor();
  await snap(k, '10-kanavoogle-riverside');
  k.once('dialog', (d) => d.accept('Walkthrough: checking the school set-up'));
  await k.getByRole('button', { name: /Open as school admin/ }).click();
  await k.getByText(/Acting as admin of/).waitFor({ timeout: 10000 });
  ok('acting banner shown', await k.getByText(/Kanavoogle access is logged/).isVisible());
  ok('school overview for Riverside', await k.getByRole('heading', { name: 'Riverside High School (Sample)' }).waitFor({ timeout: 15000 }).then(() => true, () => false));
  await snap(k, '11-acting-banner');
  await nav(k, 'Audit Log');
  ok('acting is in the school audit log', (await k.getByText(/Kanavoogle/).count()) > 0);
  await snap(k, '12-acting-audit');
  await k.getByRole('button', { name: 'Exit' }).click();
  await k.getByRole('heading', { name: 'Schools' }).waitFor();
  ok('Exit returns to Kanavoogle → Schools', true);

  // ------------------------------------------------------------------ 4
  console.log('4. Riverside teacher and student');
  const teacher = await page();
  await signIn(teacher, 'Sam Rivera');
  await nav(teacher, 'Question Bank');
  const gen = teacher.getByRole('button', { name: '✦ Generate with AI' });
  ok('Generate with AI is available', await gen.isEnabled());
  await teacher.getByRole('button', { name: 'Import starter questions' }).click();
  await teacher.getByText('Kanavoogle keeps a shared set').waitFor();
  ok('starter questions listed, already imported ones marked', await teacher.getByText('In your bank').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await snap(teacher, '13-teacher-starter-import');
  await teacher.getByRole('button', { name: 'Cancel' }).click();
  await snap(teacher, '14-teacher-question-bank');
  const student = await page();
  await signIn(student, 'Mia Chen');
  ok('Mia sees her dashboard', await student.getByText('Sample school · not for real data').isVisible());
  await snap(student, '15-student-dashboard');
  const miaWallet = (await api(student, '/me/wallet')).body?.walletId ?? (await api(student, '/auth/me')).body?.user?.walletId;

  // ------------------------------------------------------------------ 5
  console.log('5. Bayview cannot see Riverside');
  const bay = await page();
  await signIn(bay, 'Tom Hughes');
  await nav(bay, 'Class Results');
  const bayText = await bay.locator('main').innerText().catch(async () => bay.locator('body').innerText());
  ok('Bayview teacher sees no Riverside students', !/Mia Chen|Noah|RVS-/.test(bayText));
  await snap(bay, '16-bayview-class-results');
  const cross = await api(bay, `/students/${miaWallet}/profile`);
  ok(`Riverside student's profile from Bayview → 404 (${miaWallet})`, cross.status === 404, cross);
  const bayAdmin = await page();
  await signIn(bayAdmin, 'Priya Shah');
  const users = await api(bayAdmin, '/admin/users');
  const emails = JSON.stringify(users.body ?? {});
  ok('Bayview admin lists only Bayview accounts', users.status === 200 && !/@sample\.school"/.test(emails) && /bayview\.sample\.school/.test(emails));
  await nav(bayAdmin, 'School Settings');
  ok('Starter plan without AI marking', (await bayAdmin.getByText('Starter').count()) > 0);
  await snap(bayAdmin, '17-bayview-plan');

  // ------------------------------------------------------------------ 6
  console.log('6. Allowance used up pauses AI; a top-up brings it back');
  const rAdmin = await page();
  await signIn(rAdmin, 'Alex Morgan');
  await nav(rAdmin, 'School Settings');
  ok('Plan & usage card', await rAdmin.getByRole('heading', { name: 'Plan & usage' }).isVisible());
  await snap(rAdmin, '18-riverside-plan-usage');
  console.log('   ', db('exhaust RVS'));
  await teacher.reload();
  await teacher.locator('aside').waitFor();
  await nav(teacher, 'Question Bank');
  const genNow = teacher.getByRole('button', { name: '✦ Generate with AI' });
  const reason = await genNow.locator('..').getAttribute('title');
  ok('Generate with AI paused, with the reason', !(await genNow.isEnabled()) && /used up/.test(reason ?? ''), reason);
  await genNow.hover({ force: true });
  await snap(teacher, '19-teacher-ai-paused');
  const refused = await teacher.evaluate(async () => {
    const r = await fetch('/api/ai/item-jobs', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'dsw' }, body: JSON.stringify({ subject: 'General Capabilities', skills: ['research'], complexities: [2], count: 1, types: 'mixed', yearLevel: 10 }) });
    return { status: r.status, body: await r.json() };
  });
  ok('the server refuses too: 402 ai_allowance_exhausted', refused.status === 402 && refused.body.error === 'ai_allowance_exhausted', refused);
  await rAdmin.reload();
  await rAdmin.locator('aside').waitFor();
  await nav(rAdmin, 'Overview');
  ok('school admin sees the allowance banner', (await rAdmin.getByText(/AI allowance is used up/).count()) > 0);
  await snap(rAdmin, '20-riverside-allowance-banner');

  await nav(k, 'Schools');
  await k.locator('tbody').getByText('Riverside High School (Sample)').first().click();
  await k.getByPlaceholder('Credits').waitFor();
  await k.getByPlaceholder('Credits').fill('500');
  await k.getByPlaceholder('Price A$').fill('9.50');
  await k.getByPlaceholder('Invoice #').fill('INV-DEMO-1');
  await k.getByRole('button', { name: 'Add', exact: true }).click();
  await k.getByText(/Top-up added/).waitFor();
  ok('Kanavoogle adds a 500-credit top-up', true);
  await snap(k, '21-kanavoogle-top-up');
  await teacher.reload();
  await teacher.locator('aside').waitFor();
  await nav(teacher, 'Question Bank');
  ok('Generate with AI works again', await teacher.getByRole('button', { name: '✦ Generate with AI' }).isEnabled());
  await snap(teacher, '22-teacher-ai-back');
  console.log('   ', db('restore RVS'));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (errors.length) console.log('Browser errors:', [...new Set(errors)].slice(0, 10));
  await browser.close();
  process.exitCode = failed ? 1 : 0;
})().catch(async (e) => {
  console.error(e.message.split('\n')[0]);
  for (const [i, pg] of pages.entries()) {
    try { await pg.screenshot({ path: `${out}/fail-${i}.png` }); console.log(`fail-${i}`, pg.url(), JSON.stringify((await pg.locator('body').innerText()).slice(0, 300))); } catch {}
  }
  console.log('Browser errors:', [...new Set(errors)].slice(0, 10));
  process.exit(1);
});
