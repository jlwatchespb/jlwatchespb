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
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright-core';
import { createServerClient } from '@supabase/ssr';
import { createTestUser, env, run, test, TestUser, trackTestUser } from './helpers';
import { createCustomer } from '../../src/lib/domain/customers';
import { createItem } from '../../src/lib/domain/items';
import { buildManualSaleCommand } from '../../src/lib/domain/manual-deal-commands';
import { executeDealCommand } from '../../src/lib/domain/command-executor';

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
/** Avisos do navegador (alert, confirm): o app não usa nenhum. */
const browserAlerts: string[] = [];
/** No computador as medidas ficam em 80%; aparelhos de toque continuam em 100%. */
const scaleOf = (width: number) => (width >= 1024 ? 0.8 : 1);

async function authedContext(width: number, height = DEVICE_MATRIX.find((device) => device.width === width)?.height ?? 900): Promise<BrowserContext> {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'pt-BR', hasTouch: width < 1024 });
  ctx.on('dialog', (d) => {
    browserAlerts.push(d.message());
    void d.dismiss();
  });
  await ctx.addCookies(cookies);
  return ctx;
}

async function open(page: Page, route: string) {
  const res = await page.goto(`${BASE}${route}`, { waitUntil: 'load', timeout: 60_000 });
  assert.ok(res && res.status() < 400, `${route}: HTTP ${res?.status()}`);
  const sheet = /^\/app\/(receber|(?:estoque|clientes|compras|vendas|trocas|emprestimos|negocios)\/[^/?]+(?:\/editar)?(?:\?|$))/.test(route);
  await page.locator(sheet ? 'dialog[open] h1' : 'main h1').first().waitFor({ timeout: 15_000 });
}

/** Escolhe uma opção na lista do sistema. */
/** Rótulo exato, com ou sem o asterisco de obrigatório: "Tipo" não pega "Tipo de pulseira". */
const byLabel = (scope: Page | Locator, label: string) => scope.getByLabel(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\*)?$`));
async function choose(scope: Page | Locator, label: string, option: string) {
  await byLabel(scope, label).click();
  await scope.getByRole('option', { name: option, exact: true }).click();
  await scope.getByRole('listbox').waitFor({ state: 'hidden' });
}
const chosen = (scope: Page | Locator, label: string) => byLabel(scope, label).getAttribute('data-value');
const br = (iso: string) => iso.split('-').reverse().join('/');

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
      name: 'Seiko ' + model, category: 'relogio', values: { marca: 'Seiko', modelo: model }, identifier: 'JL-' + value, photos: [ids.photo],
      acquisitionCost: value - 600, targetSalePrice: value,
    }, [{ category: 'Conserto', amount: 50 }]);
    assert.ok(item.ok);
    ids[model] = item.itemId;
  }
  const carlos = await createCustomer(user.client, user.id, { name: 'Carlos Alberto', phone: '83999999999' });
  assert.ok(carlos.ok);
  ids.carlos = carlos.ok ? carlos.customer.id : '';
  const iphone = await createItem(user.client, user.id, { name: 'iPhone 13 128GB Preto', acquisitionCost: 2000, targetSalePrice: 2900 }, [{ category: 'Conserto', amount: 250 }]);
  const samsung = await createItem(user.client, user.id, { name: 'Samsung A54', acquisitionCost: 900, targetSalePrice: 1500 });
  assert.ok(iphone.ok && samsung.ok);
  ids.iphone = iphone.ok ? iphone.itemId : '';
  const sale = buildManualSaleCommand({ customerId: ids.carlos, itemId: ids.iphone, totalValue: 3200, cashInflow: 1000, paymentMethod: 'pix', receivable: { totalAmount: 2200, installmentsCount: 4, installmentValue: 550 } });
  assert.ok(sale.ok);
  if (sale.ok) assert.ok((await executeDealCommand(sale.command, { supabase: user.client, userId: user.id, source: 'MANUAL_WEB' })).success);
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

test('Ações da linha de cliente exigem confirmação e atualizam a lista sem abrir a ficha', async () => {
  for (const width of [390, 1440]) {
    const name = `Cliente para excluir ${width}`;
    const saved = await createCustomer(user.client, user.id, { name });
    assert.ok(saved.ok);
    const ctx = await authedContext(width);
    const page = await ctx.newPage();
    await open(page, '/app/clientes');
    const trigger = page.getByRole('button', { name: `Ações de ${name}` });
    const alert = page.getByRole('alertdialog');
    const showAlert = async () => {
      if (width < 1024) await trigger.tap();
      else await trigger.press('Enter');
      assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Editar', 'Excluir']);
      await page.getByRole('menuitem', { name: 'Excluir' }).click();
      await alert.getByText(name).waitFor();
      assert.equal(new URL(page.url()).searchParams.has('ficha'), false);
    };
    await showAlert();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Cancelar');
    await alert.getByRole('button', { name: 'Cancelar' }).click();
    await alert.waitFor({ state: 'hidden' });
    assert.ok(await trigger.isVisible());
    await showAlert();
    await alert.getByRole('button', { name: 'Excluir' }).click();
    await trigger.waitFor({ state: 'detached', timeout: 15000 });
    const { data, error } = await user.client.from('customers').select('id').eq('id', saved.customer.id);
    assert.ifError(error);
    assert.deepEqual(data, []);
    await ctx.close();
  }
});

test('Vendas abre nova venda e permite editar a venda da linha', async () => {
  const ctx = await authedContext(1280);
  const page = await ctx.newPage();
  await open(page, '/app/vendas');
  await page.getByRole('heading', { name: 'Vendas', exact: true }).waitFor();
  await page.getByRole('link', { name: 'Nova venda', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('heading', { name: 'Nova venda' }).waitFor();
  await sheet.getByRole('button', { name: 'Fechar ficha' }).click();
  await sheet.waitFor({ state: 'hidden' });
  const row = page.getByRole('row').filter({ hasText: 'iPhone 13 128GB Preto' }).first();
  await row.getByRole('button', { name: /^Ações de/ }).click();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Editar venda', 'Excluir']);
  await page.getByRole('menuitem', { name: 'Editar venda' }).click();
  await sheet.getByLabel('Observações').fill('Teste de edição');
  await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
  await sheet.waitFor({ state: 'hidden' });
  await row.getByRole('link').dblclick();
  await sheet.getByText('Teste de edição').waitFor();
  await ctx.close();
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
  '/app/financeiro',
  '/app/configuracoes/financeiro',
  `/app/receber?cliente=${ids.carlos}`,
  '/app/vendas',
  '/app/compras',
  '/app/compras/nova',
  '/app/conta',
  '/app/usuarios',
  '/app/configuracoes',
  '/app/configuracoes/tipos',
  '/app/configuracoes/status',
  '/app/configuracoes/fornecedores',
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
  test(`campos ${device.name} ${device.width}x${device.height}: altura, datas e listas próprias`, async () => {
    const ctx = await authedContext(device.width, device.height);
    const page = await ctx.newPage();
    const scale = scaleOf(device.width);
    await open(page, '/app/financeiro');
    await page.getByRole('button', {name:'Nova transação'}).click();
    const fields = ['Valor total', 'Competência', 'Descrição', 'Data do pagamento'];
    const layout = await page.evaluate((labels) => {
      const controls = labels.map((label) => {
        const input = [...document.querySelectorAll('input')].find((element) => element.labels?.[0]?.textContent?.trim().startsWith(label));
        if (!input) return { label, height: 0, fontSize: 0, clipped: true };
        const rect = input.getBoundingClientRect();
        return {
          label,
          height: rect.height,
          fontSize: Number.parseFloat(getComputedStyle(input).fontSize),
          clipped: input.scrollWidth > input.clientWidth + 2 || rect.right > innerWidth + 1,
        };
      });
      return { controls, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }, fields);
    assert.ok(layout.overflow <= 1, `${device.name}: overflow horizontal ${layout.overflow}px`);
    for (const field of layout.controls) {
      assert.ok(Math.abs(field.height - 48 * scale) <= 1, `${device.name} ${field.label}: ${field.height}px`);
      assert.ok(field.fontSize >= 16 * scale, `${device.name} ${field.label}: fonte ${field.fontSize}px`);
      assert.ok(!field.clipped, `${device.name} ${field.label}: campo cortado`);
    }
    const startDate = page.getByLabel('Data do pagamento');
    const firstDueDate = page.getByLabel('Competência');
    const today = (await startDate.getAttribute('data-date'))!;
    assert.equal(await startDate.inputValue(), br(today));
    const shift = (iso: string, days: number) => {
      const date = new Date(`${iso}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    // Digitando: a máscara completa as barras e datas fora do limite são recusadas
    const yesterday = shift(today, -1);
    await startDate.fill('');
    await startDate.pressSequentially(br(yesterday).replaceAll('/', ''));
    assert.equal(await startDate.inputValue(), br(yesterday));
    assert.equal(await startDate.getAttribute('data-date'), yesterday);
    await startDate.fill(br(shift(today, 1)));
    await firstDueDate.focus();
    await page.getByText(`Escolha uma data até ${br(today)}.`).waitFor();
    await startDate.fill('31/02/2026');
    await firstDueDate.focus();
    await page.getByText('Data inválida. Use dia/mês/ano.').waitFor();
    await startDate.fill(br(yesterday));
    // No calendário
    const due = (await firstDueDate.getAttribute('data-date'))!;
    await firstDueDate.click();
    const calendar = page.getByRole('group', { name: 'Calendário' });
    const box = (await calendar.boundingBox())!;
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= device.width && box.y + box.height <= device.height, `${device.name}: calendário fora da tela ${JSON.stringify(box)}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `calendario-${device.width}.png`) });
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction((day) => document.activeElement?.getAttribute('data-day') === day, due);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    assert.equal(await firstDueDate.getAttribute('data-date'), shift(due, 1));
    await calendar.waitFor({ state: 'hidden' });
    await page.keyboard.press('ArrowDown');
    await calendar.waitFor();
    await page.keyboard.press('Escape');
    await calendar.waitFor({ state: 'hidden' });
    assert.ok(await page.locator('dialog[open]').isVisible(), 'Esc fecha só o calendário');

    await open(page, '/app/estoque/novo');
    // Só existe o tipo Relógio: ele já vem escolhido e os campos dele aparecem
    assert.equal(await chosen(page, 'Tipo'), 'relogio');
    const select = byLabel(page, 'Tipo');
    const selectHeight = await select.evaluate((element) => element.getBoundingClientRect().height);
    assert.ok(Math.abs(selectHeight - 48 * scale) <= 1, `${device.name} Tipo: ${selectHeight}px`);
    await choose(page, 'Tipo', 'Escolha (opcional)');
    assert.equal(await page.getByLabel('Mecanismo', { exact: true }).count(), 0);
    await choose(page, 'Tipo', 'Relógio');
    await page.getByLabel('Mecanismo', { exact: true }).waitFor();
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
        const sidebar = mobile ? !side.width : side.left === 0 && side.width >= 57 && area.left >= side.right && area.width >= innerWidth - 260;
        const native = document.querySelectorAll('select, datalist, input[type=date], main [title], dialog [title]').length;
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
          overflow: Math.max(overflow, sheet ? sheet.scrollWidth - sheet.clientWidth : 0), sidebar, small, native, h1: (sheet ?? document).querySelector('h1')?.textContent ?? '',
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
      if (check.native) problems.push(`${route}: ${check.native} controles nativos do navegador`);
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
  for (const label of ['Nova venda', 'Receber pagamento', 'Novo cliente', 'Nova mercadoria', 'Contas a pagar', 'Nova troca']) {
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
  await drawer.getByRole('link', { name: 'Início', exact: true }).waitFor();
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
    await sheet.getByRole('button', { name: 'Imagens' }).click();
    const photo = sheet.getByRole('img', { name: 'Imagem 1 da mercadoria' });
    await photo.evaluate((img) => (img as HTMLImageElement).decode());
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'mercadoria-' + width + '.png') });
    await sheet.getByRole('button', { name: 'Custos' }).click();
    await sheet.getByText('R$ 1.850').filter({ visible: true }).first().waitFor();
    await sheet.getByRole('button', { name: 'Dados' }).click();
    const price = sheet.getByLabel('Preço de venda sugerido');
    const amount = width === 1440 ? '2650' : '2750';
    await price.fill(amount);
    // Fechar perde tudo, sem perguntar
    await sheet.getByRole('button', { name: 'Cancelar' }).click();
    await sheet.waitFor({ state: 'hidden' });
    await link.click();
    await sheet.getByRole('button', { name: 'Dados' }).click();
    assert.notEqual(await price.inputValue(), amount);
    await price.fill(amount);
    await page.keyboard.press('Tab');
    assert.ok(await sheet.evaluate((el) => el.contains(document.activeElement)));
    assert.equal(await price.inputValue(), amount);
    if (width === 390) {
      await page.setViewportSize({ width, height: 480 });
      await sheet.getByLabel('Descrição').fill('Revisado');
      await page.waitForFunction(() => document.querySelector('dialog[open] footer')!.getBoundingClientRect().bottom <= innerHeight + 1);
      await page.setViewportSize({ width, height: 844 });
    }
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
    // Continua aberta, recarregada com o que ficou gravado
    const toast = page.locator('[data-sonner-toast][data-type=success]').filter({ hasText: 'Mercadoria salva.' });
    await sheet.locator(toast).waitFor();
    await page.waitForTimeout(500); // fim da animação de entrada
    assert.match(await toast.evaluate((el) => getComputedStyle(el).fontFamily), /Geist/, 'mesma fonte do sistema');
    const box = (await toast.boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= width, 'aviso cabe na tela');
    if (width === 1440) assert.ok(box.x + box.width > width - 40 && box.y + box.height > 900 - 40, 'aviso no canto inferior direito da tela');
    else assert.ok(box.y + box.height <= (await sheet.getByRole('button', { name: 'Salvar alterações' }).boundingBox())!.y, 'no celular, acima do rodapé');
    await sheet.getByRole('button', { name: 'Salvar alterações' }).click({ trial: true, timeout: 2000 }); // o aviso não bloqueia o botão
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `aviso-${width}.png`) });
    await page.waitForFunction((value) => [...document.querySelectorAll('dialog input')].some((el) => (el as HTMLInputElement).value === value), width === 1440 ? '2.650' : '2.750');
    assert.ok(await sheet.getByRole('button', { name: 'Salvar alterações' }).isEnabled());
    await sheet.getByRole('button', { name: 'Fechar ficha' }).click();
    await sheet.waitFor({ state: 'hidden' });
    assert.deepEqual(await toast.boundingBox(), box, 'fechar a ficha não tira nem move o aviso');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `aviso-lista-${width}.png`) });
    await toast.waitFor({ state: 'detached', timeout: 8000 });
    await page.getByText(width === 1440 ? 'R$ 2.650' : 'R$ 2.750', { exact: true }).waitFor();
    assert.equal(await search.inputValue(), 'Seiko');
    assert.equal(await page.getByRole('tab', { name: 'Todos' }).getAttribute('aria-selected'), 'true');
    assert.ok(Math.abs(y - await page.evaluate(() => scrollY)) < 4);
    await page.getByRole('link', { name: 'Seiko Prospex' }).dblclick();
    await page.getByRole('dialog', { name: /Prospex/ }).waitFor();
    await page.reload();
    await page.getByRole('dialog', { name: /Prospex/ }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).pathname, '/app/estoque');
    await ctx.close();
  });
}

test('status é um campo do cadastro, e a busca recebe o foco quando a mercadoria sai do filtro', async () => {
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
  // Tipo e status abrem o cadastro, antes do título
  const top = (label: string) => byLabel(sheet, label).evaluate((el) => el.getBoundingClientRect().top);
  assert.ok(await top('Tipo') === await top('Status') && await top('Status') < await top('Título') && await top('Título') < await top('Descrição'));
  await choose(sheet, 'Status', 'Reservado');
  assert.equal((await user.client.from('items').select('status').eq('id', ids.Prospex).single()).data!.status, 'disponivel', 'só vale depois de salvar');
  await sheet.getByLabel('Descrição').fill('Caixa e manual');
  await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
  await sheet.locator('header').getByText('Reservado', { exact: true }).waitFor();
  const { data: reserved } = await user.client.from('items').select('name, description, status, target_sale_price').eq('id', ids.Prospex).single();
  assert.deepEqual(reserved, { name: 'Seiko Prospex', description: 'Caixa e manual', status: 'reservado', target_sale_price: 3300 });
  assert.equal(await sheet.getByRole('link', { name: 'Vender' }).count(), 0);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await link.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.matches('input[type=search]'));
  assert.equal(await search.inputValue(), 'Prospex');
  await page.getByRole('tab', { name: 'Reservados' }).click();
  await link.click();
  await price.waitFor();
  assert.equal(await chosen(sheet, 'Status'), 'reservado');
  await choose(sheet, 'Status', 'Disponível');
  await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
  await sheet.locator('header').getByText('Disponível', { exact: true }).waitFor();
  assert.equal(await sheet.getByRole('link', { name: 'Vender' }).count(), 0, 'vender só pela lista ou por Nova venda');
  await ctx.close();
});

test('Mercadoria nova: validação, erro do servidor, envio duplo e vendido somente para consulta', async () => {
  const ctx = await authedContext(1280);
  const page = await ctx.newPage();
  await open(page, '/app/estoque/novo');
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Título').fill('Orient Azul');
  assert.equal(await chosen(sheet, 'Status'), 'disponivel');
  await choose(sheet, 'Status', 'Reservado');
  const save = sheet.getByRole('button', { name: 'Salvar mercadoria' });
  await save.click();
  await sheet.getByText('Informe o valor.').waitFor();
  assert.ok(await sheet.getByLabel('Valor de compra').evaluate((input) => input === document.activeElement));
  await sheet.getByLabel('Valor de compra').fill('800');
  // O servidor recusa um valor fora da lista e a tela não perde o que foi digitado
  await user.client.from('item_types').select('fields').eq('code', 'relogio').single().then(async ({ data }) => {
    const fields = data!.fields as Array<{ key: string; options?: string[] }>;
    await choose(sheet, 'Mecanismo', 'Quartzo');
    const without = fields.map((f) => (f.key === 'mecanismo' ? { ...f, options: ['Automático'] } : f));
    assert.ifError((await user.client.from('item_types').update({ fields: without }).eq('code', 'relogio')).error);
    await save.click();
    await sheet.getByText('Mecanismo: escolha uma opção da lista.').waitFor();
    assert.ifError((await user.client.from('item_types').update({ fields }).eq('code', 'relogio')).error);
  });
  assert.equal(await sheet.getByLabel('Título').inputValue(), 'Orient Azul');
  await save.dblclick();
  await page.waitForURL((url) => /^\/app\/estoque\/[0-9a-f-]{36}$/.test(url.searchParams.get('ficha') ?? ''), { timeout: 15000 });
  await sheet.getByRole('heading', { name: 'Orient Azul' }).waitFor();
  await sheet.getByRole('button', { name: 'Fechar ficha' }).click();
  await sheet.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'Reservados' }).click();
  await page.getByRole('link', { name: 'Orient Azul' }).waitFor();
  assert.equal((await user.client.from('items').select('id').eq('name', 'Orient Azul').eq('status', 'reservado')).data?.length, 1);
  await open(page, `/app/estoque/${ids.iphone}/editar`);
  assert.equal(await sheet.getByRole('button', { name: /Salvar alterações|Vender/ }).count(), 0);
  await ctx.close();
});

test('Imagens e custos: mercadoria nova já nasce com eles; na ficha, cada mudança é gravada na hora', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app/estoque/novo');
  const sheet = page.getByRole('dialog', { name: /Nova mercadoria|Relógio com imagens/ });
  const tab = (name: string) => sheet.getByRole('button', { name, exact: true }).click();
  const files = (n: number) => ['public/icon-192.png', 'public/icon-512.png'].slice(0, n).map((f) => path.resolve(f));
  const tiles = sheet.getByRole('list', { name: 'Imagens da mercadoria' }).getByRole('img');
  const cost = page.getByRole('dialog', { name: 'Adicionar custo' });
  assert.equal(await sheet.getByText(/Margem prevista|Adicionar foto/).count(), 0, 'coluna da foto saiu dos dados');
  await sheet.getByLabel('Título').fill('Relógio com imagens');
  await tab('Imagens');
  await sheet.locator('input[type=file]').setInputFiles([...files(2), path.resolve('package.json')]);
  await tiles.nth(1).waitFor();
  assert.equal(await tiles.count(), 2, 'arquivo que não é imagem é ignorado');
  const second = await tiles.nth(1).getAttribute('src');
  await sheet.getByRole('button', { name: 'Tornar principal' }).click();
  assert.equal(await tiles.nth(0).getAttribute('src'), second);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'imagens-nova.png') });

  await tab('Custos');
  const addCost = sheet.getByRole('button', { name: 'Adicionar custo' });
  await addCost.click();
  await cost.waitFor();
  await cost.getByRole('button', { name: 'Adicionar' }).click();
  await cost.getByText('Escolha uma opção.').waitFor();
  await choose(cost, 'Tipo de custo', 'Conserto');
  await cost.getByRole('button', { name: 'Adicionar' }).click();
  await cost.getByText('Informe o valor.').waitFor();
  await cost.getByLabel('Valor').fill('80');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'custo-dialogo-390.png') });
  // Tab não sai da janela; Esc fecha só ela e descarta
  for (let i = 0; i < 8; i++) await page.keyboard.press('Tab');
  assert.ok(await cost.evaluate((el) => el.contains(document.activeElement) || document.activeElement === document.body));
  await page.keyboard.press('Escape');
  await cost.waitFor({ state: 'hidden' });
  assert.ok(await sheet.isVisible(), 'a ficha continua aberta');
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('Adicionar custo'));
  await addCost.click();
  assert.equal(await cost.getByLabel('Valor').inputValue(), '');
  await choose(cost, 'Tipo de custo', 'Frete');
  await cost.getByLabel('Valor').fill('80');
  await page.keyboard.press('Enter');
  await cost.waitFor({ state: 'hidden' });
  await sheet.getByRole('button', { name: /Remover custo .* de R\$ 80/ }).waitFor();

  // Falta o valor de compra: a tela volta sozinha para Dados
  await sheet.getByRole('button', { name: 'Salvar mercadoria' }).click();
  await sheet.getByText('Informe o valor.').waitFor();
  await sheet.getByLabel('Valor de compra').fill('900');
  await tab('Custos');
  await sheet.getByText(/Preencha a compra e o preço de venda/).waitFor();
  await tab('Dados');
  await sheet.getByLabel('Preço de venda sugerido').fill('800');
  await tab('Custos');
  await sheet.getByText('-R$ 180 (-22,5%)').waitFor();
  await tab('Dados');
  await sheet.getByLabel('Preço de venda sugerido').fill('2000');
  await tab('Custos');
  await sheet.getByText('R$ 1.020 (51%)').waitFor();
  await sheet.getByRole('button', { name: 'Salvar mercadoria' }).click();
  await sheet.getByRole('button', { name: 'Salvar alterações' }).waitFor({ timeout: 15000 });
  const read = async () => (await user.client.from('items').select('id, photo_url, extra_photos, description, item_costs(amount)').eq('name', 'Relógio com imagens').single()).data!;
  let row = await read();
  assert.deepEqual([!!row.photo_url, row.extra_photos.length, row.item_costs], [true, 1, [{ amount: 80 }]]);

  // Na ficha: dados ainda não salvos continuam lá enquanto imagens e custos são gravados
  await sheet.getByLabel('Descrição').fill('Rascunho');
  await tab('Imagens');
  await tiles.nth(1).evaluate((img) => (img as HTMLImageElement).decode());
  await sheet.locator('input[type=file]').setInputFiles(files(1));
  await tiles.nth(2).waitFor();
  const removed = row.photo_url as string;
  await sheet.getByRole('button', { name: 'Remover imagem 1' }).click();
  await tiles.nth(2).waitFor({ state: 'hidden' });
  row = await read();
  assert.ok(![row.photo_url, ...row.extra_photos].includes(removed));
  assert.equal(row.extra_photos.length, 1);
  const stored = (await user.client.storage.from('item-photos').list('loja', { limit: 1000 })).data!.map((f) => `loja/${f.name}`);
  assert.ok(!stored.includes(removed) && stored.includes(row.photo_url), 'imagem removida sai do armazenamento');
  await sheet.getByRole('button', { name: 'Ver imagem 1', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Imagem 1 de 2' });
  await viewer.getByRole('img', { name: 'Imagem ampliada' }).waitFor();
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'hidden' });

  await tab('Custos');
  await page.setViewportSize({ width: 1440, height: 900 });
  await addCost.click();
  await choose(cost, 'Tipo de custo', 'Conserto');
  await cost.getByLabel('Descrição').fill('Vidro novo');
  await cost.getByLabel('Valor').fill('120,50');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'custo-dialogo-1440.png') });
  await cost.getByRole('button', { name: 'Adicionar' }).click();
  await cost.waitFor({ state: 'hidden' });
  await sheet.getByText('R$ 1.100,50').filter({ visible: true }).waitFor();
  await sheet.getByText('R$ 899,50 (45%)').waitFor(); // 2.000 − 1.100,50
  const colors = await Promise.all(['R$ 900', 'R$ 120,50', 'R$ 1.100,50', 'R$ 2.000', 'R$ 899,50 (45%)'].map((t) => sheet.getByText(t, { exact: true }).filter({ visible: true }).first().evaluate((el) => getComputedStyle(el).color)));
  assert.equal(new Set([...colors, 'rgb(255, 255, 255)']).size, 6, `compra, custo, total, venda e margem têm cores próprias: ${colors}`);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'custos-1440.png') });
  await tab('Imagens');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'imagens-1440.png') });
  await tab('Dados');
  assert.equal(await sheet.getByLabel('Descrição').inputValue(), 'Rascunho');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'dados-1440.png') });
  const wide = await sheet.evaluate((el) => el.querySelector('.sheet-body')!.scrollWidth - el.querySelector('.sheet-body')!.clientWidth);
  assert.ok(wide <= 0, `sobra lateral de ${wide}px`);
  await user.client.storage.from('item-photos').remove([row.photo_url, ...row.extra_photos]);
  await ctx.close();
});

test('Tipos dinâmicos: Relógio completo é cadastrado, reaberto, editado e achado na busca', async () => {
  const ctx = await authedContext(1440);
  const page = await ctx.newPage();
  await open(page, '/app/estoque/novo');
  const sheet = page.getByRole('dialog');
  const field = (label: string) => byLabel(sheet, label);
  await field('Título').fill('Relógio completo');
  await field('Marca').fill('Seiko');
  await field('Modelo').fill('SKX007');
  await choose(sheet, 'Complicação', 'Day-date');
  await field('Ano de fabricação').pressSequentially('20a19,55');
  assert.equal(await field('Ano de fabricação').inputValue(), '2019', 'só entra o que cabe: 4 dígitos, sem casas decimais');
  await choose(sheet, 'Mecanismo', 'Automático + Corda');
  await field('Modelo do mecanismo').fill('7S26');
  await field('Cor do fundo').click();
  await sheet.getByLabel('Buscar opção').fill('azul-m');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'relogio-cores.png') });
  await sheet.getByRole('option', { name: 'Azul-marinho', exact: true }).click();
  const bezel = sheet.getByRole('radiogroup', { name: 'Bezel' });
  await bezel.getByRole('radio', { name: 'Sim' }).click();
  await choose(sheet, 'Cor do bezel', 'Preto');
  await field('Tipo de pulseira').fill('Borracha');
  await choose(sheet, 'Cor da pulseira', 'Preto');
  await field('Vidro').fill('Hardlex');
  await field('Resistência à água (atm)').click();
  await sheet.getByRole('option', { name: '20', exact: true }).click();
  await field('Valor de compra').fill('900');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'relogio-form.png') });
  await sheet.getByRole('button', { name: 'Salvar mercadoria' }).click();
  await sheet.getByRole('button', { name: 'Salvar alterações' }).waitFor({ timeout: 15000 });
  const read = async () => (await user.client.from('items').select('brand, model, attributes').eq('name', 'Relógio completo').single()).data!;
  assert.deepEqual(await read(), {
    brand: 'Seiko', model: 'SKX007',
    attributes: { complicacao: 'Day-date', ano_de_fabricacao: 2019, mecanismo: 'Automático + Corda', modelo_do_mecanismo: '7S26', cor_do_fundo: 'Azul-marinho', bezel: true, cor_do_bezel: 'Preto', tipo_de_pulseira: 'Borracha', cor_da_pulseira: 'Preto', vidro: 'Hardlex', resistencia_a_agua: 20 },
  });
  assert.equal(await chosen(sheet, 'Cor do fundo'), 'Azul-marinho');
  assert.equal(await field('Resistência à água (atm)').inputValue(), '20');
  await bezel.getByRole('radio', { name: 'Sim' }).click();
  await field('Resistência à água (atm)').fill('25');
  await field('Vidro').clear();
  await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
  // O aviso da gravação anterior ainda pode estar na tela: quem confirma é o banco
  let { attributes } = await read();
  for (let i = 0; i < 40 && attributes.resistencia_a_agua !== 25; i++) {
    await page.waitForTimeout(100);
    ({ attributes } = await read());
  }
  await sheet.getByRole('button', { name: 'Salvar alterações' }).waitFor();
  assert.deepEqual([attributes.bezel, attributes.vidro, attributes.resistencia_a_agua, attributes.ano_de_fabricacao], [undefined, undefined, 25, 2019], 'vazio apaga, fora da sugestão é aceito, o resto fica');
  await sheet.getByRole('button', { name: 'Fechar ficha' }).click();
  await sheet.waitFor({ state: 'hidden' });
  await page.locator('#buscar-estoque').fill('azul-marinho 2019');
  await page.getByRole('link', { name: 'Relógio completo' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Seiko Presage' }).count(), 0);
  // Vendida: a ficha mostra os campos para leitura
  assert.ifError((await user.client.from('items').update({ status: 'vendido' }).eq('name', 'Relógio completo')).error);
  await page.reload();
  await page.getByRole('tab', { name: 'Vendidos' }).click();
  await page.getByRole('link', { name: 'Relógio completo' }).dblclick();
  await sheet.getByText('25 atm').waitFor();
  await sheet.getByText('Azul-marinho').waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'relogio-vendido.png') });
  await ctx.close();
});

test('Tipos dinâmicos: monta um tipo com todos os campos, reordena, e a mercadoria usa', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app/configuracoes/tipos');
  await page.getByRole('button', { name: 'Ações de Relógio' }).click();
  await page.getByRole('menuitem', { name: 'Editar' }).click();
  const tipo = page.getByRole('dialog');
  await tipo.getByRole('button', { name: /5\. Mecanismo/ }).click();
  await tipo.getByText('Automático + Corda', { exact: true }).waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'tipo-relogio.png') });
  await tipo.getByRole('button', { name: 'Fechar ficha' }).click();
  await tipo.waitFor({ state: 'hidden' });

  await page.getByRole('link', { name: 'Novo tipo' }).click();
  await tipo.getByLabel('Nome do tipo').fill('Caneta teste');
  const save = tipo.getByRole('button', { name: 'Cadastrar tipo' });
  const add = async (name: string, kind?: string) => {
    await tipo.getByRole('button', { name: 'Adicionar campo' }).click();
    await tipo.getByLabel('Nome do campo').fill(name);
    if (kind) await choose(tipo, 'Tipo do campo', kind);
  };
  await add('Ponta', 'Lista de opções');
  await tipo.getByRole('button', { name: /1\. Ponta/ }).click();
  await save.click();
  await tipo.getByText('Campo 1: adicione pelo menos uma opção.').waitFor();
  await tipo.getByLabel('Nova opção').fill('Fina; Média;fina');
  assert.equal(await tipo.getByRole('alert').count(), 0, 'o aviso some ao corrigir');
  await page.keyboard.press('Enter');
  // A última opção digitada vale mesmo sem apertar Adicionar
  await tipo.getByLabel('Nova opção').fill('Grossa');
  await add('Peso', 'Número');
  await choose(tipo, 'Casas decimais', '2');
  await choose(tipo, 'Máximo de dígitos', '4');
  await tipo.getByText('Maior número: 99,99').waitFor();
  await add('Comprimento', 'Medida');
  await tipo.getByLabel('Unidade').pressSequentially('mm');
  await page.keyboard.press('Escape');
  await tipo.getByLabel('Novo valor sugerido').fill('140');
  await tipo.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await add('Tinta', 'Cor');
  await add('Marca');
  await add('Sobra');
  await tipo.getByRole('button', { name: 'Remover campo' }).click();
  await tipo.getByRole('button', { name: /5\. Marca/ }).click();
  for (let i = 0; i < 4; i++) await tipo.getByRole('button', { name: 'Subir' }).click();
  assert.ok(await tipo.getByRole('button', { name: 'Subir' }).isDisabled());
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'tipo-novo.png') });
  const wide = await tipo.evaluate((dialog) => [...dialog.querySelectorAll('.sheet-body, .sheet-body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length);
  assert.equal(wide, 0, 'nada passa da largura da tela');
  await tipo.getByLabel('Novo tipo de custo').fill('Troca de pena; Sobra ;troca de PENA');
  await tipo.getByRole('button', { name: 'Adicionar tipo de custo' }).click();
  await tipo.getByRole('button', { name: 'Remover Sobra' }).click();
  await tipo.getByLabel('Novo tipo de custo').fill('Gravação');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'tipo-custos-390.png') });
  await save.click();
  await tipo.getByRole('heading', { name: 'Editar tipo' }).waitFor();
  const stored = (await user.client.from('item_types').select('code, fields, cost_types').eq('name', 'Caneta teste').single()).data!;
  assert.deepEqual(stored.fields, [
    { key: 'marca', label: 'Marca', kind: 'texto' },
    { key: 'ponta', label: 'Ponta', kind: 'lista', options: ['Fina', 'Média', 'Grossa'] },
    { key: 'peso', label: 'Peso', kind: 'numero', decimals: 2, digits: 4 },
    { key: 'comprimento', label: 'Comprimento', kind: 'medida', decimals: 0, digits: 4, unit: 'mm', options: ['140'] },
    { key: 'tinta', label: 'Tinta', kind: 'cor' },
  ]);
  assert.deepEqual(stored.cost_types, ['Troca de pena', 'Gravação'], 'o último digitado vale mesmo sem Adicionar');
  if (SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, `/app/configuracoes/tipos/${stored.code}`);
    await tipo.getByLabel('Novo tipo de custo').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'tipo-custos-1440.png') });
    await page.setViewportSize({ width: 390, height: 844 });
  }

  await open(page, '/app/estoque/novo');
  const sheet = page.getByRole('dialog');
  assert.equal(await chosen(sheet, 'Tipo'), '', 'com dois tipos, a pessoa escolhe');
  await sheet.getByLabel('Título').fill('Caneta tinteiro');
  await sheet.getByLabel('Marca', { exact: true }).fill('Lamy');
  await choose(sheet, 'Tipo', 'Caneta teste');
  assert.equal(await sheet.getByLabel('Marca', { exact: true }).inputValue(), 'Lamy', 'trocar o tipo mantém o campo em comum');
  assert.equal(await sheet.getByLabel('Mecanismo', { exact: true }).count(), 0);
  await sheet.getByLabel('Peso', { exact: true }).pressSequentially('17.256');
  assert.equal(await sheet.getByLabel('Peso', { exact: true }).inputValue(), '17,25');
  await choose(sheet, 'Ponta', 'Grossa');
  await sheet.getByLabel('Valor de compra').fill('100');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'caneta-form.png') });
  // O custo oferece só os tipos de custo da Caneta
  await sheet.getByRole('button', { name: 'Custos', exact: true }).click();
  await sheet.getByRole('button', { name: 'Adicionar custo' }).click();
  const cost = page.getByRole('dialog', { name: 'Adicionar custo' });
  await cost.getByLabel('Tipo de custo').click();
  assert.deepEqual(await page.getByRole('option').allInnerTexts(), ['Troca de pena', 'Gravação']);
  await page.getByRole('option', { name: 'Gravação' }).click();
  await cost.getByLabel('Valor').fill('15');
  await cost.getByRole('button', { name: 'Adicionar', exact: true }).click();
  await cost.waitFor({ state: 'hidden' });
  await sheet.getByRole('button', { name: 'Salvar mercadoria' }).click();
  await sheet.getByRole('button', { name: 'Salvar alterações' }).waitFor({ timeout: 15000 });
  const item = (await user.client.from('items').select('brand, category, attributes, item_costs(category, amount)').eq('name', 'Caneta tinteiro').single()).data!;
  assert.deepEqual(item, { brand: 'Lamy', category: stored.code, attributes: { peso: 17.25, ponta: 'Grossa' }, item_costs: [{ category: 'Gravação', amount: 15 }] });
  assert.ifError((await user.client.from('item_types').update({ is_active: false }).eq('code', stored.code)).error);
  await ctx.close();
});

test('clicando: Nova venda → Carlos → Samsung → 1500 → 500 no Pix + 2×500 → Venda registrada', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, `/app/clientes/${ids.carlos}`);
  await page.getByRole('button', { name: 'Histórico' }).click();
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

test('avulsos na tela: cliente avulso vinculado ao Carlos some; custo pendente é informado', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, `/app/clientes/${ids.avulso}`);
  await page.getByRole('button', { name: 'Vincular a um cliente' }).click();
  await page.getByRole('button', { name: /Carlos Alberto/ }).click();
  await page.getByRole('button', { name: 'Vincular', exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get('ficha') === `/app/clientes/${ids.carlos}`, { timeout: 15000 });
  await page.getByRole('button', { name: 'Histórico' }).click();
  await page.getByText('Venda — Caixa de som').waitFor({ timeout: 15000 });

  await open(page, '/app/estoque?filtro=revisar');
  await page.getByRole('link', { name: /Caixa de som/ }).first().dblclick();
  await page.getByLabel('Valor de compra').fill('180');
  await page.getByRole('button', { name: 'Salvar custo' }).click();
  await page.getByText('Custo salvo. Lucro da venda: R$ 120.').waitFor({ timeout: 15000 });
  await ctx.close();
});

test('Cliente: CNPJ e CEP preenchem a ficha; salva completo; leitura mostra tudo; CPF repetido é avisado', async () => {
  const ctx = await authedContext(1440);
  const page = await ctx.newPage();
  // Respostas fixas: o teste não depende dos serviços públicos
  const replies: Record<string, unknown> = {
    'cidades/PB': [{ code: '2504009', name: 'Campina Grande' }, { code: '2507507', name: 'João Pessoa' }],
    'cnpj/11222333000181': {
      name: 'RELOJOARIA CENTRAL LTDA', trade_name: 'Relojoaria Central', email: 'contato@central.com', phone: '(83) 3333-4444', postal_code: '58400-000', street: 'Rua do Sol', street_number: '12',
      complement: '', district: 'Centro', city: 'Campina Grande', state: 'PB', city_code: '2504009', state_registration: '161234567', situation: 'ATIVA',
    },
    'cep/58000000': { postal_code: '58000-000', street: 'Avenida Epitácio Pessoa', district: 'Tambaú', city: 'João Pessoa', state: 'PB', city_code: '2507507' },
  };
  await page.route('**/api/consulta/**', (route) => {
    const key = new URL(route.request().url()).pathname.replace('/api/consulta/', '');
    return key in replies ? route.fulfill({ json: replies[key] }) : route.fulfill({ status: 404, json: { error: 'CEP não encontrado.' } });
  });

  await open(page, '/app/clientes/novo');
  const sheet = page.getByRole('dialog');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cliente-novo-pf.png') });
  const save = sheet.getByRole('button', { name: 'Salvar cliente' });
  await save.click();
  assert.ok(await sheet.getByLabel('CPF').evaluate((el) => el === document.activeElement), 'CPF obrigatório no cadastro completo');
  assert.equal(await sheet.getByText('Preencha este campo.').count(), 2, 'CPF e nome avisam no próprio campo');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cliente-avisos.png') });
  await sheet.getByLabel('CPF').pressSequentially('12345678900');
  assert.equal(await sheet.getByLabel('CPF').inputValue(), '123.456.789-00');
  await page.keyboard.press('Tab');
  await sheet.getByText('CPF inválido. Confira os números.').waitFor();

  await choose(sheet, 'Tipo de pessoa', 'Pessoa Jurídica');
  await sheet.getByLabel('CNPJ', { exact: false }).first().pressSequentially('11222333000181');
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[name=name]')?.value === 'RELOJOARIA CENTRAL LTDA');
  assert.equal(await chosen(sheet, 'Cidade'), 'Campina Grande');
  assert.equal(await sheet.getByLabel('Telefone (principal)', { exact: true }).inputValue(), '(83) 3333-4444');
  assert.equal(await sheet.getByLabel('Inscrição estadual', { exact: true }).inputValue(), '161234567');

  const cep = sheet.getByRole('textbox', { name: 'CEP' });
  await cep.fill('99999-999');
  await sheet.getByText('CEP não encontrado.').waitFor();
  await cep.fill('58000-000');
  await sheet.getByText('Endereço preenchido.').waitFor();
  assert.equal(await sheet.getByLabel('Endereço completo').inputValue(), 'Avenida Epitácio Pessoa');
  assert.equal(await chosen(sheet, 'Cidade'), 'João Pessoa');
  assert.equal(await sheet.getByLabel('Código do município').inputValue(), '2507507');
  await choose(sheet, 'Cidade', 'Campina Grande');
  assert.equal(await sheet.getByLabel('Código do município').inputValue(), '2504009');
  await choose(sheet, 'Cidade', 'João Pessoa');
  await sheet.getByRole('button', { name: 'Telefone', exact: true }).click();
  await sheet.getByLabel('Código do país: Telefone 2').click();
  const listHeight = await sheet.locator('[popover]').evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(listHeight <= 257, `lista longa rola em vez de tomar a tela: ${listHeight}px`);
  await page.keyboard.type('portug');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'lista-paises.png') });
  await page.keyboard.press('Enter');
  assert.equal(await chosen(sheet, 'Código do país: Telefone 2'), 'PT');
  await sheet.getByRole('textbox', { name: 'Telefone 2' }).fill('912 345 678');
  await sheet.getByLabel('Quem atende').fill('Recepção');
  await sheet.locator('input[type=file]').setInputFiles('public/icon-192.png');
  if (SHOTS) {
    await sheet.locator('.sheet-body').evaluate((el) => el.scrollTo(0, 0));
    await page.screenshot({ path: path.join(SHOTS, 'cliente-novo-pj.png') });
    await sheet.locator('.sheet-body').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.screenshot({ path: path.join(SHOTS, 'cliente-novo-pj-fim.png') });
  }
  await save.dblclick();
  // Salvou: a ficha passa a ser a do cliente novo
  await page.waitForURL((url) => /^\/app\/clientes\/[0-9a-f-]{36}$/.test(url.searchParams.get('ficha') ?? ''), { timeout: 15000 });
  await sheet.getByRole('heading', { name: 'RELOJOARIA CENTRAL LTDA' }).waitFor();
  await sheet.getByText('Cliente salvo.').waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cliente-recem-salvo.png') });
  const { data: saved } = await user.client.from('customers').select('*').eq('document', '11.222.333/0001-81');
  assert.equal(saved?.length, 1, 'toque duplo não duplica');
  assert.equal(saved![0].address, 'Avenida Epitácio Pessoa, 12 - Tambaú, João Pessoa/PB - CEP 58000-000');
  assert.deepStrictEqual(saved![0].extra_phones, [{ phone: '+351 912 345 678', contact: 'Recepção' }]);

  await sheet.getByRole('img', { name: 'Foto do cliente' }).evaluate((img) => (img as HTMLImageElement).decode());
  assert.equal(await sheet.getByRole('textbox', { name: 'Telefone 2' }).inputValue(), '912 345 678');
  assert.equal(await sheet.getByRole('button', { name: 'Resumo' }).count(), 0);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'cliente-leitura.png') });
  assert.equal(await chosen(sheet, 'Cidade'), 'João Pessoa');
  await choose(sheet, 'Status', 'Inativo');
  await sheet.getByRole('button', { name: 'Remover foto' }).click();
  await sheet.getByRole('textbox', { name: 'Nome fantasia' }).fill('  Central  ');
  await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
  // Continua aberta, recarregada com o que ficou gravado
  await sheet.locator('header').getByText('Inativo', { exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('dialog input')].some((el) => (el as HTMLInputElement).value === 'Central'));
  assert.equal(await sheet.getByRole('img', { name: 'Foto do cliente' }).count(), 0);
  // Salvar de novo na mesma ficha funciona, e fechar descarta só o que veio depois
  await sheet.getByLabel('Bairro').fill('Cabo Branco');
  await sheet.getByRole('button', { name: 'Salvar alterações' }).click();
  await sheet.getByRole('button', { name: 'Salvando…' }).waitFor({ state: 'hidden' });
  await sheet.getByRole('button', { name: 'Salvar alterações' }).waitFor();
  assert.equal(await sheet.getByLabel('Bairro').inputValue(), 'Cabo Branco');
  await sheet.getByLabel('Bairro').fill('Descartado');
  await sheet.getByRole('button', { name: 'Fechar ficha' }).click();
  await sheet.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: /Inativos \(1\)/ }).click();
  await page.getByRole('link', { name: 'RELOJOARIA CENTRAL LTDA' }).waitFor();
  const { data: edited } = await user.client.from('customers').select('is_active, photo_path, trade_name, district').eq('id', saved![0].id).single();
  assert.deepStrictEqual(edited, { is_active: false, photo_path: null, trade_name: 'Central', district: 'Cabo Branco' });
  const { data: files } = await user.client.storage.from('item-photos').list('clientes');
  assert.ok(!files?.some((f) => saved![0].photo_path.endsWith(f.name)), 'foto removida sai do armazenamento');

  await open(page, '/app/clientes/novo');
  await choose(sheet, 'Tipo de pessoa', 'Pessoa Jurídica');
  await sheet.getByLabel('Razão social').fill('Outra');
  await sheet.getByLabel('CNPJ', { exact: false }).first().fill('11.222.333/0001-81');
  await choose(sheet, 'Estado', 'Paraíba');
  await choose(sheet, 'Cidade', 'João Pessoa');
  await save.click();
  await sheet.getByText('Este CNPJ já está no cadastro de RELOJOARIA CENTRAL LTDA.').waitFor();
  await ctx.close();

  // Cadastro antigo, só com nome e telefone, continua editável no celular
  const mobile = await authedContext(390);
  const m = await mobile.newPage();
  await open(m, `/app/clientes/${ids.carlos}/editar`);
  const ficha = m.getByRole('dialog');
  await ficha.getByLabel('Apelido').fill('Carlão');
  if (SHOTS) await m.screenshot({ path: path.join(SHOTS, 'cliente-editar-390.png') });
  await ficha.getByRole('button', { name: 'Salvar alterações' }).click();
  await ficha.locator('header').getByText('Carlão').waitFor();
  if (SHOTS) await m.screenshot({ path: path.join(SHOTS, 'cliente-salvo-390.png') });
  await ficha.getByRole('button', { name: 'Fechar ficha' }).click();
  await ficha.waitFor({ state: 'hidden' });
  await m.getByText('Carlão').waitFor();
  await mobile.close();
});

test('Ficha de tamanho fixo: carregando, nas abas e entre fichas; lista aberta não fecha a ficha; 80% só no computador', async () => {
  for (const width of [1440, 390]) {
    const ctx = await authedContext(width);
    const page = await ctx.newPage();
    await open(page, '/app/clientes');
    const dialog = page.locator('dialog[open]');
    const size = async () => {
      const box = (await dialog.boundingBox())!;
      return [box.x, box.y, box.width, box.height].map(Math.round);
    };
    // Segura a resposta da ficha para medir enquanto carrega
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/app/clientes*', async (route) => {
      if (route.request().method() === 'POST') await held;
      await route.continue();
    });
    await page.getByRole('link', { name: 'Carlos Alberto' }).dblclick();
    await dialog.getByText('Carregando…').first().waitFor();
    const loading = await size();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `carregando-${width}.png`) });
    assert.deepStrictEqual([loading[1], loading[3]], [0, await page.evaluate(() => innerHeight)], 'altura inteira da tela');
    release();
    await dialog.getByRole('button', { name: 'Cadastro' }).waitFor();
    assert.deepStrictEqual(await size(), loading, 'não muda ao terminar de carregar');
    assert.equal(await dialog.getByRole('button', { name: 'Cadastro' }).getAttribute('aria-pressed'), 'true');
    await dialog.getByRole('button', { name: 'Histórico' }).click();
    assert.deepStrictEqual(await size(), loading, 'não muda entre as abas');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `cliente-historico-${width}.png`) });
    await dialog.getByRole('link', { name: 'Nova venda' }).click();
    await dialog.getByRole('heading', { name: 'Nova venda' }).waitFor();
    assert.deepStrictEqual(await size(), loading, 'não muda entre as fichas');
    await dialog.getByRole('button', { name: 'Voltar à ficha anterior' }).click();

    await dialog.getByLabel('Apelido').fill('Rascunho');
    await dialog.getByLabel('Status').click();
    const list = dialog.getByRole('listbox');
    await list.waitFor();
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'hidden' });
    assert.ok(await dialog.isVisible(), 'Esc fecha só a lista');
    if (width === 1440) {
      await dialog.getByLabel('Status').click();
      await list.waitFor();
      await page.mouse.click(5, 400);
      await list.waitFor({ state: 'hidden' });
      assert.equal(await dialog.getByLabel('Apelido').inputValue(), 'Rascunho', 'o primeiro clique fora fecha só a lista');
      await page.mouse.click(5, 400);
    } else await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: 'Carlos Alberto' }).dblclick();
    assert.notEqual(await dialog.getByLabel('Apelido').inputValue(), 'Rascunho', 'fechar descarta o rascunho');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), width === 1440 ? '12.8px' : '16px');
    await ctx.close();
  }
});

test('Compras: tipo cadastrado em Configurações → pedido com duas mercadorias → concluído → entrada no estoque com o custo certo → pedido travado', async () => {
  const ctx = await authedContext(390);
  const page = await ctx.newPage();
  await open(page, '/app/configuracoes');
  await page.getByRole('link', { name: /Tipos de mercadoria/ }).click();
  await page.getByRole('link', { name: 'Novo tipo' }).click();
  await page.getByLabel('Nome do tipo').fill('Pulseira teste');
  await page.getByRole('button', { name: 'Cadastrar tipo' }).click();
  const tipo = page.getByRole('dialog');
  await tipo.getByRole('heading', { name: 'Editar tipo' }).waitFor();
  assert.equal(await tipo.getByLabel('Nome do tipo').inputValue(), 'Pulseira teste');
  await tipo.getByRole('button', { name: 'Adicionar campo' }).click();
  await tipo.getByLabel('Nome do campo').fill('Largura');
  await tipo.getByRole('button', { name: 'Salvar tipo' }).click();
  await tipo.getByText('Tipo “Pulseira teste” salvo.').waitFor();
  await tipo.getByRole('button', { name: 'Desativar Pulseira teste' }).click();
  await tipo.getByRole('button', { name: 'Ativar Pulseira teste' }).click();
  await tipo.getByRole('button', { name: 'Desativar Pulseira teste' }).waitFor();
  await tipo.getByRole('button', { name: /1\. Largura/ }).waitFor();
  await tipo.getByRole('button', { name: 'Fechar ficha' }).click();
  await tipo.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Pulseira teste' }).waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'tipos.png'), fullPage: true });
  assert.ok((await createItem(user.client, user.id, { name: 'SBTR015 Crono', acquisitionCost: 10 })).ok);
  await open(page, '/app/compras/nova');
  assert.strictEqual(await chosen(page, 'Moeda da compra'), '', 'nenhum país vem escolhido');
  await page.getByLabel('País de origem').pressSequentially('estados');
  await page.getByRole('option', { name: 'Estados Unidos' }).click();
  assert.strictEqual(await chosen(page, 'Moeda da compra'), 'USD');
  await page.getByLabel('País de origem').fill('Japão');
  assert.strictEqual(await chosen(page, 'Moeda da compra'), 'JPY');
  await page.getByRole('button', { name: /^Fornecedor/ }).click();
  const fornecedores = page.getByRole('dialog', { name: 'Selecionar fornecedor' });
  await fornecedores.getByRole('searchbox').fill('ruka');
  await fornecedores.getByRole('button', { name: /RukaEnvia/ }).click();
  await fornecedores.waitFor({ state: 'hidden' });
  await page.getByLabel('Cotação do dia').fill('0,035');
  await page.getByRole('button', { name: 'Salvar pedido' }).click();
  await page.getByText('Adicione pelo menos uma mercadoria.').filter({ visible: true }).waitFor();
  await page.getByRole('button', { name: 'Adicionar mercadoria' }).click();
  const novo = page.getByRole('dialog', { name: 'Nova mercadoria' });
  await choose(novo, 'Tipo', 'Relógio');
  await novo.getByLabel('Título').fill('Seiko SBTR021 Crono');
  assert.equal(await novo.getByLabel('Valor de compra').count(), 0, 'o custo vem do pedido');
  await novo.getByRole('button', { name: 'Salvar e pôr no pedido' }).click();
  await novo.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: /^Fornecedor RukaEnvia/ }).waitFor(); // o pedido não perde o que foi escolhido
  await page.getByLabel('Valor da mercadoria').fill('24.035');
  await page.getByLabel('Frete').fill('1.370');
  await choose(page, 'Taxa de serviço em', 'Valor fixo');
  await page.getByLabel('Taxa de serviço', { exact: true }).fill('2.500');
  await page.getByLabel('Taxa de importação').fill('149,84');
  await page.getByLabel('Valor de venda').fill('2.500');
  assert.equal(await page.getByText('Quem pagou a compra').count(), 0);
  await page.getByText('R$ 1.126,52').filter({ visible: true }).first().waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compra-form.png'), fullPage: true });

  await page.getByRole('button', { name: 'Selecionar do estoque' }).click();
  const lista = page.getByRole('dialog', { name: 'Selecionar mercadoria' });
  assert.equal(await lista.getByRole('button', { name: /SBTR021/ }).count(), 0, 'a que já está no pedido não aparece');
  await lista.getByLabel('Buscar mercadoria').fill('sbtr015');
  await lista.getByRole('button', { name: /SBTR015 Crono/ }).click();
  await lista.waitFor({ state: 'hidden' });
  assert.strictEqual(await page.getByLabel('Frete').inputValue(), '1.370', 'repete as taxas da mercadoria anterior');
  await page.getByLabel('Valor da mercadoria').fill('20.900');
  await choose(page, 'Taxa de serviço em', 'Porcentagem');
  await page.getByLabel('Taxa de serviço (%)').fill('15');
  await page.getByLabel('Valor de venda').fill('2.600');
  await page.getByRole('button', { name: 'Salvar pedido' }).click();
  await page.waitForURL((url) => /^\/app\/compras\/[0-9a-f-]{36}$/.test(url.searchParams.get('ficha') ?? ''), { timeout: 15000 });
  await page.getByRole('button', { name: 'Anexos', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Mercadorias', exact: true }).click();
  await page.getByRole('button', { name: /1\. Seiko SBTR021 Crono/ }).waitFor();
  if (SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: path.join(SHOTS, 'compra-varios-itens.png') });
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await page.getByRole('button',{name:'Anexos',exact:true}).click();
  await page.getByText('Anexar documentos').waitFor();
  await page.getByRole('button',{name:'Financeiro',exact:true}).click();
  await page.getByRole('button',{name:'Nova transação'}).click();
  const tx = page.getByRole('dialog',{name:'Nova transação'});
  await tx.getByLabel('Valor total').fill('100');
  await tx.getByText('Fornecedor vinculado').waitFor();
  await tx.getByRole('button',{name:'Selecionar usuário',exact:true}).click();
  const usuarios = page.getByRole('dialog',{name:'Selecionar usuário'});
  await usuarios.getByRole('list',{name:'Selecionar Usuário'}).getByRole('button').first().click();
  await usuarios.waitFor({state:'hidden'});
  await tx.getByText('Usuário vinculado').waitFor();
  assert.ok(await tx.getByLabel('Nome do pagador/recebedor').isDisabled(), 'com cadastro vinculado, o nome vem dele');
  await tx.getByRole('button',{name:'Desvincular',exact:true}).click();
  await tx.getByLabel('Nome do pagador/recebedor').fill('João Entregador');
  await tx.getByLabel('CPF/CNPJ do pagador/recebedor').fill('111.111.111-11');
  await tx.getByRole('button',{name:'Registrar',exact:true}).click();
  await tx.getByText('CPF do pagador/recebedor inválido. Confira os números.').waitFor();
  await tx.getByLabel('CPF/CNPJ do pagador/recebedor').fill('529.982.247-25');
  await tx.getByRole('button',{name:'Registrar',exact:true}).click();
  await tx.waitFor({state:'hidden'});
  await page.getByRole('progressbar',{name:'Percentual pago'}).waitFor();
  await page.getByRole('button',{name:/^Ações de Pedido /}).first().click();
  await page.getByRole('button',{name:'Editar',exact:true}).click();
  const details = page.getByRole('dialog',{name:/Transação #/i});
  await details.getByRole('heading',{name:'Operação e valores'}).waitFor();
  const tabs = details.getByRole('navigation',{name:'Seções da transação'});
  await tabs.getByRole('button',{name:'Pedido'}).waitFor();
  assert.equal(await tabs.getByRole('button',{name:'Vínculos'}).count(), 0, 'a aba leva o nome do documento');
  assert.equal(await details.getByLabel('Valor cobrado').inputValue(), '100');
  await details.getByRole('button',{name:'Selecionar usuário',exact:true}).waitFor();
  assert.equal(await details.getByLabel('Nome do pagador/recebedor').inputValue(), 'João Entregador');
  await details.getByRole('button',{name:'Parcelas'}).click();
  await details.getByText('Esta transação').waitFor();
  await tabs.getByRole('button',{name:'Cliente'}).click();
  await details.getByText('529.982.247-25').waitFor();
  await tabs.getByRole('button',{name:'Pedido'}).click();
  await details.getByRole('heading',{name:/^Pedido #/}).waitFor();
  await details.getByRole('button',{name:'Histórico'}).click();
  await details.getByText('Baixa registrada').waitFor();
  await details.getByRole('button',{name:'Cancelar',exact:true}).click();
  await page.getByRole('button',{name:'Geral',exact:true}).click();
  // O pedido em aberto já abre editável; salvar recarrega o mesmo pedido
  await page.getByLabel('Método de envio').fill('Correios');
  await page.getByRole('button', { name: /Salvar pedido/ }).click();
  await page.getByRole('dialog').getByText('Pedido salvo.').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('dialog[open] [type=submit][aria-busy=true]'));
  assert.equal(await page.getByLabel('Método de envio').inputValue(), 'Correios');
  assert.strictEqual(await page.getByRole('button', { name: 'Voltar à ficha anterior' }).count(), 0);

  await page.getByRole('button', { name: 'Fechar ficha' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await open(page, '/app/compras');
  const orderRow = page.getByRole('row').filter({ hasText: 'Seiko SBTR021 Crono' }).first();
  await orderRow.getByRole('button', { name: /^Ações de/ }).click();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Editar', 'Excluir'], 'entrada só depois de concluído');
  await page.keyboard.press('Escape');
  await orderRow.getByRole('button', { name: /^Alterar status do pedido/ }).click();
  const statusDialog = page.getByRole('dialog', { name: /^Alterar status do pedido/ });
  assert.equal(await statusDialog.getByRole('combobox').count(), 1);
  assert.equal(await statusDialog.getByLabel('Observações').count(), 0);
  await choose(statusDialog, 'Status do pedido', 'Concluído');
  await statusDialog.waitFor({ state: 'hidden' });
  await orderRow.getByRole('button', { name: /Alterar status do pedido .*Concluído/ }).waitFor();
  await orderRow.getByRole('button', { name: /^Ações de/ }).click();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Editar', 'Dar entrada no estoque', 'Excluir']);
  await page.getByRole('menuitem', { name: 'Editar' }).click();
  await page.getByLabel('Método de envio').waitFor();
  assert.equal(await page.getByText('Dar entrada no estoque').count(), 0, 'a entrada fica só na lista');
  await page.getByRole('button', { name: 'Fechar ficha' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await orderRow.getByRole('button', { name: /^Ações de/ }).click();
  await page.getByRole('menuitem', { name: 'Dar entrada no estoque' }).click();
  const entrada = page.getByRole('alertdialog', { name: /^Dar entrada no pedido/ });
  await entrada.getByText('2 unidades').waitFor();
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compra-concluida.png'), fullPage: true });
  await entrada.getByRole('button', { name: 'Confirmar entrada' }).click();
  await entrada.waitFor({ state: 'hidden', timeout: 15000 });
  await orderRow.getByText('No estoque').waitFor({ timeout: 15000 });
  await orderRow.getByRole('link', { name: /^Pedido / }).dblclick();
  await page.getByText('Entrada no estoque feita.').waitFor({ timeout: 15000 });
  assert.strictEqual(await page.getByRole('link', { name: 'Editar pedido' }).count(), 0);
  await page.getByRole('button', { name: 'Mercadorias', exact: true }).click();
  await page.getByRole('link', { name: 'Ver no estoque' }).first().click();
  await page.getByRole('button', { name: 'Histórico' }).click();
  await page.getByText(/Comprado no/).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Custos' }).click();
  for (const text of ['R$ 841,23', 'R$ 87,50', 'R$ 47,95', 'R$ 149,84', 'R$ 1.126,52']) assert.ok(await page.getByRole('dialog').getByText(text).filter({ visible: true }).first().isVisible(), text);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'compra-item.png'), fullPage: true });
  await open(page, '/app/compras');
  await page.getByText('No estoque').waitFor();
  // A linha abre as mercadorias do pedido sem abrir a ficha; o resto da linha continua abrindo a ficha
  const goods = page.getByRole('list', { name: /^Mercadorias do pedido/ });
  const toggle = page.getByRole('button', { name: /^Mercadorias do pedido/ }).first();
  for (const width of [390, 700, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    // Alturas quadro a quadro: a linha cresce aos poucos, sem salto
    const heights = await toggle.evaluate(async (button) => {
      (button as HTMLElement).click();
      const seen: number[] = [];
      for (const start = performance.now(); performance.now() - start < 450; ) {
        await new Promise(requestAnimationFrame);
        seen.push(document.querySelector('.record-reveal')?.getBoundingClientRect().height ?? 0);
      }
      return seen;
    });
    const full = heights.at(-1)!;
    assert.ok(full > 40 && heights.filter((h) => h > 1 && h < full - 1).length >= 3, `abre com animação: ${heights.map(Math.round)}`);
    await goods.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('ficha'), null, 'a ficha não abre');
    assert.deepEqual(await goods.locator('li p').allInnerTexts(), ['Seiko SBTR021 Crono', 'SBTR015 Crono']);
    for (const text of ['R$ 1.126,52', 'R$ 2.500', 'R$ 2.600']) assert.ok(await goods.getByText(text, { exact: true }).first().isVisible(), text);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sem sobra lateral em ${width}px`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `compra-lista-${width}.png`) });
    if (width !== 1440) {
      await toggle.click();
      await page.locator('.record-details').waitFor({ state: 'detached', timeout: 2000 });
    }
  }
  await page.getByRole('link', { name: /^Pedido / }).first().dblclick();
  await page.getByRole('dialog').getByRole('heading', { name: /^Pedido / }).waitFor();
  await page.getByRole('button', { name: 'Fechar ficha' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.ok(await goods.isVisible(), 'continua aberta depois de ver a ficha');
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
  await page.getByRole('dialog').getByRole('button', { name: 'Trocar senha' }).waitFor();

  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR' });
  const p = await other.newPage();
  await p.goto(`${BASE}/login`);
  await p.getByLabel('E-mail').fill(email);
  await p.getByLabel('Senha').fill(password);
  await p.getByRole('button', { name: 'Entrar' }).click();
  await p.waitForURL((url) => url.pathname === '/app', { timeout: 15000 });
  await open(p, '/app/clientes');
  assert.ok(await p.getByText('Carlos Alberto').first().isVisible(), 'vê o cliente cadastrado pelo colega');

  await page.getByRole('button', { name: 'Desativar' }).click();
  await page.getByRole('button', { name: 'Confirmar desativação' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Ativar acesso' }).waitFor({ timeout: 15000 });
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
  assert.ok(href?.startsWith('/app/vendas/'));
  await firstDeal.dblclick();
  await sheet.getByRole('link', { name: 'Ver cliente' }).waitFor();
  await open(page, href!);
  await sheet.getByRole('link', { name: 'Ver cliente' }).click();
  await sheet.getByRole('button', { name: 'Histórico' }).click();
  await sheet.getByRole('link', { name: 'Nova venda' }).waitFor();
  await ctx.close();
});

test('Financeiro abre uma transação avulsa e não oferece empréstimos', async () => {
  const ctx = await authedContext(1280);
  const page = await ctx.newPage();
  await open(page, '/app/financeiro');
  assert.equal(await page.getByRole('link',{name:/emprestar|empréstimo/i}).count(),0);
  await page.getByRole('button',{name:'Nova transação'}).click();
  const sheet=page.getByRole('dialog',{name:'Nova transação'});
  await sheet.getByRole('switch',{name:'Lançamento futuro'}).click();
  await sheet.getByLabel('Valor total').fill('100');
  await sheet.getByRole('button',{name:'Adicionar parcela',exact:true}).click();
  await sheet.getByRole('button',{name:'Adicionar parcela',exact:true}).click();
  assert.equal(await sheet.getByLabel('Valor da 3ª').inputValue(), '33,33');
  await sheet.getByLabel('Primeiro vencimento').waitFor();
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
  await sheet.locator('[data-sonner-toast][data-type=success]').waitFor();
  assert.equal(await sheet.getByLabel('Nome').inputValue(), 'Ana Teste');
  await sheet.getByRole('button', { name: 'Fechar ficha' }).click();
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

test('encerra navegador; nenhum aviso nativo apareceu', async () => {
  await browser?.close();
  if (ids.photo) await user.client.storage.from('item-photos').remove([ids.photo]);
  assert.deepStrictEqual(browserAlerts, []);
});

run(`UI: TELAS, RESPONSIVIDADE E FLUXOS NO NAVEGADOR (${BASE})`);
