'use strict';
/*
 * Testes das regras de segurança dos Fluxos (fluxos/{id}, trâmites, anexos e visualizações) no emulador.
 * Uso, nesta pasta:  npm run test:regras   (roda este arquivo e regras.test.js, um de cada vez)
 * As operações reproduzem as gravações feitas por js/fluxos.js.
 */
const { test, before, after, beforeEach } = require('node:test');
const fs = require('fs');
const path = require('path');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const firebase = require('firebase/compat/app');
require('firebase/compat/firestore');

const ST = () => firebase.firestore.FieldValue.serverTimestamp();
const FV = firebase.firestore.FieldValue;
const TS = firebase.firestore.Timestamp;

const MASTER = { uid: 'master1', nome: 'Contador Um', email: 'contador@exemplo.gov.br' };
const MASTER2 = { uid: 'master2', nome: 'Contador Dois', email: 'contador2@exemplo.gov.br' };
const GER = { uid: 'ger1', nome: 'Gerente Um', email: 'gerente1@exemplo.gov.br' };
const GER2 = { uid: 'ger2', nome: 'Gerente Dois', email: 'gerente2@exemplo.gov.br' };

const UGS = {
  ugA: { nome: 'Secretaria A', gerentes: ['ger1'], ativo: true, contadorUid: 'master1', contadorNome: 'Contador Um' },
  ugB: { nome: 'Secretaria B', gerentes: ['ger2'], ativo: true, contadorUid: 'master2', contadorNome: 'Contador Dois' },
  ugSem: { nome: 'Sem contador', gerentes: ['ger1'], ativo: true },
};

let env;
const db = (u) => (u ? env.authenticatedContext(u.uid, { email: u.email }).firestore() : env.unauthenticatedContext().firestore());

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-rg',
    firestore: { rules: fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});

after(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = ctx.firestore();
    await d.doc('usuarios/master1').set({ nome: MASTER.nome, email: MASTER.email, perfil: 'master', ativo: true });
    await d.doc('usuarios/master2').set({ nome: MASTER2.nome, email: MASTER2.email, perfil: 'master', ativo: true });
    await d.doc('usuarios/ger1').set({ nome: GER.nome, email: GER.email, perfil: 'gerente', ativo: true });
    await d.doc('usuarios/ger2').set({ nome: GER2.nome, email: GER2.email, perfil: 'gerente', ativo: true });
    for (const [id, ug] of Object.entries(UGS)) await d.doc(`ugs/${id}`).set(ug);
  });
});

// ---------- Operações iguais às do aplicativo ----------

let contador = 1000;
/** Selo de teste: 64 caracteres hexadecimais únicos (as regras conferem a ligação entre selos, não o cálculo). */
const H = (n) => (n == null ? ++contador : n).toString(16).padStart(64, '0');
const agora = () => TS.fromDate(new Date());

function tramiteBase(fluxoId, seq, tipo, autor, hash, hashAnterior, extra) {
  return Object.assign({
    fluxoId, seq, tipo, uid: autor.uid, nome: autor.nome, cargo: '', instante: agora(), para: [], texto: '',
    anexos: [], hashAnterior, confirmacao: 'senha', dadosHash: '', hash, em: ST(),
  }, extra || {});
}

/** Abre o processo (controle + trâmite 0), como criarFluxo(). */
async function abrir(d, autor, o = {}) {
  const ugId = o.ugId || 'ugA', comp = o.comp || '2026-11';
  const id = o.id || `retencoes_reinf_${ugId}_${comp}`;
  const ug = UGS[ugId];
  const hash = H();
  const ref = d.doc(`fluxos/${id}`);
  const b = d.batch();
  b.set(ref, Object.assign({
    modelo: 'retencoes_reinf', titulo: `Retenções ${comp} – ${ug.nome}`, ugId, ugNome: ug.nome, competencia: comp,
    gerentes: ug.gerentes, gerentesNomes: [], contadorUid: ug.contadorUid || '', contadorNome: ug.contadorNome || '',
    status: 'rascunho', seq: 0, ultimoHash: hash, emCaixaDe: [], naoLidoPor: [], arquivadoPor: [], participou: [autor.uid],
    prazoGAF: '2026-12-10', prazoReinf: '2026-12-15', dadosJSON: '{"ci":{"numero":"1/2026"}}',
    criadoEm: ST(), criadoPor: autor.uid, atualizadoEm: ST(), atualizadoPor: autor.uid,
  }, o.fluxo || {}));
  if (!o.semTramite) b.set(ref.collection('tramites').doc('t-0'), tramiteBase(id, 0, 'abertura', autor, hash, '', o.tramite));
  await b.commit();
  return id;
}

const ler = async (id) => {
  let dados;
  await env.withSecurityRulesDisabled(async (ctx) => { dados = (await ctx.firestore().doc(`fluxos/${id}`).get()).data(); });
  return dados;
};

/** Trâmite N+1: mudança do controle + registro do trâmite, no mesmo lote. */
async function passo(d, autor, id, tipo, campos, o = {}) {
  const antes = await ler(id);
  const seq = o.seq != null ? o.seq : antes.seq + 1;
  const hash = o.hash || H();
  const ref = d.doc(`fluxos/${id}`);
  const b = d.batch();
  b.update(ref, Object.assign({
    seq, ultimoHash: hash, atualizadoEm: ST(), atualizadoPor: autor.uid, atualizadoPorNome: o.nomeFalso || autor.nome,
    participou: FV.arrayUnion(autor.uid),
  }, campos));
  b.set(ref.collection('tramites').doc('t-' + seq), tramiteBase(id, seq, o.tipoTramite || tipo, autor, hash, o.hashAnterior != null ? o.hashAnterior : antes.ultimoHash, o.tramite));
  (o.anexos || []).forEach((a) => b.update(ref.collection('arquivos').doc(a), { tramite: seq }));
  return b.commit();
}

const ENVIAR = (f) => ({ status: 'enviado', emCaixaDe: [f.contadorUid], naoLidoPor: [f.contadorUid], enviadoEm: ST() });
const tramEnvio = (f) => ({ dadosJSON: f.dadosJSON, dadosHash: H(), para: [{ uid: f.contadorUid, nome: f.contadorNome }] });

async function enviar(d, autor, id, o = {}) {
  const f = await ler(id);
  return passo(d, autor, id, 'envio', ENVIAR(f), Object.assign({ tramite: tramEnvio(f) }, o));
}

async function comoEnviado() {
  const id = await abrir(db(GER), GER);
  await enviar(db(GER), GER, id);
  return id;
}

async function comoAceito() {
  const id = await comoEnviado();
  const f = await ler(id);
  await passo(db(MASTER), MASTER, id, 'aceite', { status: 'aceito', emCaixaDe: f.emCaixaDe, naoLidoPor: f.gerentes });
  return id;
}

const anexo = (d, autor, id, o = {}) => {
  const ref = d.collection(`fluxos/${id}/arquivos`).doc(o.id || 'a1');
  const n = o.partes != null ? o.partes : 1;
  const b = d.batch();
  b.set(ref, Object.assign({
    arquivo: 'retencoes.pdf', tipo: 'application/pdf', tamanho: 1000, partes: n, sha256: H(), tramite: null,
    uid: autor.uid, nome: autor.nome, em: ST(),
  }, o.meta || {}));
  for (let i = 0; i < n; i++) b.set(ref.collection('partes').doc('p' + i), { dados: firebase.firestore.Blob.fromUint8Array(new Uint8Array(o.bytes != null ? o.bytes : 100)) });
  return b.commit();
};

// ---------- Abertura ----------

test('o gerente da UG abre o processo; gerente de outra UG, não; só participantes leem', async () => {
  const id = await abrir(db(GER), GER);
  await assertSucceeds(db(GER).doc(`fluxos/${id}`).get());
  await assertSucceeds(db(MASTER).doc(`fluxos/${id}`).get());
  await assertSucceeds(db(MASTER2).doc(`fluxos/${id}`).get()); // contador (master) vê tudo
  await assertFails(db(GER2).doc(`fluxos/${id}`).get());
  await assertFails(db(null).doc(`fluxos/${id}`).get());
  await assertFails(abrir(db(GER2), GER2, { ugId: 'ugA', comp: '2026-10' }));
  await assertSucceeds(abrir(db(MASTER), MASTER, { ugId: 'ugA', comp: '2026-09' })); // contador abre em nome do GAF
});

test('abertura recusa dados adulterados: id, competência, vínculos da UG, situação e trâmite 0', async () => {
  await assertFails(abrir(db(GER), GER, { id: 'retencoes_reinf_ugA_2026-12', comp: '2026-11' })); // id diferente de modelo_ug_competencia
  await assertFails(abrir(db(GER), GER, { comp: '2026-13' }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', fluxo: { gerentes: ['ger1', 'ger2'] } })); // gerentes diferentes da UG
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', fluxo: { contadorUid: 'ger1' } })); // outro destinatário
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', fluxo: { status: 'enviado' } }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', fluxo: { seq: 3 } }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', fluxo: { modelo: 'outro' } }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', semTramite: true }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', tramite: { tipo: 'envio' } })); // o trâmite 0 é sempre abertura
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', tramite: { nome: 'Outra Pessoa' } }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', tramite: { uid: 'ger2' } }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', tramite: { hash: 'zz' } }));
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', tramite: { instante: TS.fromDate(new Date(Date.now() - 3600 * 1000)) } })); // hora do cliente muito diferente da do servidor
  await assertFails(abrir(db(GER), GER, { comp: '2026-10', fluxo: { ultimoHash: H() } })); // último selo diferente do trâmite 0
});

test('um processo por UG e competência: a segunda abertura é recusada', async () => {
  await abrir(db(GER), GER);
  await assertFails(abrir(db(GER), GER));
});

// ---------- Edição do rascunho ----------

test('conteúdo: o gerente edita o rascunho; outros gerentes e usuários não; depois do envio, ninguém edita', async () => {
  const id = await abrir(db(GER), GER);
  const edicao = (u, extra) => db(u).doc(`fluxos/${id}`).update(Object.assign({ dadosJSON: '{"ci":{"numero":"2/2026"}}', atualizadoEm: ST(), atualizadoPor: u.uid, atualizadoPorNome: u.nome }, extra));
  await assertSucceeds(edicao(GER));
  await assertSucceeds(edicao(MASTER));
  await assertFails(edicao(GER2));
  await assertFails(edicao(GER, { status: 'aceito' })); // não muda a situação por fora do trâmite
  await assertFails(edicao(GER, { atualizadoPorNome: 'Outro Nome' }));
  await assertFails(edicao(GER, { gerentes: ['ger1', 'ger2'] }));
  await enviar(db(GER), GER, id);
  await assertFails(edicao(GER));
  await assertFails(edicao(MASTER)); // com o contador, só por trâmite
});

// ---------- Tramitação ----------

test('envio: vai para a caixa do contador da UG, com a CI selada; destinatário errado e salto de numeração são recusados', async () => {
  const id = await abrir(db(GER), GER);
  const f = await ler(id);
  await assertFails(passo(db(GER), GER, id, 'envio', Object.assign(ENVIAR(f), { emCaixaDe: ['master2'], naoLidoPor: ['master2'] }), { tramite: tramEnvio(f) }));
  await assertFails(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: Object.assign(tramEnvio(f), { para: [{ uid: 'master2', nome: 'Contador Dois' }] }) }));
  await assertFails(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: Object.assign(tramEnvio(f), { dadosJSON: '{"ci":{"numero":"outro"}}' }) })); // CI selada diferente da gravada
  await assertFails(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: tramEnvio(f), seq: 2 })); // pula o trâmite 1
  await assertFails(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: tramEnvio(f), hashAnterior: H() })); // cadeia quebrada
  await assertFails(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: tramEnvio(f), nomeFalso: 'Outro' }));
  await assertFails(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: Object.assign(tramEnvio(f), { nome: 'Outro' }) }));
  await assertFails(passo(db(GER2), GER2, id, 'envio', ENVIAR(f), { tramite: tramEnvio(f) }));
  await assertSucceeds(enviar(db(GER), GER, id));
  const depois = await ler(id);
  if (depois.status !== 'enviado' || depois.emCaixaDe[0] !== 'master1' || depois.seq !== 1) throw new Error('estado inesperado após o envio');
});

test('UG sem contador responsável não consegue enviar', async () => {
  const id = await abrir(db(GER), GER, { ugId: 'ugSem' });
  const f = await ler(id);
  await assertFails(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: tramEnvio(f) }));
});

test('o trâmite tem de combinar com a mudança: o gerente não aceita, devolve nem transmite o próprio processo', async () => {
  const id = await comoEnviado();
  const f = await ler(id);
  await assertFails(passo(db(GER), GER, id, 'aceite', { status: 'aceito', emCaixaDe: f.emCaixaDe, naoLidoPor: f.gerentes }));
  await assertFails(passo(db(GER), GER, id, 'devolucao', { status: 'devolvido', emCaixaDe: f.gerentes, naoLidoPor: f.gerentes }, { tramite: { texto: 'devolvendo para mim' } }));
  await assertFails(passo(db(GER), GER, id, 'prazo', { status: 'enviado', emCaixaDe: f.emCaixaDe, naoLidoPor: f.naoLidoPor, prazoReinf: '2030-01-01' }));
  // trâmite de um tipo com mudança de outro
  await assertFails(passo(db(MASTER), MASTER, id, 'aceite', { status: 'transmitido', emCaixaDe: [], naoLidoPor: f.gerentes, transmissao: { recibo: 'X' } }));
  await assertFails(passo(db(MASTER), MASTER, id, 'aceite', { status: 'aceito', emCaixaDe: f.emCaixaDe, naoLidoPor: f.gerentes }, { tipoTramite: 'devolucao' }));
});

test('cancelar o envio só é possível enquanto o contador não abriu o processo', async () => {
  const id = await comoEnviado();
  const cancelar = (u) => passo(db(u), u, id, 'cancelamento', { status: 'rascunho', emCaixaDe: [], naoLidoPor: [] });
  await assertFails(cancelar(GER2));
  // o contador abre (marca como lido)
  await assertSucceeds(db(MASTER).doc(`fluxos/${id}`).update({ naoLidoPor: FV.arrayRemove('master1') }));
  await assertFails(cancelar(GER));
  const outro = await comoEnviadoOutro();
  await assertSucceeds(passo(db(GER), GER, outro, 'cancelamento', { status: 'rascunho', emCaixaDe: [], naoLidoPor: [] }));
  // depois de cancelado, volta a ser editável e pode ser reenviado
  await assertSucceeds(db(GER).doc(`fluxos/${outro}`).update({ dadosJSON: '{"x":1}', atualizadoEm: ST(), atualizadoPor: GER.uid, atualizadoPorNome: GER.nome }));
  await assertSucceeds(enviar(db(GER), GER, outro));
});

async function comoEnviadoOutro() {
  const id = await abrir(db(GER), GER, { comp: '2026-10' });
  await enviar(db(GER), GER, id);
  return id;
}

test('devolução: só o contador, com motivo; volta para o GAF, que corrige e reenvia', async () => {
  const id = await comoEnviado();
  const f = await ler(id);
  const dev = (u, texto) => passo(db(u), u, id, 'devolucao', { status: 'devolvido', emCaixaDe: f.gerentes, naoLidoPor: f.gerentes }, { tramite: { texto } });
  await assertFails(dev(MASTER, 'curt'));
  await assertFails(dev(GER, 'Motivo suficientemente longo'));
  await assertSucceeds(dev(MASTER, 'Faltou a retenção do IRRF da nota 123.'));
  const d = await ler(id);
  if (d.status !== 'devolvido' || d.emCaixaDe[0] !== 'ger1') throw new Error('a devolução não foi para a caixa do GAF');
  await assertSucceeds(db(GER).doc(`fluxos/${id}`).update({ dadosJSON: '{"corrigido":true}', atualizadoEm: ST(), atualizadoPor: GER.uid, atualizadoPorNome: GER.nome }));
  await assertSucceeds(enviar(db(GER), GER, id));
});

test('aceite e transmissão: só o contador, na ordem; depois de concluído nada muda o fluxo', async () => {
  const id = await comoEnviado();
  const f = await ler(id);
  const transmitir = (u, o) => passo(db(u), u, id, 'transmissao', Object.assign({ status: 'transmitido', emCaixaDe: [], naoLidoPor: f.gerentes, transmissao: { recibo: '1.2.3-ABC', data: '2026-12-15', eventos: ['R-2010'], por: 'Contador Um' } }, o));
  await assertFails(transmitir(MASTER)); // ainda não foi aceito
  await assertSucceeds(passo(db(MASTER), MASTER, id, 'aceite', { status: 'aceito', emCaixaDe: f.emCaixaDe, naoLidoPor: f.gerentes }));
  await assertFails(transmitir(GER));
  await assertFails(transmitir(MASTER, { transmissao: { recibo: 'x'.repeat(200) } }));
  await assertFails(transmitir(MASTER, { transmissao: 'texto' }));
  await assertSucceeds(transmitir(MASTER));
  const e = await ler(id);
  if (e.status !== 'transmitido' || e.emCaixaDe.length) throw new Error('estado inesperado após a transmissão');
  await assertFails(enviar(db(GER), GER, id));
  await assertFails(passo(db(MASTER), MASTER, id, 'aceite', { status: 'aceito', emCaixaDe: [], naoLidoPor: [] }));
  await assertFails(passo(db(MASTER), MASTER, id, 'devolucao', { status: 'devolvido', emCaixaDe: f.gerentes, naoLidoPor: f.gerentes }, { tramite: { texto: 'reabrindo depois de concluído' } }));
});

test('informação adicional e ajuste de prazos', async () => {
  const id = await comoEnviado();
  const f = await ler(id);
  const info = (u, texto) => passo(db(u), u, id, 'despacho', { status: 'enviado', emCaixaDe: f.emCaixaDe, naoLidoPor: u.uid === 'master1' ? f.gerentes : [f.contadorUid] }, { tramite: { texto } });
  await assertFails(info(GER, ''));
  await assertFails(info(GER2, 'intruso'));
  await assertSucceeds(info(GER, 'Segue observação sobre a nota 123.'));
  await assertSucceeds(info(MASTER, 'Recebido, estou conferindo.'));
  const atual = await ler(id);
  await assertFails(passo(db(GER), GER, id, 'prazo', { status: 'enviado', emCaixaDe: atual.emCaixaDe, naoLidoPor: atual.naoLidoPor, prazoReinf: '2030-01-01' }));
  await assertSucceeds(passo(db(MASTER), MASTER, id, 'prazo', { status: 'enviado', emCaixaDe: atual.emCaixaDe, naoLidoPor: atual.naoLidoPor, prazoReinf: '2026-12-14' }));
  // informação adicional não vale em rascunho
  const r = await abrir(db(GER), GER, { comp: '2026-08' });
  await assertFails(passo(db(GER), GER, r, 'despacho', { status: 'rascunho', emCaixaDe: [], naoLidoPor: [] }, { tramite: { texto: 'em rascunho' } }));
});

test('trâmites são imutáveis e só os participantes os leem', async () => {
  const id = await comoEnviado();
  const ref = (u) => db(u).doc(`fluxos/${id}/tramites/t-1`);
  await assertSucceeds(ref(GER).get());
  await assertSucceeds(ref(MASTER).get());
  await assertFails(ref(GER2).get());
  await assertFails(ref(GER).update({ texto: 'alterado' }));
  await assertFails(ref(MASTER).update({ hash: H() }));
  await assertFails(ref(GER).delete());
  await assertFails(ref(MASTER).delete());
});

test('um trâmite não existe sem a mudança do controle, nem a mudança sem o trâmite', async () => {
  const id = await abrir(db(GER), GER);
  const f = await ler(id);
  // só o trâmite
  await assertFails(db(GER).doc(`fluxos/${id}/tramites/t-1`).set(tramiteBase(id, 1, 'despacho', GER, H(), f.ultimoHash, { texto: 'x' })));
  // só o controle
  await assertFails(db(GER).doc(`fluxos/${id}`).update(Object.assign(ENVIAR(f), { seq: 1, ultimoHash: H(), atualizadoEm: ST(), atualizadoPor: GER.uid, atualizadoPorNome: GER.nome, participou: FV.arrayUnion(GER.uid) })));
  // trâmite com o selo diferente do gravado no controle
  const dg = db(GER);
  const b = dg.batch();
  const h1 = H();
  b.update(dg.doc(`fluxos/${id}`), Object.assign(ENVIAR(f), { seq: 1, ultimoHash: h1, atualizadoEm: ST(), atualizadoPor: GER.uid, atualizadoPorNome: GER.nome, participou: FV.arrayUnion(GER.uid) }));
  b.set(dg.doc(`fluxos/${id}/tramites/t-1`), tramiteBase(id, 1, 'envio', GER, H(), f.ultimoHash, tramEnvio(f)));
  await assertFails(b.commit());
});

// ---------- Estado pessoal ----------

test('lido e arquivado: cada usuário mexe só no próprio estado', async () => {
  const id = await comoEnviado();
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc(`fluxos/${id}`).update({ naoLidoPor: ['master1', 'ger1'] }); });
  const upd = (u, campos) => db(u).doc(`fluxos/${id}`).update(campos);
  await assertFails(upd(MASTER, { naoLidoPor: [] })); // tira também o ger1
  await assertFails(upd(MASTER, { naoLidoPor: ['master1', 'ger1', 'ger2'] })); // não adiciona ninguém
  await assertFails(upd(GER2, { naoLidoPor: FV.arrayRemove('ger1') }));
  await assertSucceeds(upd(MASTER, { naoLidoPor: FV.arrayRemove('master1') }));
  await assertSucceeds(upd(GER, { arquivadoPor: FV.arrayUnion('ger1') }));
  await assertSucceeds(upd(GER, { arquivadoPor: FV.arrayRemove('ger1') }));
  await assertFails(upd(GER, { arquivadoPor: FV.arrayUnion('master1') })); // não arquiva para outra pessoa
  await assertFails(upd(GER, { arquivadoPor: FV.arrayUnion('ger1'), status: 'aceito' }));
});

test('visualizações: cada um registra a própria', async () => {
  const id = await comoEnviado();
  const vista = (u, uid) => db(u).doc(`fluxos/${id}/vistas/${uid}`).set({ uid, nome: u.nome, em: ST() });
  await assertSucceeds(vista(MASTER, 'master1'));
  await assertSucceeds(vista(MASTER, 'master1'));
  await assertFails(vista(MASTER, 'ger1'));
  await assertFails(vista(GER2, 'ger2'));
  await assertSucceeds(db(GER).doc(`fluxos/${id}/vistas/master1`).get());
  await assertFails(db(GER2).doc(`fluxos/${id}/vistas/master1`).get());
});

// ---------- Anexos ----------

test('anexos: o gerente anexa no rascunho; o contador, enquanto confere; limites de tamanho e de partes', async () => {
  const id = await abrir(db(GER), GER);
  await assertSucceeds(anexo(db(GER), GER, id, { id: 'a1' }));
  await assertFails(anexo(db(GER2), GER2, id, { id: 'x' }));
  await assertFails(anexo(db(GER), GER, id, { id: 'x', meta: { uid: 'master1' } })); // autor falso
  await assertFails(anexo(db(GER), GER, id, { id: 'x', meta: { tamanho: 3000001 } }));
  await assertFails(anexo(db(GER), GER, id, { id: 'x', meta: { sha256: 'abc' } }));
  await assertFails(anexo(db(GER), GER, id, { id: 'x', meta: { tramite: 1 } })); // já nasce sem selo
  await assertFails(anexo(db(GER), GER, id, { id: 'x', bytes: 800001 })); // parte maior que o permitido
  await assertSucceeds(anexo(db(GER), GER, id, { id: 'a2', partes: 3, meta: { tamanho: 2000000 } }));
  // parte além do informado nos metadados
  await assertFails(db(GER).doc(`fluxos/${id}/arquivos/a1/partes/p1`).set({ dados: firebase.firestore.Blob.fromUint8Array(new Uint8Array(10)) }));
  await enviar(db(GER), GER, id);
  await assertFails(anexo(db(GER), GER, id, { id: 'a3' })); // com o contador, o gerente não anexa
  await assertSucceeds(anexo(db(MASTER), MASTER, id, { id: 'a4' })); // o contador, sim (ex.: recibo)
  await assertSucceeds(db(GER).doc(`fluxos/${id}/arquivos/a1/partes/p0`).get());
  await assertFails(db(GER2).doc(`fluxos/${id}/arquivos/a1/partes/p0`).get());
});

test('anexo é selado pelo trâmite que o referencia e, depois disso, não pode mais ser removido', async () => {
  const id = await abrir(db(GER), GER);
  await anexo(db(GER), GER, id, { id: 'a1' });
  await anexo(db(GER), GER, id, { id: 'a2' });
  // remover um anexo ainda sem selo: permitido ao autor
  const rem = (u, a) => { const d = db(u); const b = d.batch(); const r = d.doc(`fluxos/${id}/arquivos/${a}`); b.delete(r.collection('partes').doc('p0')); b.delete(r); return b.commit(); };
  await assertFails(rem(GER2, 'a2'));
  await assertSucceeds(rem(GER, 'a2'));
  // selar: o envio atualiza "tramite" do anexo com o número do trâmite
  const f = await ler(id);
  await assertFails(db(GER).doc(`fluxos/${id}/arquivos/a1`).update({ tramite: 1 })); // sozinho, sem o trâmite
  await assertSucceeds(passo(db(GER), GER, id, 'envio', ENVIAR(f), { tramite: Object.assign(tramEnvio(f), { anexos: [{ id: 'a1', nome: 'retencoes.pdf', tamanho: 1000, sha256: H() }] }), anexos: ['a1'] }));
  await assertFails(rem(GER, 'a1'));
  await assertFails(rem(MASTER, 'a1'));
  await assertFails(db(MASTER).doc(`fluxos/${id}/arquivos/a1`).update({ tramite: null, sha256: H() }));
});

// ---------- Descarte ----------

test('rascunho nunca enviado pode ser descartado com anexos; depois de enviado, não', async () => {
  const id = await abrir(db(GER), GER);
  await anexo(db(GER), GER, id, { id: 'a1' });
  await db(GER).doc(`fluxos/${id}/vistas/ger1`).set({ uid: 'ger1', nome: GER.nome, em: ST() });
  const descartar = (u) => {
    const d = db(u);
    const b = d.batch();
    const ref = d.doc(`fluxos/${id}`);
    b.delete(ref.collection('arquivos').doc('a1').collection('partes').doc('p0'));
    b.delete(ref.collection('arquivos').doc('a1'));
    b.delete(ref.collection('vistas').doc('ger1'));
    b.delete(ref.collection('tramites').doc('t-0'));
    b.delete(ref);
    return b.commit();
  };
  await assertFails(descartar(GER2));
  await assertSucceeds(descartar(GER));
  const enviado = await comoEnviadoOutro();
  await assertFails(db(GER).doc(`fluxos/${enviado}`).delete());
  await assertFails(db(MASTER).doc(`fluxos/${enviado}`).delete());
  await assertFails(db(GER).doc(`fluxos/${enviado}/tramites/t-0`).delete());
});

// ---------- Log de auditoria ----------

test('log dos fluxos: o gerente registra o que lhe cabe; o contador, qualquer evento', async () => {
  const log = (u, tipo) => db(u).collection('logs').add({ tipo, resumo: 'x', uid: u.uid, nome: u.nome, perfil: u === MASTER ? 'master' : 'gerente', em: ST() });
  await assertSucceeds(log(GER, 'fluxo_enviado'));
  await assertSucceeds(log(GER, 'fluxo_criado'));
  await assertFails(log(GER, 'fluxo_devolvido'));
  await assertFails(log(GER, 'fluxo_transmitido'));
  await assertSucceeds(log(MASTER, 'fluxo_devolvido'));
  await assertSucceeds(log(MASTER, 'fluxo_transmitido'));
});
