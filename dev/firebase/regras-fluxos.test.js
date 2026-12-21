'use strict';
/*
 * Testes das regras de segurança dos Fluxos (setores, assuntos, numeração, processos, trâmites, anexos e
 * visualizações) no emulador.
 * Uso, nesta pasta:  npm run test:regras   (roda este arquivo e regras.test.js, um de cada vez)
 * As operações reproduzem as gravações feitas por js/fluxos.js.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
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
const OUTRO = { uid: 'out1', nome: 'Servidor Sem Setor', email: 'outro@exemplo.gov.br' };
const SERV = { uid: 'serv1', nome: 'Servidora da Liquidação', email: 'liquidacao@exemplo.gov.br' };
const ORD = { uid: 'ord1', nome: 'Ordenadora da Secretaria A', email: 'ordenadora@exemplo.gov.br' };

const UGS = {
  ugA: { nome: 'Secretaria A', gerentes: ['ger1'], ativo: true, contadorUid: 'master1', contadorNome: 'Contador Um' },
  ugB: { nome: 'Secretaria B', gerentes: ['ger2'], ativo: true, contadorUid: 'master2', contadorNome: 'Contador Dois' },
};

const setor = (nome, membros) => ({
  nome, abrev: nome.slice(0, 4), ativo: true, superior: '',
  membros: membros.map((m) => ({ uid: m.uid, nome: m.nome, cargo: 'Cargo' })), membrosUids: membros.map((m) => m.uid),
});

const ASSUNTOS = {
  geral: { nome: 'Solicitação geral', tipo: 'Administrativo', layout: 'geral', ativo: true, roteiro: [], campos: [], exigeAnexo: false, permitePular: false },
  retencoes: { nome: 'Retenções do mês – EFD-Reinf', tipo: 'Contabilidade', layout: 'retencoes_reinf', ativo: true, roteiro: [], campos: [], exigeAnexo: true, permitePular: false },
  comunicacoes: { nome: 'Comunicações (CI, ofício e despacho)', tipo: 'Comunicação', layout: 'comunicacao', ativo: true, roteiro: [], campos: [], exigeAnexo: false, permitePular: true },
  balancete: { nome: 'Balancete mensal – assinatura', tipo: 'Contabilidade', layout: 'balancete', ativo: true, roteiro: [], campos: [], exigeAnexo: true, permitePular: true },
  inativo: { nome: 'Assunto encerrado', tipo: 'Administrativo', layout: 'geral', ativo: false, roteiro: [], campos: [], exigeAnexo: false, permitePular: false },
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
    for (const u of [MASTER, MASTER2]) await d.doc(`usuarios/${u.uid}`).set({ nome: u.nome, email: u.email, perfil: 'master', ativo: true });
    for (const u of [GER, GER2, OUTRO]) await d.doc(`usuarios/${u.uid}`).set({ nome: u.nome, email: u.email, perfil: 'gerente', ativo: true });
    await d.doc(`usuarios/${SERV.uid}`).set({ nome: SERV.nome, email: SERV.email, perfil: 'servidor', ativo: true });
    await d.doc(`usuarios/${ORD.uid}`).set({ nome: ORD.nome, email: ORD.email, perfil: 'ordenador', ativo: true });
    for (const [id, ug] of Object.entries(UGS)) await d.doc(`ugs/${id}`).set(ug);
    await d.doc('setores/cont').set(setor('Contabilidade', [MASTER, MASTER2]));
    await d.doc('setores/gafa').set(setor('GAF A', [GER]));
    await d.doc('setores/gafb').set(setor('GAF B', [GER2]));
    for (const [id, a] of Object.entries(ASSUNTOS)) await d.doc(`assuntos/${id}`).set(a);
  });
});

// ---------- Operações iguais às do aplicativo ----------

let contador = 1000;
/** Selo de teste: 64 caracteres hexadecimais únicos (as regras conferem a ligação entre selos, não o cálculo). */
const H = (n) => (n == null ? ++contador : n).toString(16).padStart(64, '0');
const agora = () => TS.fromDate(new Date());

function tramiteBase(fluxoId, seq, tipo, autor, hash, hashAnterior, extra) {
  return Object.assign({
    fluxoId, seq, tipo, uid: autor.uid, nome: autor.nome, cargo: '', deSetor: '', instante: agora(), para: [], copia: [], texto: '',
    anexos: [], hashAnterior, confirmacao: 'senha', dadosHash: '', hash, em: ST(),
  }, extra || {});
}

const lerNum = async (ano) => {
  let n = 0;
  await env.withSecurityRulesDisabled(async (ctx) => { const s = await ctx.firestore().doc(`fluxosNum/${ano}`).get(); n = s.exists ? s.data().ultimo : 0; });
  return n;
};

/** Abre o processo (contador do ano + controle + trâmite 0), como criarProcesso(). */
async function abrir(d, autor, o = {}) {
  const ano = o.ano || 2026;
  const atual = await lerNum(ano);
  const numero = o.numero != null ? o.numero : atual + 1;
  const id = o.id || `${ano}-${numero}`;
  const assuntoId = o.assunto || 'geral';
  const layout = ASSUNTOS[assuntoId].layout;
  const hash = H();
  const ref = d.doc(`fluxos/${id}`);
  const b = d.batch();
  if (!o.semNumero) {
    const nref = d.doc(`fluxosNum/${ano}`);
    if (atual === 0) b.set(nref, { ultimo: numero }); else b.update(nref, { ultimo: numero });
  }
  b.set(ref, Object.assign({
    numero, ano, titulo: 'Solicitação de teste', assuntoId, assuntoNome: ASSUNTOS[assuntoId].nome, layout,
    ugId: o.ugId || '', ugNome: o.ugId ? (UGS[o.ugId] || { nome: o.ugId }).nome : '', ugSigla: '', competencia: o.comp || '',
    status: 'rascunho', pausado: false, etapa: 0, seq: 0, ultimoHash: hash,
    emCaixaDe: [], comUids: [], comSetores: [], copiaPara: [], interessados: [], acesso: [autor.uid],
    naoLidoPor: [], arquivadoPor: [], arquivadoSetores: [], favoritoPor: [], participou: [autor.uid], participouSetores: [],
    prazo: null, arquivamento: null, dadosJSON: '{"texto":"x"}',
    criadoEm: ST(), criadoPor: autor.uid, criadoPorNome: autor.nome,
    atualizadoEm: ST(), atualizadoPor: autor.uid, atualizadoPorNome: autor.nome,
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
  const base = {
    seq, ultimoHash: hash, atualizadoEm: ST(), atualizadoPor: autor.uid, atualizadoPorNome: o.nomeFalso || autor.nome,
    participou: FV.arrayUnion(autor.uid),
    naoLidoPor: FV.arrayRemove(autor.uid), // quem age já leu o processo (o aplicativo sempre o tira da lista)
  };
  if (o.semParticipou) delete base.participou; // o recebimento não conta como participação
  b.update(ref, Object.assign(base, campos));
  b.set(ref.collection('tramites').doc('t-' + seq), tramiteBase(id, seq, o.tipoTramite || tipo, autor, hash, o.hashAnterior != null ? o.hashAnterior : antes.ultimoHash, o.tramite));
  (o.anexos || []).forEach((a) => b.update(ref.collection('arquivos').doc(a), { tramite: seq }));
  if (o.lote) o.lote(b, d);
  return b.commit();
}

const DEST = (uids, setores) => uids.map((u) => ({ tipo: 'usuario', id: u, nome: u })).concat((setores || []).map((s) => ({ tipo: 'setor', id: s, nome: s })));

/** Efeito de um encaminhamento (ou do primeiro envio) no controle. `para` = pessoas que ficam com o processo. */
function destinos(autor, para, o = {}) {
  const copia = o.copia || [];
  return {
    emCaixaDe: para, comUids: o.comUids || para, comSetores: o.comSetores || [], copiaPara: copia,
    acesso: FV.arrayUnion(...para.concat(copia), autor.uid), naoLidoPor: para.concat(copia).filter((x) => x !== autor.uid),
    prazo: o.prazo === undefined ? '2026-12-15' : o.prazo, etapa: 1,
  };
}

async function enviar(d, autor, id, para, o = {}) {
  const f = await ler(id);
  const campos = Object.assign({ status: 'tramitando', enviadoEm: ST() }, destinos(autor, para, o), o.campos || {});
  return passo(d, autor, id, 'envio', campos, Object.assign({
    tramite: { dadosJSON: f.dadosJSON, dadosHash: H(), para: DEST(o.comUids || para, o.comSetores), copia: DEST(o.copia || []) },
  }, o.passo || {}));
}

async function encaminhar(d, autor, id, para, o = {}) {
  const campos = Object.assign(destinos(autor, para, o), o.campos || {});
  return passo(d, autor, id, o.tipo || 'encaminhamento', campos, Object.assign({
    tramite: Object.assign({ para: DEST(o.comUids || para, o.comSetores), copia: DEST(o.copia || []), texto: o.texto === undefined ? 'Segue para análise.' : o.texto }, o.tramite || {}),
  }, o.passo || {}));
}

/** GER abre e envia ao setor Contabilidade (master1 e master2 recebem). */
async function comoTramitando(o = {}) {
  const id = await abrir(db(GER), GER, o.abrir);
  await enviar(db(GER), GER, id, ['master1', 'master2'], { comUids: [], comSetores: ['cont'] });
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

// ---------- Setores, assuntos e numeração ----------

test('setores: o contador cadastra; os demais usuários só leem; setor inválido é recusado', async () => {
  const novo = setor('Tesouraria', [GER]);
  await assertSucceeds(db(MASTER).doc('setores/tes').set(novo));
  await assertSucceeds(db(GER).doc('setores/tes').get());
  await assertSucceeds(db(GER).collection('setores').get());
  await assertFails(db(null).doc('setores/tes').get());
  await assertFails(db(GER).doc('setores/tes2').set(novo));
  await assertFails(db(GER).doc('setores/tes').update({ nome: 'Outro nome' }));
  await assertFails(db(MASTER).doc('setores/tes3').set(Object.assign({}, novo, { membrosUids: [] }))); // listas de tamanhos diferentes
  await assertFails(db(MASTER).doc('setores/tes4').set(Object.assign({}, novo, { nome: '' })));
  await assertFails(db(GER).doc('setores/tes').delete());
  await assertSucceeds(db(MASTER).doc('setores/tes').update({ ativo: false }));
});

test('assuntos: o contador cadastra; os demais leem; layout desconhecido e roteiro grande demais são recusados', async () => {
  const a = Object.assign({}, ASSUNTOS.geral, { nome: 'Licitação' });
  await assertSucceeds(db(MASTER).doc('assuntos/lic').set(a));
  await assertSucceeds(db(GER).doc('assuntos/lic').get());
  await assertFails(db(GER).doc('assuntos/lic2').set(a));
  await assertFails(db(MASTER).doc('assuntos/lic3').set(Object.assign({}, a, { layout: 'qualquer' })));
  await assertFails(db(MASTER).doc('assuntos/lic4').set(Object.assign({}, a, { roteiro: new Array(21).fill({ descricao: 'x' }) })));
  await assertFails(db(MASTER).doc('assuntos/lic').delete());
});

test('numeração: só avança junto com a criação do processo, de um em um', async () => {
  await assertFails(db(GER).doc('fluxosNum/2026').set({ ultimo: 1 })); // sem processo
  const id1 = await abrir(db(GER), GER);
  assert.equal(id1, '2026-1');
  await assertFails(db(GER).doc('fluxosNum/2026').update({ ultimo: 2 })); // sem processo
  await assertFails(abrir(db(GER), GER, { numero: 3 })); // pulando número
  await assertFails(abrir(db(GER), GER, { numero: 1, id: '2026-1' })); // repetindo número
  const id2 = await abrir(db(GER2), GER2);
  assert.equal(id2, '2026-2');
  await assertSucceeds(db(GER).doc('fluxosNum/2026').get());
});

// ---------- Abertura ----------

test('abertura: qualquer usuário ativo abre o seu processo; só quem tem acesso lê; o contador lê tudo', async () => {
  const id = await abrir(db(GER), GER);
  await assertSucceeds(db(GER).doc(`fluxos/${id}`).get());
  await assertSucceeds(db(MASTER).doc(`fluxos/${id}`).get());
  await assertFails(db(GER2).doc(`fluxos/${id}`).get());
  await assertFails(db(null).doc(`fluxos/${id}`).get());
  await assertSucceeds(db(GER).collection('fluxos').where('acesso', 'array-contains', 'ger1').get());
  await assertFails(db(GER2).collection('fluxos').get()); // consulta sem o filtro de acesso é recusada
  await assertSucceeds(db(MASTER).collection('fluxos').get());
});

test('abertura recusa dados adulterados: id, assunto, situação, acesso, listas e trâmite 0', async () => {
  await assertFails(abrir(db(GER), GER, { id: '2026-9' })); // id diferente de ano-número
  await assertFails(abrir(db(GER), GER, { assunto: 'inativo' }));
  await assertFails(abrir(db(GER), GER, { fluxo: { assuntoId: 'nao_existe' } }));
  await assertFails(abrir(db(GER), GER, { fluxo: { layout: 'retencoes_reinf' } })); // layout diferente do assunto
  await assertFails(abrir(db(GER), GER, { fluxo: { status: 'tramitando' } }));
  await assertFails(abrir(db(GER), GER, { fluxo: { seq: 3 } }));
  await assertFails(abrir(db(GER), GER, { fluxo: { pausado: true } }));
  await assertFails(abrir(db(GER), GER, { fluxo: { acesso: ['ger1', 'ger2'] } })); // já nasce dando acesso a outro
  await assertFails(abrir(db(GER), GER, { fluxo: { emCaixaDe: ['ger2'] } }));
  await assertFails(abrir(db(GER), GER, { fluxo: { naoLidoPor: ['ger2'] } }));
  await assertFails(abrir(db(GER), GER, { fluxo: { criadoPor: 'ger2' } }));
  await assertFails(abrir(db(GER), GER, { fluxo: { participou: ['ger1', 'ger2'] } }));
  await assertFails(abrir(db(GER), GER, { semTramite: true }));
  await assertFails(abrir(db(GER), GER, { semNumero: true }));
  await assertFails(abrir(db(GER), GER, { tramite: { tipo: 'envio' } })); // o trâmite 0 é sempre abertura
  await assertFails(abrir(db(GER), GER, { tramite: { nome: 'Outra Pessoa' } }));
  await assertFails(abrir(db(GER), GER, { tramite: { uid: 'ger2' } }));
  await assertFails(abrir(db(GER), GER, { tramite: { hash: 'zz' } }));
  await assertFails(abrir(db(GER), GER, { tramite: { instante: TS.fromDate(new Date(Date.now() - 3600 * 1000)) } })); // hora do cliente muito diferente da do servidor
  await assertFails(abrir(db(GER), GER, { fluxo: { ultimoHash: H() } })); // último selo diferente do trâmite 0
  await assertSucceeds(abrir(db(GER), GER)); // e o caminho correto continua valendo
});

test('retenções da EFD-Reinf: qualquer usuário ativo abre para uma UG ativa (Liquidação, por exemplo); o contador para qualquer uma', async () => {
  await assertSucceeds(abrir(db(GER), GER, { assunto: 'retencoes', ugId: 'ugA', comp: '2026-11' }));
  await assertSucceeds(abrir(db(GER2), GER2, { assunto: 'retencoes', ugId: 'ugA', comp: '2026-10' })); // não é gerente da ugA
  await assertSucceeds(abrir(db(SERV), SERV, { assunto: 'retencoes', ugId: 'ugB', comp: '2026-10' })); // servidor de setor
  await assertSucceeds(env.withSecurityRulesDisabled((ctx) => ctx.firestore().doc('ugs/ugInativa').set({ nome: 'UG encerrada', gerentes: ['ger1'], ativo: false })));
  await assertFails(abrir(db(GER), GER, { assunto: 'retencoes', ugId: 'ugInativa', comp: '2026-09' })); // UG desativada
  await assertFails(abrir(db(GER), GER, { assunto: 'retencoes', ugId: 'ugNaoExiste', comp: '2026-09' }));
  await assertSucceeds(abrir(db(MASTER), MASTER, { assunto: 'retencoes', ugId: 'ugInativa', comp: '2026-09' }));
  await assertFails(abrir(db(GER), GER, { assunto: 'retencoes', ugId: 'ugA', comp: '2026-13' }));
  await assertFails(abrir(db(GER), GER, { assunto: 'retencoes', ugId: 'ugA', comp: '' }));
  await assertSucceeds(abrir(db(MASTER), MASTER, { assunto: 'retencoes', ugId: 'ugB', comp: '2026-10' }));
});

// ---------- Edição do rascunho ----------

test('conteúdo: só o autor edita, enquanto é rascunho ou o processo está com ele; nunca por outra via', async () => {
  const id = await abrir(db(GER), GER);
  const edicao = (u, extra) => db(u).doc(`fluxos/${id}`).update(Object.assign({ dadosJSON: '{"texto":"y"}', atualizadoEm: ST(), atualizadoPor: u.uid, atualizadoPorNome: u.nome }, extra));
  await assertSucceeds(edicao(GER));
  await assertFails(edicao(MASTER)); // nem o contador edita o rascunho de outra pessoa
  await assertFails(edicao(GER2));
  await assertFails(edicao(GER, { status: 'arquivado' }));
  await assertFails(edicao(GER, { atualizadoPorNome: 'Outro Nome' }));
  await assertFails(edicao(GER, { acesso: ['ger1', 'ger2'] }));
  await assertFails(edicao(GER, { dadosJSON: 'x'.repeat(60001) }));
  await enviar(db(GER), GER, id, ['master1']);
  await assertFails(edicao(GER)); // o processo está com o contador
  await encaminhar(db(MASTER), MASTER, id, ['ger1'], { tipo: 'resposta' });
  await assertSucceeds(edicao(GER)); // voltou ao autor: ele corrige
});

// ---------- Primeiro envio ----------

test('envio: o autor envia o rascunho a pessoas e setores; os destinatários passam a ler', async () => {
  const id = await abrir(db(GER), GER);
  await enviar(db(GER), GER, id, ['master1', 'master2'], { comUids: [], comSetores: ['cont'], copia: ['out1'] });
  const f = await ler(id);
  assert.equal(f.status, 'tramitando');
  assert.deepEqual(f.emCaixaDe, ['master1', 'master2']);
  assert.deepEqual(f.naoLidoPor.sort(), ['master1', 'master2', 'out1']);
  await assertSucceeds(db(MASTER).doc(`fluxos/${id}`).get());
  await assertSucceeds(db(OUTRO).doc(`fluxos/${id}`).get()); // cópia lê
  await assertSucceeds(db(MASTER2).collection(`fluxos/${id}/tramites`).get());
  await assertFails(db(GER2).doc(`fluxos/${id}`).get());
});

test('envio recusa: quem não é o autor, sem destinatário, conteúdo diferente do selado e avisos indevidos', async () => {
  const id = await abrir(db(GER), GER);
  await assertFails(enviar(db(MASTER), MASTER, id, ['master2']));
  await assertFails(enviar(db(GER), GER, id, [])); // ninguém recebe
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { tramite: { dadosJSON: '{"texto":"adulterado"}', dadosHash: H(), para: DEST(['master1']), copia: [] } } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { tramite: { dadosJSON: '{"texto":"x"}', dadosHash: H(), para: [], copia: [] } } })); // trâmite sem destinatário
  await assertFails(enviar(db(GER), GER, id, ['master1'], { campos: { naoLidoPor: ['master1', 'ger2'] } })); // aviso a quem não tem acesso
  await assertFails(enviar(db(GER), GER, id, ['master1'], { campos: { naoLidoPor: ['ger1'] } })); // o autor não se avisa
  await assertFails(enviar(db(GER), GER, id, ['master1'], { campos: { acesso: ['ger1'] } })); // destinatário sem acesso
  await assertFails(enviar(db(GER), GER, id, ['master1'], { campos: { status: 'arquivado' } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { campos: { criadoPor: 'master1' } })); // chave fora da lista
  await assertSucceeds(enviar(db(GER), GER, id, ['master1']));
});

// ---------- Encaminhar e responder ----------

test('encaminhar: quem está com o processo envia a qualquer pessoa ou setor; quem só tem acesso, não', async () => {
  const id = await comoTramitando();
  await assertFails(encaminhar(db(GER), GER, id, ['ger2'])); // remetente original já não está com o processo
  await encaminhar(db(MASTER), MASTER, id, ['ger2'], { copia: ['out1'] });
  const f = await ler(id);
  assert.deepEqual(f.emCaixaDe, ['ger2']);
  assert.ok(f.acesso.includes('out1') && f.acesso.includes('master2'));
  await assertSucceeds(db(GER2).doc(`fluxos/${id}`).get());
  await assertFails(encaminhar(db(MASTER2), MASTER2, id, ['ger1'])); // master2 tinha o processo no setor, mas agora só tem acesso
  await assertFails(encaminhar(db(OUTRO), OUTRO, id, ['ger1'])); // cópia não encaminha
  await assertSucceeds(encaminhar(db(GER2), GER2, id, ['master1']));
});

test('encaminhar recusa: pausado, arquivado, sem destinatário, perda de acesso e campos fora da lista', async () => {
  const id = await comoTramitando();
  await assertFails(encaminhar(db(MASTER), MASTER, id, []));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: { acesso: ['master1', 'ger2'] } })); // retira o acesso de quem já tinha
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: { status: 'arquivado' } }));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: { pausado: true } }));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { passo: { tramite: { dadosJSON: '{"texto":"outro"}', dadosHash: H(), para: DEST(['ger2']) } } }));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { tipo: 'resposta', texto: '' })); // responder exige texto
  await assertSucceeds(encaminhar(db(MASTER), MASTER, id, ['ger2'], { tipo: 'resposta', texto: 'Corrigir a CI.' }));
});

test('responder devolve ao remetente e o processo volta à caixa dele', async () => {
  const id = await comoTramitando();
  await encaminhar(db(MASTER2), MASTER2, id, ['ger1'], { tipo: 'resposta', texto: 'Faltou o anexo.' });
  const f = await ler(id);
  assert.deepEqual(f.emCaixaDe, ['ger1']);
  assert.deepEqual(f.naoLidoPor, ['ger1']);
  assert.equal(f.status, 'tramitando');
});

// ---------- Adicionar informação ----------

test('informação: qualquer pessoa com acesso acrescenta, sem mudar com quem está o processo', async () => {
  const id = await comoTramitando();
  const info = (d, autor, extra) => passo(d, autor, id, 'informacao', { naoLidoPor: ['master1', 'master2', 'ger1'].filter((x) => x !== autor.uid) }, Object.assign({ tramite: { texto: 'Anexei o relatório.' } }, extra));
  await assertSucceeds(info(db(GER), GER)); // o remetente, que não está mais com o processo
  await assertSucceeds(info(db(MASTER2), MASTER2));
  await assertFails(info(db(GER2), GER2)); // sem acesso
  await assertFails(passo(db(GER), GER, id, 'informacao', { naoLidoPor: ['master1'], emCaixaDe: ['ger1'] }, { tramite: { texto: 'x' } })); // não pega o processo para si
  await assertFails(passo(db(GER), GER, id, 'informacao', { naoLidoPor: ['master1'] }, { tramite: { texto: '' } })); // sem texto
  await assertFails(passo(db(GER), GER, id, 'informacao', { naoLidoPor: ['master1', 'ger2'] }, { tramite: { texto: 'x' } })); // avisa quem não tem acesso
  const f = await ler(id);
  assert.deepEqual(f.emCaixaDe, ['master1', 'master2']);
  assert.equal(f.seq, 3);
});

// ---------- Pausar ----------

test('pausar e retomar: só quem está com o processo; pausado não aceita encaminhar, informação nem anexo', async () => {
  const id = await comoTramitando();
  const pausa = (d, autor) => passo(d, autor, id, 'pausa', { pausado: true }, { tramite: { texto: 'Aguardando documento.' } });
  await assertFails(pausa(db(GER), GER));
  await assertSucceeds(pausa(db(MASTER), MASTER));
  await assertFails(pausa(db(MASTER2), MASTER2)); // já está pausado
  await assertFails(encaminhar(db(MASTER2), MASTER2, id, ['ger2']));
  await assertFails(passo(db(GER), GER, id, 'informacao', { naoLidoPor: ['master1'] }, { tramite: { texto: 'x' } }));
  await assertFails(anexo(db(MASTER), MASTER, id));
  await assertFails(passo(db(GER), GER, id, 'retomada', { pausado: false }, {})); // quem não está com ele não retoma
  await assertSucceeds(passo(db(MASTER2), MASTER2, id, 'retomada', { pausado: false }, { tramite: { texto: 'Documento recebido.' } }));
  await assertSucceeds(encaminhar(db(MASTER2), MASTER2, id, ['ger2']));
});

// ---------- Arquivar ----------

const arquivar = (d, autor, id, motivo) => passo(d, autor, id, 'arquivamento', {
  status: 'arquivado', arquivamento: { motivo, uid: autor.uid, nome: autor.nome, em: ST() },
}, { tramite: { texto: motivo || '' } });

test('arquivar e finalizar: só quem está com o processo, com o motivo; arquivado não tramita até ser desarquivado', async () => {
  const id = await comoTramitando();
  await assertFails(arquivar(db(GER), GER, id, 'Concluído'));
  await assertFails(arquivar(db(MASTER), MASTER, id, ''));
  await assertFails(passo(db(MASTER), MASTER, id, 'arquivamento', { status: 'arquivado', arquivamento: { motivo: 'x', uid: 'ger1', em: ST() } }, {})); // em nome de outro
  await assertFails(passo(db(MASTER), MASTER, id, 'arquivamento', { status: 'arquivado', arquivamento: { motivo: 'x', uid: 'master1', em: agora() } }, {})); // hora do cliente
  await assertSucceeds(arquivar(db(MASTER), MASTER, id, 'Concluído'));
  assert.equal((await ler(id)).status, 'arquivado');
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2']));
  await assertFails(passo(db(GER), GER, id, 'informacao', { naoLidoPor: [] }, { tramite: { texto: 'x' } }));
  await assertFails(anexo(db(GER), GER, id));
  await assertFails(passo(db(GER), GER, id, 'desarquivamento', { status: 'tramitando', arquivamento: null }, {})); // sem a posse
  await assertSucceeds(passo(db(MASTER), MASTER, id, 'desarquivamento', { status: 'tramitando', arquivamento: null }, { tramite: { texto: 'Reaberto.' } }));
  await assertSucceeds(encaminhar(db(MASTER), MASTER, id, ['ger2']));
});

test('desarquivar: quem está com o processo ou quem arquivou; os demais não', async () => {
  const id = await comoTramitando();
  await encaminhar(db(MASTER), MASTER, id, ['ger2']);
  await arquivar(db(GER2), GER2, id, 'Sem objeto');
  await assertFails(passo(db(MASTER2), MASTER2, id, 'desarquivamento', { status: 'tramitando', arquivamento: null }, {}));
  // quem arquivou continua podendo desarquivar mesmo que o processo já não esteja com ele
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc(`fluxos/${id}`).update({ emCaixaDe: ['master1'] }); });
  await assertSucceeds(passo(db(GER2), GER2, id, 'desarquivamento', { status: 'tramitando', arquivamento: null }, {}));
});

// ---------- Cancelar trâmite ----------

test('cancelar trâmite: só o autor do último encaminhamento; o processo volta para ele', async () => {
  const id = await comoTramitando();
  await encaminhar(db(MASTER), MASTER, id, ['ger2']);
  const volta = (d, autor, extra, tram) => passo(d, autor, id, 'cancelamento', Object.assign({
    emCaixaDe: [autor.uid], comUids: [autor.uid], comSetores: [], copiaPara: [], naoLidoPor: [], prazo: null, etapa: 1,
  }, extra), { tramite: Object.assign({ extraJSON: '[2]', texto: 'Enviado ao destinatário errado.' }, tram || {}) });
  await assertFails(volta(db(MASTER2), MASTER2)); // não foi quem encaminhou
  await assertFails(volta(db(GER2), GER2)); // recebeu, não enviou
  await assertFails(volta(db(MASTER), MASTER, {}, { extraJSON: '[1]' })); // a referência precisa ser o último trâmite
  await assertFails(volta(db(MASTER), MASTER, { emCaixaDe: ['master1', 'ger2'] }));
  await assertFails(volta(db(MASTER), MASTER, { naoLidoPor: ['ger2'] }));
  await assertFails(volta(db(MASTER), MASTER, { status: 'rascunho' })); // só o primeiro envio volta a rascunho
  await assertSucceeds(volta(db(MASTER), MASTER));
  const f = await ler(id);
  assert.deepEqual(f.emCaixaDe, ['master1']);
  assert.equal(f.status, 'tramitando');
  assert.ok(f.acesso.includes('ger2')); // quem recebeu continua vendo o que foi feito
});

test('cancelar trâmite: depois de uma informação o último trâmite já não é o encaminhamento', async () => {
  const id = await comoTramitando();
  await passo(db(MASTER2), MASTER2, id, 'informacao', { naoLidoPor: ['ger1'] }, { tramite: { texto: 'Estou analisando.' } });
  await assertFails(passo(db(GER), GER, id, 'cancelamento', { emCaixaDe: ['ger1'], comUids: ['ger1'], comSetores: [], copiaPara: [], naoLidoPor: [], prazo: null, etapa: 0 }, { tramite: { extraJSON: '[1]', texto: 'x' } }));
});

test('cancelar o primeiro envio devolve o processo a rascunho e retira o acesso dos destinatários', async () => {
  const id = await abrir(db(GER), GER);
  await enviar(db(GER), GER, id, ['out1']);
  await assertSucceeds(db(OUTRO).doc(`fluxos/${id}`).get());
  const volta = (acesso) => passo(db(GER), GER, id, 'cancelamento', {
    status: 'rascunho', emCaixaDe: ['ger1'], comUids: ['ger1'], comSetores: [], copiaPara: [], naoLidoPor: [], prazo: null, etapa: 0, acesso,
  }, { tramite: { extraJSON: '[1]', texto: 'Enviado por engano.' } });
  await assertFails(volta(['ger1', 'out1'])); // o destinatário não pode continuar com acesso a um rascunho
  await assertSucceeds(volta(['ger1']));
  assert.equal((await ler(id)).status, 'rascunho');
  await assertFails(db(OUTRO).doc(`fluxos/${id}`).get());
  await assertFails(db(GER).doc(`fluxos/${id}`).delete()); // já houve trâmite: não é mais descartável
  await assertSucceeds(db(GER).doc(`fluxos/${id}`).update({ dadosJSON: '{"texto":"corrigido"}', atualizadoEm: ST(), atualizadoPor: 'ger1', atualizadoPorNome: GER.nome }));
  await assertSucceeds(enviar(db(GER), GER, id, ['master1'])); // e pode ser enviado de novo
});

// ---------- Interessados e prazo ----------

test('interessado: quem está com o processo dá acesso a mais uma pessoa', async () => {
  const id = await comoTramitando();
  const add = (d, autor) => passo(d, autor, id, 'interessado', { interessados: FV.arrayUnion('out1'), acesso: FV.arrayUnion('out1'), naoLidoPor: ['out1'] }, { tramite: { para: DEST(['out1']), texto: 'Para ciência.' } });
  await assertFails(add(db(GER), GER)); // não está com o processo
  await assertSucceeds(add(db(MASTER), MASTER));
  await assertSucceeds(db(OUTRO).doc(`fluxos/${id}`).get());
  await assertFails(encaminhar(db(OUTRO), OUTRO, id, ['ger2'])); // interessado não tramita
  await assertSucceeds(passo(db(OUTRO), OUTRO, id, 'informacao', { naoLidoPor: ['master1'] }, { tramite: { texto: 'Tenho um dado a acrescentar.' } }));
});

test('prazo: quem está com o processo ou o contador ajusta; os demais não', async () => {
  const id = await comoTramitando();
  const prazo = (d, autor, v) => passo(d, autor, id, 'prazo', { prazo: v }, { tramite: { texto: 'Prorrogado.' } });
  await assertFails(prazo(db(GER), GER, '2026-12-30'));
  await assertSucceeds(prazo(db(MASTER), MASTER, '2026-12-20'));
  await encaminhar(db(MASTER), MASTER, id, ['ger2']);
  await assertSucceeds(prazo(db(MASTER2), MASTER2, '2026-12-28')); // contador, mesmo sem estar com o processo
  await assertSucceeds(prazo(db(GER2), GER2, '2026-12-29'));
});

// ---------- Estado pessoal ----------

test('estado pessoal: lido, favorito e arquivar para si; cada um mexe só no próprio uid', async () => {
  const id = await abrir(db(GER), GER);
  await enviar(db(GER), GER, id, ['out1', 'ger2']);
  const ref = (u) => db(u).doc(`fluxos/${id}`);
  await assertSucceeds(ref(OUTRO).update({ naoLidoPor: FV.arrayRemove('out1') }));
  await assertSucceeds(ref(OUTRO).update({ naoLidoPor: FV.arrayUnion('out1') })); // marcar como não lido
  await assertFails(ref(OUTRO).update({ naoLidoPor: FV.arrayRemove('ger2') })); // tirar o aviso de outro
  await assertFails(ref(OUTRO).update({ naoLidoPor: FV.arrayUnion('master1') }));
  await assertSucceeds(ref(OUTRO).update({ favoritoPor: FV.arrayUnion('out1') }));
  await assertFails(ref(OUTRO).update({ favoritoPor: FV.arrayUnion('ger2') }));
  await assertSucceeds(ref(OUTRO).update({ arquivadoPor: FV.arrayUnion('out1') }));
  await assertSucceeds(ref(OUTRO).update({ arquivadoPor: FV.arrayRemove('out1') }));
  await assertFails(ref(OUTRO).update({ arquivadoPor: FV.arrayUnion('out1'), naoLidoPor: FV.arrayRemove('out1') })); // duas listas de uma vez
  await assertFails(ref(OUTRO).update({ status: 'arquivado' })); // outros campos não
  await assertFails(ref(MASTER2).update({ favoritoPor: FV.arrayUnion('master2') })); // sem acesso ao processo
});

test('arquivar no setor: só quem pertence ao setor', async () => {
  const id = await comoTramitando();
  await assertSucceeds(db(MASTER).doc(`fluxos/${id}`).update({ arquivadoSetores: FV.arrayUnion('cont') }));
  await assertFails(db(MASTER2).doc(`fluxos/${id}`).update({ arquivadoSetores: FV.arrayUnion('gafb') })); // não é do setor GAF B
  await assertFails(db(MASTER2).doc(`fluxos/${id}`).update({ arquivadoSetores: FV.arrayUnion('cont', 'gafa') })); // dois de uma vez
  await assertSucceeds(db(MASTER2).doc(`fluxos/${id}`).update({ arquivadoSetores: FV.arrayRemove('cont') })); // desarquivar no setor
});

test('sincronia: o contador ajusta quem tem o processo quando muda a lista de membros do setor; o gerente não', async () => {
  const id = await comoTramitando();
  const campos = { emCaixaDe: ['master1', 'master2', 'out1'], acesso: FV.arrayUnion('out1'), naoLidoPor: ['master1', 'master2', 'out1'] };
  await assertFails(db(GER).doc(`fluxos/${id}`).update(campos));
  await assertSucceeds(db(MASTER).doc(`fluxos/${id}`).update(campos));
  await assertSucceeds(db(OUTRO).doc(`fluxos/${id}`).get());
  await assertFails(db(MASTER).doc(`fluxos/${id}`).update({ emCaixaDe: ['master1'], status: 'rascunho' })); // só as listas
});

// ---------- Pastas personalizadas das caixas ----------

const PASTA = (id, o = {}) => Object.assign({ id, nome: 'Pasta ' + id, superior: '', assuntos: [], ugs: [], remetentes: [] }, o);

test('pastas da caixa pessoal: só a própria pessoa lê e grava; formato conferido', async () => {
  const ref = (u, dono) => db(u).doc(`pastasUsuario/${dono}`);
  const meu = (u, o = {}) => Object.assign({ pastas: [PASTA('p1', { assuntos: ['retencoes'] })], colocados: {}, atualizadoEm: ST(), atualizadoPor: u.uid }, o);
  await assertSucceeds(ref(GER, 'ger1').set(meu(GER)));
  await assertSucceeds(ref(GER, 'ger1').get());
  await assertSucceeds(ref(GER, 'ger1').set({ colocados: { '2026-1': { p: 'p1', s: 3 } }, atualizadoEm: ST(), atualizadoPor: 'ger1' }, { merge: true }));
  await assertSucceeds(ref(SERV, 'serv1').set(meu(SERV))); // o servidor de setor também organiza a sua caixa
  await assertFails(ref(GER2, 'ger1').get());
  await assertFails(ref(MASTER, 'ger1').get()); // nem o contador lê a caixa pessoal de outra pessoa
  await assertFails(ref(GER2, 'ger1').set(meu(GER2)));
  await assertFails(ref(null, 'ger1').get());
  await assertFails(ref(GER, 'ger1').set(meu(GER, { atualizadoPor: 'ger2' })));
  await assertFails(ref(GER, 'ger1').set(meu(GER, { atualizadoEm: agora() }))); // hora do cliente
  await assertFails(ref(GER, 'ger1').set(meu(GER, { outro: 1 })));
  await assertFails(ref(GER, 'ger1').set(meu(GER, { pastas: Array.from({ length: 61 }, (_, i) => PASTA('p' + i)) })));
  await assertFails(ref(GER, 'ger1').set(meu(GER, { colocados: [] })));
  await assertFails(ref(GER, 'ger1').delete());
});

test('pastas da caixa do setor: o contador cria e altera; os membros leem e só guardam os processos que movem', async () => {
  const ref = (u, s) => db(u).doc(`pastasSetor/${s}`);
  const pastas = [PASTA('reinf', { assuntos: ['retencoes'] }), PASTA('fme', { superior: 'reinf', ugs: ['ugA'] })];
  await assertSucceeds(ref(MASTER, 'gafa').set({ pastas, colocados: {}, atualizadoEm: ST(), atualizadoPor: 'master1' })); // o contador não precisa ser do setor
  await assertSucceeds(ref(GER, 'gafa').get());
  await assertFails(ref(GER2, 'gafa').get()); // não é do setor
  await assertSucceeds(ref(MASTER2, 'gafa').get());
  const mover = (u, s, id, p) => ref(u, s).set({ colocados: { [id]: { p, s: 2 } }, atualizadoEm: ST(), atualizadoPor: u.uid }, { merge: true });
  await assertSucceeds(mover(GER, 'gafa', '2026-1', 'fme'));
  await assertSucceeds(ref(GER, 'gafa').update({ ['colocados.2026-1']: FV.delete(), atualizadoEm: ST(), atualizadoPor: 'ger1' }));
  await assertFails(mover(GER2, 'gafa', '2026-1', 'fme'));
  await assertFails(ref(GER, 'gafa').set({ pastas: [PASTA('minha')], atualizadoEm: ST(), atualizadoPor: 'ger1' }, { merge: true })); // pastas, só o contador
  await assertFails(ref(GER, 'gafa').update({ pastas: [], atualizadoEm: ST(), atualizadoPor: 'ger1' }));
  // o membro cria o documento do setor ao mover o primeiro processo, sem pastas
  await assertSucceeds(mover(GER2, 'gafb', '2026-2', 'entrada'));
  await assertFails(ref(GER, 'gafb').get());
  await assertFails(ref(GER2, 'cont').set({ pastas: [], colocados: {}, atualizadoEm: ST(), atualizadoPor: 'ger2' })); // setor alheio
  await assertFails(ref(GER, 'gafa').delete()); // só o contador apaga (ao excluir o setor)
});

test('movimentação para as pastas: a chegada (encaminhar e responder) e a informação gravam quem e quando; nada mais', async () => {
  const id = await comoTramitando();
  const mov = async (u, tipo, o = {}) => ({ mov: Object.assign({ seq: (await ler(id)).seq + 1, uid: u.uid, tipo }, o) });
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: await mov(MASTER, 'info') }));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: await mov(MASTER, 'chegada', { uid: 'ger1' }) }));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: await mov(MASTER, 'chegada', { seq: 9 }) }));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: await mov(MASTER, 'chegada', { extra: 1 }) }));
  await assertSucceeds(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: await mov(MASTER, 'chegada') }));
  assert.deepEqual((await ler(id)).mov, { seq: 2, uid: 'master1', tipo: 'chegada' });
  const info = async (u, tipo, o) => passo(db(u), u, id, 'informacao', Object.assign({ naoLidoPor: ['ger2'].filter((x) => x !== u.uid) }, await mov(u, tipo, o)), { tramite: { texto: 'Segue a nota complementar.' } });
  await assertFails(info(GER, 'chegada'));
  await assertFails(info(GER, 'info', { uid: 'ger2' }));
  await assertSucceeds(info(GER, 'info'));
  assert.deepEqual((await ler(id)).mov, { seq: 3, uid: 'ger1', tipo: 'info' });
  await assertSucceeds(encaminhar(db(GER2), GER2, id, ['ger1'], { tipo: 'resposta', texto: 'Devolvo.', campos: await mov(GER2, 'chegada') }));
  // fora da chegada e da informação, o campo não muda
  await assertFails(passo(db(GER), GER, id, 'prazo', Object.assign({ prazo: '2026-12-20' }, await mov(GER, 'info'))));
  await assertFails(db(GER).doc(`fluxos/${id}`).update({ mov: { seq: 4, uid: 'ger1', tipo: 'info' } }));
  // o site anterior, que não grava o campo, continua encaminhando
  await assertSucceeds(encaminhar(db(GER), GER, id, ['master1']));
});

// ---------- Integridade dos trâmites ----------

test('trâmite: numeração contínua, autor, hora, selo ligado ao anterior e tipos válidos', async () => {
  const id = await abrir(db(GER), GER);
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { seq: 2 } })); // pulando a numeração
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { hashAnterior: H() } })); // não está ligado ao selo anterior
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { nomeFalso: 'Outra Pessoa' } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { hash: 'curto' } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { tipoTramite: 'abertura' } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { tipoTramite: 'qualquer' } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { tramite: { dadosJSON: '{"texto":"x"}', dadosHash: H(), para: DEST(['master1']), copia: [], uid: 'master1' } } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { tramite: { dadosJSON: '{"texto":"x"}', dadosHash: H(), para: DEST(['master1']), copia: [], confirmacao: 'nenhuma' } } }));
  await assertFails(enviar(db(GER), GER, id, ['master1'], { passo: { tramite: { dadosJSON: '{"texto":"x"}', dadosHash: H(), para: DEST(['master1']), copia: [], instante: TS.fromDate(new Date(Date.now() + 3600 * 1000)) } } }));
  await assertSucceeds(enviar(db(GER), GER, id, ['master1']));
});

test('trâmite: não pode ser alterado nem apagado, e o controle não muda sem o trâmite correspondente', async () => {
  const id = await comoTramitando();
  await assertFails(db(GER).doc(`fluxos/${id}/tramites/t-1`).update({ texto: 'outro' }));
  await assertFails(db(MASTER).doc(`fluxos/${id}/tramites/t-1`).update({ texto: 'outro' }));
  await assertFails(db(GER).doc(`fluxos/${id}/tramites/t-1`).delete());
  await assertFails(db(MASTER).doc(`fluxos/${id}/tramites/t-0`).delete());
  // sem o registro do trâmite, nenhuma mudança de situação ou de posse é aceita
  await assertFails(db(MASTER).doc(`fluxos/${id}`).update({ seq: 2, ultimoHash: H(), emCaixaDe: ['master1'], atualizadoEm: ST(), atualizadoPor: 'master1', atualizadoPorNome: MASTER.nome }));
  await assertFails(db(MASTER).doc(`fluxos/${id}`).update({ status: 'arquivado' }));
  await assertFails(db(MASTER).doc(`fluxos/${id}`).update({ pausado: true }));
  // trâmite criado solto, sem a mudança do controle
  await assertFails(db(MASTER).doc(`fluxos/${id}/tramites/t-2`).set(tramiteBase(id, 2, 'informacao', MASTER, H(), (await ler(id)).ultimoHash)));
});

// ---------- Anexos ----------

test('anexos: o autor anexa ao rascunho; quem tem acesso anexa enquanto tramita; selado não se remove', async () => {
  const id = await abrir(db(GER), GER);
  await assertSucceeds(anexo(db(GER), GER, id));
  await assertFails(anexo(db(MASTER), MASTER, id, { id: 'a2' })); // rascunho é só do autor
  await assertFails(anexo(db(GER), GER, id, { id: 'a3', meta: { tamanho: 3000001 } }));
  await assertFails(anexo(db(GER), GER, id, { id: 'a4', meta: { sha256: 'abc' } }));
  await assertFails(anexo(db(GER), GER, id, { id: 'a5', partes: 6 }));
  await assertFails(anexo(db(GER), GER, id, { id: 'a6', bytes: 800001 }));
  await assertFails(anexo(db(GER), GER, id, { id: 'a7', meta: { nome: 'Outro' } }));
  await assertFails(anexo(db(GER), GER, id, { id: 'a8', meta: { tramite: 1 } })); // nasce sem selo
  await enviar(db(GER), GER, id, ['master1'], { passo: { anexos: ['a1'] } });
  await assertFails(db(GER).doc(`fluxos/${id}/arquivos/a1`).delete()); // selado
  await assertSucceeds(anexo(db(MASTER), MASTER, id, { id: 'b1' })); // quem recebeu anexa
  await assertSucceeds(anexo(db(GER), GER, id, { id: 'a9' })); // quem enviou e tem acesso também pode acrescentar
  const d = db(MASTER);
  const ref = d.doc(`fluxos/${id}/arquivos/b1`);
  const b = d.batch();
  b.delete(ref.collection('partes').doc('p0'));
  b.delete(ref);
  await assertSucceeds(b.commit()); // o anexo ainda sem selo pode ser removido por quem o enviou
  await assertFails(anexo(db(GER2), GER2, id, { id: 'c1' }));
  await assertSucceeds(db(MASTER2).doc(`fluxos/${id}/arquivos/a1`).get());
  await assertSucceeds(db(MASTER2).doc(`fluxos/${id}/arquivos/a1/partes/p0`).get());
  await assertFails(db(GER2).doc(`fluxos/${id}/arquivos/a1/partes/p0`).get());
});

test('anexos: o selo só é aplicado pelo trâmite que está sendo gravado', async () => {
  const id = await abrir(db(GER), GER);
  await anexo(db(GER), GER, id);
  await assertFails(db(GER).doc(`fluxos/${id}/arquivos/a1`).update({ tramite: 1 })); // fora de um trâmite
  await assertFails(db(GER).doc(`fluxos/${id}/arquivos/a1`).update({ arquivo: 'outro.pdf' }));
  await assertSucceeds(enviar(db(GER), GER, id, ['master1'], { passo: { anexos: ['a1'] } }));
  await assertFails(db(MASTER).doc(`fluxos/${id}/arquivos/a1`).update({ tramite: 5 }));
});

// ---------- Visualizações e descarte ----------

test('vistas: cada pessoa registra só a própria visualização, e só quem tem acesso', async () => {
  const id = await comoTramitando();
  const vista = (d, uid, nome) => d.doc(`fluxos/${id}/vistas/${uid}`).set({ uid, nome, em: ST() });
  await assertSucceeds(vista(db(MASTER), 'master1', MASTER.nome));
  await assertFails(vista(db(MASTER), 'master2', MASTER2.nome));
  await assertFails(vista(db(GER2), 'ger2', GER2.nome));
  await assertFails(vista(db(MASTER), 'master1', 'Outro Nome'));
  await assertSucceeds(db(GER).doc(`fluxos/${id}/vistas/master1`).get());
  await assertFails(db(GER2).doc(`fluxos/${id}/vistas/master1`).get());
});

test('descartar: só o autor, só o rascunho nunca enviado; leva os anexos junto', async () => {
  const id = await abrir(db(GER), GER);
  await anexo(db(GER), GER, id);
  await assertFails(db(MASTER).doc(`fluxos/${id}`).delete());
  const d = db(GER);
  const ref = d.doc(`fluxos/${id}`);
  const b = d.batch();
  b.delete(ref.collection('arquivos').doc('a1').collection('partes').doc('p0'));
  b.delete(ref.collection('arquivos').doc('a1'));
  b.delete(ref.collection('tramites').doc('t-0'));
  b.delete(ref);
  await assertSucceeds(b.commit());
  const id2 = await comoTramitando();
  await assertFails(db(GER).doc(`fluxos/${id2}`).delete());
});

// ---------- Log de auditoria ----------

test('log: o gerente registra as ações de fluxo; tipos desconhecidos só o contador', async () => {
  const log = (u, tipo) => db(u).collection('logs').doc().set({ tipo, texto: 'x', uid: u.uid, nome: u.nome, perfil: u.uid.startsWith('master') ? 'master' : 'gerente', em: ST() });
  for (const tipo of ['fluxo_criado', 'fluxo_envio', 'fluxo_encaminhamento', 'fluxo_resposta', 'fluxo_informacao', 'fluxo_pausa', 'fluxo_retomada',
    'fluxo_arquivamento', 'fluxo_desarquivamento', 'fluxo_cancelamento', 'fluxo_interessado', 'fluxo_prazo', 'fluxo_descartado', 'fluxo_recebimento']) {
    await assertSucceeds(log(GER, tipo));
  }
  await assertFails(log(GER, 'setor_alterado'));
  await assertSucceeds(log(MASTER, 'setor_alterado'));
});

// ---------- Comunicações e timbrados ----------

test('comunicações: qualquer usuário ativo abre o processo com o assunto de layout "comunicacao"', async () => {
  await assertSucceeds(abrir(db(GER), GER, { assunto: 'comunicacoes' }));
  await assertSucceeds(abrir(db(OUTRO), OUTRO, { assunto: 'comunicacoes' }));
  await assertFails(abrir(db(GER2), GER2, { assunto: 'comunicacoes', fluxo: { layout: 'geral' } })); // layout diferente do assunto
  const a = ASSUNTOS.comunicacoes;
  await assertSucceeds(db(MASTER).doc('assuntos/com2').set(a));
  await assertFails(db(GER).doc('assuntos/com3').set(a));
});

const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const timbrado = (u, o = {}) => Object.assign({
  nome: 'Timbrado de teste', ugId: '', padrao: false, ativo: true,
  cabImg: IMG, cabAlt: 56, cabLinhas: ['SECRETARIA MUNICIPAL DE TESTE', 'Setor de Teste'],
  rodImg: IMG, rodOpac: 0.2, rodNome: 'Setor de Teste', rodLinhas: ['Rua Exemplo, 1 – Centro'], paginar: true, corA: '#1A3A5C', corB: '#1F5C9E',
  atualizadoPor: u.uid, atualizadoEm: ST(),
}, o);

test('timbrados: todo usuário ativo lê; o contador grava qualquer um e marca o padrão', async () => {
  await assertSucceeds(db(MASTER).doc('timbrados/padrao').set(timbrado(MASTER, { padrao: true, nome: 'Padrão da Prefeitura' })));
  await assertSucceeds(db(GER).doc('timbrados/padrao').get());
  await assertSucceeds(db(OUTRO).doc('timbrados/padrao').get());
  await assertFails(db(null).doc('timbrados/padrao').get());
  await assertSucceeds(db(MASTER).doc('timbrados/ugb').set(timbrado(MASTER, { ugId: 'ugB' })));
  await assertSucceeds(db(MASTER).doc('timbrados/padrao').update({ ativo: false, atualizadoPor: MASTER.uid, atualizadoEm: ST() }));
});

test('timbrados: o gerente grava só os da sua UG, nunca o padrão, e não muda a UG nem exclui', async () => {
  await assertSucceeds(db(GER).doc('timbrados/a1').set(timbrado(GER, { ugId: 'ugA', nome: 'Timbrado da UG A' })));
  await assertFails(db(GER).doc('timbrados/b1').set(timbrado(GER, { ugId: 'ugB' }))); // UG de outro gerente
  await assertFails(db(GER).doc('timbrados/g1').set(timbrado(GER, { ugId: '' }))); // geral: só o contador
  await assertFails(db(GER).doc('timbrados/p1').set(timbrado(GER, { ugId: 'ugA', padrao: true })));
  await assertSucceeds(db(GER).doc('timbrados/a1').update({ rodNome: 'Outro setor', atualizadoPor: GER.uid, atualizadoEm: ST() }));
  await assertFails(db(GER).doc('timbrados/a1').update({ ugId: 'ugB', atualizadoPor: GER.uid, atualizadoEm: ST() }));
  await assertFails(db(GER2).doc('timbrados/a1').update({ rodNome: 'Invasor', atualizadoPor: GER2.uid, atualizadoEm: ST() }));
  await assertFails(db(GER).doc('timbrados/a1').delete());
  await assertFails(db(MASTER).doc('timbrados/a1').delete());
});

test('timbrados: imagem inválida ou grande demais, linhas demais e autoria falsa são recusadas', async () => {
  const d = db(MASTER);
  await assertFails(d.doc('timbrados/x1').set(timbrado(MASTER, { cabImg: 'http://exemplo.com/logo.png' })));
  await assertFails(d.doc('timbrados/x2').set(timbrado(MASTER, { rodImg: 'data:text/html;base64,PGgxPg==' })));
  await assertFails(d.doc('timbrados/x3').set(timbrado(MASTER, { cabImg: 'data:image/png;base64,' + 'A'.repeat(600000) })));
  await assertFails(d.doc('timbrados/x4').set(timbrado(MASTER, { cabLinhas: Array(9).fill('linha') })));
  await assertFails(d.doc('timbrados/x5').set(timbrado(MASTER, { nome: '' })));
  await assertFails(d.doc('timbrados/x6').set(timbrado(MASTER, { atualizadoPor: 'master2' })));
  await assertFails(d.doc('timbrados/x7').set(timbrado(MASTER, { atualizadoEm: TS.fromDate(new Date(2020, 0, 1)) })));
  await assertSucceeds(d.doc('timbrados/ok').set(timbrado(MASTER, { cabImg: '', rodImg: '' }))); // sem imagens é válido
});

test('log: o gerente registra o timbrado salvo', async () => {
  await assertSucceeds(db(GER).collection('logs').doc().set({ tipo: 'timbrado_salvo', texto: 'x', uid: GER.uid, nome: GER.nome, perfil: 'gerente', em: ST() }));
});

// ---------- Comunicação avulsa (CI e ofício) numerada por setor no envio ----------

const ALFA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const idCom = () => 'c-' + Array.from({ length: 20 }, () => ALFA[Math.floor(Math.random() * ALFA.length)]).join('');

/** Abre a comunicação avulsa: sem número de processo (id "c-…", número 0) e sem mexer no contador do ano. */
const abrirCom = (d, autor, o = {}) => abrir(d, autor, Object.assign({ assunto: 'comunicacoes', numero: 0, id: idCom(), semNumero: true }, o));

const lerCom = async (chave) => {
  let n = 0;
  await env.withSecurityRulesDisabled(async (ctx) => { const s = await ctx.firestore().doc(`comNum/${chave}`).get(); n = s.exists ? s.data().ultimo : 0; });
  return n;
};

/** Primeiro envio com o número do setor: controle (docNumero…) + trâmite + contador comNum, no mesmo lote. */
async function enviarNumerado(d, autor, id, setorId, para, o = {}) {
  const f = await ler(id);
  const ano = o.ano || 2026, tipo = o.tipo || 'ci';
  const chave = o.chave || `${setorId}_${tipo}_${ano}`;
  const atual = await lerCom(chave);
  const numero = o.numero != null ? o.numero : atual + 1;
  const doc = { docNumero: numero, docAno: ano, docTipo: tipo, docSetor: setorId, docSigla: 'SIGLA', docChave: chave };
  const campos = Object.assign({ status: 'tramitando', enviadoEm: ST() }, destinos(autor, para), o.semDoc ? {} : doc, o.campos || {});
  const contador = o.contador || { ultimo: numero, fluxoId: id };
  return passo(d, autor, id, 'envio', campos, {
    tramite: Object.assign({ dadosJSON: f.dadosJSON, dadosHash: H(), para: DEST(para), deSetor: setorId }, o.tramite || {}),
    lote: o.semContador ? null : (b) => b.set(d.doc(`comNum/${o.contadorChave || chave}`), contador),
  });
}

test('comunicação avulsa: abre sem número de processo e sem gastar a numeração do ano', async () => {
  const id = await abrirCom(db(GER), GER);
  assert.equal((await ler(id)).numero, 0);
  assert.equal(await lerNum(2026), 0);
  await assertFails(abrir(db(GER), GER, { assunto: 'geral', numero: 0, id: idCom(), semNumero: true })); // só comunicação
  await assertFails(abrirCom(db(GER), GER, { id: 'c-curto' }));
  await assertFails(abrirCom(db(GER), GER, { id: '2026-77' }));
  await assertFails(abrirCom(db(GER), GER, { fluxo: { docNumero: 5 } })); // o número só vem no envio
});

test('comunicação avulsa: o primeiro envio dá o próximo número do setor, por tipo e ano', async () => {
  const a = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, a, 'gafa', ['master1']));
  const fa = await ler(a);
  assert.equal(fa.docNumero, 1);
  assert.equal(fa.docChave, 'gafa_ci_2026');
  assert.equal(await lerCom('gafa_ci_2026'), 1);
  const b = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, b, 'gafa', ['master1']));
  assert.equal((await ler(b)).docNumero, 2);
  const c = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, c, 'gafa', ['master1'], { tipo: 'oficio' }));
  assert.equal((await ler(c)).docNumero, 1); // o ofício tem sequência própria
  const m = await abrirCom(db(MASTER), MASTER);
  await assertSucceeds(enviarNumerado(db(MASTER), MASTER, m, 'cont', ['ger1']));
  assert.equal((await ler(m)).docNumero, 1); // cada setor tem a sua
  // sem número também pode ser enviada (o aplicativo sempre numera; as regras não obrigam)
  const s = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, s, 'gafa', ['master1'], { semDoc: true, semContador: true }));
});

test('comunicação avulsa: número repetido ou sem registro, setor alheio, setor diferente do trâmite e contador solto são recusados', async () => {
  const id = await abrirCom(db(GER), GER);
  await assertSucceeds(env.withSecurityRulesDisabled((ctx) => ctx.firestore().doc('comNum/gafa_ci_2026').set({ ultimo: 4, fluxoId: 'x' })));
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { numero: 4 })); // repetiria o 4
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { numero: 2 })); // voltaria na sequência
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { numero: 6, contador: { ultimo: 5, fluxoId: id } })); // número diferente do contador
  await assertFails(enviarNumerado(db(GER), GER, id, 'cont', ['master1'])); // GER não é do setor Contabilidade
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { tramite: { deSetor: '' } })); // em nome de nenhum setor
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { semContador: true })); // número sem o contador
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { contador: { ultimo: 5, fluxoId: 'outro' } }));
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { chave: 'gafa_ci_2025' })); // chave não confere com o ano
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { tipo: 'despacho' }));
  await assertSucceeds(enviarNumerado(db(GER), GER, id, 'gafa', ['master1']));
  assert.equal((await ler(id)).docNumero, 5);
  // o contador não avança sozinho, nem apontando para uma comunicação já numerada
  await assertFails(db(GER).doc('comNum/gafa_ci_2026').set({ ultimo: 6, fluxoId: id }));
  await assertFails(db(MASTER).doc('comNum/cont_ci_2026').set({ ultimo: 1, fluxoId: id }));
  await assertFails(db(MASTER).doc('comNum/gafa_ci_2026').delete());
  // processo com número de processo não recebe número de comunicação
  const p = await abrir(db(GER), GER, { assunto: 'comunicacoes' });
  await assertFails(enviarNumerado(db(GER), GER, p, 'gafa', ['master1']));
});

test('comunicação avulsa: o número não muda depois (nem no reenvio após cancelar, nem ao encaminhar)', async () => {
  const id = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, id, 'gafa', ['master1']));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: { docSigla: 'OUTRA' } }));
  await assertFails(encaminhar(db(MASTER), MASTER, id, ['ger2'], { campos: { docNumero: 9 } }));
  // GER cancela o envio: volta a rascunho com o mesmo número
  await assertSucceeds(passo(db(GER), GER, id, 'cancelamento', {
    status: 'rascunho', emCaixaDe: ['ger1'], comUids: ['ger1'], comSetores: [], copiaPara: [], naoLidoPor: [], prazo: null, etapa: 0, acesso: ['ger1'],
  }, { tramite: { extraJSON: '[1]' } }));
  assert.equal((await ler(id)).docNumero, 1);
  await assertFails(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'])); // não ganha um segundo número
  await assertSucceeds(enviarNumerado(db(GER), GER, id, 'gafa', ['master1'], { semDoc: true, semContador: true }));
  assert.equal((await ler(id)).docNumero, 1);
  assert.equal(await lerCom('gafa_ci_2026'), 1);
});

test('comunicação avulsa (site antigo, ainda em cache): número maior que o contador; a sequência continua dali', async () => {
  // o setor já usava a numeração fora do sistema: a primeira CI no sistema é a 246
  const a = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, a, 'gafa', ['master1'], { numero: 246 }));
  assert.equal((await ler(a)).docNumero, 246);
  assert.equal(await lerCom('gafa_ci_2026'), 246);
  const b = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, b, 'gafa', ['master1'])); // automático: o seguinte
  assert.equal((await ler(b)).docNumero, 247);
  const c = await abrirCom(db(GER), GER);
  await assertFails(enviarNumerado(db(GER), GER, c, 'gafa', ['master1'], { numero: 246 }));
  await assertFails(enviarNumerado(db(GER), GER, c, 'gafa', ['master1'], { numero: 1000000 })); // acima do limite
  await assertSucceeds(enviarNumerado(db(GER), GER, c, 'gafa', ['master1'], { numero: 300 }));
  assert.equal(await lerCom('gafa_ci_2026'), 300);
});

/**
 * Primeiro envio como no aplicativo desde 17/12/2026: o número é escrito por quem envia (docTexto) e o número de ordem
 * ganha o registro comNum/{chave}/usados/{n} no mesmo lote; o contador só sobe quando o número passa do maior.
 */
async function enviarLivre(d, autor, id, setorId, para, o = {}) {
  const f = await ler(id);
  const ano = 2026, tipo = o.tipo || 'ci';
  const chave = `${setorId}_${tipo}_${ano}`;
  const atual = await lerCom(chave);
  const numero = o.numero;
  const texto = o.texto != null ? o.texto : `${String(numero).padStart(3, '0')}/${ano}/SIGLA`;
  const doc = { docNumero: numero, docTexto: texto, docAno: ano, docTipo: tipo, docSetor: setorId, docSigla: 'SIGLA', docChave: chave };
  const campos = Object.assign({ status: 'tramitando', enviadoEm: ST() }, destinos(autor, para), doc, o.campos || {});
  return passo(d, autor, id, 'envio', campos, {
    tramite: { dadosJSON: f.dadosJSON, dadosHash: H(), para: DEST(para), deSetor: setorId },
    lote: (b) => {
      if (!o.semUsado) b.set(d.doc(`comNum/${chave}/usados/${o.usadoId || numero}`), Object.assign({ numero, texto, fluxoId: id }, o.usado || {}));
      if (numero > atual && !o.semContador) b.set(d.doc(`comNum/${chave}`), { ultimo: numero, texto, fluxoId: id });
    },
  });
}

test('comunicação avulsa: quem envia escreve o número como o setor numera (maior ou menor); o mesmo número não se repete', async () => {
  const a = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarLivre(db(GER), GER, a, 'gafa', ['master1'], { numero: 246, texto: '246/2026/GAF-A' }));
  const fa = await ler(a);
  assert.equal(fa.docNumero, 246);
  assert.equal(fa.docTexto, '246/2026/GAF-A');
  assert.equal(await lerCom('gafa_ci_2026'), 246);
  const b = await abrirCom(db(GER), GER);
  await assertFails(enviarLivre(db(GER), GER, b, 'gafa', ['master1'], { numero: 246, texto: 'CI 246' })); // repetido
  await assertSucceeds(enviarLivre(db(GER), GER, b, 'gafa', ['master1'], { numero: 12, texto: '012/2026' })); // menor: permitido
  assert.equal(await lerCom('gafa_ci_2026'), 246); // o maior continua sendo o 246
  const c = await abrirCom(db(GER), GER);
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 12 }));
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 13, semUsado: true })); // sem o registro
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 13, usadoId: 14, usado: { numero: 14 } })); // registro de outro número
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 13, usado: { fluxoId: a } })); // registro de outra comunicação
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 13, texto: 'x'.repeat(41) }));
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 13, texto: '' }));
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 0 }));
  await assertFails(enviarLivre(db(GER), GER, c, 'cont', ['master1'], { numero: 13 })); // setor alheio (GER não é da Contabilidade)
  await assertSucceeds(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 300 }));
  assert.equal(await lerCom('gafa_ci_2026'), 300);
  const o1 = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarLivre(db(GER), GER, o1, 'gafa', ['master1'], { numero: 12, tipo: 'oficio' })); // o ofício tem sequência própria
  // o registro não se altera, não se apaga e não se cria fora do envio (ninguém reserva número)
  await assertSucceeds(db(GER2).doc('comNum/gafa_ci_2026/usados/12').get());
  await assertFails(db(GER).doc('comNum/gafa_ci_2026/usados/12').update({ texto: 'outro' }));
  await assertFails(db(MASTER).doc('comNum/gafa_ci_2026/usados/12').delete());
  await assertFails(db(GER).doc('comNum/gafa_ci_2026/usados/50').set({ numero: 50, texto: '050', fluxoId: a }));
  await assertFails(db(MASTER).doc('comNum/gafa_ci_2026/usados/50').set({ numero: 50, texto: '050', fluxoId: a }));
  // o texto não muda depois do envio
  await assertFails(encaminhar(db(MASTER), MASTER, a, ['ger2'], { campos: { docTexto: '999/2026' } }));
});

test('comunicação avulsa: o contador registra os números dados pela sequência antiga, que então não se repetem', async () => {
  const a = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, a, 'gafa', ['master1'])); // 1, sem registro (site antigo)
  const b = await abrirCom(db(GER), GER);
  await assertSucceeds(enviarNumerado(db(GER), GER, b, 'gafa', ['master1'])); // 2
  await assertFails(db(GER).doc('comNum/gafa_ci_2026/usados/1').set({ numero: 1, texto: '001/2026/SIGLA', fluxoId: a })); // só o contador
  await assertFails(db(MASTER).doc('comNum/gafa_ci_2026/usados/1').set({ numero: 1, texto: '001/2026/SIGLA', fluxoId: b })); // b tem o 2
  await assertFails(db(MASTER).doc('comNum/cont_ci_2026/usados/1').set({ numero: 1, texto: '001/2026/SIGLA', fluxoId: a })); // chave de outro setor
  await assertSucceeds(db(MASTER).doc('comNum/gafa_ci_2026/usados/1').set({ numero: 1, texto: '001/2026/SIGLA', fluxoId: a }));
  await assertFails(db(MASTER).doc('comNum/gafa_ci_2026/usados/1').set({ numero: 1, texto: '001/2026/SIGLA', fluxoId: a })); // não se regrava
  const c = await abrirCom(db(GER), GER);
  await assertFails(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 1 }));
  await assertSucceeds(enviarLivre(db(GER), GER, c, 'gafa', ['master1'], { numero: 7 }));
  assert.equal(await lerCom('gafa_ci_2026'), 7);
});

// ---------- Recebimento ----------

/** Recebimento como no aplicativo: sem senha (login da sessão), sem destinatários, só o autor sai dos "não lidos". */
const receber = (d, autor, id, o = {}) => passo(d, autor, id, 'recebimento', o.campos || {}, Object.assign({
  semParticipou: !o.comParticipou,
  tramite: Object.assign({ confirmacao: 'sessao', deSetor: o.setor || '', texto: 'Recebeu o processo.',
    extraJSON: JSON.stringify({ recebe: o.setor ? { tipo: 'setor', id: o.setor, nome: o.setor } : { tipo: 'usuario', id: autor.uid, nome: autor.nome }, de: 1 }) }, o.tramite || {}),
}, o.passo || {}));

test('recebimento: um membro do setor destinatário registra ao abrir, sem mudar com quem está o processo', async () => {
  const id = await comoTramitando(); // GER enviou ao setor Contabilidade (master1 e master2)
  await assertFails(receber(db(GER), GER, id, { setor: 'cont' })); // quem enviou não é do setor
  await assertFails(receber(db(OUTRO), OUTRO, id)); // sem acesso
  await assertFails(receber(db(GER2), GER2, id, { setor: 'gafb' })); // setor que não é destinatário
  await assertFails(receber(db(MASTER2), MASTER2, id)); // em nome próprio: não é destinatário pessoal
  await assertFails(receber(db(MASTER2), MASTER2, id, { setor: 'cont', tramite: { confirmacao: 'senha' } }));
  await assertFails(receber(db(MASTER2), MASTER2, id, { setor: 'cont', tramite: { para: DEST(['ger1']) } }));
  await assertFails(receber(db(MASTER2), MASTER2, id, { setor: 'cont', campos: { emCaixaDe: ['master2'] } }));
  await assertFails(receber(db(MASTER2), MASTER2, id, { setor: 'cont', campos: { naoLidoPor: [] } })); // apagaria o aviso do master1
  await assertFails(receber(db(MASTER2), MASTER2, id, { setor: 'cont', comParticipou: true })); // receber não é agir
  await assertSucceeds(receber(db(MASTER2), MASTER2, id, { setor: 'cont' }));
  const f = await ler(id);
  assert.equal(f.seq, 2);
  assert.deepEqual(f.emCaixaDe, ['master1', 'master2']);
  assert.deepEqual(f.naoLidoPor, ['master1']);
  assert.ok(!f.participou.includes('master2'));
});

test('recebimento: destinatário pessoal; depois dele o remetente não cancela mais o envio', async () => {
  const id = await comoTramitando();
  await encaminhar(db(MASTER), MASTER, id, ['ger2']);
  await assertFails(receber(db(GER), GER, id)); // não é o destinatário
  await assertSucceeds(receber(db(GER2), GER2, id));
  const cancela = passo(db(MASTER), MASTER, id, 'cancelamento', {
    emCaixaDe: ['master1'], comUids: ['master1'], comSetores: [], copiaPara: [], naoLidoPor: [], prazo: null, etapa: 1,
  }, { tramite: { extraJSON: '[2]', texto: 'Errei o destinatário.' } });
  await assertFails(cancela);
});

test('recebimento: só enquanto o processo tramita', async () => {
  const id = await abrir(db(GER), GER);
  await assertFails(receber(db(GER), GER, id)); // rascunho
  await enviar(db(GER), GER, id, ['ger2']);
  await arquivar(db(GER2), GER2, id, 'Concluído.');
  await assertFails(receber(db(GER2), GER2, id)); // arquivado
});

// ---------- Exclusão pelo contador e modo homologação ----------

const homologacao = (u, liga) => db(u).doc('sistema/fluxos').set({ homologacao: liga, atualizadoEm: ST(), atualizadoPor: u.uid, atualizadoPorNome: u.nome });
const marcarExclusao = (u, id, o = {}) => db(u).doc(`fluxos/${id}`).update(Object.assign({ excluindo: true, excluindoPor: u.uid, excluindoEm: ST() }, o));

/** Exclusão como em F.excluirProcesso: marca, apaga as subcoleções e, por último, o controle. */
async function excluirTudo(u, id, o = {}) {
  if (!o.jaMarcado) await marcarExclusao(u, id);
  const d = db(u);
  const ref = d.doc(`fluxos/${id}`);
  for (const sub of ['vistas', 'tramites']) {
    const s = await ref.collection(sub).get();
    const b = d.batch();
    s.docs.forEach((x) => b.delete(x.ref));
    await b.commit();
  }
  for (const a of (await ref.collection('arquivos').get()).docs) {
    const b = d.batch();
    (await a.ref.collection('partes').get()).docs.forEach((p) => b.delete(p.ref));
    b.delete(a.ref);
    await b.commit();
  }
  await ref.delete();
}

test('modo homologação: só o contador liga e desliga; os usuários ativos leem', async () => {
  await assertSucceeds(homologacao(MASTER, true));
  await assertFails(homologacao(GER, false));
  await assertSucceeds(db(GER).doc('sistema/fluxos').get());
  await assertFails(db(null).doc('sistema/fluxos').get());
  await assertFails(db(MASTER).doc('sistema/fluxos').set({ homologacao: 'sim', atualizadoEm: ST(), atualizadoPor: 'master1' }));
  await assertFails(db(MASTER).doc('sistema/fluxos').set({ homologacao: true, outro: 1, atualizadoEm: ST(), atualizadoPor: 'master1' }));
  await assertFails(db(MASTER).doc('sistema/fluxos').set({ homologacao: true, atualizadoEm: ST(), atualizadoPor: 'master2' }));
  await assertFails(db(MASTER).doc('sistema/fluxos').delete());
});

test('exclusão: com o modo homologação, o contador exclui o processo já tramitado, com trâmites, anexos e vistas', async () => {
  const id = await comoTramitando();
  await anexo(db(MASTER), MASTER, id, { id: 'b1' });
  await db(MASTER).doc(`fluxos/${id}/vistas/master1`).set({ uid: 'master1', nome: MASTER.nome, em: ST() });
  await assertFails(marcarExclusao(MASTER, id)); // sem o modo homologação, processo enviado não se exclui
  await homologacao(MASTER, true);
  await assertFails(marcarExclusao(GER, id)); // só o contador
  await assertFails(db(MASTER).doc(`fluxos/${id}/tramites/t-1`).delete()); // nada se apaga antes da marca
  await assertFails(db(MASTER).doc(`fluxos/${id}`).delete());
  await assertFails(marcarExclusao(MASTER, id, { status: 'arquivado' })); // só a marca, nada mais
  await assertFails(marcarExclusao(MASTER, id, { excluindoPor: 'master2' }));
  await assertSucceeds(marcarExclusao(MASTER, id));
  // em exclusão, o processo não muda mais: nem trâmite, nem estado pessoal, nem anexo novo, nem visualização
  await assertFails(passo(db(MASTER), MASTER, id, 'informacao', {}, { tramite: { texto: 'Mais uma informação.' } }));
  await assertFails(db(MASTER2).doc(`fluxos/${id}`).update({ favoritoPor: FV.arrayUnion('master2') }));
  await assertFails(anexo(db(MASTER2), MASTER2, id, { id: 'b2' }));
  await assertFails(db(MASTER2).doc(`fluxos/${id}/vistas/master2`).set({ uid: 'master2', nome: MASTER2.nome, em: ST() }));
  await assertFails(db(MASTER).doc(`fluxos/${id}`).update({ excluindo: false }));
  await assertFails(db(GER).doc(`fluxos/${id}/tramites/t-1`).delete()); // o gerente não apaga
  await assertFails(db(GER).doc(`fluxos/${id}`).delete());
  await assertSucceeds(excluirTudo(MASTER, id, { jaMarcado: true }));
  assert.equal(await ler(id), undefined);
});

test('exclusão: sem o modo homologação, o contador exclui só o rascunho que nunca foi enviado', async () => {
  const id = await abrir(db(GER), GER);
  await anexo(db(GER), GER, id);
  await assertSucceeds(excluirTudo(MASTER, id));
  assert.equal(await ler(id), undefined);
  const id2 = await comoTramitando();
  await assertFails(marcarExclusao(MASTER, id2));
  await homologacao(MASTER, true);
  await homologacao(MASTER, false);
  await assertFails(marcarExclusao(MASTER, id2)); // desligado de novo (produção)
});

test('numeração: com o modo homologação, o contador zera os contadores de processos e de comunicações', async () => {
  await abrir(db(GER), GER);
  const c = await abrirCom(db(GER), GER);
  await enviarNumerado(db(GER), GER, c, 'gafa', ['master1']);
  await env.withSecurityRulesDisabled((ctx) => ctx.firestore().doc('comNum/gafa_ci_2026/usados/1').set({ numero: 1, texto: '001/2026', fluxoId: c }));
  const apagar = (u, caminho) => db(u).doc(caminho).delete();
  await assertFails(apagar(MASTER, 'fluxosNum/2026'));
  await assertFails(apagar(MASTER, 'comNum/gafa_ci_2026'));
  await assertFails(apagar(MASTER, 'comNum/gafa_ci_2026/usados/1'));
  await homologacao(MASTER, true);
  await assertFails(apagar(GER, 'fluxosNum/2026'));
  await assertFails(apagar(GER, 'comNum/gafa_ci_2026'));
  await assertFails(apagar(GER, 'comNum/gafa_ci_2026/usados/1'));
  await assertFails(db(MASTER).doc('comNum/gafa_ci_2026/usados/1').update({ texto: 'outro' })); // o registro não se altera
  await assertSucceeds(apagar(MASTER, 'comNum/gafa_ci_2026/usados/1'));
  await assertSucceeds(apagar(MASTER, 'comNum/gafa_ci_2026'));
  await assertSucceeds(apagar(MASTER, 'fluxosNum/2026'));
  assert.equal(await lerNum(2026), 0);
  assert.equal(await lerCom('gafa_ci_2026'), 0);
});

test('setores: só o contador exclui o setor e as pastas da caixa dele', async () => {
  await env.withSecurityRulesDisabled((ctx) => ctx.firestore().doc('pastasSetor/gafb').set({ pastas: [], colocados: {} }));
  await assertFails(db(GER2).doc('setores/gafb').delete());
  await assertFails(db(GER2).doc('pastasSetor/gafb').delete());
  await assertSucceeds(db(MASTER).doc('pastasSetor/gafb').delete());
  await assertSucceeds(db(MASTER).doc('setores/gafb').delete());
});

test('log: a exclusão e a limpeza da homologação são registradas só pelo contador', async () => {
  const log = (u, tipo) => db(u).collection('logs').doc().set({ tipo, texto: 'x', uid: u.uid, nome: u.nome, perfil: u.uid.startsWith('master') ? 'master' : 'gerente', em: ST() });
  for (const tipo of ['fluxo_excluido', 'fluxos_homologacao', 'fluxos_limpeza', 'numeracao_zerada', 'setor_excluido']) {
    await assertSucceeds(log(MASTER, tipo));
    await assertFails(log(GER, tipo));
  }
});

// ---------- Assinaturas, carimbos, pedidos de assinatura e conferência pública ----------

const COD = (n) => ('ABCDEFGHJKLM' + n).slice(-12).replace(/[01IO]/g, 'Z');
/** Assinatura ou carimbo (trâmite que não muda quem está com o processo), com a conferência pública no mesmo lote. */
async function marca(d, autor, id, tipo, o = {}) {
  const antes = await ler(id);
  const seq = antes.seq + 1;
  const hash = H();
  const campos = Object.assign({}, o.campos || {});
  return passo(d, autor, id, tipo, campos, {
    hash, semParticipou: !o.comParticipou, anexos: o.anexos,
    tramite: Object.assign({ extraJSON: JSON.stringify({ [tipo === 'assinatura' ? 'assina' : 'carimbo']: { arquivo: 'a1', sha256: H(7) } }) }, o.tramite || {}),
    lote: o.conferencia === false ? null : (b) => b.set(d.doc(`conferencias/${o.codigo || COD(seq)}`), Object.assign({
      codigo: o.codigo || COD(seq), tipo, uid: autor.uid, nome: autor.nome, fluxoId: id, seq, selo: hash,
      sha256: H(7), documento: 'balancete.pdf', processo: 'Processo 1/2026', cargo: 'Cargo', papel: 'Contador', entidade: 'Prefeitura', em: ST(),
    }, o.conf || {})),
  });
}

test('perfil ordenador de despesa: o contador cadastra; perfil desconhecido é recusado', async () => {
  await assertSucceeds(db(MASTER).doc('usuarios/ord2').set({ nome: 'Ordenador Dois', email: 'ord2@exemplo.gov.br', perfil: 'ordenador', ativo: true }));
  await assertFails(db(MASTER).doc('usuarios/ord3').set({ nome: 'Ordenador Três', email: 'ord3@exemplo.gov.br', perfil: 'secretario', ativo: true }));
  await assertSucceeds(db(MASTER).doc('ugs/ugA').update({ ordenadorUid: ORD.uid, ordenadorNome: ORD.nome }));
  await assertSucceeds(db(ORD).doc('ugs/ugA').get());
});

test('balancete: o processo tem UG ativa e competência, como as retenções', async () => {
  await assertSucceeds(abrir(db(MASTER), MASTER, { assunto: 'balancete', ugId: 'ugA', comp: '2026-11' }));
  await assertFails(abrir(db(MASTER), MASTER, { assunto: 'balancete', ugId: 'ugA', comp: '' }));
});

test('balancete: o PDF montado vai até 10,5 MB em até 15 partes, gravadas em lotes; os demais processos ficam em 3 MB', async () => {
  const id = await abrir(db(MASTER), MASTER, { assunto: 'balancete', ugId: 'ugA', comp: '2026-11' });
  const d = db(MASTER);
  const meta = (n, tam, extra) => Object.assign({ arquivo: 'balancete-montado.pdf', tipo: 'application/pdf', tamanho: tam, partes: n, sha256: H(), tramite: null, uid: MASTER.uid, nome: MASTER.nome, em: ST() }, extra || {});
  const parte = () => ({ dados: firebase.firestore.Blob.fromUint8Array(new Uint8Array(100)) });
  const ref = d.doc(`fluxos/${id}/arquivos/m1`);
  // 1º lote: o registro (com as reservas dos carimbos e a montagem) e as partes p0 a p4; depois, p5 a p9 e p10 a p14
  let b = d.batch();
  b.set(ref, meta(15, 10400000, { reservas: [{ uid: 'master1', nome: MASTER.nome, papel: 'Contador responsável', pos: [{ p: 1, x: 100, y: 600, w: 140, h: 50 }] }], montagem: { versao: 1, capa: 1, folhas: 22, docs: [] } }));
  for (let i = 0; i < 5; i++) b.set(ref.collection('partes').doc('p' + i), parte());
  await assertSucceeds(b.commit());
  b = d.batch();
  for (let i = 5; i < 10; i++) b.set(ref.collection('partes').doc('p' + i), parte());
  await assertSucceeds(b.commit());
  b = d.batch();
  for (let i = 10; i < 15; i++) b.set(ref.collection('partes').doc('p' + i), parte());
  await assertSucceeds(b.commit());
  await assertFails(ref.collection('partes').doc('p15').set(parte())); // além de 15
  await assertFails(ref.collection('partes').doc('p1x').set(parte()));
  await assertFails(anexo(d, MASTER, id, { id: 'm2', meta: { tamanho: 10500001 } }));
  await assertFails(anexo(d, MASTER, id, { id: 'm3', partes: 16, meta: { tamanho: 10000000 } }));
  // a parte precisa caber no número de partes do anexo
  await assertSucceeds(anexo(d, MASTER, id, { id: 'm4', partes: 6, meta: { tamanho: 4000000 } }));
  await assertFails(d.doc(`fluxos/${id}/arquivos/m4/partes/p6`).set(parte()));
  // nos demais processos, continua até 3 MB e 5 partes
  const outro = await abrir(db(GER), GER);
  await assertFails(anexo(db(GER), GER, outro, { id: 'x1', meta: { tamanho: 3500000 } }));
  await assertFails(anexo(db(GER), GER, outro, { id: 'x2', partes: 6, meta: { tamanho: 2000000 } }));
  await assertSucceeds(anexo(db(GER), GER, outro, { id: 'x3', partes: 5, meta: { tamanho: 3000000 } }));
});

test('assinatura: o autor assina no rascunho e sela o anexo; não entra em “Itens enviados”', async () => {
  const id = await abrir(db(MASTER), MASTER, { assunto: 'balancete', ugId: 'ugA', comp: '2026-11' });
  await anexo(db(MASTER), MASTER, id, { id: 'a1' });
  await assertFails(marca(db(GER), GER, id, 'assinatura', { anexos: ['a1'] })); // quem não tem acesso
  await assertFails(marca(db(MASTER), MASTER, id, 'assinatura', { tramite: { confirmacao: 'sessao' } })); // só com a senha
  await assertFails(marca(db(MASTER), MASTER, id, 'assinatura', { comParticipou: true, campos: { status: 'tramitando' } }));
  await assertSucceeds(marca(db(MASTER), MASTER, id, 'assinatura', { anexos: ['a1'] }));
  let f = await ler(id);
  assert.equal(f.seq, 1);
  assert.equal(f.status, 'rascunho');
  let a;
  await env.withSecurityRulesDisabled(async (ctx) => { a = (await ctx.firestore().doc(`fluxos/${id}/arquivos/a1`).get()).data(); });
  assert.equal(a.tramite, 1); // o anexo assinado fica selado
  await assertFails(db(MASTER).doc(`fluxos/${id}/arquivos/a1`).delete());
  // o envio leva o pedido de assinatura: "assinar" só com quem tem acesso
  await assertFails(enviar(db(MASTER), MASTER, id, [ORD.uid], { campos: { assinar: [ORD.uid, GER.uid] } }));
  await assertSucceeds(enviar(db(MASTER), MASTER, id, [ORD.uid], { campos: { assinar: [ORD.uid] } }));
  f = await ler(id);
  assert.deepEqual(f.assinar, [ORD.uid]);
  // a ordenadora assina e sai da lista; o contador é avisado
  await assertFails(marca(db(ORD), ORD, id, 'assinatura', { campos: { assinar: [GER.uid] } }));
  await assertSucceeds(marca(db(ORD), ORD, id, 'assinatura', { campos: { assinar: [], naoLidoPor: [MASTER.uid] } }));
  f = await ler(id);
  assert.deepEqual(f.assinar, []);
  assert.ok(!f.participou.includes(ORD.uid));
  // processo pausado não recebe assinatura
  await assertSucceeds(passo(db(ORD), ORD, id, 'pausa', { pausado: true }));
  await assertFails(marca(db(MASTER), MASTER, id, 'assinatura'));
});

test('pedido de assinatura avulso: quem está com o processo pede; a pessoa ganha acesso; carimbo não mexe nos pedidos', async () => {
  const id = await comoTramitando();
  await assertFails(passo(db(GER), GER, id, 'pedido', { assinar: [ORD.uid], acesso: FV.arrayUnion(ORD.uid) }, { tramite: { para: DEST([ORD.uid]) } })); // GER não está com o processo
  await assertFails(passo(db(MASTER), MASTER, id, 'pedido', { assinar: [ORD.uid] }, { tramite: { para: DEST([ORD.uid]) } })); // sem acesso
  await assertFails(passo(db(MASTER), MASTER, id, 'pedido', { assinar: [ORD.uid], acesso: FV.arrayUnion(ORD.uid) })); // sem destinatário no trâmite
  await assertSucceeds(passo(db(MASTER), MASTER, id, 'pedido', { assinar: [ORD.uid], acesso: FV.arrayUnion(ORD.uid) }, { tramite: { para: DEST([ORD.uid]) } }));
  await assertSucceeds(db(ORD).doc(`fluxos/${id}`).get());
  await assertFails(marca(db(ORD), ORD, id, 'carimbo', { campos: { assinar: [] } }));
  await assertSucceeds(marca(db(ORD), ORD, id, 'carimbo'));
  await assertSucceeds(marca(db(ORD), ORD, id, 'assinatura', { campos: { assinar: [] } }));
  // cancelar o envio com pedidos: "assinar" volta a ter só quem tem acesso
  const id2 = await abrir(db(GER), GER);
  await enviar(db(GER), GER, id2, ['master1'], { campos: { assinar: ['master1'] } });
  await assertFails(passo(db(GER), GER, id2, 'cancelamento', { status: 'rascunho', etapa: 0, prazo: null, emCaixaDe: ['ger1'], comUids: ['ger1'], comSetores: [], copiaPara: [], naoLidoPor: [], acesso: ['ger1'] }, { tramite: { extraJSON: '[1]' } }));
  await assertSucceeds(passo(db(GER), GER, id2, 'cancelamento', { status: 'rascunho', etapa: 0, prazo: null, emCaixaDe: ['ger1'], comUids: ['ger1'], comSetores: [], copiaPara: [], naoLidoPor: [], acesso: ['ger1'], assinar: [] }, { tramite: { extraJSON: '[1]' } }));
});

test('conferência pública: criada no lote do trâmite, lida por qualquer pessoa pelo código, nunca listada nem alterada', async () => {
  const id = await comoTramitando();
  await assertFails(marca(db(MASTER), MASTER, id, 'assinatura', { conf: { selo: H(99) } })); // selo diferente do trâmite
  await assertFails(marca(db(MASTER), MASTER, id, 'assinatura', { conf: { uid: 'master2', nome: MASTER2.nome } }));
  await assertFails(marca(db(MASTER), MASTER, id, 'assinatura', { conf: { tipo: 'carimbo' } }));
  await assertFails(marca(db(MASTER), MASTER, id, 'assinatura', { codigo: 'abc' }));
  await assertSucceeds(marca(db(MASTER), MASTER, id, 'assinatura', { codigo: 'ABCDEFGH2345' }));
  await assertSucceeds(db(null).doc('conferencias/ABCDEFGH2345').get());
  await assertFails(db(null).collection('conferencias').get());
  await assertFails(db(GER).collection('conferencias').get());
  await assertSucceeds(db(MASTER).collection('conferencias').where('fluxoId', '==', id).get());
  await assertFails(db(MASTER).doc('conferencias/ABCDEFGH2345').update({ nome: 'Outro' }));
  await assertFails(db(MASTER).doc('conferencias/ABCDEFGH2345').delete());
  await homologacao(MASTER, true);
  await assertSucceeds(db(MASTER).doc('conferencias/ABCDEFGH2345').delete());
  // sem trâmite correspondente, não há conferência
  await assertFails(db(MASTER).doc('conferencias/ZZZZZZZZZZZZ').set({ codigo: 'ZZZZZZZZZZZZ', tipo: 'assinatura', uid: 'master1', nome: MASTER.nome, fluxoId: id, seq: 40, selo: H(5), sha256: H(7), documento: 'x.pdf', processo: 'P', cargo: '', papel: '', entidade: '', em: ST() }));
});

test('modelos de carimbo: o contador grava; os demais usuários só leem', async () => {
  const m = { nome: 'Conferido', titulo: 'CONFERIDO', linhas: ['{data}', '{nome}'], ativo: true, atualizadoPor: 'master1', atualizadoEm: ST() };
  await assertSucceeds(db(MASTER).doc('modelosCarimbo/conf').set(m));
  await assertSucceeds(db(ORD).doc('modelosCarimbo/conf').get());
  await assertFails(db(GER).doc('modelosCarimbo/conf2').set(Object.assign({}, m, { atualizadoPor: 'ger1' })));
  await assertFails(db(MASTER).doc('modelosCarimbo/conf3').set(Object.assign({}, m, { linhas: 'x' })));
  await assertFails(db(MASTER).doc('modelosCarimbo/conf').delete());
});

test('log: assinatura, carimbo e pedido de assinatura são registrados por qualquer perfil', async () => {
  const log = (u, perfil, tipo) => db(u).collection('logs').doc().set({ tipo, texto: 'x', uid: u.uid, nome: u.nome, perfil, em: ST() });
  for (const tipo of ['fluxo_assinatura', 'fluxo_carimbo', 'fluxo_pedido']) {
    await assertSucceeds(log(GER, 'gerente', tipo));
    await assertSucceeds(log(ORD, 'ordenador', tipo));
  }
});

test('exclusão: o rascunho assinado e nunca enviado sai fora da homologação, com a conferência; o que voltou de um envio cancelado, não', async () => {
  const id = await abrir(db(MASTER), MASTER, { assunto: 'balancete', ugId: 'ugA', comp: '2026-10' });
  await anexo(db(MASTER), MASTER, id, { id: 'a1' });
  await assertSucceeds(marca(db(MASTER), MASTER, id, 'assinatura', { anexos: ['a1'], codigo: 'QRSTUVWX2345' }));
  assert.equal((await ler(id)).seq, 1);
  await assertFails(db(MASTER).doc('conferencias/QRSTUVWX2345').delete()); // antes da marca de exclusão, não
  await assertFails(marcarExclusao(GER, id));
  await assertSucceeds(marcarExclusao(MASTER, id));
  await assertFails(db(GER).doc('conferencias/QRSTUVWX2345').delete());
  await assertSucceeds(db(MASTER).doc('conferencias/QRSTUVWX2345').delete());
  await assertSucceeds(excluirTudo(MASTER, id, { jaMarcado: true }));
  assert.equal(await ler(id), undefined);
  // enviado e devolvido a rascunho pelo cancelamento: já foi enviado, só sai com o modo homologação
  const id2 = await abrir(db(GER), GER);
  await enviar(db(GER), GER, id2, ['master1']);
  await assertSucceeds(passo(db(GER), GER, id2, 'cancelamento', { status: 'rascunho', etapa: 0, prazo: null, emCaixaDe: ['ger1'], comUids: ['ger1'], comSetores: [], copiaPara: [], naoLidoPor: [], acesso: ['ger1'] }, { tramite: { extraJSON: '[1]' } }));
  assert.equal((await ler(id2)).status, 'rascunho');
  await assertFails(marcarExclusao(MASTER, id2));
});

test('trâmite: o texto extra selado (pedidos de assinatura, despacho) vai até 4000 caracteres', async () => {
  const id = await comoTramitando();
  const extra = (n) => JSON.stringify({ x: 'a'.repeat(n - 8) });
  const info = (n) => passo(db(MASTER), MASTER, id, 'informacao', { naoLidoPor: ['ger1'] }, { tramite: { texto: 'Informação.', extraJSON: extra(n) } });
  await assertFails(info(4001));
  await assertSucceeds(info(4000));
});

test('carimbo pessoal: a pessoa grava o seu; o contador grava o de qualquer pessoa; ninguém lê o dos outros', async () => {
  const c = (u, o) => Object.assign({
    versao: 1, linhas: [{ t: u.nome, negrito: true, tam: 'normal' }, { t: 'Cargo', negrito: false, tam: 'normal' }],
    letra: 'm', alinhar: 'centro', borda: 'nenhuma', cor: '#1A3A8F', fundo: true, linhaAssinatura: true, data: true, codigo: true, qr: false,
    atualizadoPor: u.uid, atualizadoPorNome: u.nome, atualizadoEm: ST(),
  }, o || {});
  // a própria pessoa (qualquer perfil)
  await assertSucceeds(db(ORD).doc('carimbosPessoais/ord1').set(c(ORD)));
  await assertSucceeds(db(ORD).doc('carimbosPessoais/ord1').get());
  await assertSucceeds(db(GER).doc('carimbosPessoais/ger1').set(c(GER)));
  // ninguém lê nem grava o carimbo de outra pessoa, salvo o contador
  await assertFails(db(GER).doc('carimbosPessoais/ord1').get());
  await assertFails(db(GER).doc('carimbosPessoais/ord1').set(c(GER)));
  await assertFails(db(GER).collection('carimbosPessoais').get());
  await assertSucceeds(db(MASTER).doc('carimbosPessoais/ord1').get());
  await assertSucceeds(db(MASTER).collection('carimbosPessoais').get());
  await assertSucceeds(db(MASTER).doc('carimbosPessoais/ord1').set(c(MASTER)));
  // o contador só grava o de quem está cadastrado; e grava em nome próprio
  await assertFails(db(MASTER).doc('carimbosPessoais/naoexiste').set(c(MASTER)));
  await assertFails(db(MASTER).doc('carimbosPessoais/ger2').set(c(MASTER, { atualizadoPor: 'ger2' })));
  // validação
  await assertFails(db(GER).doc('carimbosPessoais/ger1').set(c(GER, { linhas: [] })));
  await assertFails(db(GER).doc('carimbosPessoais/ger1').set(c(GER, { linhas: Array(7).fill({ t: 'x' }) })));
  await assertFails(db(GER).doc('carimbosPessoais/ger1').set(c(GER, { cor: 'azul' })));
  await assertFails(db(GER).doc('carimbosPessoais/ger1').set(c(GER, { borda: 'tracejada' })));
  await assertFails(db(GER).doc('carimbosPessoais/ger1').set(c(GER, { letra: 'gg' })));
  await assertFails(db(GER).doc('carimbosPessoais/ger1').set(c(GER, { qr: 'sim' })));
  await assertFails(db(GER).doc('carimbosPessoais/ger1').set(c(GER, { outro: 1 })));
  await assertFails(db(GER).doc('carimbosPessoais/ger1').delete());
  // pessoa desativada não grava
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc('usuarios/ger2').update({ ativo: false }); });
  await assertFails(db(GER2).doc('carimbosPessoais/ger2').set(c(GER2)));
  // sem login, nada
  await assertFails(db(null).doc('carimbosPessoais/ord1').get());
});
