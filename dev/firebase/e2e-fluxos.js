'use strict';
/*
 * Teste ponta a ponta do módulo Fluxos (modo online) com os emuladores do Firebase e o Chromium.
 * Uso, nesta pasta:  npm run test:e2e-fluxos   (capturas em dev/firebase/saida/ ou na pasta do 1º argumento)
 *
 * Roteiro: o gerente de GAF abre o processo de retenções, preenche a CI e o resumo, anexa o relatório do SCPI e
 * encaminha ao contador; outro GAF não o acessa; o contador devolve; o GAF corrige e reenvia; o contador aceita e
 * registra a transmissão; os selos são conferidos e, depois de um trâmite ser adulterado no banco, a conferência
 * acusa o problema.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { chromium } = require('playwright');

const RAIZ = path.resolve(__dirname, '../..');
const SAIDA = path.resolve(process.argv[2] || path.join(__dirname, 'saida'));
const PORTA = 8767;
const BASE = `http://127.0.0.1:${PORTA}/`;
const PROJETO = 'demo-rg';
const FS_REST = `http://127.0.0.1:8080/v1/projects/${PROJETO}/databases/(default)/documents`;
const AUTH_REST = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-chave';

const ANA = { nome: 'Ana Contadora', email: 'ana.contadora@exemplo.gov.br', senha: 'SenhaDaAna2026', perfil: 'master', cargo: 'Contadora' };
const BRUNO = { nome: 'Bruno Gerente', email: 'bruno.gaf@exemplo.gov.br', senha: 'SenhaDoBruno2026', perfil: 'gerente', cargo: 'Gerente de GAF' };
const DIEGO = { nome: 'Diego Gerente', email: 'diego.gaf@exemplo.gov.br', senha: 'SenhaDoDiego2026', perfil: 'gerente', cargo: 'Gerente de GAF' };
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
async function novaPagina(browser, nome) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => erros.push(`[${nome}] pageerror: ${e.stack || e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/PERMISSION_DENIED|permission-denied|Missing or insufficient permissions|status of 4\d\d/.test(m.text())) erros.push(`[${nome}] ${m.text()}`);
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
const PDF = Buffer.from('%PDF-1.4\n% relatório de retenções de teste (SCPI)\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n' + 'linha de dados '.repeat(400));

// ---------- Roteiro ----------

(async () => {
  fs.mkdirSync(SAIDA, { recursive: true });
  await new Promise((r) => servidor.listen(PORTA, '127.0.0.1', r));

  // Semente: contador, dois gerentes e duas UGs
  for (const u of [ANA, BRUNO, DIEGO]) await criarConta(u);
  await gravar('/sistema/publico', { instalado: true, entidade: 'Prefeitura Municipal de Cidade Exemplo' });
  await gravar('/ugs/ugFMS', { nome: 'Fundo Municipal de Saúde', sigla: 'FMS', ativo: true, tipoEntidade: 'fundo', gerentes: [BRUNO.uid], gerentesNomes: [{ uid: BRUNO.uid, nome: BRUNO.nome }], contadorUid: ANA.uid, contadorNome: ANA.nome });
  await gravar('/ugs/ugFME', { nome: 'Fundo Municipal de Educação', sigla: 'FME', ativo: true, tipoEntidade: 'fundo', gerentes: [DIEGO.uid], gerentesNomes: [{ uid: DIEGO.uid, nome: DIEGO.nome }], contadorUid: ANA.uid, contadorNome: ANA.nome });
  const ID = `retencoes_reinf_ugFMS_${COMP}`;

  const browser = await chromium.launch();

  console.log('Gerente de GAF: abre o processo, preenche e encaminha');
  const bruno = await novaPagina(browser, 'bruno');
  await entrar(bruno, BRUNO);
  afirmar((await bruno.locator('.topnav a', { hasText: 'Fluxos' }).count()) === 1, 'menu “Fluxos” aparece para o gerente');
  await bruno.click('.topnav a:has-text("Fluxos")');
  await bruno.locator('.empty-state', { hasText: 'caixa de entrada está vazia' }).waitFor();
  await foto(bruno, '01-caixa-vazia');
  ok('caixa de entrada do gerente começa vazia');

  await bruno.click('button:has-text("+ Novo processo")');
  let d = dialogo(bruno);
  afirmar((await d.locator('select[name=ug] option').count()) === 1, 'o gerente só pode abrir processo da sua própria UG');
  await d.locator('input[name=competencia]').fill(COMP);
  await d.locator('button[type=submit]').click();
  await bruno.locator('h1', { hasText: 'Retenções 11/2026 – FMS' }).waitFor();
  afirmar((await bruno.locator('.selo.fx-rascunho').count()) === 1, 'processo aberto em rascunho');
  let f = await ler('/fluxos/' + ID);
  afirmar(f.seq === 0 && f.contadorUid === ANA.uid && /^[0-9a-f]{64}$/.test(f.ultimoHash), 'trâmite 0 selado e contador da UG gravado como destinatário');

  // tentativa de enviar incompleto
  await bruno.click('.acoes-fluxo button:has-text("Encaminhar ao contador")');
  await dialogo(bruno).locator('li', { hasText: 'número da comunicação interna' }).waitFor();
  afirmar((await dialogo(bruno).locator('li', { hasText: 'Anexe o relatório' }).count()) === 1, 'envio incompleto é recusado listando o que falta');
  await foto(bruno, '02-pendencias');
  await dialogo(bruno).locator('button', { hasText: 'Fechar' }).click();

  // preenchimento
  await bruno.locator('label.field', { hasText: 'Nº da CI' }).locator('input').fill('045/2026');
  const linhas = bruno.locator('table.resumo-tab tbody tr');
  afirmar((await linhas.count()) === 5, 'resumo traz os cinco tributos da EFD-Reinf');
  await linhas.nth(0).locator('select').selectOption('sim');
  await linhas.nth(0).locator('input[aria-label=qtd]').fill('3');
  await linhas.nth(0).locator('input[aria-label=bruto]').fill('100.000,00');
  await linhas.nth(0).locator('input[aria-label=base]').fill('100.000,00');
  await linhas.nth(0).locator('input[aria-label=retido]').fill('11.000,00');
  await linhas.nth(0).locator('input[aria-label=retido]').blur();
  for (let i = 1; i < 5; i++) await linhas.nth(i).locator('select').selectOption('nao');
  await bruno.locator('table.resumo-tab tfoot').getByText('11.000,00').waitFor();
  ok('totais do resumo calculados na tela');
  if (process.env.DEPURAR) console.log('    checkboxes:', await bruno.locator('label.check input[type=checkbox]').count(), 'label.check:', await bruno.locator('label.check').count(), 'todos:', await bruno.locator('input[type=checkbox]').count());
  for (const c of await bruno.locator('label.check input[type=checkbox]').all()) await c.check();
  if (process.env.DEPURAR) console.log('    marcadas logo após check():', await bruno.locator('label.check input:checked').count());
  await salvo(bruno);
  if (process.env.DEPURAR) { console.log('    estado:', await bruno.locator('.acoes-fluxo [role=status]').textContent(), '| marcadas:', await bruno.locator('label.check input:checked').count()); await bruno.waitForTimeout(4000); console.log('    depois:', await bruno.locator('.acoes-fluxo [role=status]').textContent(), '| marcadas:', await bruno.locator('label.check input:checked').count(), '| servidor:', JSON.stringify(JSON.parse((await ler('/fluxos/' + ID)).dadosJSON).declaracoes)); }
  f = await ler('/fluxos/' + ID);
  const dados1 = JSON.parse(f.dadosJSON);
  if (process.env.DEPURAR) console.log('    dados gravados:', JSON.stringify(dados1));
  afirmar(dados1.ci.numero === '045/2026' && dados1.resumo.linhas.inss_mo.retido === 11000 && dados1.declaracoes.totaisConferem === true, 'rascunho salvo automaticamente no servidor');

  // anexo (o hash é calculado no navegador)
  await bruno.locator('section.card', { hasText: 'Anexos' }).locator('input[type=file]').first().setInputFiles({ name: 'retencoes-11-2026.pdf', mimeType: 'application/pdf', buffer: PDF });
  await bruno.locator('.lista-anexos li', { hasText: 'retencoes-11-2026.pdf' }).waitFor();
  await bruno.locator('.lista-anexos .selo', { hasText: 'Aguardando selo' }).waitFor();
  await bruno.locator('.verificacao .n-ok', { hasText: 'Tudo preenchido' }).waitFor();
  const arqs = await esperar(async () => { const r = await rest('GET', `/fluxos/${ID}/arquivos`); return r.documents && r.documents.length ? r : null; });
  const a1 = Object.fromEntries(Object.entries(arqs.documents[0].fields).map(([k, v]) => [k, leitura(v)]));
  afirmar(a1.sha256 === sha(PDF) && a1.tamanho === PDF.length && a1.tramite === null, 'anexo gravado em partes com o SHA-256 calculado no navegador, ainda sem selo');
  await foto(bruno, '03-rascunho-pronto');

  // envio assinado
  await bruno.click('.acoes-fluxo button:has-text("Encaminhar ao contador")');
  d = dialogo(bruno);
  await d.locator('p', { hasText: ANA.nome }).waitFor();
  await d.locator('textarea[name=texto]').fill('Segue o relatório do SCPI de novembro.');
  await foto(bruno, '04-dialogo-envio');
  await d.locator('input[name=senha]').fill('senha-errada');
  await d.locator('button[type=submit]', { hasText: 'Assinar e encaminhar' }).click();
  await d.locator('.dlg-erro', { hasText: 'Senha incorreta' }).waitFor();
  ok('assinatura com senha errada é recusada e o diálogo permanece aberto');
  await assinar(bruno, BRUNO.senha, 'Assinar e encaminhar');
  await toast(bruno, 'Processo encaminhado');
  await bruno.locator('.selo.fx-enviado').waitFor();
  f = await ler('/fluxos/' + ID);
  const t1 = await ler(`/fluxos/${ID}/tramites/t-1`);
  afirmar(f.status === 'enviado' && f.seq === 1 && f.emCaixaDe[0] === ANA.uid && f.naoLidoPor[0] === ANA.uid && f.ultimoHash === t1.hash, 'processo enviado à caixa do contador da UG com o selo do trâmite 1');
  afirmar(t1.hashAnterior === (await ler(`/fluxos/${ID}/tramites/t-0`)).hash && t1.confirmacao === 'senha' && t1.dadosHash === sha(t1.dadosJSON), 'selo encadeado ao anterior, CI selada e senha confirmada');
  const a1b = Object.values((await rest('GET', `/fluxos/${ID}/arquivos`)).documents)[0].fields;
  afirmar(leitura(a1b.tramite) === 1, 'anexo selado pelo trâmite 1');
  await bruno.locator('.doc-ci').waitFor();
  afirmar((await bruno.locator('.acoes-fluxo button:has-text("Cancelar envio")').count()) === 1, 'enquanto o contador não abre, o gerente pode cancelar o envio');
  await foto(bruno, '05-enviado');

  console.log('Outro gerente: sem acesso');
  const diego = await novaPagina(browser, 'diego');
  await entrar(diego, DIEGO);
  await diego.goto(BASE + '#/fluxos/' + ID);
  await diego.locator('.notice', { hasText: 'não encontrado ou sem permissão' }).waitFor();
  ok('gerente de outra UG não abre o processo');
  await diego.goto(BASE + '#/fluxos');
  await diego.locator('.empty-state').waitFor();
  await diego.close();

  console.log('Contador: caixa de entrada, conferência, devolução');
  const ana = await novaPagina(browser, 'ana');
  await entrar(ana, ANA);
  await ana.click('.topnav a:has-text("Fluxos")');
  const linha = ana.locator('tr.linha-fluxo.nao-lido', { hasText: 'FMS' });
  await linha.waitFor();
  afirmar((await ana.locator('.pasta.ativa .badge').textContent()).trim() === '1', 'processo chega à caixa de entrada do contador como não lido (badge 1)');
  await foto(ana, '06-caixa-contador');
  await linha.locator('a').click();
  await ana.locator('.doc-ci').waitFor();
  await ana.locator('.cab-selos .selo-hash').waitFor();
  f = await ler('/fluxos/' + ID);
  afirmar(!f.naoLidoPor.includes(ANA.uid), 'abrir o processo o marca como lido');
  afirmar((await ana.locator('.acoes-fluxo button:has-text("Conferir e aceitar")').count()) === 1 && (await ana.locator('.acoes-fluxo button:has-text("Encaminhar")').count()) === 0, 'contador vê as ações de conferência, e não as do GAF');
  await foto(ana, '07-processo-contador');

  // conferir anexo: baixa e compara o hash
  const baixado = await baixar(ana, () => ana.locator('.lista-anexos button', { hasText: 'Baixar' }).first().click());
  afirmar(baixado.nome === 'retencoes-11-2026.pdf' && sha(baixado.bytes) === sha(PDF), 'anexo baixado do servidor é idêntico ao enviado (hash confere)');

  // conferir um arquivo do computador
  await ana.locator('section.card', { hasText: 'Anexos' }).locator('input[type=file]').nth(1).setInputFiles({ name: 'outro.pdf', mimeType: 'application/pdf', buffer: PDF });
  await dialogo(ana).locator('.notice.info', { hasText: 'idêntico ao anexo' }).waitFor();
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();
  await ana.locator('section.card', { hasText: 'Anexos' }).locator('input[type=file]').nth(1).setInputFiles({ name: 'adulterado.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([PDF, Buffer.from('x')]) });
  await dialogo(ana).locator('.notice.warn', { hasText: 'NÃO corresponde' }).waitFor();
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();
  ok('conferência de arquivo do computador reconhece o idêntico e acusa o alterado');

  await ana.click('.acoes-fluxo button:has-text("Conferir selos")');
  await dialogo(ana).locator('.notice.info', { hasText: 'Cadeia íntegra: 2 trâmite' }).waitFor();
  await foto(ana, '08-conferencia-selos');
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();
  ok('conferência de selos recalcula a cadeia e a considera íntegra');

  // devolução com motivo
  await ana.click('.acoes-fluxo button:has-text("Devolver ao GAF")');
  d = dialogo(ana);
  await d.locator('textarea[name=texto]').fill('Informar na observação a nota fiscal 123, de obra.');
  await assinar(ana, ANA.senha, 'Assinar e devolver');
  await toast(ana, 'Processo devolvido');
  await ana.locator('.selo.fx-devolvido').waitFor();
  ok('contador devolve ao GAF com o motivo');

  console.log('Gerente: corrige e reenvia');
  await bruno.locator('.selo.fx-devolvido').waitFor();
  await bruno.locator('.notice.warn', { hasText: 'nota fiscal 123' }).waitFor();
  await bruno.locator('.proc-grid label.field', { hasText: 'Observações' }).locator('textarea').fill('Nota fiscal 123 (obra) incluída no total.');
  await salvo(bruno);
  await foto(bruno, '09-devolvido');
  await bruno.click('.acoes-fluxo button:has-text("Corrigir e reencaminhar")');
  await assinar(bruno, BRUNO.senha, 'Assinar e encaminhar');
  await toast(bruno, 'Processo encaminhado');
  await bruno.locator('.selo.fx-enviado').waitFor();
  f = await ler('/fluxos/' + ID);
  afirmar(f.seq === 3 && f.status === 'enviado', 'reenvio gera o trâmite 3 (depois da devolução, trâmite 2)');
  const t3 = await ler(`/fluxos/${ID}/tramites/t-3`);
  afirmar(JSON.parse(t3.dadosJSON).resumo.obs.includes('Nota fiscal 123'), 'a CI corrigida é a que fica selada no novo envio');

  console.log('Contador: aceite e transmissão');
  await ana.locator('.selo.fx-enviado').waitFor();
  await ana.click('.acoes-fluxo button:has-text("Conferir e aceitar")');
  await assinar(ana, ANA.senha, 'Assinar e aceitar');
  await toast(ana, 'Conferência registrada');
  await ana.locator('.selo.fx-aceito').waitFor();
  await ana.click('.acoes-fluxo button:has-text("Registrar transmissão")');
  d = dialogo(ana);
  await d.locator('input[name=recibo]').fill('1.2.202611.0000123456');
  await d.locator('input[name="ev-R-2010"]').check();
  await d.locator('input[name="ev-R-2099"]').check();
  await foto(ana, '10-dialogo-transmissao');
  await assinar(ana, ANA.senha, 'Assinar e concluir');
  await toast(ana, 'Transmissão registrada');
  await ana.locator('.selo.fx-transmitido').waitFor();
  await ana.locator('.notice.info', { hasText: '1.2.202611.0000123456' }).waitFor();
  f = await ler('/fluxos/' + ID);
  afirmar(f.status === 'transmitido' && f.seq === 5 && f.transmissao.eventos.join() === 'R-2010,R-2099' && f.emCaixaDe.length === 0, 'transmissão registrada: processo concluído no trâmite 5');
  await foto(ana, '11-concluido');

  await ana.click('.acoes-fluxo button:has-text("Conferir selos")');
  await dialogo(ana).locator('.notice.info', { hasText: 'Cadeia íntegra: 6 trâmite' }).waitFor();
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();
  ok('cadeia com seis trâmites íntegra');

  const pdf = await baixar(ana, () => ana.locator('.acoes-fluxo button', { hasText: 'Baixar PDF' }).click());
  afirmar(pdf.bytes.slice(0, 5).toString() === '%PDF-' && pdf.bytes.length > 5000, 'PDF da CI com o registro de tramitação e os selos é gerado');
  fs.writeFileSync(path.join(SAIDA, 'fluxos-processo.pdf'), pdf.bytes);

  // acompanhamento
  await ana.goto(BASE + '#/fluxos');
  await ana.locator('.pasta', { hasText: 'Acompanhamento' }).click();
  await ana.locator('input[type=month]').fill(COMP);
  await ana.locator('.tab-painel tr', { hasText: 'FMS' }).locator('.selo.fx-transmitido').waitFor();
  afirmar((await ana.locator('.tab-painel tr', { hasText: 'FME' }).locator('.selo', { hasText: 'Não aberto' }).count()) === 1, 'acompanhamento por competência mostra o FMS concluído e o FME ainda não aberto');
  await foto(ana, '12-acompanhamento');

  // arquivar para mim
  await ana.locator('.pasta', { hasText: 'Setor Contabilidade' }).click();
  await ana.locator('tr.linha-fluxo', { hasText: 'FMS' }).waitFor();
  ok('contador vê todos os processos na caixa do setor');

  // adulteração no banco: a conferência de selos acusa
  await ana.goto(BASE + '#/fluxos/' + ID);
  await ana.locator('.selo.fx-transmitido').waitFor();
  await rest('PATCH', `/fluxos/${ID}/tramites/t-1?updateMask.fieldPaths=texto`, campos({ texto: 'texto adulterado direto no banco' }));
  await ana.locator('.tramite-texto', { hasText: 'texto adulterado' }).waitFor();
  await ana.click('.acoes-fluxo button:has-text("Conferir selos")');
  await dialogo(ana).locator('.notice.warn', { hasText: 'ATENÇÃO' }).waitFor();
  afirmar((await dialogo(ana).locator('.n-erro', { hasText: 'foi alterado' }).count()) === 1, 'trâmite adulterado direto no banco é apontado na conferência dos selos');
  await foto(ana, '13-adulteracao-detectada');
  await dialogo(ana).locator('button', { hasText: 'Fechar' }).click();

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
