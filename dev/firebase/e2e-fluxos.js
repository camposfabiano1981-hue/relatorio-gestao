'use strict';
/*
 * Teste ponta a ponta do módulo Fluxos (modo online, no estilo do FlowDocs) com os emuladores do Firebase e o
 * Chromium.
 * Uso, nesta pasta:  npm run test:e2e-fluxos   (capturas em dev/firebase/saida/ ou na pasta do 1º argumento)
 *
 * Roteiro: o contador cadastra o setor Contabilidade e os assuntos; o gerente de GAF abre o processo de retenções,
 * preenche a CI, anexa o relatório do SCPI e envia ao setor (escolha livre, diferente da sugestão); cancela e envia
 * de novo; outro GAF não o acessa; o contador acrescenta um membro ao setor (que passa a ver o processo); o novo
 * membro responde; o gerente corrige e reencaminha ao contador; pausa e retomada; interessado; informação do
 * interessado; transmissão e arquivamento; selos, PDF, acompanhamento e adulteração detectada; um processo geral
 * com roteiro e campo obrigatório; e as comunicações (CI, ofício e despacho) em papel timbrado: timbrado importado de
 * um .docx, timbrado da UG, escolha do timbrado, PDF e Word, selo e PDF completo do processo; e o balancete mensal: o
 * contador assina no visualizador, junta a versão assinada no gov.br (PAdES), pede a assinatura da ordenadora, que
 * assina em lote e devolve; carimbo aplicado e retirado; pedido avulso; PDF com as marcações e conferência pública;
 * a montagem do balancete com PDFs fictícios (reconhecidos pelo conteúdo, capa, ordem por tipo e conta, lugares dos
 * carimbos reservados) e a assinatura nas folhas reservadas, no visualizador e em lote, com a senha e com o certificado;
 * por fim, as listas suspensas e a assinatura ICP-Brasil da CI, do ofício e do despacho.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const PDFLIB = require('../../vendor/pdf-lib.min.js');
const Simulado = require('./assinador-simulado');

const RAIZ = path.resolve(__dirname, '../..');
const SAIDA = path.resolve(process.argv[2] || path.join(__dirname, 'saida'));
const PORTA = 8767;
const BASE = `http://127.0.0.1:${PORTA}/`;
const PROJETO = 'demo-rg';
const FS_REST = `http://127.0.0.1:8080/v1/projects/${PROJETO}/databases/(default)/documents`;
const AUTH_REST = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-chave';

const ANA = { nome: 'Ana Contadora', email: 'ana.contadora@exemplo.gov.br', senha: 'SenhaDaAna2026', perfil: 'master', cargo: 'Contadora' };
const BRUNO = { nome: 'Bruno Gerente', email: 'bruno.gaf@exemplo.gov.br', senha: 'SenhaDoBruno2026', perfil: 'gerente', cargo: 'Gerente de GAF' };
const CARLA = { nome: 'Carla Contadora', email: 'carla.contadora@exemplo.gov.br', senha: 'SenhaDaCarla2026', perfil: 'master', cargo: 'Contadora' };
const DIEGO = { nome: 'Diego Gerente', email: 'diego.gaf@exemplo.gov.br', senha: 'SenhaDoDiego2026', perfil: 'gerente', cargo: 'Gerente de GAF' };
const ELISA = { nome: 'Elisa Ordenadora', email: 'elisa.ordenadora@exemplo.gov.br', senha: 'SenhaDaElisa2026', perfil: 'ordenador', cargo: 'Secretária Municipal de Saúde' };
const COMP = '2026-11';

const CONFIG = `window.RG_CONFIG = {
  firebase: { apiKey: 'demo-chave', authDomain: '${PROJETO}.firebaseapp.com', projectId: '${PROJETO}', appId: '1:1:web:1' },
  emuladores: { auth: 'http://127.0.0.1:9099', firestore: ['127.0.0.1', 8080] },
  depurar: ${!!process.env.DEPURAR},
};`;

// ---------- Servidor estático do site (com config.js apontando para os emuladores) ----------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
const servidor = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, BASE).pathname);
  if (p === '/js/config.js') { res.writeHead(200, { 'Content-Type': MIME['.js'] }); res.end(CONFIG); return; }
  if (p === '/') p = '/index.html';
  const f = path.join(RAIZ, p);
  if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});

// ---------- Acesso administrativo aos emuladores (ignora as regras) ----------

function valor(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(valor) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, valor(x)])) } };
}
const campos = (o) => ({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, valor(v)])) });
const leitura = (f) => {
  if ('stringValue' in f) return f.stringValue;
  if ('integerValue' in f) return +f.integerValue;
  if ('doubleValue' in f) return +f.doubleValue;
  if ('booleanValue' in f) return f.booleanValue;
  if ('nullValue' in f) return null;
  if ('timestampValue' in f) return f.timestampValue;
  if ('arrayValue' in f) return (f.arrayValue.values || []).map(leitura);
  if ('mapValue' in f) return Object.fromEntries(Object.entries(f.mapValue.fields || {}).map(([k, v]) => [k, leitura(v)]));
  return undefined;
};

async function rest(metodo, caminho, corpo) {
  const r = await fetch(FS_REST + caminho, {
    method: metodo, headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  if (!r.ok) throw new Error(`${metodo} ${caminho}: ${r.status} ${await r.text()}`);
  return r.json();
}
const gravar = (caminho, o) => rest('PATCH', caminho, campos(o));
async function ler(caminho) {
  const d = await rest('GET', caminho);
  return Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, leitura(v)]));
}
/** Repete a leitura até haver resultado (a tela mostra o cache local antes de o servidor confirmar). */
async function esperar(fn, ms = 15000) {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await fn();
    if (r) return r;
    if (Date.now() > fim) throw new Error('Tempo esgotado esperando o servidor');
    await new Promise((res) => setTimeout(res, 250));
  }
}
async function criarConta(u) {
  const r = await fetch(AUTH_REST, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password: u.senha, returnSecureToken: true }) });
  if (!r.ok) throw new Error('signUp: ' + (await r.text()));
  u.uid = (await r.json()).localId;
  await gravar('/usuarios/' + u.uid, { nome: u.nome, email: u.email, perfil: u.perfil, ativo: true, cargo: u.cargo, trocarSenha: false });
}

// ---------- Auxiliares ----------

let passo = 0;
const ok = (msg) => console.log(`  ✔ ${String(++passo).padStart(2, '0')} ${msg}`);
function afirmar(cond, msg) { if (!cond) throw new Error('Falhou: ' + msg); ok(msg); }

const erros = [], paginas = [], toastsErro = [];
async function novaPagina(browser, nome, extra) {
  // ignoreHTTPSErrors: o Assinador SERPRO simulado (seção 15) usa um certificado TLS de teste em 127.0.0.1
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1360, height: 900 }, acceptDownloads: true, ignoreHTTPSErrors: true }, extra || {}));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => erros.push(`[${nome}] pageerror: ${e.stack || e.message}`));
  page.on('console', (m) => {
    // ERR_CONNECTION_REFUSED: a procura pelo Assinador SERPRO (127.0.0.1:65056) quando ele não está aberto (seção 15)
    if (m.type() === 'error' && !/PERMISSION_DENIED|permission-denied|Missing or insufficient permissions|status of 4\d\d|ERR_CONNECTION_REFUSED/.test(m.text())) erros.push(`[${nome}] ${m.text()}`);
  });
  page.setDefaultTimeout(20000);
  await page.exposeFunction('__toastErro', (t) => toastsErro.push(`[${nome}] ${t}`) && console.log(`    [toast de erro após o passo ${passo}] [${nome}] ${t}`));
  await page.addInitScript(() => {
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
      if (n.nodeType === 1 && n.classList.contains('toast') && n.classList.contains('erro')) window.__toastErro(n.textContent);
    }))).observe(document, { childList: true, subtree: true });
  });
  paginas.push([nome, page]);
  return page;
}

async function foto(page, nome) {
  await page.waitForTimeout(400);
  const lixo = await page.evaluate(() => {
    const t = document.body.innerText;
    const nulo = [...document.querySelectorAll('#app, #app *')].some((el) => [...el.childNodes].some((n) => n.nodeType === 3 && /^(null|undefined)$/.test(n.textContent.trim())));
    return (t.includes('[object ') ? '[object …] ' : '') + (nulo ? 'texto null/undefined' : '');
  });
  if (lixo) erros.push(`[${nome}] texto indevido na tela: ${lixo}`);
  await page.screenshot({ path: path.join(SAIDA, 'fluxos-' + nome + '.png'), fullPage: false });
}

const toast = (page, trecho) => page.locator('.toast', { hasText: trecho }).first().waitFor({ timeout: 25000 });
const dialogo = (page) => page.locator('dialog[open]').last();

async function entrar(page, u) {
  await page.goto(BASE);
  await page.locator('.acesso-form input[name=email]').fill(u.email);
  await page.locator('.acesso-form input[name=senha]').fill(u.senha);
  await page.locator('.acesso-form button[type=submit]').click();
  await page.locator('.topnav').waitFor();
}

async function salvo(page) {
  await page.locator('.acoes-fluxo [role=status]', { hasText: /^Salvo/ }).waitFor({ timeout: 25000 });
}

/** Confirma a senha no diálogo de assinatura e envia. */
async function assinar(page, senha, botao) {
  const d = dialogo(page);
  await d.locator('input[name=senha]').fill(senha);
  await d.locator('button[type=submit]', { hasText: botao }).click();
}

async function baixar(page, acionar) {
  const [dl] = await Promise.all([page.waitForEvent('download'), acionar()]);
  const arq = path.join(os.tmpdir(), `e2e-${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(arq);
  const bytes = fs.readFileSync(arq);
  fs.unlinkSync(arq);
  return { nome: dl.suggestedFilename(), bytes };
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
/** PDFs reais (para a incorporação ao PDF do processo): dois com 2 páginas e 1 página girada em 90 graus. */
async function pdfReal(paginas, girar) {
  const doc = await PDFLIB.PDFDocument.create();
  const fonte = await doc.embedFont(PDFLIB.StandardFonts.Helvetica);
  for (let i = 1; i <= paginas; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`CONTEUDO-ORIGINAL pagina ${i} de ${paginas}`, { x: 60, y: 760, size: 16, font: fonte });
    p.drawText('RODAPE-ORIGINAL', { x: 60, y: 12, size: 10, font: fonte });
    if (girar) p.setRotation(PDFLIB.degrees(90));
  }
  return Buffer.from(await doc.save());
}
/**
 * PDFs fictícios no formato dos relatórios do SCPI e dos extratos do banco (para a montagem do balancete): o título na
 * 1ª folha, a UG e a conta fictícias, linhas de conteúdo até `ate` (fração da altura da última folha) e o rodapé.
 * Devolve { buffer, fim } (fim = y, a partir do alto, do fim do conteúdo da última folha, em pontos).
 */
async function pdfBalancete(o) {
  const doc = await PDFLIB.PDFDocument.create();
  doc.setTitle(o.titulo || 'relatorio');
  if (o.variar) doc.setSubject(o.variar); // muda os bytes sem mudar o texto (documento repetido)
  const fonte = await doc.embedFont(PDFLIB.StandardFonts.Helvetica);
  const negrito = await doc.embedFont(PDFLIB.StandardFonts.HelveticaBold);
  const [W, H] = o.paisagem ? [842, 595] : [595, 842];
  const n = o.folhas || 1;
  let fim = 0;
  for (let i = 1; i <= n; i++) {
    const p = doc.addPage([W, H]);
    let y = H - 40;
    const linha = (t, f, s) => { p.drawText(t, { x: 40, y, size: s || 9, font: f || fonte }); y -= (s || 9) + 5; };
    linha('FUNDO MUNICIPAL FICTICIO DE TESTE', negrito, 11);
    linha('CNPJ 00.000.000/0001-00   Exercício: 2026');
    if (i === 1) (o.cabecalho || []).forEach((t) => linha(t, negrito, 10));
    linha(`Página ${i}`);
    const ate = i === n ? (o.ate || 0.45) : 0.88;
    let k = 0;
    while (y > H * (1 - ate)) { linha(`${String(++k).padStart(3, '0')}  Lançamento fictício de teste ${i}.${k}   ${o.conta ? 'C/C ' + o.conta : ''}   1.234,${String(k).padStart(2, '0')}`); }
    // saldos no fim da última folha, como no SCPI: o valor, longe do rótulo, é desenhado antes dele, e o rótulo em
    // negrito sai sobreposto (o mesmo texto duas vezes); a leitura junta os pedaços pela altura na folha
    if (i === n) (o.saldos || []).forEach(([t, v, negr]) => {
      p.drawText(v, { x: W - 130, y, size: 9, font: fonte });
      p.drawText(t, { x: 40, y, size: 9, font: negr ? negrito : fonte });
      if (negr) p.drawText(t, { x: 40.3, y, size: 9, font: negrito });
      y -= 14;
    });
    if (i === n) fim = H - y;
    p.drawLine({ start: { x: 40, y: 30 }, end: { x: W - 40, y: 30 }, thickness: 0.5 });
    p.drawText(`Emitido em 05/01/2027 - ${o.titulo || ''}`, { x: 40, y: 18, size: 7, font: fonte });
  }
  return { buffer: Buffer.from(await doc.save()), fim, folhas: n, paisagem: !!o.paisagem };
}

/** PDF assinado com um certificado fictício (PAdES simplificado, pelo openssl), como a versão assinada no gov.br. */
function pdfAssinadoICP() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-pades-'));
  const q = (n) => path.join(dir, n);
  try {
    execFileSync('openssl', ['genrsa', '-out', q('chave.pem'), '2048'], { stdio: 'ignore' });
    execFileSync('openssl', ['req', '-new', '-x509', '-key', q('chave.pem'), '-out', q('cert.pem'), '-days', '30', '-subj', '/C=BR/O=ICP-Brasil/OU=Teste/CN=ASSINANTE DE TESTE:00000000000'], { stdio: 'ignore' });
    const corpo = 'BT /F1 18 Tf 72 720 Td (Balancete assinado no gov.br - teste) Tj ET';
    const TAM = 8192;
    const ph = '/ByteRange [0 0000000000 0000000000 0000000000]';
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] /SigFlags 3 >> >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 6 0 R >> >> /Annots [5 0 R] >>',
      `<< /Length ${corpo.length} >>\nstream\n${corpo}\nendstream`,
      '<< /Type /Annot /Subtype /Widget /FT /Sig /Rect [0 0 0 0] /T (Assinatura1) /P 3 0 R /V 7 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached ${ph} /Contents <${'0'.repeat(TAM * 2)}> /M (D:20261217120000-04'00') >>`,
    ];
    let out = '%PDF-1.7\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const i = out.indexOf('/Contents <') + '/Contents '.length;
    const j = out.indexOf('>', i) + 1;
    const br = `/ByteRange [0 ${String(i).padStart(10, '0')} ${String(j).padStart(10, '0')} ${String(out.length - j).padStart(10, '0')}]`;
    const buf = Buffer.from(out.replace(ph, br), 'latin1');
    fs.writeFileSync(q('dados.bin'), Buffer.concat([buf.subarray(0, i), buf.subarray(j)]));
    execFileSync('openssl', ['cms', '-sign', '-binary', '-in', q('dados.bin'), '-signer', q('cert.pem'), '-inkey', q('chave.pem'), '-outform', 'DER', '-out', q('sig.der'), '-md', 'sha256', '-nosmimecap'], { stdio: 'ignore' });
    buf.write(fs.readFileSync(q('sig.der')).toString('hex').padEnd(TAM * 2, '0'), i + 1, 'latin1');
    return buf;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let PDF = Buffer.from('%PDF-1.4\n% relatório de retenções de teste (SCPI)\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n' + 'linha de dados '.repeat(400));


// ---------- Auxiliares das comunicações ----------

/** Monta, no navegador, um modelo .docx de papel timbrado fictício (imagens, cabeçalho, rodapé e campos de página). */
async function docxTimbrado(page) {
  const b64 = await page.evaluate(async () => {
    const D = window.docx;
    const png = async (w, h, cor) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = cor; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = '28px sans-serif'; g.fillText('TESTE', 20, h / 2 + 10);
      return new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
    };
    const logo = await png(389, 145, '#1F5C9E'), faixa = await png(1000, 120, '#9bb8d8');
    const doc = new D.Document({ sections: [{
      headers: { default: new D.Header({ children: [
        new D.Paragraph({ alignment: 'center', children: [new D.ImageRun({ type: 'png', data: logo, transformation: { width: 150, height: 56 } })] }),
        new D.Paragraph({ alignment: 'center', children: [new D.TextRun({ text: 'SECRETARIA MUNICIPAL DE TESTE', bold: true, color: '1A3A5C' })] }),
        new D.Paragraph({ alignment: 'center', children: [new D.TextRun({ text: 'Superintendência de Testes', color: '1F5C9E' })] }),
      ] }) },
      footers: { default: new D.Footer({ children: [
        new D.Paragraph({ children: [new D.ImageRun({ type: 'png', data: faixa, transformation: { width: 794, height: 95 }, floating: {
          horizontalPosition: { relative: D.HorizontalPositionRelativeFrom.PAGE, offset: 0 }, verticalPosition: { relative: D.VerticalPositionRelativeFrom.PAGE, align: D.VerticalPositionAlign.BOTTOM }, behindDocument: true } })] }),
        new D.Paragraph({ alignment: 'center', children: [new D.TextRun({ text: 'Setor de Testes', bold: true }), new D.TextRun({ text: '     |     Página ' }), new D.TextRun({ children: [D.PageNumber.CURRENT] }), new D.TextRun({ text: ' de ' }), new D.TextRun({ children: [D.PageNumber.TOTAL_PAGES] })] }),
        new D.Paragraph({ alignment: 'center', children: [new D.TextRun({ text: 'Rua Exemplo, 1 — Centro — Cidade/UF' })] }),
      ] }) },
      children: [new D.Paragraph({ children: [new D.TextRun('Corpo do modelo: deve ser ignorado na importação (NOME-NO-CORPO).')] })],
    }] });
    const blob = await D.Packer.toBlob(doc);
    const u = new Uint8Array(await blob.arrayBuffer()); let s = '';
    for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
    return btoa(s);
  });
  return Buffer.from(b64, 'base64');
}

/** Campo do formulário da comunicação pelo rótulo (texto ou expressão regular). */
const campoDoc = (page, rotulo, n = 0) => page.locator('.proc-grid label.field', { hasText: rotulo }).nth(n).locator('input:not([type=checkbox]), textarea, select').first();
/** Lista suspensa que também aceita texto (o valor fica no campo de texto, visível só em “Outro (escrever)…”). */
const listaDoc = (page, rotulo) => { const el = page.locator(`.lista-texto[aria-label="${rotulo}"]`); return { el, sel: el.locator('select'), txt: el.locator('input[type=text]') }; };
async function escreverNaLista(page, rotulo, valor) {
  const l = listaDoc(page, rotulo);
  await l.sel.selectOption({ label: 'Outro (escrever)…' });
  await l.txt.fill(valor);
}

async function pdfTexto(bytes, nome) {
  const arq = path.join(SAIDA, nome);
  fs.writeFileSync(arq, bytes);
  try { return execFileSync('pdftotext', ['-layout', arq, '-'], { encoding: 'utf8' }); } catch (e) { return ''; }
}
/** Palavras da folha `pg` fora das margens laterais (56,7 pt), pelas caixas do pdftotext -bbox; null sem o pdftotext. */
function pdfForaDaMargem(arq, pg, margem = 56.7) {
  let html;
  try { html = execFileSync('pdftotext', ['-bbox', '-f', String(pg), '-l', String(pg), arq, '-'], { encoding: 'utf8' }); } catch (e) { return null; }
  const larg = +(/<page width="([\d.]+)"/.exec(html) || [])[1];
  const palavras = [...html.matchAll(/<word xMin="([\d.]+)" yMin="[\d.]+" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)<\/word>/g)].map((m) => ({ x0: +m[1], x1: +m[2], t: m[3] }));
  const fora = palavras.filter((w) => w.x0 < margem - 1 || w.x1 > larg - margem + 1).map((w) => `${w.t} (${Math.round(w.x0)}–${Math.round(w.x1)})`);
  const carimbo = palavras.find((w) => w.t === 'Carimbo');
  return { palavras: palavras.length, largura: larg, fora, carimbo: carimbo ? Math.round(carimbo.x1) : null };
}
function docxPartes(bytes, nome) {
  const arq = path.join(SAIDA, nome);
  fs.writeFileSync(arq, bytes);
  const lerParte = (parte) => { try { return execFileSync('unzip', ['-p', arq, parte], { encoding: 'utf8' }); } catch (e) { return ''; } };
  return { documento: lerParte('word/document.xml'), cabecalho: lerParte('word/header1.xml'), rodape: lerParte('word/footer1.xml') };
}

const temComando = (c) => { try { execFileSync('sh', ['-c', `command -v ${c}`], { stdio: 'ignore' }); return true; } catch (e) { return false; } };
/** Confere cada assinatura de um PDF fora do navegador (openssl cms com a AC de teste do Assinador simulado). */
function conferirAssinaturasPdf(bytes, caCrt) {
  const s = Buffer.from(bytes).toString('latin1');
  const brs = [...s.matchAll(/\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g)].map((m) => m.slice(1).map(Number));
  if (!temComando('openssl')) return { brs, openssl: null };
  const okk = brs.map(([a, b, c, d]) => {
    const der = Simulado.derDoContents(s.slice(b + 1, c - 1));
    const dados = Buffer.concat([Buffer.from(bytes.subarray(a, a + b)), Buffer.from(bytes.subarray(c, c + d))]);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'icp-e2e-'));
    try {
      fs.writeFileSync(path.join(tmp, 'sig.der'), der);
      fs.writeFileSync(path.join(tmp, 'dados.bin'), dados);
      execFileSync('openssl', ['cms', '-verify', '-inform', 'DER', '-in', path.join(tmp, 'sig.der'), '-content', path.join(tmp, 'dados.bin'), '-binary', '-CAfile', caCrt, '-purpose', 'any', '-out', '/dev/null'], { stdio: 'ignore' });
      return true;
    } catch (e) { return false; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  return { brs, openssl: okk };
}
/**
 * Lê os QR codes desenhados num PDF, no lugar de cada carimbo (posições { p, x, y, w, h }, origem no alto). Usa um Python
 * com opencv e pymupdf (variável LEITOR_QR); sem ele devolve null.
 */
function lerQRs(arq, lugares) {
  if (!process.env.LEITOR_QR) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-e2e-'));
  try {
    fs.writeFileSync(path.join(tmp, 'l.json'), JSON.stringify(lugares));
    fs.writeFileSync(path.join(tmp, 'ler.py'), LEITOR_QR_SCRIPT);
    return JSON.parse(execFileSync(process.env.LEITOR_QR, ['-I', path.join(tmp, 'ler.py'), arq, path.join(tmp, 'l.json')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n').pop());
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const LEITOR_QR_SCRIPT = `
import sys, json
import fitz, cv2, numpy as np
d = fitz.open(sys.argv[1]); det = cv2.QRCodeDetector(); saida = []
for q in json.load(open(sys.argv[2])):
    t = ''
    for dpi in (300, 200, 400):
        k = dpi / 72
        pm = d[q['p']].get_pixmap(dpi=dpi, annots=True)
        im = np.frombuffer(pm.samples, np.uint8).reshape(pm.h, pm.w, pm.n)[:, :, :3]
        c = im[int(q['y'] * k):int((q['y'] + q['h']) * k), int(q['x'] * k):int((q['x'] + q['w']) * k)]
        t = det.detectAndDecode(cv2.copyMakeBorder(c.copy(), 20, 20, 20, 20, cv2.BORDER_CONSTANT, value=(255, 255, 255)))[0]
        if t: break
    saida.append(t)
print(json.dumps(saida))
`;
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

// ---------- Auxiliares do roteiro ----------

const ANO = new Date().getFullYear();
const ID = `${ANO}-1`; // processo de retenções
const ID2 = `${ANO}-2`; // processo geral

/** Id do documento de uma coleção pelo campo nome (lê pelo administrador dos emuladores). */
async function idPorNome(colecao, nome) {
  const r = await rest('GET', `/${colecao}`);
  const d = (r.documents || []).find((x) => leitura(x.fields.nome) === nome);
  return d ? d.name.split('/').pop() : null;
}

/** Abre um menu suspenso da barra do processo e escolhe um item. */
async function menu(page, rotulo, item) {
  await page.locator('.barra-processo .menu-susp > button', { hasText: rotulo }).click();
  const lista = page.locator('.menu-susp-lista:not([hidden])');
  const exato = lista.getByRole('menuitem', { name: item, exact: true });
  await ((await exato.count()) === 1 ? exato : lista.locator('button', { hasText: item })).click();
}

const barra = (page, texto) => page.locator('.barra-processo > button', { hasText: new RegExp('^' + texto + '$') });

/** Troca o destinatário do diálogo de envio/encaminhamento por um setor ou pessoa, digitando no seletor. */
async function escolherDestino(page, busca, nomeNaLista) {
  const d = dialogo(page);
  const sel = d.locator('.sel-destinos').first();
  for (const x of await sel.locator('.chip-x').all()) await x.click();
  await sel.locator('.sel-busca').fill(busca);
  await sel.locator('.sug-item', { hasText: nomeNaLista }).first().click();
}

const fluxo = (id) => ler('/fluxos/' + id);
const aguardarSeq = (id, seq) => esperar(async () => { const f = await fluxo(id); return f.seq === seq && f; });

(async () => {
  fs.mkdirSync(SAIDA, { recursive: true });
  PDF = await pdfReal(1); // PDF de verdade nos anexos (o PDF completo do processo os incorpora)
  await new Promise((r) => servidor.listen(PORTA, '127.0.0.1', r));

  // Semente: contadores, gerentes, UGs e os setores dos GAFs (o setor Contabilidade é cadastrado pela tela)
  for (const u of [ANA, CARLA, BRUNO, DIEGO]) await criarConta(u);
  await gravar('/sistema/publico', { instalado: true, entidade: 'Prefeitura Municipal de Cidade Exemplo' });
  await gravar('/ugs/ugFMS', { nome: 'Fundo Municipal de Saúde', sigla: 'FMS', ativo: true, tipoEntidade: 'fundo', gerentes: [BRUNO.uid], gerentesNomes: [{ uid: BRUNO.uid, nome: BRUNO.nome }], contadorUid: ANA.uid, contadorNome: ANA.nome });
  await gravar('/ugs/ugFME', { nome: 'Fundo Municipal de Educação', sigla: 'FME', ativo: true, tipoEntidade: 'fundo', gerentes: [DIEGO.uid], gerentesNomes: [{ uid: DIEGO.uid, nome: DIEGO.nome }], contadorUid: ANA.uid, contadorNome: ANA.nome });
  await gravar('/setores/gafsaude', { nome: 'GAF – Saúde', abrev: 'GAF-S', ativo: true, superior: '', membros: [{ uid: BRUNO.uid, nome: BRUNO.nome, cargo: 'Gerente de GAF' }], membrosUids: [BRUNO.uid] });
  await gravar('/setores/gafeduc', { nome: 'GAF – Educação', abrev: 'GAF-E', ativo: true, superior: '', membros: [{ uid: DIEGO.uid, nome: DIEGO.nome, cargo: 'Gerente de GAF' }], membrosUids: [DIEGO.uid] });

  const browser = await chromium.launch();

  // ===== 1. Contador: setor Contabilidade e assuntos =====
  console.log('Contador: cadastra o setor e os assuntos');
  const ana = await novaPagina(browser, 'ana');
  await entrar(ana, ANA);
  afirmar((await ana.locator('.topnav a', { hasText: /^(Setores|Assuntos)$/ }).count()) === 2, 'menu do contador traz “Setores” e “Assuntos”');
  await ana.click('.topnav a:has-text("Setores")');
  await ana.locator('.notice.warn', { hasText: 'Carla Contadora' }).waitFor();
  ok('a tela de setores avisa quais usuários ativos ainda não pertencem a nenhum setor');
  await ana.click('button:has-text("+ Novo setor")');
  let d = dialogo(ana);
  await d.locator('input[name=nome]').fill('Contabilidade');
  await d.locator('input[name=abrev]').fill('CONT');
  await d.locator('select[aria-label="Pessoa a adicionar"]').selectOption(ANA.uid);
  await d.locator('button:has-text("Adicionar ao setor")').click();
  await d.locator('button[type=submit]').click();
  await d.locator('.dlg-erro', { hasText: 'cargo' }).waitFor();
  ok('membro de setor sem cargo é recusado');
  await d.locator('input[aria-label="Cargo de Ana Contadora"]').fill('Contadora');
  await d.locator('button[type=submit]').click();
  await toast(ana, 'Setor cadastrado');
  const CONT = await esperar(() => idPorNome('setores', 'Contabilidade'));
  afirmar(CONT && (await ler('/setores/' + CONT)).membrosUids.join() === ANA.uid, 'setor Contabilidade cadastrado com a contadora e o cargo');
  await foto(ana, '01-setores');

  await ana.click('.topnav a:has-text("Assuntos")');
  await ana.click('button:has-text("Instalar modelo")');
  await toast(ana, 'Modelo instalado');
  const reinf = await esperar(async () => { try { return await ler('/assuntos/retencoes-reinf'); } catch (e) { return null; } });
  afirmar(reinf.layout === 'retencoes_reinf' && reinf.roteiro.length === 1 && reinf.roteiro[0].destino.tipo === 'ug_contador' && reinf.roteiro[0].arquivar === true, 'modelo das retenções instalado com o roteiro padrão (contador da UG, arquivar ao final)');
  await ana.locator('tr', { hasText: 'Retenções do mês' }).locator('button', { hasText: 'Editar' }).click();
  d = dialogo(ana);
  afirmar((await d.locator('.passo-ed').count()) === 1, 'o editor de assunto mostra a etapa do roteiro instalado');
  await d.locator('button', { hasText: 'Cancelar' }).click();

  // assunto geral, criado pela tela: duas etapas e um campo obrigatório
  await ana.click('button:has-text("+ Novo assunto")');
  d = dialogo(ana);
  await d.locator('input[name=nome]').fill('Solicitação de material');
  await d.locator('input[name=tipo]').fill('Administrativo');
  await d.locator('button:has-text("+ Adicionar etapa")').click();
  await d.locator('button:has-text("+ Adicionar etapa")').click();
  const passos = d.locator('.passo-ed');
  await passos.nth(0).locator('input[aria-label^="Descrição"]').fill('Analisar o pedido e atender');
  await passos.nth(0).locator('select[aria-label="Destino da etapa"]').selectOption('setor');
  await passos.nth(0).locator('select[aria-label="Setor"]').selectOption(CONT);
  await passos.nth(0).locator('select[aria-label="Prazo da etapa"]').selectOption('uteis');
  await passos.nth(0).locator('input.curto').fill('3');
  await passos.nth(1).locator('input[aria-label^="Descrição"]').fill('Arquivar após o atendimento');
  await passos.nth(1).locator('label.check', { hasText: 'Etapa final' }).locator('input[type=checkbox]').check();
  await d.locator('button:has-text("+ Adicionar campo")').click();
  await d.locator('.campo-ed input[aria-label^="Rótulo"]').fill('Quantidade');
  await d.locator('.campo-ed select[aria-label="Tipo do campo"]').selectOption('numero');
  await d.locator('.campo-ed input[type=checkbox]').check();
  await d.locator('button[type=submit]').click();
  await toast(ana, 'Assunto cadastrado');
  const GERAL = await esperar(() => idPorNome('assuntos', 'Solicitação de material'));
  const ag = await ler('/assuntos/' + GERAL);
  afirmar(ag.layout === 'geral' && ag.roteiro.length === 2 && ag.roteiro[0].destino.id === CONT && ag.roteiro[0].prazo.tipo === 'uteis' && ag.roteiro[1].arquivar === true && ag.campos.length === 1 && ag.campos[0].obrigatorio === true, 'assunto geral criado pela tela, com roteiro de duas etapas e campo obrigatório');
  await foto(ana, '02-assuntos');

  // ===== 2. Gerente de GAF: abre, preenche e envia =====
  console.log('Gerente de GAF: abre o processo de retenções e o envia');
  const bruno = await novaPagina(browser, 'bruno');
  await entrar(bruno, BRUNO);
  afirmar((await bruno.locator('.topnav a', { hasText: /^(Setores|Assuntos)$/ }).count()) === 0, 'gerente não vê as telas de Setores e Assuntos');
  await bruno.click('.topnav a:has-text("Fluxos")');
  await bruno.locator('.empty-state', { hasText: 'caixa de entrada está vazia' }).waitFor();
  await foto(bruno, '03-caixa-vazia');

  await esperar(async () => { try { return (await ler('/assuntos/comunicacoes')).layout === 'comunicacao'; } catch (e) { return false; } });
  await bruno.reload();
  await bruno.locator('.empty-state', { hasText: 'caixa de entrada está vazia' }).waitFor();
  await bruno.click('button:has-text("+ Novo processo")');
  d = dialogo(bruno);
  afirmar((await d.locator('select[name=assunto] option').count()) === 3 && (await d.locator('select[name=assunto] option', { hasText: 'Processo geral (documentos e despachos)' }).count()) === 1 && (await d.locator('select[name=assunto] option', { hasText: 'Comunicações' }).count()) === 0, 'o gerente pode abrir os três assuntos de processo, inclusive o “Processo geral” que o sistema instala sozinho; CI e ofício ficam no botão “Nova comunicação”');
  await d.locator('select[name=assunto]').selectOption({ label: 'Retenções do mês – EFD-Reinf' });
  afirmar(!(await d.locator('input[name=titulo]').isVisible()) && (await d.locator('input[name=competencia]').isVisible()), 'ao escolher as retenções, o diálogo esconde o campo “Título” e mostra a competência');
  afirmar((await d.locator('select[name=ug] option').count()) === 2 && (await d.locator('select[name=ug]').inputValue()) === 'ugFMS'
    && (await d.locator('select[name=ug] optgroup[label^="Minhas UGs"] option').allTextContents()).join() === 'FMS – Fundo Municipal de Saúde', 'o gerente vê todas as UGs ativas, com as suas primeiro (já escolhida)');
  afirmar((await d.locator('select[name=setor]').inputValue()) === 'gafsaude', 'o processo é aberto, por padrão, em nome do setor do gerente');
  await d.locator('input[name=competencia]').fill(COMP);
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Retenções 11/2026 – FMS' }).waitFor();
  let f = await fluxo(ID);
  afirmar(f.numero === 1 && f.ano === ANO && f.status === 'rascunho' && f.seq === 0 && f.etapa === 0 && f.prazo === '2026-12-10' && f.acesso.join() === BRUNO.uid && f.competencia === COMP, 'processo nº 1 aberto como rascunho, com o prazo do GAF (dia 10 do mês seguinte)');
  afirmar((await bruno.locator('.num-proc-cab', { hasText: `${ID.replace('-', '/')}`.replace(/^(\d+)\/(\d+)$/, '$2/$1') }).count()) === 1, 'o número do processo aparece no cabeçalho (número/ano)');

  // tentativa de enviar incompleto
  await barra(bruno, 'Enviar').click();
  await dialogo(bruno).locator('li', { hasText: 'número da comunicação interna' }).waitFor();
  afirmar((await dialogo(bruno).locator('li', { hasText: 'Anexe o relatório' }).count()) === 1, 'envio incompleto é recusado listando o que falta');
  await foto(bruno, '04-pendencias');
  await dialogo(bruno).locator('button', { hasText: 'Fechar' }).click();

  // preenchimento
  await bruno.locator('label.field', { hasText: 'Nº da CI' }).locator('input').fill('045/2026');
  afirmar((await bruno.locator('table.resumo-tab').count()) === 0 && (await bruno.locator('.proc-grid label.check input[type=checkbox]').count()) === 2, 'a CI das retenções não traz tabela de resumo por tributo: só texto, observações e duas declarações (o relatório do SCPI anexo comprova)');
  for (const c of await bruno.locator('.proc-grid label.check input[type=checkbox]').all()) await c.check();
  await salvo(bruno);
  f = await fluxo(ID);
  const dados1 = JSON.parse(f.dadosJSON);
  afirmar(dados1.ci.numero === '045/2026' && dados1.versao === 2 && !dados1.resumo.linhas && dados1.declaracoes.notasLiquidadas === true, 'rascunho salvo automaticamente no servidor');

  // anexo (o hash é calculado no navegador)
  const cartaoAnexos = bruno.locator('section.card:has(h2:text-is("Anexos"))');
  await cartaoAnexos.locator('input[type=file]').first().setInputFiles({ name: 'retencoes-11-2026.pdf', mimeType: 'application/pdf', buffer: PDF });
  await bruno.locator('.lista-anexos li', { hasText: 'retencoes-11-2026.pdf' }).waitFor();
  await bruno.locator('.lista-anexos .selo', { hasText: 'Aguardando selo' }).waitFor();
  await bruno.locator('.verificacao .n-ok', { hasText: 'Tudo preenchido' }).waitFor();
  const arqs = await esperar(async () => { const r = await rest('GET', `/fluxos/${ID}/arquivos`); return r.documents && r.documents.length ? r : null; });
  const a1 = Object.fromEntries(Object.entries(arqs.documents[0].fields).map(([k, v]) => [k, leitura(v)]));
  afirmar(a1.sha256 === sha(PDF) && a1.tamanho === PDF.length && a1.tramite === null, 'anexo gravado em partes com o SHA-256 calculado no navegador, ainda sem selo');
  await foto(bruno, '05-rascunho-pronto');

  // envio assinado: o roteiro sugere o contador da UG, mas o gerente escolhe o setor
  const enviar = async () => {
    await barra(bruno, 'Enviar').click();
    const dl = dialogo(bruno);
    await dl.locator('.sug-roteiro', { hasText: 'Ana Contadora' }).waitFor();
    return dl;
  };
  d = await enviar();
  afirmar((await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: 'Ana Contadora' }).count()) === 1 && (await d.locator('input[name=prazo]').inputValue()) === '2026-12-15', 'o roteiro sugere o contador da UG e o prazo da EFD-Reinf (dia 15)');
  await foto(bruno, '06-dialogo-envio');
  await escolherDestino(bruno, 'Contab', 'Contabilidade');
  afirmar((await d.locator('.sel-destinos').first().locator('.chip-dest.setor', { hasText: 'Contabilidade' }).count()) === 1, 'a sugestão não obriga: o gerente escolhe livremente o setor de destino');
  await d.locator('textarea[name=texto]').fill('Segue o relatório do SCPI de novembro.');
  await d.locator('input[name=senha]').fill('senha-errada');
  await d.locator('button[type=submit]', { hasText: 'Assinar e enviar' }).click();
  await d.locator('.dlg-erro', { hasText: 'Senha incorreta' }).waitFor();
  ok('assinatura com senha errada é recusada e o diálogo permanece aberto');
  await assinar(bruno, BRUNO.senha, 'Assinar e enviar');
  await toast(bruno, 'Processo enviado');
  f = await aguardarSeq(ID, 1);
  let t1 = await ler(`/fluxos/${ID}/tramites/t-1`);
  afirmar(f.status === 'tramitando' && f.etapa === 1 && f.emCaixaDe.join() === ANA.uid && f.comSetores.join() === CONT && f.comUids.length === 0 && f.prazo === '2026-12-15' && f.naoLidoPor.join() === ANA.uid && f.acesso.includes(ANA.uid) && f.participouSetores.join() === 'gafsaude', 'processo enviado à caixa do setor Contabilidade (pessoas expandidas, não lido, prazo e etapa)');
  afirmar(t1.tipo === 'envio' && t1.deSetor === 'gafsaude' && t1.cargo === 'Gerente de GAF' && t1.para[0].tipo === 'setor' && t1.para[0].id === CONT && t1.dadosHash === sha(t1.dadosJSON) && t1.hashAnterior === (await ler(`/fluxos/${ID}/tramites/t-0`)).hash && f.ultimoHash === t1.hash, 'trâmite 1 selado: remetente, cargo, setor, destino, hash da CI e ligação ao selo anterior');
  afirmar(leitura(Object.values((await rest('GET', `/fluxos/${ID}/arquivos`)).documents)[0].fields.tramite) === 1, 'anexo selado pelo trâmite 1');

  // cancelar o envio e enviar de novo
  await menu(bruno, 'Mais', 'Cancelar o último trâmite');
  await bruno.locator('dialog[open] p', { hasText: 'volta a ser rascunho' }).waitFor();
  await assinar(bruno, BRUNO.senha, 'Assinar e cancelar');
  await toast(bruno, 'Trâmite cancelado');
  f = await aguardarSeq(ID, 2);
  afirmar(f.status === 'rascunho' && f.acesso.join() === BRUNO.uid && f.etapa === 0 && f.prazo === '2026-12-10' && f.emCaixaDe.join() === BRUNO.uid, 'cancelar o envio volta o processo a rascunho, tira o acesso do destinatário e restaura etapa e prazo');
  await bruno.locator('.notice.warn', { hasText: 'voltou a ser rascunho' }).waitFor();
  d = await enviar();
  await escolherDestino(bruno, 'Contab', 'Contabilidade');
  await assinar(bruno, BRUNO.senha, 'Assinar e enviar');
  await toast(bruno, 'Processo enviado');
  f = await aguardarSeq(ID, 3);
  afirmar(f.status === 'tramitando' && f.comSetores.join() === CONT && f.emCaixaDe.join() === ANA.uid, 'novo envio depois do cancelamento (trâmite 3)');

  // ===== 3. Outro gerente: sem acesso =====
  console.log('Outro gerente: sem acesso');
  const diego = await novaPagina(browser, 'diego');
  await entrar(diego, DIEGO);
  await diego.goto(BASE + '#/fluxos/' + ID);
  await diego.locator('.notice', { hasText: 'não encontrado ou sem permissão' }).waitFor();
  ok('gerente de outra UG não abre o processo');
  await diego.goto(BASE + '#/fluxos');
  await diego.locator('.empty-state').waitFor();

  // ===== 4. Contador: caixa do setor e novo membro =====
  console.log('Contador: caixa do setor e sincronia de membros');
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'CONT' }).waitFor();
  await ana.locator('.pasta.ativa', { hasText: 'Caixa de Entrada' }).waitFor();
  await ana.locator('.empty-state', { hasText: 'caixa de entrada está vazia' }).waitFor();
  ok('o que chegou pelo setor não aparece na caixa pessoal');
  await ana.locator('.caixa-aba', { hasText: 'CONT' }).click();
  await ana.locator('tr.linha-fluxo.nao-lido', { hasText: 'FMS' }).waitFor();
  afirmar((await ana.locator('.caixa-aba.ativa .badge').textContent()).trim() === '1', 'o processo chega à caixa do setor como não lido (badge 1)');
  await foto(ana, '07-caixa-do-setor');

  // a contadora inclui a Carla no setor: ela passa a ter o processo que está na caixa
  await ana.click('.topnav a:has-text("Setores")');
  await ana.locator('tr', { hasText: 'Contabilidade' }).locator('button', { hasText: 'Editar' }).click();
  d = dialogo(ana);
  await d.locator('select[aria-label="Pessoa a adicionar"]').selectOption(CARLA.uid);
  await d.locator('button:has-text("Adicionar ao setor")').click();
  await d.locator('input[aria-label="Cargo de Carla Contadora"]').fill('Contadora');
  await d.locator('button[type=submit]').click();
  await toast(ana, '1 processo(s) em tramitação');
  f = await esperar(async () => { const x = await fluxo(ID); return x.emCaixaDe.includes(CARLA.uid) && x; });
  afirmar(f.acesso.includes(CARLA.uid) && f.naoLidoPor.includes(CARLA.uid) && f.emCaixaDe.length === 2, 'novo membro do setor passa a ter o processo (acesso, caixa e aviso de não lido)');

  const carla = await novaPagina(browser, 'carla');
  await entrar(carla, CARLA);
  await carla.click('.topnav a:has-text("Fluxos")');
  await carla.locator('.caixa-aba', { hasText: 'CONT' }).click();
  const linhaCarla = carla.locator('tr.linha-fluxo.nao-lido', { hasText: 'FMS' });
  await linhaCarla.waitFor();
  await linhaCarla.locator('a').click();
  await carla.locator('.doc-ci').waitFor();
  await toast(carla, 'Recebimento registrado na tramitação em nome do setor Contabilidade');
  f = await aguardarSeq(ID, 4);
  const t4r = await ler(`/fluxos/${ID}/tramites/t-4`);
  const ex4 = JSON.parse(t4r.extraJSON);
  afirmar(t4r.tipo === 'recebimento' && t4r.uid === CARLA.uid && t4r.deSetor === CONT && t4r.cargo === 'Contadora' && t4r.confirmacao === 'sessao' && ex4.recebe.tipo === 'setor' && ex4.recebe.id === CONT && ex4.de === 3
    && t4r.hashAnterior === (await ler(`/fluxos/${ID}/tramites/t-3`)).hash && f.ultimoHash === t4r.hash && f.emCaixaDe.length === 2 && !f.participou.includes(CARLA.uid),
  'ao abrir, o membro do setor registra o recebimento em nome do setor: trâmite 4 selado na sequência, sem senha e sem mudar com quem está o processo');
  await bruno.locator('.dd-recebimento .receb-ok', { hasText: 'Setor Contabilidade: recebido por Carla Contadora' }).waitFor();
  afirmar((await bruno.locator('.menu-susp-lista button', { hasText: 'Cancelar o último trâmite' }).count()) === 0, 'o remetente vê quem recebeu e quando; depois do recebimento o envio não pode mais ser cancelado');
  await foto(bruno, '08b-recebimento-visto-pelo-remetente');
  afirmar(!(await fluxo(ID)).naoLidoPor.includes(CARLA.uid) || !!(await esperar(async () => !(await fluxo(ID)).naoLidoPor.includes(CARLA.uid))), 'abrir o processo o marca como lido só para quem abriu');
  afirmar((await fluxo(ID)).naoLidoPor.includes(ANA.uid), 'o aviso de não lido de outro membro do setor continua');
  afirmar((await carla.locator('.barra-processo > button:text-is("Encaminhar")').count()) === 1 && (await barra(carla, 'Enviar').count()) === 0, 'o membro do setor vê as ações de quem está com o processo, e não o “Enviar” do autor');
  await foto(carla, '08-processo-membro-do-setor');

  // conferir anexo: baixa e compara o hash
  const baixado = await baixar(carla, () => carla.locator('.lista-anexos button', { hasText: 'Baixar' }).first().click());
  afirmar(baixado.nome === 'retencoes-11-2026.pdf' && sha(baixado.bytes) === sha(PDF), 'anexo baixado do servidor é idêntico ao enviado (hash confere)');
  const cartaoC = carla.locator('section.card:has(h2:text-is("Anexos"))');
  await cartaoC.locator('input[type=file]').nth(1).setInputFiles({ name: 'adulterado.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([PDF, Buffer.from('x')]) });
  await dialogo(carla).locator('.notice.warn', { hasText: 'NÃO corresponde' }).waitFor();
  await dialogo(carla).locator('button', { hasText: 'Fechar' }).click();
  ok('conferência de arquivo do computador acusa o arquivo alterado');

  // responder ao remetente
  await menu(carla, 'Responder', 'Responder');
  d = dialogo(carla);
  afirmar((await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: 'Bruno Gerente' }).count()) === 1, 'responder já escolhe o remetente como destinatário');
  await d.locator('textarea[name=texto]').fill('Informar na observação a nota fiscal 123, de obra.');
  await assinar(carla, CARLA.senha, 'Assinar e responder');
  await toast(carla, 'Resposta registrada');
  // o gerente está com a página do processo aberta: a resposta chega e o recebimento é registrado em nome dele
  f = await aguardarSeq(ID, 6);
  const t4 = await ler(`/fluxos/${ID}/tramites/t-5`);
  afirmar(f.emCaixaDe.join() === BRUNO.uid && f.comUids.join() === BRUNO.uid && f.comSetores.length === 0 && f.etapa === 0 && t4.tipo === 'resposta' && t4.deSetor === CONT && t4.cargo === 'Contadora' && f.participouSetores.includes(CONT), 'resposta devolve o processo à caixa do remetente, em nome do setor e com o cargo (trâmite 5)');
  const t6r = await ler(`/fluxos/${ID}/tramites/t-6`);
  afirmar(t6r.tipo === 'recebimento' && t6r.uid === BRUNO.uid && t6r.deSetor === '' && JSON.parse(t6r.extraJSON).recebe.id === BRUNO.uid && !f.naoLidoPor.includes(BRUNO.uid), 'o destinatário pessoal registra o recebimento em nome próprio (trâmite 6)');
  await foto(carla, '09-respondido');

  // ===== 5. Gerente: corrige e reencaminha =====
  console.log('Gerente: corrige e reencaminha');
  await bruno.locator('.notice', { hasText: 'Aguarde' }).count();
  await bruno.locator('.proc-grid label.field', { hasText: 'Observações' }).locator('textarea').waitFor();
  await bruno.locator('.proc-grid label.field', { hasText: 'Observações' }).locator('textarea').fill('Nota fiscal 123 (obra) incluída no total.');
  await salvo(bruno);
  await foto(bruno, '10-gerente-corrige');
  await barra(bruno, 'Encaminhar').click();
  d = dialogo(bruno);
  await d.locator('.sug-roteiro', { hasText: 'Ana Contadora' }).waitFor();
  await d.locator('textarea[name=texto]').fill('Corrigido: nota fiscal 123 incluída.');
  await assinar(bruno, BRUNO.senha, 'Assinar e encaminhar');
  await toast(bruno, 'Processo encaminhado');
  f = await aguardarSeq(ID, 7);
  const t5 = await ler(`/fluxos/${ID}/tramites/t-7`);
  afirmar(f.emCaixaDe.join() === ANA.uid && f.comUids.join() === ANA.uid && f.etapa === 1 && t5.tipo === 'encaminhamento' && JSON.parse(t5.dadosJSON).resumo.obs.includes('Nota fiscal 123') && t5.dadosHash === sha(t5.dadosJSON), 'o encaminhamento do autor sela a CI corrigida (trâmite 7)');
  afirmar(f.mov && f.mov.tipo === 'chegada' && f.mov.seq === 7 && f.mov.uid === BRUNO.uid, 'o encaminhamento grava a chegada do processo (a triagem das pastas é refeita)');
  await bruno.locator('.barra-processo .ajuda-acoes').click();
  await dialogo(bruno).locator('td', { hasText: 'Só quem está com o processo' }).first().waitFor();
  ok('“Por que não vejo uma ação?” explica por que o gerente já não pode encaminhar');
  await foto(bruno, '11-por-que-nao-vejo');
  await dialogo(bruno).locator('button', { hasText: 'Fechar' }).click();

  // ===== 6. Contador: pausa, interessado, transmissão e arquivamento =====
  console.log('Contador: pausa, interessado, transmissão e arquivamento');
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.pasta.ativa', { hasText: 'Caixa de Entrada' }).waitFor();
  const linhaAna = ana.locator('tr.linha-fluxo.nao-lido', { hasText: 'FMS' });
  await linhaAna.waitFor();
  afirmar((await ana.locator('.caixa-aba.ativa .badge').textContent()).trim() === '1', 'o processo reencaminhado chega à caixa pessoal da contadora (badge 1)');
  await foto(ana, '12-caixa-pessoal');
  await linhaAna.locator('a').click();
  await ana.locator('.doc-ci').waitFor();
  // a pausa é pedida logo ao abrir: o recebimento registrado nesse meio-tempo não atrapalha a ação

  await barra(ana, 'Pausar').click();
  await dialogo(ana).locator('textarea[name=texto]').fill('Aguardando a nota fiscal 124.');
  await assinar(ana, ANA.senha, 'Assinar e pausar');
  await toast(ana, 'Processo pausado');
  f = await aguardarSeq(ID, 9);
  afirmar((await ler(`/fluxos/${ID}/tramites/t-8`)).tipo === 'recebimento' && (await ler(`/fluxos/${ID}/tramites/t-9`)).tipo === 'pausa', 'a contadora registra o recebimento ao abrir (trâmite 8) e a pausa vem em seguida (trâmite 9)');
  await ana.locator('.selo.fx-pausado').waitFor();
  await bruno.locator('.notice.warn', { hasText: 'Processo pausado' }).waitFor();
  ok('o processo pausado aparece para todos e nada tramita enquanto isso');
  afirmar((await barra(ana, 'Encaminhar').count()) === 0 && (await barra(ana, 'Retomar').count()) === 1, 'com o processo pausado só resta retomá-lo');
  await barra(ana, 'Retomar').click();
  await assinar(ana, ANA.senha, 'Assinar e retomar');
  await toast(ana, 'Processo retomado');
  await ana.locator('.selo.fx-tramitando').waitFor();

  await menu(ana, 'Mais', 'Adicionar interessado');
  d = dialogo(ana);
  await d.locator('.sel-busca').fill('Diego');
  await d.locator('.sug-item', { hasText: 'Diego Gerente' }).first().click();
  await d.locator('textarea[name=texto]').fill('Para ciência da educação.');
  await assinar(ana, ANA.senha, 'Assinar e adicionar');
  await toast(ana, 'Interessado adicionado');
  f = await esperar(async () => { const x = await fluxo(ID); return x.interessados.includes(DIEGO.uid) && x; });
  afirmar(f.acesso.includes(DIEGO.uid) && f.naoLidoPor.includes(DIEGO.uid), 'interessado ganha acesso e o aviso de novo');

  await diego.goto(BASE + '#/fluxos');
  const linhaDiego = diego.locator('tr.linha-fluxo.nao-lido', { hasText: 'FMS' });
  await linhaDiego.waitFor();
  await linhaDiego.locator('a').click();
  await diego.locator('.doc-ci').waitFor();
  afirmar((await barra(diego, 'Encaminhar').count()) === 0 && (await barra(diego, 'Adicionar informação').count()) === 1, 'o interessado vê o processo, não tramita, mas pode acrescentar informação');
  await barra(diego, 'Adicionar informação').click();
  await dialogo(diego).locator('textarea[name=texto]').fill('Ciente. Sem observações da Educação.');
  await assinar(diego, DIEGO.senha, 'Assinar e registrar');
  await toast(diego, 'Informação registrada');
  await ana.locator('.tramite-texto', { hasText: 'Ciente. Sem observações' }).waitFor();

  await menu(ana, 'Mais', 'Registrar transmissão da EFD-Reinf');
  d = dialogo(ana);
  await d.locator('input[name=recibo]').fill('1.2.202611.0000123456');
  await d.locator('input[name="ev-R-2010"]').check();
  await d.locator('input[name="ev-R-2099"]').check();
  await d.locator('input[name=comprovante]').setInputFiles({ name: 'recibo.pdf', mimeType: 'application/pdf', buffer: PDF });
  await foto(ana, '13-dialogo-transmissao');
  await assinar(ana, ANA.senha, 'Assinar e registrar');
  await toast(ana, 'Transmissão registrada');
  await ana.locator('.tramite .help', { hasText: 'Recibo 1.2.202611.0000123456' }).waitFor();
  f = await aguardarSeq(ID, 13);
  const t9 = await ler(`/fluxos/${ID}/tramites/t-13`);
  if (process.env.DEPURAR) console.log(JSON.stringify(t9));
  afirmar(t9.tipo === 'informacao' && JSON.parse(t9.extraJSON).transmissao.eventos.join() === 'R-2010,R-2099' && t9.anexos.length === 1, 'transmissão registrada como trâmite assinado, com o comprovante anexo');

  await menu(ana, 'Arquivar', 'Arquivar e finalizar');
  d = dialogo(ana);
  afirmar((await d.locator('.notice.warn', { hasText: 'Nenhuma transmissão' }).count()) === 0, 'depois de registrada a transmissão, o arquivamento não traz o aviso');
  await d.locator('textarea[name=texto]').fill('Concluído: EFD-Reinf transmitida.');
  await assinar(ana, ANA.senha, 'Assinar e arquivar');
  await toast(ana, 'Processo arquivado');
  await ana.locator('.selo.fx-arquivado').waitFor();
  await ana.locator('.notice.info', { hasText: 'Arquivado por Ana Contadora' }).waitFor();
  f = await aguardarSeq(ID, 14);
  afirmar(f.status === 'arquivado' && f.arquivamento.motivo.startsWith('Concluído') && f.arquivamento.uid === ANA.uid, 'processo arquivado e finalizado com o motivo');
  await foto(ana, '14-arquivado');
  afirmar((await barra(ana, 'Desarquivar').count()) === 1 && (await barra(ana, 'Encaminhar').count()) === 0, 'arquivado não tramita: só pode ser desarquivado');

  // selos e PDF
  await menu(ana, 'Mais', 'Conferir selos');
  await dialogo(ana).locator('.notice.info', { hasText: 'Cadeia íntegra: 15 trâmite' }).waitFor();
  await foto(ana, '15-conferencia-selos');
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();
  ok('cadeia com quinze trâmites (abertura, envios, cancelamento, recebimentos, resposta e demais) íntegra');
  const pdf = await baixar(ana, async () => { await ana.locator('.barra-processo .menu-susp > button', { hasText: 'Mais' }).click(); await ana.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'Baixar PDF' }).click(); });
  afirmar(pdf.bytes.slice(0, 5).toString() === '%PDF-' && pdf.bytes.length > 5000, 'PDF do processo (CI, anexos e registro de tramitação com os selos) é gerado');
  fs.writeFileSync(path.join(SAIDA, 'fluxos-processo.pdf'), pdf.bytes);

  // acompanhamento por competência e filtros
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'Acompanhamento' }).click();
  await ana.locator('input[type=month]').fill(COMP);
  await ana.locator('.tab-painel tr', { hasText: 'FMS' }).locator('.selo.fx-arquivado').waitFor();
  afirmar((await ana.locator('.tab-painel tr', { hasText: 'FME' }).locator('.selo', { hasText: 'Não aberto' }).count()) === 1, 'acompanhamento por competência mostra o FMS concluído e o FME ainda não aberto');
  await foto(ana, '16-acompanhamento');
  await ana.locator('.caixa-aba', { hasText: 'Todos os processos' }).click();
  await ana.locator('tr.linha-fluxo', { hasText: 'FMS' }).waitFor();
  ok('o contador vê todos os processos em “Todos os processos”');
  await ana.locator('.caixa-aba', { hasText: 'Minha caixa' }).click();
  await ana.locator('.pasta', { hasText: 'Arquivados' }).click();
  const linhaArq = ana.locator('tr.linha-fluxo', { hasText: 'FMS' });
  await linhaArq.waitFor();
  await linhaArq.locator('.fav').click();
  await esperar(async () => (await fluxo(ID)).favoritoPor.includes(ANA.uid));
  await ana.locator('select[aria-label=Filtro]').selectOption('favoritos');
  await ana.locator('tr.linha-fluxo .fav.ligado').waitFor();
  await ana.locator('select[aria-label=Filtro]').selectOption('lidos');
  await ana.locator('tr.linha-fluxo', { hasText: 'FMS' }).waitFor();
  await ana.locator('tr.linha-fluxo td.col-sel input').check();
  await ana.locator('.lote button', { hasText: 'Marcar como não lido' }).click();
  await esperar(async () => (await fluxo(ID)).naoLidoPor.includes(ANA.uid));
  ok('favoritos, filtros e marcar como não lido em lote funcionam');

  // ===== 7. Processo geral com roteiro e campo obrigatório =====
  console.log('Processo geral');
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Novo processo")');
  d = dialogo(bruno);
  await d.locator('select[name=assunto]').selectOption({ label: 'Solicitação de material' });
  await d.locator('input[name=titulo]').fill('Material de expediente – 1º trimestre');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Material de expediente' }).waitFor();
  f = await fluxo(ID2);
  afirmar(f.numero === 2 && f.layout === 'geral' && f.competencia === '' && f.ugId === '', 'segundo processo do ano recebe o número 2 (contador do ano)');
  await barra(bruno, 'Enviar').click();
  await dialogo(bruno).locator('li', { hasText: 'Quantidade' }).waitFor();
  ok('campo obrigatório do assunto impede o envio');
  await dialogo(bruno).locator('button', { hasText: 'Fechar' }).click();
  await bruno.locator('.proc-grid label.field', { hasText: 'Descrição' }).locator('textarea').fill('Solicito 20 resmas de papel A4 e 10 canetas.');
  await bruno.locator('.proc-grid label.field', { hasText: 'Quantidade' }).locator('input').fill('30');
  await salvo(bruno);
  const PDF2 = await pdfReal(2), PDFGIRADO = await pdfReal(1, true);
  const cartaoMat = bruno.locator('section.card:has(h2:text-is("Anexos"))');
  const lote = [['pedido-2-paginas.pdf', 'application/pdf', PDF2], ['pagina-girada.pdf', 'application/pdf', PDFGIRADO], ['foto.png', 'image/png', PNG_1X1], ['planilha.txt', 'text/plain', Buffer.from('item;qtd\npapel;20\n')]];
  for (const [i, [nome, mimeType, buffer]] of lote.entries()) {
    await cartaoMat.locator('input[type=file]').first().setInputFiles({ name: nome, mimeType, buffer });
    await bruno.locator('.lista-anexos li', { hasText: nome }).waitFor();
    afirmar((await bruno.locator('.lista-anexos li').count()) === i + 1, `anexo “${nome}” adicionado ao processo`);
  }
  afirmar((await bruno.locator('.lista-anexos li', { hasText: 'foto.png' }).locator('button', { hasText: 'Abrir' }).count()) === 1 && (await bruno.locator('.lista-anexos li', { hasText: 'planilha.txt' }).locator('button', { hasText: 'Abrir' }).count()) === 0, 'PDF e imagem têm o botão “Abrir”; outros tipos só “Baixar”');
  await barra(bruno, 'Enviar').click();
  d = dialogo(bruno);
  await d.locator('.sug-roteiro', { hasText: 'Analisar o pedido' }).waitFor();
  afirmar((await d.locator('.sel-destinos').first().locator('.chip-dest.setor', { hasText: 'Contabilidade' }).count()) === 1 && !!(await d.locator('input[name=prazo]').inputValue()), 'o roteiro do assunto sugere o setor e calcula o prazo em dias úteis');
  await assinar(bruno, BRUNO.senha, 'Assinar e enviar');
  await toast(bruno, 'Processo enviado');
  f = await aguardarSeq(ID2, 1);
  afirmar(f.comSetores.join() === CONT && f.emCaixaDe.length === 2 && f.etapa === 1, 'o processo geral chega à caixa do setor, agora com dois membros');
  await bruno.locator('.roteiro .passo.atual', { hasText: 'Analisar o pedido' }).waitFor();
  ok('o painel do roteiro destaca a etapa atual');

  // PDF completo: o resumo do processo + os anexos, cada página carimbada com o selo
  const li0 = bruno.locator('.lista-anexos li', { hasText: 'pedido-2-paginas.pdf' });
  await li0.locator('.selo', { hasText: /Selado no trâmite 1 · selo [0-9A-F]{4}-/ }).waitFor();
  ok('o cartão de anexos mostra o trâmite e o código do selo de cada anexo');
  const completo = await baixar(bruno, async () => { await bruno.locator('.barra-processo .menu-susp > button', { hasText: 'Mais' }).click(); await bruno.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'Baixar PDF do processo (com os anexos)' }).click(); });
  fs.writeFileSync(path.join(SAIDA, 'fluxos-processo-completo.pdf'), completo.bytes);
  const docC = await PDFLIB.PDFDocument.load(completo.bytes);
  const nPag = docC.getPageCount();
  let texto = '';
  try { texto = execFileSync('pdftotext', ['-layout', path.join(SAIDA, 'fluxos-processo-completo.pdf'), '-'], { encoding: 'utf8' }); } catch (e) { texto = ''; }
  const semBase = nPag - (2 + 1 + 1 + 1); // pedido (2 páginas) + girada + imagem + aviso do .txt
  afirmar(semBase >= 2 && semBase <= 3, `PDF completo tem ${nPag} páginas: resumo e tramitação (${semBase}) mais as 5 páginas dos anexos`);
  if (texto) {
    const hashPedido = sha(PDF2);
    afirmar(texto.includes('CONTEUDO-ORIGINAL pagina 1 de 2') && texto.includes('CONTEUDO-ORIGINAL pagina 2 de 2') && texto.includes('RODAPE-ORIGINAL'), 'o conteúdo original do PDF anexo aparece no PDF do processo, inteiro (inclusive o rodapé)');
    afirmar(texto.includes('Documento 1 de 4: pedido-2-paginas.pdf') && texto.includes('SHA-256 do arquivo: ' + hashPedido) && /Selado no trâmite 1 \(Enviou o processo\)|Selado no trâmite 1/.test(texto), 'cada página anexada leva o carimbo: documento, SHA-256 do arquivo e trâmite do selo');
    afirmar(texto.includes('Documento 4 de 4: planilha.txt') && texto.includes('não incorporável ao PDF'), 'anexo que não é PDF nem imagem entra como folha de identificação, com o hash');
    afirmar(new RegExp(`Fls\\. 1/${nPag}`).test(texto) && new RegExp(`Fls\\. ${nPag}/${nPag}`).test(texto), 'todas as folhas são numeradas (Fls. n/N)');
  } else ok('(pdftotext indisponível: conferência do texto do PDF completo dispensada)');

  await carla.goto(BASE + '#/fluxos');
  await carla.locator('.caixa-aba', { hasText: 'CONT' }).click();
  const linhaMat = carla.locator('tr.linha-fluxo', { hasText: 'Material de expediente' });
  await linhaMat.waitFor();
  await linhaMat.locator('button', { hasText: 'Arquivar no setor' }).click();
  await esperar(async () => (await fluxo(ID2)).arquivadoSetores.includes(CONT));
  await carla.locator('tr.linha-fluxo', { hasText: 'Material de expediente' }).waitFor({ state: 'detached' });
  ok('arquivar no setor tira o processo da caixa de entrada do setor');

  // ===== 7b. Assunto “Processo geral”: tramitação livre, sem roteiro =====
  console.log('Processo geral sem roteiro');
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Novo processo")');
  d = dialogo(bruno);
  await d.locator('select[name=assunto]').selectOption({ label: 'Processo geral (documentos e despachos)' });
  await d.locator('input[name=titulo]').fill('Ofício avulso para a Educação');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Ofício avulso' }).waitFor();
  const ID3 = `${ANO}-3`;
  f = await fluxo(ID3);
  afirmar(f.assuntoId === 'processo-geral' && f.layout === 'geral' && f.status === 'rascunho', 'o “Processo geral” abre um processo livre (assunto instalado pelo sistema)');
  await bruno.locator('.proc-grid label.field', { hasText: 'Descrição' }).locator('textarea').fill('Encaminho o ofício anexo para conhecimento da Educação.');
  await salvo(bruno);
  await barra(bruno, 'Enviar').click();
  d = dialogo(bruno);
  await d.locator('.sel-busca').first().fill('Diego');
  await d.locator('.sug-item', { hasText: 'Diego Gerente' }).first().click();
  await d.locator('.sel-destinos').nth(1).locator('.sel-busca').fill('Ana');
  await d.locator('.sel-destinos').nth(1).locator('.sug-item', { hasText: 'Ana Contadora' }).first().click();
  await assinar(bruno, BRUNO.senha, 'Assinar e enviar');
  await toast(bruno, 'Processo enviado');
  f = await aguardarSeq(ID3, 1);
  afirmar(f.comUids.join() === DIEGO.uid && f.copiaPara.includes(ANA.uid) && f.etapa === 1, 'sem roteiro, o autor envia a quem quiser (pessoa em “Para” e cópia a outra)');
  await diego.goto(BASE + '#/fluxos');
  await diego.locator('tr.linha-fluxo.nao-lido', { hasText: 'Ofício avulso' }).waitFor();
  ok('o destinatário recebe o processo avulso na caixa de entrada pessoal');

  // ===== 7c. Comunicações (CI, ofício e despacho) em papel timbrado =====
  console.log('Comunicações em papel timbrado');
  await esperar(async () => { try { return (await ler('/assuntos/comunicacoes')).layout === 'comunicacao'; } catch (e) { return false; } });
  ok('o assunto “Comunicações” é instalado sozinho para o contador (layout próprio)');

  // timbrado padrão da Prefeitura, importado de um .docx
  await ana.goto(BASE + '#/timbrados');
  await ana.locator('.empty-state', { hasText: 'Nenhum timbrado' }).waitFor();
  await ana.click('button:has-text("+ Novo timbrado")');
  d = dialogo(ana);
  await d.locator('input[type=file][aria-label="Importar de um arquivo do Word"]').setInputFiles({ name: 'Timbrado-Prefeitura.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await docxTimbrado(ana) });
  await d.locator('.timb-mini img').nth(1).waitFor();
  await d.locator('.papel .papel-rod-img').waitFor({ state: 'attached' });
  afirmar((await d.locator('textarea').nth(0).inputValue()) === 'SECRETARIA MUNICIPAL DE TESTE\nSuperintendência de Testes' && (await d.locator('input[placeholder^="Ex.: Setor"]').inputValue()) === 'Setor de Testes'
    && (await d.locator('textarea').nth(1).inputValue()) === 'Rua Exemplo, 1 — Centro — Cidade/UF', 'importar o .docx preenche as linhas do cabeçalho, o setor e o endereço do rodapé');
  afirmar((await d.locator('.timb-mini img').count()) === 2 && (await d.locator('.papel .papel-cab img').count()) === 1 && (await d.locator('.papel .papel-rod-img').count()) === 1 && (await d.locator('.papel-corpo', { hasText: 'NOME-NO-CORPO' }).count()) === 0, 'as duas imagens do arquivo são extraídas, a prévia mostra o timbrado e o corpo do modelo é ignorado');
  afirmar((await d.locator('input[name=nome]').inputValue()) === 'Timbrado-Prefeitura', 'o nome do timbrado é sugerido pelo nome do arquivo');
  await d.locator('input[name=nome]').fill('Padrão da Prefeitura');
  await d.locator('label.check', { hasText: 'Padrão da Prefeitura' }).locator('input').check();
  await foto(ana, '18-timbrado-importado');
  await d.locator('button[type=submit]').click();
  await toast(ana, 'Timbrado cadastrado');
  const TPADRAO = await esperar(() => idPorNome('timbrados', 'Padrão da Prefeitura'));
  let tb = await ler('/timbrados/' + TPADRAO);
  afirmar(tb.padrao === true && tb.ugId === '' && tb.paginar === true && tb.rodNome === 'Setor de Testes' && /^data:image\/png;base64,/.test(tb.cabImg) && /^data:image\/png;base64,/.test(tb.rodImg), 'o timbrado padrão fica no Firestore (imagens em data URL), geral e marcado como padrão');

  // o gerente vê o padrão, não o edita, e duplica para a sua UG
  await bruno.goto(BASE + '#/timbrados');
  const linhaPadrao = bruno.locator('tr', { hasText: 'Padrão da Prefeitura' });
  await linhaPadrao.waitFor();
  afirmar((await linhaPadrao.locator('button', { hasText: 'Editar' }).count()) === 0 && (await linhaPadrao.locator('button', { hasText: 'Ver' }).count()) === 1 && (await linhaPadrao.locator('button', { hasText: 'Duplicar' }).count()) === 1, 'o gerente não edita o timbrado geral (só vê e duplica)');
  await linhaPadrao.locator('button', { hasText: 'Duplicar' }).click();
  d = dialogo(bruno);
  afirmar((await d.locator('input[name=nome]').inputValue()) === 'Padrão da Prefeitura (cópia)' && (await d.locator('select[name=ugId] option').count()) === 1 && (await d.locator('label.check', { hasText: 'Padrão da Prefeitura' }).count()) === 0, 'duplicar cria uma cópia vinculada à UG do gerente, sem a opção de padrão');
  await d.locator('input[name=nome]').fill('Timbrado do FMS');
  await d.locator('input[placeholder^="Ex.: Setor"]').fill('GAF – Saúde');
  await d.locator('button[type=submit]').click();
  await toast(bruno, 'Timbrado cadastrado');
  const TFMS = await esperar(() => idPorNome('timbrados', 'Timbrado do FMS'));
  tb = await ler('/timbrados/' + TFMS);
  afirmar(tb.ugId === 'ugFMS' && tb.padrao === false && tb.rodNome === 'GAF – Saúde' && tb.cabLinhas[0] === 'SECRETARIA MUNICIPAL DE TESTE', 'o gerente grava o timbrado da sua UG (cópia com o setor alterado)');
  await diego.goto(BASE + '#/timbrados');
  const linhaFMS = diego.locator('tr', { hasText: 'Timbrado do FMS' });
  await linhaFMS.waitFor();
  afirmar((await linhaFMS.locator('button', { hasText: 'Editar' }).count()) === 0 && (await linhaFMS.locator('button', { hasText: 'Ver' }).count()) === 1, 'o gerente de outra UG não edita o timbrado da UG alheia');
  await foto(bruno, '19-timbrados-lista');

  // ofício do gerente de GAF, no timbrado da sua UG: “Nova comunicação”, sem abrir processo
  await bruno.goto(BASE + '#/fluxos');
  const numAntes = (await ler(`/fluxosNum/${ANO}`)).ultimo;
  await bruno.click('button:has-text("+ Nova comunicação")');
  d = dialogo(bruno);
  await d.locator('p.help', { hasText: `CI nº 045/${ANO}/GAF-S); o sistema sugere` }).waitFor();
  afirmar((await d.locator('select[name=tipo] option').count()) === 2 && (await d.locator('select[name=setor]').inputValue()) === 'gafsaude', 'a nova comunicação pede só o tipo (CI ou ofício), o setor e o assunto, e explica que o número segue a sequência do setor');
  await d.locator('select[name=tipo]').selectOption('oficio');
  await d.locator('input[name=assunto]').fill('Solicitação de documentos');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Solicitação de documentos' }).waitFor();
  const ID4 = decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
  f = await fluxo(ID4);
  let dc = JSON.parse(f.dadosJSON);
  afirmar(/^c-[A-Za-z0-9]{20}$/.test(ID4) && f.numero === 0 && (await ler(`/fluxosNum/${ANO}`)).ultimo === numAntes, 'a comunicação não abre processo nem gasta número de processo');
  afirmar(f.layout === 'comunicacao' && f.status === 'rascunho' && dc.tipo === 'oficio' && dc.assNome === BRUNO.nome && dc.assCargo === 'Gerente de GAF' && dc.timbradoId === TFMS, 'a comunicação nasce com o assinante (nome e cargo no setor) e o timbrado da UG do gerente');
  afirmar((await bruno.locator('.num-proc-cab').textContent()).includes('Ofício (rascunho') && (await campoDoc(bruno, 'Número').inputValue()).includes('Definido no envio'), 'antes do envio a comunicação não tem número: ele é escrito no envio');
  await foto(bruno, '20-oficio-rascunho');
  await barra(bruno, 'Enviar').click();
  d = dialogo(bruno);
  await d.locator('li', { hasText: 'destinatário do ofício' }).waitFor();
  afirmar((await d.locator('li', { hasText: /número/i }).count()) === 0 && (await d.locator('li', { hasText: 'vocativo' }).count()) === 1 && (await d.locator('li', { hasText: 'texto está muito curto' }).count()) === 1, 'o envio é impedido enquanto faltam destinatário, vocativo e texto (o número não se digita)');
  await d.locator('button', { hasText: 'Fechar' }).click();
  await escreverNaLista(bruno, 'Tratamento', 'A Sua Excelência o Senhor');
  await escreverNaLista(bruno, 'Nome do destinatário', 'Beltrano da Silva');
  await escreverNaLista(bruno, 'Cargo do destinatário', 'Secretário Municipal de Fazenda');
  await escreverNaLista(bruno, 'Órgão', 'Secretaria Municipal de Fazenda');
  await escreverNaLista(bruno, 'Vocativo', 'Senhor Secretário,');
  await campoDoc(bruno, 'Texto (separe').fill('Por meio deste ofício, solicitamos o envio dos documentos fiscais da competência de novembro.\n\nAgradecemos a atenção dispensada ao pedido.');
  await salvo(bruno);
  f = await fluxo(ID4);
  afirmar(f.titulo === 'Solicitação de documentos', 'o título da comunicação é o assunto (o tipo e o número ficam na coluna Nº)');
  const previa = bruno.locator('.previa-doc .papel');
  await previa.waitFor();
  await previa.locator('.pc-par').nth(1).waitFor();
  afirmar((await previa.locator('.papel-cab-t').textContent()) === 'SECRETARIA MUNICIPAL DE TESTE' && (await previa.locator('.papel-rod-nome', { hasText: 'GAF – Saúde' }).count()) === 1 && (await previa.locator('.pc-numero', { hasText: `Ofício nº ___/${ANO}` }).count()) === 1 && (await previa.locator('.pc-par').count()) === 2, 'a pré-visualização mostra o timbrado da UG, o número ainda em branco e os dois parágrafos');
  await foto(bruno, '21-oficio-previa');
  await bruno.locator('.previa-doc').screenshot({ path: path.join(SAIDA, 'fluxos-21b-previa-papel.png') });

  // sem timbrado: o documento sai só com o texto
  await campoDoc(bruno, 'Timbrado deste documento').selectOption('');
  await salvo(bruno);
  await bruno.locator('.previa-doc .papel .papel-cab').waitFor({ state: 'detached' });
  afirmar((await bruno.locator('.verificacao li', { hasText: 'Sem papel timbrado' }).count()) === 1, 'sem timbrado a prévia não mostra o cabeçalho e as verificações avisam');
  await campoDoc(bruno, 'Timbrado deste documento').selectOption(TFMS);
  await salvo(bruno);

  // envio assinado ao contador: o ofício recebe o número do setor
  await barra(bruno, 'Enviar').click();
  d = dialogo(bruno);
  await d.locator('.bloco-numero p', { hasText: 'É o primeiro ofício do setor GAF – Saúde' }).waitFor();
  afirmar((await d.locator('select[name=setor] option', { hasText: '(nenhum)' }).count()) === 0 && (await d.locator('input[name=numeroTexto]').inputValue()) === `001/${ANO}/GAF-S`
    && (await d.locator('.num-doc-ordem').textContent()).includes('Número de ordem no setor: 1'), 'no envio da comunicação o setor é obrigatório e o número sugerido vem num campo livre, com o número de ordem conferido');
  await d.locator('.sel-busca').first().fill('Ana');
  await d.locator('.sug-item', { hasText: 'Ana Contadora' }).first().click();
  await assinar(bruno, BRUNO.senha, 'Assinar com a senha e enviar');
  await toast(bruno, 'Comunicação enviada');
  f = await aguardarSeq(ID4, 1);
  let tc = await ler(`/fluxos/${ID4}/tramites/t-1`);
  let cn = await ler(`/comNum/gafsaude_oficio_${ANO}`);
  afirmar(f.comUids.join() === ANA.uid && f.status === 'tramitando' && f.docNumero === 1 && f.docTexto === `001/${ANO}/GAF-S` && f.docAno === ANO && f.docSigla === 'GAF-S' && f.docSetor === 'gafsaude' && f.docTipo === 'oficio' && cn.ultimo === 1 && cn.fluxoId === ID4
    && (await ler(`/comNum/gafsaude_oficio_${ANO}/usados/1`)).fluxoId === ID4, 'no envio o ofício recebe o nº 001 do setor (registrado como usado, por setor, tipo e ano) e chega ao contador');
  afirmar(JSON.parse(tc.extraJSON).documento.numero === 1 && JSON.parse(tc.extraJSON).documento.texto === `001/${ANO}/GAF-S` && tc.deSetor === 'gafsaude', 'o número dado consta do trâmite selado');
  await bruno.locator('.num-proc-cab', { hasText: `Ofício nº 001/${ANO}/GAF-S` }).waitFor();
  await bruno.locator('.previa-doc .pc-selo', { hasText: 'Documento selado eletronicamente' }).waitFor();
  afirmar((await bruno.locator('.previa-doc .pc-numero', { hasText: `Ofício nº 001/${ANO}/GAF-S` }).count()) === 1 && (await bruno.locator('.previa-doc .pc-selo').textContent()).includes('não é assinatura digital ICP-Brasil'), 'depois do envio o documento mostra o número, o selo e o aviso de que não é assinatura ICP-Brasil');

  // PDF e Word do documento (já numerado)
  const pdfOf = await baixar(bruno, () => bruno.locator('.doc-barra button', { hasText: 'Baixar PDF' }).click());
  const txtOf = await pdfTexto(pdfOf.bytes, 'oficio-001.pdf');
  afirmar(pdfOf.bytes.slice(0, 5).toString() === '%PDF-' && /oficio-001-\d{4}-gaf-s/i.test(pdfOf.nome), 'o PDF do ofício é baixado com o número do documento no nome');
  if (txtOf) afirmar(txtOf.includes('SECRETARIA MUNICIPAL DE TESTE') && txtOf.includes(`Ofício nº 001/${ANO}/GAF-S`) && txtOf.includes('Beltrano da Silva') && txtOf.includes('Senhor Secretário,') && txtOf.includes('Por meio deste ofício') && txtOf.includes('GAF – Saúde') && txtOf.includes('Página 1 de 1') && txtOf.includes('Rua Exemplo, 1'), 'o PDF traz o cabeçalho e o rodapé do timbrado, o número, o destinatário, o vocativo e o texto');
  const docxOf = await baixar(bruno, () => bruno.locator('.doc-barra button', { hasText: 'Baixar Word' }).click());
  const pw = docxPartes(docxOf.bytes, 'oficio-001.docx');
  afirmar(docxOf.nome.endsWith('.docx') && pw.cabecalho.includes('SECRETARIA MUNICIPAL DE TESTE') && pw.rodape.includes('GAF – Saúde') && pw.rodape.includes('PAGE') && pw.documento.includes('Beltrano da Silva') && pw.documento.includes(`001/${ANO}/GAF-S`), 'o Word traz o cabeçalho e o rodapé do timbrado (com a numeração de páginas), o número e o texto');
  try {
    const conv = path.join(SAIDA, 'conv-oficio'); fs.mkdirSync(conv, { recursive: true });
    execFileSync('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', conv, path.join(SAIDA, 'oficio-001.docx')], { stdio: 'ignore', timeout: 120000 });
    const tw = execFileSync('pdftotext', ['-layout', path.join(conv, 'oficio-001.pdf'), '-'], { encoding: 'utf8' });
    afirmar(tw.includes('SECRETARIA MUNICIPAL DE TESTE') && tw.includes('Beltrano da Silva') && tw.includes('Página 1 de 1'), 'o Word gerado abre no LibreOffice, com o timbrado e o texto no lugar');
  } catch (e) { ok('(LibreOffice indisponível: conversão do Word dispensada)'); }

  // a CI tem sequência própria no setor
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Nova comunicação")');
  d = dialogo(bruno);
  await d.locator('input[name=assunto]').fill('Pedido de conferência');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Pedido de conferência' }).waitFor();
  const ID5 = decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
  afirmar((await listaDoc(bruno, 'De (quem emite)').txt.inputValue()).includes('GAF – Saúde') && (await listaDoc(bruno, 'De (quem emite)').txt.inputValue()).includes(BRUNO.nome) && (await listaDoc(bruno, 'Fecho').txt.inputValue()) === 'Atenciosamente,'
    && (await campoDoc(bruno, 'Tipo').locator('option').count()) === 2, 'a CI nasce com “De” (setor e nome) e o fecho padrão; o tipo só oferece CI e ofício');
  await escreverNaLista(bruno, 'Para (destinatário)', 'Setor de Contabilidade');
  await campoDoc(bruno, 'Texto (separe').fill('Solicitamos a conferência dos lançamentos de retenção da competência anterior.');
  await salvo(bruno);
  await foto(bruno, '22-ci-rascunho');
  await barra(bruno, 'Enviar').click();
  d = dialogo(bruno);
  await d.locator('.bloco-numero p', { hasText: 'É a primeira CI do setor' }).waitFor();
  afirmar((await d.locator('input[name=numeroTexto]').inputValue()) === `001/${ANO}/GAF-S`, 'a CI tem sequência própria no setor: o sugerido é o 001');
  await escolherDestino(bruno, 'Contab', 'Contabilidade');
  // cada setor numera do seu jeito: quem envia escreve o número (aqui, no formato do setor e continuando a numeração de fora)
  await d.locator('input[name=numeroTexto]').fill('sem número');
  await assinar(bruno, BRUNO.senha, 'Assinar com a senha e enviar');
  await d.locator('.dlg-erro', { hasText: 'precisa ter algarismos' }).waitFor();
  await d.locator('input[name=numeroTexto]').fill('0');
  await assinar(bruno, BRUNO.senha, 'Assinar com a senha e enviar');
  await d.locator('.dlg-erro', { hasText: 'entre 1 e 999999' }).waitFor();
  await d.locator('input[name=numeroTexto]').fill(`015/${ANO} – GAF/SAÚDE`);
  await d.locator('.num-doc-ordem', { hasText: 'Número de ordem no setor: 15' }).waitFor();
  await foto(bruno, '22b-numero-editavel');
  await assinar(bruno, BRUNO.senha, 'Assinar com a senha e enviar');
  await toast(bruno, `Comunicação enviada com o número 015/${ANO} – GAF/SAÚDE`);
  f = await aguardarSeq(ID5, 1);
  afirmar(f.docNumero === 15 && f.docTexto === `015/${ANO} – GAF/SAÚDE` && f.docTipo === 'ci' && (await ler(`/comNum/gafsaude_ci_${ANO}`)).ultimo === 15 && (await ler(`/comNum/gafsaude_ci_${ANO}`)).texto === `015/${ANO} – GAF/SAÚDE` && (await ler(`/comNum/gafsaude_oficio_${ANO}`)).ultimo === 1, 'a CI recebe o número escrito por quem envia (no formato do setor); a sequência de CI registra o maior e a do ofício não muda');
  await bruno.locator('.num-proc-cab', { hasText: `CI nº 015/${ANO} – GAF/SAÚDE` }).waitFor();

  // o contador abre o ofício: lista com o número, timbrado da UG do remetente e despacho de volta ao remetente
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'Todos os processos' }).click();
  await ana.locator('tr.linha-fluxo', { hasText: 'Solicitação de documentos' }).locator('.num-proc', { hasText: `Ofício 001/${ANO}/GAF-S` }).waitFor();
  ok('na caixa de entrada a comunicação aparece pelo tipo e número (Ofício 001/AAAA/SIGLA)');
  await ana.goto(BASE + '#/fluxos/' + ID4);
  await ana.locator('.previa-doc .papel .papel-cab-t', { hasText: 'SECRETARIA MUNICIPAL DE TESTE' }).waitFor();
  await toast(ana, 'Recebimento registrado na tramitação (trâmite 2)');
  afirmar((await ana.locator('.previa-doc .pc-par').count()) === 2 && (await ana.locator('.doc-barra button', { hasText: 'Baixar Word' }).count()) === 1, 'o destinatário vê o documento em papel timbrado e pode baixá-lo');
  await menu(ana, 'Despacho', 'Despachar e devolver ao remetente…');
  d = dialogo(ana);
  afirmar((await d.locator('input[name=dAssunto]').inputValue()) === 'Solicitação de documentos' && (await d.locator('input[name=dAssNome]').inputValue()) === ANA.nome && !!(await d.locator('input[name=dAssCargo]').inputValue()), 'o despacho vem com o assunto do processo e a assinatura de quem despacha');
  await d.locator('select[name=dTimbrado]').selectOption(TPADRAO);
  await d.locator('textarea[name=texto]').fill('Ciente. Providencie-se a juntada dos documentos solicitados no prazo de cinco dias úteis.');
  await d.locator('button', { hasText: 'Pré-visualizar o despacho' }).click();
  await d.locator('.previa-doc .papel .pc-titulo', { hasText: 'DESPACHO' }).waitFor();
  afirmar((await d.locator('.previa-doc .pc-campo', { hasText: `Referência: Ofício nº 001/${ANO}/GAF-S` }).count()) === 1 && (await d.locator('.previa-doc .papel-cab-t').count()) === 1, 'a prévia do despacho mostra o papel timbrado e a referência ao ofício');
  await foto(ana, '23-despacho-dialogo');
  await assinar(ana, ANA.senha, 'Assinar com a senha e responder');
  await toast(ana, 'Resposta registrada');
  f = await aguardarSeq(ID4, 3);
  afirmar((await ler(`/fluxos/${ID4}/tramites/t-2`)).tipo === 'recebimento', 'a contadora registrou o recebimento do ofício ao abri-lo (trâmite 2)');
  tc = await ler(`/fluxos/${ID4}/tramites/t-3`);
  let xd = JSON.parse(tc.extraJSON);
  afirmar(tc.tipo === 'resposta' && f.emCaixaDe.join() === BRUNO.uid && xd.despacho.timbradoId === TPADRAO && xd.despacho.assNome === ANA.nome && xd.despacho.processo === `Ofício nº 001/${ANO}/GAF-S` && tc.texto.startsWith('Ciente.'), 'o despacho fica no trâmite selado (texto e dados do documento) e devolve o processo ao remetente');
  await ana.locator('.tramite-doc', { hasText: 'Despacho em papel timbrado' }).waitFor();
  const pdfDesp = await baixar(ana, () => ana.locator('.tramite-doc button', { hasText: 'PDF' }).click());
  const txtDesp = await pdfTexto(pdfDesp.bytes, 'despacho.pdf');
  afirmar(/^despacho-oficio-001-\d{4}-gaf-s-tramite-3\.pdf$/.test(pdfDesp.nome), 'o despacho é baixado em PDF pela linha do trâmite');
  if (txtDesp) afirmar(txtDesp.includes('DESPACHO') && /Ciente\. Providencie[-\u2011]se a juntada/.test(txtDesp) && txtDesp.includes('Documento selado eletronicamente') && txtDesp.includes('SECRETARIA MUNICIPAL DE TESTE'), 'o PDF do despacho sai em papel timbrado, com o texto (sem quebrar a palavra no hífen) e o selo do trâmite');
  await ana.locator('.tramite-doc button', { hasText: 'Ver' }).click();
  await dialogo(ana).locator('.papel .pc-titulo', { hasText: 'DESPACHO' }).waitFor();
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();

  // PDF completo: documento primeiro, depois o registro e o despacho em papel timbrado
  const completoC = await baixar(ana, async () => { await ana.locator('.barra-processo .menu-susp > button', { hasText: 'Mais' }).click(); await ana.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'Baixar PDF do processo' }).click(); });
  const txtC = await pdfTexto(completoC.bytes, 'comunicacao-processo-completo.pdf');
  afirmar(/^oficio-001-\d{4}-gaf-s\.pdf$/.test(completoC.nome), 'o PDF completo da comunicação leva o número do documento no nome');
  if (txtC) {
    const iDoc = txtC.indexOf('Por meio deste ofício'), iReg = txtC.indexOf('Registro de tramitação'), iDesp = txtC.indexOf('Referência:');
    afirmar(iDoc >= 0 && iReg > iDoc && iDesp > iReg && txtC.includes('Documento selado eletronicamente') && /Fls\. 1\/\d+/.test(txtC), 'o PDF completo abre com o ofício em papel timbrado e selo, seguido do registro de tramitação e do despacho, com as folhas numeradas');
    afirmar(/primeiras\s+folhas/.test(txtC) && txtC.includes(`OFÍCIO Nº 001/${ANO}/GAF-S`), 'o resumo identifica a comunicação pelo número e remete ao documento nas primeiras folhas');
  } else ok('(pdftotext indisponível: conferência do PDF completo da comunicação dispensada)');

  // despacho dentro de um processo comum, sem encaminhar (juntado ao processo)
  await diego.goto(BASE + '#/fluxos/' + ID3);
  await toast(diego, 'Recebimento registrado na tramitação (trâmite 2)');
  await menu(diego, 'Despacho', 'Juntar despacho ao processo (sem encaminhar)…');
  d = dialogo(diego);
  await d.locator('textarea[name=texto]').fill('Recebido. Encaminhe-se cópia às escolas da rede municipal.');
  await assinar(diego, DIEGO.senha, 'Assinar com a senha e juntar ao processo');
  await toast(diego, 'Despacho juntado ao processo');
  f = await aguardarSeq(ID3, 3);
  afirmar((await ler(`/fluxos/${ID3}/tramites/t-2`)).tipo === 'recebimento' && !(await ler(`/fluxos/${ID3}/tramites/t-2`)).deSetor, 'o destinatário pessoal registrou o recebimento ao abrir o processo (trâmite 2)');
  tc = await ler(`/fluxos/${ID3}/tramites/t-3`);
  xd = JSON.parse(tc.extraJSON);
  afirmar(tc.tipo === 'informacao' && xd.despacho.refRotulo === 'Processo nº' && xd.despacho.processo === `3/${ANO}` && xd.despacho.assCargo === 'Gerente de GAF' && xd.despacho.timbradoId === TPADRAO, 'no processo comum o despacho se refere ao número do processo, com o cargo e o timbrado padrão sugeridos');
  await diego.locator('.tramite-doc', { hasText: 'Despacho em papel timbrado' }).waitFor();
  ok('o despacho juntado aparece na tramitação, com Ver, PDF e Word');

  // ===== 8. Adulteração no banco =====
  await ana.goto(BASE + '#/fluxos/' + ID);
  await ana.locator('.selo.fx-arquivado').waitFor();
  await rest('PATCH', `/fluxos/${ID}/tramites/t-1?updateMask.fieldPaths=texto`, campos({ texto: 'texto adulterado direto no banco' }));
  await ana.locator('.tramite-texto', { hasText: 'texto adulterado' }).waitFor();
  await menu(ana, 'Mais', 'Conferir selos');
  await dialogo(ana).locator('.notice.warn', { hasText: 'ATENÇÃO' }).waitFor();
  afirmar((await dialogo(ana).locator('.n-erro', { hasText: 'foi alterado' }).count()) === 1, 'trâmite adulterado direto no banco é apontado na conferência dos selos');
  await foto(ana, '17-adulteracao-detectada');
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();

  // ===== 9. Número da CI escrito pelo setor: menor que o último, no formato do setor, sem repetir =====
  console.log('Número livre da CI: menor que o último, sem repetir');
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Nova comunicação")');
  d = dialogo(bruno);
  await d.locator('input[name=assunto]').fill('CI feita em papel e lançada depois');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'CI feita em papel' }).waitFor();
  const ID6 = decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
  await escreverNaLista(bruno, 'Para (destinatário)', 'Setor de Contabilidade');
  await campoDoc(bruno, 'Texto (separe').fill('Encaminhamos a relação pedida.');
  await salvo(bruno);
  await barra(bruno, 'Enviar').click();
  d = dialogo(bruno);
  await d.locator('.bloco-numero p', { hasText: `O último número do setor GAF – Saúde em ${ANO} foi 015/${ANO} – GAF/SAÚDE` }).waitFor();
  afirmar((await d.locator('input[name=numeroTexto]').inputValue()) === `016/${ANO} – GAF/SAÚDE`, 'a sugestão segue o formato do último número do setor (016, com o mesmo complemento)');
  await escolherDestino(bruno, 'Contab', 'Contabilidade');
  await d.locator('input[name=numeroTexto]').fill(`15/${ANO}`);
  await assinar(bruno, BRUNO.senha, 'Assinar com a senha e enviar');
  await d.locator('.dlg-erro', { hasText: 'O número 15 já foi usado pelo setor GAF – Saúde' }).waitFor();
  ok('o mesmo número de ordem não se repete no setor, mesmo escrito de outro jeito');
  await d.locator('input[name=numeroTexto]').fill(`007/${ANO}/GAF-S`);
  await assinar(bruno, BRUNO.senha, 'Assinar com a senha e enviar');
  await toast(bruno, `Comunicação enviada com o número 007/${ANO}/GAF-S`);
  f = await aguardarSeq(ID6, 1);
  afirmar(f.docNumero === 7 && (await ler(`/comNum/gafsaude_ci_${ANO}`)).ultimo === 15 && (await ler(`/comNum/gafsaude_ci_${ANO}/usados/7`)).fluxoId === ID6, 'um número menor que o último (ainda não usado) é aceito, e o maior do setor continua sendo o 15');

  // ===== 10. Servidor de setor (Liquidação): só Fluxos, retenções de qualquer UG =====
  console.log('Servidor de setor: Liquidação abre as retenções');
  const EVA = { nome: 'Eva Liquidante', email: 'eva.liquidacao@exemplo.gov.br', senha: 'SenhaDaEva2026', perfil: 'servidor', cargo: 'Assistente administrativo' };
  await criarConta(EVA);
  await gravar('/setores/liquidacao', { nome: 'Setor de Liquidação', abrev: 'LIQ', ativo: true, superior: '', membros: [{ uid: EVA.uid, nome: EVA.nome, cargo: 'Assistente administrativo' }], membrosUids: [EVA.uid] });
  const eva = await novaPagina(browser, 'eva');
  await entrar(eva, EVA);
  await eva.waitForURL(/#\/fluxos$/);
  const menuEva = await eva.locator('.topnav a').allTextContents();
  afirmar(!menuEva.includes('Relatórios') && !menuEva.includes('Acompanhamento') && menuEva.includes('Fluxos') && (await eva.locator('.brand small').textContent()).includes('servidor de setor'),
    'o servidor de setor entra direto nos Fluxos, sem as páginas dos relatórios de gestão');
  // assunto restrito a um setor: some do “Novo processo” de quem não é dele, com o aviso do motivo
  await ana.goto(BASE + '#/assuntos');
  await ana.locator('tr', { hasText: 'Solicitação de material' }).locator('button', { hasText: 'Editar' }).click();
  d = dialogo(ana);
  await d.locator('.field', { hasText: 'Quem pode abrir este assunto' }).locator('label.check', { hasText: 'Contabilidade' }).locator('input').check();
  await d.locator('button[type=submit]').click();
  await toast(ana, 'Assunto atualizado');
  await esperar(async () => (await ler('/assuntos/' + GERAL)).aberturaSetores.join() === CONT);
  await ana.locator('tr', { hasText: 'Solicitação de material' }).locator('td.quem-abre', { hasText: 'CONT' }).waitFor();
  afirmar((await ana.locator('tr', { hasText: 'Retenções do mês' }).locator('td.quem-abre').textContent()) === 'Todos', 'a lista de assuntos mostra quem pode abrir cada um (todos ou só os setores marcados)');
  await eva.click('button:has-text("+ Novo processo")');
  d = dialogo(eva);
  await d.locator('.notice.restritos', { hasText: '“Solicitação de material” só pode ser aberto por quem é do setor Contabilidade' }).waitFor();
  afirmar((await d.locator('select[name=assunto] option', { hasText: 'Solicitação de material' }).count()) === 0 && (await d.locator('select[name=assunto] option', { hasText: 'Retenções do mês' }).count()) === 1,
    'o assunto restrito não aparece para quem é de outro setor, e o “Novo processo” explica o motivo');
  await d.locator('select[name=assunto]').selectOption('retencoes-reinf');
  const ugsEva = await d.locator('select[name=ug] option').allTextContents();
  afirmar(ugsEva.length === 2 && ugsEva.some((t) => t.includes('FMS')) && ugsEva.some((t) => t.includes('FME')), 'quem não é gerente de GAF vê todas as UGs ativas ao abrir as retenções');
  await d.locator('select[name=ug]').selectOption('ugFME');
  await d.locator('input[name=competencia]').fill('2026-10');
  await d.locator('select[name=setor]').selectOption('liquidacao');
  await foto(eva, '23-servidor-novo-reinf');
  await d.locator('button[type=submit]').click();
  await eva.locator('h1', { hasText: 'FME' }).waitFor();
  const IDE = decodeURIComponent(eva.url().split('#/fluxos/')[1]);
  f = await esperar(async () => { try { return await fluxo(IDE); } catch (e) { return null; } });
  afirmar(f.ugId === 'ugFME' && f.criadoPor === EVA.uid && f.layout === 'retencoes_reinf' && f.competencia === '2026-10', 'a Liquidação abre o processo das retenções de uma UG que não gerencia');
  await eva.locator('.help', { hasText: 'Destino sugerido: Ana Contadora' }).waitFor();
  ok('o roteiro sugere o contador da UG (o servidor lê o cadastro da UG)');

  // retenções restritas à Liquidação: o GAF não as vê; com “Gerentes de GAF das UGs”, abre só para as próprias UGs
  const editarReinf = async (rotulo) => {
    await ana.goto(BASE + '#/assuntos');
    await ana.locator('tr', { hasText: 'Retenções do mês' }).locator('button', { hasText: 'Editar' }).click();
    const dr = dialogo(ana);
    await dr.locator('.field', { hasText: 'Quem pode abrir este assunto' }).locator('label.check', { hasText: rotulo }).locator('input').check();
    await dr.locator('button[type=submit]').click();
    await toast(ana, 'Assunto atualizado');
  };
  // a alteração do assunto chega ao navegador do gerente pelo ouvinte em tempo real: reabre o diálogo até ela chegar
  const novoProcessoAte = (page, teste) => esperar(async () => {
    await page.click('button:has-text("+ Novo processo")');
    d = dialogo(page);
    await d.locator('select[name=assunto]').waitFor();
    if (await teste(d)) return true;
    await d.locator('button', { hasText: 'Cancelar' }).click();
    await page.waitForTimeout(300);
    return false;
  });
  await editarReinf('Setor de Liquidação');
  await esperar(async () => (await ler('/assuntos/retencoes-reinf')).aberturaSetores.join() === 'liquidacao');
  await bruno.goto(BASE + '#/fluxos');
  await novoProcessoAte(bruno, async (x) => (await x.locator('.notice.restritos', { hasText: '“Retenções do mês – EFD-Reinf” só pode ser aberto por quem é do setor Setor de Liquidação' }).count()) === 1);
  afirmar((await d.locator('select[name=assunto] option', { hasText: 'Retenções do mês' }).count()) === 0, 'com as retenções restritas à Liquidação, o gerente de GAF não as vê e o “Novo processo” diz por quê');
  await d.locator('button', { hasText: 'Cancelar' }).click();
  await editarReinf('Gerentes de GAF das UGs');
  const rr = await esperar(async () => { const x = await ler('/assuntos/retencoes-reinf'); return x.aberturaGerentes === true && x; });
  await ana.locator('tr', { hasText: 'Retenções do mês' }).locator('td.quem-abre', { hasText: 'LIQ, gerentes de GAF' }).waitFor();
  afirmar(rr.aberturaSetores.join() === 'liquidacao', 'o assunto guarda “Gerentes de GAF das UGs” junto com o setor liberado, e a lista mostra quem abre');
  await novoProcessoAte(bruno, async (x) => (await x.locator('select[name=assunto] option[value="retencoes-reinf"]').count()) === 1);
  await d.locator('select[name=assunto]').selectOption('retencoes-reinf');
  const ugsBruno = await d.locator('select[name=ug] option').allTextContents();
  afirmar(ugsBruno.length === 1 && ugsBruno[0].includes('FMS'), 'liberado aos gerentes de GAF, o gerente abre as retenções só das UGs que gerencia');
  await d.locator('button', { hasText: 'Cancelar' }).click();
  await eva.goto(BASE + '#/fluxos');
  await eva.click('button:has-text("+ Novo processo")');
  d = dialogo(eva);
  await d.locator('select[name=assunto]').selectOption('retencoes-reinf');
  afirmar((await d.locator('select[name=ug] option').count()) === 2, 'quem é do setor liberado (Liquidação) continua abrindo as retenções de todas as UGs');
  await d.locator('button', { hasText: 'Cancelar' }).click();

  // ===== 11. Pastas com triagem automática (como no FlowDocs) =====
  console.log('Pastas com triagem automática');
  // o contador cria as pastas da caixa do setor Contabilidade na página Setores
  await ana.goto(BASE + '#/setores');
  await ana.locator('tr', { hasText: 'Contabilidade' }).locator('button', { hasText: 'Pastas' }).click();
  d = dialogo(ana);
  await d.locator('h2', { hasText: 'Pastas – Contabilidade' }).waitFor();
  await d.locator('button', { hasText: '+ Nova pasta' }).click();
  let dp = dialogo(ana);
  await dp.locator('input[name=nome]').fill('Comunicações');
  await dp.locator('.m-assuntos label.check', { hasText: 'Comunicações (CI e ofício)' }).locator('input').check();
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await d.locator('.pasta-item', { hasText: 'Triagem: assunto Comunicações (CI e ofício)' }).waitFor();
  await d.locator('button[title="Nova subpasta em “Comunicações”"]').click();
  dp = dialogo(ana);
  afirmar((await dp.locator('select[name=superior]').inputValue()) !== '', 'a subpasta já vem dentro da pasta escolhida');
  await dp.locator('input[name=nome]').fill('GAF – Saúde');
  await dp.locator('.sel-busca').fill('Bruno');
  await dp.locator('.sug-item', { hasText: 'Bruno Gerente' }).first().click();
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await d.locator('button', { hasText: '+ Nova pasta' }).click();
  dp = dialogo(ana);
  await dp.locator('input[name=nome]').fill('comunicações');
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await dp.locator('.dlg-erro', { hasText: 'Já existe a pasta “Comunicações” neste nível' }).waitFor();
  ok('duas pastas com o mesmo nome no mesmo nível são recusadas');
  await dp.locator('input[name=nome]').fill('Acompanhar');
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await dp.locator('.dlg-erro', { hasText: 'Nenhum critério de triagem marcado' }).waitFor();
  ok('pasta sem critério de triagem só é aceita marcando “organização manual”');
  await dp.locator('input[name=manual]').check();
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await d.locator('.pasta-item', { hasText: 'Acompanhar' }).locator('.help', { hasText: 'Sem triagem automática: pasta de organização manual' }).waitFor();
  await foto(ana, '24-pastas-do-setor');
  await d.locator('button[type=submit]', { hasText: 'Salvar as pastas' }).click();
  await toast(ana, 'Pastas salvas');
  const pcont = await esperar(async () => { try { const x = await ler('/pastasSetor/' + CONT); return x.pastas && x.pastas.length === 3 && x; } catch (e) { return null; } });
  const PCOM = pcont.pastas.find((x) => x.nome === 'Comunicações'), PGAF = pcont.pastas.find((x) => x.nome === 'GAF – Saúde'), PACOMP = pcont.pastas.find((x) => x.nome === 'Acompanhar');
  afirmar(PACOMP.manual === true && PCOM.manual === false, 'a escolha de organização manual fica gravada na pasta');
  afirmar(PCOM.assuntos.join() === 'comunicacoes' && PGAF.superior === PCOM.id && PGAF.remetentes.join() === BRUNO.uid && PACOMP.superior === '' && !PACOMP.assuntos.length, 'as pastas do setor ficam gravadas com a triagem (assunto; subpasta por remetente inicial; pasta sem triagem)');

  // a triagem leva a CI do Bruno da Caixa de Entrada do setor para a pasta (e a subpasta do remetente)
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'CONT' }).click();
  const abaCom = ana.locator('.pasta.pasta-pers', { hasText: 'Comunicações' });
  await abaCom.waitFor();
  const linhaCI = (page) => page.locator('tr.linha-fluxo', { hasText: 'CI feita em papel' });
  await ana.locator('.pasta', { hasText: 'Caixa de Entrada' }).click();
  await ana.locator('tr.linha-fluxo, .empty-state').first().waitFor();
  afirmar((await linhaCI(ana).count()) === 0, 'a CI que combina com a triagem não fica na Caixa de Entrada do setor');
  await abaCom.click();
  await linhaCI(ana).waitFor();
  await ana.locator('.subpastas .subpasta', { hasText: 'GAF – Saúde' }).click();
  await linhaCI(ana).waitFor();
  afirmar((await ana.locator('.subpastas .subpasta.ativa', { hasText: 'GAF – Saúde' }).count()) === 1, 'a CI vai direto para a pasta “Comunicações”, na subpasta do remetente inicial');
  afirmar((await ana.locator('.pasta-config').count()) === 1, 'o contador vê “⚙ Pastas” na caixa do setor');
  await foto(ana, '25-caixa-com-pastas');

  // mover em lote para a pasta sem triagem e arrastar de volta para a Caixa de Entrada
  await linhaCI(ana).locator('td.col-sel input').check();
  await ana.locator('.lote .menu-susp > button', { hasText: 'Mover para' }).click();
  await ana.locator('.lote .menu-susp-lista:not([hidden]) button', { hasText: 'Acompanhar' }).click();
  await toast(ana, '1 processo movido para “Acompanhar”');
  let pc = await esperar(async () => { const x = await ler('/pastasSetor/' + CONT); return x.colocados && x.colocados[ID6] && x.colocados[ID6].p === PACOMP.id && x; });
  afirmar(pc.colocados[ID6].s === 1, 'Mover para guarda o processo na pasta escolhida, com o número do trâmite atual');
  await ana.locator('.pasta.pasta-pers', { hasText: 'Acompanhar' }).click();
  await linhaCI(ana).waitFor();
  await linhaCI(ana).dragTo(ana.locator('.pasta', { hasText: 'Caixa de Entrada' }));
  await toast(ana, '1 processo movido para “Caixa de Entrada”');
  await esperar(async () => (await ler('/pastasSetor/' + CONT)).colocados[ID6].p === 'entrada');
  await ana.locator('.pasta', { hasText: 'Caixa de Entrada' }).click();
  await linhaCI(ana).waitFor();
  ok('arrastar a linha até a aba devolve a CI à Caixa de Entrada, mesmo com a triagem (o movimento manual prevalece)');
  await linhaCI(ana).dragTo(ana.locator('.pasta.pasta-pers', { hasText: 'Comunicações' }));
  await toast(ana, '1 processo movido para “Comunicações”');
  await ana.locator('.pasta.pasta-pers', { hasText: 'Comunicações' }).click();
  await linhaCI(ana).waitFor();

  // informação de alguém de fora da caixa: o processo volta para a Caixa de Entrada, com o aviso
  await bruno.goto(BASE + '#/fluxos/' + encodeURIComponent(ID6));
  await barra(bruno, 'Adicionar informação').click();
  await dialogo(bruno).locator('textarea[name=texto]').fill('Segue também a relação do mês anterior.');
  await assinar(bruno, BRUNO.senha, 'Assinar e registrar');
  await toast(bruno, 'Informação registrada');
  f = await aguardarSeq(ID6, 2);
  afirmar(f.mov && f.mov.tipo === 'info' && f.mov.uid === BRUNO.uid && f.mov.seq === 2, 'a informação grava quem a acrescentou (marca da movimentação)');
  await ana.locator('.pasta', { hasText: 'Caixa de Entrada' }).click();
  await linhaCI(ana).locator('.etiqueta-voltou', { hasText: 'Informação nova' }).waitFor();
  ok('com informação nova de fora da caixa, a CI volta da pasta para a Caixa de Entrada do setor, com o aviso');
  await foto(ana, '26-informacao-nova');
  await linhaCI(ana).locator('.voltou-acao button', { hasText: 'devolver à pasta “Comunicações”' }).click();
  await toast(ana, '1 processo movido para “Comunicações”');
  await ana.locator('.pasta.pasta-pers', { hasText: 'Comunicações' }).click();
  await linhaCI(ana).waitFor();
  pc = await ler('/pastasSetor/' + CONT);
  afirmar(pc.colocados[ID6].p === PCOM.id && pc.colocados[ID6].s === 2, '“devolver à pasta” guarda a CI de novo, depois da informação');

  // rotina de outro setor (relatório mensal do almoxarifado, formulário livre): assunto próprio + pasta por assunto
  await ana.goto(BASE + '#/assuntos');
  await ana.click('button:has-text("+ Novo assunto")');
  d = dialogo(ana);
  await d.locator('input[name=nome]').fill('Relatório Almoxarifado');
  afirmar((await d.locator('select[name=layout] option:checked').textContent()) === 'Formulário livre (texto e campos)', 'o assunto novo nasce com o formato “Formulário livre” (o nome não se confunde com o assunto “Processo geral”)');
  await d.locator('button[type=submit]').click();
  await toast(ana, 'Assunto cadastrado');
  const ALMOX = await esperar(() => idPorNome('assuntos', 'Relatório Almoxarifado'));
  await ana.goto(BASE + '#/setores');
  await ana.locator('tr', { hasText: 'Contabilidade' }).locator('button', { hasText: 'Pastas' }).click();
  d = dialogo(ana);
  await d.locator('button', { hasText: '+ Nova pasta' }).click();
  dp = dialogo(ana);
  await dp.locator('input[name=nome]').fill('Almoxarifado');
  await dp.locator('.m-assuntos label.check', { hasText: 'Relatório Almoxarifado' }).locator('input').check();
  await dp.locator('.m-ugs label.check', { hasText: 'FMS' }).locator('input').check();
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await dp.locator('.dlg-erro', { hasText: 'do assunto “Relatório Almoxarifado” não têm UG' }).waitFor();
  ok('pasta de um assunto sem UG com UG marcada é recusada (esses processos nunca entrariam nela)');
  await dp.locator('.m-ugs label.check', { hasText: 'FMS' }).locator('input').uncheck();
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await d.locator('.pasta-item', { hasText: 'Triagem: assunto Relatório Almoxarifado' }).waitFor();
  await d.locator('button[type=submit]', { hasText: 'Salvar as pastas' }).click();
  await toast(ana, 'Pastas salvas');
  const PALM = await esperar(async () => (await ler('/pastasSetor/' + CONT)).pastas.find((x) => x.nome === 'Almoxarifado'));
  afirmar(PALM.assuntos.join() === ALMOX && !PALM.ugs.length, 'a pasta “Almoxarifado” fica gravada com a triagem pelo assunto');

  // a Liquidação abre o relatório e o envia ao setor Contabilidade e à contadora
  await eva.goto(BASE + '#/fluxos');
  await eva.click('button:has-text("+ Novo processo")');
  d = dialogo(eva);
  await d.locator('select[name=assunto]').selectOption({ label: 'Relatório Almoxarifado' });
  await d.locator('input[name=titulo]').fill('Almoxarifado Nov/2026');
  await d.locator('button[type=submit]').click();
  await eva.locator('h1', { hasText: 'Almoxarifado Nov/2026' }).waitFor();
  const IDA = decodeURIComponent(eva.url().split('#/fluxos/')[1]);
  await eva.locator('.proc-grid label.field', { hasText: 'Descrição' }).locator('textarea').fill('Encaminho o relatório mensal do almoxarifado.');
  await salvo(eva);
  await barra(eva, 'Enviar').click();
  await escolherDestino(eva, 'Contab', 'Contabilidade');
  d = dialogo(eva);
  await d.locator('.sel-destinos').first().locator('.sel-busca').fill('Ana');
  await d.locator('.sel-destinos').first().locator('.sug-item', { hasText: 'Ana Contadora' }).first().click();
  await assinar(eva, EVA.senha, 'Assinar e enviar');
  await toast(eva, 'Processo enviado');
  f = await aguardarSeq(IDA, 1);
  afirmar(f.assuntoId === ALMOX && f.ugId === '' && f.comSetores.join() === CONT && f.comUids.join() === ANA.uid, 'o relatório do almoxarifado (sem UG) chega ao setor Contabilidade e à contadora');

  // na caixa do setor, vai direto para a pasta; o “?” explica a triagem em cada pasta
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'CONT' }).click();
  const linhaAlm = ana.locator('tr.linha-fluxo', { hasText: 'Almoxarifado Nov/2026' });
  await ana.locator('.pasta', { hasText: 'Caixa de Entrada' }).click();
  await ana.locator('tr.linha-fluxo, .empty-state').first().waitFor();
  afirmar((await linhaAlm.count()) === 0, 'o relatório do almoxarifado não fica na Caixa de Entrada do setor');
  await ana.locator('.pasta.pasta-pers', { hasText: 'Almoxarifado' }).click();
  await linhaAlm.waitFor();
  ok('a triagem leva o relatório do almoxarifado para a pasta “Almoxarifado” da caixa do setor');
  await linhaAlm.locator('button.porque').click();
  d = dialogo(ana);
  await d.locator('.notice.info', { hasText: 'Está na pasta “Almoxarifado” pela triagem automática' }).waitFor();
  await d.locator('.porque-lista li.entra', { hasText: 'Almoxarifado' }).waitFor();
  await d.locator('.porque-lista li.fora', { hasText: 'Comunicações' }).locator('.help', { hasText: 'o assunto do processo é “Relatório Almoxarifado”, e a pasta pede o assunto “Comunicações (CI e ofício)”' }).waitFor();
  await d.locator('.porque-lista li.fora', { hasText: 'GAF – Saúde' }).locator('.help', { hasText: 'o processo foi aberto por Eva Liquidante, e a pasta pede aberto por Bruno Gerente' }).waitFor();
  await d.locator('.porque-lista li.fora', { hasText: 'Acompanhar' }).locator('.help', { hasText: 'organização manual' }).waitFor();
  await foto(ana, '27-por-que-esta-aqui');
  await d.locator('button', { hasText: 'Fechar' }).click();
  ok('o “?” da linha explica por que o processo está na pasta e por que não entra nas demais');

  // caixa pessoal: cada um organiza a sua; na caixa do setor, só o contador cria pastas
  await bruno.goto(BASE + '#/fluxos');
  await bruno.locator('.caixa-aba', { hasText: 'GAF-S' }).click();
  await bruno.locator('.pasta', { hasText: 'Caixa de Entrada' }).waitFor();
  afirmar((await bruno.locator('.pasta-config').count()) === 0, 'o gerente não cria pastas na caixa do setor');
  await bruno.locator('.caixa-aba', { hasText: 'Minha caixa' }).click();
  await bruno.locator('.pasta-config').click();
  d = dialogo(bruno);
  await d.locator('button', { hasText: '+ Nova pasta' }).click();
  dp = dialogo(bruno);
  await dp.locator('input[name=nome]').fill('Retenções');
  await dp.locator('.m-assuntos label.check', { hasText: 'Retenções do mês' }).locator('input').check();
  await dp.locator('.m-ugs label.check', { hasText: 'FMS' }).locator('input').check();
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await d.locator('.pasta-item', { hasText: 'Triagem: assunto Retenções do mês – EFD-Reinf e UG FMS' }).waitFor();
  await d.locator('button[type=submit]', { hasText: 'Salvar as pastas' }).click();
  await toast(bruno, 'Pastas salvas');
  const pb = await esperar(async () => { try { const x = await ler('/pastasUsuario/' + BRUNO.uid); return x.pastas && x.pastas.length === 1 && x; } catch (e) { return null; } });
  afirmar(pb.pastas[0].assuntos.join() === 'retencoes-reinf' && pb.pastas[0].ugs.join() === 'ugFMS', 'o gerente cria pastas na própria caixa, com triagem por assunto e UG');
  await bruno.locator('.pasta.pasta-pers', { hasText: 'Retenções' }).waitFor();
  ok('a pasta pessoal aparece logo depois da Caixa de Entrada');

  // retenções numa pasta da caixa do setor: o roteiro as manda ao contador da UG (caixa pessoal), e a tela avisa
  await ana.goto(BASE + '#/setores');
  await ana.locator('tr', { hasText: 'Contabilidade' }).locator('button', { hasText: 'Pastas' }).click();
  d = dialogo(ana);
  await d.locator('button', { hasText: '+ Nova pasta' }).click();
  dp = dialogo(ana);
  await dp.locator('input[name=nome]').fill('Retenções');
  afirmar((await dp.locator('.avisos-roteiro .help').count()) === 0, 'sem assunto marcado, o editor da pasta não mostra aviso de roteiro');
  await dp.locator('.m-assuntos label.check', { hasText: 'Retenções do mês' }).locator('input').check();
  await dp.locator('.avisos-roteiro .help', { hasText: 'vão para o contador responsável pela UG do processo, na caixa pessoal dele, e não para a caixa deste setor' }).waitFor();
  ok('ao marcar as retenções numa pasta do setor, o editor avisa que o roteiro as manda ao contador da UG, na caixa pessoal');
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await d.locator('.pasta-item', { hasText: 'Retenções' }).locator('.help.aviso-inline', { hasText: 'na caixa pessoal dele' }).waitFor();
  ok('a lista de pastas do setor destaca a pasta cujo assunto vai, pelo roteiro, para outra caixa');
  await d.locator('button[type=submit]', { hasText: 'Salvar as pastas' }).click();
  await toast(ana, 'Pastas salvas');
  await esperar(async () => (await ler('/pastasSetor/' + CONT)).pastas.some((x) => x.nome === 'Retenções'));

  // o rascunho da Liquidação (retenções da FME) aparece como "ainda não enviado", com o destino do roteiro
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'CONT' }).click();
  await ana.locator('.pasta.pasta-pers', { hasText: 'Retenções' }).click();
  await ana.locator('.empty-state', { hasText: 'Nenhum processo nesta pasta' }).locator('.help', { hasText: 'Triagem: assunto Retenções do mês – EFD-Reinf' }).waitFor();
  const fora = ana.locator('details.fora-pasta[open]');
  await fora.locator('li', { hasText: 'FME' }).locator('.help', { hasText: 'Ainda é rascunho de Eva Liquidante: não foi enviado. Pelo roteiro, irá para você, na sua caixa pessoal' }).waitFor();
  ok('a pasta vazia lista o rascunho das retenções que combina com ela e diz para onde o roteiro o mandará');

  // a Liquidação envia ao destino sugerido (a contadora da UG): fica na caixa pessoal dela, não na do setor
  await eva.goto(BASE + '#/fluxos/' + IDE);
  await eva.locator('label.field', { hasText: 'Nº da CI' }).locator('input').fill('046/2026');
  for (const c of await eva.locator('.proc-grid label.check input[type=checkbox]').all()) await c.check();
  await salvo(eva);
  await eva.locator('section.card:has(h2:text-is("Anexos"))').locator('input[type=file]').first().setInputFiles({ name: 'retencoes-10-2026-fme.pdf', mimeType: 'application/pdf', buffer: PDF });
  await eva.locator('.lista-anexos li', { hasText: 'retencoes-10-2026-fme.pdf' }).waitFor();
  await eva.locator('.verificacao .n-ok', { hasText: 'Tudo preenchido' }).waitFor();
  await barra(eva, 'Enviar').click();
  d = dialogo(eva);
  await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: 'Ana Contadora' }).waitFor();
  await assinar(eva, EVA.senha, 'Assinar e enviar');
  await toast(eva, 'Processo enviado');
  f = await aguardarSeq(IDE, 1);
  afirmar(f.status === 'tramitando' && f.comUids.join() === ANA.uid && !(f.comSetores || []).length, 'as retenções vão ao contador da UG (caixa pessoal), como no roteiro, e não ao setor');
  await fora.locator('li', { hasText: 'FME' }).locator('.help', { hasText: 'Está com você, na sua caixa pessoal (“Minha caixa”), e não na caixa deste setor: foi enviado a você, e não ao setor' }).waitFor();
  await fora.locator('.help.aviso-inline', { hasText: 'Pelo roteiro, os processos do assunto “Retenções do mês – EFD-Reinf” vão para o contador responsável pela UG' }).waitFor();
  await foto(ana, '28-fora-da-pasta');
  ok('a pasta do setor diz onde está o processo das retenções (na caixa pessoal da contadora) e por quê (o roteiro)');

  // a solução: a mesma pasta na caixa pessoal de quem recebe as retenções
  await ana.locator('.caixa-aba', { hasText: 'Minha caixa' }).click();
  await ana.locator('.pasta', { hasText: 'Caixa de Entrada' }).click();
  await ana.locator('tr.linha-fluxo', { hasText: 'FME' }).waitFor();
  await ana.locator('.pasta-config').click();
  d = dialogo(ana);
  await d.locator('button', { hasText: '+ Nova pasta' }).click();
  dp = dialogo(ana);
  await dp.locator('input[name=nome]').fill('Retenções');
  await dp.locator('.m-assuntos label.check', { hasText: 'Retenções do mês' }).locator('input').check();
  afirmar((await dp.locator('.avisos-roteiro .help').count()) === 0, 'na caixa pessoal de quem recebe as retenções, a pasta não tem aviso de roteiro');
  await dp.locator('button[type=submit]', { hasText: 'Aplicar' }).click();
  await d.locator('button[type=submit]', { hasText: 'Salvar as pastas' }).click();
  await toast(ana, 'Pastas salvas');
  await ana.locator('.pasta.pasta-pers', { hasText: 'Retenções' }).click();
  await ana.locator('tr.linha-fluxo', { hasText: 'FME' }).waitFor();
  ok('com a pasta na caixa pessoal da contadora, as retenções caem nela pela triagem');

  // ===== 12. Exclusão de processos e modo homologação (só o contador) =====
  console.log('Exclusão e modo homologação');
  const existe = async (caminho) => { try { await rest('GET', caminho); return true; } catch (e) { return false; } };
  async function listar(caminho) {
    let todos = [], token = '';
    do {
      const r = await rest('GET', `${caminho}?pageSize=300${token ? '&pageToken=' + encodeURIComponent(token) : ''}`);
      todos = todos.concat(r.documents || []);
      token = r.nextPageToken || '';
    } while (token);
    return todos;
  }
  const logsDo = async (tipo) => (await listar('/logs')).filter((x) => x.fields.tipo && leitura(x.fields.tipo) === tipo).map((x) => Object.fromEntries(Object.entries(x.fields).map(([k, v]) => [k, leitura(v)])));
  const linhaDe = (page, id) => page.locator(`tr.linha-fluxo:has(a[href="#/fluxos/${id}"])`);

  // fora do modo homologação: o contador exclui o rascunho que nunca foi enviado, e só ele
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Novo processo")');
  d = dialogo(bruno);
  await d.locator('select[name=assunto]').selectOption({ label: 'Processo geral (documentos e despachos)' });
  await d.locator('input[name=titulo]').fill('Rascunho de teste para excluir');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Rascunho de teste para excluir' }).waitFor();
  const IDR = decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
  await bruno.goto(BASE + '#/fluxos');
  await bruno.locator('tr.linha-fluxo, .empty-state').first().waitFor();
  afirmar((await bruno.locator('.homolog-off, .homolog-on').count()) === 0 && (await bruno.locator('button.excluir').count()) === 0, 'o gerente não vê o modo homologação nem o botão Excluir');

  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'Todos os processos' }).click();
  await linhaDe(ana, IDR).waitFor();
  await ana.locator('.homolog-off button', { hasText: 'Modo homologação…' }).waitFor();
  afirmar((await linhaDe(ana, IDE).locator('button.excluir').count()) === 0, 'fora do modo homologação, processo já enviado não tem o botão Excluir');
  await linhaDe(ana, IDR).locator('button.excluir').click();
  d = dialogo(ana);
  await d.locator('.excl-lista li', { hasText: 'Rascunho de teste para excluir' }).waitFor();
  await assinar(ana, 'senha-errada', 'Excluir definitivamente');
  await d.locator('.dlg-erro', { hasText: 'Senha incorreta' }).waitFor();
  afirmar(await existe('/fluxos/' + IDR), 'com a senha errada, nada é excluído');
  await assinar(ana, ANA.senha, 'Excluir definitivamente');
  await toast(ana, 'Processo excluído');
  await esperar(async () => !(await existe('/fluxos/' + IDR)));
  await linhaDe(ana, IDR).waitFor({ state: 'detached' });
  const lr = await logsDo('fluxo_excluido');
  afirmar(lr.some((x) => x.fluxoId === IDR && x.uid === ANA.uid), 'o contador exclui o rascunho nunca enviado (com a senha), e fica o registro no log');

  // liga o modo homologação
  await ana.locator('.homolog-off button', { hasText: 'Modo homologação…' }).click();
  d = dialogo(ana);
  await d.locator('button[type=submit]', { hasText: 'Ligar' }).click();
  await ana.locator('.homolog-on', { hasText: 'Modo homologação ligado' }).waitFor();
  await esperar(async () => { try { return (await ler('/sistema/fluxos')).homologacao === true; } catch (e) { return false; } });
  await linhaDe(ana, IDE).locator('button.excluir').waitFor();
  await foto(ana, '29-modo-homologacao');
  ok('o contador liga o modo homologação, e os processos já enviados ganham o botão Excluir');

  // exclui um processo tramitado pela página dele (com trâmites, recebimento e anexo)
  await ana.goto(BASE + '#/fluxos/' + IDE);
  await aguardarSeq(IDE, 2); // o recebimento automático da contadora
  afirmar((await listar(`/fluxos/${IDE}/arquivos`)).length > 0 && (await listar(`/fluxos/${IDE}/tramites`)).length === 3, 'o processo das retenções tem anexo e três trâmites (abertura, envio e recebimento)');
  await menu(ana, 'Mais', 'Excluir o processo…');
  d = dialogo(ana);
  await d.locator('.notice.warn', { hasText: 'Exclusão definitiva' }).waitFor();
  await foto(ana, '30-excluir-processo');
  await assinar(ana, ANA.senha, 'Excluir definitivamente');
  await toast(ana, 'Processo excluído');
  await ana.waitForURL((url) => url.hash === '#/fluxos');
  await esperar(async () => !(await existe('/fluxos/' + IDE)));
  afirmar(!(await listar(`/fluxos/${IDE}/tramites`)).length && !(await listar(`/fluxos/${IDE}/arquivos`)).length && !(await listar(`/fluxos/${IDE}/vistas`)).length,
    'excluir pela página do processo apaga também os trâmites, os anexos e as visualizações');

  // seleção em lote
  await ana.locator('.caixa-aba', { hasText: 'Todos os processos' }).click();
  await linhaDe(ana, ID2).locator('td.col-sel input').check();
  await linhaDe(ana, ID3).locator('td.col-sel input').check();
  await ana.locator('.lote button.excluir-lote').click();
  d = dialogo(ana);
  afirmar((await d.locator('.excl-lista li').count()) === 2, 'o lote mostra os dois processos que serão excluídos');
  await assinar(ana, ANA.senha, 'Excluir definitivamente');
  await toast(ana, '2 processos excluídos');
  await esperar(async () => !(await existe('/fluxos/' + ID2)) && !(await existe('/fluxos/' + ID3)));
  ok('a seleção em lote exclui os processos marcados');

  // esvaziar uma pasta da caixa do setor
  await ana.locator('.caixa-aba', { hasText: 'CONT' }).click();
  await ana.locator('.pasta.pasta-pers', { hasText: 'Comunicações' }).click();
  await linhaDe(ana, ID6).waitFor();
  const nCom = await ana.locator('tr.linha-fluxo').count();
  await ana.locator('.esvaziar-barra button.esvaziar', { hasText: `Esvaziar esta pasta (${nCom})` }).click();
  d = dialogo(ana);
  await d.locator('h2', { hasText: 'Esvaziar “Comunicações”' }).waitFor();
  await assinar(ana, ANA.senha, 'Excluir definitivamente');
  await toast(ana, nCom === 1 ? 'Processo excluído' : `${nCom} processos excluídos`);
  await esperar(async () => !(await existe('/fluxos/' + ID6)));
  await ana.locator('.empty-state', { hasText: 'Nenhum processo nesta pasta' }).waitFor();
  ok(`“Esvaziar esta pasta” exclui os ${nCom} processo(s) da pasta “Comunicações” da caixa do setor`);

  // setores de teste
  await gravar('/setores/teste', { nome: 'Setor de Teste', abrev: 'TST', ativo: true, superior: '', membros: [], membrosUids: [] });
  await gravar('/setores/teste2', { nome: 'Núcleo de Teste', abrev: 'NTS', ativo: true, superior: 'teste', membros: [], membrosUids: [] });
  await ana.goto(BASE + '#/setores');
  const btnTeste = ana.locator('button[title="Excluir o setor Setor de Teste (setor de teste, sem processos)"]');
  await btnTeste.click();
  await dialogo(ana).locator('.notice.warn', { hasText: 'O setor Núcleo de Teste está subordinado a este e passa ao topo da estrutura' }).waitFor();
  await assinar(ana, ANA.senha, 'Excluir');
  await toast(ana, 'Setor Setor de Teste excluído');
  await esperar(async () => !(await existe('/setores/teste')));
  await btnTeste.waitFor({ state: 'detached' });
  afirmar((await logsDo('setor_excluido')).some((x) => x.uid === ANA.uid), 'o contador exclui um setor de teste sem processos, com registro no log');
  afirmar((await ler('/setores/teste2')).superior === '', 'o setor subordinado ao excluído passa ao topo da estrutura');
  await rest('DELETE', '/setores/teste2');
  await ana.locator('tr', { hasText: 'Contabilidade' }).locator('button.danger', { hasText: 'Excluir' }).click();
  await assinar(ana, ANA.senha, 'Excluir');
  d = dialogo(ana);
  await d.locator('.dlg-erro', { hasText: 'O setor aparece em' }).waitFor();
  await d.locator('button', { hasText: 'Cancelar' }).click();
  afirmar(await existe('/setores/' + CONT), 'setor que aparece em processos não é excluído (a tela diz para excluir os processos antes ou desativar o setor)');

  // limpar toda a homologação, zerando a numeração
  const chavesNum = (await listar('/comNum')).map((x) => x.name.split('/').pop());
  afirmar(chavesNum.length > 0 && (await listar('/fluxosNum')).length > 0, 'antes da limpeza há numeração de processos e de comunicações');
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.homolog-on button', { hasText: 'Limpar toda a homologação…' }).click();
  d = dialogo(ana);
  await d.locator('input[name=confirma]').fill('limpa');
  await assinar(ana, ANA.senha, 'Limpar toda a homologação');
  await d.locator('.dlg-erro', { hasText: 'Digite LIMPAR' }).waitFor();
  await d.locator('input[name=confirma]').fill('LIMPAR');
  await foto(ana, '31-limpar-homologacao');
  await assinar(ana, ANA.senha, 'Limpar toda a homologação');
  await ana.locator('.toast', { hasText: 'Homologação limpa' }).first().waitFor({ timeout: 90000 });
  await esperar(async () => !(await listar('/fluxos')).length && !(await listar('/fluxosNum')).length && !(await listar('/comNum')).length, 30000);
  for (const k of chavesNum) afirmar(!(await listar(`/comNum/${k}/usados`)).length, `a numeração ${k} foi zerada (com os números usados)`);
  afirmar((await logsDo('fluxos_limpeza')).length === 1 && (await logsDo('numeracao_zerada')).length === 1, 'a limpeza e a numeração zerada ficam registradas no log');
  const pcLimpa = await ler('/pastasSetor/' + CONT);
  afirmar(!Object.keys(pcLimpa.colocados || {}).length && pcLimpa.pastas.length > 0, 'as pastas do setor continuam, sem os processos movidos');
  await ana.locator('.caixa-aba', { hasText: 'Todos os processos' }).click();
  await ana.locator('.empty-state').waitFor();
  ok('“Limpar toda a homologação” exclui todos os processos e comunicações');

  // depois da limpeza, a numeração recomeça
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Novo processo")');
  d = dialogo(bruno);
  await d.locator('select[name=assunto]').selectOption({ label: 'Processo geral (documentos e despachos)' });
  await d.locator('input[name=titulo]').fill('Primeiro processo depois da limpeza');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Primeiro processo depois da limpeza' }).waitFor();
  f = await esperar(async () => { try { return await fluxo(`${ANO}-1`); } catch (e) { return null; } });
  afirmar(f.numero === 1 && f.titulo === 'Primeiro processo depois da limpeza', 'com a numeração zerada, o próximo processo volta a ser o nº 1 do ano');

  // desliga o modo homologação (produção)
  await ana.locator('.homolog-on button', { hasText: 'Desligar (produção)' }).click();
  d = dialogo(ana);
  await d.locator('button[type=submit]', { hasText: 'Desligar' }).click();
  await ana.locator('.homolog-off').waitFor();
  await esperar(async () => (await ler('/sistema/fluxos')).homologacao === false);
  afirmar((await logsDo('fluxos_homologacao')).length === 2, 'o contador desliga o modo homologação; ligar e desligar ficam no log');

  // ===== 13. Balancete mensal: assinatura do ordenador, carimbos, visualizador e conferência pública =====
  console.log('Balancete mensal: ordenador, assinaturas, carimbos e conferência pública');
  const obj = (x) => Object.fromEntries(Object.entries(x.fields || {}).map(([k, v]) => [k, leitura(v)]));
  const tramitesDe = async (id) => (await listar(`/fluxos/${id}/tramites`)).map(obj).sort((a, b) => a.seq - b.seq);
  const arquivosDe = async (id) => (await listar(`/fluxos/${id}/arquivos`)).map((x) => Object.assign(obj(x), { id: x.name.split('/').pop() }));
  const A_COD = (c) => String(c).replace(/(.{4})(?=.)/g, '$1-');
  const sobrepoe = (a, b) => a.p === b.p && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  await criarConta(ELISA);

  // o contador vincula o login da ordenadora à UG
  await ana.goto(BASE + '#/ugs');
  await ana.locator('tr', { hasText: 'Fundo Municipal de Saúde' }).locator('button', { hasText: 'Editar' }).click();
  d = dialogo(ana);
  const selOrd = d.locator('select[name=ordenadorUid]');
  afirmar((await selOrd.locator('option').nth(1).textContent()).startsWith(ELISA.nome), 'no cadastro da UG, quem tem o perfil “Ordenador de despesa” vem primeiro na escolha do login do ordenador');
  await selOrd.selectOption(ELISA.uid);
  afirmar((await d.locator('input[name=ordenadorNome]').inputValue()) === ELISA.nome, 'escolher o login preenche o nome do ordenador');
  await d.locator('input[name=ordenadorCargo]').fill(ELISA.cargo);
  await d.locator('button[type=submit]', { hasText: 'Salvar alterações' }).click();
  await toast(ana, 'UG atualizada');
  const gFMS = await esperar(async () => { const g = await ler('/ugs/ugFMS'); return g.ordenadorUid === ELISA.uid && g; });
  afirmar(gFMS.ordenadorNome === ELISA.nome && gFMS.ordenadorCargo === ELISA.cargo, 'a UG FMS fica vinculada ao login da ordenadora, com nome e cargo');

  // assunto do balancete e modelos de carimbo, instalados pela tela
  await ana.goto(BASE + '#/assuntos');
  await ana.locator('button', { hasText: 'Instalar modelo: Balancete mensal' }).click();
  await toast(ana, 'Balancete mensal – assinatura do ordenador');
  const asBal = await esperar(async () => { try { return await ler('/assuntos/balancete-mensal'); } catch (e) { return null; } });
  afirmar(asBal.layout === 'balancete' && asBal.aberturaContadores === true && asBal.exigeAnexo === true && asBal.roteiro.length === 2
    && asBal.roteiro[0].destino.tipo === 'ug_ordenador' && asBal.roteiro[0].assinar === true && asBal.roteiro[0].papel === 'Ordenador de despesa'
    && asBal.roteiro[1].destino.tipo === 'ug_contador' && asBal.roteiro[1].arquivar === true, 'modelo do balancete instalado: abrem os contadores; etapa 1 = ordenador da UG, com pedido de assinatura; etapa 2 = contador, arquivar');
  await ana.locator('tr', { hasText: 'Balancete mensal – assinatura do ordenador' }).locator('td', { hasText: 'contadores' }).waitFor();
  ok('a lista de assuntos mostra que o balancete só é aberto pelos contadores');
  await ana.goto(BASE + '#/carimbos');
  await ana.locator('button', { hasText: 'Instalar modelos padrão' }).click();
  await toast(ana, 'modelo(s) instalado(s)');
  await esperar(async () => (await listar('/modelosCarimbo')).length === 4);
  await ana.locator('tr', { hasText: 'Confere com o original' }).waitFor();
  afirmar((await ler('/modelosCarimbo/conferido')).titulo === 'CONFERIDO' && (await ana.locator('.previa-carimbo').count()) >= 4, 'os quatro modelos de carimbo (RECEBIDO, CONFERIDO, CONFERE COM O ORIGINAL e VISTO) são instalados, com prévia');

  // carimbo de assinatura (como o de almofada): a contadora monta o seu e o da ordenadora, pela página Carimbos
  const CRC = 'CRC-MS 000000/O-0';
  const secMeu = ana.locator('section.carimbo-meu');
  await secMeu.locator('button', { hasText: 'Montar meu carimbo' }).click();
  d = dialogo(ana);
  await d.locator('h2', { hasText: 'Meu carimbo de assinatura' }).waitFor();
  const linhasC = d.locator('.carimbo-linha input[type=text]');
  afirmar((await linhasC.count()) === 2 && (await linhasC.nth(0).inputValue()) === ANA.nome && (await linhasC.nth(1).inputValue()) === 'Contadora', 'o editor começa com o carimbo padrão: o nome e o cargo no setor');
  await d.locator('button', { hasText: '+ Linha' }).click();
  await linhasC.nth(2).fill(CRC);
  await d.locator('select[aria-label="Borda"]').selectOption('dupla');
  await d.locator('select[aria-label="Cor da tinta"]').selectOption({ label: 'Preto' });
  await d.locator('.previa-carimbo-caixa svg text', { hasText: CRC }).waitFor();
  await foto(ana, '32a-meu-carimbo');
  await d.locator('button[type=submit]', { hasText: 'Salvar o carimbo' }).click();
  await toast(ana, 'Carimbo salvo');
  const cAna = await esperar(async () => { try { return await ler('/carimbosPessoais/' + ANA.uid); } catch (e) { return null; } });
  afirmar(cAna.linhas.length === 3 && cAna.linhas[0].t === ANA.nome && cAna.linhas[0].negrito === true && cAna.linhas[2].t === CRC && cAna.borda === 'dupla' && cAna.cor === '#111111' && cAna.atualizadoPor === ANA.uid,
    'o carimbo da contadora (nome em negrito, cargo e registro no CRC, borda dupla, tinta preta) é gravado');
  await secMeu.locator('button', { hasText: 'Editar meu carimbo' }).waitFor();
  const linhaElisa = ana.locator('.tab-carimbos tr', { hasText: ELISA.nome });
  await linhaElisa.locator('button', { hasText: 'Montar' }).click();
  d = dialogo(ana);
  await d.locator('h2', { hasText: `Carimbo de assinatura – ${ELISA.nome}` }).waitFor();
  afirmar((await d.locator('.carimbo-linha input[type=text]').nth(1).inputValue()) === ELISA.cargo, 'para a ordenadora, o carimbo padrão traz o cargo de ordenador da UG');
  await d.locator('button', { hasText: '+ Linha' }).click();
  await d.locator('.carimbo-linha input[type=text]').nth(2).fill('Ordenadora de Despesa');
  await d.locator('label.check', { hasText: 'QR code de conferência' }).locator('input').check();
  await d.locator('button[type=submit]', { hasText: 'Salvar o carimbo' }).click();
  await toast(ana, `Carimbo de ${ELISA.nome} salvo`);
  const cEl = await esperar(async () => { try { return await ler('/carimbosPessoais/' + ELISA.uid); } catch (e) { return null; } });
  afirmar(cEl.linhas.map((l) => l.t).join('|') === [ELISA.nome, ELISA.cargo, 'Ordenadora de Despesa'].join('|') && cEl.qr === true && cEl.atualizadoPor === ANA.uid
    && (await listar('/logs')).map(obj).some((l) => l.tipo === 'carimbo_pessoal_salvo' && l.alvoUid === ELISA.uid),
    'o contador monta o carimbo da ordenadora (com QR code), e isso fica no log de auditoria');
  await linhaElisa.locator('.previa-carimbo svg').waitFor();
  await foto(ana, '32-carimbos');

  // o gerente de GAF não abre o balancete
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Novo processo")');
  d = dialogo(bruno);
  await d.locator('.notice.restritos', { hasText: 'Balancete mensal – assinatura do ordenador' }).waitFor();
  afirmar((await d.locator('select[name=assunto] option', { hasText: 'Balancete' }).count()) === 0 && (await d.locator('.notice.restritos', { hasText: 'os contadores' }).count()) === 1, 'o gerente não abre o balancete (só os contadores), e o “Novo processo” diz por quê');
  await d.locator('button', { hasText: 'Cancelar' }).click();

  // o contador abre o balancete da FMS, anexa o PDF e o assina no visualizador
  await ana.goto(BASE + '#/fluxos');
  await ana.click('button:has-text("+ Novo processo")');
  d = dialogo(ana);
  await d.locator('select[name=assunto]').selectOption({ label: 'Balancete mensal – assinatura do ordenador' });
  await d.getByText('Unidade gestora do balancete').waitFor();
  await d.locator('select[name=ug]').selectOption('ugFMS');
  await d.locator('input[name=competencia]').fill(COMP);
  await d.locator('button[type=submit]').click();
  await ana.locator('h1', { hasText: 'Balancete 11/2026 – FMS' }).waitFor();
  const IDB = decodeURIComponent(ana.url().split('#/fluxos/')[1]);
  f = await fluxo(IDB);
  afirmar(f.layout === 'balancete' && f.ugId === 'ugFMS' && f.competencia === COMP && f.status === 'rascunho' && /Encaminho a Vossa Senhoria o balancete/.test(JSON.parse(f.dadosJSON).texto), 'balancete aberto pelo contador, com a mensagem ao ordenador já redigida');
  const BAL = await pdfReal(2);
  await ana.locator('section.card:has(h2:text-is("Anexos"))').locator('input[type=file]').first().setInputFiles({ name: 'balancete-11-2026-fms.pdf', mimeType: 'application/pdf', buffer: BAL });
  const liOrig = (page) => page.locator('.lista-anexos > li').filter({ hasText: 'balancete-11-2026-fms.pdf' }).filter({ hasNotText: 'Versão assinada' });
  await liOrig(ana).waitFor();
  await ana.locator('.verificacao .n-ok', { hasText: 'Tudo preenchido' }).waitFor();
  await liOrig(ana).locator('button', { hasText: 'Visualizar' }).click();
  const vis = ana.locator('.vis');
  await vis.locator('.vis-folha').nth(1).waitFor();
  afirmar((await vis.locator('.vis-folha').count()) === 2 && (await vis.locator('.vis-fl', { hasText: 'Fl. 2/2' }).count()) === 1, 'o visualizador abre o PDF (pdf.js) com as folhas numeradas');
  await vis.locator('.vis-aba', { hasText: /^Assinar$/ }).click();
  await vis.locator('.vis-folha[data-pg="1"] .vis-marca.nova.assinatura').waitFor();
  afirmar((await vis.locator('.vis-painel input[list=vis-papeis]').inputValue()) === 'Contador responsável', 'antes de assinar, o selo aparece na última folha, e o papel sugerido é “Contador responsável” (contador da UG)');
  afirmar((await vis.locator('.vis-folha[data-pg="1"] .vis-marca.nova.pessoal svg text', { hasText: CRC }).count()) === 1 && (await vis.locator('.vis-meu-carimbo svg text', { hasText: CRC }).count()) === 1
    && (await vis.locator('.vis-painel button', { hasText: 'Editar meu carimbo' }).count()) === 1, 'o visualizador mostra o carimbo da contadora na folha e no painel, com “Editar meu carimbo”');
  await foto(ana, '33-visualizador-assinar');
  await vis.locator('.vis-painel input[type=password]').fill(ANA.senha);
  await vis.locator('.vis-painel button', { hasText: 'Assinar com a senha' }).click();
  await toast(ana, 'Documento assinado');
  f = await aguardarSeq(IDB, 1);
  const tA = (await tramitesDe(IDB)).find((t) => t.seq === 1);
  const exA = JSON.parse(tA.extraJSON).assina;
  afirmar(tA.tipo === 'assinatura' && tA.uid === ANA.uid && exA.papel === 'Contador responsável' && exA.sha256 === sha(BAL) && exA.pos.p === 1 && f.status === 'rascunho', 'a assinatura do contador é um trâmite selado, com o SHA-256 do documento e a posição na última folha');
  afirmar(exA.carimbo && exA.carimbo.linhas[2].t === CRC && exA.carimbo.borda === 'dupla' && exA.pos.w !== 214, 'a assinatura leva o carimbo da contadora (com o CRC), no tamanho do carimbo');
  const confA = await ler('/conferencias/' + exA.codigo);
  afirmar(confA.tipo === 'assinatura' && confA.nome === ANA.nome && confA.sha256 === sha(BAL) && confA.fluxoId === IDB && confA.selo === tA.hash, 'a conferência pública (código e QR) é gravada junto com o trâmite');
  await vis.locator('.vis-marca.assinatura:not(.nova)').waitFor();

  // versão assinada no gov.br / ICP-Brasil (PAdES), juntada pelo visualizador
  await vis.locator('.vis-aba', { hasText: /^Assinar$/ }).click();
  await vis.locator('.notice.info', { hasText: 'Você assinou este documento' }).waitFor();
  await vis.locator('.vis-icp summary').click();
  const entICP = vis.locator('.vis-icp input[type=file]');
  await entICP.setInputFiles({ name: 'balancete-sem-assinatura.pdf', mimeType: 'application/pdf', buffer: BAL });
  await vis.locator('.vis-icp .n-erro', { hasText: 'não tem assinatura digital' }).waitFor();
  ok('um PDF sem assinatura digital é recusado como versão assinada no gov.br/ICP-Brasil');
  const ICP = pdfAssinadoICP();
  await entICP.setInputFiles({ name: 'balancete-assinado-govbr.pdf', mimeType: 'application/pdf', buffer: ICP });
  await vis.locator('.vis-icp .notice.info', { hasText: 'Versão assinada juntada' }).waitFor();
  afirmar((await vis.locator('.vis-icp .pades .ok-inline', { hasText: 'está íntegro' }).count()) === 1 && (await vis.locator('.vis-icp .pades .ok-inline', { hasText: 'confere com a chave do certificado' }).count()) === 1
    && (await vis.locator('.vis-icp .pades', { hasText: 'ASSINANTE DE TESTE' }).count()) === 1, 'a assinatura PAdES do PDF é lida no navegador: assinante, conteúdo íntegro e assinatura conferida com a chave do certificado');
  await foto(ana, '34-versao-icp');
  const versao = await esperar(async () => (await arquivosDe(IDB)).find((x) => x.versaoDe));
  afirmar(versao.sha256 === sha(ICP) && versao.icp.integra === true && /ASSINANTE DE TESTE \(ICP-Brasil\)/.test(versao.icp.assinantes) && versao.tramite === null, 'a versão assinada fica anexada ao processo, ligada ao original, aguardando o selo do próximo trâmite');
  await vis.locator('button', { hasText: '✕ Fechar' }).click();
  await vis.waitFor({ state: 'detached' });
  await ana.locator('.lista-anexos > li .anexo-assin', { hasText: 'Versão assinada (gov.br/ICP-Brasil)' }).waitFor();

  // envio à ordenadora com o pedido de assinatura marcado pelo roteiro
  await barra(ana, 'Enviar').click();
  d = dialogo(ana);
  await d.locator('.sug-roteiro', { hasText: ELISA.nome }).waitFor();
  const bp = d.locator('.bloco-pedido');
  afirmar(await bp.locator('input[name=pedirAssinatura]').isChecked() && (await bp.locator(`input[aria-label="Papel de ${ELISA.nome}"]`).inputValue()) === 'Ordenador de despesa', 'ao enviar, o roteiro sugere a ordenadora e já marca o pedido de assinatura como “Ordenador de despesa”');
  afirmar(await bp.locator('label.check', { hasText: 'balancete-11-2026-fms.pdf' }).locator('input').isChecked() && !(await bp.locator('label.check', { hasText: 'balancete-assinado-govbr.pdf' }).locator('input').isChecked()), 'o pedido marca o balancete, e não a versão já assinada no gov.br');
  await foto(ana, '35-envio-com-pedido');
  await assinar(ana, ANA.senha, 'Assinar e enviar');
  await toast(ana, 'Processo enviado');
  f = await aguardarSeq(IDB, 2);
  afirmar(f.status === 'tramitando' && f.etapa === 1 && f.emCaixaDe.join() === ELISA.uid && (f.assinar || []).join() === ELISA.uid && f.acesso.includes(ELISA.uid), 'balancete enviado à ordenadora, que fica na lista de quem deve assinar');
  const arqsEnv = await arquivosDe(IDB);
  afirmar(arqsEnv.find((x) => !x.versaoDe).tramite === 1 && arqsEnv.find((x) => x.versaoDe).tramite === 2, 'o balancete foi selado pela própria assinatura (trâmite 1), e a versão assinada no gov.br, pelo envio');

  // a ordenadora: só os Fluxos; assina em lote pela aba “Para assinar” e devolve ao contador
  // a ordenadora usa uma tela com escala de 125% (comum no Windows): o visualizador precisa desenhar as folhas do tamanho certo
  const elisa = await novaPagina(browser, 'elisa', { deviceScaleFactor: 1.25 });
  await entrar(elisa, ELISA);
  await elisa.waitForURL((url) => url.hash === '#/fluxos');
  afirmar((await elisa.locator('.topnav a', { hasText: /^(Relatórios|Acompanhamento|Timbrados)$/ }).count()) === 0 && (await elisa.locator('.topnav a', { hasText: /^Carimbos$/ }).count()) === 1, 'a ordenadora vê só os Fluxos e a página Carimbos (sem Relatórios, Acompanhamento e Timbrados)');
  await elisa.goto(BASE + '#/carimbos');
  await elisa.locator('section.carimbo-meu svg text', { hasText: 'Ordenadora de Despesa' }).waitFor();
  afirmar((await elisa.locator('section.carimbo-meu button', { hasText: 'Editar meu carimbo' }).count()) === 1 && (await elisa.locator('.tab-carimbos').count()) === 0 && (await elisa.locator('button', { hasText: '+ Novo modelo' }).count()) === 0,
    'a ordenadora vê o carimbo que o contador montou para ela e pode editá-lo; não vê os carimbos das outras pessoas nem os modelos');
  afirmar((await elisa.locator('section.carimbo-meu a.link-certificado[href="#/certificado"]').count()) === 1, 'a página Carimbos oferece “Testar meu certificado digital (ICP-Brasil)”');
  await elisa.goto(BASE + '#/fluxos');
  const abaAss = elisa.locator('.pasta-assinar');
  await abaAss.locator('.badge', { hasText: '1' }).waitFor();
  ok('a aba “✍ Para assinar” mostra o balancete à espera da assinatura');
  await abaAss.click();
  await linhaDe(elisa, IDB).waitFor();
  await foto(elisa, '36-para-assinar');
  await linhaDe(elisa, IDB).locator('td.col-sel input').check();
  await elisa.locator('.lote button.assinar-lote').click();
  d = dialogo(elisa);
  await d.locator('h2', { hasText: 'Assinar 1 documento(s)' }).waitFor();
  afirmar((await d.locator('input[name=cargo]').inputValue()) === ELISA.cargo && (await d.locator('.lote-docs li', { hasText: 'como Ordenador de despesa' }).count()) >= 1 && await d.locator('input[name=devolver]').isChecked(),
    'o lote lista o documento e o papel pedido, traz o cargo da ordenadora na UG e já marca “devolver a quem pediu”');
  await d.locator('.lote-carimbo svg text', { hasText: 'Ordenadora de Despesa' }).waitFor();
  ok('o lote mostra o carimbo de assinatura da ordenadora');
  await foto(elisa, '37-assinar-lote');
  await assinar(elisa, ELISA.senha, 'Assinar 1 documento(s)');
  d = dialogo(elisa);
  await d.locator('h2', { hasText: 'Assinatura em lote' }).waitFor();
  afirmar((await d.locator('.notice', { hasText: '1 documento(s) assinado(s).' }).count()) === 1 && (await d.locator('li', { hasText: `encaminhado a ${ANA.nome}` }).count()) === 1, 'a assinatura em lote assina com uma só senha e encaminha o balancete de volta ao contador (etapa seguinte do roteiro)');
  await d.locator('button', { hasText: 'Fechar' }).click();
  f = await esperar(async () => { const x = await fluxo(IDB); return x.emCaixaDe.join() === ANA.uid && !(x.assinar || []).length && x; });
  let tsB = await tramitesDe(IDB);
  const tE = tsB.find((t) => t.tipo === 'assinatura' && t.uid === ELISA.uid);
  const exE = JSON.parse(tE.extraJSON).assina;
  afirmar(exE.carimbo && exE.carimbo.qr === true && exE.carimbo.linhas[2].t === 'Ordenadora de Despesa', 'a assinatura em lote leva o carimbo da ordenadora (com o QR code)');
  afirmar(exE.papel === 'Ordenador de despesa' && tE.cargo === ELISA.cargo && exE.sha256 === sha(BAL) && exE.pos.p === 1 && !sobrepoe(exE.pos, exA.pos) && f.etapa === 2
    && tsB.some((t) => t.tipo === 'encaminhamento' && t.uid === ELISA.uid && t.seq === tE.seq + 1), 'a assinatura da ordenadora vai para a última folha sem sobrepor a do contador, e o encaminhamento vem logo depois (etapa 2)');
  await elisa.locator('.pasta-assinar').waitFor({ state: 'detached' }).catch(() => {});

  // o contador vê as assinaturas, aplica e retira um carimbo e pede outra assinatura (avulsa)
  await ana.goto(BASE + '#/fluxos/' + IDB);
  await esperar(async () => (await tramitesDe(IDB)).some((t) => t.tipo === 'recebimento' && t.uid === ANA.uid));
  await liOrig(ana).locator('.anexo-assin', { hasText: `${ELISA.nome} (Ordenador de despesa)` }).waitFor();
  afirmar((await liOrig(ana).locator('.anexo-assin', { hasText: `${ANA.nome} (Contador responsável)` }).count()) === 1, 'o cartão Anexos mostra quem assinou o balancete e em que papel');
  await liOrig(ana).locator('button', { hasText: 'Visualizar' }).click();
  await vis.locator('.vis-marca.assinatura').nth(1).waitFor();
  await vis.locator('.vis-aba', { hasText: /^Carimbos$/ }).click();
  await vis.locator('.vis-painel select').selectOption({ label: 'Conferido' });
  await vis.locator('.vis-marca.nova.carimbo', { hasText: 'CONFERIDO' }).waitFor();
  await vis.locator('.vis-painel input[type=password]').fill(ANA.senha);
  await vis.locator('.vis-painel button', { hasText: 'Carimbar' }).click();
  await toast(ana, 'Carimbo CONFERIDO aplicado');
  const tC = await esperar(async () => (await tramitesDe(IDB)).find((t) => t.tipo === 'carimbo' && JSON.parse(t.extraJSON).carimbo));
  const exC = JSON.parse(tC.extraJSON).carimbo;
  afirmar(exC.titulo === 'CONFERIDO' && exC.linhas.some((l) => l.includes(ANA.nome)) && !sobrepoe(exC.pos, exA.pos) && !sobrepoe(exC.pos, exE.pos) && (await ler('/conferencias/' + exC.codigo)).tipo === 'carimbo', 'o carimbo CONFERIDO (com nome e data resolvidos) é selado, não cobre as assinaturas e tem conferência pública');
  await vis.locator('.vis-marca.carimbo:not(.nova)').waitFor();
  await foto(ana, '38-carimbo');
  await vis.locator('.vis-aba', { hasText: /^Assinaturas$/ }).click();
  await vis.locator('.vis-lista button', { hasText: 'Retirar' }).click();
  d = dialogo(ana);
  await d.locator('input[name=motivo]').fill('Teste de retirada');
  await assinar(ana, ANA.senha, 'Assinar e retirar');
  await toast(ana, 'Carimbo retirado');
  await vis.locator('.vis-marca.carimbo').waitFor({ state: 'detached' });
  afirmar((await tramitesDe(IDB)).some((t) => t.tipo === 'carimbo' && JSON.parse(t.extraJSON).remove === tC.seq), 'quem pôs o carimbo o retira, e a retirada também fica registrada na tramitação');
  await vis.locator('button', { hasText: '✕ Fechar' }).click();

  await menu(ana, 'Mais', 'Pedir assinatura…');
  d = dialogo(ana);
  await d.locator('select[aria-label="Acrescentar quem assina"]').selectOption(BRUNO.uid);
  await d.locator(`input[aria-label="Papel de ${BRUNO.nome}"]`).fill('Gerente de Administração e Finanças');
  await d.locator('textarea[name=texto]').fill('Favor assinar o balancete como gerente de GAF.');
  await assinar(ana, ANA.senha, 'Assinar e pedir');
  await toast(ana, 'Pedido de assinatura registrado');
  f = await esperar(async () => { const x = await fluxo(IDB); return (x.assinar || []).join() === BRUNO.uid && x; });
  afirmar(f.acesso.includes(BRUNO.uid) && f.emCaixaDe.join() === ANA.uid, 'o pedido avulso dá acesso ao gerente para assinar, e o processo continua com o contador');

  // o gerente assina pelo aviso “Assinatura pendente”
  await bruno.goto(BASE + '#/fluxos/' + IDB);
  const avB = bruno.locator('.aviso-assinar');
  await avB.waitFor();
  await avB.locator('button', { hasText: 'Abrir e assinar' }).click();
  const visB = bruno.locator('.vis');
  await visB.locator('.vis-marca.nova.assinatura').waitFor();
  afirmar((await visB.locator('.vis-painel input[list=vis-papeis]').inputValue()) === 'Gerente de Administração e Finanças', 'o aviso “Assinatura pendente” abre o visualizador na aba Assinar, com o papel pedido');
  await visB.locator('.vis-painel input[type=password]').fill(BRUNO.senha);
  await visB.locator('.vis-painel button', { hasText: 'Assinar com a senha' }).click();
  await toast(bruno, 'Documento assinado');
  f = await esperar(async () => { const x = await fluxo(IDB); return !(x.assinar || []).length && x; });
  const exBr = JSON.parse((await tramitesDe(IDB)).find((t) => t.tipo === 'assinatura' && t.uid === BRUNO.uid).extraJSON).assina;
  afirmar(exBr.pos.p === 1 && !sobrepoe(exBr.pos, exA.pos) && !sobrepoe(exBr.pos, exE.pos), 'aberto direto na aba Assinar, o selo do gerente vai para a última folha, sem sobrepor as outras assinaturas');
  afirmar(exBr.carimbo && exBr.carimbo.linhas[0].t === BRUNO.nome && exBr.carimbo.linhas[0].negrito === true && exBr.carimbo.linhas.length === 2, 'quem não montou o carimbo assina com o carimbo padrão (nome em negrito e cargo)');
  await visB.locator('button', { hasText: '✕ Fechar' }).click();
  await avB.waitFor({ state: 'detached' });
  ok('depois de assinar, o aviso some e ninguém mais está na lista de quem deve assinar');

  // PDF com as marcações e PDF completo do processo
  await ana.goto(BASE + '#/fluxos/' + IDB);
  await liOrig(ana).locator('.anexo-assin', { hasText: BRUNO.nome }).waitFor();
  await liOrig(ana).locator('button', { hasText: 'Visualizar' }).click();
  await vis.locator('.vis-marca.assinatura').nth(2).waitFor();
  const marc = await baixar(ana, async () => { await vis.locator('.menu-susp > button', { hasText: 'Baixar' }).click(); await ana.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'PDF com as marcações' }).click(); });
  const txtM = await pdfTexto(marc.bytes, 'fluxos-balancete-com-marcacoes.pdf');
  afirmar(marc.nome.endsWith('-com-marcacoes.pdf') && (txtM.match(/Assinado eletronicamente em/g) || []).length === 3 && txtM.includes(ELISA.nome) && txtM.includes(BRUNO.nome) && txtM.includes(CRC) && txtM.includes('Ordenadora de Despesa')
    && txtM.includes(A_COD(exA.codigo)) && /Fl\. 2\/2/.test(txtM) && txtM.includes('CONTEUDO-ORIGINAL pagina 2') && !txtM.includes('CONFERIDO'),
    'o PDF com as marcações traz o conteúdo original, os três carimbos de assinatura (com o CRC da contadora e o código de conferência), as folhas numeradas e não traz o carimbo retirado');
  await vis.locator('button', { hasText: '✕ Fechar' }).click();
  const compB = await baixar(ana, async () => { await ana.locator('.barra-processo .menu-susp > button', { hasText: 'Mais' }).click(); await ana.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'Baixar PDF do processo' }).click(); });
  const txtCB = await pdfTexto(compB.bytes, 'fluxos-balancete-completo.pdf');
  afirmar(txtCB.includes("Assinaturas e carimbos nos documentos") && /Assinado eletronicamente em/.test(txtCB) && txtCB.includes(CRC) && txtCB.includes("Fls.") && txtCB.includes("Balancete assinado no gov.br"), 'o PDF completo do processo lista as assinaturas e os carimbos, desenha os selos no balancete e inclui a versão assinada no gov.br');

  // arquivamento pelo contador (última etapa do roteiro)
  await menu(ana, 'Arquivar', 'Arquivar e finalizar');
  await dialogo(ana).locator('textarea[name=texto]').fill('Balancete assinado pela ordenadora. Arquivado.');
  await assinar(ana, ANA.senha, 'Assinar e arquivar');
  await toast(ana, 'Processo arquivado');
  f = await esperar(async () => { const x = await fluxo(IDB); return x.status === 'arquivado' && x; });
  ok('o contador arquiva o balancete assinado');

  // conferência pública, sem login
  const pub = await novaPagina(browser, 'publico');
  await pub.goto(BASE + '#/c/' + exE.codigo);
  await pub.locator('.conf-ok .notice', { hasText: 'Assinatura eletrônica registrada' }).waitFor();
  afirmar((await pub.locator('.conf-ok dd', { hasText: ELISA.nome }).count()) === 1 && (await pub.locator('.conf-ok dd', { hasText: 'Ordenador de despesa' }).count()) === 1 && (await pub.locator('.conf-ok code.hash', { hasText: sha(BAL) }).count()) === 1 && (await pub.locator('.topnav').count()) === 0,
    'a página pública de conferência (sem login) mostra quem assinou, em que papel e o SHA-256 do original');
  await foto(pub, '39-conferencia-publica');
  const entConf = pub.locator('.conf-ok input[type=file]');
  await entConf.setInputFiles({ name: 'balancete-11-2026-fms.pdf', mimeType: 'application/pdf', buffer: BAL });
  await pub.locator('.conf-ok .notice', { hasText: 'Arquivo idêntico' }).waitFor();
  await entConf.setInputFiles({ name: 'balancete-com-marcacoes.pdf', mimeType: 'application/pdf', buffer: marc.bytes });
  await pub.locator('.conf-ok .notice', { hasText: 'não é o original' }).waitFor();
  ok('a conferência do arquivo: o original confere; o PDF com as marcações não (a conferência é sempre com o original)');
  await pub.locator('input[name=codigo]').fill('ABCD-EFGH-JK23');
  await pub.locator('.conf-form button[type=submit]').click();
  await pub.locator('.conf-res .notice', { hasText: 'Nenhum documento foi encontrado' }).waitFor();
  await pub.locator('input[name=codigo]').fill('123');
  await pub.locator('.conf-form button[type=submit]').click();
  await pub.locator('.conf-res .notice', { hasText: 'Código inválido' }).waitFor();
  ok('código desconhecido e código inválido são informados');

  // acompanhamento mensal do balancete
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'Acompanhamento mensal' }).click();
  await ana.locator('select[aria-label=Rotina]').selectOption('balancete');
  await ana.locator('input[aria-label=Competência]').fill(COMP);
  const linhaBalFMS = ana.locator('table.tab-painel tr', { hasText: 'FMS – Fundo Municipal de Saúde' });
  await linhaBalFMS.locator('td', { hasText: ELISA.nome }).waitFor();
  afirmar((await linhaBalFMS.locator('td', { hasText: 'concluído' }).count()) >= 1 && (await ana.locator('table.tab-painel tr', { hasText: 'FME – Fundo Municipal de Educação' }).locator('td', { hasText: 'não definido' }).count()) >= 1,
    'o acompanhamento mensal do balancete mostra o ordenador de cada UG, a FMS concluída e a FME sem ordenador definido');
  await foto(ana, '40-acompanhamento-balancete');

  // balancete da FME (sem ordenador): assinado no rascunho e excluído fora da homologação, com a conferência
  await ana.locator('.caixa-aba', { hasText: 'Minha caixa' }).click();
  await ana.click('button:has-text("+ Novo processo")');
  d = dialogo(ana);
  await d.locator('select[name=assunto]').selectOption({ label: 'Balancete mensal – assinatura do ordenador' });
  await d.locator('select[name=ug]').selectOption('ugFME');
  await d.locator('input[name=competencia]').fill('2026-10');
  await d.locator('.notice', { hasText: 'ainda não tem o login do ordenador' }).waitFor();
  await d.locator('button[type=submit]').click();
  await ana.locator('h1', { hasText: 'Balancete 10/2026 – FME' }).waitFor();
  const IDB2 = decodeURIComponent(ana.url().split('#/fluxos/')[1]);
  await ana.locator('.notice.warn', { hasText: 'ainda não tem o login do ordenador' }).waitFor();
  ok('sem ordenador vinculado à UG, o “Novo processo” e a página do balancete avisam');
  const BAL2 = await pdfReal(1);
  await ana.locator('section.card:has(h2:text-is("Anexos"))').locator('input[type=file]').first().setInputFiles({ name: 'balancete-10-2026-fme.pdf', mimeType: 'application/pdf', buffer: BAL2 });
  await ana.locator('.lista-anexos > li', { hasText: 'balancete-10-2026-fme.pdf' }).locator('button', { hasText: 'Visualizar' }).click();
  await vis.locator('.vis-folha').first().waitFor();
  await vis.locator('.vis-aba', { hasText: /^Assinar$/ }).click();
  await vis.locator('.vis-painel input[type=password]').fill(ANA.senha);
  await vis.locator('.vis-painel button', { hasText: 'Assinar com a senha' }).click();
  await toast(ana, 'Documento assinado');
  await aguardarSeq(IDB2, 1);
  const cod2 = JSON.parse((await tramitesDe(IDB2)).find((t) => t.seq === 1).extraJSON).assina.codigo;
  afirmar(await existe('/conferencias/' + cod2), 'a assinatura no rascunho também grava a conferência pública');
  await vis.locator('button', { hasText: '✕ Fechar' }).click();
  await menu(ana, 'Mais', 'Excluir o processo…');
  await assinar(ana, ANA.senha, 'Excluir definitivamente');
  await toast(ana, 'Processo excluído');
  await esperar(async () => !(await existe('/fluxos/' + IDB2)) && !(await existe('/conferencias/' + cod2)));
  afirmar(await existe('/conferencias/' + exE.codigo), 'o rascunho assinado e nunca enviado é excluído fora da homologação, com a conferência dele; as dos outros processos continuam');

  // ===== 14. Montagem do balancete: PDFs reconhecidos pelo conteúdo, capa, ordem conta a conta e carimbos reservados =====
  console.log('Montagem do balancete: leitura dos PDFs, capa, ordem, lugares dos carimbos e assinatura em todas as folhas');
  const asM = await ler('/assuntos/balancete-mensal');
  afirmar(asM.montagem && asM.montagem.contas === 'conta' && asM.montagem.documentos.length === 13 && asM.montagem.documentos.filter((x) => x.fora).map((x) => x.id).join() === 'ordens_detalhada' && asM.montagem.documentos[1].id === 'conciliacao' && asM.montagem.documentos[1].porConta === true
    && asM.montagem.documentos[4].junto === true && asM.montagem.documentos[3].carimbo === 'nenhum', 'o assunto do balancete é instalado com o modelo da montagem (12 documentos e a listagem detalhada das ordens de pagamento, que fica de fora; conciliação por conta; extratos do banco sem carimbo e juntos, conta a conta)');
  // o editor do assunto mostra o modelo e o preserva ao salvar
  await ana.goto(BASE + '#/assuntos');
  await ana.locator('tr', { hasText: 'Balancete mensal – assinatura do ordenador' }).locator('button', { hasText: 'Editar' }).click();
  d = dialogo(ana);
  await d.locator('.bal-modelo-ed:not([hidden])').waitFor();
  afirmar((await d.locator('.bal-modelo .bal-doc-ed').count()) === 13 && (await d.locator('.bal-modelo textarea').nth(6).inputValue()) === 'BALANCETE FINANCEIRO + DESPESA PAGA', 'o editor do assunto mostra os documentos da montagem e os textos que os reconhecem');
  afirmar((await d.locator('select[name=ordemContas]').inputValue()) === 'conta', 'com várias contas bancárias, o modelo começa em "conta a conta"');
  await d.locator('.bal-modelo input[aria-label="Nome do documento 13"]').fill('Balancete isolado (contas contábeis) – UG');
  // a ordem "agrupado por tipo" é gravada, e o assunto volta a "conta a conta" antes da montagem
  await d.locator('select[name=ordemContas]').selectOption('tipo');
  await d.locator('button[type=submit]', { hasText: 'Salvar alterações' }).click();
  await toast(ana, 'Assunto atualizado');
  await esperar(async () => { const a = await ler('/assuntos/balancete-mensal'); return a.montagem && a.montagem.contas === 'tipo' && a.montagem.documentos.length === 13 && a.montagem.documentos[11].fora === true && a.montagem.documentos[12].nome === 'Balancete isolado (contas contábeis) – UG'; });
  await ana.locator('tr', { hasText: 'Balancete mensal – assinatura do ordenador' }).locator('button', { hasText: 'Editar' }).click();
  d = dialogo(ana);
  await d.locator('.bal-modelo-ed:not([hidden])').waitFor();
  afirmar((await d.locator('select[name=ordemContas]').inputValue()) === 'tipo', 'o editor reabre com a ordem gravada');
  await d.locator('select[name=ordemContas]').selectOption('conta');
  await d.locator('button[type=submit]', { hasText: 'Salvar alterações' }).click();
  await toast(ana, 'Assunto atualizado');
  await esperar(async () => { const a = await ler('/assuntos/balancete-mensal'); return a.montagem && a.montagem.contas === 'conta'; });
  ok('o modelo da montagem (documentos e a ordem com várias contas) é gravado com o assunto');

  // PDFs fictícios de dezembro, com nomes que não dizem o que são: duas contas, um repetido, um idêntico e um desconhecido
  // (este com nome longo e sem espaço, que antes alargava a coluna Documento da capa e empurrava a tabela para fora da folha)
  const NOME_LONGO = 'OFICIO_SETOR_FICTICIO_DEZEMBRO_2026_assinado_assinado_assinado.pdf';
  const C1 = '12345-6', C2 = '7890-1';
  const fontesBal = [
    ['scan-0007.pdf', { titulo: 'disp', cabecalho: ['DISPONIBILIDADE FINANCEIRA', 'DIA 31/12/2026'], ate: 0.3 }],
    // a conciliação da 7890-1 não traz "C/C" (só o código da conta no SCPI, "Conta 099990001"): a conta vem do extrato do SCPI
    ['scan-0002.pdf', { titulo: 'conc2', cabecalho: ['FOLHA DE CONCILIAÇÃO BANCÁRIA', 'Recurso BANCO FICTICIO S/A - 7.890-1 Banco 001 Conta 099990001'],
      saldos: [['Saldo em 31/12/2026 conforme extrato bancário', '5.000,00'], ['Saldo de acordo com a contabilidade', '5.000,00']] }],
    ['scan-0011.pdf', { titulo: 'conc1', cabecalho: ['FOLHA DE CONCILIAÇÃO BANCÁRIA', `Recurso BANCO FICTICIO C/C ${C1} FUNDO`], conta: C1,
      saldos: [['Saldo em 31/12/2026 conforme extrato bancário', '10.250,75'], ['(-) Tarifas bancárias não contabilizadas', '100,00'], ['Saldo de acordo com a contabilidade', '10.150,75']] }],
    ['scan-0004.pdf', { titulo: 'scpi1', cabecalho: ['Extrato Bancário do Período de 01/12/2026 até 31/12/2026', `Conta: 099990000 - ${C1} BANCO`], folhas: 2, conta: C1,
      saldos: [['Saldo Anterior da Conta Corrente', '9.000,00', true], ['Saldo Atual da Conta Corrente . . . . . . .', '10.150,75', true]] }],
    // o saldo do SCPI da 7890-1 é diferente do da conciliação (4.800,00 × 5.000,00): a montagem não compara saldos
    ['scan-0009.pdf', { titulo: 'scpi2', cabecalho: ['Extrato Bancário do Período de 01/12/2026 até 31/12/2026', `Conta: 099990001 - ${C2} BANCO`], folhas: 2, conta: C2,
      saldos: [['Saldo Atual da Conta Corrente . . . . . . .', '4.800,00', true]] }],
    ['scan-0013.pdf', { titulo: 'cc2', cabecalho: ['Extrato de Conta Corrente', `Conta corrente ${C2} FUNDO FICTICIO`, 'Período do extrato 12/2026'],
      saldos: [['01/12/2026 Saldo Anterior', '4.700,00 C'], ['31/12/2026 S A L D O', '5.000,00 C']] }],
    ['scan-0001.pdf', { titulo: 'inv1', cabecalho: ['Investimentos - Investimentos Fundos - Mensal', `Conta ${C1} FUNDO FICTICIO`, 'Mês/ano referência DEZEMBRO/2026'], folhas: 2,
      saldos: [['FUNDO RENDA FIXA FICTICIO   SALDO ATUAL =', '6.000,00'], ['FUNDO CURTO PRAZO FICTICIO   SALDO ATUAL =', '4.000,00']] }],
    ['scan-0005.pdf', { titulo: 'cc1', cabecalho: ['Extrato de Conta Corrente', `Conta corrente ${C1} FUNDO FICTICIO`, 'Período do extrato 12/2026'],
      saldos: [['01/12/2026 Saldo Anterior', '300,00 C'], ['31/12/2026 S A L D O', '250,75 C']] }],
    ['scan-0003.pdf', { titulo: 'rec', cabecalho: ['COMPARATIVO DA RECEITA ORÇADA COM A ARRECADADA', 'JAN FEV MAR ABR MAI JUN JUL AGO SET OUT NOV DEZ'], paisagem: true, ate: 0.4 }],
    ['scan-0012.pdf', { titulo: 'paga', cabecalho: ['BALANCETE FINANCEIRO DE DEZEMBRO DE 2026', 'DESPESA PAGA'], ate: 0.7 }],
    ['scan-0006.pdf', { titulo: 'emp', cabecalho: ['BALANCETE FINANCEIRO DE DEZEMBRO DE 2026', 'DESPESA EMPENHADA'], ate: 0.7 }],
    ['scan-0010.pdf', { titulo: 'sint', cabecalho: ['BALANCETE SINTÉTICO DA DESPESA DE DEZEMBRO ( 01/12/2026 A 31/12/2026 )'], ate: 0.86 }],
    ['scan-0008.pdf', { titulo: 'aut', cabecalho: ['COMPARATIVO DA DESPESA AUTORIZADA/REALIZADA', 'DE 01/12/2026 ATÉ 31/12/2026'], paisagem: true }],
    ['scan-0014.pdf', { titulo: 'op', cabecalho: ['LISTAGEM DAS ORDENS DE PAGAMENTO', 'PAGAS ENTRE 01/12/2026 E 31/12/2026', 'Entidade Ordem DtPag Favorecido: Bruto Desconto Liquido'], folhas: 3, paisagem: true }],
    // a listagem detalhada tem o mesmo título e fica de fora (2026-12-22: o usuário trocou a detalhada pela simplificada)
    ['scan-0000.pdf', { titulo: 'opdet', cabecalho: ['LISTAGEM DAS ORDENS DE PAGAMENTO', 'PAGAS ENTRE 01/12/2026 E 31/12/2026', 'Ordem DtLan DtPag Anulado Desconto Valor Pago Situação'], folhas: 5 }],
    ['scan-0015.pdf', { titulo: 'op', cabecalho: ['LISTAGEM DAS ORDENS DE PAGAMENTO', 'PAGAS ENTRE 01/12/2026 E 31/12/2026', 'Entidade Ordem DtPag Favorecido: Bruto Desconto Liquido'], folhas: 3, paisagem: true, variar: 'copia' }],
    ['scan-0016.pdf', { titulo: 'iso', cabecalho: ['BALANCETE-ISOLADO', 'Dezembro'], folhas: 4, ate: 0.5 }],
    [NOME_LONGO, { titulo: 'nota', cabecalho: ['NOTA DE ESCLARECIMENTO FICTICIA', 'Dezembro de 2026'], ate: 0.2 }],
  ];
  const pdfsBal = {};
  for (const [nome, o] of fontesBal) pdfsBal[nome] = await pdfBalancete(o);
  pdfsBal['scan-0018.pdf'] = Object.assign({}, pdfsBal['scan-0007.pdf']); // o mesmo arquivo, escolhido duas vezes

  // o contador abre o balancete de dezembro da FMS e monta pela tela
  await ana.goto(BASE + '#/fluxos');
  await ana.click('button:has-text("+ Novo processo")');
  d = dialogo(ana);
  await d.locator('select[name=assunto]').selectOption({ label: 'Balancete mensal – assinatura do ordenador' });
  await d.locator('select[name=ug]').selectOption('ugFMS');
  await d.locator('input[name=competencia]').fill('2026-12');
  await d.locator('button[type=submit]').click();
  await ana.locator('h1', { hasText: 'Balancete 12/2026 – FMS' }).waitFor();
  const IDM = decodeURIComponent(ana.url().split('#/fluxos/')[1]);
  const cardAnexos = ana.locator('section.card:has(h2:text-is("Anexos"))');
  afirmar((await cardAnexos.locator('.card-desc', { hasText: 'Até 10 MB por arquivo' }).count()) === 1, 'no balancete, o anexo vai até 10 MB');
  await cardAnexos.locator('button', { hasText: 'Montar o balancete…' }).click();
  d = dialogo(ana);
  await d.locator('h2', { hasText: 'Montar o balancete' }).waitFor();
  await d.locator('.bal-carimbos figure', { hasText: `Ordenador de despesa: ${ELISA.nome}` }).waitFor();
  afirmar((await d.locator('.bal-carimbos figure').nth(1).textContent()).includes(`Contador responsável: ${ANA.nome}`) && (await d.locator('.bal-carimbos svg text', { hasText: 'Ordenadora de Despesa' }).count()) === 1,
    'o diálogo mostra os carimbos que serão reservados: a ordenadora à esquerda e a contadora à direita, com os carimbos montados por elas');
  // o modo de assinar do ordenador pode ser trocado em cada montagem: à mão, o carimbo sai impresso; na plataforma, com o QR code
  const modoOrd = d.locator('select[name=ordenadorAssina]');
  afirmar((await modoOrd.inputValue()) === 'plataforma' && (await d.locator('.bal-carimbos figure').nth(0).locator('svg text', { hasText: 'Assinado eletronicamente' }).count()) === 1, 'com login vinculado, a ordenadora assina na plataforma (o padrão da UG)');
  await modoOrd.selectOption('mao');
  await d.locator('.bal-carimbos figure.mao', { hasText: `${ELISA.nome} (assina à mão)` }).waitFor();
  afirmar((await d.locator('.bal-carimbos figure.mao svg text', { hasText: 'Assinado' }).count()) === 0 && (await d.locator('.bal-carimbos figure.mao svg text', { hasText: ELISA.nome }).count()) === 1,
    'à mão, a prévia traz o carimbo dela sem a frase da assinatura eletrônica, com o espaço para assinar');
  await modoOrd.selectOption('plataforma');
  await d.locator('.bal-carimbos figure.mao').waitFor({ state: 'detached' });
  await d.locator('input[type=file]').setInputFiles(Object.entries(pdfsBal).map(([name, x]) => ({ name, mimeType: 'application/pdf', buffer: x.buffer })));
  await d.locator('table.bal tbody tr').nth(18).waitFor();
  const tiposNaTela = await d.locator('table.bal tbody tr:not(.bal-fora) select').evaluateAll((l) => l.map((s) => s.value));
  const contasNaTela = await d.locator('table.bal tbody tr:not(.bal-fora)').evaluateAll((l) => l.map((tr) => { const i = tr.querySelector('input.bal-conta'); return i ? i.value : ''; }));
  const arqsNaTela = await d.locator('table.bal tbody tr:not(.bal-fora) .bal-arq').allTextContents();
  afirmar(tiposNaTela.join() === 'disponibilidade,conciliacao,extrato_scpi,extrato_cc,conciliacao,extrato_scpi,extrato_investimentos,extrato_cc,receita,fin_paga,fin_empenhada,sintetico_despesa,despesa_autorizada,ordens_pagamento,balancete_isolado,outros',
    'cada PDF é reconhecido pelo conteúdo (qualquer nome) e posto na ordem do modelo, conta a conta; o desconhecido vai ao fim: ' + tiposNaTela.join());
  afirmar(contasNaTela.slice(1, 8).join() === [C2, C2, C2, C1, C1, C1, C1].join() && arqsNaTela.slice(1, 8).join() === 'scan-0002.pdf,scan-0009.pdf,scan-0013.pdf,scan-0011.pdf,scan-0004.pdf,scan-0001.pdf,scan-0005.pdf',
    'a conta é lida de cada documento (a folha de conciliação da 7890-1, que não traz "C/C", pelo código da conta no extrato do SCPI) e, conta a conta (na ordem numérica), vêm a folha de conciliação, o extrato contábil (SCPI) e o extrato do banco completo (a 7890-1 só tem conta corrente; a 12345-6, investimentos e conta corrente): ' + contasNaTela.join() + ' / ' + arqsNaTela.join());
  // com a ordem "agrupado por tipo" no modelo, os mesmos documentos ficam agrupados por tipo (conferido no motor da página)
  const porTipo = await ana.evaluate(() => {
    const B = RG.balancete;
    const it = (tipo, conta, nome) => ({ tipo, conta, nome, incluir: true });
    const l = [it('extrato_cc', '1-1', 'a'), it('conciliacao', '2-2', 'b'), it('extrato_scpi', '1-1', 'c'), it('conciliacao', '1-1', 'd'), it('extrato_scpi', '2-2', 'e'), it('extrato_investimentos', '1-1', 'f')];
    return [B.organizar(l, B.normalizarModelo({ contas: 'tipo' })), B.organizar(l, B.normalizarModelo(null))].map((o) => o.map((x) => x.nome).join(''));
  });
  afirmar(porTipo[0] === 'dbcefa' && porTipo[1] === 'dcfabe', 'na ordem "agrupado por tipo" vêm todas as conciliações, depois os extratos do SCPI e depois os do banco; na ordem "conta a conta", os de cada conta juntos: ' + porTipo.join(' / '));
  // a conta escrita de outros jeitos e achada em cadeia pelos outros documentos (2026-12-22: numa UG real, a conciliação trazia
  // "S/A-CC.55.555-5", ficou sem conta e foi parar depois dos extratos). Conferido no motor da página, com textos fictícios
  const lidas = await ana.evaluate(() => {
    const B = RG.balancete, m = B.normalizarModelo(null);
    let k = 0;
    const doc = (nome, texto, o) => { const c = B.chave(texto); return Object.assign({ id: 'z' + (++k), nome, sha256: 'h' + k, textos: [texto], folhas: [{}], chave1: c, chaveTudo: c + k, semTexto: !texto, tipo: 'outros', conta: '', incluir: true }, o || {}); };
    const conc = (r, cod) => `Plano Contas 311201 Recurso ${r} Banco 001 Conta ${cod} Saldo em 30/11/2026 conforme extrato bancario 1,00 FOLHA DE CONCILIAÇÃO BANCÁRIA 00.000.000/0001-00`;
    const scpi = (cod, meio, desc) => `Extrato Bancário do Periodo de 01/11/2026 ate 30/11/2026 ${cod} ${cod} Conta: BANCOS CONTA MOVIMENTO - DEMAIS CONTAS ${meio} Detalhe 1500 Descrição: ${desc} Fr.STN: 1.500`;
    const inv = (c) => `Investimentos - Investimentos Fundos - Mensal Cliente Agência 14-0 Conta ${c} FUNDO FICTICIO NOVEMBRO/2026`;
    const cc = (c) => `Extrato de Conta Corrente Cliente - Conta atual Agência 14-0 Conta corrente ${c} FUNDO FICTICIO extrato 11/2026`;
    const ver = (l) => { B.analisar(l, m); return B.organizar(l, m).map((x) => `${x.nome}:${x.conta || '?'}`).join(' '); };
    return {
      cc: ver([doc('cc', cc('55555-5')), doc('inv', inv('55555-5')), doc('scpi', scpi('099990003', '55555-5 BB', 'BANCO FICTICIO S/A-CC.55.555-5 - FUNDO')), doc('conc', conc('BANCO FICTICIO S/A-CC.55.555-5 - FUNDO', '099990003'))]),
      cadeia: ver([doc('conc', conc('BANCO FICTICIO MOVIMENTO', '099990003')), doc('cc', cc('55555-5')), doc('scpi', scpi('099990003', '55555-5 BB', 'BANCO FICTICIO MOVIMENTO'))]),
      nome: ver([doc('conc', conc('BANCO FICTICIO S/A - 22.222-2', '099990004')), doc('scpi', scpi('099990004', '', 'BANCO FICTICIO MOVIMENTO'))]),
      eliminacao: ver([doc('scpiA', scpi('099990003', 'C/C 55.555-5', '')), doc('concA', conc('BANCO C/C 55.555-5', '099990003')), doc('scpiB', scpi('099990005', 'C/C 66.666-6', '')), doc('concB', '', { tipo: 'conciliacao', tipoManual: true })]),
      ambigua: ver([doc('scpiA', scpi('099990003', 'C/C 55.555-5', '')), doc('scpiB', scpi('099990005', 'C/C 66.666-6', '')), doc('concX', conc('BANCO FICTICIO', '099990009'))]),
      formatos: ['C/C 12.345-6', 'CC 12.345-6', 'S/A-CC.12.345-6', 'C.C. 12345-6', 'Cta. Corrente: 12345-6', 'Conta corrente 0012345-6', 'Agência 0014-0 Conta 12345-6', 'CONTA CORRENTE AG. 0014-0 12.345-6', 'C/C 006.00012345-6', 'C/C 1234-X BB', 'Conta 099990003 em 11/2026 - 5', 'CNPJ da conta 00.000.000/0001-00'].map((x) => B.contaDoTexto(x)).join(' '),
    };
  });
  afirmar(lidas.cc === 'conc:55555-5 scpi:55555-5 inv:55555-5 cc:55555-5', 'a conciliação com a conta escrita "S/A-CC.55.555-5" é reconhecida e abre a sequência da conta: ' + lidas.cc);
  afirmar(lidas.cadeia === 'conc:55555-5 scpi:55555-5 cc:55555-5', 'a conta passa em cadeia: do extrato do banco para o do SCPI e, pelo código do SCPI, para a conciliação que não traz o número: ' + lidas.cadeia);
  afirmar(lidas.nome === 'conc:22222-2 scpi:22222-2', 'sem extrato do banco, a conta vem do nome do recurso na conciliação: ' + lidas.nome);
  afirmar(lidas.eliminacao === 'concA:55555-5 scpiA:55555-5 concB:66666-6 scpiB:66666-6', 'a conciliação digitalizada fica com a única conta a que falta conciliação: ' + lidas.eliminacao);
  afirmar(lidas.ambigua === 'scpiA:55555-5 scpiB:66666-6 concX:?', 'com duas contas possíveis, a rotina não adivinha: a conciliação fica sem conta, para a pessoa informar: ' + lidas.ambigua);
  afirmar(lidas.formatos === '12345-6 12345-6 12345-6 12345-6 12345-6 12345-6 12345-6 12345-6 12345-6 1234-X  ', 'os jeitos de escrever a conta são lidos, sem confundir com agência, data ou CNPJ: ' + lidas.formatos);
  // extratos de outros bancos (2026-12-22: numa UG real, os do Bradesco e da Caixa foram para "Outros documentos")
  const bancos = await ana.evaluate(() => {
    const B = RG.balancete;
    // modelo gravado no assunto antes de os outros bancos serem conhecidos (versão 1): é completado sozinho
    const v1 = JSON.parse(JSON.stringify(B.MODELO_PADRAO)); v1.versao = 1;
    v1.documentos.find((d) => d.id === 'extrato_cc').reconhecer = ['EXTRATO DE CONTA CORRENTE', 'EXTRATO DE CONTA', 'MEU BANCO'];
    const m = B.normalizarModelo(v1);
    const v2 = B.normalizarModelo(Object.assign({}, v1, { versao: 2 }));
    let k = 0;
    const tipo = (texto) => { const it = { id: 'b' + (++k), nome: 'b' + k, sha256: 'b' + k, textos: [texto], folhas: [{}], chave1: B.chave(texto), chaveTudo: B.chave(texto), tipo: 'outros', conta: '', incluir: true }; B.analisar([it], m); return Object.assign(it, { r: `${it.tipo}:${it.tipo === 'outros' ? '-' : it.conta || '?'}${it.parece ? ':parece' : ''}` }); };
    const brad = tipo('Extrato (Últimos Lançamentos) FUNDO FICTICIO Data da operação: 17/12/2026 Agência | Conta Total Disponível 00123 | 0055555-5 0,00 Extrato de: Ag: 00123 | CC: 0055555-5 09/12/2026 SALDO ANTERIOR');
    return {
      rec: m.documentos.find((d) => d.id === 'extrato_cc').reconhecer.join('|'), v2: v2.documentos.find((d) => d.id === 'extrato_cc').reconhecer.length, versao: m.versao,
      tipos: [brad.r,
        tipo('Extrato Mensal / Por Período FUNDO FICTICIO Agência | Conta 00123 | 0055555-5 Saldo Aplic. Invest Fácil Fundo de Investimento').r,
        tipo('GERENCIADOR CAIXA Extrato por período Cliente: FUNDO FICTICIO Conta: 0123 | 3703 | 000077777777-7 Mês: Novembro/2026 APLIC FUNDO INVESTIMENTO').r,
        tipo('COOPERATIVA FICTICIA Extrato para conferência Agência 0123 Conta: 44444-4 Data Histórico Valor Saldo 03/11/2026').r,
        tipo('Comprovante de Transação Bancária Agência: 0123 Conta: 88888-8 O lançamento consta no extrato de conta corrente').r,
        tipo('COMUNICAÇÃO INTERNA Encaminho o extrato com o saldo e os lançamentos da Agência 0123 conta 44444-4').r].join(' '),
      // digitalizado (OCR) com um algarismo mal lido, com outra conta e com os algarismos separados
      ocr: ['Conta: 000512345673-9', 'Conta: 000598765432-1', 'Conta: 00051 2345678-9'].map((c) => {
        const doc = (texto, o) => Object.assign({ id: 'o' + (++k), nome: 'o' + k, sha256: 'o' + k, textos: [texto], folhas: [{}], chave1: B.chave(texto), chaveTudo: 'o' + k, tipo: 'outros', conta: '', incluir: true }, o || {});
        const l = [doc('FOLHA DE CONCILIAÇÃO BANCÁRIA Recurso CEF 000512345678-9 Banco 104 Conta 000512345678'), doc(`GERENCIADOR CAIXA Extrato por período ${c} Novembro/2026`, { ocr: { folhas: 1, confianca: 90, folha: 0 }, semTexto: true })];
        B.analisar(l, m);
        return `${l[1].conta}:${l[1].contaPor}:${B.conferir(l, m, {}).filter((x) => x.texto.includes('li na imagem')).length}`;
      }).join(' '),
      mes: [B.deOutroMes(brad, '2026-11', true), B.deOutroMes(brad, '2026-12', true), B.deOutroMes(brad, '2026-11')].join(' / '),
    };
  });
  afirmar(bancos.versao === 3 && /^EXTRATO DE CONTA CORRENTE\|EXTRATO DE CONTA\|MEU BANCO\|EXTRATO ÚLTIMOS LANÇAMENTOS\|.*GERENCIADOR CAIXA/.test(bancos.rec) && bancos.v2 === 3, 'o modelo já gravado no assunto ganha os extratos do Bradesco e da Caixa, sem perder o que foi editado; depois de salvo, vale o que a pessoa deixou');
  afirmar(bancos.tipos === 'extrato_cc:55555-5 extrato_cc:55555-5 extrato_cc:77777777-7 extrato_cc:44444-4:parece outros:- outros:-', 'extratos do Bradesco, da Caixa e de um banco desconhecido são reconhecidos; comprovante e comunicação que citam extrato, não: ' + bancos.tipos);
  afirmar(bancos.ocr === '512345678-9:aproximada:1 598765432-1:imagem:1 512345678-9:citada:0', 'conta lida de imagem: o algarismo trocado é corrigido pela conciliação, com aviso; a que nenhum documento traz pede conferência; a com espaços é confirmada: ' + bancos.ocr);
  afirmar(bancos.mes === 'dezembro de 2026 /  / ', 'o extrato tirado do banco só com o mês seguinte é apontado: ' + bancos.mes);
  // os saldos não são lidos nem comparados (retirado em 2026-12-22, a pedido do usuário: a diferença por valores retidos na
  // conciliação geraria questionamento). Aqui eles não batem de propósito na 7890-1, e nada pode aparecer sobre isso
  const RE_SALDO = /correspond[êe]ncia das contas|saldo|n[ãa]o confere|\bconfere\b(?! o ordenador)|pend[êe]ncia|4\.800,00|5\.000,00|10\.150,75|10\.250,75/i;
  const txtDialogo = (await d.locator('.bal-tabela').textContent()) + ' ' + (await d.locator('.bal-avisos').textContent());
  afirmar(!RE_SALDO.test(txtDialogo) && (await d.locator('table.bal').count()) === 1,
    'a montagem não compara nem mostra saldos das contas, mesmo quando a conciliação e o extrato do SCPI têm valores diferentes: ' + (RE_SALDO.exec(txtDialogo) || ['nada'])[0]);
  const foraTxt = (await d.locator('table.bal tbody tr.bal-fora').allTextContents()).join(' | ');
  afirmar((await d.locator('table.bal tbody tr.bal-fora').count()) === 3 && /scan-0015\.pdf.*repetido/.test(foraTxt) && /scan-0018\.pdf.*idêntico/.test(foraTxt),
    'o arquivo idêntico e o documento repetido (mesmo texto, outro arquivo) ficam de fora, com o motivo');
  afirmar(/scan-0000\.pdf.*fica de fora pelo modelo/.test(foraTxt) && arqsNaTela.includes('scan-0014.pdf') && (await d.locator('.bal-avisos li', { hasText: '“scan-0000.pdf” é “Listagem das ordens de pagamento – detalhada”, que o modelo deixa fora do balancete' }).count()) === 1,
    'das ordens de pagamento entra a listagem simplificada; a detalhada, com o mesmo título, é reconhecida e fica de fora, com o motivo');
  const ordens = await ana.evaluate(() => {
    const B = RG.balancete;
    const ids = (m) => m.documentos.map((x) => x.id + (x.fora ? '*' : '')).join();
    // modelo gravado no assunto antes da troca (versão 2): ganha a detalhada, de fora, logo depois da simplificada
    const v2 = JSON.parse(JSON.stringify(B.MODELO_PADRAO)); v2.versao = 2;
    v2.documentos = v2.documentos.filter((x) => x.id !== 'ordens_detalhada').map((x) => { const y = Object.assign({}, x); delete y.fora; return y; });
    const m = B.normalizarModelo(v2);
    const semOrdens = B.normalizarModelo(Object.assign({}, v2, { documentos: v2.documentos.filter((x) => x.id !== 'ordens_pagamento') }));
    let k = 0;
    const doc = (nome, texto) => ({ id: 'p' + (++k), nome, sha256: 'p' + k, textos: [texto], folhas: [{}], chave1: B.chave(texto), chaveTudo: 'p' + k, tipo: 'outros', conta: '', incluir: true });
    const det = doc('det', 'LISTAGEM DAS ORDENS DE PAGAMENTO Ordem DtLan DtPag Anulado Desconto Valor Pago Situação');
    const l = [det, doc('iso', 'BALANCETE ISOLADO')];
    const ver = () => { B.analisar(l, m); return B.organizar(l, m).map((x) => x.nome).join('+') + ':' + B.conferir(l, m, {}).filter((x) => /simplificada|mesmo assim/.test(x.texto)).map((x) => x.nivel).join('+'); };
    const so = ver();
    det.incluir = true; det.incluirManual = true;
    return { v2: ids(m) === ids(B.normalizarModelo(null)), pos: ids(m).endsWith('ordens_pagamento,ordens_detalhada*,balancete_isolado'), depois: ids(B.normalizarModelo(Object.assign({}, v2, { versao: 3 }))).includes('detalhada'), sem: ids(semOrdens).includes('detalhada'), so, manual: ver() };
  });
  afirmar(ordens.v2 && ordens.pos && !ordens.depois && !ordens.sem, 'o modelo já gravado no assunto passa a deixar a listagem detalhada de fora; se a pessoa a retirar do modelo, ela não volta');
  afirmar(ordens.so === 'iso:alerta' && ordens.manual === 'det+iso:info+alerta', 'só com a listagem detalhada, a conferência pede a simplificada; marcada à mão em "Incluir", ela entra no lugar das ordens: ' + ordens.so + ' / ' + ordens.manual);
  await d.locator('.bal-avisos li', { hasText: 'não reconhecido(s) vão ao fim' }).waitFor();
  afirmar((await d.locator('.bal-avisos li', { hasText: 'Falta' }).count()) === 0, 'a conferência não acusa falta: todos os documentos obrigatórios das duas contas estão lá');
  await foto(ana, '41-montar-balancete');
  // a prévia abre o PDF montado com os lugares dos carimbos
  await ana.evaluate(() => { window.__abertos = []; const abrir = window.open; window.open = (u, ...r) => { window.__abertos.push(String(u)); return abrir.call(window, u, ...r); }; });
  const [prev] = await Promise.all([ana.context().waitForEvent('page'), d.locator('button', { hasText: 'Ver prévia (PDF)' }).click()]);
  await d.locator('.bal-prog', { hasText: 'Balancete montado: 25 folhas' }).waitFor({ timeout: 60000 });
  const folhasNaTela = await d.locator('table.bal tbody tr:not(.bal-fora) td:nth-child(5)').allTextContents();
  afirmar(folhasNaTela[0].trim() === '2' && folhasNaTela[15].trim() === '25', 'a tabela numera as folhas depois da capa de 1 folha: ' + folhasNaTela.join(' | '));
  const abertos = await ana.evaluate(() => window.__abertos);
  afirmar(abertos.length === 1 && /^blob:/.test(abertos[0]), 'a prévia (com os lugares dos carimbos tracejados) abre o PDF numa nova aba');
  await prev.close().catch(() => {});
  await d.locator('button[type=submit]', { hasText: 'Montar e juntar ao processo' }).click();
  const conf = ana.locator('dialog[open]', { hasText: 'aviso(s) na conferência' });
  await Promise.race([conf.waitFor({ timeout: 60000 }).then(() => conf.locator('button[type=submit]').click()).catch(() => {}), ana.locator('dialog.dlg-balancete').waitFor({ state: 'detached', timeout: 60000 })]);
  await ana.locator('dialog.dlg-balancete').waitFor({ state: 'detached', timeout: 60000 });
  await toast(ana, 'Balancete montado e juntado ao processo');
  const aM = await esperar(async () => (await arquivosDe(IDM)).find((x) => x.montagem));
  const mm = aM.montagem;
  afirmar(aM.arquivo === 'balancete-12-2026-fms.pdf' && aM.tramite === null && mm.capa === 1 && mm.folhas === 25 && mm.docs.length === 16 && mm.docs[0].ini === 2 && mm.docs[15].tipo === 'outros' && mm.docs[15].carimbo === false,
    'o balancete montado é anexado (capa de 1 folha, com o índice, + 24 folhas), com o índice dos documentos gravado no anexo');
  afirmar(!('contas' in mm) && mm.docs.slice(1, 8).map((x) => x.conta).join() === [C2, C2, C2, C1, C1, C1, C1].join() && !RE_SALDO.test(JSON.stringify(mm)),
    'a montagem guarda a conta de cada documento, em ordem conta a conta, e nenhum saldo');
  const carimbados = mm.docs.filter((x) => x.carimbo);
  afirmar(carimbados.length === 12 && !carimbados.some((x) => /^extrato_(investimentos|cc)$/.test(x.tipo)), 'levam carimbo os 12 relatórios contábeis; os extratos do banco, a capa e os outros documentos não');
  const rsv = aM.reservas;
  afirmar(rsv.length === 2 && rsv[0].uid === ELISA.uid && rsv[1].uid === ANA.uid && rsv.every((r) => r.pos.length === 12)
    && rsv.every((r) => r.pos.map((q) => q.p).join() === carimbados.map((x) => x.fim - 1).join()),
    'os lugares dos carimbos da ordenadora e da contadora são reservados na última folha de cada relatório');
  afirmar(rsv[0].pos.every((q, i) => q.x + q.w <= rsv[1].pos[i].x && Math.abs(q.y + q.h / 2 - (rsv[1].pos[i].y + rsv[1].pos[i].h / 2)) < 1),
    'em cada folha, o carimbo da ordenadora fica à esquerda do da contadora, lado a lado: ' + JSON.stringify(rsv.map((r) => r.pos)));
  afirmar(rsv.every((r) => r.qr === true && /^[A-HJ-NP-Z2-9]{12}$/.test(r.codigo)) && rsv[0].codigo !== rsv[1].codigo && mm.assinam.map((x) => [x.uid, x.modo, x.codigo].join()).join('|') === rsv.map((r) => [r.uid, 'plataforma', r.codigo].join()).join('|'),
    'a montagem reserva o código de conferência (o do QR code) de cada uma e registra quem assina e como');
  // os lugares ficam no espaço em branco, logo abaixo do conteúdo da última folha
  const porArq = Object.fromEntries(fontesBal.map(([nome]) => [nome, pdfsBal[nome]]));
  const abaixo = carimbados.every((x, i) => { const g = porArq[x.arquivo]; return g && rsv.every((r) => r.pos[i].y >= g.fim && r.pos[i].y + r.pos[i].h <= (g.paisagem ? 595 : 842) - 30); });
  afirmar(abaixo, 'cada carimbo reservado fica abaixo do fim do conteúdo e acima do rodapé da folha: ' + carimbados.map((x) => x.arquivo + ' ' + Math.round(porArq[x.arquivo].fim)).join(', '));
  // o PDF guardado: capa com o índice, as folhas de cada documento e o texto pesquisável
  const partesM = (await listar(`/fluxos/${IDM}/arquivos/${aM.id}/partes`)).sort((a, b) => +a.name.split('/p').pop() - +b.name.split('/p').pop()).map((x) => Buffer.from(x.fields.dados.bytesValue, 'base64'));
  const bytesM = Buffer.concat(partesM);
  afirmar(sha(bytesM) === aM.sha256 && (await PDFLIB.PDFDocument.load(bytesM)).getPageCount() === 25, 'o PDF montado guardado no servidor confere com o hash e tem 25 folhas');
  const txtMont = await pdfTexto(bytesM, 'fluxos-balancete-montado.pdf');
  if (txtMont) {
    const [txtCapa, ...resto] = txtMont.split('\f');
    afirmar(/BALANCETE MENSAL/.test(txtCapa) && /dezembro de 2026/.test(txtCapa) && /Folha de conciliação bancária\s+7890-1/.test(txtCapa) && /Folha de conciliação bancária\s+12345-6/.test(txtCapa) && /Outros documentos: OFICIO_SETOR_FICTICIO_/.test(txtCapa) && /NOTA DE ESCLARECIMENTO FICTICIA/.test(resto.join(' ')),
      'a capa traz a competência e o índice (documentos, contas e folhas), e os documentos seguem depois dela');
    afirmar(!RE_SALDO.test(txtCapa), 'a capa não traz saldos nem a situação das contas: ' + (RE_SALDO.exec(txtCapa) || ['nada'])[0]);
  }
  else ok('(pdftotext indisponível: conferência do texto do balancete montado dispensada)');
  const capaFora = pdfForaDaMargem(path.join(SAIDA, 'fluxos-balancete-montado.pdf'), 1);
  if (capaFora) afirmar(capaFora.palavras > 50 && !capaFora.fora.length && capaFora.carimbo,
    'a tabela da capa fica dentro das margens da folha mesmo com o nome de arquivo longo e sem espaço (que quebra na linha): ' + JSON.stringify(capaFora));
  else ok('(pdftotext indisponível: conferência das margens da capa dispensada)');
  await cardAnexos.locator('.lista-anexos > li', { hasText: 'balancete-12-2026-fms.pdf' }).locator('.help', { hasText: 'Balancete montado na plataforma' }).waitFor();
  const resumoM = await cardAnexos.locator('.lista-anexos > li', { hasText: 'balancete-12-2026-fms.pdf' }).locator('.help', { hasText: 'Balancete montado na plataforma' }).textContent();
  afirmar(/16 documento\(s\) em 25 folha\(s\)/.test(resumoM) && /na folha 1/.test(resumoM) && !RE_SALDO.test(resumoM) && !/Contas:/.test(resumoM), 'o cartão Anexos resume a montagem (documentos, folhas e quem tem carimbo reservado), sem os saldos: ' + resumoM);

  // a contadora assina: o carimbo vai em todas as folhas reservadas, com uma só senha
  const liM = (page) => page.locator('.lista-anexos > li', { hasText: 'balancete-12-2026-fms.pdf' });
  await liM(ana).locator('button', { hasText: 'Visualizar' }).click();
  await vis.locator('.vis-folha').nth(24).waitFor();
  await vis.locator('.vis-aba', { hasText: /^Assinar$/ }).click();
  await vis.locator('.vis-reservas', { hasText: 'foram reservados 12 lugar(es)' }).waitFor();
  await esperar(async () => (await vis.locator('.vis-marca.nova.assinatura').count()) === 12);
  afirmar((await vis.locator('.vis-local', { hasText: '12 folhas' }).count()) === 1, 'no visualizador, o carimbo da contadora aparece nos 12 lugares reservados antes de assinar');
  await foto(ana, '42-balancete-reservas');
  await vis.locator('button', { hasText: '✕ Fechar' }).click();
  // ela assina pela seção "Assinar" da página do processo, com a senha (sem precisar do visualizador)
  const secM = ana.locator('#secao-assinar .secao-assinar-doc', { hasText: 'balancete-12-2026-fms.pdf' });
  await secM.locator('.secao-assinar-onde', { hasText: '12 folhas reservadas' }).waitFor();
  afirmar(await secM.locator('.secao-assinar-quem li', { hasText: 'Elisa Ordenadora' }).filter({ hasText: 'Aguardando' }).count() === 1
    && await secM.locator('.secao-assinar-quem li', { hasText: 'Ana Contadora' }).filter({ hasText: 'Aguardando' }).count() === 1
    && (await secM.locator('input[name=papel]').inputValue()) === 'Contador responsável',
    'a seção Assinar da página lista quem assina o balancete (as duas aguardando) e traz o papel da contadora');
  await secM.locator('input[name=senha]').fill('senha-errada-123');
  await secM.locator('.sa-btn-senha').click();
  await secM.locator('.n-erro', { hasText: /senha/i }).waitFor();
  afirmar((await tramitesDe(IDM)).every((t) => t.tipo !== 'assinatura'), 'com a senha errada, a seção mostra o erro e nada é assinado');
  await secM.locator('input[name=senha]').fill(ANA.senha);
  await secM.locator('.sa-btn-senha').click();
  await toast(ana, 'Documento assinado');
  await aguardarSeq(IDM, 1);
  await secM.locator('.secao-assinar-quem li', { hasText: 'Ana Contadora' }).filter({ hasText: 'com a senha do sistema' }).filter({ hasText: 'em 12 folhas' }).waitFor();
  ok('depois de assinar, a seção mostra a contadora como assinada com a senha, em 12 folhas');
  await liM(ana).locator('button', { hasText: 'Visualizar' }).click();
  await vis.locator('.vis-folha').nth(24).waitFor();
  const exM = JSON.parse((await tramitesDe(IDM)).find((t) => t.seq === 1).extraJSON).assina;
  const cfM = await ler('/conferencias/' + exM.codigo);
  afirmar(exM.codigo === rsv[1].codigo && exM.carimbo.qr === true && exM.carimbo.codigo === true && cfM.assinantes.map((x) => x.modo + ':' + x.codigo).join() === rsv.map((r) => 'plataforma:' + r.codigo).join(),
    'a assinatura com a senha usa o código reservado, leva o QR code no carimbo e registra os dois signatários na conferência pública');
  const lugaresAna = [exM.pos].concat(exM.mais.map(([p, x, y, w, h]) => ({ p, x, y, w, h })));
  // o lugar reservado cabe também o carimbo da assinatura com certificado (um pouco mais largo): o carimbo vai centrado nele
  const dentro = (q, r) => q.p === r.p && q.x >= r.x - 1 && q.y >= r.y - 1 && q.x + q.w <= r.x + r.w + 1 && q.y + q.h <= r.y + r.h + 1;
  afirmar(exM.mais.length === 11 && lugaresAna.every((q, i) => dentro(q, rsv[1].pos[i])),
    'uma só assinatura (um trâmite, uma senha) leva o carimbo da contadora aos 12 lugares reservados para ela');
  await esperar(async () => (await vis.locator('.vis-marca.assinatura:not(.nova)').count()) === 12);
  await vis.locator('.vis-aba', { hasText: /^Assinaturas$/ }).click();
  afirmar((await vis.locator('.vis-lista li', { hasText: ANA.nome }).count()) === 1 && (await vis.locator('.vis-lista li', { hasText: 'folhas ' + rsv[1].pos.map((q) => q.p + 1).join(', ') }).count()) === 1,
    'a lista mostra a assinatura uma vez só, com as folhas em que o carimbo foi posto');
  await vis.locator('button', { hasText: '✕ Fechar' }).click();
  await liM(ana).locator('.anexo-assin', { hasText: 'em 12 folhas' }).waitFor();

  // envio à ordenadora (pedido marcado pelo roteiro); ela assina em lote, nos lugares dela
  await barra(ana, 'Enviar').click();
  d = dialogo(ana);
  await d.locator('.bloco-pedido input[name=pedirAssinatura]:checked').waitFor();
  await assinar(ana, ANA.senha, 'Assinar e enviar');
  await toast(ana, 'Processo enviado');
  await aguardarSeq(IDM, 2);
  await elisa.goto(BASE + '#/fluxos');
  await elisa.locator('.pasta-assinar').click();
  await linhaDe(elisa, IDM).locator('td.col-sel input').check();
  await elisa.locator('.lote button.assinar-lote').click();
  d = dialogo(elisa);
  await d.locator('h2', { hasText: 'Assinar 1 documento(s)' }).waitFor();
  await assinar(elisa, ELISA.senha, 'Assinar 1 documento(s)');
  d = dialogo(elisa);
  await d.locator('h2', { hasText: 'Assinatura em lote' }).waitFor();
  await d.locator('button', { hasText: 'Fechar' }).click();
  const tEM = await esperar(async () => (await tramitesDe(IDM)).find((t) => t.tipo === 'assinatura' && t.uid === ELISA.uid));
  const exEM = JSON.parse(tEM.extraJSON).assina;
  const lugaresEl = [exEM.pos].concat((exEM.mais || []).map(([p, x, y, w, h]) => ({ p, x, y, w, h })));
  afirmar(exEM.codigo === rsv[0].codigo && exEM.carimbo.qr === true, 'na assinatura em lote, a ordenadora também usa o código reservado e o carimbo com QR code');
  afirmar(lugaresEl.length === 12 && lugaresEl.every((q, i) => dentro(q, rsv[0].pos[i])) && lugaresEl.every((q, i) => !sobrepoe(q, lugaresAna[i])),
    'a ordenadora assina em lote e o carimbo dela vai aos 12 lugares reservados para ela, sem cobrir o da contadora');
  // o PDF com as marcações tem as 24 marcas (12 de cada uma), e o PDF completo do processo lista cada assinatura uma vez
  await ana.goto(BASE + '#/fluxos/' + IDM);
  await liM(ana).locator('.anexo-assin', { hasText: `${ELISA.nome} (Ordenador de despesa), em 12 folhas` }).waitFor();
  await liM(ana).locator('button', { hasText: 'Visualizar' }).click();
  await esperar(async () => (await vis.locator('.vis-marca.assinatura:not(.nova)').count()) === 24);
  await foto(ana, '43-balancete-assinado');
  const marcado = await baixar(ana, async () => { await vis.locator('.menu-susp > button', { hasText: 'Baixar' }).click(); await ana.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'PDF com as marcações' }).click(); });
  const txtMarc = await pdfTexto(marcado.bytes, 'fluxos-balancete-marcado.pdf');
  if (txtMarc) afirmar((txtMarc.match(/Assinado eletronicamente em/g) || []).length >= 24, 'o PDF com as marcações traz os 24 carimbos de assinatura (12 da ordenadora e 12 da contadora)');
  else ok('(pdftotext indisponível: conferência do PDF com as marcações dispensada)');
  {
    // o PDF com as marcações ganha uma faixa de 38 pt embaixo; as posições, contadas do alto, continuam as mesmas
    const qrs = lerQRs(path.join(SAIDA, 'fluxos-balancete-marcado.pdf'), lugaresEl.concat(lugaresAna));
    if (qrs) afirmar(qrs.length === 24 && qrs.every((t, i) => t === BASE + '#/c/' + rsv[i < 12 ? 0 : 1].codigo), 'os 24 QR codes desenhados no PDF são lidos e levam à conferência de cada uma');
    else ok('(LEITOR_QR não definido: leitura dos QR codes do PDF com as marcações dispensada)');
  }
  await vis.locator('button', { hasText: '✕ Fechar' }).click();

  // ===== 15. Balancete assinado com certificado digital ICP-Brasil (Assinador SERPRO simulado, certificados FICTÍCIOS) =====
  console.log('Balancete assinado com certificado digital: campos reservados na montagem, Assinador SERPRO, versões assinadas e conferência');
  await ana.goto(BASE + '#/fluxos');
  await ana.click('button:has-text("+ Novo processo")');
  d = dialogo(ana);
  await d.locator('select[name=assunto]').selectOption({ label: 'Balancete mensal – assinatura do ordenador' });
  await d.locator('select[name=ug]').selectOption('ugFMS');
  await d.locator('input[name=competencia]').fill('2026-11');
  await d.locator('button[type=submit]').click();
  await ana.locator('h1', { hasText: 'Balancete 11/2026 – FMS' }).waitFor();
  const IDI = decodeURIComponent(ana.url().split('#/fluxos/')[1]);
  await cardAnexos.locator('button', { hasText: 'Montar o balancete…' }).click();
  d = dialogo(ana);
  await d.locator('.bal-carimbos figure', { hasText: `Ordenador de despesa: ${ELISA.nome}` }).waitFor();
  // documento bancário sem conta: a montagem para e aponta o campo; informada a conta, ele vai para a sequência certa
  {
    const extrato = (c) => ({ titulo: 'cc', cabecalho: ['Extrato de Conta Corrente', `Conta corrente ${c} FUNDO FICTICIO`, 'Período do extrato 11/2026'] });
    const scpi = (c, cod) => ({ titulo: 'scpi', cabecalho: ['Extrato Bancário do Período de 01/11/2026 até 30/11/2026', `Conta: ${cod} - ${c} BANCO`] });
    const pdfs = {
      'z1.pdf': extrato('55555-5'), 'z2.pdf': extrato('66666-6'), 'y1.pdf': scpi('55555-5', '099990003'), 'y2.pdf': scpi('66666-6', '099990005'),
      'x9.pdf': { titulo: 'conc', cabecalho: ['FOLHA DE CONCILIAÇÃO BANCÁRIA', 'Recurso BANCO FICTICIO MOVIMENTO Banco 001 Conta 099990009'] },
    };
    const arqs = [];
    for (const [name, o] of Object.entries(pdfs)) arqs.push({ name, mimeType: 'application/pdf', buffer: (await pdfBalancete(o)).buffer });
    await d.locator('input[type=file]').setInputFiles(arqs);
    await d.locator('table.bal tbody tr').nth(4).waitFor();
    const nomes = () => d.locator('table.bal tbody .bal-arq').allTextContents().then((l) => l.join());
    const campo = d.locator('input.bal-conta.falta');
    afirmar((await campo.count()) === 1 && (await campo.getAttribute('aria-label')) === 'Conta de x9.pdf', 'a conciliação cuja conta não foi achada fica com o campo da conta em destaque');
    await d.locator('.bal-avisos li.n-erro', { hasText: 'Não achei o número da conta em “x9.pdf”' }).waitFor();
    await foto(ana, '44-balancete-sem-conta');
    await d.locator('button[type=submit]', { hasText: 'Montar e juntar ao processo' }).click();
    await d.locator('.dlg-erro', { hasText: 'Informe na tabela o número da conta de “x9.pdf”' }).waitFor();
    afirmar((await arquivosDe(IDI)).length === 0 && await campo.evaluate((e) => e === document.activeElement), 'sem a conta o balancete não é montado, a mensagem diz qual documento falta e o cursor vai ao campo');
    await campo.fill('66.666-6');
    await campo.press('Enter');
    await esperar(async () => (await nomes()) === 'y1.pdf,z1.pdf,x9.pdf,y2.pdf,z2.pdf');
    afirmar((await campo.count()) === 0 && (await d.locator('input[aria-label="Conta de x9.pdf"]').inputValue()) === '66666-6', 'informada a conta, a conciliação passa para o começo da sequência dela: ' + (await nomes()));
    for (const { name } of arqs) await d.locator(`button[aria-label="Tirar ${name} da lista"]`).click();
    await d.locator('.bal-tabela', { hasText: 'Nenhum PDF escolhido ainda' }).waitFor();
  }
  // extrato do Bradesco (outro título) e extrato da Caixa digitalizado: só imagem, a 1ª folha deitada; lido por OCR
  {
    const digitalizado = async (folhas) => {
      const jpgs = await ana.evaluate((fs_) => fs_.map(({ linhas, deitada }) => {
        const c = document.createElement('canvas'); c.width = 1654; c.height = 2339;
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#222';
        if (deitada) { x.translate(0, c.height); x.rotate(-Math.PI / 2); }
        x.font = '34px Arial, "Liberation Sans", sans-serif';
        linhas.forEach((l, i) => x.fillText(l, 120, 160 + i * 62));
        return c.toDataURL('image/jpeg', 0.8);
      }), folhas);
      const doc = await PDFLIB.PDFDocument.create();
      for (const j of jpgs) { const im = await doc.embedJpg(j); doc.addPage([595, 842]).drawImage(im, { x: 0, y: 0, width: 595, height: 842 }); }
      return Buffer.from(await doc.save());
    };
    const conc = (r, banco, cod) => ({ titulo: 'conc', cabecalho: ['FOLHA DE CONCILIAÇÃO BANCÁRIA', `Recurso ${r} Banco ${banco} Conta ${cod}`, 'Saldo em 30/11/2026 conforme extrato bancario'] });
    const arqs = [
      { name: 'c-bradesco.pdf', buffer: (await pdfBalancete(conc('BRADESCO S.A - C/C 55.555-5', '237', '55.555'))).buffer },
      { name: 'c-caixa.pdf', buffer: (await pdfBalancete(conc('CEF 000512345678-9', '104', '000512345678'))).buffer },
      { name: '55555 1712 banco.pdf', buffer: (await pdfBalancete({ titulo: 'ultimos', cabecalho: ['Extrato (Últimos Lançamentos)', 'Agência | Conta   00123 | 0055555-5', 'Extrato de: Ag: 00123 | CC: 0055555-5', '09/12/2026  SALDO ANTERIOR'] })).buffer },
      { name: 'doc0001.pdf', buffer: await digitalizado([{ linhas: ['Fundação Fictícia de Teste', 'Corumbá, 30 de novembro de 2026', 'Assunto: Classificação de receita de patrocínio', 'Prezado Senhor,', 'Solicito a devida classificação orçamentária da receita referente ao patrocínio.', 'Atenciosamente,'] }]) },
      { name: 'doc0002.pdf', buffer: await digitalizado([
        { deitada: true, linhas: ['GERENCIADOR CAIXA', 'FUNDO FICTICIO DE TESTE', 'Agência: 00123  Conta: 00051 2345678-9', 'Saldo anterior ao período solicitado', 'Extrato no período de 01/11/2026 a 30/11/2026', 'NÃO CONSTA LANÇAMENTO NESTE PERÍODO'] },
        { linhas: ['GERENCIADOR CAIXA', 'Extrato por período', 'Cliente: FUNDO FICTICIO DE TESTE', 'Conta: 0123 | 3703 | 000512345678-9', 'Mês: Novembro/2026', 'Período: 1 - 30', 'Não há lançamentos de extrato.'] }]) },
    ].map((a) => Object.assign({ mimeType: 'application/pdf' }, a));
    await d.locator('input[type=file]').setInputFiles(arqs);
    await d.locator('.bal-prog', { hasText: 'Lendo a imagem do documento digitalizado' }).waitFor();
    await d.locator('table.bal tbody tr').nth(4).waitFor({ timeout: 90000 });
    const nomes = (await d.locator('table.bal tbody .bal-arq').allTextContents()).join();
    afirmar(nomes === 'c-bradesco.pdf,55555 1712 banco.pdf,c-caixa.pdf,doc0002.pdf,doc0001.pdf', 'os extratos do Bradesco e da Caixa (este digitalizado, com a folha deitada) entram na sequência da conta de cada um: ' + nomes);
    const lin = d.locator('table.bal tbody tr', { hasText: 'doc0002.pdf' });
    afirmar((await lin.locator('input.bal-conta').inputValue()) === '512345678-9' && (await lin.locator('select').inputValue()) === 'extrato_cc' && (await lin.textContent()).includes('digitalizado, lido da imagem'),
      'a conta do digitalizado sai certa mesmo com os algarismos separados na imagem, confirmada pela folha de conciliação');
    const avisosB = await d.locator('.bal-avisos').textContent();
    afirmar(avisosB.includes('“55555 1712 banco.pdf” parece ser de dezembro de 2026') && !avisosB.includes('“doc0002.pdf”') && avisosB.includes('1 documento(s) não reconhecido(s)') && avisosB.includes('“doc0001.pdf”'),
      'a conferência aponta o extrato do mês errado e deixa a comunicação digitalizada nos outros documentos');
    await foto(ana, '44-balancete-outros-bancos');
    for (const { name } of arqs) await d.locator(`button[aria-label="Tirar ${name} da lista"]`).click();
    await d.locator('.bal-tabela', { hasText: 'Nenhum PDF escolhido ainda' }).waitFor();
  }
  const escolhidos = ['scan-0007.pdf', 'scan-0003.pdf', 'scan-0012.pdf', 'scan-0016.pdf'];
  await d.locator('input[type=file]').setInputFiles(escolhidos.map((name) => ({ name, mimeType: 'application/pdf', buffer: pdfsBal[name].buffer })));
  await d.locator('table.bal tbody tr').nth(3).waitFor();
  await d.locator('button[type=submit]', { hasText: 'Montar e juntar ao processo' }).click();
  const confI = ana.locator('dialog[open]', { hasText: 'aviso(s) na conferência' });
  await Promise.race([confI.waitFor({ timeout: 60000 }).then(() => confI.locator('button[type=submit]').click()).catch(() => {}), ana.locator('dialog.dlg-balancete').waitFor({ state: 'detached', timeout: 60000 })]);
  await ana.locator('dialog.dlg-balancete').waitFor({ state: 'detached', timeout: 60000 });
  const aI = await esperar(async () => (await arquivosDe(IDI)).find((x) => x.montagem));
  const rI = aI.reservas;
  afirmar(rI.length === 2 && rI.every((r, k) => r.pos.length === 4 && r.icp && r.icp.assinatura === `Assinatura${k + 1}` && r.icp.carimbos.length === 3 && r.icp.carimbos.every((c, j) => c === `Carimbo${k + 1}_${j + 1}`)),
    'a montagem reserva, para cada pessoa, o campo de assinatura do certificado digital na última folha e campos de carimbo nas demais folhas reservadas');
  const bytesI = Buffer.concat((await listar(`/fluxos/${IDI}/arquivos/${aI.id}/partes`)).sort((a, b) => +a.name.split('/p').pop() - +b.name.split('/p').pop()).map((x) => Buffer.from(x.fields.dados.bytesValue, 'base64')));
  const docI = await PDFLIB.PDFDocument.load(bytesI);
  const camposI = docI.getForm().getFields().map((x) => [x.getName(), x instanceof PDFLIB.PDFSignature ? 'PDFSignature' : x instanceof PDFLIB.PDFTextField ? 'PDFTextField' : '?']);
  afirmar(sha(bytesI) === aI.sha256 && camposI.length === 8 && camposI.filter(([, t]) => t === 'PDFSignature').map(([n]) => n).sort().join() === 'Assinatura1,Assinatura2'
    && camposI.filter(([, t]) => t === 'PDFTextField').length === 6 && !/\/ByteRange/.test(bytesI.toString('latin1')),
    'o PDF montado já traz os 8 campos (2 de assinatura e 6 de carimbo), vazios e sem assinatura: ' + camposI.map((x) => x.join(':')).join(', '));

  // sem o Assinador SERPRO aberto, a tela explica o que fazer
  const liI = (page) => page.locator('.lista-anexos > li').filter({ has: page.locator('.anexo-nome > strong', { hasText: /^balancete-11-2026-fms\.pdf$/ }) });
  await liI(ana).locator('button', { hasText: 'Visualizar' }).click();
  await vis.locator('.vis-folha').nth(aI.montagem.folhas - 1).waitFor();
  await vis.locator('.vis-aba', { hasText: /^Assinar$/ }).click();
  const btnIcp = vis.locator('.vis-painel button', { hasText: 'Assinar com certificado digital (ICP-Brasil)' });
  await btnIcp.waitFor();
  await vis.locator('.vis-painel input[type=password]').fill(ANA.senha);
  await btnIcp.click();
  await vis.locator('.vis-icp-msg', { hasText: 'O Assinador SERPRO não respondeu neste computador' }).waitFor({ timeout: 30000 });
  ok('sem o Assinador SERPRO aberto, a assinatura com certificado explica como abri-lo ou instalá-lo');

  const SIM = await Simulado.iniciar({ titulares: [`${ANA.nome.toUpperCase()}:00000000000`, `${ELISA.nome.toUpperCase()}:00000000000`] });
  try {
    // cancelamento na janela do Assinador
    SIM.modo = 'cancelar';
    await btnIcp.click();
    await vis.locator('.vis-icp-msg', { hasText: 'Você cancelou na janela do Assinador' }).waitFor({ timeout: 30000 });
    ok('o cancelamento na janela do Assinador é informado, sem gravar nada');
    // certificado de outra pessoa: a contadora pode descartar
    SIM.modo = ''; SIM.titular = 2;
    await btnIcp.click();
    d = ana.locator('dialog[open]', { hasText: 'Conferir o certificado' });
    await d.waitFor({ timeout: 30000 });
    afirmar((await d.textContent()).includes(ELISA.nome.toUpperCase()), 'o certificado de outra pessoa é apontado antes de juntar a assinatura');
    await d.locator('button', { hasText: 'Descartar' }).click();
    await vis.locator('.vis-icp-msg', { hasText: 'A assinatura foi descartada' }).waitFor();
    afirmar(!(await arquivosDe(IDI)).some((x) => x.delta) && (await fluxo(IDI)).seq === 0, 'a assinatura descartada não é guardada nem registrada');
    // a contadora assina com o certificado dela: um PIN, quatro folhas
    SIM.titular = 1;
    const pedidosAntes = SIM.pedidos.length;
    await btnIcp.click();
    await toast(ana, 'Documento assinado com certificado digital');
    afirmar(SIM.pedidos.length === pedidosAntes + 1 && SIM.pedidos[SIM.pedidos.length - 1].type === 'hash', 'o Assinador recebe um só pedido de assinatura (um PIN) para as quatro folhas');
    await aguardarSeq(IDI, 1);
    const t1 = (await tramitesDe(IDI)).find((t) => t.seq === 1);
    const ex1 = JSON.parse(t1.extraJSON).assina;
    const v1 = (await arquivosDe(IDI)).find((x) => x.delta);
    afirmar(ex1.codigo === rI.find((r) => r.uid === ANA.uid).codigo && ex1.carimbo.qr === true, 'o carimbo do certificado leva o código e o QR code reservados na montagem');
    afirmar(t1.tipo === 'assinatura' && t1.confirmacao === 'senha' && ex1.icp && ex1.icp.titular === ANA.nome.toUpperCase() && ex1.icp.campo === 'Assinatura2' && ex1.icp.versao === v1.id
      && ex1.arquivo === aI.id && ex1.mais.length === 3 && v1.tramite === 1 && v1.base === aI.id && v1.versaoDe === aI.id && v1.baseTamanho === aI.tamanho && v1.partes === 1 && (t1.anexos || []).length === 2,
      'o trâmite de assinatura registra o certificado (titular sem o CPF) e sela o balancete e a versão assinada, que guarda só o que a assinatura acrescentou');
    const delta1 = Buffer.concat((await listar(`/fluxos/${IDI}/arquivos/${v1.id}/partes`)).map((x) => Buffer.from(x.fields.dados.bytesValue, 'base64')));
    const pdf1 = Buffer.concat([bytesI, delta1]);
    afirmar(sha(pdf1) === v1.sha256 && pdf1.length === v1.tamanho && delta1.length < 120000, `a versão assinada é o PDF montado mais ${Math.round(delta1.length / 1024)} KB acrescentados ao fim, e confere com o hash registrado`);
    const conf1 = await ler('/conferencias/' + ex1.codigo);
    afirmar(conf1 && conf1.icp && conf1.icp.sha256 === v1.sha256 && conf1.icp.tamanho === v1.tamanho, 'a conferência pública da assinatura guarda o hash do PDF assinado com o certificado');
    await esperar(async () => (await vis.locator('.vis-marca.assinatura:not(.nova)').count()) === 4);
    await vis.locator('.vis-aba', { hasText: /^Assinaturas$/ }).click();
    await vis.locator('.vis-lista li', { hasText: 'Assinatura com certificado digital (ICP-Brasil)' }).waitFor();
    await vis.locator('.vis-cadeia-icp', { hasText: '1 assinatura(s) com certificado' }).waitFor();
    ok('o visualizador mostra a assinatura com certificado nas quatro folhas e a versão assinada');
    await vis.locator('button', { hasText: '✕ Fechar' }).click();

    // a página do QR code da contadora, enquanto a ordenadora ainda não assinou
    const pubA = await novaPagina(browser, 'publico-qr');
    await pubA.goto(BASE + '#/c/' + ex1.codigo);
    const quemAssina = pubA.locator('.conf-signatarios li');
    await quemAssina.filter({ hasText: ELISA.nome }).filter({ hasText: 'Ainda não assinou na plataforma' }).waitFor();
    afirmar((await quemAssina.count()) === 2 && (await quemAssina.filter({ hasText: ANA.nome }).filter({ hasText: 'Assinou com certificado digital (ICP-Brasil)' }).filter({ hasText: 'a assinatura desta consulta' }).count()) === 1,
      'só com a assinatura digital da contadora, o QR code dela mostra quem assina: ela com certificado, a ordenadora ainda não');
    await pubA.close();

    // envio à ordenadora; ela abre (o recebimento muda o processo) e assina com o certificado dela
    await barra(ana, 'Enviar').click();
    d = dialogo(ana);
    await d.locator('.bloco-pedido input[name=pedirAssinatura]:checked').waitFor();
    await assinar(ana, ANA.senha, 'Assinar e enviar');
    await toast(ana, 'Processo enviado');
    await aguardarSeq(IDI, 2);
    await elisa.goto(BASE + '#/fluxos/' + IDI);
    await aguardarSeq(IDI, 3);
    // a seção "Assinar" da página do processo: situação de cada um e, para a ordenadora, os botões à vista (sem o visualizador)
    const sec = elisa.locator('#secao-assinar');
    const quem = (nome) => sec.locator('.secao-assinar-quem li', { hasText: nome });
    await quem('Ana Contadora').filter({ hasText: 'com certificado digital' }).waitFor();
    await sec.locator('.sa-btn-icp').waitFor();
    afirmar(await quem('Elisa Ordenadora').filter({ hasText: 'Aguardando' }).count() === 1 && await sec.locator('.sa-btn-icp').isVisible() && await sec.locator('.sa-btn-senha').isVisible()
      && (await sec.locator('input[name=papel]').inputValue()) === 'Ordenador de despesa' && await sec.evaluate((e) => e.classList.contains('pendente'))
      && (await sec.locator('.secao-assinar-onde').innerText()).includes(`${rI.find((r) => r.uid === ELISA.uid).pos.length} folhas reservadas`),
      'a seção Assinar da página mostra a contadora como já assinada com certificado e, para a ordenadora, o carimbo, o papel, a senha e os dois botões à vista');
    // o aviso "Assinatura pendente" leva à seção (com o cursor na senha), sem abrir o visualizador
    await elisa.locator('.aviso-assinar button', { hasText: 'Assinar agora' }).click();
    await esperar(async () => sec.locator('input[name=senha]').evaluate((e) => document.activeElement === e));
    afirmar(await elisa.locator('div.vis[role=dialog]').count() === 0, 'o botão "Assinar agora" do aviso leva à seção Assinar e põe o cursor na senha');
    await foto(elisa, '44a-secao-assinar');
    await sec.locator('input[name=senha]').fill(ELISA.senha);
    SIM.titular = 2;
    await sec.locator('.sa-btn-icp').click();
    await toast(elisa, 'Assinado com certificado digital');
    const t2 = await esperar(async () => (await tramitesDe(IDI)).find((t) => t.tipo === 'assinatura' && t.uid === ELISA.uid));
    await quem('Elisa Ordenadora').filter({ hasText: 'com certificado digital' }).waitFor();
    await esperar(async () => (await sec.locator('.secao-assinar-form').count()) === 0);
    afirmar(await sec.locator('button', { hasText: 'Baixar a versão assinada (ICP-Brasil)' }).count() === 1 && !(await sec.evaluate((e) => e.classList.contains('pendente'))),
      'depois de assinar pela seção, ela mostra as duas assinaturas com certificado, sem formulário, e oferece a versão assinada');
    const visE = elisa.locator('.vis');
    await liI(elisa).locator('button', { hasText: 'Visualizar' }).click();
    await visE.locator('.vis-folha').nth(aI.montagem.folhas - 1).waitFor();
    // com a escala de 125%, o desenho de cada folha ocupa exatamente a folha (antes saía 25% maior, cortado à direita)
    const medidas = await esperar(async () => {
      // a primeira folha já desenhada (o canvas vazio, antes do desenho, tem 300 px)
      return visE.evaluate((v) => {
        const f = [...v.querySelectorAll('.vis-folha')].find((x) => x.querySelector('canvas') && x.querySelector('canvas').width > 300);
        if (!f) return null;
        const c = f.querySelector('canvas'), rf = f.getBoundingClientRect(), rc = c.getBoundingClientRect();
        return { fw: rf.width, cw: rc.width, fh: rf.height, ch: rc.height, px: c.width, dpr: window.devicePixelRatio };
      });
    });
    afirmar(medidas.dpr === 1.25 && Math.abs(medidas.cw - medidas.fw) <= 1 && Math.abs(medidas.ch - medidas.fh) <= 1 && medidas.px >= Math.floor(medidas.fw * 1.25) - 1,
      `numa tela com escala de 125%, a folha é desenhada do tamanho da moldura (${Math.round(medidas.cw)} × ${Math.round(medidas.ch)} px), na resolução da tela`);
    const ex2 = JSON.parse(t2.extraJSON).assina;
    const arqsI = await arquivosDe(IDI);
    const v2 = arqsI.find((x) => x.delta && x.base === v1.id);
    afirmar(v2 && ex2.icp.versao === v2.id && ex2.icp.campo === 'Assinatura1' && v2.tramite === t2.seq && (await fluxo(IDI)).assinar.length === 0,
      'a ordenadora assina sobre a versão da contadora (a nova versão continua a anterior) e o pedido de assinatura fica cumprido');
    const delta2 = Buffer.concat((await listar(`/fluxos/${IDI}/arquivos/${v2.id}/partes`)).map((x) => Buffer.from(x.fields.dados.bytesValue, 'base64')));
    const pdf2 = Buffer.concat([pdf1, delta2]);
    afirmar(sha(pdf2) === v2.sha256, 'a versão final (com as duas assinaturas) é a anterior mais o acréscimo, e confere com o hash registrado');
    // o PDF baixado no visualizador é o final
    await visE.locator('.vis-aba', { hasText: /^Assinaturas$/ }).click();
    await visE.locator('.vis-cadeia-icp', { hasText: '2 assinatura(s) com certificado' }).waitFor();
    const baixadoI = await baixar(elisa, () => visE.locator('.vis-cadeia-icp button', { hasText: 'Baixar a versão assinada' }).click());
    afirmar(sha(baixadoI.bytes) === v2.sha256 && /-assinado-icp-2\.pdf$/.test(baixadoI.nome), 'o visualizador baixa a versão com as duas assinaturas: ' + baixadoI.nome);
    fs.writeFileSync(path.join(SAIDA, 'fluxos-balancete-icp.pdf'), pdf2);
    {
      const qrs = lerQRs(path.join(SAIDA, 'fluxos-balancete-icp.pdf'), rI[0].pos.concat(rI[1].pos));
      if (qrs) afirmar(qrs.length === 8 && qrs.every((t, i) => t === BASE + '#/c/' + rI[i < 4 ? 0 : 1].codigo), 'no PDF assinado com os dois certificados, os 8 QR codes (4 da ordenadora e 4 da contadora) são lidos e levam à conferência de cada uma');
      else ok('(LEITOR_QR não definido: leitura dos QR codes do PDF assinado dispensada)');
    }
    // a versão assinada aberta no visualizador mostra os carimbos dentro do PDF
    await visE.locator('.vis-cadeia-icp button', { hasText: 'Abrir a versão assinada' }).click();
    await visE.locator('.vis-aviso', { hasText: 'Versão assinada com certificado digital (ICP-Brasil) nº 2 de 2' }).waitFor();
    const painelV = visE.locator('.vis-painel');
    await painelV.locator('h3', { hasText: 'Assinaturas com certificado digital neste arquivo' }).waitFor();
    afirmar(await painelV.locator('.vis-lista li', { hasText: 'Ana Contadora' }).count() === 1 && await painelV.locator('.vis-lista li', { hasText: 'Elisa Ordenadora' }).count() === 1
      && await painelV.getByText('Ninguém assinou').count() === 0 && await painelV.locator('button', { hasText: 'Abrir o documento original' }).count() === 1,
      'a aba Assinaturas da versão assinada lista as duas assinaturas com certificado (as marcas ficam no original)');
    await visE.locator('.vis-folha').nth(aI.montagem.folhas - 1).waitFor();
    await visE.locator('.vis-folha').nth(aI.montagem.folhas - 1).scrollIntoViewIfNeeded();
    await elisa.waitForTimeout(1200);
    await foto(elisa, '44-balancete-icp');
    await visE.locator('button', { hasText: '✕ Fechar' }).click();

    // conferência fora do navegador: as duas assinaturas, as aparências e as alterações permitidas
    const docF = await PDFLIB.PDFDocument.load(pdf2);
    const txtF = docF.getForm().getFields().filter((x) => x instanceof PDFLIB.PDFTextField);
    afirmar(txtF.length === 6 && txtF.every((x) => /Assinado digitalmente \(ICP-Brasil\) por/.test(x.getText() || '')), 'os 6 lugares de carimbo foram preenchidos (3 de cada pessoa), na mesma revisão de cada assinatura');
    const confI2 = conferirAssinaturasPdf(pdf2, path.join(SIM.pasta, 'ca.crt'));
    afirmar(confI2.brs.length === 2 && confI2.brs[0][2] + confI2.brs[0][3] === pdf1.length && confI2.brs[1][2] + confI2.brs[1][3] === pdf2.length,
      'o PDF final tem as duas assinaturas: a 1ª cobre a versão da contadora (intacta dentro do arquivo) e a 2ª, o arquivo inteiro');
    if (confI2.openssl) afirmar(confI2.openssl.every(Boolean), 'openssl cms -verify confirma as duas assinaturas com a AC de teste');
    else ok('(openssl indisponível: conferência das assinaturas dispensada)');
    if (temComando('pdfsig')) {
      let sig = '';
      try { sig = execFileSync('pdfsig', [path.join(SAIDA, 'fluxos-balancete-icp.pdf')], { encoding: 'utf8' }); } catch (e) { sig = (e.stdout || '') + ''; }
      afirmar((sig.match(/Signature is Valid/g) || []).length === 2, 'pdfsig (poppler) dá as duas assinaturas como válidas');
    } else ok('(pdfsig indisponível)');
    if (process.env.PYHANKO) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pyhanko-'));
      fs.writeFileSync(path.join(tmp, 'v.py'), PYHANKO_SCRIPT);
      const out = execFileSync(process.env.PYHANKO, ['-I', path.join(tmp, 'v.py'), path.join(SIM.pasta, 'ca.crt'), path.join(SAIDA, 'fluxos-balancete-icp.pdf')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      fs.rmSync(tmp, { recursive: true, force: true });
      const linhas = out.trim().split('\n');
      afirmar(linhas.length === 2 && /^Assinatura2 True True True ENTIRE_REVISION FORM_FILLING True$/.test(linhas[0]) && /^Assinatura1 True True True ENTIRE_FILE NONE True$/.test(linhas[1]),
        'pyHanko: as duas assinaturas são válidas; depois da 1ª só houve preenchimento de formulário (os carimbos) e a 2ª assinatura: ' + linhas.join(' | '));
    } else ok('(PYHANKO não definido: conferência do pyHanko dispensada)');
    if (temComando('pdftoppm')) {
      execFileSync('pdftoppm', ['-r', '50', '-png', '-f', String(aI.montagem.folhas), '-l', String(aI.montagem.folhas), path.join(SAIDA, 'fluxos-balancete-icp.pdf'), path.join(SAIDA, 'fluxos-45-balancete-icp-poppler')]);
      ok('a última folha do PDF assinado foi desenhada pelo poppler (fluxos-45-balancete-icp-poppler-*.png)');
    }

    // conferência pública: o PDF final contém, sem alteração, o PDF assinado pela contadora
    const pub = await novaPagina(browser, 'publico-icp');
    await pub.goto(BASE + '#/c/' + ex1.codigo);
    await pub.locator('.conf-ok', { hasText: 'Assinatura com certificado digital ICP-Brasil registrada' }).waitFor();
    const outra = pub.locator('.conf-signatarios li', { hasText: ELISA.nome }).filter({ hasText: 'Assinou com certificado digital (ICP-Brasil)' });
    await outra.waitFor();
    await foto(pub, '46-conferencia-signatarios');
    await outra.locator('a').click();
    await pub.locator('.conf-signatarios li', { hasText: ELISA.nome }).filter({ hasText: 'a assinatura desta consulta' }).waitFor();
    await pub.locator('.conf-signatarios li', { hasText: ANA.nome }).filter({ hasText: 'Assinou com certificado digital' }).waitFor(); // consultada no servidor
    afirmar(pub.url().endsWith('#/c/' + ex2.codigo),
      'com as duas assinaturas digitais, a conferência mostra as duas pessoas, e o código da outra leva à conferência dela');
    await pub.goto(BASE + '#/c/' + ex1.codigo);
    await pub.locator('.conf-signatarios li', { hasText: ANA.nome }).filter({ hasText: 'a assinatura desta consulta' }).waitFor();
    await pub.locator('input[type=file]').setInputFiles({ name: 'balancete-assinado.pdf', mimeType: 'application/pdf', buffer: pdf2 });
    await pub.locator('.notice', { hasText: 'contém, sem alteração, o PDF assinado por esta pessoa' }).waitFor();
    ok('a página pública de conferência reconhece o PDF final como continuação do PDF assinado pela contadora');
    await pub.close();
  } finally {
    await SIM.parar();
  }

  // ===== 16. Ordenador que assina à mão: o carimbo sai impresso na montagem e só a contadora assina (ICP-Brasil) =====
  console.log('Balancete com o ordenador que assina à mão: carimbo impresso, assinatura digital só da contadora, impressão e conferência');
  const MARCOS = { nome: 'Marcos Ordenador Fictício', cargo: 'Secretário Municipal de Exemplo' };
  await ana.goto(BASE + '#/ugs');
  await ana.locator('tr', { hasText: 'Fundo Municipal de Educação' }).locator('button', { hasText: 'Editar' }).click();
  d = dialogo(ana);
  const modoUG = d.locator('select[name=ordenadorAssina]');
  afirmar(await modoUG.isDisabled() && (await modoUG.inputValue()) === 'mao', 'no cadastro da UG, o ordenador sem login assina à mão');
  await d.locator('input[name=ordenadorNome]').fill(MARCOS.nome);
  await d.locator('input[name=ordenadorCargo]').fill(MARCOS.cargo);
  await foto(ana, '47-ug-ordenador-a-mao');
  await d.locator('button[type=submit]', { hasText: 'Salvar alterações' }).click();
  await toast(ana, 'UG atualizada');
  await esperar(async () => (await ler('/ugs/ugFME')).ordenadorNome === MARCOS.nome);

  await ana.goto(BASE + '#/fluxos');
  await ana.click('button:has-text("+ Novo processo")');
  d = dialogo(ana);
  await d.locator('select[name=assunto]').selectOption({ label: 'Balancete mensal – assinatura do ordenador' });
  await d.locator('select[name=ug]').selectOption('ugFME');
  await d.locator('input[name=competencia]').fill('2026-12');
  await d.locator('.notice.info', { hasText: `(${MARCOS.nome}) assina à mão` }).waitFor();
  await d.locator('button[type=submit]').click();
  await ana.locator('h1', { hasText: 'Balancete 12/2026 – FME' }).waitFor();
  const IDP = decodeURIComponent(ana.url().split('#/fluxos/')[1]);
  await ana.locator('.aviso-mao', { hasText: 'assina este balancete à mão' }).waitFor();
  afirmar((await ana.locator('.notice.warn', { hasText: 'ainda não tem o login do ordenador' }).count()) === 0, 'o “Novo processo” e a página informam que o ordenador assina à mão, sem cobrar o login dele');

  await cardAnexos.locator('button', { hasText: 'Montar o balancete…' }).click();
  d = dialogo(ana);
  const figM = d.locator('.bal-carimbos figure.mao');
  await figM.filter({ hasText: `Ordenador de despesa: ${MARCOS.nome} (assina à mão)` }).waitFor();
  afirmar((await d.locator('select[name=ordenadorAssina]').inputValue()) === 'mao' && await d.locator('select[name=ordenadorAssina] option[value=plataforma]').evaluate((o) => o.disabled),
    'na montagem, quem não tem login só pode assinar à mão');
  // o contador monta o carimbo do ordenador sem login, que fica na UG
  await figM.locator('button', { hasText: 'Editar o carimbo' }).click();
  d = dialogo(ana);
  await d.locator('h2', { hasText: `Carimbo de assinatura – ${MARCOS.nome}` }).waitFor();
  afirmar((await d.locator('fieldset.carimbo-assinatura').isHidden()) && (await d.locator('.carimbo-linha input[type=text]').nth(1).inputValue()) === MARCOS.cargo, 'o editor do carimbo para assinar à mão parte do nome e do cargo e não traz as opções da assinatura eletrônica');
  await d.locator('button', { hasText: '+ Linha' }).click();
  await d.locator('.carimbo-linha input[type=text]').nth(2).fill('Ordenador de Despesas');
  await foto(ana, '48-carimbo-a-mao');
  await d.locator('button[type=submit]', { hasText: 'Salvar o carimbo' }).click();
  await toast(ana, `Carimbo de ${MARCOS.nome} salvo`);
  const gFME = await esperar(async () => { const g = await ler('/ugs/ugFME'); return g.ordenadorCarimbo && g; });
  afirmar(gFME.ordenadorCarimbo.linhas.map((l) => l.t).join('|') === [MARCOS.nome, MARCOS.cargo, 'Ordenador de Despesas'].join('|') && gFME.ordenadorCarimbo.para === MARCOS.nome, 'o carimbo do ordenador sem login é guardado na UG');
  d = dialogo(ana);
  await figM.locator('svg text', { hasText: 'Ordenador de Despesas' }).waitFor();
  await d.locator('input[type=file]').setInputFiles(escolhidos.map((name) => ({ name, mimeType: 'application/pdf', buffer: pdfsBal[name].buffer })));
  await d.locator('table.bal tbody tr').nth(3).waitFor();
  await foto(ana, '49-montar-a-mao');
  await d.locator('button[type=submit]', { hasText: 'Montar e juntar ao processo' }).click();
  const confP = ana.locator('dialog[open]', { hasText: 'aviso(s) na conferência' });
  await Promise.race([confP.waitFor({ timeout: 60000 }).then(() => confP.locator('button[type=submit]').click()).catch(() => {}), ana.locator('dialog.dlg-balancete').waitFor({ state: 'detached', timeout: 60000 })]);
  await ana.locator('dialog.dlg-balancete').waitFor({ state: 'detached', timeout: 60000 });
  const aP = await esperar(async () => (await arquivosDe(IDP)).find((x) => x.montagem));
  const rP = aP.reservas;
  afirmar(rP.length === 1 && rP[0].uid === ANA.uid && rP[0].pos.length === 4 && aP.montagem.assinam.map((x) => [x.nome, x.modo, x.folhas].join()).join('|') === `${MARCOS.nome},mao,4|${ANA.nome},plataforma,4`,
    'só a contadora tem lugar reservado; o ordenador fica registrado como quem assina à mão, em 4 folhas');
  const bytesP = Buffer.concat((await listar(`/fluxos/${IDP}/arquivos/${aP.id}/partes`)).sort((a, b) => +a.name.split('/p').pop() - +b.name.split('/p').pop()).map((x) => Buffer.from(x.fields.dados.bytesValue, 'base64')));
  const camposP = (await PDFLIB.PDFDocument.load(bytesP)).getForm().getFields().map((x) => x.getName()).sort().join();
  const txtP = await pdfTexto(bytesP, 'fluxos-balancete-a-mao.pdf');
  afirmar(camposP === 'Assinatura1,Carimbo1_1,Carimbo1_2,Carimbo1_3', 'o PDF só tem os campos da contadora: ' + camposP);
  if (txtP) afirmar((txtP.match(/Ordenador\s*de\s*Despesas/g) || []).length === 4 && !/Assinado eletronicamente/.test(txtP) && /à mão, sobre o\s+carimbo impresso/.test(txtP),
    'o carimbo do ordenador já sai impresso nas 4 folhas, como texto do PDF, e a capa diz que ele assina à mão');
  else ok('(pdftotext indisponível: conferência do carimbo impresso dispensada)');
  await cardAnexos.locator('.lista-anexos > li', { hasText: aP.arquivo }).locator('.help', { hasText: `carimbo impresso de ${MARCOS.nome}` }).waitFor();
  const secP = ana.locator('#secao-assinar');
  const quemP = (page, nome) => page.locator('#secao-assinar .secao-assinar-quem li', { hasText: nome });
  await quemP(ana, MARCOS.nome).filter({ hasText: 'Assina à mão, no documento impresso (o carimbo já está em 4 folhas)' }).waitFor();
  afirmar((await quemP(ana, ANA.nome).filter({ hasText: 'Aguardando' }).count()) === 1 && (await secP.locator('p.secao-assinar-imprimir', { hasText: `Depois da assinatura de ${ANA.nome}` }).count()) === 1
    && (await secP.locator('button', { hasText: 'Baixar para imprimir' }).count()) === 0, 'a seção Assinar mostra o ordenador à mão e a contadora aguardando; imprimir só depois da assinatura dela');

  const SIM2 = await Simulado.iniciar({ titulares: [`${ANA.nome.toUpperCase()}:00000000000`, `${ELISA.nome.toUpperCase()}:00000000000`] });
  try {
    await secP.locator('input[name=senha]').fill(ANA.senha);
    await secP.locator('.sa-btn-icp').click();
    await toast(ana, 'Assinado com certificado digital');
    await aguardarSeq(IDP, 1);
    await quemP(ana, ANA.nome).filter({ hasText: 'com certificado digital' }).waitFor();
    const vP = (await arquivosDe(IDP)).find((x) => x.delta);
    await secP.locator('.secao-assinar-imprimir', { hasText: `Falta a assinatura à mão de ${MARCOS.nome}` }).waitFor();
    await foto(ana, '50-secao-a-mao');
    afirmar((await ana.locator('.notice', { hasText: 'voltou a ser rascunho' }).count()) === 0, 'o rascunho assinado e nunca enviado não é confundido com o de envio cancelado');
    const impr = await baixar(ana, () => secP.locator('button', { hasText: 'Baixar para imprimir' }).click());
    afirmar(sha(impr.bytes) === vP.sha256 && /-assinado-icp-1\.pdf$/.test(impr.nome), 'depois da assinatura da contadora, “Baixar para imprimir” traz o PDF assinado por ela, com o carimbo do ordenador: ' + impr.nome);
    const arqP = path.join(SAIDA, 'fluxos-balancete-a-mao-assinado.pdf');
    fs.writeFileSync(arqP, impr.bytes);
    const cP = conferirAssinaturasPdf(impr.bytes, path.join(SIM2.pasta, 'ca.crt'));
    afirmar(cP.brs.length === 1 && cP.brs[0][2] + cP.brs[0][3] === impr.bytes.length && (!cP.openssl || cP.openssl[0]), 'a assinatura digital da contadora cobre o arquivo inteiro, inclusive o carimbo impresso do ordenador' + (cP.openssl ? ' (openssl)' : ''));
    if (process.env.PYHANKO) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pyhanko-'));
      fs.writeFileSync(path.join(tmp, 'v.py'), PYHANKO_SCRIPT);
      const out = execFileSync(process.env.PYHANKO, ['-I', path.join(tmp, 'v.py'), path.join(SIM2.pasta, 'ca.crt'), arqP], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      fs.rmSync(tmp, { recursive: true, force: true });
      afirmar(/^Assinatura1 True True True ENTIRE_FILE NONE True$/.test(out.trim()), 'pyHanko: a assinatura da contadora é válida e cobre o arquivo inteiro: ' + out.trim());
    } else ok('(PYHANKO não definido: conferência do pyHanko dispensada)');
    const qrs = lerQRs(arqP, rP[0].pos);
    if (qrs) afirmar(qrs.length === 4 && qrs.every((t) => t === BASE + '#/c/' + rP[0].codigo), 'o QR code da contadora é lido nas 4 folhas (o ordenador, à mão, não tem QR code)');
    else ok('(LEITOR_QR não definido: leitura dos QR codes dispensada)');
    if (temComando('pdftoppm')) execFileSync('pdftoppm', ['-r', '60', '-png', arqP, path.join(SAIDA, 'fluxos-51-balancete-a-mao')]);
  } finally { await SIM2.parar(); }

  // a página do QR code: a contadora assinou com o certificado e o ordenador assina à mão
  const pubP = await novaPagina(browser, 'publico-mao');
  await pubP.goto(BASE + '#/c/' + rP[0].codigo);
  await pubP.locator('.conf-signatarios li', { hasText: MARCOS.nome }).filter({ hasText: 'Assina à mão, no documento impresso' }).waitFor();
  afirmar((await pubP.locator('.conf-signatarios li', { hasText: ANA.nome }).filter({ hasText: 'Assinou com certificado digital (ICP-Brasil)' }).count()) === 1, 'o QR code da via impressa mostra a assinatura digital da contadora e que o ordenador assina à mão');
  await foto(pubP, '52-conferencia-a-mao');
  await pubP.close();

  // envio: sem pedir assinatura ao ordenador, a sugestão é o gerente de GAF, que imprime e colhe a assinatura
  await barra(ana, 'Enviar').click();
  d = dialogo(ana);
  await d.getByText('assina à mão: envie a quem vai imprimir o balancete').waitFor();
  afirmar((await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: DIEGO.nome }).count()) === 1 && (await d.locator('.bloco-pedido input[name=pedirAssinatura]:checked').count()) === 0,
    'no envio, o destinatário sugerido é o gerente de GAF da UG, e nenhum pedido de assinatura vem marcado');
  await assinar(ana, ANA.senha, 'Assinar e enviar');
  await toast(ana, 'Processo enviado');
  const fP = await aguardarSeq(IDP, 2);
  afirmar(fP.emCaixaDe.join() === DIEGO.uid && !(fP.assinar || []).length, 'o balancete vai à caixa do gerente, sem ninguém em “Para assinar”');
  await diego.goto(BASE + '#/fluxos/' + IDP);
  await diego.locator('#secao-assinar button', { hasText: 'Baixar para imprimir' }).waitFor();
  afirmar((await diego.locator('#secao-assinar .secao-assinar-form').count()) === 0 && !(await diego.locator('#secao-assinar').evaluate((e) => e.classList.contains('pendente'))) && (await diego.locator('.aviso-assinar').count()) === 0,
    'o gerente vê a situação e o botão para imprimir, sem formulário de assinatura nem pendência');

  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.caixa-aba', { hasText: 'Acompanhamento mensal' }).click();
  await ana.locator('select[aria-label=Rotina]').selectOption('balancete');
  await ana.locator('input[aria-label=Competência]').fill('2026-12');
  await ana.locator('table.tab-painel tr', { hasText: 'FME – Fundo Municipal de Educação' }).locator('td', { hasText: `${MARCOS.nome} (assina à mão)` }).waitFor();
  ok('o acompanhamento mensal mostra que o ordenador da FME assina à mão');

  // ===== 17. Comunicações: listas suspensas e assinatura com certificado digital ICP-Brasil (Assinador simulado) =====
  console.log('Comunicações: listas suspensas, CI, ofício e despacho assinados com certificado digital ou por outra pessoa');
  await bruno.goto(BASE + '#/fluxos');
  await bruno.click('button:has-text("+ Nova comunicação")');
  d = dialogo(bruno);
  await d.locator('input[name=assunto]').fill('Conferência das retenções');
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Conferência das retenções' }).waitFor();
  const IDK = decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
  const grupos = (page, rotulo) => listaDoc(page, rotulo).sel.evaluate((s) => [...s.querySelectorAll('optgroup')].map((g) => g.label).join());
  afirmar((await grupos(bruno, 'De (quem emite)')).startsWith('Meus setores') && (await grupos(bruno, 'Para (destinatário)')) === 'Setores,Pessoas'
    && (await grupos(bruno, 'Quem assina')).startsWith('Eu,') && (await listaDoc(bruno, 'Fecho').sel.locator('option').allTextContents()).join('|') === '(sem fecho)|Atenciosamente, (mesma hierarquia ou inferior)|Respeitosamente, (autoridade superior)|Outro (escrever)…',
    'De, Para, Fecho e Quem assina são listas suspensas com os setores e as pessoas cadastradas, e todas aceitam outro texto');
  afirmar(!(await listaDoc(bruno, 'Para (destinatário)').txt.isVisible()), 'o campo de texto só aparece em “Outro (escrever)…”');
  await escreverNaLista(bruno, 'Para (destinatário)', 'Arquivo Geral');
  await salvo(bruno);
  dc = JSON.parse((await fluxo(IDK)).dadosJSON);
  afirmar(dc.para === 'Arquivo Geral' && !dc.paraId && (await listaDoc(bruno, 'Para (destinatário)').txt.isVisible()), '“Outro (escrever)…” abre o campo e grava o texto escrito');
  await listaDoc(bruno, 'Para (destinatário)').sel.selectOption({ label: 'Contabilidade' });
  await campoDoc(bruno, 'Texto (separe').fill('Encaminhamos, para conferência, a relação das retenções da competência de novembro.\n\nPermanecemos à disposição para os esclarecimentos necessários.');
  await campoDoc(bruno, 'Portaria, CRC ou matrícula').fill('Matrícula nº 000-0');
  await campoDoc(bruno, 'Portaria, CRC ou matrícula').blur();
  await salvo(bruno);
  dc = JSON.parse((await fluxo(IDK)).dadosJSON);
  afirmar(dc.para === 'Contabilidade' && dc.paraTipo === 'setor' && dc.paraId === CONT, 'o setor escolhido em Para fica ligado ao cadastro (serve de destinatário no envio)');
  await foto(bruno, '53-ci-listas');
  await bruno.setViewportSize({ width: 390, height: 844 });
  await bruno.locator('.lista-texto').first().scrollIntoViewIfNeeded();
  await foto(bruno, '53b-ci-listas-celular');
  await bruno.setViewportSize({ width: 1280, height: 900 });

  await barra(bruno, 'Enviar').click();
  d = dialogo(bruno);
  await d.locator('.bloco-ass-doc', { hasText: 'Você assina a CI.' }).waitFor();
  await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: 'Contabilidade' }).waitFor();
  const botIcp = (dl) => dl.locator('.dialog-actions button', { hasText: 'Assinar com certificado digital (ICP-Brasil)' });
  afirmar((await botIcp(d).count()) === 1 && (await d.locator('.dialog-actions button', { hasText: 'Assinar com a senha e enviar' }).count()) === 1, 'no envio, o destinatário já vem do “Para” e quem assina escolhe entre o certificado digital e a senha');
  await foto(bruno, '54-ci-enviar');
  await d.locator('.bloco-numero p', { hasText: /sugerimos o seguinte|É a primeira CI/ }).waitFor();
  await d.locator('input[name=numeroTexto]').fill(`101/${ANO}/GAF-S`);
  await d.locator('input[name=senha]').fill(BRUNO.senha);
  await botIcp(d).click();
  await d.locator('.dlg-erro', { hasText: 'O Assinador SERPRO não respondeu neste computador' }).waitFor({ timeout: 30000 });
  afirmar((await arquivosDe(IDK)).length === 0 && (await fluxo(IDK)).status === 'rascunho', 'sem o Assinador SERPRO aberto, o diálogo explica o que fazer e nada é enviado');

  const SIM3 = await Simulado.iniciar({ titulares: [`${BRUNO.nome.toUpperCase()}:00000000000`, `${ANA.nome.toUpperCase()}:00000000000`] });
  const conferirPdf = (bytes, nome, campoAss) => {
    const arq = path.join(SAIDA, nome);
    fs.writeFileSync(arq, bytes);
    const c = conferirAssinaturasPdf(bytes, path.join(SIM3.pasta, 'ca.crt'));
    afirmar(c.brs.length === 1 && c.brs[0][2] + c.brs[0][3] === bytes.length && (!c.openssl || c.openssl[0]), `${nome}: a assinatura digital cobre o arquivo inteiro` + (c.openssl ? ' e o openssl a confirma' : ''));
    if (temComando('pdfsig')) {
      let sig = '';
      try { sig = execFileSync('pdfsig', [arq], { encoding: 'utf8' }); } catch (e) { sig = (e.stdout || '') + ''; }
      afirmar(/Signature is Valid/.test(sig), `${nome}: pdfsig (poppler) dá a assinatura como válida`);
    }
    if (process.env.PYHANKO) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pyhanko-'));
      fs.writeFileSync(path.join(tmp, 'v.py'), PYHANKO_SCRIPT);
      const out = execFileSync(process.env.PYHANKO, ['-I', path.join(tmp, 'v.py'), path.join(SIM3.pasta, 'ca.crt'), arq], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      fs.rmSync(tmp, { recursive: true, force: true });
      afirmar(new RegExp(`^${campoAss} True True True ENTIRE_FILE NONE True$`).test(out.trim()), `${nome}: pyHanko, válida e cobrindo o arquivo inteiro: ` + out.trim());
    }
    if (temComando('pdftoppm')) execFileSync('pdftoppm', ['-r', '70', '-png', arq, path.join(SAIDA, 'fluxos-55-' + nome.replace(/\.pdf$/, ''))]);
    return arq;
  };
  let codCI = '', shaCI = '';
  try {
    // cancelado na janela do Assinador e certificado de outra pessoa: nada é gravado
    SIM3.modo = 'cancelar';
    await botIcp(d).click();
    await d.locator('.dlg-erro', { hasText: 'Você cancelou na janela do Assinador' }).waitFor({ timeout: 30000 });
    SIM3.modo = ''; SIM3.titular = 2;
    await botIcp(d).click();
    const confC = bruno.locator('dialog[open]', { hasText: 'Conferir o certificado' });
    await confC.waitFor({ timeout: 30000 });
    await confC.locator('button', { hasText: 'Descartar' }).click();
    await bruno.locator('.dlg-erro', { hasText: 'A assinatura foi descartada, e nada foi enviado' }).waitFor();
    await esperar(async () => (await arquivosDe(IDK)).length === 0);
    afirmar((await fluxo(IDK)).seq === 0 && !(await listar(`/comNum/gafsaude_ci_${ANO}/usados`)).some((x) => x.name.endsWith('/101')), 'cancelar no Assinador ou descartar o certificado de outra pessoa não envia nem gasta o número');

    // assinatura com o certificado e envio, num clique
    SIM3.titular = 1;
    const pedAntes = SIM3.pedidos.length;
    d = dialogo(bruno);
    await botIcp(d).click();
    await toast(bruno, `Comunicação enviada com o número 101/${ANO}/GAF-S`);
    f = await aguardarSeq(IDK, 2);
    const tk = await tramitesDe(IDK);
    const ak = await arquivosDe(IDK);
    const docK = ak.find((x) => x.documento), verK = ak.find((x) => x.delta);
    const exK = JSON.parse(tk[1].extraJSON).assina;
    codCI = exK.codigo; shaCI = verK.sha256;
    afirmar(SIM3.pedidos.length === pedAntes + 1 && tk.map((t) => t.tipo).join() === 'abertura,assinatura,envio' && f.status === 'tramitando' && f.comSetores.join() === CONT && f.docNumero === 101,
      'um só PIN: a CI é assinada (trâmite 1) e enviada ao setor (trâmite 2) com o número escolhido');
    afirmar(docK.documento.numero === `101/${ANO}/GAF-S` && docK.documento.origem === 'comunicacao' && docK.reservas[0].compacto === true && verK.versaoDe === docK.id && exK.icp.titular === BRUNO.nome.toUpperCase() && exK.codigo === docK.reservas[0].codigo,
      'o PDF assinado já traz o número da CI e o código de conferência reservado, e a versão assinada fica guardada no processo');
    await bruno.locator('.sit-doc .n-ok', { hasText: 'com certificado digital (ICP-Brasil)' }).waitFor();
    await bruno.locator('.previa-doc .pc-carimbo svg.carimbo-svg').waitFor();
    afirmar(!(await bruno.locator('.previa-doc .pc-selo').textContent()).includes('não é assinatura digital'), 'a página e a pré-visualização mostram o documento assinado, com o carimbo sobre a linha');
    await bruno.locator('.previa-doc').scrollIntoViewIfNeeded();
    await foto(bruno, '55-ci-assinada');
    const pdfK = await baixar(bruno, () => bruno.locator('.doc-barra button', { hasText: 'Baixar PDF' }).click());
    afirmar(sha(pdfK.bytes) === verK.sha256 && /-assinado-icp-1\.pdf$/.test(pdfK.nome), '“Baixar PDF” entrega o arquivo assinado com o certificado: ' + pdfK.nome);
    const arqK = conferirPdf(pdfK.bytes, 'ci-assinada-icp.pdf', 'Assinatura1');
    const txK = await pdfTexto(pdfK.bytes, 'ci-assinada-icp.pdf');
    if (txK) afirmar(txK.includes(`101/${ANO}/GAF-S`) && txK.includes('Encaminhamos, para conferência') && txK.includes('Matrícula nº 000-0') && txK.includes('SECRETARIA MUNICIPAL DE TESTE') && txK.includes('Assinado digitalmente (ICP-Brasil)'),
      'o PDF assinado traz o papel timbrado, o número, o texto, a matrícula e o carimbo da assinatura');
    const qrK = lerQRs(arqK, docK.reservas[0].pos);
    if (qrK) afirmar(qrK.length === 1 && qrK[0] === BASE + '#/c/' + codCI, 'o QR code impresso na CI é lido e leva à conferência da assinatura');
    else ok('(LEITOR_QR não definido: leitura do QR code da CI dispensada)');

    // PDF completo do processo: a CI assinada nas primeiras folhas, sem repeti-la nos anexos
    const compK = await baixar(bruno, async () => { await bruno.locator('.barra-processo .menu-susp > button', { hasText: 'Mais' }).click(); await bruno.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'Baixar PDF do processo' }).click(); });
    const txC2 = await pdfTexto(compK.bytes, 'ci-processo-completo.pdf');
    if (txC2) afirmar((txC2.match(/Encaminhamos, para conferência/g) || []).length === 1 && (txC2.match(/É o documento das/g) || []).length === 2 && !txC2.includes('Os documentos anexos seguem') && txC2.indexOf('Assinado digitalmente (ICP-Brasil)') < txC2.indexOf('Registro de tramitação')
      && /Assinatura ICP-/.test(txC2), 'o PDF do processo abre com a CI assinada (uma vez só) e registra a assinatura ICP-Brasil');
    execFileSync('sh', ['-c', `command -v pdftoppm >/dev/null && pdftoppm -r 60 -png '${path.join(SAIDA, 'ci-processo-completo.pdf')}' '${path.join(SAIDA, 'fluxos-56-ci-processo')}' || true`]);

    // conferência pública do arquivo assinado
    const pubK = await novaPagina(browser, 'publico-ci');
    await pubK.goto(BASE + '#/c/' + codCI);
    await pubK.locator('.conf-ok', { hasText: 'Assinatura com certificado digital ICP-Brasil registrada' }).waitFor();
    afirmar((await pubK.locator('body').innerText()).includes(`CI nº 101/${ANO}/GAF-S`), 'a página do QR code identifica a CI pelo número');
    await pubK.locator('input[type=file]').setInputFiles({ name: 'ci.pdf', mimeType: 'application/pdf', buffer: pdfK.bytes });
    await pubK.locator('.notice', { hasText: 'é exatamente o PDF assinado por esta pessoa' }).waitFor();
    ok('a conferência pública reconhece o PDF assinado baixado do processo');
    await foto(pubK, '57-conferencia-ci');
    await pubK.close();

    // despacho com certificado: a contadora devolve ao remetente
    await ana.goto(BASE + '#/fluxos/' + IDK);
    await toast(ana, 'Recebimento registrado na tramitação em nome do setor Contabilidade (trâmite 3)');
    await menu(ana, 'Despacho', 'Despachar e devolver ao remetente…');
    d = dialogo(ana);
    await d.locator('.bloco-ass-doc', { hasText: 'Você assina o despacho.' }).waitFor();
    afirmar((await d.locator('.lista-texto[aria-label="Assina (nome)"] select').inputValue()) !== '' && (await d.locator('.lista-texto[aria-label="Interessado (opcional)"] select optgroup').count()) === 3, 'o despacho também tem as listas de interessado, local, assinante e cargo');
    await d.locator('textarea[name=texto]').fill('Conferido. Restitua-se ao setor de origem para arquivamento.');
    await foto(ana, '58-despacho-icp');
    await d.locator('input[name=senha]').fill(ANA.senha);
    SIM3.titular = 2;
    await botIcp(d).click();
    await toast(ana, 'Resposta registrada');
    // a página do remetente está aberta: o recebimento dele (trâmite 6) pode vir em seguida
    const tk2 = await esperar(async () => { const l = await tramitesDe(IDK); return l.length >= 6 && l; });
    f = await fluxo(IDK);
    const xk = JSON.parse(tk2[5].extraJSON).despacho;
    const docD = (await arquivosDe(IDK)).find((x) => x.id === xk.assinado);
    afirmar(tk2[4].tipo === 'assinatura' && tk2[5].tipo === 'resposta' && docD && docD.documento.origem === 'despacho' && f.emCaixaDe.join() === BRUNO.uid, 'o despacho é assinado com o certificado e devolvido ao remetente no mesmo clique');
    const linD = ana.locator('.tramite-doc', { hasText: 'assinado por' });
    await linD.locator('.n-ok', { hasText: 'com certificado digital (ICP-Brasil)' }).waitFor();
    const pdfD2 = await baixar(ana, () => linD.locator('button', { hasText: 'PDF' }).click());
    conferirPdf(pdfD2.bytes, 'despacho-assinado-icp.pdf', 'Assinatura1');
    const compD = await baixar(ana, async () => { await ana.locator('.barra-processo .menu-susp > button', { hasText: 'Mais' }).click(); await ana.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'Baixar PDF do processo' }).click(); });
    const txD2 = await pdfTexto(compD.bytes, 'ci-despacho-processo-completo.pdf');
    // o texto do despacho aparece no registro do trâmite e na folha do despacho
    if (txD2) afirmar((txD2.match(/Assinado digitalmente \(ICP-Brasil\)/g) || []).length === 2 && /É o despacho do/.test(txD2) && (txD2.match(/DESPACHO/g) || []).length === 1, 'no PDF do processo, a CI e o despacho assinados entram uma vez cada, com os carimbos');

    // ofício que outra pessoa assina: o pedido vai no envio, ela assina na seção Assinar e encaminha
    await bruno.goto(BASE + '#/fluxos');
    await bruno.click('button:has-text("+ Nova comunicação")');
    d = dialogo(bruno);
    await d.locator('select[name=tipo]').selectOption('oficio');
    await d.locator('input[name=assunto]').fill('Solicitação de prazo');
    await d.locator('button[type=submit]').click();
    await bruno.locator('h1', { hasText: 'Solicitação de prazo' }).waitFor();
    const IDO = decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
    const opDest = await listaDoc(bruno, 'Nome do destinatário').sel.locator('option', { hasText: DIEGO.nome }).first().textContent();
    await listaDoc(bruno, 'Nome do destinatário').sel.selectOption({ label: opDest });
    afirmar((await listaDoc(bruno, 'Cargo do destinatário').txt.inputValue()) === 'Gerente de GAF' && !!(await listaDoc(bruno, 'Órgão').txt.inputValue()), 'escolher o destinatário na lista preenche o cargo e o órgão');
    await listaDoc(bruno, 'Tratamento').sel.selectOption({ label: 'Ao Senhor' });
    await listaDoc(bruno, 'Vocativo').sel.selectOption({ label: 'Senhor Secretário,' });
    await campoDoc(bruno, 'Texto (separe').fill('Solicitamos a prorrogação, por dez dias, do prazo de entrega dos documentos fiscais.');
    const opAss = await listaDoc(bruno, 'Quem assina').sel.locator('option', { hasText: ANA.nome }).first().textContent();
    await listaDoc(bruno, 'Quem assina').sel.selectOption({ label: opAss });
    const cargoAna = await listaDoc(bruno, 'Cargo de quem assina').txt.inputValue();
    afirmar(!!cargoAna && opAss.includes(cargoAna), 'escolher quem assina preenche o cargo cadastrado: ' + cargoAna);
    await salvo(bruno);
    dc = JSON.parse((await fluxo(IDO)).dadosJSON);
    afirmar(dc.assUid === ANA.uid && dc.destNome === DIEGO.nome && dc.paraId === DIEGO.uid, 'o documento guarda o login de quem assina e o do destinatário');
    await barra(bruno, 'Enviar').click();
    d = dialogo(bruno);
    await d.locator('.bloco-ass-doc input[name=pedirDoc]:checked').waitFor();
    afirmar((await botIcp(d).count()) === 0 && (await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: ANA.nome }).count()) === 1 && (await d.locator('.caminho-assinatura').textContent()).includes(DIEGO.nome),
      'o ofício vai primeiro a quem assina, com o pedido de assinatura, e o diálogo diz a quem ela o encaminha depois');
    await d.locator('.bloco-numero p', { hasText: /sugerimos o seguinte|É o primeiro ofício/ }).waitFor();
    await d.locator('input[name=numeroTexto]').fill(`201/${ANO}/GAF-S`);
    await foto(bruno, '59-oficio-pedido');
    await assinar(bruno, BRUNO.senha, 'Assinar e enviar');
    await toast(bruno, `Comunicação enviada com o número 201/${ANO}/GAF-S`);
    f = await aguardarSeq(IDO, 1);
    const docO = (await arquivosDe(IDO)).find((x) => x.documento);
    afirmar(f.assinar.join() === ANA.uid && docO.tramite === 1 && docO.reservas[0].uid === ANA.uid && docO.documento.numero === `201/${ANO}/GAF-S`, 'o PDF numerado segue no trâmite do envio, com o lugar da contadora reservado');
    await bruno.locator('.sit-doc', { hasText: `Aguardando a assinatura de ${ANA.nome}` }).waitFor();

    await ana.goto(BASE + '#/fluxos/' + IDO);
    const secO = ana.locator('#secao-assinar');
    await secO.locator('.sa-btn-senha').waitFor();
    afirmar((await secO.locator('.secao-assinar-onde').innerText()).includes('vai sobre a linha de assinatura') && (await secO.locator('input[name=papel]').inputValue()) === 'Signatário(a)' && (await secO.locator('button', { hasText: /meu carimbo/ }).count()) === 0,
      'a seção Assinar mostra o ofício à contadora, com o carimbo sobre a linha de assinatura');
    await foto(ana, '60-oficio-assinar');
    await secO.locator('input[name=senha]').fill(ANA.senha);
    await secO.locator('.sa-btn-senha').click();
    await ana.locator('.sit-doc .n-ok', { hasText: 'com a senha do sistema' }).waitFor();
    await esperar(async () => !(await fluxo(IDO)).assinar.length);
    const pdfO = await baixar(ana, () => ana.locator('.doc-barra button', { hasText: 'Baixar PDF' }).click());
    const txO = await pdfTexto(pdfO.bytes, 'oficio-assinado-senha.pdf');
    if (temComando('pdftoppm')) execFileSync('pdftoppm', ['-r', '70', '-png', path.join(SAIDA, 'oficio-assinado-senha.pdf'), path.join(SAIDA, 'fluxos-61-oficio-senha')]);
    if (txO) afirmar(/-assinado\.pdf$/.test(pdfO.nome) && txO.includes('Assinado eletronicamente') && !txO.includes('Assinado digitalmente') && txO.includes(`201/${ANO}/GAF-S`), 'assinado com a senha, o PDF baixado traz o carimbo “Assinado eletronicamente”: ' + pdfO.nome);
    await barra(ana, 'Encaminhar').click();
    d = dialogo(ana);
    await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: DIEGO.nome }).waitFor();
    ok('depois de assinar, o encaminhamento já sugere o destinatário do ofício');
    await d.locator('button', { hasText: 'Cancelar' }).click();

    // comunicação já enviada só com a senha: assinada depois com o certificado; cancelada, alterada e assinada de novo
    await bruno.goto(BASE + '#/fluxos');
    await bruno.click('button:has-text("+ Nova comunicação")');
    d = dialogo(bruno);
    await d.locator('input[name=assunto]').fill('Remessa de notas fiscais');
    await d.locator('button[type=submit]').click();
    await bruno.locator('h1', { hasText: 'Remessa de notas fiscais' }).waitFor();
    const IDR = decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
    await listaDoc(bruno, 'Para (destinatário)').sel.selectOption({ label: 'Contabilidade' });
    await campoDoc(bruno, 'Texto (separe').fill('Remetemos as notas fiscais liquidadas na semana.');
    await salvo(bruno);
    afirmar((await campoDoc(bruno, 'Portaria, CRC ou matrícula').inputValue()) === 'Matrícula nº 000-0', 'a matrícula de quem assina volta preenchida na comunicação seguinte');
    await barra(bruno, 'Enviar').click();
    d = dialogo(bruno);
    await d.locator('.bloco-numero p', { hasText: 'sugerimos o seguinte' }).waitFor();
    await d.locator('input[name=numeroTexto]').fill(`102/${ANO}/GAF-S`);
    await assinar(bruno, BRUNO.senha, 'Assinar com a senha e enviar');
    await toast(bruno, `Comunicação enviada com o número 102/${ANO}/GAF-S`);
    await aguardarSeq(IDR, 1);
    await bruno.locator('.sit-doc button', { hasText: 'Assinar com certificado digital (ICP-Brasil)…' }).click();
    d = dialogo(bruno);
    await d.locator('input[name=senha]').fill(BRUNO.senha);
    SIM3.titular = 1;
    await botIcp(d).click();
    await toast(bruno, 'Documento assinado com certificado digital');
    f = await aguardarSeq(IDR, 2);
    let docsR = (await arquivosDe(IDR)).filter((x) => x.documento);
    afirmar(docsR.length === 1 && docsR[0].documento.numero === `102/${ANO}/GAF-S` && f.status === 'tramitando', 'a comunicação já enviada também pode ser assinada depois com o certificado');

    // assinada, mas o envio falha: ao repetir, a assinatura é aproveitada (sem novo PIN); cancelado o envio e mudado o
    // texto, o PDF assinado passa a ser da versão anterior, e o documento é assinado de novo com o mesmo número
    const novaCI = async (assunto, texto) => {
      await bruno.goto(BASE + '#/fluxos');
      await bruno.click('button:has-text("+ Nova comunicação")');
      const dl = dialogo(bruno);
      await dl.locator('input[name=assunto]').fill(assunto);
      await dl.locator('button[type=submit]').click();
      await bruno.locator('h1', { hasText: assunto }).waitFor();
      await listaDoc(bruno, 'Para (destinatário)').sel.selectOption({ label: 'Contabilidade' });
      await campoDoc(bruno, 'Texto (separe').fill(texto);
      return decodeURIComponent(bruno.url().split('#/fluxos/')[1]);
    };
    const IDX = await novaCI('Relação de empenhos', 'Enviamos a relação dos empenhos do mês, na primeira redação.');
    await salvo(bruno);
    await bruno.evaluate(() => {
      const real = RG.fluxos.tramitar;
      RG.fluxos.tramitar = (fl, tipo, o) => { if (tipo !== 'envio') return real(fl, tipo, o); RG.fluxos.tramitar = real; return Promise.reject(new Error('falha de conexão simulada no teste')); };
    });
    await barra(bruno, 'Enviar').click();
    d = dialogo(bruno);
    await d.locator('.bloco-numero p', { hasText: 'sugerimos o seguinte' }).waitFor();
    await d.locator('input[name=numeroTexto]').fill(`103/${ANO}/GAF-S`);
    await d.locator('input[name=senha]').fill(BRUNO.senha);
    const pinAntes = SIM3.pedidos.length;
    await botIcp(d).click();
    await d.locator('.dlg-erro', { hasText: 'falha de conexão simulada' }).waitFor({ timeout: 30000 });
    f = await fluxo(IDX);
    afirmar(f.status === 'rascunho' && f.seq === 1 && (await arquivosDe(IDX)).length === 2, 'se o envio falha depois da assinatura, a CI continua como rascunho, já assinada');
    await d.locator('button', { hasText: 'Cancelar' }).click();
    await barra(bruno, 'Enviar').click();
    d = dialogo(bruno);
    await d.locator('.ja-assinado', { hasText: `com o nº 103/${ANO}/GAF-S` }).waitFor();
    await esperar(async () => (await d.locator('input[name=numeroTexto]').inputValue()) === `103/${ANO}/GAF-S`);
    await d.locator('input[name=senha]').fill(BRUNO.senha);
    await botIcp(d).click();
    await toast(bruno, `Comunicação enviada com o número 103/${ANO}/GAF-S`);
    await aguardarSeq(IDX, 2);
    afirmar(SIM3.pedidos.length === pinAntes + 1 && (await arquivosDe(IDX)).length === 2, 'ao repetir o envio, a assinatura já feita é aproveitada, sem pedir o PIN de novo');
    await menu(bruno, 'Mais', 'Cancelar o último trâmite');
    await assinar(bruno, BRUNO.senha, 'Assinar e cancelar');
    await aguardarSeq(IDX, 3);
    await campoDoc(bruno, 'Texto (separe').fill('Enviamos a relação dos empenhos do mês, na redação final.');
    await salvo(bruno);
    await bruno.locator('.sit-doc .notice', { hasText: 'O documento mudou depois de assinado' }).waitFor();
    await bruno.locator('.lista-anexos', { hasText: 'versão anterior: o documento mudou depois' }).waitFor();
    afirmar((await bruno.locator('#secao-assinar:visible .secao-assinar-doc').count()) === 0, 'alterado o texto depois da assinatura, a página avisa que o PDF assinado é da versão anterior');
    await barra(bruno, 'Enviar').click();
    d = dialogo(bruno);
    afirmar((await d.locator('.bloco-numero:visible').count()) === 0 && (await d.locator('.ja-assinado').count()) === 0, 'no reenvio o número não muda, e o texto novo pede nova assinatura');
    await d.locator('input[name=senha]').fill(BRUNO.senha);
    await botIcp(d).click();
    await toast(bruno, 'Comunicação enviada');
    await aguardarSeq(IDX, 5);
    const pdfX = await baixar(bruno, () => bruno.locator('.doc-barra button', { hasText: 'Baixar PDF' }).click());
    const txX = await pdfTexto(pdfX.bytes, 'ci-reassinada.pdf');
    afirmar((await arquivosDe(IDX)).filter((x) => x.documento).length === 2 && (!txX || (txX.includes('na redação final') && txX.includes(`103/${ANO}/GAF-S`) && txX.includes('Assinado digitalmente'))), 'a CI reassinada traz o texto novo e o mesmo número; a anterior fica guardada nos anexos');
    const compX = await baixar(bruno, async () => { await bruno.locator('.barra-processo .menu-susp > button', { hasText: 'Mais' }).click(); await bruno.locator('.menu-susp-lista:not([hidden]) button', { hasText: 'Baixar PDF do processo' }).click(); });
    const txCX = await pdfTexto(compX.bytes, 'ci-reassinada-processo.pdf');
    if (txCX) afirmar(txCX.indexOf('na redação final') < txCX.indexOf('Registro de tramitação') && txCX.lastIndexOf('na primeira redação') > txCX.indexOf('Registro de tramitação'), 'no PDF do processo, a versão atual vem primeiro e a anterior, entre os anexos');

    // enviada sem o pedido de assinatura: quem está com o processo o faz depois, e a pessoa assina em lote
    const IDY = await novaCI('Quadro de detalhamento', 'Encaminhamos o quadro de detalhamento da despesa.');
    await listaDoc(bruno, 'Quem assina').sel.selectOption({ label: await listaDoc(bruno, 'Quem assina').sel.locator('option', { hasText: DIEGO.nome }).first().textContent() });
    await salvo(bruno);
    await barra(bruno, 'Enviar').click();
    d = dialogo(bruno);
    await d.locator('.bloco-ass-doc input[name=pedirDoc]').uncheck();
    await d.locator('.sel-destinos').first().locator('.chip-dest', { hasText: 'Contabilidade' }).waitFor();
    await d.locator('.bloco-numero p', { hasText: 'sugerimos o seguinte' }).waitFor();
    await d.locator('input[name=numeroTexto]').fill(`104/${ANO}/GAF-S`);
    await assinar(bruno, BRUNO.senha, 'Assinar e enviar');
    await toast(bruno, `Comunicação enviada com o número 104/${ANO}/GAF-S`);
    f = await aguardarSeq(IDY, 1);
    afirmar((await arquivosDe(IDY)).length === 0 && !(f.assinar || []).length, 'sem marcar o pedido, a CI é enviada só com o selo, sem PDF para assinar');
    await bruno.locator('.sit-doc', { hasText: `Sem a assinatura de ${DIEGO.nome} na plataforma: quem está com o processo pode pedi-la aqui` }).waitFor();
    await ana.goto(BASE + '#/fluxos/' + IDY);
    await esperar(async () => (await fluxo(IDY)).seq === 2); // recebimento em nome do setor
    await ana.locator('.sit-doc button', { hasText: `Pedir a assinatura de ${DIEGO.nome}…` }).click();
    await assinar(ana, ANA.senha, 'Assinar e pedir');
    await toast(ana, 'Pedido de assinatura registrado');
    f = await esperar(async () => { const x = await fluxo(IDY); return (x.assinar || []).includes(DIEGO.uid) && x; });
    await diego.goto(BASE + '#/fluxos');
    await diego.locator('.caixa-aba').first().click();
    await diego.locator('.pasta', { hasText: 'Para assinar' }).click();
    const linY = diego.locator(`tr.linha-fluxo:has(a[href="#/fluxos/${IDY}"])`);
    await linY.locator('td.col-sel input').check();
    await diego.locator('.lote button.assinar-lote').click();
    d = dialogo(diego);
    await d.locator('h2', { hasText: 'Assinar 1 documento(s)' }).waitFor();
    await d.locator('.lote-carimbo svg', { hasText: 'Assinado eletronicamente' }).first().waitFor();
    await d.locator('input[name=devolver]').uncheck();
    await d.locator('input[name=senha]').fill(DIEGO.senha);
    await d.locator('button[type=submit]').click();
    await dialogo(diego).locator('h2', { hasText: 'Assinatura em lote' }).waitFor({ timeout: 30000 });
    await dialogo(diego).locator('button', { hasText: 'Fechar' }).click();
    const docY = (await arquivosDe(IDY)).find((x) => x.documento);
    const exY = JSON.parse((await tramitesDe(IDY)).find((t) => t.tipo === 'assinatura').extraJSON).assina;
    const rY = docY.reservas[0].pos[0];
    afirmar(exY.papel === 'Signatário(a)' && exY.codigo === docY.reservas[0].codigo && exY.pos.p === rY.p && exY.pos.x >= rY.x - 0.2 && exY.pos.y >= rY.y - 0.2 && exY.pos.x + exY.pos.w <= rY.x + rY.w + 0.2 && exY.pos.y + exY.pos.h <= rY.y + rY.h + 0.2,
      'a assinatura em lote põe o carimbo no lugar reservado sobre a linha de assinatura');

    // despachar e arquivar com o certificado, numa CI devolvida ao remetente
    await bruno.goto(BASE + '#/fluxos/' + IDK);
    await bruno.locator('.tramite-doc', { hasText: 'assinado por' }).waitFor();
    await menu(bruno, 'Despacho', 'Despachar e arquivar…');
    d = dialogo(bruno);
    await d.locator('.bloco-ass-doc', { hasText: 'Você assina o despacho.' }).waitFor();
    await d.locator('textarea[name=texto]').fill('Ciente da conferência. Arquive-se.');
    await d.locator('input[name=senha]').fill(BRUNO.senha);
    await botIcp(d).click();
    await toast(bruno, 'Processo arquivado');
    f = await esperar(async () => { const x = await fluxo(IDK); return x.status === 'arquivado' && x; });
    const tkF = await tramitesDe(IDK);
    afirmar(tkF[tkF.length - 1].tipo === 'arquivamento' && tkF[tkF.length - 2].tipo === 'assinatura' && !!JSON.parse(tkF[tkF.length - 1].extraJSON).despacho.assinado, 'o despacho de arquivamento também é assinado com o certificado, antes de encerrar o processo');
    await menu(bruno, 'Mais', 'Conferir selos');
    await dialogo(bruno).locator('.notice.info', { hasText: 'Cadeia íntegra' }).waitFor();
    afirmar((await dialogo(bruno).locator('.notice.warn').count()) === 0, 'a cadeia de selos continua íntegra com as assinaturas dos documentos');
    await dialogo(bruno).locator('button', { hasText: 'Fechar' }).click();
  } finally { await SIM3.parar(); }

  const inesperados = toastsErro.filter((t) => !/Senha incorreta/.test(t));
  afirmar(!inesperados.length, 'nenhum aviso de erro inesperado durante o roteiro' + (inesperados.length ? ': ' + inesperados.join(' | ') : ''));
  await browser.close();
  servidor.close();
  if (erros.length) { console.log('\nErros no console do navegador:\n' + erros.join('\n')); process.exit(1); }
  console.log(`\nTodos os ${passo} passos passaram. Capturas em ${SAIDA}`);
})().catch(async (e) => {
  console.error('\n✖ ' + (e.stack || e));
  for (const [nome, p] of paginas) await p.screenshot({ path: path.join(SAIDA, `falha-fluxos-${nome}.png`) }).catch(() => {});
  if (erros.length) console.error('Erros no console do navegador:\n' + erros.join('\n'));
  process.exit(1);
});
