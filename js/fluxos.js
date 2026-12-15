/*
 * Fluxos de trabalho: dados e operações (modo online). As telas ficam em js/fluxos-telas.js.
 *
 * Um processo (fluxos/{id}) tramita por trâmites numerados (fluxos/{id}/tramites/t-N). Cada trâmite é imutável e
 * leva o selo SHA-256 (js/selo.js) encadeado ao do trâmite anterior. A mudança do controle e o registro do
 * trâmite são gravados no mesmo lote; as regras (firestore.rules) recusam um sem o outro e conferem quem pode
 * fazer cada ação e para qual situação o processo vai.
 */
(function (RG) {
  'use strict';
  const N = RG.nuvem;
  const Sel = RG.selo;
  const M = RG.fluxosModelos;
  const I = () => N.interno();

  const STATUS = {
    rascunho: 'Rascunho',
    enviado: 'Aguardando conferência',
    devolvido: 'Devolvido ao GAF',
    aceito: 'Conferido – a transmitir',
    transmitido: 'Concluído',
  };

  const TIPOS = {
    abertura: 'Processo aberto',
    envio: 'Encaminhado ao contador',
    cancelamento: 'Envio cancelado',
    devolucao: 'Devolvido ao GAF',
    aceite: 'Conferido e aceito',
    transmissao: 'Transmissão registrada',
    despacho: 'Informação adicional',
    prazo: 'Prazos ajustados',
  };

  const EVENTOS_REINF = ['R-1000', 'R-2010', 'R-2055', 'R-2099', 'R-4010', 'R-4020', 'R-4099'];

  // ---------- Quem pode fazer o quê (espelha as regras do servidor) ----------

  const ehMaster = (u) => u.perfil === 'master';
  const ehGerente = (f, u) => ehMaster(u) || (f.gerentes || []).includes(u.uid);

  /** Ações de trâmite que o usuário pode praticar agora no processo. */
  function acoesDisponiveis(f, u) {
    if (!f || !u) return [];
    const master = ehMaster(u), gerente = ehGerente(f, u);
    const l = [];
    if (gerente && ['rascunho', 'devolvido'].includes(f.status)) l.push('envio');
    if (gerente && f.status === 'enviado' && f.contadorUid && (f.naoLidoPor || []).includes(f.contadorUid)) l.push('cancelamento');
    if (master && f.status === 'enviado') l.push('aceite');
    if (master && ['enviado', 'aceito'].includes(f.status)) l.push('devolucao');
    if (master && f.status === 'aceito') l.push('transmissao');
    if (gerente && f.status !== 'rascunho') l.push('despacho');
    if (master && f.status !== 'transmitido') l.push('prazo');
    return l;
  }

  /** Pode editar o conteúdo (CI e resumo)? */
  const podeEditar = (f, u) => !!f && ehGerente(f, u) && ['rascunho', 'devolvido'].includes(f.status);

  /** Pode anexar arquivos agora? */
  function podeAnexar(f, u) {
    if (!f) return false;
    return (['rascunho', 'devolvido'].includes(f.status) && ehGerente(f, u)) || (['enviado', 'aceito'].includes(f.status) && ehMaster(u));
  }

  // ---------- Assinaturas em tempo real ----------

  function assinarFluxos(cb, falha) {
    const { db, usuario, docDados } = I();
    const col = db.collection('fluxos');
    const q = usuario.perfil === 'master' ? col : col.where('gerentes', 'array-contains', usuario.uid);
    return q.onSnapshot((s) => cb(s.docs.map(docDados)), (e) => falha && falha(N.mensagem(e)));
  }

  /** Quem não é parte do processo recebe recusa das regras; o texto genérico do módulo de relatórios não serve aqui. */
  const msgProcesso = (e) => (e && e.code === 'permission-denied' ? 'Processo não encontrado ou sem permissão de acesso.' : N.mensagem(e));

  function assinarFluxo(id, cb, falha) {
    const { db, docDados } = I();
    return db.doc('fluxos/' + id).onSnapshot((s) => cb(s.exists ? docDados(s) : null), (e) => falha && falha(msgProcesso(e)));
  }

  function assinarSub(id, sub, ordem, cb, falha) {
    const { db, docDados } = I();
    return db.collection(`fluxos/${id}/${sub}`).orderBy(ordem).onSnapshot(
      (s) => cb(s.docs.map(docDados)), (e) => falha && falha(msgProcesso(e)));
  }

  const assinarTramites = (id, cb, falha) => assinarSub(id, 'tramites', 'seq', cb, falha);
  const assinarArquivos = (id, cb, falha) => assinarSub(id, 'arquivos', 'em', cb, falha);

  function assinarVistas(id, cb, falha) {
    const { db, docDados } = I();
    return db.collection(`fluxos/${id}/vistas`).onSnapshot((s) => cb(s.docs.map(docDados)), (e) => falha && falha(N.mensagem(e)));
  }

  // ---------- Trâmites selados ----------

  /** Monta o trâmite com o selo calculado (o autor e a hora do servidor são carimbados na gravação). */
  async function montarTramite(o) {
    const { usuario } = I();
    const t = {
      fluxoId: o.fluxoId, seq: o.seq, tipo: o.tipo,
      uid: usuario.uid, nome: usuario.nome, cargo: usuario.cargo || '',
      instante: new Date(),
      para: o.para || [], texto: o.texto || '',
      anexos: o.anexos || [], hashAnterior: o.hashAnterior || '',
      confirmacao: o.confirmacao || 'senha',
      dadosHash: '',
    };
    if (o.extraJSON) t.extraJSON = o.extraJSON;
    if (o.dadosJSON != null) { t.dadosJSON = o.dadosJSON; t.dadosHash = await Sel.sha256(o.dadosJSON); }
    t.hash = await Sel.selar(t);
    return t;
  }

  function paraGravar(t) {
    const { ST } = I();
    return Object.assign({}, t, { instante: firebase.firestore.Timestamp.fromDate(t.instante), em: ST() });
  }

  const resumoAnexo = (a) => ({ id: a.id, nome: a.arquivo, tamanho: a.tamanho, sha256: a.sha256 });

  /** Efeito de cada ação no controle do processo (as regras conferem o mesmo). */
  const EFEITOS = {
    envio: (f) => ({ status: 'enviado', emCaixaDe: [f.contadorUid], naoLidoPor: [f.contadorUid], enviadoEm: I().ST() }),
    cancelamento: () => ({ status: 'rascunho', emCaixaDe: [], naoLidoPor: [] }),
    devolucao: (f) => ({ status: 'devolvido', emCaixaDe: f.gerentes, naoLidoPor: f.gerentes }),
    aceite: (f) => ({ status: 'aceito', emCaixaDe: f.emCaixaDe || [], naoLidoPor: f.gerentes }),
    transmissao: (f, o, u) => ({
      status: 'transmitido', emCaixaDe: [], naoLidoPor: f.gerentes,
      transmissao: Object.assign({ por: u.nome }, o.transmissao),
    }),
    despacho: (f, o, u) => ({
      status: f.status, emCaixaDe: f.emCaixaDe || [],
      naoLidoPor: ehMaster(u) ? f.gerentes : (f.contadorUid ? [f.contadorUid] : []),
    }),
    prazo: (f, o) => ({ status: f.status, emCaixaDe: f.emCaixaDe || [], naoLidoPor: f.naoLidoPor || [], prazoGAF: o.prazoGAF || null, prazoReinf: o.prazoReinf || null }),
  };

  const LOGS = {
    envio: ['fluxo_enviado', (f) => `Encaminhou ao contador o processo ${f.titulo}`],
    cancelamento: ['fluxo_envio_cancelado', (f) => `Cancelou o envio do processo ${f.titulo}`],
    devolucao: ['fluxo_devolvido', (f) => `Devolveu ao GAF o processo ${f.titulo}`],
    aceite: ['fluxo_aceito', (f) => `Conferiu e aceitou o processo ${f.titulo}`],
    transmissao: ['fluxo_transmitido', (f) => `Registrou a transmissão à EFD-Reinf do processo ${f.titulo}`],
    despacho: ['fluxo_despacho', (f) => `Registrou informação adicional no processo ${f.titulo}`],
    prazo: ['fluxo_prazo', (f) => `Ajustou os prazos do processo ${f.titulo}`],
  };

  /**
   * Pratica um trâmite assinado: confirma a senha, calcula o selo e grava, num só lote, a mudança do controle,
   * o trâmite, a vinculação dos anexos e o registro no log. o = { texto, senha, anexos[], transmissao, prazoGAF, prazoReinf }.
   */
  async function tramitar(fluxo, tipo, o) {
    o = o || {};
    const { db, usuario, ST, FV, erro, docDados, novoLog, logDoc } = I();
    if (!acoesDisponiveis(fluxo, usuario).includes(tipo)) throw new Error('Esta ação não está disponível para o seu perfil na situação atual do processo.');
    if (!Sel.disponivel()) throw new Error('Este navegador não oferece a função de hash. Use uma conexão segura (https).');
    if (!o.senha) throw new Error('Informe a sua senha para assinar.');
    if (!o.senhaConfirmada) await N.confirmarSenha(o.senha);

    const ref = db.doc('fluxos/' + fluxo.id);
    let f;
    try { const s = await ref.get({ source: 'server' }); f = docDados(s); } catch (e) { throw erro(e); }
    if (f.seq !== fluxo.seq) throw new Error('O processo foi alterado por outra pessoa enquanto você preenchia. A tela foi atualizada; confira e tente novamente.');
    if (tipo === 'envio' && !f.contadorUid) throw new Error('A UG ainda não tem contador responsável. Peça ao contador que o defina em UGs.');

    const seq = f.seq + 1;
    const anexos = (o.anexos || []).map(resumoAnexo);
    let extraJSON = '';
    if (tipo === 'transmissao') extraJSON = JSON.stringify([o.transmissao.recibo, o.transmissao.data, o.transmissao.eventos]);
    if (tipo === 'prazo') extraJSON = JSON.stringify([o.prazoGAF || null, o.prazoReinf || null]);
    const t = await montarTramite({
      fluxoId: f.id, seq, tipo, texto: String(o.texto || '').trim(), anexos, extraJSON,
      para: tipo === 'envio' ? [{ uid: f.contadorUid, nome: f.contadorNome || '' }] : [],
      hashAnterior: f.ultimoHash, confirmacao: 'senha',
      dadosJSON: tipo === 'envio' ? f.dadosJSON : null,
    });

    const b = db.batch();
    b.update(ref, Object.assign({
      seq, ultimoHash: t.hash, atualizadoEm: ST(), atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome,
      participou: FV().arrayUnion(usuario.uid),
    }, EFEITOS[tipo](f, o, usuario)));
    b.set(ref.collection('tramites').doc('t-' + seq), paraGravar(t));
    (o.anexos || []).forEach((a) => b.update(ref.collection('arquivos').doc(a.id), { tramite: seq }));
    const [logTipo, logTexto] = LOGS[tipo];
    b.set(novoLog(), logDoc(logTipo, logTexto(f), { fluxoId: f.id, ugId: f.ugId }));
    try { await b.commit(); } catch (e) {
      if (['permission-denied', 'aborted', 'failed-precondition'].includes(e.code)) {
        throw new Error('O servidor recusou o trâmite. O processo pode ter sido alterado por outra pessoa ou a situação mudou; a tela foi atualizada, confira e tente novamente.');
      }
      throw erro(e);
    }
    return { seq, hash: t.hash };
  }

  // ---------- Criação, edição e descarte ----------

  async function criarFluxo(ug, competencia, modeloId) {
    const { db, usuario, ST, erro, novoLog, logDoc } = I();
    const modelo = M.MODELOS[modeloId];
    if (!modelo) throw new Error('Modelo de processo desconhecido.');
    if (!M.COMP_RE.test(competencia)) throw new Error('Informe a competência no formato mês/ano.');
    if (!Sel.disponivel()) throw new Error('Este navegador não oferece a função de hash. Use uma conexão segura (https).');
    const id = `${modeloId}_${ug.id}_${competencia}`;
    const ref = db.doc('fluxos/' + id);
    const dados = modelo.dadosIniciais(ug, competencia);
    const prazos = modelo.prazosPadrao(competencia);
    const titulo = modelo.tituloProcesso(ug, competencia);
    const t = await montarTramite({ fluxoId: id, seq: 0, tipo: 'abertura', texto: `Processo aberto: ${titulo}`, hashAnterior: '', confirmacao: 'sessao' });
    const b = db.batch();
    b.set(ref, {
      modelo: modeloId, titulo, ugId: ug.id, ugNome: ug.nome, ugSigla: ug.sigla || '', competencia,
      gerentes: ug.gerentes || [], gerentesNomes: ug.gerentesNomes || [],
      contadorUid: ug.contadorUid || '', contadorNome: ug.contadorNome || '',
      status: 'rascunho', seq: 0, ultimoHash: t.hash,
      emCaixaDe: [], naoLidoPor: [], arquivadoPor: [], participou: [usuario.uid],
      prazoGAF: prazos.gaf, prazoReinf: prazos.reinf,
      dadosJSON: JSON.stringify(dados),
      criadoEm: ST(), criadoPor: usuario.uid, criadoPorNome: usuario.nome,
      atualizadoEm: ST(), atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome,
    });
    b.set(ref.collection('tramites').doc('t-0'), paraGravar(t));
    b.set(novoLog(), logDoc('fluxo_criado', `Abriu o processo ${titulo}`, { fluxoId: id, ugId: ug.id }));
    try { await b.commit(); } catch (e) {
      if (e.code === 'permission-denied' && (await existe(id))) throw new Error('Já existe um processo deste modelo para esta UG e competência.');
      throw erro(e);
    }
    return id;
  }

  async function existe(id) {
    const { db } = I();
    try { return (await db.doc('fluxos/' + id).get({ source: 'server' })).exists; } catch (e) { return false; }
  }

  /** Grava o conteúdo do rascunho (CI e resumo). */
  async function salvarConteudo(fluxo, dados) {
    const { db, usuario, ST, erro } = I();
    try {
      await db.doc('fluxos/' + fluxo.id).update({
        dadosJSON: JSON.stringify(dados), atualizadoEm: ST(), atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome,
      });
    } catch (e) { throw erro(e); }
  }

  /** Descarta um rascunho nunca enviado, com seus anexos. */
  async function descartarRascunho(fluxo, arquivos) {
    const { db, erro, novoLog, logDoc } = I();
    const ref = db.doc('fluxos/' + fluxo.id);
    const b = db.batch();
    (arquivos || []).forEach((a) => {
      for (let i = 0; i < a.partes; i++) b.delete(ref.collection('arquivos').doc(a.id).collection('partes').doc('p' + i));
      b.delete(ref.collection('arquivos').doc(a.id));
    });
    try {
      const v = await ref.collection('vistas').get();
      v.docs.forEach((d) => b.delete(d.ref));
      b.delete(ref.collection('tramites').doc('t-0'));
      b.delete(ref);
      b.set(novoLog(), logDoc('fluxo_descartado', `Descartou o rascunho do processo ${fluxo.titulo}`, { fluxoId: fluxo.id, ugId: fluxo.ugId }));
      await b.commit();
    } catch (e) { throw erro(e); }
  }

  // ---------- Estado pessoal: lido e arquivado ----------

  async function marcarVisto(fluxo) {
    const { db, usuario, ST, FV } = I();
    const ref = db.doc('fluxos/' + fluxo.id);
    const b = db.batch();
    if ((fluxo.naoLidoPor || []).includes(usuario.uid)) b.update(ref, { naoLidoPor: FV().arrayRemove(usuario.uid) });
    b.set(ref.collection('vistas').doc(usuario.uid), { uid: usuario.uid, nome: usuario.nome, em: ST() });
    try { await b.commit(); } catch (e) { /* o registro de visualização não pode impedir a leitura */ }
  }

  async function arquivarParaMim(fluxo, arquivar) {
    const { db, usuario, FV, erro } = I();
    try {
      await db.doc('fluxos/' + fluxo.id).update({ arquivadoPor: arquivar ? FV().arrayUnion(usuario.uid) : FV().arrayRemove(usuario.uid) });
    } catch (e) { throw erro(e); }
  }

  // ---------- Anexos (em partes, no próprio Firestore) ----------

  async function anexar(fluxoId, file) {
    const { db, usuario, ST, erro } = I();
    const prep = await Sel.prepararArquivo(file);
    const ref = db.collection(`fluxos/${fluxoId}/arquivos`).doc();
    const b = db.batch();
    b.set(ref, {
      arquivo: String(file.name).slice(0, 200), tipo: file.type || '', tamanho: file.size,
      partes: prep.partes.length, sha256: prep.sha256, tramite: null,
      uid: usuario.uid, nome: usuario.nome, em: ST(),
    });
    prep.partes.forEach((p, i) => b.set(ref.collection('partes').doc('p' + i), { dados: firebase.firestore.Blob.fromUint8Array(p) }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    return { id: ref.id, arquivo: file.name, tamanho: file.size, sha256: prep.sha256, partes: prep.partes.length, tramite: null };
  }

  async function removerAnexo(fluxoId, a) {
    const { db, erro } = I();
    const ref = db.doc(`fluxos/${fluxoId}/arquivos/${a.id}`);
    const b = db.batch();
    for (let i = 0; i < a.partes; i++) b.delete(ref.collection('partes').doc('p' + i));
    b.delete(ref);
    try { await b.commit(); } catch (e) { throw erro(e); }
  }

  /** Lê as partes do servidor, remonta o arquivo e confere o hash registrado. */
  async function lerAnexo(fluxoId, a) {
    const { db, erro } = I();
    let s;
    try { s = await db.collection(`fluxos/${fluxoId}/arquivos/${a.id}/partes`).get(); } catch (e) { throw erro(e); }
    const porId = Object.fromEntries(s.docs.map((d) => [d.id, d.data().dados.toUint8Array()]));
    const partes = [];
    for (let i = 0; i < a.partes; i++) {
      if (!porId['p' + i]) throw new Error(`Faltam partes do arquivo “${a.arquivo}” no servidor.`);
      partes.push(porId['p' + i]);
    }
    return Sel.montarArquivo(partes, a.sha256, a.tipo);
  }

  const verificarSelos = (tramites) => Sel.verificarCadeia(tramites);

  /** Pasta de cada processo para o usuário (como as pastas padrão do FlowDocs). */
  function pastaDe(f, uid) {
    if ((f.arquivadoPor || []).includes(uid)) return 'arquivados';
    if (f.status === 'rascunho') return 'rascunhos';
    if ((f.emCaixaDe || []).includes(uid)) return 'entrada';
    if ((f.participou || []).includes(uid)) return 'enviados';
    return 'outros';
  }

  /** Prazo que vale para a situação atual: o do GAF até o envio, o da EFD-Reinf depois. */
  function prazoVigente(f) {
    if (f.status === 'transmitido') return null;
    return ['rascunho', 'devolvido'].includes(f.status) ? f.prazoGAF : f.prazoReinf;
  }

  RG.fluxos = {
    STATUS, TIPOS, EVENTOS_REINF,
    acoesDisponiveis, podeEditar, podeAnexar, ehGerente,
    assinarFluxos, assinarFluxo, assinarTramites, assinarArquivos, assinarVistas,
    criarFluxo, existe, salvarConteudo, descartarRascunho, tramitar,
    marcarVisto, arquivarParaMim, anexar, removerAnexo, lerAnexo, verificarSelos,
    pastaDe, prazoVigente,
  };
})(window.RG = window.RG || {});
