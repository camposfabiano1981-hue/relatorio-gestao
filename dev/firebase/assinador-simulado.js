'use strict';
/*
 * Assinador SERPRO simulado, só para testes (não faz parte do site). Responde nas mesmas portas e com o mesmo
 * protocolo do programa do SERPRO, mas assina com um certificado FICTÍCIO gerado na hora pelo openssl (uma "AC" de
 * teste com O=ICP-Brasil, sem nenhum valor), para o teste ponta a ponta da página "Testar meu certificado".
 *
 *  - http://127.0.0.1:65056/verify.gif  → imagem 1×1 (o programa está aberto)
 *  - wss://127.0.0.1:65156/signer/       → comandos JSON: sign (type hash ou pdf), list
 *
 * Uso no teste: const S = await require('./assinador-simulado').iniciar(); S.modo = 'cancelar' | 'erro' | 'alterar' | '';
 *   S.titular = 1 | 2 (qual certificado fictício assina), S.pedidos (comandos recebidos), S.pasta (ca.crt e
 *   assinante.crt), await S.parar(). iniciar({ titulares: ['NOME FICTICIO:00000000000', …] }) troca os nomes.
 * Uso manual:   node assinador-simulado.js   (depois abra #/certificado; o navegador precisa aceitar o certificado
 *   do endereço https://127.0.0.1:65156/, como no programa verdadeiro).
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { WebSocketServer } = require('ws');

const PORTA_HTTP = 65056;
const PORTA_WS = 65156;
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const TITULAR = 'PESSOA DE TESTE:00000000000'; // CPF fictício (só zeros): a página não deve exibi-lo
const TITULAR2 = 'OUTRA PESSOA FICTICIA:00000000000'; // segundo titular (relatório com vários signatários)

// ---------- DER mínimo ----------

function comp(n) {
  if (n < 128) return Buffer.from([n]);
  const b = [];
  while (n) { b.unshift(n & 255); n = Math.floor(n / 256); }
  return Buffer.from([0x80 | b.length, ...b]);
}
const tlv = (tag, ...partes) => { const c = Buffer.concat(partes.flat()); return Buffer.concat([Buffer.from([tag]), comp(c.length), c]); };
const seq = (...p) => tlv(0x30, ...p);
const conj = (...p) => tlv(0x31, ...p);
const inteiro = (n) => tlv(0x02, Buffer.from([n]));
const octetos = (b) => tlv(0x04, b);
const NULO = Buffer.from([0x05, 0x00]);
function oid(s) {
  const n = s.split('.').map(Number);
  const b = [40 * n[0] + n[1]];
  n.slice(2).forEach((v) => { const t = [v & 127]; let x = Math.floor(v / 128); while (x) { t.unshift(0x80 | (x & 127)); x = Math.floor(x / 128); } b.push(...t); });
  return tlv(0x06, Buffer.from(b));
}
const utc = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));

function lerTlv(b, p) {
  let l = b[p + 1];
  let q = p + 2;
  if (l & 0x80) { const n = l & 127; l = 0; for (let i = 0; i < n; i++) l = l * 256 + b[q + i]; q += n; }
  return { t: b[p], ini: p, c: q, fim: q + l };
}
function filhos(b, no) { const r = []; let p = no.c; while (p < no.fim) { const k = lerTlv(b, p); r.push(k); p = k.fim; } return r; }

/** Emissor (Name) e número de série (INTEGER) do certificado, em DER. */
function emissorESerie(der) {
  const tbs = filhos(der, lerTlv(der, 0))[0];
  const f = filhos(der, tbs);
  const i = f[0].t === 0xa0 ? 1 : 0;
  return { serie: der.subarray(f[i].ini, f[i].fim), emissor: der.subarray(f[i + 2].ini, f[i + 2].fim) };
}

const OIDS = {
  dados: '1.2.840.113549.1.7.1', assinado: '1.2.840.113549.1.7.2', tipo: '1.2.840.113549.1.9.3', resumo: '1.2.840.113549.1.9.4', hora: '1.2.840.113549.1.9.5',
  'sha256': '2.16.840.1.101.3.4.2.1', 'sha512': '2.16.840.1.101.3.4.2.3', 'rsa-sha256': '1.2.840.113549.1.1.11', 'rsa-sha512': '1.2.840.113549.1.1.13',
};

/** Assinatura CMS destacada (CAdES-BES simplificada) sobre um resumo já calculado. */
function cms(resumo, alg, chave, certDer, acDer) {
  const atributos = [
    seq(oid(OIDS.tipo), conj(oid(OIDS.dados))),
    seq(oid(OIDS.hora), conj(utc(new Date()))),
    seq(oid(OIDS.resumo), conj(octetos(resumo))),
  ].sort(Buffer.compare);
  const assinados = conj(...atributos);
  const assinatura = crypto.sign(alg, assinados, chave);
  const { emissor, serie } = emissorESerie(certDer);
  const implicito = Buffer.concat([Buffer.from([0xa0]), assinados.subarray(1)]);
  const signerInfo = seq(inteiro(1), seq(emissor, serie), seq(oid(OIDS[alg]), NULO), implicito, seq(oid(OIDS['rsa-' + alg]), NULO), octetos(assinatura));
  const sd = seq(inteiro(1), conj(seq(oid(OIDS[alg]), NULO)), seq(oid(OIDS.dados)), tlv(0xa0, certDer, acDer), conj(signerInfo));
  return seq(oid(OIDS.assinado), tlv(0xa0, sd));
}

const pemParaDer = (pem) => Buffer.from(String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');

/** Gera, numa pasta temporária, a AC fictícia, o certificado do assinante e o certificado TLS de 127.0.0.1. */
function gerarCertificados(pasta, nomes) {
  const q = (n) => path.join(pasta, n);
  const ossl = (...a) => execFileSync('openssl', a, { stdio: 'ignore' });
  ossl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', q('ca.key'), '-out', q('ca.crt'), '-days', '30',
    '-subj', '/C=BR/O=ICP-Brasil/OU=Somente para testes/CN=AC FICTICIA DE TESTE', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
  ossl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', q('assinante.key'), '-out', q('assinante.csr'), '-subj', `/C=BR/O=ICP-Brasil/OU=Somente para testes/CN=${nomes[0]}`);
  fs.writeFileSync(q('ext.cnf'), 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature,nonRepudiation\n');
  ossl('x509', '-req', '-in', q('assinante.csr'), '-CA', q('ca.crt'), '-CAkey', q('ca.key'), '-CAcreateserial', '-out', q('assinante.crt'), '-days', '30', '-extfile', q('ext.cnf'));
  ossl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', q('assinante2.key'), '-out', q('assinante2.csr'), '-subj', `/C=BR/O=ICP-Brasil/OU=Somente para testes/CN=${nomes[1]}`);
  ossl('x509', '-req', '-in', q('assinante2.csr'), '-CA', q('ca.crt'), '-CAkey', q('ca.key'), '-CAcreateserial', '-out', q('assinante2.crt'), '-days', '30', '-extfile', q('ext.cnf'));
  ossl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', q('tls.key'), '-out', q('tls.crt'), '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1');
}

async function iniciar(o) {
  o = o || {};
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'assinador-simulado-'));
  // o.titulares: nomes (CN) FICTÍCIOS dos dois certificados, no formato "NOME:CPF" (padrão: TITULAR e TITULAR2)
  const nomes = [(o.titulares && o.titulares[0]) || TITULAR, (o.titulares && o.titulares[1]) || TITULAR2];
  gerarCertificados(pasta, nomes);
  const q = (n) => path.join(pasta, n);
  const titulares = ['assinante', 'assinante2'].map((n) => ({
    chave: crypto.createPrivateKey(fs.readFileSync(q(`${n}.key`))),
    certDer: pemParaDer(fs.readFileSync(q(`${n}.crt`), 'utf8')),
  }));
  const acDer = pemParaDer(fs.readFileSync(q('ca.crt'), 'utf8'));
  const S = { pasta, modo: '', titular: 1, pedidos: [], atraso: o.atraso == null ? 250 : o.atraso };

  const web = http.createServer((req, res) => {
    const u = new URL(req.url, `http://127.0.0.1:${PORTA_HTTP}`);
    if (u.pathname === '/verify.gif') { res.writeHead(200, { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store' }); res.end(GIF); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><title>Assinador simulado</title><p>Assinador SERPRO <strong>simulado</strong> (testes). Pode fechar esta aba.</p>');
  });
  const seguro = https.createServer({ key: fs.readFileSync(q('tls.key')), cert: fs.readFileSync(q('tls.crt')) }, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><title>Assinador simulado</title><p>Conexão segura autorizada (assinador simulado). Pode fechar esta aba.</p>');
  });
  const wss = new WebSocketServer({ server: seguro });
  wss.on('connection', (ws, req) => {
    if (!/^\/signer\/?$/.test(new URL(req.url, 'https://127.0.0.1').pathname)) { ws.close(); return; }
    ws.on('message', (bruto) => {
      let p = null;
      try { p = JSON.parse(String(bruto)); } catch (e) { ws.send(JSON.stringify({ error: 'JSON inválido' })); return; }
      S.pedidos.push(p);
      const responder = (r) => setTimeout(() => ws.send(JSON.stringify(Object.assign({ requestId: p.requestId }, r))), S.atraso);
      if (p.command === 'list') { responder({ commands: ['sign', 'verify', 'attached', 'cosign', 'TimeStamp', 'list'] }); return; }
      if (p.command !== 'sign') { responder({ error: `Comando não suportado pelo simulador: ${p.command}` }); return; }
      if (S.modo === 'cancelar') { responder({ actionCanceled: true }); return; }
      if (S.modo === 'erro') { responder({ error: 'Nenhum certificado encontrado. Verifique se o token está conectado.' }); return; }
      const entrada = Buffer.from(String(p.inputData || ''), 'base64');
      let resumo;
      let alg;
      if (p.type === 'hash') {
        if (entrada.length !== 32 && entrada.length !== 64) { responder({ error: 'Resumo com tamanho inválido.' }); return; }
        alg = entrada.length === 32 ? 'sha256' : 'sha512';
        resumo = Buffer.from(entrada);
      } else if (p.type === 'pdf' || p.type === 'base64' || p.type === 'file') {
        alg = 'sha256';
        resumo = crypto.createHash('sha256').update(entrada).digest();
      } else { responder({ error: `Tipo não suportado pelo simulador: ${p.type}` }); return; }
      if (S.modo === 'alterar') resumo[0] ^= 0xff; // assina um resumo diferente (a página deve acusar)
      const t = titulares[S.titular === 2 ? 1 : 0];
      responder({ signature: cms(resumo, alg, t.chave, t.certDer, acDer).toString('base64'), original: p.inputData });
    });
  });

  const ouvir = (srv, porta) => new Promise((ok, falha) => { srv.once('error', falha); srv.listen(porta, '127.0.0.1', ok); });
  await ouvir(web, PORTA_HTTP);
  await ouvir(seguro, PORTA_WS);
  S.parar = () => new Promise((ok) => {
    wss.clients.forEach((c) => c.terminate());
    wss.close();
    seguro.closeAllConnections && seguro.closeAllConnections();
    web.closeAllConnections && web.closeAllConnections();
    seguro.close(() => web.close(() => { fs.rmSync(pasta, { recursive: true, force: true }); ok(); }));
  });
  return S;
}

/**
 * Assinatura (DER) gravada no /Contents, sem os zeros de preenchimento. O tamanho vem do próprio cabeçalho: cortar os zeros
 * do fim tirava um byte verdadeiro quando a assinatura termina em 00 (1 caso em 256).
 */
function derDoContents(hex) {
  const tudo = Buffer.from(hex, 'hex');
  const n = tudo[1] & 0x7f; // quantos bytes tem o tamanho, na forma longa
  const tam = tudo[1] < 0x80 ? 2 + tudo[1] : 2 + n + parseInt(tudo.subarray(2, 2 + n).toString('hex'), 16);
  return tudo.subarray(0, tam);
}

module.exports = { iniciar, derDoContents, TITULAR, TITULAR2 };

if (require.main === module) {
  iniciar().then((S) => {
    console.log('Assinador SERPRO simulado no ar (certificado FICTÍCIO, só para testes).');
    console.log(`  http://127.0.0.1:${PORTA_HTTP}/verify.gif e wss://127.0.0.1:${PORTA_WS}/signer/`);
    console.log(`  Aceite o certificado em https://127.0.0.1:${PORTA_WS}/ no navegador. AC de teste: ${path.join(S.pasta, 'ca.crt')}`);
    console.log('  Ctrl+C para encerrar.');
    process.on('SIGINT', () => S.parar().then(() => process.exit(0)));
  }).catch((e) => { console.error(e); process.exit(1); });
}
