// Fotografa as telas do app em celular, tablet e desktop e guarda, para cada foto, o estilo calculado
// de cada elemento. Serve para provar que uma refatoração de CSS não mudou nada (ou mostrar o que mudou).
//
// Uso (com o app rodando em http://localhost:4200 e a API com dados):
//   node scripts/telas/fotografar.mjs fotos/antes
//   … faça a mudança …
//   node scripts/telas/fotografar.mjs fotos/depois
//   node scripts/telas/comparar.mjs fotos/antes fotos/depois
//
// Precisa do Playwright com o Chromium: npm i --no-save playwright && npx playwright install chromium
import fs from 'node:fs';
import { createRequire } from 'node:module';

// require (e não import) para achar também um Playwright instalado globalmente (NODE_PATH)
const { chromium } = createRequire(import.meta.url)('playwright');

const saida = process.argv[2];
if (!saida) throw new Error('Informe a pasta de saída. Ex.: node scripts/telas/fotografar.mjs fotos/antes');
const base = process.env.APP_URL ?? 'http://localhost:4200/';
// Telas a fotografar. Cenários: use ids que existam no seu banco (APP_CENARIOS=1,2).
const cenarios = (process.env.APP_CENARIOS ?? '1').split(',').filter(Boolean).map((id) => `laboratorio/${id}`);
const rotas = ['carteira', ...(process.env.APP_ATIVO ? [`carteira/${process.env.APP_ATIVO}`] : []), 'ir', 'laboratorio', ...cenarios, 'comparador', 'movimentacoes', 'importar', 'conta', 'login'];
const abasCenario = ['Estratégias', 'Backtest', 'Operações', 'Ativos', 'Rentabilidade'];
const tamanhos = { celular: [390, 844], tablet: [820, 1180], desktop: [1440, 900] };
const PROPS = ['color', 'background-color', 'background-image', 'border-top-color', 'border-top-width', 'border-radius', 'box-shadow', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'padding-top', 'padding-left', 'margin-top', 'margin-bottom', 'gap', 'display', 'width', 'height', 'opacity', 'outline-color', 'fill', 'stroke'];

fs.mkdirSync(saida, { recursive: true });
const navegador = await chromium.launch();
for (const [nome, [w, h]] of Object.entries(tamanhos)) {
  const celular = nome === 'celular';
  const ctx = await navegador.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, reducedMotion: 'reduce', hasTouch: celular, isMobile: celular });
  const p = await ctx.newPage();
  for (const r of rotas) {
    await p.goto(new URL(r, base).href, { waitUntil: 'networkidle' });
    await p.waitForTimeout(800);
    const arquivo = `${nome}-${r.replace(/\//g, '_')}`;
    const registrar = async (sufixo) => {
      await p.screenshot({ path: `${saida}/${arquivo}${sufixo}.png`, fullPage: true });
      const estilos = await p.evaluate((PROPS) =>
        Array.from(document.querySelectorAll('body *'))
          .filter((e) => !['SCRIPT', 'STYLE'].includes(e.tagName))
          .map((e) => {
            const s = getComputedStyle(e);
            return `${e.tagName}.${e.getAttribute('class') ?? ''} ${PROPS.map((k) => s.getPropertyValue(k)).join('|')}`;
          }), PROPS);
      fs.writeFileSync(`${saida}/${arquivo}${sufixo}.txt`, estilos.join('\n'));
    };
    await registrar('');
    if (r.startsWith('laboratorio/')) {
      for (const aba of abasCenario) {
        const botao = p.locator('button.aba', { hasText: aba });
        if (!(await botao.count())) continue;
        await botao.first().click();
        await p.waitForLoadState('networkidle');
        await p.waitForTimeout(800);
        await registrar(`-${aba}`);
      }
    }
    if (r === 'carteira' && celular) {
      const opcoes = p.locator('button[aria-label="Mais opções"]');
      if (await opcoes.count()) {
        await opcoes.click();
        await p.waitForTimeout(500);
        await registrar('-opcoes');
        await p.keyboard.press('Escape');
      }
    }
  }
  await ctx.close();
}
await navegador.close();
console.log(`Fotos em ${saida}`);
