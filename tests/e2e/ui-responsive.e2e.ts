// tests/e2e/ui-responsive.e2e.ts
// Validação das telas no navegador real (Chrome instalado, via playwright-core) contra `next start`:
//  - matriz de aparelhos com alturas reais e safe areas simuladas: sem overflow,
//    sem controles sob notch/status bar/home indicator e com alvos de toque adequados
//  - proteção de rotas (sem sessão → /login?next; logado em /login → /app)
//  - fluxos clicando: nova venda com parcelamento, receber pagamento + desfazer, troca, contrato e perfil
//
//   npm run build && npx next start -p 3100
//   UI_BASE_URL=http://localhost:3100 UI_SCREENSHOT_DIR=<pasta> npx tsx tests/e2e/ui-responsive.e2e.ts

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { createServerClient } from '@supabase/ssr';
import { createTestUser, env, run, test, TestUser, trackTestUser } from './helpers';
import { createCustomer } from '../../src/lib/domain/customers';
import { createItem } from '../../src/lib/domain/items';
import { buildManualSaleCommand } from '../../src/lib/domain/manual-deal-commands';
import { executeDealCommand } from '../../src/lib/domain/command-executor';
import { createLoanContract } from '../../src/lib/domain/loans';

const BASE = (process.env.UI_BASE_URL || 'http://localhost:3100').replace(/\/$/, '');
const SHOTS = process.env.UI_SCREENSHOT_DIR;
type DeviceProfile = { name: string; width: number; height: number; safeTop: number; safeBottom: number };
const DEVICE_MATRIX: DeviceProfile[] = [
  { name: 'Android compacto', width: 360, height: 800, safeTop: 24, safeBottom: 0 },
  { name: 'iPhone SE', width: 375, height: 667, safeTop: 20, safeBottom: 0 },
  { name: 'iPhone 13/14', width: 390, height: 844, safeTop: 47, safeBottom: 34 },
  { name: 'iPhone Pro', width: 393, height: 852, safeTop: 59, safeBottom: 34 },
  { name: 'Android Pixel/Samsung', width: 412, height: 915, safeTop: 24, safeBottom: 0 },
  { name: 'iPhone Pro Max', width: 430, height: 932, safeTop: 59, safeBottom: 34 },
  { name: 'Tablet', width: 768, height: 1024, safeTop: 0, safeBottom: 0 },
  { name: 'Notebook', width: 1024, height: 768, safeTop: 0, safeBottom: 0 },
  { name: 'Desktop compacto', width: 1280, height: 800, safeTop: 0, safeBottom: 0 },
  { name: 'Monitor', width: 1920, height: 1080, safeTop: 0, safeBottom: 0 },
  { name: 'Desktop', width: 1440, height: 900, safeTop: 0, safeBottom: 0 },
  { name: 'Mobile sem inset', width: 390, height: 844, safeTop: 0, safeBottom: 0 },
];
const selectedWidths = process.env.UI_WIDTHS?.split(',').map(Number).filter((width) => Number.isInteger(width) && width > 0);
const DEVICES = selectedWidths ? DEVICE_MATRIX.filter((device) => selectedWidths.includes(device.width)) : DEVICE_MATRIX;
const CHROME = process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => fs.existsSync(p));

let user: TestUser;
let browser: Browser;
let cookies: Array<{ name: string; value: string; url: string }> = [];
const ids: Record<string, string> = {};

async function authedContext(width: number, height = DEVICE_MATRIX.find((device) => device.width === width)?.height ?? 900): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'pt-BR', hasTouch: width < 1024 });
  await ctx.addCookies(cookies);
  return ctx;
}

async function open(page: Page, route: string) {
  const res = await page.goto(`${BASE}${route}`, { waitUntil: 'load', timeout: 60_000 });
  assert.ok(res && res.status() < 400, `${route}: HTTP ${res?.status()}`);
  const sheet = /^\/app\/(receber|(?:estoque|clientes|compras|vendas|trocas|emprestimos|negocios)\/[^/?]+(?:\/editar)?(?:\?|$))/.test(route);
  await page.locator(sheet ? 'dialog[open] h1' : 'main h1').first().waitFor({ timeout: 15_000 });
}

async function applySafeArea(page: Page, device: DeviceProfile) {
  await page.addStyleTag({ content: `:root { --safe-top: ${device.safeTop}px !important; --safe-bottom: ${device.safeBottom}px !important; }` });
}

async function screenshot(page: Page, device: DeviceProfile, route: string) {
  if (!SHOTS || ![375, 390, 393, 412, 430, 1440].includes(device.width) || device.name === 'Mobile sem inset') return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const routeName = route.replace(/^\//, '').replaceAll('/', '_') || 'home';
  await page.screenshot({ path: path.join(SHOTS, `${device.width}x${device.height}-${routeName}.png`) });
}

test('setup: usuário com cliente, estoque, venda parcelada e empréstimo', async () => {
  assert.ok(CHROME, 'Chrome não encontrado (defina CHROME_PATH)');
  user = await createTestUser('ui', { full_name: 'Lucas Martins' });
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  ids.photo = 'loja/' + crypto.randomUUID() + '.png';
  const uploaded = await user.client.storage.from('item-photos').upload(ids.photo, fs.readFileSync('public/icon-192.png'), { contentType: 'image/png' });
  assert.ifError(uploaded.error);
  for (const [model, value] of [['Presage', 2400], ['Prospex', 3100], ['5 Sports', 1550]] as const) {
    const item = await createItem(user.client, user.id, {
      name: 'Seiko ' + model, category: 'relogio', brand: 'Seiko', model, identifier: 'JL-' + value, photoPath: ids.photo,
      acquisitionCost: value - 600, targetSalePrice: value,
    }, [{ category: 'reparo', amount: 50 }]);
    assert.ok(item.ok);
    ids[model] = item.itemId;
  }
  const carlos = await createCustomer(user.client, user.id, { name: 'Carlos Alberto', phone: '83999999999' });
  assert.ok(carlos.ok);
  ids.carlos = carlos.ok ? carlos.customer.id : '';
  const iphone = await createItem(user.client, user.id, { name: 'iPhone 13 128GB Preto', acquisitionCost: 2000, targetSalePrice: 2900 }, [{ category: 'reparo', amount: 250 }]);
  const samsung = await createItem(user.client, user.id, { name: 'Samsung A54', acquisitionCost: 900, targetSalePrice: 1500 });
  assert.ok(iphone.ok && samsung.ok);
  ids.iphone = iphone.ok ? iphone.itemId : '';
  const sale = buildManualSaleCommand({ customerId: ids.carlos, itemId: ids.iphone, totalValue: 3200, cashInflow: 1000, paymentMethod: 'pix', receivable: { totalAmount: 2200, installmentsCount: 4, installmentValue: 550 } });
  assert.ok(sale.ok);
  if (sale.ok) assert.ok((await executeDealCommand(sale.command, { supabase: user.client, userId: user.id, source: 'MANUAL_WEB' })).success);
  const loan = await createLoanContract(user.client, { customerId: ids.carlos, principal: 2000, interestType: 'fixed_amount', interestAmount: 500, installmentsCount: 5, source: 'manual' });
  assert.ok(loan.success);
  ids.loan = loan.loanContractId!;
  const avulso = await createCustomer(user.client, user.id, { name: 'Zé da Feira' }, { provisional: true });
  assert.ok(avulso.ok);
  ids.avulso = avulso.ok ? avulso.customer.id : '';
  const avulsoSale = buildManualSaleCommand({ customerId: ids.avulso, newItem: { name: 'Caixa de som' }, totalValue: 300, cashInflow: 300, paymentMethod: 'pix' });
  assert.ok(avulsoSale.ok);
  if (avulsoSale.ok) assert.ok((await executeDealCommand(avulsoSale.command, { supabase: user.client, userId: user.id, source: 'MANUAL_WEB' })).success);

  // Sessão pelo mesmo formato de cookie do app (@supabase/ssr)
  const jar = new Map<string, string>();
  const ssr = createServerClient(env.url, env.anonKey, {
    cookies: { getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })), setAll: (list: Array<{ name: string; value: string }>) => list.forEach(({ name, value }) => jar.set(name, value)) },
  });
  assert.ifError((await ssr.auth.signInWithPassword({ email: user.email, password: user.password })).error);
  cookies = [...jar.entries()].map(([name, value]) => ({ name, value, url: BASE }));
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
});

test('proteção de rotas no navegador: sem sessão → login com next; logado no /login → /app', async () => {
  const anon = await browser.newContext();
  const page = await anon.newPage();
  await page.goto(`${BASE}/app/clientes`);
  assert.match(page.url(), /\/login\?next=%2Fapp%2Fclientes$/);
  await anon.close();

  const ctx = await authedContext(390);
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login`);
  assert.strictEqual(new URL(p.url()).pathname, '/app');
  await ctx.close();
});

const ROUTES = () => [
  '/app',
  '/app/clientes',
  `/app/clientes/${ids.carlos}`,
  '/app/clientes/novo',
  '/app/estoque',
  '/app/estoque/novo',
  `/app/estoque/${ids.iphone}`,
  '/app/vendas/nova',
  '/app/trocas/nova',
  '/app/emprestimos',
  '/app/emprestimos/novo',
  `/app/emprestimos/${ids.loan}`,
  `/app/emprestimos/${ids.loan}/contrato`,
  '/app/pendencias',
  `/app/receber?cliente=${ids.carlos}`,
  '/app/negocios',
  '/app/compras',
  '/app/compras/nova',
  '/app/conta',
  '/app/usuarios',
  '/app/configuracoes',
  '/app/configuracoes/tipos',
  `/app/clientes/${ids.avulso}`,
  '/app/estoque?filtro=revisar',
];

test('página inicial leva ao login; cadastro público e páginas de venda não existem mais', async () => {
  const anon = await browser.newContext();
  const page = await anon.newPage();
  await page.goto(`${BASE}/`);
  assert.strictEqual(new URL(page.url()).pathname, '/login');
  for (const route of ['/cadastro', '/termos', '/privacidade', '/api/billing/status', '/api/webhooks/payment']) {
    assert.strictEqual((await anon.request.get(`${BASE}${route}`)).status(), 404, route);
  }
  await anon.close();
});

for (const device of DEVICES) {
  test(`campos de data ${device.name} ${device.width}x${device.height}: altura e valor nativo`, async () => {
    const ctx = await authedContext(device.width, device.height);
    const page = await ctx.newPage();
    await open(page, '/app/emprestimos/novo');
    const control = (label: string) => page.getByLabel(label);
    const fields = ['Valor emprestado', 'Data', 'Taxa sobre o valor (%)', 'Quantidade de parcelas', 'Primeiro vencimento'];
    const layout = await page.evaluate((labels) => {
      const controls = labels.map((label) => {
        const input = [...document.querySelectorAll('input')].find((element) => element.labels?.[0]?.textContent?.trim().startsWith(label));
        if (!input) return { label, height: 0, fontSize: 0, clipped: true, type: '' };
        const rect = input.getBoundingClientRect();
        return {
          label,
          height: rect.height,
          fontSize: Number.parseFloat(getComputedStyle(input).fontSize),
          clipped: input.scrollWidth > input.clientWidth + 2 || rect.right > innerWidth + 1,
          type: input.type,
        };
      });
      return { controls, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }, fields);
    assert.ok(layout.overflow <= 1, `${device.name}: overflow horizontal ${layout.overflow}px`);
    for (const field of layout.controls) {
      assert.ok(Math.abs(field.height - 48) <= 1, `${device.name} ${field.label}: ${field.height}px`);
      assert.ok(field.fontSize >= 16, `${device.name} ${field.label}: fonte ${field.fontSize}px`);
      assert.ok(!field.clipped, `${device.name} ${field.label}: campo cortado`);
    }
    assert.equal(layout.controls[1].type, 'date');
    assert.equal(layout.controls[4].type, 'date');
    const startDate = control('Data');
    const firstDueDate = control('Primeiro vencimento');
    const today = await startDate.inputValue();
    const previous = new Date(`${today}T12:00:00Z`);
    previous.setUTCDate(previous.getUTCDate() - 1);
    const changedStartDate = previous.toISOString().slice(0, 10);
    await startDate.fill(changedStartDate);
    assert.equal(await startDate.inputValue(), changedStartDate);
    assert.equal(await startDate.getAttribute('max'), today);
    const due = await firstDueDate.inputValue();
    const next = new Date(`${due}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const changedDueDate = next.toISOString().slice(0, 10);
    await firstDueDate.fill(changedDueDate);
    assert.equal(await firstDueDate.inputValue(), changedDueDate);
    assert.match(await firstDueDate.inputValue(), /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(await firstDueDate.getAttribute('min'), changedStartDate);
    assert.ok(await firstDueDate.evaluate((input) => typeof (input as HTMLInputElement).showPicker === 'function'), 'picker nativo ausente');
    await open(page, '/app/estoque/novo');
    const selectHeight = await control('Tipo').evaluate((element) => element.getBoundingClientRect().height);
    assert.ok(Math.abs(selectHeight - 48) <= 1, `${device.name} Categoria: ${selectHeight}px`);
    await ctx.close();
  });
}

for (const device of DEVICES) {
  test(`${device.name} ${device.width}x${device.height}: safe areas, navegação e overflow`, async () => {
    const ctx = await authedContext(device.width, device.height);
    const page = await ctx.newPage();
    const problems: string[] = [];
    for (const route of ROUTES()) {
      await open(page, route);
      await applySafeArea(page, device);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const check = await page.evaluate(({ mobile, safeTop, safeBottom }) => {
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const side = document.querySelector('aside')!.getBoundingClientRect();
        const area = document.querySelector('main')!.getBoundingClientRect();
        const sheet = document.querySelector('dialog[open]');
        const sidebar = mobile ? !side.width : side.left === 0 && side.width >= 72 && area.left >= side.right && area.width >= innerWidth - 260;
        const small: string[] = [];
        const header = sheet?.querySelector("header") ?? document.querySelector('header.safe-top');
        const headerControls = [...(header?.querySelectorAll('a, button') || [])].map((element) => element.getBoundingClientRect()).filter((rect) => rect.width && rect.height);
        const bottomNav = sheet?.querySelector("footer") ?? document.querySelector('nav[aria-label="Navegação inferior"]');
        const bottomControls = [...(bottomNav?.querySelectorAll('a, button') || [])].map((element) => element.getBoundingClientRect()).filter((rect) => rect.width && rect.height);
        const brand = header?.querySelector('a[aria-label="JL Watches — Início"]')?.getBoundingClientRect();
        const badge = [...(header?.querySelectorAll('button') || [])]
          .map((element) => element.getBoundingClientRect()).find((rect) => rect.width && rect.height);
        const lastContent = sheet ? null : document.querySelector('main')?.lastElementChild?.getBoundingClientRect();
        if (mobile) {
          for (const el of Array.from(document.querySelectorAll('main button, main a, nav a, nav button, dialog[open] button, [role="radio"], [role="tab"]'))) {
            const r = (el as HTMLElement).getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if ((el as HTMLElement).closest('p')) continue; // link dentro de texto
            if (el.matches('.record-link') && el.closest('tr')!.getBoundingClientRect().height >= 44) continue;
            if (r.height < 44) small.push(`${el.tagName}:${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24)}(${Math.round(r.height)}px)`);
          }
        }
        return {
          overflow: Math.max(overflow, sheet ? sheet.scrollWidth - sheet.clientWidth : 0), sidebar, small, h1: (sheet ?? document).querySelector('h1')?.textContent ?? '',
          headerSafe: !mobile || headerControls.every((rect) => rect.top >= safeTop - 1),
          headerTargets: !mobile || headerControls.every((rect) => rect.width >= 44 && rect.height >= 44),
          brandFits: !mobile || !brand || !badge || brand.right <= badge.left + 1,
          bottomSafe: !mobile || bottomControls.every((rect) => rect.bottom <= innerHeight - safeBottom + 1),
          bottomTargets: !mobile || bottomControls.every((rect) => rect.width >= 44 && rect.height >= 44),
          lastContentClear: !mobile || !lastContent || !bottomNav || lastContent.bottom <= bottomNav.getBoundingClientRect().top - 1,
        };
      }, { mobile: device.width < 1024, safeTop: device.safeTop, safeBottom: device.safeBottom });
      if (check.overflow > 1) problems.push(`${route}: rolagem horizontal de ${check.overflow}px`);
      if (!check.sidebar) problems.push(`${route}: posição ou visibilidade da barra lateral incorreta`);
      if (check.small.length > 0) problems.push(`${route}: alvos pequenos ${check.small.slice(0, 4).join(', ')}`);
      if (!check.h1) problems.push(`${route}: sem título (h1)`);
      if (!check.headerSafe) problems.push(`${route}: controle do header sob a status bar`);
      if (!check.headerTargets) problems.push(`${route}: controle do header menor que 44px`);
      if (!check.brandFits) problems.push(`${route}: nome e badge sobrepostos`);
      if (!check.bottomSafe) problems.push(`${route}: controle sobre o home indicator`);
      if (!check.bottomTargets) problems.push(`${route}: controle inferior menor que 44px`);
      if (!check.lastContentClear) problems.push(`${route}: último conteúdo encoberto pela barra`);
      if (['/app', '/app/clientes', '/app/estoque', '/app/conta', '/app/usuarios'].includes(route)) {
        await page.evaluate(() => window.scrollTo(0, 0));
        await screenshot(page, device, route);
      }
    }
    await ctx.close();
    const anon = await browser.newContext({ viewport: { width: device.width, height: device.height } });
    const login = await anon.newPage();
    for (const route of ['/login', '/esqueci-senha', '/acesso-desativado']) {
      await open(login, route);
      await applySafeArea(login, device);
      const logoTop = await login.getByRole('link', { name: 'JL Watches — página inicial' }).evaluate((element) => element.getBoundingClientRect().top);
      if (logoTop < device.safeTop - 1) problems.push(`${route}: logo sob a status bar`);
      await login.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const contentBottom = await login.locator('main > div').evaluate((element) => element.getBoundingClientRect().bottom);
      if (contentBottom > device.height - device.safeBottom + 1) problems.push(`${route}: último conteúdo encoberto pela safe area inferior`);
      if (route === '/login') {
        await login.evaluate(() => window.scrollTo(0, 0));
        await screenshot(login, device, route);
      }
    }
    await anon.close();
    assert.deepStrictEqual(problems, []);
  });
}

test('skip link focado aparece abaixo da safe area superior', async () => {
  const device = DEVICE_MATRIX.find((entry) => entry.name === 'iPhone Pro')!;
  const ctx = await authedContext(device.width, device.height);
  const page = await ctx.newPage();
  await open(page, '/app');
  await applySafeArea(page, device);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Pular para o conteúdo' });
  assert.ok(await skip.isVisible());
  const top = await skip.evaluate((element) => element.getBoundingClientRect().top);
  assert.ok(top >= device.safeTop, `skip link começou em ${top}px, antes da safe area de ${device.safeTop}px`);
  await ctx.close();
});

test('celular: barra inferior sem voz; desktop: navegação lateral (sem barra inferior)', async () => {
  const mobile = await authedContext(390);
  const m = await mobile.newPage();
  await open(m, '/app');
  const bottom = m.getByRole('navigation', { name: 'Navegação inferior' });
  assert.ok(await bottom.isVisible());
  assert.equal(await m.getByRole('button', { name: /Falar|microfone/i }).count(), 0);
  assert.deepStrictEqual((await bottom.innerText()).split(/\s+/).filter(Boolean), ['Início', 'Clientes', 'Estoque', 'Conta']);
  // Atalhos grandes da Home continuam visíveis (a barra não substitui a Home)
  for (const label of ['Nova venda', 'Receber pagamento', 'Novo cliente', 'Nova mercadoria', 'Emprestar dinheiro', 'Nova troca']) {
    assert.ok(await m.getByRole('link', { name: new RegExp(label) }).isVisible(), label);
  }
  await mobile.close();

  const desk = await authedContext(1440);
  const d = await desk.newPage();
  await open(d, '/app');
  assert.equal(await d.getByRole('button', { name: /Falar|microfone/i }).count(), 0);
  assert.ok(await d.getByRole('navigation', { name: 'Principal' }).isVisible());
  assert.strictEqual(await d.getByRole('navigation', { name: 'Navegação inferior' }).isVisible(), false);
  await desk.close();
});

test('Menu em 1023 px e preferência em 1024 px', async () => {
  const ctx = await authedContext(1023, 768);
  const page = await ctx.newPage();
  await open(page, '/app/estoque');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.click();
  const drawer = page.getByRole('dialog', { name: 'Menu' });
  await drawer.getByRole('link', { name: 'Pendências' }).waitFor();
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  await menu.click();
  await page.mouse.click(780, 210);
  await drawer.waitFor({ state: 'hidden' });
  await menu.click();
  await drawer.getByRole('link', { name: 'Clientes' }).click();
  await page.waitForURL('**/app/clientes');
  await page.setViewportSize({ width: 1024, height: 768 });
  const expand = page.getByRole('button', { name: 'Expandir menu' });
  await expand.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('aside').evaluate((el) => el.clientWidth), 247);
  await page.getByRole('button', { name: 'Recolher menu' }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expand.waitFor();
  assert.ok(await page.locator('main').evaluate((el) => el.clientWidth > 1340));
  await ctx.close();
});

for (const width of [1440, 390]) {
  test(`Seiko em ${width}px: ficha, histórico do navegador, foco e atualização sem recarga`, async () => {
    const ctx = await authedContext(width);
    const page = await ctx.newPage();
    await open(page, '/app/estoque');
    const search = page.getByRole('searchbox');
    await search.fill('Seiko');
    await page.getByRole('tab', { name: 'Todos' }).click();
    if (width === 1440 && SHOTS) {
      const collapse = page.getByRole('button', { name: 'Recolher menu' });
      await collapse.waitFor();
      await page.screenshot({ path: path.join(SHOTS, 'estoque-aberto.png') });
      await collapse.click();
      await page.screenshot({ path: path.join(SHOTS, 'estoque-recolhido.png') });
      await page.getByRole('button', { name: 'Expandir menu' }).click();
    }
    const link = page.getByRole('link', { name: 'Seiko Presage' });
    await link.scrollIntoViewIfNeeded();
    const y = await page.evaluate(() => scrollY);
    await link.press('Enter');
    const sheet = page.getByRole('dialog', { name: /Seiko Presage/ });
    await sheet.waitFor();
    await page.goBack();
    await sheet.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.textContent === 'Seiko Presage');
    await page.goForward();
    await sheet.waitFor();
    const photo = sheet.getByRole('img', { name: 'Foto da mercadoria' });
    await photo.evaluate((img) => (img as HTMLImageElement).decode());
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'mercadoria-' + width + '.png') });
    await sheet.getByRole('button', { name: 'Custos' }).click();
    await sheet.getByText('R$ 1.850').filter({ visible: true }).first().waitFor();
    await sheet.getByRole('button', { name: 'Dados' }).click();
    const price = sheet.getByLabel('Preço de venda sugerido');
    const amount = width === 1440 ? '2650' : '2750';
    await price.fill(amount);
    page.once('dialog', (d) => d.dismiss());
    await sheet.getByRole('button', { name: 'Cancelar' }).click();
    assert.equal(await price.inputValue(), amount);
    await page.keyboard.press('Tab');
    assert.ok(await sheet.evaluate((el) => el.contains(document.activeElement)));
    assert.equal(await price.inputValue(), amount);
    if (width === 390) {
      await page.setViewportSize({ width, height: 480 });
      await sheet.getByLabel('Observações').fill('Revisado');
      await page.waitForFunction(() => document.querySelector('dialog[open] footer')!.getBoundingClientRect().bottom <= innerHeight + 1);
      await page.setViewportSize({ width, height: 844 });
    }
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await page.getByText(width === 1440 ? 'R$ 2.650' : 'R$ 2.750', { exact: true }).waitFor();
    assert.equal(await search.inputValue(), 'Seiko');
    assert.equal(await page.getByRole('tab', { name: 'Todos' }).getAttribute('aria-selected'), 'true');
    assert.ok(Math.abs(y - await page.evaluate(() => scrollY)) < 4);
    await page.getByRole('link', { name: 'Seiko Prospex' }).click();
    await page.getByRole('dialog', { name: /Prospex/ }).waitFor();
    await page.reload();
    await page.getByRole('dialog', { name: /Prospex/ }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).pathname, '/app/estoque');
    await ctx.close();
  });
}

test('reservar preserva o rascunho e a busca recebe o foco quando a mercadoria sai do filtro', async () => {
  const ctx = await authedContext(1280);
  const page = await ctx.newPage();
  await open(page, '/app/estoque');
  const search = page.getByRole('searchbox');
  await search.fill('Prospex');
  const link = page.getByRole('link', { name: 'Seiko Prospex' });
  await link.click();
  const sheet = page.getByRole('dialog');
  const price = sheet.getByLabel('Preço de venda sugerido');
  await price.fill('3300');
  await sheet.getByRole('radio', { name: 'Reservado' }).click();
  await sheet.locator('header').getByText('Reservado', { exact: true }).waitFor();
  assert.equal(await price.inputValue(), '3300');
  assert.equal(await sheet.getByRole('link', { name: 'Vender' }).count(), 0);
  page.once('dialog', (d) => d.accept());
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await link.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.matches('input[type=search]'));
  assert.equal(await search.inputValue(), 'Prospex');
  await page.getByRole('tab', { name: 'Reservados' }).click();
  await link.click();
  await price.waitFor();
  assert.notEqual(await price.inputValue(), '3300');
  await sheet.getByRole('radio', { name: 'Disponível' }).click();
  await sheet.getByRole('link', { name: 'Vender' }).waitFor();
  await ctx.close();
});

test('Mercadoria nova: validação, erro do servidor, envio duplo e vendido somente para consulta', async () => {
  const ctx = await authedContext(1280);
  const page = await ctx.newPage();
  await open(page, '/app/estoque/novo');
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Nome / descrição').fill('Orient Azul');
  const save = sheet.getByRole('button', { name: 'Salvar mercadoria' });
  await save.click();
  assert.ok(await sheet.getByLabel('Valor de compra').evaluate((input) => input.matches(':invalid')));
  await sheet.getByLabel('Valor de compra').fill('800');
  await sheet.getByLabel('IMEI').fill('123');
  await save.click();
  await sheet.getByRole('alert').getByText(/IMEI/).or(sheet.getByText(/IMEI deve/)).first().waitFor();
  assert.equal(await sheet.getByLabel('Nome / descrição').inputValue(), 'Orient Azul');
  await sheet.getByLabel('IMEI').clear();
  await save.dblclick();
  await sheet.waitFor({ state: 'hidden' });
  await page.getByRole('link', { name: 'Orient Azul' }).waitFor();
  assert.equal((await user.client.from('items').select('id').eq('name', 'Orient Azul')).data?.length, 1);
  await open(page, `/app/estoque/${ids.iphone}/editar`);
  assert.equal(await sheet.getByRole('button', { name: /Salvar alterações|Vender/ }).count(), 0);
  await ctx.close();
});

test('clicando: Nova venda → Carlos → Samsung → 1500 → 500 no Pix + 2×500 → Venda registrada', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, `/app/clientes/${ids.carlos}`);
  await page.getByRole('dialog').getByRole('link', { name: 'Nova venda' }).click();
  await page.getByRole('button', { name: /Samsung A54/ }).click();
  await page.getByLabel(/Por quanto vendeu/).fill('1500');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('checkbox', { name: 'Dinheiro / Pix' }).click();
  await page.getByLabel('Quanto ele pagou agora').fill('500');
  await page.getByRole('checkbox', { name: 'Ficou devendo' }).click();
  await page.getByLabel('Quantidade').fill('2');
  const status = page.getByRole('status').filter({ hasText: '×' });
  assert.match(await status.innerText(), /2 × R\$ 500 = R\$ 1\.000/, 'valor da parcela preenchido pela divisão exata');
  await page.getByLabel('Quantidade').fill('3');
  assert.match(await status.innerText(), /Passa R\$ 500/, 'conta que não fecha é avisada');
  assert.ok(await page.getByRole('button', { name: 'Continuar' }).isDisabled(), 'não deixa seguir');
  await page.getByLabel('Quantidade').fill('2');
  assert.match(await status.innerText(), /2 × R\$ 500 = R\$ 1\.000/);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Salvar venda' }).click();
  await page.getByRole('heading', { name: 'Venda registrada' }).waitFor({ timeout: 15000 });
  await ctx.close();
});

test('clicando: Receber → Carlos com 2 dívidas → escolhe empréstimo → 500 → Desfazer', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, `/app/receber?cliente=${ids.carlos}`);
  assert.ok(await page.getByText('Qual dívida ele está pagando?').isVisible(), 'mais de uma dívida: usuário escolhe');
  await page.getByRole('button', { name: /Empréstimo de R\$ 2\.000/ }).click();
  assert.strictEqual(await page.getByLabel('Valor recebido').inputValue(), '500');
  await page.getByRole('button', { name: 'Salvar pagamento' }).click();
  await page.getByText(/Recebido R\$ 500\. Falta R\$ 2\.000/).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Desfazer' }).click();
  await page.getByText(/Desfiz o pagamento de R\$ 500/).waitFor({ timeout: 15000 });
  await ctx.close();
});

test('avulsos na tela: Home avisa; cliente avulso vinculado ao Carlos some; custo pendente é informado', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app');
  assert.ok(await page.getByRole('link', { name: /1 cliente avulso/ }).isVisible(), 'aviso de cliente avulso na Home');
  assert.ok(await page.getByRole('link', { name: /1 venda sem custo/ }).isVisible(), 'aviso de venda sem custo na Home');

  await open(page, `/app/clientes/${ids.avulso}`);
  await page.getByRole('button', { name: 'Vincular a um cliente' }).click();
  await page.getByRole('button', { name: /Carlos Alberto/ }).click();
  await page.getByRole('button', { name: 'Vincular', exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get('ficha') === `/app/clientes/${ids.carlos}`, { timeout: 15000 });
  await page.getByRole('button', { name: 'Histórico' }).click();
  await page.getByText('Venda — Caixa de som').waitFor({ timeout: 15000 });

  await open(page, '/app/estoque?filtro=revisar');
  await page.getByRole('link', { name: /Caixa de som/ }).first().click();
  await page.getByLabel('Valor de compra').fill('180');
  await page.getByRole('button', { name: 'Salvar custo' }).click();
  await page.getByText('Custo salvo. Lucro da venda: R$ 120.').waitFor({ timeout: 15000 });
  await ctx.close();
});

test('Compras: tipo cadastrado em Configurações → pedido com duas mercadorias → concluído → entrada no estoque com o custo certo → pedido travado', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app/configuracoes');
  await page.getByRole('link', { name: /Tipos de mercadoria/ }).click();
  await page.getByRole('link', { name: 'Novo tipo' }).click();
  await page.getByLabel('Nome do tipo').fill('Pulseira teste');
  await page.getByRole('button', { name: 'Cadastrar tipo' }).click();
  await page.getByRole('heading', { name: 'Pulseira teste' }).waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'tipos.png'), fullPage: true });
  await open(page, '/app/compras/nova');
  assert.strictEqual(await page.getByLabel('Moeda da compra').inputValue(), '', 'nenhum país vem escolhido');
  await page.getByLabel('País de origem').fill('Estados Unidos');
  assert.strictEqual(await page.getByLabel('Moeda da compra').inputValue(), 'USD');
  await page.getByLabel('País de origem').fill('Japão');
  assert.strictEqual(await page.getByLabel('Moeda da compra').inputValue(), 'JPY');
  await page.getByLabel('Fornecedor').fill('RukaEnvia');
  await page.getByLabel('Cotação do dia').fill('0,035');
  await page.getByLabel('Tipo de mercadoria').selectOption({ label: 'Relógio' });
  await page.getByLabel('Marca').fill('Seiko');
  await page.getByLabel('Modelo ou descrição').fill('SBTR021 Crono');
  await page.getByLabel('Cor ou detalhe').fill('Couro preto');
  await page.getByLabel('Valor da mercadoria').fill('24.035');
  await page.getByLabel('Frete').fill('1.370');
  await page.getByLabel('Taxa de serviço em').selectOption('fixed');
  await page.getByLabel('Taxa de serviço', { exact: true }).fill('2.500');
  await page.getByLabel('Taxa de importação').fill('149,84');
  await page.getByLabel('Valor de venda').fill('2.500');
  await page.getByRole('button', { name: 'Adicionar pessoa' }).click();
  await page.getByLabel('Pessoa 1', { exact: true }).fill('Sócio Teste');
  await page.getByText('R$ 1.126,52').first().waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compra-form.png'), fullPage: true });

  await page.getByRole('button', { name: 'Adicionar mercadoria' }).click();
  assert.strictEqual(await page.getByLabel('Frete').inputValue(), '1.370', 'repete as taxas da mercadoria anterior');
  await page.getByRole('button', { name: 'Salvar pedido' }).click();
  await page.getByText('Mercadoria 2: informe o modelo ou a descrição.').waitFor();
  await page.getByLabel('Tipo de mercadoria').selectOption({ label: 'Pulseira teste' });
  await page.getByLabel('Modelo ou descrição').fill('SBTR015 Crono');
  await page.getByLabel('Valor da mercadoria').fill('20.900');
  await page.getByLabel('Taxa de serviço em').selectOption('percent');
  await page.getByLabel('Taxa de serviço (%)').fill('15');
  await page.getByLabel('Valor de venda').fill('2.600');
  await page.getByRole('button', { name: 'Salvar pedido' }).click();
  await page.waitForURL((url) => /^\/app\/compras\/[0-9a-f-]{36}$/.test(url.searchParams.get('ficha') ?? ''), { timeout: 15000 });
  await page.getByRole('heading', { name: 'Mercadorias' }).waitFor();
  if (SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('heading', { name: 'Mercadorias' }).evaluate((h) => h.scrollIntoView());
    await page.screenshot({ path: path.join(SHOTS, 'compra-varios-itens.png') });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  assert.strictEqual(await page.getByRole('button', { name: 'Dar entrada no estoque' }).count(), 0, 'entrada só depois de concluído');

  await page.getByRole('radio', { name: 'Concluído' }).click();
  await page.getByRole('button', { name: 'Dar entrada no estoque' }).click();
  await page.getByText('2 unidades').first().waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compra-concluida.png'), fullPage: true });
  await page.getByRole('button', { name: 'Confirmar entrada' }).click();
  await page.getByText('Entrada no estoque feita.').waitFor({ timeout: 15000 });
  assert.strictEqual(await page.getByRole('link', { name: 'Editar pedido' }).count(), 0);
  await page.getByRole('link', { name: 'Ver no estoque' }).first().click();
  await page.getByRole('button', { name: 'Histórico' }).click();
  await page.getByText(/Comprado no/).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Custos' }).click();
  for (const text of ['R$ 841,23', 'R$ 87,50', 'R$ 47,95', 'R$ 149,84', 'R$ 1.126,52']) assert.ok(await page.getByRole('dialog').getByText(text).filter({ visible: true }).first().isVisible(), text);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compra-item.png'), fullPage: true });
  await open(page, '/app/compras');
  await page.getByText('No estoque').waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compra-lista.png') });
  await ctx.close();
});

test('Usuários: cria com senha provisória, a pessoa entra e vê os dados da loja, é desativada e perde o acesso', async () => {
  const email = `e2e-ui-novo-${Date.now()}@figocrm.test`;
  const password = `Rel0gio-${Math.random().toString(36).slice(2)}`;
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app/usuarios');
  await page.getByRole('link', { name: 'Novo usuário' }).click();
  await page.getByRole('dialog').getByLabel('Nome').fill('Vendedor Novo');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha provisória').fill(password);
  await page.getByRole('button', { name: 'Criar usuário' }).click();
  await page.getByText(/Vendedor Novo já pode entrar/).waitFor({ timeout: 15000 });
  await trackTestUser(email);

  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR' });
  const p = await other.newPage();
  await p.goto(`${BASE}/login`);
  await p.getByLabel('E-mail').fill(email);
  await p.getByLabel('Senha').fill(password);
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.waitForURL((url) => url.pathname === '/app', { timeout: 15000 });
  await open(p, '/app/clientes');
  assert.ok(await p.getByText('Carlos Alberto').first().isVisible(), 'vê o cliente cadastrado pelo colega');

  await page.getByRole('link', { name: /Vendedor Novo/ }).click();
  await page.getByRole('button', { name: 'Desativar' }).click();
  await page.getByRole('button', { name: 'Confirmar desativação' }).click();
  await page.getByText('Desativado', { exact: true }).waitFor({ timeout: 15000 });
  await p.goto(`${BASE}/app/clientes`);
  await p.waitForURL((url) => url.pathname === '/acesso-desativado', { timeout: 15000 });
  if (SHOTS) await p.screenshot({ path: path.join(SHOTS, 'acesso-desativado.png') });
  await p.goto(`${BASE}/login`);
  await p.getByLabel('E-mail').fill(email);
  await p.getByLabel('Senha').fill(password);
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.getByText(/Seu acesso está desativado/).waitFor({ timeout: 15000 });
  await other.close();
  await ctx.close();
});

test('troca sem volta e consulta de negócio com acesso ao cliente', async () => {
  const ctx = await authedContext(1280);
  const page = await ctx.newPage();
  await open(page, `/app/trocas/nova?cliente=${ids.carlos}`);
  const sheet = page.getByRole('dialog');
  const next = sheet.getByRole('button', { name: 'Continuar' });
  await sheet.getByRole('button', { name: /Seiko 5 Sports/ }).click();
  await next.click();
  await sheet.getByLabel('Mercadoria recebida').fill('Casio Duro');
  await sheet.getByLabel('Valor negociado').fill('1550');
  await next.click();
  await next.click();
  await sheet.getByRole('button', { name: 'Salvar troca' }).click();
  await sheet.getByRole('heading', { name: 'Troca registrada' }).waitFor();
  await open(page, '/app/negocios');
  const firstDeal = page.locator('.record-link').first();
  const href = await firstDeal.getAttribute('href');
  assert.ok(href?.startsWith('/app/negocios/'));
  await firstDeal.click();
  await sheet.getByRole('link', { name: 'Ver cliente' }).waitFor();
  await open(page, href!);
  await sheet.getByRole('link', { name: 'Ver cliente' }).click();
  await sheet.getByRole('link', { name: 'Nova venda' }).waitFor();
  await ctx.close();
});

test('empréstimo abre contrato sem barra lateral na impressão', async () => {
  const ctx = await authedContext(1280);
  const page = await ctx.newPage();
  await open(page, `/app/emprestimos/novo?cliente=${ids.carlos}`);
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Valor emprestado').fill('1000');
  await sheet.getByLabel(/Taxa sobre o valor/).fill('10');
  await sheet.getByLabel('Quantidade de parcelas').fill('2');
  await sheet.getByRole('button', { name: 'Revisar e confirmar' }).click();
  await sheet.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await sheet.getByRole('link', { name: /Ver contrato/ }).click();
  await page.waitForURL(/\/contrato/);
  await page.emulateMedia({ media: 'print' });
  await page.locator('aside').waitFor({ state: 'hidden' });
  await ctx.close();
});

test('Conta permite editar e salvar o perfil', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app/conta');
  await page.getByRole('link', { name: 'Editar perfil' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Nome').fill('Ana Teste');
  await sheet.getByRole('button', { name: 'Salvar dados' }).click();
  await sheet.waitFor({ state: 'hidden' });
  await page.getByText('Ana Teste', { exact: true }).first().waitFor();
  await ctx.close();
});

test('offline: avisa que ações dependem de conexão', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app');
  await ctx.setOffline(true);
  await page.getByRole('status').filter({ hasText: 'Você está sem conexão' }).waitFor();
  assert.match(await page.getByRole('status').filter({ hasText: 'Você está sem conexão' }).innerText(), /Algumas ações precisam de internet para serem registradas/);
  await ctx.setOffline(false);
  await ctx.close();
});

test('logout bloqueia /app e permite login novamente', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app/conta');
  await page.getByRole('button', { name: 'Sair' }).click();
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 });
  await page.goto(`${BASE}/app`);
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 });
  await page.getByLabel('E-mail').fill(user.email);
  await page.getByLabel('Senha').fill(user.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL((url) => url.pathname === '/app', { timeout: 15000 });
  await ctx.close();
});

test('cookie de sessão inválido volta ao login sem loop e é removido', async () => {
  const tokenCookie = cookies.find((cookie) => cookie.name.includes('auth-token'));
  assert.ok(tokenCookie, 'cookie de sessão não encontrado');
  const ctx = await browser.newContext();
  await ctx.addCookies([{ ...tokenCookie, value: 'invalid' }]);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 });
  assert.ok(!(await ctx.cookies(BASE)).some((cookie) => cookie.name === tokenCookie.name && cookie.value === 'invalid'));
  await ctx.close();
});

test('encerra navegador', async () => {
  await browser?.close();
  if (ids.photo) await user.client.storage.from('item-photos').remove([ids.photo]);
});

run(`UI: TELAS, RESPONSIVIDADE E FLUXOS NO NAVEGADOR (${BASE})`);
