'use strict';
/*
 * Teste ponta a ponta da página "Testar meu certificado digital" (#/certificado) com o Assinador SERPRO simulado
 * (assinador-simulado.js: certificado FICTÍCIO gerado na hora) e o Chromium. Não usa os emuladores do Firebase.
 * Uso, nesta pasta:  npm run test:certificado   (capturas em dev/firebase/saida/ ou na pasta do 1º argumento)
 *
 * Roteiro: sem o Assinador, o passo 1 orienta a instalação; com o Assinador e sem aceitar o certificado local, o
 * passo 2 orienta a autorização; aceito, assina o PDF de teste (cancelamento, erro do Assinador, resumo SHA-512 e
 * SHA-256, resumo trocado acusado), confere o PDF baixado fora do navegador (openssl cms com a AC de teste e pdfsig,
 * se instalado), o teste extra do PDF inteiro, o relatório técnico sem o CPF e a página no modo online sem login.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const PDFLIB = require('../../vendor/pdf-lib.min.js');
const Simulado = require('./assinador-simulado');

const RAIZ = path.resolve(__dirname, '../..');
const SAIDA = path.resolve(process.argv[2] || path.join(__dirname, 'saida'));
const PORTA = 8768;
const BASE = `http://127.0.0.1:${PORTA}/`;
const CONFIG_LOCAL = 'window.RG_CONFIG = { firebase: null };';
const CONFIG_ONLINE = `window.RG_CONFIG = {
  firebase: { apiKey: 'demo-chave', authDomain: 'demo-rg.firebaseapp.com', projectId: 'demo-rg', appId: '1:1:web:1' },
  emuladores: { auth: 'http://127.0.0.1:9099', firestore: ['127.0.0.1', 8080] },
};`;
let config = CONFIG_LOCAL;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
const servidor = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, BASE).pathname);
  if (p === '/js/config.js') { res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' }); res.end(config); return; }
  if (p === '/') p = '/index.html';
  const f = path.join(RAIZ, p);
  if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});

let passos = 0;
function ok(cond, msg) {
  if (!cond) throw new Error('FALHOU: ' + msg);
  passos++;
  console.log('  ✔ ' + msg);
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

/** Confere o PDF assinado fora do navegador: intervalo, resumo e assinatura (openssl cms, confiando na AC de teste). */
function conferirForaDoNavegador(bytes, pastaCerts, rotulo) {
  const s = Buffer.from(bytes).toString('latin1');
  const m = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(s);
  ok(!!m, `${rotulo}: o PDF tem /ByteRange`);
  const [a, b, c, d] = m.slice(1).map(Number);
  ok(a === 0 && c + d === bytes.length, `${rotulo}: a assinatura cobre o arquivo inteiro`);
  const hex = s.slice(b + 1, c - 1).replace(/0+$/, '');
  const der = Buffer.from(hex.length % 2 ? hex + '0' : hex, 'hex');
  const dados = Buffer.concat([Buffer.from(bytes.subarray(a, a + b)), Buffer.from(bytes.subarray(c, c + d))]);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cert-e2e-'));
  try {
    fs.writeFileSync(path.join(tmp, 'sig.der'), der);
    fs.writeFileSync(path.join(tmp, 'dados.bin'), dados);
    const r = execFileSync('openssl', ['cms', '-verify', '-inform', 'DER', '-in', path.join(tmp, 'sig.der'), '-content', path.join(tmp, 'dados.bin'), '-binary',
      '-CAfile', path.join(pastaCerts, 'ca.crt'), '-purpose', 'any', '-out', path.join(tmp, 'saida.bin')], { stdio: ['ignore', 'pipe', 'pipe'] });
    ok(r !== null, `${rotulo}: openssl cms -verify aceita a assinatura com a AC de teste`);
    fs.writeFileSync(path.join(tmp, 'x.pdf'), Buffer.from(bytes));
    let pdfsig = null;
    try { pdfsig = execFileSync('pdfsig', [path.join(tmp, 'x.pdf')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { pdfsig = e.stdout || null; }
    if (pdfsig != null) {
      ok(/Signature is Valid/i.test(pdfsig), `${rotulo}: pdfsig (poppler) diz "Signature is Valid"`);
      ok(/ETSI\.CAdES\.detached/i.test(pdfsig), `${rotulo}: pdfsig vê o formato PAdES (ETSI.CAdES.detached)`);
    } else console.log('  (pdfsig não instalado: conferência do poppler pulada)');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function main() {
  fs.mkdirSync(SAIDA, { recursive: true });
  await new Promise((r) => servidor.listen(PORTA, '127.0.0.1', r));
  const browser = await chromium.launch();
  let S = null;
  const erros = [];
  const vigiar = (page) => page.on('pageerror', (e) => erros.push(e.message));
  try {
    // 1) sem o Assinador
    console.log('1. Sem o Assinador SERPRO');
    let ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    let page = await ctx.newPage();
    vigiar(page);
    await page.goto(BASE + '#/certificado');
    await page.getByRole('heading', { name: 'Testar meu certificado digital' }).waitFor();
    const p1 = page.locator('.cert-passo[data-passo="1"]');
    await p1.locator('text=não respondeu neste computador').waitFor({ timeout: 15000 });
    ok(await p1.getAttribute('data-estado') === 'erro', 'passo 1 em erro sem o Assinador');
    ok(await p1.locator('a[href*="artefatos-assinador.serpro.gov.br"]').count() === 1, 'passo 1 traz o endereço oficial para baixar o Assinador');
    ok(await page.getByRole('button', { name: 'Assinar o PDF de teste' }).isDisabled(), 'botão de assinar desabilitado sem o Assinador');
    await page.screenshot({ path: path.join(SAIDA, 'cert-01-sem-assinador.png'), fullPage: true });

    // 2) com o Assinador, mas sem aceitar o certificado do endereço local
    console.log('2. Assinador aberto, conexão não autorizada');
    S = await Simulado.iniciar();
    await p1.getByRole('button', { name: 'Tentar de novo' }).click();
    const p2 = page.locator('.cert-passo[data-passo="2"]');
    await p2.locator('text=ainda não autorizou a conexão segura').waitFor({ timeout: 20000 });
    ok(await p1.getAttribute('data-estado') === 'ok', 'passo 1 conferido com o Assinador aberto');
    ok(await p2.locator('a[href="https://127.0.0.1:65156/"]').count() === 1, 'passo 2 orienta a autorizar o endereço local');
    await page.screenshot({ path: path.join(SAIDA, 'cert-02-nao-autorizado.png'), fullPage: true });
    await ctx.close();

    // 3) certificado local aceito
    console.log('3. Conexão autorizada e assinatura');
    ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, ignoreHTTPSErrors: true, acceptDownloads: true });
    page = await ctx.newPage();
    vigiar(page);
    await page.goto(BASE + '#/certificado');
    const q1 = page.locator('.cert-passo[data-passo="1"]');
    const q2 = page.locator('.cert-passo[data-passo="2"]');
    const q3 = page.locator('.cert-passo[data-passo="3"]');
    await page.waitForFunction(() => document.querySelector('.cert-passo[data-passo="2"]').dataset.estado === 'ok', null, { timeout: 20000 });
    ok(await q1.getAttribute('data-estado') === 'ok' && await q2.getAttribute('data-estado') === 'ok', 'passos 1 e 2 conferidos');
    const btn = page.getByRole('button', { name: 'Assinar o PDF de teste' });
    ok(await btn.isEnabled(), 'botão de assinar habilitado');

    S.modo = 'cancelar';
    await btn.click();
    await q3.locator('text=Você cancelou na janela do Assinador').waitFor();
    ok(true, 'cancelamento na janela do Assinador avisado');

    S.modo = 'erro';
    await btn.click();
    await q3.locator('text=O Assinador SERPRO informou: Nenhum certificado encontrado').waitFor();
    ok(true, 'erro do Assinador (sem token) mostrado');

    S.modo = '';
    S.pedidos.length = 0;
    await btn.click();
    await q3.locator('text=Seu certificado assinou o PDF de teste').waitFor({ timeout: 20000 });
    const [download] = await Promise.all([page.waitForEvent('download'), q3.getByRole('button', { name: 'Baixar o PDF assinado' }).click()]);
    const ped = S.pedidos.find((x) => x.command === 'sign');
    ok(ped && ped.type === 'hash' && Buffer.from(ped.inputData, 'base64').length === 64, 'o Assinador recebeu o resumo SHA-512 (Linux)');
    ok(await q3.getAttribute('data-estado') === 'ok', 'passo 3 conferido');
    const txt3 = await q3.innerText();
    ok(txt3.includes('PESSOA DE TESTE') && !txt3.includes('00000000000'), 'nome do titular mostrado sem o CPF');
    ok(/ICP-Brasil/.test(txt3) && txt3.includes('AC FICTICIA DE TESTE'), 'tipo ICP-Brasil e autoridade emissora mostrados');
    ok(txt3.includes('O conteúdo assinado está íntegro') && txt3.includes('A assinatura confere com a chave do certificado'), 'integridade e assinatura conferidas pela plataforma');
    ok(txt3.includes('SHA-512'), 'resumo SHA-512 informado');
    ok(await q3.locator('a[href="https://validar.iti.gov.br/"]').count() >= 1, 'orienta a validar no validar.iti.gov.br');
    await page.screenshot({ path: path.join(SAIDA, 'cert-03-assinado.png'), fullPage: true });
    const arq = path.join(SAIDA, 'cert-teste-assinado.pdf');
    await download.saveAs(arq);
    const bytes = new Uint8Array(fs.readFileSync(arq));
    conferirForaDoNavegador(bytes, S.pasta, 'SHA-512');
    const doc = await PDFLIB.PDFDocument.load(bytes);
    ok(doc.getPageCount() === 1, 'o PDF assinado abre no pdf-lib (1 folha)');
    try {
      execFileSync('pdftoppm', ['-r', '110', '-png', '-singlefile', arq, path.join(SAIDA, 'cert-04-pdf-assinado')], { stdio: 'ignore' });
      ok(fs.existsSync(path.join(SAIDA, 'cert-04-pdf-assinado.png')), 'imagem do PDF assinado gerada (pdftoppm)');
    } catch (e) { console.log('  (pdftoppm não instalado: imagem do PDF pulada)'); }

    // resumo SHA-256 (como no Windows)
    console.log('4. Resumo SHA-256 e resumo trocado');
    await page.locator('summary', { hasText: 'Opções técnicas' }).click();
    await page.locator('select[name="alg"]').selectOption('SHA-256');
    S.pedidos.length = 0;
    const btn2 = page.getByRole('button', { name: 'Assinar de novo' });
    await btn2.click();
    await page.waitForFunction(() => document.querySelector('.cert-passo[data-passo="3"] .cert-ok'), null, { timeout: 20000 });
    await esperar(200);
    const ped2 = S.pedidos.find((x) => x.command === 'sign');
    ok(ped2 && Buffer.from(ped2.inputData, 'base64').length === 32, 'o Assinador recebeu o resumo SHA-256');
    const txt4 = await q3.innerText();
    ok(txt4.includes('Seu certificado assinou') && txt4.includes('SHA-256'), 'assinatura com SHA-256 conferida');
    const [dl2] = await Promise.all([page.waitForEvent('download'), q3.getByRole('button', { name: 'Baixar o PDF assinado' }).click()]);
    const arq2 = path.join(SAIDA, 'cert-teste-assinado-sha256.pdf');
    await dl2.saveAs(arq2);
    conferirForaDoNavegador(new Uint8Array(fs.readFileSync(arq2)), S.pasta, 'SHA-256');

    S.modo = 'alterar';
    await btn2.click();
    await q3.locator('text=A assinatura voltou, mas não confere com o PDF').waitFor({ timeout: 20000 });
    ok(await q3.getAttribute('data-estado') === 'erro', 'resumo trocado acusado (passo 3 em erro)');
    ok((await q3.innerText()).includes('O conteúdo foi alterado depois desta assinatura'), 'a leitura da plataforma acusa o resumo que não confere');
    S.modo = '';

    // teste extra: PDF inteiro
    console.log('5. Teste extra: PDF inteiro');
    await page.locator('summary', { hasText: 'Teste extra' }).click();
    S.pedidos.length = 0;
    await page.getByRole('button', { name: 'Enviar o PDF inteiro ao Assinador' }).click();
    await page.locator('text=assinatura separada do PDF (CMS').waitFor({ timeout: 20000 });
    ok(S.pedidos.some((x) => x.command === 'sign' && x.type === 'pdf' && Buffer.from(x.inputData, 'base64').subarray(0, 4).toString() === '%PDF'), 'o Assinador recebeu o PDF inteiro');
    ok(await page.getByRole('button', { name: 'Baixar a assinatura (.p7s)' }).count() === 1, 'assinatura separada oferecida para baixar');

    // relatório técnico
    const rel = await page.locator('.cert-rel').innerText();
    ok(rel.includes('Assinador aberto: sim') && rel.includes('PESSOA DE TESTE'), 'relatório técnico com os passos e o titular');
    ok(!rel.includes('00000000000'), 'relatório técnico sem o CPF');
    await page.screenshot({ path: path.join(SAIDA, 'cert-05-opcoes-e-extra.png'), fullPage: true });
    await page.getByRole('link', { name: '← Voltar ao início' }).click();
    await page.getByRole('button', { name: /Novo relatório/ }).first().waitFor();
    ok(true, 'no modo local, “Voltar ao início” leva à lista de relatórios');
    await ctx.close();

    // 6) modo online, sem login
    console.log('6. Modo online, sem login');
    config = CONFIG_ONLINE;
    ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, ignoreHTTPSErrors: true });
    page = await ctx.newPage();
    vigiar(page);
    await page.goto(BASE + '#/certificado');
    await page.getByRole('heading', { name: 'Testar meu certificado digital' }).waitFor({ timeout: 20000 });
    await page.waitForFunction(() => document.querySelector('.cert-passo[data-passo="2"]').dataset.estado === 'ok', null, { timeout: 20000 });
    ok(true, 'página aberta no modo online sem login, com os passos 1 e 2 conferidos');
    ok(await page.getByRole('link', { name: 'Entrar no sistema' }).count() === 1, 'sem login, o rodapé oferece entrar no sistema');
    await ctx.close();

    ok(erros.length === 0, 'nenhum erro de JavaScript nas páginas' + (erros.length ? ': ' + erros.join(' | ') : ''));
    console.log(`\nTeste da página do certificado concluído: ${passos} verificações.`);
  } finally {
    await browser.close();
    if (S) await S.parar();
    servidor.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
