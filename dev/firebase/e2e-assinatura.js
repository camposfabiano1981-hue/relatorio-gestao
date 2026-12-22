'use strict';
/*
 * Teste ponta a ponta do PDF/A e da assinatura ICP-Brasil do relatório de gestão com vários signatários, com o
 * Assinador SERPRO simulado (assinador-simulado.js: dois titulares FICTÍCIOS gerados na hora) e o Chromium.
 * Não usa os emuladores do Firebase. Uso, nesta pasta:  npm run test:assinatura   (capturas em dev/firebase/saida/)
 *
 * Conferências externas opcionais (puladas, com aviso, se a ferramenta não estiver disponível):
 *  - VERAPDF: comando do validador veraPDF (ex.: VERAPDF="java -cp /caminho/lib/* org.verapdf.apps.GreenfieldCliWrapper");
 *  - PYHANKO: interpretador Python com o pyHanko instalado (ex.: PYHANKO=/caminho/venv/bin/python);
 *  - pdfsig, pdftotext e pdftoppm (poppler) e openssl, se instalados.
 *
 * Roteiro: relatório fictício no modo local; "Gerar PDF" sai em PDF/A-2u; "Assinar (ICP-Brasil)" gera a versão com um
 * campo por signatário (o gestor só uma vez, na última linha em que aparece), assina o 1º campo, acusa o cancelamento,
 * o certificado de outra pessoa (descartado) e a assinatura que não confere, avisa ao fechar sem baixar; a página
 * pública #/assinar abre o PDF baixado, mostra a 1ª assinatura e assina o 2º campo com o outro titular; o arquivo final
 * é conferido fora do navegador (PDF/A, pdfsig, openssl e pyHanko: a 1ª assinatura continua válida, com alterações só de
 * preenchimento de formulário); PDF sem campos e arquivo que não é PDF são recusados; a página abre no modo online sem login.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');
const { execFileSync, execSync } = require('child_process');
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
const temComando = (c) => { try { execSync(`command -v ${c}`, { stdio: 'ignore' }); return true; } catch (e) { return false; } };

/** Valida o PDF/A-2u no veraPDF (se VERAPDF estiver definido). */
function veraPDF(arq, rotulo) {
  if (!process.env.VERAPDF) { console.log(`  (VERAPDF não definido: validação PDF/A de ${rotulo} pulada)`); return; }
  let saida = '';
  try { saida = execSync(`${process.env.VERAPDF} --flavour 2u --format mrr "${arq}"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }); } catch (e) { saida = e.stdout || ''; }
  const falhas = [...saida.matchAll(/<rule [^>]*status="failed"[^>]*clause="([^"]+)"|<rule [^>]*clause="([^"]+)"[^>]*status="failed"/g)].map((m) => m[1] || m[2]);
  ok(/isCompliant="true"/.test(saida), `${rotulo}: veraPDF confirma PDF/A-2u${falhas.length ? ` (falhas: ${falhas.join(', ')})` : ''}`);
}

/** Confere cada assinatura fora do navegador (openssl cms com a AC de teste). */
function conferirAssinaturas(bytes, pastaCerts, rotulo) {
  const s = Buffer.from(bytes).toString('latin1');
  const brs = [...s.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)].map((m) => m.slice(1).map(Number));
  if (!temComando('openssl')) { console.log('  (openssl não instalado)'); return brs; }
  brs.forEach(([a, b, c, d], i) => {
    const der = Simulado.derDoContents(s.slice(b + 1, c - 1));
    const dados = Buffer.concat([Buffer.from(bytes.subarray(a, a + b)), Buffer.from(bytes.subarray(c, c + d))]);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'assin-e2e-'));
    try {
      fs.writeFileSync(path.join(tmp, 'sig.der'), der);
      fs.writeFileSync(path.join(tmp, 'dados.bin'), dados);
      execFileSync('openssl', ['cms', '-verify', '-inform', 'DER', '-in', path.join(tmp, 'sig.der'), '-content', path.join(tmp, 'dados.bin'), '-binary',
        '-CAfile', path.join(pastaCerts, 'ca.crt'), '-purpose', 'any', '-out', path.join(tmp, 'saida.bin')], { stdio: ['ignore', 'pipe', 'pipe'] });
      ok(true, `${rotulo}: openssl cms -verify aceita a assinatura ${i + 1} (AC de teste)`);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  return brs;
}

const PYHANKO_SCRIPT = `
import sys
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko_certvalidator import ValidationContext
from pyhanko.keys import load_cert_from_pemder
ca = load_cert_from_pemder(sys.argv[1])
with open(sys.argv[2], 'rb') as f:
    r = PdfFileReader(f)
    for s in r.embedded_signatures:
        st = validate_pdf_signature(s, ValidationContext(trust_roots=[ca], allow_fetching=False))
        print(s.field_name, st.intact, st.valid, st.trusted, st.coverage.name, st.modification_level.name, st.docmdp_ok)
`;

async function relatorioFicticio(page) {
  return page.evaluate(() => {
    const r = RG.schema.newReport({ tipo: 'direta', municipio: 'Corumbá', uf: 'MS', denominacao: 'Secretaria Municipal de Teste', exercicio: 2026 });
    const c = document.createElement('canvas');
    c.width = 120; c.height = 120;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(30,60,120,0.7)'; g.beginPath(); g.arc(60, 60, 50, 0, 7); g.fill();
    r.config.logo = { data: c.toDataURL('image/png'), w: 120, h: 120, type: 'png' };
    r.declaracao.nome = 'Pessoa de Teste';
    r.declaracao.cargo = 'Secretária Municipal';
    // Hífen entre letras em texto justificado (vira hífen inseparável no desenho; a busca precisa achar com o hífen comum).
    r.s1.finalidades = 'Compete à Secretaria a auto-organização dos serviços e o envio ao e-Sfinge, com «aspas», “curvas”, § 2º e 1ª.';
    r.s8.assinaturas = [
      { nome: 'Pessoa de Teste', cargo: 'Secretária Municipal' },
      { nome: 'Outra Pessoa Fictícia', cargo: 'Contador – CRC/MS 000000/O-0' },
      { nome: 'Terceira Pessoa', cargo: 'Controlador Interno' },
    ];
    RG.storage.save(r);
    return r.id;
  });
}

async function main() {
  fs.mkdirSync(SAIDA, { recursive: true });
  await new Promise((r) => servidor.listen(PORTA, '127.0.0.1', r));
  const browser = await chromium.launch();
  let S = null;
  const erros = [];
  const vigiar = (page) => {
    page.on('pageerror', (e) => erros.push(e.message));
    page.on('dialog', (d) => d.accept()); // confirm() das verificações com erros (relatório fictício incompleto)
  };
  try {
    S = await Simulado.iniciar();

    // 1) "Gerar PDF" sai em PDF/A-2u
    console.log('1. Gerar PDF em PDF/A-2u');
    let ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, ignoreHTTPSErrors: true, acceptDownloads: true });
    let page = await ctx.newPage();
    vigiar(page);
    await page.goto(BASE);
    await page.waitForFunction(() => window.RG && RG.storage && RG.assinarRelatorio);
    const id = await relatorioFicticio(page);
    await page.goto(BASE + `#/r/${id}/capa`);
    await page.locator('#btn-assinar').waitFor();
    const [dlPdf] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-pdf').click()]);
    const arqPdf = path.join(SAIDA, 'assin-01-relatorio-pdfa.pdf');
    await dlPdf.saveAs(arqPdf);
    const pdfa = fs.readFileSync(arqPdf);
    const txtA = pdfa.toString('latin1');
    ok(txtA.startsWith('%PDF-1.7'), 'o PDF gerado é PDF 1.7');
    ok(/<pdfaid:part>2<\/pdfaid:part>/.test(txtA) && /<pdfaid:conformance>U<\/pdfaid:conformance>/.test(txtA), 'metadados XMP com a identificação PDF/A-2u');
    ok(/\/OutputIntents/.test(txtA) && /GTS_PDFA1/.test(txtA), 'intenção de saída (perfil de cor sRGB) presente');
    ok(/\/ID\s*\[/.test(txtA), 'identificador do arquivo (/ID) presente');
    veraPDF(arqPdf, '"Gerar PDF"');
    if (temComando('pdftotext')) {
      const texto = execFileSync('pdftotext', [arqPdf, '-'], { encoding: 'utf8' });
      ok(/Relatório de Gestão/i.test(texto) && /exercício/.test(texto) && /Fictícia/i.test(texto), 'o texto é pesquisável, com os acentos (pdftotext)');
      const plano = texto.replace(/\s+/g, ' ');
      ok(plano.includes('auto-organização') && plano.includes('e-Sfinge') && !texto.includes('\u2011'), 'a palavra com hífen é achada com o hífen comum (o inseparável do desenho vale como hífen)');
    }

    // brasão da capa: envio pela tela, corte das margens, tamanho nas três saídas
    console.log('1b. Brasão da capa');
    {
      const png = await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = 2400; c.height = 1200; // logotipo horizontal de 1800 × 600 com 300 px de margem branca
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, 2400, 1200);
        g.fillStyle = '#1f5c9e'; g.fillRect(300, 300, 1800, 600);
        return c.toDataURL('image/png').split(',')[1];
      });
      await page.locator('#editor-main input[type=file]').setInputFiles({ name: 'brasao.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
      await page.locator('.logo-medida', { hasText: 'Na capa: 11,6 × 3,9 cm' }).waitFor();
      ok(!(await page.locator('.logo-fraca').count()), 'logotipo horizontal: margens cortadas e 11,6 × 3,9 cm na capa (eram 3,9 × 1,3 cm)');
      await page.waitForTimeout(1200); // gravação com atraso
      const guardado = await page.evaluate((i) => { const c = RG.storage.load(i).config; return { w: c.logo.w, h: c.logo.h, n: c.logo.data.length, t: c.logoTamanho }; }, id);
      ok(guardado.t === 'grande' && guardado.w === 1000 && Math.abs(guardado.h - 333) <= 1 && guardado.n <= 200000, `imagem guardada com ${guardado.w} × ${guardado.h} pixels (nítida no impresso e abaixo do limite)`);
      const antigo = await page.evaluate((i) => { const r = RG.storage.load(i); delete r.config.logoTamanho; return RG.schema.migrate(r).config.logoTamanho; }, id);
      ok(antigo === 'grande', 'relatórios anteriores passam ao tamanho “Grande”');
      for (const [tam, larg, cm] of [['grande', 330, '11,6'], ['maximo', 450, '15,9'], ['medio', 220, '7,8'], ['grande', 330, '11,6']]) {
        await page.locator('#editor-main label.field', { hasText: 'Tamanho do brasão na capa' }).locator('select').selectOption(tam);
        await page.locator('.logo-medida', { hasText: `Na capa: ${cm} ×` }).waitFor();
        const [dlD] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-docx').click()]);
        const arqD = path.join(SAIDA, 'assin-01-brasao.docx');
        await dlD.saveAs(arqD);
        const [dlP] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-pdf').click()]);
        const arqP = path.join(SAIDA, 'assin-01-brasao.pdf');
        await dlP.saveAs(arqP);
        if (!temComando('unzip') || !temComando('pdftotext')) continue;
        const ext = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(execFileSync('unzip', ['-p', arqD, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
        const capa = execFileSync('pdftotext', ['-f', '1', '-l', '1', arqP, '-'], { encoding: 'utf8' });
        ok(Math.abs(+ext[1] / 12700 - larg) < 1 && /RELATÓRIO DE GESTÃO/.test(capa) && /\d{4}\s*$/.test(capa.trim()), `tamanho “${tam}”: ${cm} cm de largura no Word e capa numa folha só no PDF`);
      }
    }

    // 2) versão para assinatura e 1ª assinatura no editor
    console.log('2. Assinar (ICP-Brasil) no editor');
    await page.locator('#btn-assinar').click();
    const dlg = page.locator('dialog.dlg-assinar');
    await dlg.waitFor();
    await dlg.locator('text=Assinador SERPRO conectado').waitFor({ timeout: 20000 });
    ok(true, 'diálogo aberto e o Assinador conectado');
    await dlg.locator('table.assin-tab tbody tr').first().waitFor({ timeout: 30000 });
    const linhas = dlg.locator('table.assin-tab tbody tr');
    ok(await linhas.count() === 3, 'um campo para cada signatário (o gestor só uma vez): 3 campos');
    const nomes = await linhas.locator('td:first-child strong').allInnerTexts();
    ok(nomes.join('|') === 'Pessoa de Teste|Outra Pessoa Fictícia|Terceira Pessoa', 'signatários na ordem do relatório, pelo nome');
    ok((await dlg.innerText()).includes('0 de 3'), 'nenhuma assinatura ainda');
    const [dlV] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: 'Baixar a versão para assinatura' }).click()]);
    ok(/_para_assinatura\.pdf$/.test(dlV.suggestedFilename()), `versão para assinatura baixada (${dlV.suggestedFilename()})`);
    const arqV = path.join(SAIDA, 'assin-02-para-assinatura.pdf');
    await dlV.saveAs(arqV);
    veraPDF(arqV, 'versão para assinatura');
    const docV = await PDFLIB.PDFDocument.load(fs.readFileSync(arqV));
    const campos = docV.getForm().getFields().map((f) => ({ nome: f.getName(), assinatura: f instanceof PDFLIB.PDFSignature }));
    ok(campos.length === 3 && campos.every((f) => /^Assinatura\d$/.test(f.nome) && f.assinatura), 'o PDF tem os 3 campos de assinatura vazios');
    if (temComando('pdftotext')) {
      const ultima = docV.getPageCount();
      const texto = execFileSync('pdftotext', ['-f', String(ultima), '-l', String(ultima), arqV, '-'], { encoding: 'utf8' });
      ok(['PESSOA DE TESTE', 'OUTRA PESSOA FICTÍCIA', 'TERCEIRA PESSOA'].every((n) => texto.includes(n)), 'as linhas de assinatura finais estão na última folha');
      const fs0 = docV.getForm().getFields().map((f) => f.acroField.getWidgets()[0]);
      const pagUltima = docV.getPage(ultima - 1).ref;
      ok(fs0.every((w) => w.P() === pagUltima || String(w.P()) === String(pagUltima)), 'os três carimbos ficam na última folha (o do gestor na última linha em que ele aparece)');
    }

    S.titular = 1;
    S.pedidos.length = 0;
    await linhas.nth(0).getByRole('button', { name: 'Assinar' }).click();
    await dlg.locator('.assin-msg >> text=Assinado por PESSOA DE TESTE').waitFor({ timeout: 30000 });
    ok(S.pedidos.some((x) => x.command === 'sign' && x.type === 'hash' && Buffer.from(x.inputData, 'base64').length === 64), 'o Assinador recebeu o resumo SHA-512 (Linux)');
    ok((await linhas.nth(0).innerText()).includes('Assinado por PESSOA DE TESTE (ICP-Brasil)'), 'campo do gestor assinado, com o titular do certificado');
    ok(!(await dlg.innerText()).includes('00000000000'), 'o CPF do certificado não aparece');
    ok((await dlg.innerText()).includes('1 de 3'), '1 de 3 assinaturas');

    S.modo = 'cancelar';
    await linhas.nth(1).getByRole('button', { name: 'Assinar' }).click();
    await dlg.locator('text=Você cancelou na janela do Assinador').waitFor({ timeout: 20000 });
    ok(true, 'cancelamento na janela do Assinador avisado');
    S.modo = '';

    // certificado de outra pessoa: o titular 1 tenta assinar o campo do contador
    await linhas.nth(1).getByRole('button', { name: 'Assinar' }).click();
    const conf = page.locator('dialog', { hasText: 'Certificado de outra pessoa?' });
    await conf.waitFor({ timeout: 20000 });
    ok((await conf.innerText()).includes('PESSOA DE TESTE') && (await conf.innerText()).includes('Outra Pessoa Fictícia'), 'nome do certificado diferente do campo: pergunta se mantém');
    await conf.getByRole('button', { name: 'Descartar' }).click();
    await dlg.locator('text=A assinatura foi descartada').waitFor();
    ok((await linhas.nth(1).innerText()).includes('Aguardando a assinatura') && (await dlg.innerText()).includes('1 de 3'), 'assinatura descartada: o campo continua pendente');

    S.modo = 'alterar';
    await linhas.nth(2).getByRole('button', { name: 'Assinar' }).click();
    await dlg.locator('text=não confere com o PDF, e foi descartada').waitFor({ timeout: 20000 });
    ok((await dlg.innerText()).includes('1 de 3'), 'assinatura que não confere com o PDF descartada');
    S.modo = '';
    await page.screenshot({ path: path.join(SAIDA, 'assin-03-dialogo.png'), fullPage: true });

    // fechar sem baixar pede confirmação
    await dlg.locator('.dialog-actions').getByRole('button', { name: 'Fechar' }).click();
    const aviso = page.locator('dialog', { hasText: 'PDF assinado não baixado' });
    await aviso.waitFor();
    ok(true, 'fechar sem baixar o PDF assinado pede confirmação');
    await aviso.getByRole('button', { name: 'Cancelar' }).click();
    ok(await dlg.isVisible(), 'o diálogo continua aberto');
    const [dl1] = await Promise.all([page.waitForEvent('download'), dlg.getByRole('button', { name: 'Baixar o PDF assinado (1 de 3)' }).click()]);
    ok(/_assinado\.pdf$/.test(dl1.suggestedFilename()), `PDF com 1 assinatura baixado (${dl1.suggestedFilename()})`);
    const arq1 = path.join(SAIDA, 'assin-04-uma-assinatura.pdf');
    await dl1.saveAs(arq1);
    ok((await dlg.innerText()).includes('#/assinar'), 'orienta os outros signatários a usar a página #/assinar');
    await dlg.locator('.dialog-actions').getByRole('button', { name: 'Fechar' }).click();
    await dlg.waitFor({ state: 'detached' });
    ok(true, 'diálogo fechado sem pergunta depois de baixar');
    await ctx.close();

    // 3) página pública: o contador abre o PDF e assina o campo dele com o próprio certificado
    console.log('3. Página pública #/assinar (2º signatário)');
    ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, ignoreHTTPSErrors: true, acceptDownloads: true });
    page = await ctx.newPage();
    vigiar(page);
    await page.goto(BASE + '#/assinar');
    await page.getByRole('heading', { name: 'Assinar o relatório de gestão com certificado digital' }).waitFor();
    await page.locator('text=Assinador SERPRO conectado').waitFor({ timeout: 20000 });
    await page.locator('input[name="pdfAssinar"]').setInputFiles({ name: 'qualquer.txt', mimeType: 'text/plain', buffer: Buffer.from('não é PDF') });
    await page.locator('text=o arquivo não é um PDF').waitFor();
    ok(true, 'arquivo que não é PDF recusado');
    await page.locator('input[name="pdfAssinar"]').setInputFiles(arqPdf);
    await page.locator('text=não tem campos de assinatura reservados').waitFor();
    ok(true, 'PDF sem campos reservados (o "Gerar PDF" comum) avisado');
    await page.locator('input[name="pdfAssinar"]').setInputFiles(arq1);
    const tab = page.locator('table.assin-tab tbody tr');
    await tab.first().waitFor();
    ok((await tab.nth(0).innerText()).includes('Assinado por PESSOA DE TESTE'), 'a página lê a 1ª assinatura do PDF recebido');
    S.titular = 2;
    await tab.nth(1).getByRole('button', { name: 'Assinar' }).click();
    await page.locator('.assin-msg >> text=Assinado por OUTRA PESSOA FICTICIA').waitFor({ timeout: 30000 });
    ok(await page.locator('dialog', { hasText: 'Certificado de outra pessoa?' }).count() === 0, 'nome do certificado igual ao do campo (sem acento): sem pergunta');
    const txtP = await page.locator('.assin-painel').innerText();
    ok(txtP.includes('2 de 3') && txtP.includes('faltam 1'), '2 de 3 assinaturas; falta 1');
    ok((await tab.nth(0).innerText()).includes('Assinado por PESSOA DE TESTE'), 'a 1ª assinatura continua válida depois da 2ª');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Baixar o PDF assinado (2 de 3)' }).click()]);
    const arq2 = path.join(SAIDA, 'assin-05-duas-assinaturas.pdf');
    await dl2.saveAs(arq2);
    await page.screenshot({ path: path.join(SAIDA, 'assin-06-pagina-publica.png'), fullPage: true });
    await ctx.close();

    // 4) conferência fora do navegador
    console.log('4. Conferência do PDF com duas assinaturas fora do navegador');
    const b2 = new Uint8Array(fs.readFileSync(arq2));
    const b1 = fs.readFileSync(arq1);
    ok(Buffer.from(b2.subarray(0, b1.length)).equals(b1), 'atualização incremental: o PDF com 1 assinatura continua intacto dentro do de 2');
    const brs = conferirAssinaturas(b2, S.pasta, 'PDF final');
    ok(brs.length === 2 && brs[0][2] + brs[0][3] === b1.length && brs[1][2] + brs[1][3] === b2.length, 'cada assinatura cobre a versão do arquivo em que foi feita');
    veraPDF(arq2, 'PDF com duas assinaturas');
    if (temComando('pdftotext')) {
      const texto = execFileSync('pdftotext', [arq2, '-'], { encoding: 'utf8' });
      ok((texto.match(/DOCUMENTO ASSINADO DIGITALMENTE/g) || []).length >= 2 && /validar\.iti\.gov\.br/.test(texto), 'o texto dos carimbos das assinaturas também é pesquisável');
    }
    if (temComando('pdfsig')) {
      let out = '';
      try { out = execFileSync('pdfsig', [arq2], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { out = e.stdout || ''; }
      ok((out.match(/Signature is Valid/g) || []).length === 2, 'pdfsig: as duas assinaturas são válidas');
      ok(/PESSOA DE TESTE:00000000000/.test(out) && /OUTRA PESSOA FICTICIA:00000000000/.test(out), 'pdfsig: um titular em cada assinatura');
      ok(/not signed/i.test(out), 'pdfsig: o 3º campo continua sem assinatura');
    } else console.log('  (pdfsig não instalado)');
    if (process.env.PYHANKO) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'assin-py-'));
      try {
        fs.writeFileSync(path.join(tmp, 'v.py'), PYHANKO_SCRIPT);
        const out = execFileSync(process.env.PYHANKO, ['-I', path.join(tmp, 'v.py'), path.join(S.pasta, 'ca.crt'), arq2], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const ls = out.trim().split('\n').map((l) => l.split(' '));
        ok(ls.length === 2 && ls.every((l) => l[1] === 'True' && l[2] === 'True' && l[3] === 'True' && l[6] === 'True'), 'pyHanko: as duas assinaturas íntegras, válidas e confiáveis (AC de teste)');
        ok(ls[0][5] === 'FORM_FILLING' && ls[1][4] === 'ENTIRE_FILE' && ls[1][5] === 'NONE', 'pyHanko: depois da 1ª assinatura só houve preenchimento de formulário (permitido)');
      } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
    } else console.log('  (PYHANKO não definido: conferência do pyHanko pulada)');
    if (temComando('pdftoppm')) {
      const doc2 = await PDFLIB.PDFDocument.load(b2);
      const n = doc2.getPageCount();
      execFileSync('pdftoppm', ['-r', '90', '-png', '-f', String(n), '-l', String(n), '-singlefile', arq2, path.join(SAIDA, 'assin-07-folha-assinaturas')], { stdio: 'ignore' });
      ok(fs.existsSync(path.join(SAIDA, 'assin-07-folha-assinaturas.png')), 'imagem da folha das assinaturas gerada (pdftoppm)');
    }

    // 5) modo online, sem login
    console.log('5. Página #/assinar no modo online, sem login');
    config = CONFIG_ONLINE;
    ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    page = await ctx.newPage();
    vigiar(page);
    await page.goto(BASE + '#/assinar');
    await page.getByRole('heading', { name: 'Assinar o relatório de gestão com certificado digital' }).waitFor({ timeout: 20000 });
    ok(await page.getByRole('link', { name: 'Entrar no sistema' }).count() === 1, 'página aberta sem login, com o link para entrar');
    await ctx.close();
    config = CONFIG_LOCAL;

    ok(erros.length === 0, `sem erros de JavaScript nas páginas${erros.length ? ': ' + erros.join(' | ') : ''}`);
    console.log(`\nAssinatura do relatório: ${passos} verificações OK.`);
  } finally {
    await browser.close();
    if (S) await S.parar();
    servidor.close();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
