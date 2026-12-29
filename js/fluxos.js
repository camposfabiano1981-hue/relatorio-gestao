/*
 * Fluxos de trabalho: dados e operações (modo online). As telas ficam em fluxos-caixas.js, fluxos-processo.js e
 * fluxos-admin.js.
 *
 * Modelo (no estilo do FlowDocs):
 *  - Setores (setores/{id}) têm membros com cargo; o contador os cadastra. São também o diretório de pessoas.
 *  - Assuntos (assuntos/{id}) são os modelos de processo, com roteiro SUGERIDO de etapas (quem recebe e prazo).
 *  - Um processo (fluxos/{ano-número}) tramita por trâmites numerados (tramites/t-N), imutáveis, cada um com o
 *    selo SHA-256 (js/selo.js) encadeado ao anterior. Quem está com o processo (emCaixaDe) o encaminha para
 *    qualquer pessoa ou setor, responde, pausa, arquiva e cancela o último trâmite; quem tem acesso (acesso)
 *    lê e acrescenta informação. A mudança do controle e o registro do trâmite vão no mesmo lote; as regras
 *    (firestore.rules) recusam um sem o outro e conferem quem pode fazer cada ação.
 */
(function (RG) {
  'use strict';
  const N = RG.nuvem;
  const Sel = RG.selo;
  const M = RG.fluxosModelos;
  const A = RG.assinaturas;
  const I = () => N.interno();

  const TIPOS = {
    abertura: 'Processo aberto',
    envio: 'Enviado',
    encaminhamento: 'Encaminhado',
    resposta: 'Respondido',
    informacao: 'Informação adicionada',
    pausa: 'Processo pausado',
    retomada: 'Processo retomado',
    arquivamento: 'Arquivado e finalizado',
    desarquivamento: 'Desarquivado',
    cancelamento: 'Trâmite cancelado',
    interessado: 'Interessado adicionado',
    prazo: 'Prazo alterado',
    recebimento: 'Recebido',
    assinatura: 'Documento assinado',
    carimbo: 'Carimbo',
    pedido: 'Assinatura pedida',
  };

  const ACOES = {
    envio: 'Enviar', encaminhamento: 'Encaminhar', resposta: 'Responder', informacao: 'Adicionar informação',
    pausa: 'Pausar', retomada: 'Retomar', arquivamento: 'Arquivar e finalizar', desarquivamento: 'Desarquivar',
    cancelamento: 'Cancelar trâmite', interessado: 'Adicionar interessado', prazo: 'Alterar prazo',
    editar: 'Editar o conteúdo', descartar: 'Descartar rascunho', excluir: 'Excluir o processo (contador)', anexar: 'Anexar arquivo',
    assinatura: 'Assinar documento', carimbo: 'Carimbar documento', pedido: 'Pedir assinatura',
  };

  const LOGS = {
    envio: 'fluxo_envio', encaminhamento: 'fluxo_encaminhamento', resposta: 'fluxo_resposta', informacao: 'fluxo_informacao',
    pausa: 'fluxo_pausa', retomada: 'fluxo_retomada', arquivamento: 'fluxo_arquivamento', desarquivamento: 'fluxo_desarquivamento',
    cancelamento: 'fluxo_cancelamento', interessado: 'fluxo_interessado', prazo: 'fluxo_prazo', recebimento: 'fluxo_recebimento',
    assinatura: 'fluxo_assinatura', carimbo: 'fluxo_carimbo', pedido: 'fluxo_pedido',
  };

  const uniq = (l) => [...new Set(l)];

  /** Comunicação avulsa (CI ou ofício): não tem número de processo; recebe o número do setor no primeiro envio. */
  const avulsa = (f) => !!f && f.layout === 'comunicacao' && !f.numero;

  /** Tipo do documento da comunicação avulsa (o gravado no envio ou, antes dele, o do rascunho). */
  function tipoDoc(f) {
    if (f.docTipo && M.TIPOS_COM[f.docTipo]) return M.TIPOS_COM[f.docTipo];
    let t = '';
    try { t = JSON.parse(f.dadosJSON || '{}').tipo; } catch (e) { t = ''; }
    return M.TIPOS_COM[t] || M.TIPOS_COM.ci;
  }

  /** Coluna Nº: "15/2026" (processo) ou "CI 001/2026/SIGLA" (comunicação avulsa; "CI (sem nº)" antes do envio). */
  function rotuloNumero(f) {
    if (!f) return '';
    if (avulsa(f)) return `${tipoDoc(f).rotulo} ${M.numeroDoc(f) || '(sem nº)'}`;
    return f.numero ? `${f.numero}/${f.ano}` : '';
  }

  /** Identificação por extenso: "Processo 15/2026" ou "CI nº 001/2026/SIGLA". */
  function identificacao(f) {
    if (!f) return '';
    if (avulsa(f)) return M.numeroDoc(f) ? `${tipoDoc(f).rotulo} nº ${M.numeroDoc(f)}` : `${tipoDoc(f).rotulo} (rascunho; o número é dado no envio)`;
    return `Processo ${rotuloNumero(f)}`;
  }

  /** Nome da ação de um trâmite (na comunicação avulsa, o trâmite 0 é a criação da comunicação). */
  const rotuloTramite = (f, t) => (t.tipo === 'abertura' && avulsa(f) ? 'Comunicação criada' : TIPOS[t.tipo] || t.tipo);

  /** Nome de arquivo seguro a partir da identificação. */
  const nomeArquivo = (f) => (avulsa(f) ? `${tipoDoc(f).id}-${M.numeroDoc(f) || 'rascunho'}` : `processo-${f.ano}-${f.numero}`)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase();

  /** Situação para exibição (a pausa é um estado à parte do processo em tramitação). */
  function situacao(f) {
    if (f.status === 'rascunho') return { id: 'rascunho', rotulo: 'Rascunho' };
    if (f.status === 'arquivado') return { id: 'arquivado', rotulo: 'Arquivado' };
    return f.pausado ? { id: 'pausado', rotulo: 'Pausado' } : { id: 'tramitando', rotulo: 'Em tramitação' };
  }

  // ---------- Setores e diretório de pessoas ----------

  const setoresDoUsuario = (setores, uid) => (setores || []).filter((s) => s.ativo !== false && (s.membrosUids || []).includes(uid));

  /** uid → { uid, nome, cargo, setores[] }, a partir dos setores e, como reforço, das pessoas das UGs. */
  function montarDiretorio(setores, ugs) {
    const dir = new Map();
    const pessoa = (uid, nome) => { if (!dir.has(uid)) dir.set(uid, { uid, nome: nome || '(sem nome)', cargo: '', setores: [] }); return dir.get(uid); };
    (setores || []).forEach((s) => (s.membros || []).forEach((m) => {
      const p = pessoa(m.uid, m.nome);
      if (s.ativo !== false) p.setores.push(s.nome);
      if (!p.cargo) p.cargo = m.cargo || '';
    }));
    (ugs || []).forEach((g) => {
      if (g.contadorUid) pessoa(g.contadorUid, g.contadorNome);
      (g.gerentesNomes || []).forEach((x) => pessoa(x.uid, x.nome));
      if (g.ordenadorUid) { const p = pessoa(g.ordenadorUid, g.ordenadorNome); if (!p.cargo) p.cargo = g.ordenadorCargo || 'Ordenador de despesa'; }
    });
    return dir;
  }

  /** UGs em que o usuário conectado é gerente de GAF (o timbrado da UG é sugerido a ele). */
  function minhasUGs(ugs) {
    const u = RG.nuvem.usuario();
    return (ugs || []).filter((g) => u && (g.gerentes || []).includes(u.uid));
  }

  /** Quem pode receber o processo: setores ativos e pessoas (membros de setores, e contador e gerentes da UG do processo). */
  function destinosPossiveis(setores, ugs, f) {
    const dir = montarDiretorio(setores, f && f.ugId ? (ugs || []).filter((g) => g.id === f.ugId) : []);
    const lista = [];
    (setores || []).filter((s) => s.ativo !== false).forEach((s) => lista.push({
      tipo: 'setor', id: s.id, nome: s.nome, detalhe: `${(s.membrosUids || []).length} pessoa(s)`,
    }));
    dir.forEach((p) => lista.push({ tipo: 'usuario', id: p.uid, nome: p.nome, detalhe: [p.cargo, p.setores.join(', ')].filter(Boolean).join(' · ') }));
    // os ordenadores de despesa de todas as UGs (assinam documentos de qualquer processo)
    (ugs || []).filter((g) => g.ativo !== false && g.ordenadorUid && !dir.has(g.ordenadorUid)).forEach((g) => {
      if (lista.some((x) => x.tipo === 'usuario' && x.id === g.ordenadorUid)) return;
      lista.push({ tipo: 'usuario', id: g.ordenadorUid, nome: g.ordenadorNome || 'Ordenador', detalhe: `Ordenador de despesa – ${g.sigla || g.nome}` });
    });
    return lista;
  }

  async function lerSetores() {
    const { db, docDados, erro } = I();
    try { return (await db.collection('setores').get({ source: 'server' })).docs.map(docDados); } catch (e) { throw erro(e); }
  }

  /** Pessoas (uids) de cada destino, com os membros dos setores expandidos. */
  function expandir(destinos, setores) {
    const porId = Object.fromEntries((setores || []).map((s) => [s.id, s]));
    const comUids = [], comSetores = [], uids = [];
    (destinos || []).forEach((d) => {
      if (d.tipo === 'setor') {
        const s = porId[d.id];
        if (!s || s.ativo === false) throw new Error(`O setor “${d.nome}” não existe mais ou está inativo.`);
        if (!(s.membrosUids || []).length) throw new Error(`O setor “${s.nome}” não tem membros cadastrados.`);
        comSetores.push(d.id);
        uids.push(...s.membrosUids);
      } else { comUids.push(d.id); uids.push(d.id); }
    });
    return { comUids: uniq(comUids), comSetores: uniq(comSetores), uids: uniq(uids) };
  }

  const limpaDestino = (d) => ({ tipo: d.tipo === 'setor' ? 'setor' : 'usuario', id: d.id, nome: String(d.nome || '').slice(0, 120) });

  // ---------- Quem pode fazer o quê (espelha as regras do servidor) ----------

  const TIPOS_ENCAM = ['envio', 'encaminhamento', 'resposta'];

  /** Último trâmite que colocou o processo na caixa de quem o tem (para responder e cancelar). */
  function ultimoEncaminhamento(tramites) {
    for (let i = tramites.length - 1; i >= 0; i--) if (TIPOS_ENCAM.includes(tramites[i].tipo)) return tramites[i];
    return null;
  }

  /**
   * Para cada ação: null se o usuário pode praticá-la agora, ou o motivo de não poder (para o ícone
   * “Por que não vejo uma ação?”). tramites = trâmites do processo, em ordem.
   */
  function avaliar(f, u, tramites) {
    const uid = u.uid, master = u.perfil === 'master';
    const com = (f.emCaixaDe || []).includes(uid);
    const acesso = (f.acesso || []).includes(uid);
    const criador = f.criadoPor === uid;
    const rasc = f.status === 'rascunho', tram = f.status === 'tramitando', arq = f.status === 'arquivado';
    const ult = tramites && tramites.length ? tramites[tramites.length - 1] : null;
    const base = (extra) => (rasc ? 'O processo ainda é um rascunho: use “Enviar”.'
      : arq ? 'O processo está arquivado: desarquive-o primeiro.'
        : f.pausado ? 'O processo está pausado: retome-o primeiro.'
          : extra);
    const semPosse = 'Só quem está com o processo (na caixa pessoal ou na de um setor seu) pode fazer isso.';
    const r = {};
    r.editar = !(rasc || tram) ? 'O processo está arquivado.' : !criador ? 'Só quem abriu o processo edita o conteúdo.'
      : f.pausado ? 'O processo está pausado.' : (rasc || com) ? null : 'Você só edita o conteúdo enquanto o processo está com você.';
    r.envio = !rasc ? 'O processo já foi enviado.' : !criador ? 'Só quem abriu o rascunho pode enviá-lo.' : null;
    r.descartar = !rasc ? 'Só rascunhos podem ser descartados.'
      : f.seq !== 0 ? (f.enviadoEm ? 'O rascunho já foi enviado uma vez e não pode mais ser apagado.' : 'O rascunho já tem documento assinado ou carimbado (registro selado): só o contador pode excluí-lo.')
        : !criador ? 'Só quem abriu o rascunho pode descartá-lo.' : null;
    r.encaminhamento = base(com ? null : semPosse);
    const remetente = ultimoEncaminhamento(tramites || []);
    r.resposta = base(!com ? semPosse : !remetente || remetente.uid === uid ? 'Não há remetente a quem responder: quem abriu o processo ou o recebeu de si mesmo não tem a quem responder.' : null);
    r.informacao = rasc ? 'O processo ainda é um rascunho.' : arq ? 'O processo está arquivado.' : f.pausado ? 'O processo está pausado.' : acesso ? null : 'Você não tem acesso ao processo.';
    r.pausa = rasc ? 'O processo ainda é um rascunho.' : arq ? 'O processo está arquivado.' : f.pausado ? 'O processo já está pausado.' : com ? null : semPosse;
    r.retomada = !tram ? 'O processo não está em tramitação.' : !f.pausado ? 'O processo não está pausado.' : com ? null : semPosse;
    r.arquivamento = base(com ? null : semPosse);
    r.desarquivamento = !arq ? 'O processo não está arquivado.' : (com || (f.arquivamento && f.arquivamento.uid === uid)) ? null : 'Só quem estava com o processo ou quem o arquivou pode desarquivá-lo.';
    r.cancelamento = !tram ? 'O processo não está em tramitação.' : f.pausado ? 'O processo está pausado.'
      : ult && ult.tipo === 'recebimento' ? 'O destinatário já registrou o recebimento: o trâmite não pode mais ser cancelado.'
        : !ult || !TIPOS_ENCAM.includes(ult.tipo) ? 'Só o último trâmite pode ser cancelado, e apenas se for um envio, encaminhamento ou resposta.'
        : ult.uid !== uid ? 'Só quem praticou o último trâmite pode cancelá-lo.' : null;
    r.interessado = base(com ? null : semPosse);
    r.prazo = rasc ? 'O processo ainda é um rascunho.' : arq ? 'O processo está arquivado.' : (com || master) ? null : semPosse;
    r.anexar = rasc ? (criador ? null : 'Só quem abriu o rascunho anexa arquivos.') : tram ? (f.pausado ? 'O processo está pausado.' : acesso ? null : 'Você não tem acesso ao processo.') : 'O processo está arquivado.';
    // assinar e carimbar um documento: no rascunho, quem o abriu; em tramitação, quem tem acesso (não muda quem está com ele)
    r.assinatura = rasc ? (criador ? null : 'Só quem abriu o rascunho assina documentos nele.') : arq ? 'O processo está arquivado.' : f.pausado ? 'O processo está pausado.' : acesso ? null : 'Você não tem acesso ao processo.';
    r.carimbo = r.assinatura ? r.assinatura.replace('assina documentos', 'carimba documentos') : null;
    r.pedido = base(com ? null : semPosse);
    return r;
  }

  const pode = (f, u, tramites, acao) => avaliar(f, u, tramites)[acao] === null;

  // ---------- Recebimento ----------

  const chaveDestino = (d) => `${d.tipo === 'setor' ? 'setor' : 'usuario'}:${d.id}`;

  /**
   * Recebimento do último envio, encaminhamento ou resposta: { enc, recebidos[{destino, t}], pendentes[destino] },
   * ou null se não há o que receber (processo fora de tramitação ou último encaminhamento cancelado).
   * Cada destinatário (pessoa ou setor) registra o recebimento uma vez; o setor, por qualquer um de seus membros.
   */
  function situacaoRecebimento(f, tramites) {
    if (!f || f.status !== 'tramitando') return null;
    const l = tramites || [];
    let i = l.length - 1;
    while (i >= 0 && !TIPOS_ENCAM.includes(l[i].tipo)) i--;
    if (i < 0) return null;
    const enc = l[i];
    const depois = l.slice(i + 1);
    if (depois.some((t) => t.tipo === 'cancelamento')) return null;
    const recebidos = [];
    depois.filter((t) => t.tipo === 'recebimento').forEach((t) => {
      let ex = {};
      try { ex = JSON.parse(t.extraJSON || '{}'); } catch (e) { ex = {}; }
      if (ex.recebe) recebidos.push({ destino: ex.recebe, t });
    });
    const feitos = new Set(recebidos.map((r) => chaveDestino(r.destino)));
    // quem enviou para si mesmo não registra recebimento
    const pendentes = (enc.para || []).filter((d) => !feitos.has(chaveDestino(d)) && !(d.tipo !== 'setor' && d.id === enc.uid));
    return { enc, recebidos, pendentes };
  }

  /** Recebimentos que o usuário registra ao abrir o processo: os destinos dele (ele mesmo ou um setor seu) ainda pendentes. */
  function recebimentosPendentes(f, tramites, setores, uid) {
    const s = situacaoRecebimento(f, tramites);
    if (!s || s.enc.uid === uid) return [];
    const meus = setoresDoUsuario(setores, uid).map((x) => x.id);
    return s.pendentes
      .filter((d) => (d.tipo === 'setor' ? meus.includes(d.id) && (f.comSetores || []).includes(d.id) : d.id === uid && (f.comUids || []).includes(uid)))
      .map((d) => ({ destino: limpaDestino(d), encSeq: s.enc.seq }));
  }

  // ---------- Pastas (caixa pessoal e caixa de cada setor) ----------

  /** Pasta do processo na caixa pessoal: entrada, enviados, rascunhos, arquivados (ou null se não aparece nela). */
  function pastaPessoal(f, uid) {
    if (!(f.acesso || []).includes(uid)) return null;
    if ((f.arquivadoPor || []).includes(uid)) return 'arquivados';
    if (f.status === 'rascunho') return f.criadoPor === uid ? 'rascunhos' : null;
    if (f.status === 'arquivado') return 'arquivados';
    // Endereçado à pessoa (ou em cópia, ou interessado): vai para a caixa de entrada pessoal.
    if ((f.comUids || []).includes(uid) || (f.copiaPara || []).includes(uid) || (f.interessados || []).includes(uid)) return 'entrada';
    // Chegou só pela caixa de um setor do usuário: aparece na caixa do setor, não na pessoal (salvo se ele já agiu).
    if ((f.emCaixaDe || []).includes(uid)) return (f.participou || []).includes(uid) ? 'enviados' : null;
    return 'enviados';
  }

  /** Pasta do processo na caixa de um setor (ou null se o setor nunca teve o processo). */
  function pastaSetor(f, sid) {
    if (f.status === 'rascunho') return null;
    const teve = (f.comSetores || []).includes(sid) || (f.participouSetores || []).includes(sid);
    if (!teve) return null;
    if (f.status === 'arquivado' || (f.arquivadoSetores || []).includes(sid)) return 'arquivados';
    if ((f.comSetores || []).includes(sid)) return 'entrada';
    return 'enviados';
  }

  /** Prazo vigente do processo, em ISO, enquanto ele tramita ou aguarda envio. */
  const prazoVigente = (f) => (f.status === 'arquivado' ? null : f.prazo || null);

  // ---------- Roteiro sugerido ----------

  function resolverDestino(d, f, ctx) {
    if (!d) return [];
    const dir = montarDiretorio(ctx.setores, ctx.ugs);
    const nome = (uid, padrao) => (dir.get(uid) ? dir.get(uid).nome : padrao || uid);
    const ug = (ctx.ugs || []).find((g) => g.id === f.ugId);
    switch (d.tipo) {
      case 'usuario': return d.id ? [{ tipo: 'usuario', id: d.id, nome: nome(d.id, d.nome) }] : [];
      case 'setor': {
        const s = (ctx.setores || []).find((x) => x.id === d.id && x.ativo !== false);
        return s ? [{ tipo: 'setor', id: s.id, nome: s.nome }] : [];
      }
      case 'ug_contador': return ug && ug.contadorUid ? [{ tipo: 'usuario', id: ug.contadorUid, nome: ug.contadorNome || nome(ug.contadorUid) }] : [];
      case 'ug_gerentes': return ug ? (ug.gerentesNomes || []).map((x) => ({ tipo: 'usuario', id: x.uid, nome: x.nome })) : [];
      case 'ug_ordenador': return ug && ug.ordenadorUid ? [{ tipo: 'usuario', id: ug.ordenadorUid, nome: ug.ordenadorNome || nome(ug.ordenadorUid) }] : [];
      case 'solicitante': return f.criadoPor ? [{ tipo: 'usuario', id: f.criadoPor, nome: f.criadoPorNome || nome(f.criadoPor) }] : [];
      case 'anterior': {
        const t = ultimoEncaminhamento(ctx.tramites || []);
        return t ? [{ tipo: 'usuario', id: t.uid, nome: t.nome }] : [];
      }
      default: return [];
    }
  }

  /**
   * Próxima etapa sugerida pelo roteiro do assunto (apenas sugestão: quem encaminha escolhe livremente).
   * ctx = { setores, ugs, tramites }; pular = ignora a etapa seguinte.
   */
  function sugerirProximo(assunto, f, ctx, pular) {
    const roteiro = (assunto && assunto.roteiro) || [];
    const idx = (f.etapa || 0) + (pular ? 1 : 0);
    const passo = roteiro[idx];
    const novaEtapa = (f.etapa || 0) + 1 + (pular ? 1 : 0);
    if (!passo) return { sem: true, novaEtapa, idx, restantes: 0 };
    return {
      sem: false, passo, idx, novaEtapa, restantes: roteiro.length - idx - 1,
      destinos: resolverDestino(passo.destino, f, ctx),
      prazo: M.calcularPrazo(passo.prazo, { competencia: f.competencia }),
      arquivar: !!passo.arquivar, descricao: passo.descricao || '',
      assinar: !!passo.assinar, papel: passo.papel || '',
    };
  }

  /** Destinos de uma resposta: o autor do último encaminhamento (e, em “responder todos”, quem mais o recebeu). */
  function destinosDaResposta(f, tramites, uid, todos) {
    const t = ultimoEncaminhamento(tramites);
    if (!t) return [];
    const l = [{ tipo: 'usuario', id: t.uid, nome: t.nome }];
    if (todos) (t.para || []).concat(t.copia || []).forEach((d) => l.push(limpaDestino(d)));
    const vistos = new Set();
    return l.filter((d) => { const k = d.tipo + ':' + d.id; if (vistos.has(k) || (d.tipo === 'usuario' && d.id === uid)) return false; vistos.add(k); return true; });
  }

  /** Nomes de quem está com o processo (para as listas, que só têm o controle). */
  function nomesCom(f, setores, ugs) {
    const dir = montarDiretorio(setores, ugs);
    const nomeSetor = (id) => { const s = (setores || []).find((x) => x.id === id); return s ? s.nome : 'setor'; };
    const dosSetores = (f.comSetores || []).map(nomeSetor);
    const pessoas = (f.comUids || []).map((u) => (dir.get(u) ? dir.get(u).nome : 'usuário'));
    return dosSetores.concat(pessoas);
  }

  // ---------- Assinaturas em tempo real ----------

  function assinarFluxos(cb, falha) {
    const { db, usuario, docDados } = I();
    const col = db.collection('fluxos');
    const q = usuario.perfil === 'master' ? col : col.where('acesso', 'array-contains', usuario.uid);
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

  function assinarColecao(nome, cb, falha) {
    const { db, docDados } = I();
    return db.collection(nome).onSnapshot((s) => cb(s.docs.map(docDados)), (e) => falha && falha(N.mensagem(e)));
  }

  const assinarSetores = (cb, falha) => assinarColecao('setores', cb, falha);
  const assinarAssuntos = (cb, falha) => assinarColecao('assuntos', (l) => cb(l.map(M.normalizarAssunto)), falha);

  // ---------- Trâmites selados ----------

  /** Monta o trâmite com o selo calculado (o autor e a hora do servidor são carimbados na gravação). */
  async function montarTramite(o) {
    const { usuario } = I();
    const t = {
      fluxoId: o.fluxoId, seq: o.seq, tipo: o.tipo,
      uid: usuario.uid, nome: usuario.nome, cargo: o.cargo || '', deSetor: o.deSetor || '',
      instante: new Date(),
      para: (o.para || []).map(limpaDestino), copia: (o.copia || []).map(limpaDestino), texto: o.texto || '',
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

  /** Campos do controle que mudam quando o processo passa a estar com outras pessoas. */
  function efeitoDestino(uid, para, copia, setores, prazo, extras) {
    const { FV } = I();
    if (!(para || []).length) throw new Error('Escolha pelo menos um destinatário.');
    const p = expandir(para, setores), c = expandir(copia, setores);
    const emCaixaDe = p.uids;
    const copiaPara = c.uids.filter((x) => !emCaixaDe.includes(x));
    if (emCaixaDe.length > 120) throw new Error('Há pessoas demais entre os destinatários (máximo de 120, contando os membros dos setores).');
    if (p.comUids.length > 30 || p.comSetores.length > 10 || para.length > 30) throw new Error('Há destinatários demais: use até 30 itens, sendo no máximo 10 setores.');
    if (copiaPara.length > 60) throw new Error('Há pessoas demais em cópia (máximo de 60).');
    return {
      emCaixaDe, comUids: p.comUids, comSetores: p.comSetores, copiaPara,
      acesso: FV().arrayUnion(...emCaixaDe, ...copiaPara, uid, ...(extras || [])),
      naoLidoPor: emCaixaDe.concat(copiaPara).filter((x) => x !== uid),
      prazo: prazo || null,
    };
  }

  const semEu = (lista, uid) => (lista || []).filter((x) => x !== uid);

  /**
   * Última movimentação que conta para as pastas das caixas (js/fluxos-pastas.js): a chegada (encaminhamento ou
   * resposta) refaz a triagem; a informação de alguém de fora da caixa devolve o processo à Caixa de Entrada.
   */
  const mov = (c, tipo) => ({ seq: c.f.seq + 1, uid: c.u.uid, tipo });

  /**
   * Efeito de cada ação no controle do processo (as regras conferem o mesmo). c = { f, u, o, setores, alvo, ST, FV }.
   * Devolve { campos, para, copia, extra (objeto), dadosJSON, resumo (texto do log) }.
   */
  /** Pedidos de assinatura (até 10 documentos e 8 assinantes em cada), no formato gravado no trâmite. */
  function normalizarPedidos(pedidos) {
    return (pedidos || []).filter((p) => p && p.arquivo && (p.assinantes || []).length).slice(0, 10).map((p) => ({
      arquivo: String(p.arquivo), nome: String(p.nome || '').slice(0, 80), ordem: p.ordem === 'seq' ? 'seq' : 'livre',
      assinantes: uniqPor(p.assinantes, (x) => x.uid).slice(0, 8).map((x) => ({ uid: x.uid, nome: String(x.nome || '').slice(0, 80), papel: String(x.papel || '').slice(0, 60) })),
    }));
  }
  const uniqPor = (l, k) => { const v = new Set(); return (l || []).filter((x) => { const c = k(x); if (!c || v.has(c)) return false; v.add(c); return true; }); };
  const assinantesDe = (ped) => uniq([].concat(...ped.map((p) => p.assinantes.map((x) => x.uid))));

  /**
   * Envio, encaminhamento e resposta: quem recebe, e os pedidos de assinatura que seguem junto (os assinantes ganham
   * acesso ao processo; "assinar" passa a listar quem pode assinar agora).
   */
  function efeitoEncaminhar(c, tipo, campos, extra) {
    const ped = normalizarPedidos(c.o.pedidos);
    const sign = assinantesDe(ped);
    const dest = efeitoDestino(c.u.uid, c.o.para, c.o.copia, c.setores, c.o.prazo, sign);
    const r = { campos: Object.assign(campos, dest), para: c.o.para, copia: c.o.copia, extra };
    if (ped.length) {
      r.extra = Object.assign({}, extra, { pedidos: ped });
      const ac = uniq((tipo === 'envio' ? [c.u.uid] : c.f.acesso || []).concat(expandir(c.o.para, c.setores).uids, expandir(c.o.copia, c.setores).uids, [c.u.uid], sign));
      r.campos.assinar = A.listaAssinar((c.tramites || []).concat([{ seq: c.f.seq + 1, tipo, uid: c.u.uid, extraJSON: JSON.stringify({ pedidos: ped }) }]), ac);
    }
    return r;
  }

  const EFEITOS = {
    envio: (c) => {
      const nova = c.o.etapa || 1;
      return Object.assign(efeitoEncaminhar(c, 'envio', { status: 'tramitando', enviadoEm: c.ST(), etapa: nova }, { de: c.f.etapa || 0, para: nova, prazoAnterior: c.f.prazo || null }), {
        dadosJSON: c.f.dadosJSON, resumo: `Enviou o processo ${c.titulo}`,
      });
    },
    encaminhamento: (c) => {
      const nova = c.o.etapa != null ? c.o.etapa : (c.f.etapa || 0) + 1;
      return Object.assign(efeitoEncaminhar(c, 'encaminhamento', { etapa: nova, mov: mov(c, 'chegada') }, Object.assign({}, c.o.extra || {}, { de: c.f.etapa || 0, para: nova, prazoAnterior: c.f.prazo || null })), {
        dadosJSON: c.o.dadosJSON != null ? c.o.dadosJSON : null, resumo: `Encaminhou o processo ${c.titulo}`,
      });
    },
    resposta: (c) => {
      const nova = c.o.etapa != null ? c.o.etapa : Math.max(0, (c.f.etapa || 0) - 1);
      return Object.assign(efeitoEncaminhar(c, 'resposta', { etapa: nova, mov: mov(c, 'chegada') }, Object.assign({}, c.o.extra || {}, { de: c.f.etapa || 0, para: nova, prazoAnterior: c.f.prazo || null })), {
        dadosJSON: c.o.dadosJSON != null ? c.o.dadosJSON : null, resumo: `Respondeu o processo ${c.titulo}`,
      });
    },
    informacao: (c) => ({
      // avisa quem está com o processo e quem o abriu
      campos: { naoLidoPor: semEu(uniq((c.f.emCaixaDe || []).concat(c.f.criadoPor || [])), c.u.uid).filter((x) => (c.f.acesso || []).includes(x)), mov: mov(c, 'info') },
      para: [], copia: [], extra: c.o.extra || null,
      resumo: `Acrescentou informação ao processo ${c.titulo}`,
    }),
    pausa: (c) => ({ campos: { pausado: true, naoLidoPor: semEu(c.f.naoLidoPor, c.u.uid) }, para: [], copia: [], resumo: `Pausou o processo ${c.titulo}` }),
    retomada: (c) => ({ campos: { pausado: false, naoLidoPor: semEu(c.f.naoLidoPor, c.u.uid) }, para: [], copia: [], resumo: `Retomou o processo ${c.titulo}` }),
    arquivamento: (c) => ({
      campos: {
        status: 'arquivado', naoLidoPor: semEu(c.f.naoLidoPor, c.u.uid),
        arquivamento: { motivo: String(c.o.texto || '').trim().slice(0, 200), uid: c.u.uid, nome: c.u.nome, em: c.ST() },
      },
      para: [], copia: [], extra: c.o.extra || null, resumo: `Arquivou e finalizou o processo ${c.titulo}`,
    }),
    desarquivamento: (c) => ({
      campos: { status: 'tramitando', arquivamento: null, naoLidoPor: semEu(c.f.naoLidoPor, c.u.uid) },
      para: [], copia: [], resumo: `Desarquivou o processo ${c.titulo}`,
    }),
    cancelamento: (c) => {
      let ex = {};
      try { ex = JSON.parse(c.alvo.extraJSON || '{}'); } catch (e) { ex = {}; }
      const campos = {
        status: c.alvo.tipo === 'envio' ? 'rascunho' : 'tramitando',
        etapa: Number.isInteger(ex.de) ? ex.de : 0, prazo: ex.prazoAnterior || null,
        emCaixaDe: [c.u.uid], comUids: [c.u.uid], comSetores: [], copiaPara: [], naoLidoPor: [],
      };
      if (c.alvo.tipo === 'envio') campos.acesso = [c.u.uid]; // quem recebeu um primeiro envio cancelado perde o acesso
      // os pedidos de assinatura do trâmite cancelado deixam de valer
      if (c.tramites) campos.assinar = A.listaAssinar(c.tramites.concat([{ seq: c.f.seq + 1, tipo: 'cancelamento', uid: c.u.uid, extraJSON: `[${c.f.seq}]` }]), campos.acesso || c.f.acesso);
      return { campos, para: [], copia: [], extraJSON: `[${c.f.seq}]`, resumo: `Cancelou o último trâmite do processo ${c.titulo}` };
    },
    interessado: (c) => {
      const { FV } = c;
      const alvo = expandir(c.o.para, c.setores);
      if (!alvo.uids.length) throw new Error('Escolha quem será adicionado como interessado.');
      return {
        campos: {
          interessados: FV().arrayUnion(...alvo.uids), acesso: FV().arrayUnion(...alvo.uids),
          naoLidoPor: semEu(uniq((c.f.naoLidoPor || []).concat(alvo.uids)), c.u.uid),
        },
        para: c.o.para, copia: [], resumo: `Adicionou interessados ao processo ${c.titulo}`,
      };
    },
    prazo: (c) => ({
      campos: { prazo: c.o.prazo || null, naoLidoPor: semEu(c.f.naoLidoPor, c.u.uid) },
      para: [], copia: [], extra: { de: c.f.prazo || null, para: c.o.prazo || null },
      resumo: `Alterou o prazo do processo ${c.titulo}`,
    }),
    // Assinatura com a senha num documento do processo: não muda quem está com ele. Quem pediu a assinatura é avisado
    // (não lido) quando o pedido fica completo.
    assinatura: (c) => {
      const x = c.o.assina, a = x.arquivo;
      // com certificado digital, o código já está impresso no carimbo do PDF assinado
      const codigo = x.codigo && A.codigoValido(x.codigo) ? A.limparCodigo(x.codigo) : A.novoCodigo();
      const extra = { assina: { arquivo: a.id, nome: String(a.arquivo || '').slice(0, 120), sha256: a.sha256, papel: String(x.papel || '').trim().slice(0, 60), pos: x.pos, codigo } };
      // assinatura com certificado digital ICP-Brasil (Assinador SERPRO): a versão assinada é um anexo selado neste trâmite
      const icp = x.icp ? {
        versao: String(x.icp.versao || '').slice(0, 40), campo: String(x.icp.campo || '').slice(0, 40),
        titular: String(x.icp.titular || '').slice(0, 120), emissor: String(x.icp.emissor || '').slice(0, 120),
        alg: String(x.icp.alg || '').slice(0, 12), sha256: String(x.icp.sha256 || ''), tamanho: Number(x.icp.tamanho) || 0,
      } : null;
      if (icp) extra.assina.icp = icp;
      // o carimbo de assinatura da pessoa (nome, cargo, registro…) vai junto e entra no selo
      if (x.carimbo) extra.assina.carimbo = A.carimboParaGravar(x.carimbo);
      // as demais folhas em que a mesma assinatura vai (as reservadas na montagem do balancete)
      if (Array.isArray(x.mais) && x.mais.length) extra.assina.mais = A.compactarMais(x.mais);
      const depois = (c.tramites || []).concat([{ seq: c.f.seq + 1, tipo: 'assinatura', uid: c.u.uid, nome: c.u.nome, extraJSON: JSON.stringify(extra) }]);
      const antes = A.pedidos(c.tramites || []), agora = A.pedidos(depois);
      const avisar = agora.filter((p, i) => p.concluido && antes[i] && !antes[i].concluido).map((p) => p.por);
      return {
        campos: { assinar: A.listaAssinar(depois, c.f.acesso), naoLidoPor: semEu(uniq((c.f.naoLidoPor || []).concat(avisar)).filter((u) => (c.f.acesso || []).includes(u)), c.u.uid) },
        para: [], copia: [], extra,
        conferencia: { codigo, tipo: 'assinatura', sha256: a.sha256, documento: extra.assina.nome, papel: extra.assina.papel,
          assinantes: assinantesDaConferencia(a, c.u.uid, codigo),
          icp: icp ? { sha256: icp.sha256, tamanho: icp.tamanho, titular: icp.titular, emissor: icp.emissor } : null },
        resumo: `Assinou ${icp ? 'com certificado digital ' : ''}o documento ${extra.assina.nome} do processo ${c.titulo}`,
      };
    },
    // Carimbo (modelo já resolvido) ou retirada de um carimbo (extra.remove = trâmite do carimbo)
    carimbo: (c) => {
      const x = c.o.carimbo;
      if (x.remove != null) {
        return { campos: { naoLidoPor: semEu(c.f.naoLidoPor, c.u.uid) }, para: [], copia: [], extra: { remove: x.remove }, resumo: `Retirou o carimbo do trâmite ${x.remove} do processo ${c.titulo}` };
      }
      const a = x.arquivo;
      const codigo = A.novoCodigo();
      const extra = { carimbo: {
        arquivo: a.id, nome: String(a.arquivo || '').slice(0, 120), sha256: a.sha256, modelo: String(x.modelo || '').slice(0, 60),
        titulo: String(x.titulo || '').slice(0, 60), linhas: (x.linhas || []).map((l) => String(l).slice(0, 120)).slice(0, 8),
        cor: /^#[0-9a-fA-F]{6}$/.test(x.cor || '') ? x.cor : '#1F3864', borda: x.borda !== false, qr: !!x.qr, pos: x.pos, codigo,
      } };
      return {
        campos: { naoLidoPor: semEu(c.f.naoLidoPor, c.u.uid) }, para: [], copia: [], extra,
        conferencia: { codigo, tipo: 'carimbo', sha256: a.sha256, documento: extra.carimbo.nome, papel: extra.carimbo.titulo },
        resumo: `Carimbou (${extra.carimbo.titulo}) o documento ${extra.carimbo.nome} do processo ${c.titulo}`,
      };
    },
    // Pedido de assinatura avulso, por quem está com o processo: os assinantes ganham acesso e o aviso de não lido.
    pedido: (c) => {
      const ped = normalizarPedidos(c.o.pedidos);
      if (!ped.length) throw new Error('Escolha o documento e quem deve assiná-lo.');
      const sign = assinantesDe(ped);
      const ac = uniq((c.f.acesso || []).concat(sign));
      if (ac.length > 300) throw new Error('Há pessoas demais com acesso ao processo.');
      const nomes = new Map([].concat(...ped.map((p) => p.assinantes.map((s) => [s.uid, s.nome]))));
      return {
        campos: {
          acesso: c.FV().arrayUnion(...sign), naoLidoPor: semEu(uniq((c.f.naoLidoPor || []).concat(sign)), c.u.uid),
          assinar: A.listaAssinar((c.tramites || []).concat([{ seq: c.f.seq + 1, tipo: 'pedido', uid: c.u.uid, extraJSON: JSON.stringify({ pedidos: ped }) }]), ac),
        },
        para: sign.slice(0, 30).map((u) => ({ tipo: 'usuario', id: u, nome: nomes.get(u) || '' })), copia: [], extra: { pedidos: ped },
        resumo: `Pediu assinatura em documento(s) do processo ${c.titulo}`,
      };
    },
    // não muda quem está com o processo: só registra, na sequência dos trâmites, que o destinatário o recebeu
    recebimento: (c) => ({
      campos: {}, para: [], copia: [],
      extra: { recebe: limpaDestino(c.o.recebe), de: c.o.encSeq },
      resumo: `Registrou o recebimento ${avulsa(c.f) ? 'da comunicação' : 'do processo'} ${c.titulo}`,
    }),
  };

  /**
   * Pratica um trâmite assinado: confirma a senha, calcula o selo e grava, num só lote, a mudança do controle,
   * o trâmite, a vinculação dos anexos e o registro no log.
   * o = { texto, senha | senhaConfirmada, anexos[], para[], copia[], etapa, prazo, deSetor, setores, extra, dadosJSON }
   */
  async function tramitar(fluxo, tipo, o) {
    o = o || {};
    const { db, usuario, ST, FV, erro, docDados, novoLog, logDoc } = I();
    if (!EFEITOS[tipo]) throw new Error('Ação desconhecida.');
    if (!Sel.disponivel()) throw new Error('Este navegador não oferece a função de hash. Use uma conexão segura (https).');
    // o recebimento é registrado ao abrir o processo, com o login da sessão (sem pedir a senha)
    const recebe = tipo === 'recebimento';
    if (!o.senhaConfirmada && !recebe) {
      if (!o.senha) throw new Error('Informe a sua senha para assinar.');
      await N.confirmarSenha(o.senha);
    }

    const ref = db.doc('fluxos/' + fluxo.id);
    let f;
    try { f = docDados(await ref.get({ source: 'server' })); } catch (e) { throw erro(e); }
    if (f.seq !== fluxo.seq) throw new Error('O processo foi alterado por outra pessoa enquanto você preenchia. A tela foi atualizada; confira e tente novamente.');

    let alvo = null;
    if (tipo === 'cancelamento') {
      try { alvo = docDados(await ref.collection('tramites').doc('t-' + f.seq).get({ source: 'server' })); } catch (e) { throw erro(e); }
      if (alvo.tipo === 'recebimento') throw new Error('O destinatário já registrou o recebimento: o trâmite não pode mais ser cancelado.');
      if (!TIPOS_ENCAM.includes(alvo.tipo) || alvo.uid !== usuario.uid) throw new Error('Só o autor do último encaminhamento pode cancelá-lo.');
    }
    // Mesma conferência que as regras fazem no servidor (a tela já a fez; aqui é a garantia antes de gravar).
    const bloqueio = tipo === 'resposta'
      ? avaliar(f, usuario, [{ tipo: 'encaminhamento', uid: '-' }]).resposta
      : avaliar(f, usuario, alvo ? [alvo] : [])[tipo];
    if (bloqueio) throw new Error(bloqueio);
    const d = o.recebe;
    if (recebe && (f.status !== 'tramitando' || !d || !(d.tipo === 'setor'
      ? (f.comSetores || []).includes(d.id) && o.deSetor === d.id
      : d.id === usuario.uid && (f.comUids || []).includes(usuario.uid)))) throw new Error('Não há recebimento a registrar.');

    const usaSetores = (o.para || []).concat(o.copia || []).some((d) => d.tipo === 'setor') || tipo === 'interessado';
    const setores = o.setores || (usaSetores || o.deSetor ? await lerSetores() : []);
    const meuSetor = o.deSetor && setoresDoUsuario(setores, usuario.uid).find((s) => s.id === o.deSetor);
    const cargo = meuSetor ? ((meuSetor.membros || []).find((m) => m.uid === usuario.uid) || {}).cargo || '' : String(o.cargo || '').slice(0, 120);
    if (recebe && d.tipo === 'setor' && !meuSetor) throw new Error('Você não é membro do setor destinatário.');

    // Comunicação avulsa: o primeiro envio dá o número, na sequência do setor em nome do qual ela é enviada.
    const numerar = tipo === 'envio' && avulsa(f) && !f.docNumero;
    const tipoD = numerar ? tipoDoc(f).id : '';
    if (numerar) {
      if (!M.TIPOS_AVULSA.includes(tipoD)) throw new Error('Escolha CI ou ofício. O despacho é feito dentro de um processo.');
      if (!meuSetor) throw new Error('Escolha o setor em nome do qual a comunicação é enviada: o número segue a sequência do setor.');
    }

    // assinaturas pedidas: a situação de cada pedido vem dos trâmites selados (lidos do servidor)
    const precisaTramites = ['assinatura', 'pedido'].includes(tipo) || (TIPOS_ENCAM.includes(tipo) && (o.pedidos || []).length)
      || (tipo === 'cancelamento' && ((f.assinar || []).length || /"pedidos"/.test(alvo.extraJSON || '')));
    let tramites = null;
    if (precisaTramites) {
      try { tramites = (await ref.collection('tramites').orderBy('seq').get({ source: 'server' })).docs.map(docDados); } catch (e) { throw erro(e); }
    }
    if (tipo === 'assinatura' && A.assinou(tramites, o.assina.arquivo.id, usuario.uid)) throw new Error('Você já assinou este documento.');

    const c = { f, u: usuario, o, setores, alvo, ST, FV, titulo: f.titulo, tramites };
    const ef = EFEITOS[tipo](c);
    const seq = f.seq + 1;
    const anexos = (o.anexos || []).map(resumoAnexo);

    /** Grava, no lote ou na transação w, o controle, o trâmite selado, os anexos e o log. doc = número da comunicação. */
    async function escrever(w, doc) {
      const extraObj = doc ? Object.assign({}, ef.extra || {}, { documento: { tipo: doc.tipo, numero: doc.numero, texto: doc.texto, ano: doc.ano, setor: doc.setor, sigla: doc.sigla } }) : ef.extra;
      const extraJSON = ef.extraJSON || (extraObj ? JSON.stringify(extraObj) : '');
      if (extraJSON.length > 4000) throw new Error('Os dados do trâmite ficaram longos demais (despacho com campos muito extensos ou pedidos de assinatura demais). Encurte o texto ou divida os pedidos.');
      const t = await montarTramite({
        fluxoId: f.id, seq, tipo, texto: String(o.texto || '').trim(), anexos, extraJSON, cargo,
        deSetor: meuSetor ? meuSetor.id : '', para: ef.para || [], copia: ef.copia || [],
        hashAnterior: f.ultimoHash, confirmacao: recebe ? 'sessao' : 'senha', dadosJSON: ef.dadosJSON != null ? ef.dadosJSON : null,
      });
      const campos = Object.assign({
        seq, ultimoHash: t.hash, atualizadoEm: ST(), atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome,
        // quem age já leu o processo (no recebimento, só o próprio sai da lista, sem mexer na dos outros)
        naoLidoPor: recebe ? FV().arrayRemove(usuario.uid) : semEu(f.naoLidoPor, usuario.uid),
      }, ef.campos);
      // receber, assinar e carimbar não é tramitar: o processo não passa para “Itens enviados” de quem só fez isso
      const marca = recebe || tipo === 'assinatura' || tipo === 'carimbo';
      if (!marca) campos.participou = FV().arrayUnion(usuario.uid);
      if (meuSetor && !marca) campos.participouSetores = FV().arrayUnion(meuSetor.id);
      if (doc) Object.assign(campos, { docNumero: doc.numero, docTexto: doc.texto, docAno: doc.ano, docTipo: doc.tipo, docSetor: doc.setor, docSigla: doc.sigla, docChave: doc.chave });
      w.update(ref, campos);
      w.set(ref.collection('tramites').doc('t-' + seq), paraGravar(t));
      (o.anexos || []).forEach((a) => w.update(ref.collection('arquivos').doc(a.id), { tramite: seq }));
      const resumo = doc ? `${ef.resumo} (${M.TIPOS_COM[doc.tipo].rotulo} nº ${doc.texto})` : ef.resumo;
      w.set(novoLog(), logDoc(LOGS[tipo], resumo, { fluxoId: f.id, ugId: f.ugId || '' }));
      // conferência pública da assinatura ou do carimbo (QR code e código no documento), no mesmo lote do trâmite
      if (ef.conferencia) {
        const k = ef.conferencia;
        w.set(db.doc('conferencias/' + k.codigo), {
          codigo: k.codigo, tipo: k.tipo, uid: usuario.uid, nome: usuario.nome, fluxoId: f.id, seq, selo: t.hash, sha256: k.sha256,
          documento: String(k.documento || '').slice(0, 200), processo: String(o.identificacao || identificacao(f)).slice(0, 120), cargo: String(cargo || '').slice(0, 120),
          papel: String(k.papel || '').slice(0, 80), entidade: String(f.ugNome || '').slice(0, 200), em: ST(),
          ...(k.icp ? { icp: k.icp } : {}),
          // balancete montado: quem mais assina o documento (a página de conferência mostra a situação de cada um)
          ...(k.assinantes && k.assinantes.length ? { assinantes: k.assinantes } : {}),
        });
      }
      return t;
    }

    const CONFLITO = 'O processo foi alterado por outra pessoa enquanto você preenchia. A tela foi atualizada; confira e tente novamente.';
    let t, numeroDado = null;
    try {
      if (numerar) {
        const ano = new Date().getFullYear();
        const chave = `${meuSetor.id}_${tipoD}_${ano}`;
        const sigla = String(meuSetor.abrev || '').trim().slice(0, 30);
        // O número é escrito por quem envia, do jeito que o setor numera (o sistema sugere o seguinte ao último). Só não
        // pode repetir o número de ordem no setor, no tipo e no ano: cada número usado ganha comNum/{chave}/usados/{n},
        // criado na mesma transação; o contador comNum/{chave} guarda o maior número e o último texto (para a sugestão).
        await db.runTransaction(async (tx) => {
          const cref = db.doc('comNum/' + chave);
          const cs = await tx.get(cref);
          const atual = docDados(await tx.get(ref));
          if (!atual || atual.seq !== f.seq || atual.docNumero) throw new Error(CONFLITO);
          const ultimo = (cs.exists && cs.data().ultimo) || 0;
          const texto = M.limparNumeroDoc(o.numeroTexto) || M.sugerirNumeroDoc(ultimo, cs.exists ? cs.data().texto : '', ano, sigla);
          const numero = M.numeroDaSequencia(texto, ano);
          if (!numero) throw new Error('O número da comunicação precisa ter algarismos (por exemplo, 045/' + ano + (sigla ? '/' + sigla : '') + ').');
          const uref = db.doc(`comNum/${chave}/usados/${numero}`);
          const us = await tx.get(uref);
          // o maior número já dado também conta como usado (os números dados antes de 17/12/2026 não têm "usados")
          if (us.exists || numero === ultimo) {
            const ja = us.exists ? us.data().texto : '';
            throw new Error(`O número ${numero} já foi usado pelo setor ${meuSetor.nome} em ${ano}${ja ? ` (${M.TIPOS_COM[tipoD].rotulo} nº ${ja})` : ''}. Escolha outro número.`);
          }
          t = await escrever(tx, { tipo: tipoD, numero, texto, ano, setor: meuSetor.id, sigla, chave });
          numeroDado = texto;
          tx.set(uref, { numero, texto, fluxoId: f.id });
          if (numero > ultimo) tx.set(cref, { ultimo: numero, texto, fluxoId: f.id });
        });
      } else {
        const b = db.batch();
        t = await escrever(b, null);
        try {
          await b.commit();
        } catch (e) {
          // regras anteriores às pastas (17/12/2026) ainda publicadas: grava sem a marca da movimentação
          if (e.code !== 'permission-denied' || !ef.campos || !('mov' in ef.campos)) throw e;
          delete ef.campos.mov;
          const b2 = db.batch();
          t = await escrever(b2, null);
          await b2.commit();
        }
      }
    } catch (e) {
      if (!e.code) throw e;
      // A gravação pode ter sido aplicada mesmo com o erro: a resposta se perde quando a conexão é refeita (por
      // exemplo, logo depois de confirmar a senha) e a nova tentativa é recusada. Confere no servidor antes de acusar.
      const feito = await jaGravado(ref, seq, tipo, usuario.uid, numerar);
      if (feito) return feito;
      if (['permission-denied', 'aborted', 'failed-precondition'].includes(e.code)) {
        throw new Error('O servidor recusou o trâmite. O processo pode ter sido alterado por outra pessoa ou a situação mudou; a tela foi atualizada, confira e tente novamente.');
      }
      throw erro(e);
    }
    return { seq, hash: t.hash, docNumero: numeroDado, codigo: ef.conferencia ? ef.conferencia.codigo : null };
  }

  /** O trâmite seq já está no servidor, deste autor e deste tipo? Devolve o mesmo resultado de tramitar() ou null. */
  async function jaGravado(ref, seq, tipo, uid, numerar) {
    try {
      const tr = await ref.collection('tramites').doc('t-' + seq).get({ source: 'server' });
      if (!tr.exists || tr.data().uid !== uid || tr.data().tipo !== tipo) return null;
      const ctrl = numerar ? (await ref.get({ source: 'server' })).data() : null;
      return { seq, hash: tr.data().hash, docNumero: ctrl ? ctrl.docTexto || (ctrl.docNumero ? M.numeroDoc(ctrl) : null) : null };
    } catch (e) { return null; }
  }

  /** Registra o recebimento r = { destino, encSeq } (de recebimentosPendentes), sem pedir a senha. */
  function receber(fluxo, r, setores) {
    const { usuario } = I();
    const p = montarDiretorio(setores, []).get(usuario.uid);
    const oQue = avulsa(fluxo) ? 'a comunicação' : 'o processo';
    return tramitar(fluxo, 'recebimento', {
      senhaConfirmada: true, setores, recebe: r.destino, encSeq: r.encSeq,
      deSetor: r.destino.tipo === 'setor' ? r.destino.id : '', cargo: p ? p.cargo : '',
      texto: r.destino.tipo === 'setor' ? `Recebeu ${oQue} em nome do setor ${r.destino.nome}.` : `Recebeu ${oQue}.`,
    });
  }

  // ---------- Assinatura, carimbo e pedido de assinatura (js/fluxos-assinaturas.js) ----------

  /**
   * Assina um documento PDF do processo com a senha. O anexo ainda não selado é selado neste mesmo trâmite.
   * o = { arquivo (anexo), papel, cargo, carimbo (carimbo de assinatura da pessoa), pos, mais (as demais folhas: [{ p, x, y,
   *   w, h }], como as reservadas na montagem do balancete), senha | senhaConfirmada, setores, identificacao (como o
   *   processo aparece na conferência pública; a CI assinada antes do envio ainda não tem o número no processo) }
   */
  async function assinarDocumento(fluxo, o) {
    const a = o.arquivo;
    const uid = I().usuario.uid;
    const codigo = o.codigo || await codigoParaAssinar(a, uid);
    // no balancete montado o carimbo leva sempre o código e o QR code de conferência
    const carimbo = o.carimbo && RG.balancete ? RG.balancete.carimboNoDocumento(a, uid, o.carimbo) : o.carimbo || null;
    const anexos = (a.tramite == null ? [a] : []).concat(o.versao ? [o.versao] : []);
    return tramitar(fluxo, 'assinatura', {
      senha: o.senha, senhaConfirmada: o.senhaConfirmada, setores: o.setores || [], cargo: o.cargo, identificacao: o.identificacao || '',
      assina: { arquivo: a, papel: o.papel, pos: o.pos, mais: o.mais || [], carimbo, codigo, icp: o.icp || null }, anexos,
      texto: o.icp
        ? `Assinou o documento “${a.arquivo}”${o.papel ? ` como ${String(o.papel).trim()}` : ''} com certificado digital ICP-Brasil${o.icp.titular ? ` (${o.icp.titular})` : ''}.`
        : `Assinou o documento “${a.arquivo}”${o.papel ? ` como ${String(o.papel).trim()}` : ''}.`,
    });
  }

  /**
   * Código de conferência da assinatura da pessoa no documento: o que a montagem do balancete reservou para ela (os
   * outros signatários o conhecem, e a página de conferência mostra a situação de todos) ou, se não há ou já foi
   * usado, um código novo.
   */
  async function codigoParaAssinar(a, uid) {
    const cod = RG.balancete ? RG.balancete.codigoReservado(a, uid) : '';
    if (!cod) return A.novoCodigo();
    try { return (await lerConferencia(cod)) ? A.novoCodigo() : cod; } catch (e) { return cod; }
  }

  /** Quem assina o balancete montado, para a página pública de conferência: [{ uid, nome, papel, modo, codigo }]. */
  function assinantesDaConferencia(a, uid, codigo) {
    if (!RG.balancete) return [];
    return RG.balancete.assinamDe(a).map((x) => ({ uid: x.uid, nome: x.nome, papel: x.papel, modo: x.modo, codigo: x.modo === 'mao' ? '' : x.uid === uid ? codigo : x.codigo }));
  }

  /** Aplica um carimbo (modelo já resolvido). o = { arquivo, modelo, titulo, linhas, cor, borda, qr, pos, cargo, senha | senhaConfirmada } */
  function carimbarDocumento(fluxo, o) {
    const a = o.arquivo;
    return tramitar(fluxo, 'carimbo', {
      senha: o.senha, senhaConfirmada: o.senhaConfirmada, setores: o.setores || [], cargo: o.cargo,
      carimbo: { arquivo: a, modelo: o.modelo, titulo: o.titulo, linhas: o.linhas, cor: o.cor, borda: o.borda, qr: o.qr, pos: o.pos },
      anexos: a.tramite == null ? [a] : [],
      texto: `Carimbou o documento “${a.arquivo}”: ${o.titulo}.`,
    });
  }

  /** Retira um carimbo (só quem o pôs; fica registrado). o = { seq, titulo, motivo, senha } */
  function retirarCarimbo(fluxo, o) {
    return tramitar(fluxo, 'carimbo', {
      senha: o.senha, senhaConfirmada: o.senhaConfirmada, carimbo: { remove: o.seq },
      texto: `Retirou o carimbo ${o.titulo || ''} do trâmite ${o.seq}${String(o.motivo || '').trim() ? ': ' + String(o.motivo).trim() : '.'}`,
    });
  }

  /** Pedido de assinatura avulso (quem está com o processo). o = { pedidos, texto, senha, anexos } */
  function pedirAssinatura(fluxo, o) {
    return tramitar(fluxo, 'pedido', { senha: o.senha, senhaConfirmada: o.senhaConfirmada, pedidos: o.pedidos, anexos: o.anexos || [], texto: o.texto || 'Pedido de assinatura.' });
  }

  /** Assinaturas que o usuário pode fazer agora no processo (pedidas a ele e na vez dele). */
  function assinaturasPendentes(f, tramites, uid) {
    if (!f || f.status !== 'tramitando' || f.pausado || f.excluindo) return [];
    return A.pendentesDe(tramites, uid);
  }

  // ---------- Carimbo de assinatura de cada pessoa (carimbosPessoais/{uid}) ----------

  /** O carimbo de assinatura da pessoa em tempo real; cb(null) enquanto ela não montou o seu. */
  function assinarCarimboPessoal(uid, cb, falha) {
    const { db } = I();
    return db.doc('carimbosPessoais/' + uid).onSnapshot((s) => cb(s.exists ? A.normalizarCarimbo(s.data()) : null), (e) => falha && falha(N.mensagem(e)));
  }

  /** Lê o carimbo de assinatura da pessoa (null se ela não montou o seu ou se a leitura falhar). */
  async function lerCarimboPessoal(uid) {
    const { db } = I();
    try {
      const s = await db.doc('carimbosPessoais/' + uid).get();
      return s.exists ? A.normalizarCarimbo(s.data()) : null;
    } catch (e) { return null; }
  }

  /** Todos os carimbos de assinatura (só o contador): cb({ uid: carimbo }). */
  function assinarCarimbosPessoais(cb, falha) {
    const { db } = I();
    return db.collection('carimbosPessoais').onSnapshot((s) => {
      const m = {};
      s.docs.forEach((d) => { m[d.id] = Object.assign(A.normalizarCarimbo(d.data()), { atualizadoPorNome: d.data().atualizadoPorNome || '' }); });
      cb(m);
    }, (e) => falha && falha(N.mensagem(e)));
  }

  /** Grava o carimbo de assinatura da pessoa (a própria pessoa ou o contador). nomePessoa: para o log do contador. */
  async function salvarCarimboPessoal(uid, c, nomePessoa) {
    const { db, usuario, ST, erro, novoLog, logDoc } = I();
    const dados = A.carimboParaGravar(c);
    if (!dados.linhas.length) throw new Error('Escreva ao menos uma linha no carimbo (por exemplo, o nome).');
    Object.assign(dados, { atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome, atualizadoEm: ST() });
    const b = db.batch();
    b.set(db.doc('carimbosPessoais/' + uid), dados);
    if (uid !== usuario.uid) b.set(novoLog(), logDoc('carimbo_pessoal_salvo', `Alterou o carimbo de assinatura de ${nomePessoa || uid}`, { alvoUid: uid }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    return A.normalizarCarimbo(dados);
  }

  /**
   * Carimbo do ordenador de despesa que não tem login e assina à mão (só o contador grava). Fica na UG, com o nome a que
   * se refere: trocado o ordenador da UG, o carimbo do anterior deixa de valer.
   */
  async function salvarCarimboOrdenador(ug, c) {
    const { db, erro, novoLog, logDoc } = I();
    const dados = A.carimboParaGravar(c);
    if (!dados.linhas.length) throw new Error('Escreva ao menos uma linha no carimbo (por exemplo, o nome).');
    const b = db.batch();
    b.update(db.doc('ugs/' + ug.id), { ordenadorCarimbo: Object.assign(dados, { para: String(ug.ordenadorNome || '').trim() }) });
    b.set(novoLog(), logDoc('ug_alterada', `Alterou o carimbo do ordenador de despesa (${ug.ordenadorNome || 'sem nome'}) da UG ${ug.sigla || ug.nome}`, { ugId: ug.id }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    return A.normalizarCarimbo(dados);
  }

  /** Carimbo gravado do ordenador sem login (ou null). */
  const carimboDoOrdenador = (ug) => {
    const c = ug && ug.ordenadorCarimbo;
    return c && String(c.para || '') === String(ug.ordenadorNome || '').trim() && A.normalizarCarimbo(c).linhas.length ? A.normalizarCarimbo(c) : null;
  };

  /** Modelos de carimbo (todo usuário ativo lê; o contador grava). */
  const assinarModelosCarimbo = (cb, falha) => assinarColecao('modelosCarimbo', (l) => cb(l.sort((x, y) => String(x.nome).localeCompare(String(y.nome), 'pt-BR'))), falha);

  async function salvarModeloCarimbo(m) {
    const { db, usuario, ST, erro, novoLog, logDoc } = I();
    const nome = String(m.nome || '').trim();
    if (!nome) throw new Error('Informe o nome do modelo.');
    const titulo = String(m.titulo || '').trim();
    if (!titulo) throw new Error('Informe o título do carimbo (por exemplo, RECEBIDO).');
    const ref = m.id ? db.doc('modelosCarimbo/' + m.id) : db.collection('modelosCarimbo').doc();
    const num = (v, min, max, pad) => Math.max(min, Math.min(max, Math.round(Number(v) || pad)));
    const dados = {
      nome: nome.slice(0, 80), ativo: m.ativo !== false, titulo: titulo.slice(0, 60),
      linhas: (m.linhas || []).map((l) => String(l).trim().slice(0, 120)).filter(Boolean).slice(0, 8),
      cor: /^#[0-9a-fA-F]{6}$/.test(m.cor || '') ? m.cor : '#1F3864', borda: m.borda !== false, qr: !!m.qr,
      largura: num(m.largura, 60, 400, 160), altura: num(m.altura, 30, 200, 56),
      atualizadoPor: usuario.uid, atualizadoEm: ST(),
    };
    const b = db.batch();
    b.set(ref, dados);
    b.set(novoLog(), logDoc('carimbo_salvo', `${m.id ? 'Alterou' : 'Cadastrou'} o modelo de carimbo ${dados.nome}`, { modeloId: ref.id }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    return ref.id;
  }

  /** Instala os modelos padrão (RECEBIDO, CONFERIDO, CONFERE COM O ORIGINAL, VISTO) que ainda não existem. */
  async function instalarModelosCarimbo() {
    const { db, erro } = I();
    let n = 0;
    for (const m of A.MODELOS_PADRAO) {
      try { if ((await db.doc('modelosCarimbo/' + m.id).get({ source: 'server' })).exists) continue; } catch (e) { throw erro(e); }
      await salvarModeloCarimbo(Object.assign({}, m, { ativo: true }));
      n++;
    }
    return n;
  }

  /** Conferência pública (sem login): os dados da assinatura ou do carimbo pelo código, ou null. */
  async function lerConferencia(codigo) {
    const { db, erro } = I();
    const cod = A.limparCodigo(codigo);
    if (!A.codigoValido(cod)) return null;
    try {
      const s = await db.doc('conferencias/' + cod).get({ source: 'server' });
      return s.exists ? N.interno().normalizar(Object.assign({ id: s.id }, s.data())) : null;
    } catch (e) { throw erro(e); }
  }

  /**
   * Sugestão de número de CI ou ofício do setor no ano corrente: o seguinte ao maior já dado, no formato do último
   * (informativo; quem envia escreve o número). Devolve { texto, ultimo, ultimoTexto }.
   */
  async function proximoNumeroDoc(setor, tipo) {
    const { db } = I();
    const ano = new Date().getFullYear();
    const s = await db.doc(`comNum/${setor.id}_${tipo}_${ano}`).get({ source: 'server' });
    const ultimo = (s.exists && s.data().ultimo) || 0;
    const ultimoTexto = (s.exists && s.data().texto) || (ultimo ? M.numeroDoc({ docNumero: ultimo, docAno: ano, docSigla: String(setor.abrev || '').trim() }) : '');
    return { texto: M.sugerirNumeroDoc(ultimo, ultimoTexto, ano, String(setor.abrev || '').trim().slice(0, 30)), ultimo, ultimoTexto };
  }

  /** Confere se o número de ordem já foi usado pelo setor no ano (para avisar antes de assinar). */
  async function numeroDocUsado(setor, tipo, numero) {
    const { db } = I();
    const chave = `${setor.id}_${tipo}_${new Date().getFullYear()}`;
    const u = await db.doc(`comNum/${chave}/usados/${numero}`).get({ source: 'server' });
    return u.exists ? (u.data().texto || String(numero)) : null;
  }

  /**
   * Contador (master): registra em comNum/{chave}/usados os números de comunicação dados antes de 17/12/2026 (quando
   * a sequência só avançava e não havia esse registro), para que ninguém escolha de novo um número antigo.
   * Roda ao abrir os Fluxos; o que já foi conferido fica anotado neste navegador.
   */
  let registrando = false;
  async function registrarNumerosAntigos(fluxos) {
    const { db, usuario } = I();
    if (!usuario || usuario.perfil !== 'master' || registrando) return;
    registrando = true;
    try { await registrarNumeros(db, fluxos); } finally { registrando = false; }
  }

  async function registrarNumeros(db, fluxos) {
    const chaveLS = 'rg-num-conferidos';
    let feitos;
    try { feitos = new Set(JSON.parse(localStorage.getItem(chaveLS) || '[]')); } catch (e) { feitos = new Set(); }
    const faltam = (fluxos || []).filter((f) => avulsa(f) && f.docNumero && f.docChave && !feitos.has(f.id));
    for (const f of faltam) {
      try {
        const uref = db.doc(`comNum/${f.docChave}/usados/${f.docNumero}`);
        await db.runTransaction(async (tx) => {
          const u = await tx.get(uref);
          if (!u.exists) tx.set(uref, { numero: f.docNumero, texto: M.numeroDoc(f), fluxoId: f.id });
        });
        feitos.add(f.id);
      } catch (e) {
        if (window.RG_CONFIG && window.RG_CONFIG.depurar) console.warn('Número antigo não registrado', f.id, e);
      }
    }
    if (faltam.length) try { localStorage.setItem(chaveLS, JSON.stringify([...feitos].slice(-2000))); } catch (e) { /* sem espaço */ }
  }

  // ---------- Criação, edição e descarte ----------

  /**
   * Abre um processo (rascunho). O número vem do contador do ano, gravado na mesma transação.
   * o = { assunto, titulo, ug, competencia, deSetor }
   */
  async function criarProcesso(o) {
    const { db, usuario, ST, erro, novoLog, logDoc } = I();
    const assunto = o.assunto;
    const layout = M.LAYOUTS[assunto.layout];
    if (!layout) throw new Error('Layout de assunto desconhecido.');
    if (!Sel.disponivel()) throw new Error('Este navegador não oferece a função de hash. Use uma conexão segura (https).');
    const reinf = M.porCompetencia(assunto.layout); // retenções e balancete: por UG e competência
    const comunicacao = assunto.layout === 'comunicacao';
    if (reinf) {
      if (!o.ug) throw new Error('Escolha a unidade gestora.');
      if (!M.COMP_RE.test(o.competencia || '')) throw new Error('Informe a competência no formato mês/ano.');
    }
    if (comunicacao && String((o.extra && o.extra.assunto) || '').trim().length < 3) throw new Error('Informe o assunto da comunicação.');
    const dados = layout.dadosIniciais({ assunto, ug: o.ug, competencia: o.competencia, extra: o.extra });
    // CI e ofício: comunicação avulsa, sem número de processo (o número do documento vem no primeiro envio)
    const semNumero = comunicacao && M.TIPOS_AVULSA.includes(dados.tipo);
    const titulo = String(reinf ? M.tituloPorCompetencia(assunto.layout, o.ug, o.competencia) : comunicacao ? M.tituloComunicacao(dados, { avulsa: semNumero }) : o.titulo || '').trim().slice(0, 200);
    if (titulo.length < 3) throw new Error('Informe o título do processo.');
    const prazo = M.calcularPrazo(assunto.prazoAbertura, { competencia: o.competencia });
    const ano = new Date().getFullYear();
    let id = null;
    try {
      await db.runTransaction(async (tx) => {
        let numero = 0;
        if (semNumero) {
          id = 'c-' + db.collection('fluxos').doc().id; // identificador aleatório de 20 caracteres
        } else {
          const nref = db.doc(`fluxosNum/${ano}`);
          const ns = await tx.get(nref);
          numero = (ns.exists ? ns.data().ultimo : 0) + 1;
          id = `${ano}-${numero}`;
          if (ns.exists) tx.update(nref, { ultimo: numero }); else tx.set(nref, { ultimo: numero });
        }
        const ref = db.doc('fluxos/' + id);
        const t = await montarTramite({ fluxoId: id, seq: 0, tipo: 'abertura', texto: `${semNumero ? 'Comunicação criada' : 'Processo aberto'}: ${titulo}`, hashAnterior: '', confirmacao: 'sessao', deSetor: o.deSetor || '' });
        tx.set(ref, {
          numero, ano, titulo, assuntoId: assunto.id, assuntoNome: assunto.nome, layout: assunto.layout,
          ugId: reinf ? o.ug.id : '', ugNome: reinf ? o.ug.nome : '', ugSigla: reinf ? (o.ug.sigla || '') : '', competencia: reinf ? o.competencia : '',
          status: 'rascunho', pausado: false, etapa: 0, seq: 0, ultimoHash: t.hash,
          emCaixaDe: [], comUids: [], comSetores: [], copiaPara: [], interessados: [], acesso: [usuario.uid],
          naoLidoPor: [], arquivadoPor: [], arquivadoSetores: [], favoritoPor: [],
          participou: [usuario.uid], participouSetores: [],
          prazo: prazo || null, arquivamento: null, dadosJSON: JSON.stringify(dados),
          criadoEm: ST(), criadoPor: usuario.uid, criadoPorNome: usuario.nome,
          atualizadoEm: ST(), atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome,
        });
        tx.set(ref.collection('tramites').doc('t-0'), paraGravar(t));
        tx.set(novoLog(), logDoc('fluxo_criado', `${semNumero ? 'Criou a comunicação' : 'Abriu o processo'} ${titulo}`, { fluxoId: id, ugId: reinf ? o.ug.id : '' }));
      });
    } catch (e) { throw erro(e); }
    return id;
  }

  /** Grava o conteúdo (e o título) do processo, sem trâmite: só quem o abriu, enquanto está com ele. */
  async function salvarConteudo(fluxo, dados, titulo) {
    const { db, usuario, ST, erro } = I();
    const campos = { dadosJSON: JSON.stringify(dados), atualizadoEm: ST(), atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome };
    if (titulo != null && String(titulo).trim()) campos.titulo = String(titulo).trim().slice(0, 200);
    try { await db.doc('fluxos/' + fluxo.id).update(campos); } catch (e) { throw erro(e); }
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
      b.set(novoLog(), logDoc('fluxo_descartado', `Descartou o rascunho do processo ${fluxo.titulo}`, { fluxoId: fluxo.id, ugId: fluxo.ugId || '' }));
      await b.commit();
    } catch (e) { throw erro(e); }
  }

  // ---------- Exclusão pelo contador e modo homologação ----------
  // Pedido do usuário em 17/12/2026, durante a homologação: o contador (só ele, com a senha) exclui processos pela
  // caixa (um, vários ou a pasta inteira), limpa toda a homologação (com a numeração zerada) e exclui setores de teste.
  // Processo já enviado só se exclui com o modo homologação ligado (sistema/fluxos); na produção, o registro selado
  // fica preservado.

  const RECUSA_EXCLUSAO = 'O servidor recusou a exclusão. Confira se o modo homologação está ligado e se as regras do Firestore '
    + 'foram republicadas no console do Firebase (Firestore › Regras).';
  const erroExclusao = (e) => (e && e.code === 'permission-denied' ? new Error(RECUSA_EXCLUSAO) : I().erro(e));

  /** Acompanha o modo homologação: cb(true | false). Sem o documento (ou sem leitura), desligado. */
  function assinarHomologacao(cb) {
    const { db } = I();
    return db.doc('sistema/fluxos').onSnapshot((s) => cb(!!(s.exists && s.data().homologacao === true)), () => cb(false));
  }

  async function definirHomologacao(liga) {
    const { db, usuario, ST, novoLog, logDoc } = I();
    const b = db.batch();
    b.set(db.doc('sistema/fluxos'), { homologacao: !!liga, atualizadoEm: ST(), atualizadoPor: usuario.uid, atualizadoPorNome: usuario.nome });
    b.set(novoLog(), logDoc('fluxos_homologacao', liga
      ? 'Ligou o modo homologação dos Fluxos (o contador pode excluir processos já enviados)'
      : 'Desligou o modo homologação dos Fluxos (produção: processos enviados não se excluem)', { homologacao: !!liga }));
    try { await b.commit(); } catch (e) { throw erroExclusao(e); }
  }

  /** null se o contador pode excluir o processo agora; senão, o motivo. */
  function motivoNaoExcluir(f, u, homologacao) {
    if (!u || u.perfil !== 'master') return 'Só o contador (perfil master) exclui processos.';
    if (f.excluindo) return null; // exclusão interrompida: o mesmo caminho a conclui
    if (f.status === 'rascunho' && !f.enviadoEm) return null; // nunca enviado (mesmo assinado ou carimbado pelo autor)
    return homologacao ? null
      : 'O processo já foi enviado: só o contador o exclui, e só com o modo homologação ligado (na produção, o registro selado é preservado).';
  }

  /**
   * Exclusão definitiva (a senha é conferida antes, na tela): marca o processo como "em exclusão", apaga as
   * visualizações, os anexos (com as partes) e os trâmites e, por último, o controle, com o registro no log. Se for
   * interrompida, o mesmo caminho a conclui. Devolve quantos registros foram apagados.
   */
  async function excluirProcesso(f) {
    const { db, usuario, ST, novoLog, logDoc } = I();
    const ref = db.doc('fluxos/' + f.id);
    try {
      const atual = await ref.get({ source: 'server' });
      if (!atual.exists) return 0;
      const a = Object.assign({ id: f.id }, atual.data());
      if (!a.excluindo) await ref.update({ excluindo: true, excluindoPor: usuario.uid, excluindoEm: ST() });
      let apagados = 0;
      const apagar = async (refs) => {
        for (let i = 0; i < refs.length; i += 400) {
          const b = db.batch();
          refs.slice(i, i + 400).forEach((r) => b.delete(r));
          await b.commit();
        }
        apagados += refs.length;
      };
      await apagar((await ref.collection('vistas').get({ source: 'server' })).docs.map((d) => d.ref));
      // conferências públicas das assinaturas e dos carimbos do processo
      await apagar((await db.collection('conferencias').where('fluxoId', '==', f.id).get({ source: 'server' })).docs.map((d) => d.ref));
      // as partes são conhecidas pelo número gravado no anexo (não é preciso baixar os bytes para apagá-las)
      for (const d of (await ref.collection('arquivos').get({ source: 'server' })).docs) {
        const n = Math.min(Math.max(parseInt(d.data().partes, 10) || 0, 0), 15);
        await apagar(Array.from({ length: n }, (_, i) => d.ref.collection('partes').doc('p' + i)).concat([d.ref]));
      }
      await apagar((await ref.collection('tramites').get({ source: 'server' })).docs.map((d) => d.ref));
      const b = db.batch();
      b.delete(ref);
      b.set(novoLog(), logDoc('fluxo_excluido',
        `Excluiu definitivamente ${identificacao(a)} – ${a.titulo || ''} (situação: ${a.status}${a.seq ? `; ${a.seq} trâmite(s)` : ''})`,
        { fluxoId: f.id, ugId: a.ugId || '' }));
      await b.commit();
      return apagados + 1;
    } catch (e) { throw erroExclusao(e); }
  }

  /** Exclui vários processos, um de cada vez. aoProgresso(feitos, total). Devolve { excluidos, falhas: [{ f, msg }] }. */
  async function excluirProcessos(lista, aoProgresso) {
    let excluidos = 0;
    const falhas = [];
    for (let i = 0; i < lista.length; i++) {
      if (aoProgresso) aoProgresso(i, lista.length);
      try { await excluirProcesso(lista[i]); excluidos++; } catch (e) { falhas.push({ f: lista[i], msg: e.message }); }
    }
    if (aoProgresso) aoProgresso(lista.length, lista.length);
    return { excluidos, falhas };
  }

  /**
   * Zera a numeração (processos por ano e comunicações por setor, tipo e ano, com os números registrados), só quando
   * não resta nenhum processo nem comunicação: senão o próximo número repetiria um que existe. chavesExtras = chaves
   * de comunicações já excluídas (o registro dos números pode existir sem o contador do setor).
   */
  async function zerarNumeracao(chavesExtras) {
    const { db, novoLog, logDoc } = I();
    try {
      if (!(await db.collection('fluxos').limit(1).get({ source: 'server' })).empty) {
        throw new Error('Ainda há processos ou comunicações: a numeração só é zerada depois que todos forem excluídos.');
      }
      const anos = (await db.collection('fluxosNum').get({ source: 'server' })).docs;
      const chaves = new Set((await db.collection('comNum').get({ source: 'server' })).docs.map((d) => d.id).concat(chavesExtras || []));
      for (const c of chaves) {
        const usados = (await db.collection('comNum').doc(c).collection('usados').get({ source: 'server' })).docs.map((d) => d.ref);
        for (let i = 0; i < usados.length; i += 400) {
          const b = db.batch();
          usados.slice(i, i + 400).forEach((r) => b.delete(r));
          await b.commit();
        }
        await db.doc('comNum/' + c).delete();
      }
      const b = db.batch();
      anos.forEach((d) => b.delete(d.ref));
      b.set(novoLog(), logDoc('numeracao_zerada', `Zerou a numeração dos Fluxos (${anos.length} ano(s) de processos; ${chaves.size} sequência(s) de CI e ofício)`));
      await b.commit();
      try { localStorage.removeItem('rg-num-conferidos'); } catch (e) { /* sem armazenamento local */ }
    } catch (e) { throw erroExclusao(e); }
  }

  /**
   * Limpa toda a homologação: exclui todos os processos e comunicações e, se pedido, zera a numeração. Setores,
   * assuntos, timbrados e pastas continuam (as pastas esquecem os processos movidos). o = { zerar, aoProgresso }.
   */
  async function limparHomologacao(o) {
    o = o || {};
    const { db, usuario, docDados, ST, logDoc } = I();
    let todos;
    try { todos = (await db.collection('fluxos').get({ source: 'server' })).docs.map(docDados); } catch (e) { throw erroExclusao(e); }
    const chaves = [...new Set(todos.map((f) => f.docChave).filter(Boolean))];
    const r = await excluirProcessos(todos, o.aoProgresso);
    if (r.falhas.length) {
      throw new Error(`${r.excluidos} de ${todos.length} processo(s) excluído(s); ${r.falhas.length} não: ${r.falhas[0].msg} Tente de novo: a limpeza continua de onde parou.`);
    }
    try {
      for (const d of (await db.collection('pastasSetor').get({ source: 'server' })).docs) {
        if (Object.keys(d.data().colocados || {}).length) await d.ref.update({ colocados: {}, atualizadoEm: ST(), atualizadoPor: usuario.uid });
      }
      const minhas = await db.doc('pastasUsuario/' + usuario.uid).get({ source: 'server' });
      if (minhas.exists && Object.keys(minhas.data().colocados || {}).length) await minhas.ref.update({ colocados: {}, atualizadoEm: ST(), atualizadoPor: usuario.uid });
    } catch (e) { /* as pastas só esquecem os processos movidos; não impedem a limpeza */ }
    if (o.zerar) await zerarNumeracao(chaves);
    try {
      await db.collection('logs').add(logDoc('fluxos_limpeza', `Limpou a homologação dos Fluxos: ${r.excluidos} processo(s) e comunicação(ões) excluído(s)${o.zerar ? ', numeração zerada' : ''}`, { excluidos: r.excluidos }));
    } catch (e) { /* o log de cada exclusão já foi gravado */ }
    return r.excluidos;
  }

  /** Processos que mencionam o setor (com ele na caixa, que passaram por ele, arquivados nele ou numerados por ele). */
  function processosDoSetor(fluxos, sid) {
    return (fluxos || []).filter((f) => ['comSetores', 'participouSetores', 'arquivadoSetores'].some((c) => (f[c] || []).includes(sid)) || f.docSetor === sid);
  }

  /** Exclui um setor (de teste) e as pastas da caixa dele, se nenhum processo o mencionar. */
  async function excluirSetor(setor) {
    const { db, docDados, novoLog, logDoc } = I();
    let todos;
    try { todos = (await db.collection('fluxos').get({ source: 'server' })).docs.map(docDados); } catch (e) { throw erroExclusao(e); }
    const usa = processosDoSetor(todos, setor.id);
    if (usa.length) {
      const nomes = usa.slice(0, 5).map((f) => identificacao(f)).join(', ') + (usa.length > 5 ? ` e mais ${usa.length - 5}` : '');
      throw new Error(`O setor aparece em ${usa.length} processo(s) (${nomes}). Exclua esses processos antes (com o modo homologação ligado) ou apenas desative o setor.`);
    }
    const b = db.batch();
    b.delete(db.doc('pastasSetor/' + setor.id));
    b.delete(db.doc('setores/' + setor.id));
    // os setores subordinados a este passam ao topo da estrutura
    (await db.collection('setores').where('superior', '==', setor.id).get({ source: 'server' })).docs.forEach((d) => b.update(d.ref, { superior: '' }));
    b.set(novoLog(), logDoc('setor_excluido', `Excluiu o setor ${setor.nome}${setor.abrev ? ` (${setor.abrev})` : ''}`, { setorId: setor.id }));
    try { await b.commit(); } catch (e) { throw erroExclusao(e); }
  }

  // ---------- Estado pessoal: lido, favorito, arquivar para mim e no setor ----------

  async function marcarVisto(fluxo) {
    const { db, usuario, ST, FV } = I();
    if (!(fluxo.acesso || []).includes(usuario.uid)) return; // contador vendo um processo que não tramitou por ele
    const ref = db.doc('fluxos/' + fluxo.id);
    const b = db.batch();
    if ((fluxo.naoLidoPor || []).includes(usuario.uid)) b.update(ref, { naoLidoPor: FV().arrayRemove(usuario.uid) });
    b.set(ref.collection('vistas').doc(usuario.uid), { uid: usuario.uid, nome: usuario.nome, em: ST() });
    try { await b.commit(); } catch (e) { /* o registro de visualização não pode impedir a leitura */ }
  }

  async function alterarLista(fluxo, campo, ligar, valor) {
    const { db, usuario, FV, erro } = I();
    const v = valor || usuario.uid;
    try { await db.doc('fluxos/' + fluxo.id).update({ [campo]: ligar ? FV().arrayUnion(v) : FV().arrayRemove(v) }); } catch (e) { throw erro(e); }
  }

  const marcarLido = (f, lido) => alterarLista(f, 'naoLidoPor', !lido);
  const favoritar = (f, sim) => alterarLista(f, 'favoritoPor', sim);
  const arquivarParaMim = (f, sim) => alterarLista(f, 'arquivadoPor', sim);
  const arquivarNoSetor = (f, setorId, sim) => alterarLista(f, 'arquivadoSetores', sim, setorId);

  /** Marca vários processos como lidos ou não lidos (em lotes). */
  async function marcarLidos(lista, lido) {
    const { db, usuario, FV, erro } = I();
    const alvos = lista.filter((f) => (f.acesso || []).includes(usuario.uid) && (f.naoLidoPor || []).includes(usuario.uid) === lido);
    try {
      for (let i = 0; i < alvos.length; i += 400) {
        const b = db.batch();
        alvos.slice(i, i + 400).forEach((f) => b.update(db.doc('fluxos/' + f.id), { naoLidoPor: lido ? FV().arrayRemove(usuario.uid) : FV().arrayUnion(usuario.uid) }));
        await b.commit();
      }
    } catch (e) { throw erro(e); }
    return alvos.length;
  }

  // ---------- Anexos (em partes, no próprio Firestore) ----------

  /** Tamanho máximo do anexo no processo: 10,5 MB no balancete mensal (o PDF montado), 3 MB nos demais. */
  const limiteAnexo = (f) => (f && f.layout === 'balancete' ? Sel.MAX_BYTES_BALANCETE : Sel.MAX_BYTES);

  /**
   * Anexa o arquivo. extras = { versaoDe (id do documento de que é a versão assinada fora), icp { assinantes, integra },
   * limite (bytes; padrão 3 MB), reservas e montagem (balancete montado na plataforma), documento (comunicação ou despacho
   * gerado para a assinatura, js/comunicacao-icp.js) }.
   * As partes vão em lotes de até 5 (o primeiro lote leva também o registro do anexo); se um lote falhar, o que já foi
   * gravado é apagado.
   */
  async function anexar(fluxoId, file, extras) {
    const { db, usuario, ST, erro } = I();
    const prep = await Sel.prepararArquivo(file, extras && extras.limite);
    const ref = db.collection(`fluxos/${fluxoId}/arquivos`).doc();
    const dados = {
      arquivo: String(file.name).slice(0, 200), tipo: file.type || '', tamanho: file.size,
      partes: prep.partes.length, sha256: prep.sha256, tramite: null,
      uid: usuario.uid, nome: usuario.nome, em: ST(),
    };
    if (extras && extras.versaoDe) dados.versaoDe = String(extras.versaoDe).slice(0, 40);
    if (extras && extras.icp) dados.icp = { assinantes: String(extras.icp.assinantes || '').slice(0, 400), integra: !!extras.icp.integra };
    if (extras && Array.isArray(extras.reservas) && extras.reservas.length) dados.reservas = extras.reservas;
    if (extras && extras.montagem) dados.montagem = extras.montagem;
    if (extras && extras.documento) dados.documento = extras.documento;
    const POR_LOTE = 5;
    let gravadas = 0;
    try {
      for (let ini = 0; ini < prep.partes.length; ini += POR_LOTE) {
        const b = db.batch();
        if (!ini) b.set(ref, dados);
        prep.partes.slice(ini, ini + POR_LOTE).forEach((p, k) => b.set(ref.collection('partes').doc('p' + (ini + k)), { dados: firebase.firestore.Blob.fromUint8Array(p) }));
        await b.commit();
        gravadas = Math.min(prep.partes.length, ini + POR_LOTE);
      }
    } catch (e) {
      if (gravadas) {
        try {
          const b = db.batch();
          for (let i = 0; i < gravadas; i++) b.delete(ref.collection('partes').doc('p' + i));
          b.delete(ref);
          await b.commit();
        } catch (e2) { /* fica o anexo incompleto: a tela mostra "Faltam partes" e o autor pode removê-lo */ }
      }
      throw erro(e);
    }
    return Object.assign({ id: ref.id }, dados, { arquivo: file.name, tramite: null });
  }

  /** Leituras do servidor (lote de assinaturas, fora da página do processo). */
  async function lerFluxo(id) {
    const { db, docDados, erro } = I();
    try { const s = await db.doc('fluxos/' + id).get({ source: 'server' }); return s.exists ? docDados(s) : null; } catch (e) { throw erro(e); }
  }
  async function lerSub(id, sub, ordem) {
    const { db, docDados, erro } = I();
    try { return (await db.collection(`fluxos/${id}/${sub}`).orderBy(ordem).get({ source: 'server' })).docs.map(docDados); } catch (e) { throw erro(e); }
  }
  const lerTramites = (id) => lerSub(id, 'tramites', 'seq');
  const lerArquivos = (id) => lerSub(id, 'arquivos', 'em');

  async function removerAnexo(fluxoId, a) {
    const { db, erro } = I();
    const ref = db.doc(`fluxos/${fluxoId}/arquivos/${a.id}`);
    const b = db.batch();
    for (let i = 0; i < a.partes; i++) b.delete(ref.collection('partes').doc('p' + i));
    b.delete(ref);
    try { await b.commit(); } catch (e) { throw erro(e); }
  }

  /**
   * Partes de um anexo lidas do servidor. Numa versão assinada com certificado na plataforma (delta), só o que a
   * assinatura acrescentou ao fim do arquivo é guardado: as partes da versão anterior (base) vêm antes.
   */
  async function partesDoAnexo(fluxoId, a, profundidade) {
    const { db, erro, docDados } = I();
    let s;
    try { s = await db.collection(`fluxos/${fluxoId}/arquivos/${a.id}/partes`).get(); } catch (e) { throw erro(e); }
    const porId = Object.fromEntries(s.docs.map((d) => [d.id, d.data().dados.toUint8Array()]));
    const partes = [];
    for (let i = 0; i < a.partes; i++) {
      if (!porId['p' + i]) throw new Error(`Faltam partes do arquivo “${a.arquivo}” no servidor.`);
      partes.push(porId['p' + i]);
    }
    if (!a.delta || !a.base) return partes;
    if ((profundidade || 0) > 60) throw new Error('A cadeia de versões assinadas é longa demais.');
    let b;
    try { b = await db.doc(`fluxos/${fluxoId}/arquivos/${a.base}`).get(); } catch (e) { throw erro(e); }
    if (!b.exists) throw new Error(`A versão anterior de “${a.arquivo}” não está mais no servidor.`);
    const anteriores = await partesDoAnexo(fluxoId, docDados(b), (profundidade || 0) + 1);
    const tam = anteriores.reduce((t, p) => t + p.length, 0);
    if (a.baseTamanho != null && tam !== a.baseTamanho) throw new Error(`A versão anterior de “${a.arquivo}” não tem o tamanho esperado.`);
    return anteriores.concat(partes);
  }

  /** Lê as partes do servidor, remonta o arquivo e confere o hash registrado. */
  async function lerAnexo(fluxoId, a) {
    return Sel.montarArquivo(await partesDoAnexo(fluxoId, a), a.sha256, a.tipo);
  }

  /**
   * Versões assinadas com certificado digital na plataforma (ICP-Brasil, js/icp.js) de um documento, em ordem: cada uma
   * acrescenta uma assinatura à anterior. Segue a cadeia a partir do original; havendo duas versões sobre a mesma base
   * (assinaturas ao mesmo tempo), vale a selada primeiro.
   */
  function cadeiaIcp(arquivos, raizId) {
    const versoes = (arquivos || []).filter((x) => x.delta && x.versaoDe === raizId && x.base);
    const ordem = (x) => (x.tramite == null ? 1e9 : x.tramite);
    const l = [];
    let atual = raizId;
    const vistos = new Set();
    for (;;) {
      const prox = versoes.filter((v) => v.base === atual && !vistos.has(v.id)).sort((x, y) => ordem(x) - ordem(y))[0];
      if (!prox) break;
      vistos.add(prox.id);
      l.push(prox);
      atual = prox.id;
    }
    return l;
  }

  /**
   * Junta ao processo a versão assinada com certificado digital, guardando só o que a assinatura acrescentou ao fim do
   * arquivo (atualização incremental). o = { raiz (anexo original), base (anexo sobre o qual assinou: o original ou a
   * última versão), bytesBase, bytes (PDF assinado), arquivo (nome), icp { assinantes } }. Fica sem selo até o trâmite.
   */
  async function anexarVersaoIcp(fluxoId, f, o) {
    const { db, usuario, ST, erro } = I();
    const base = o.bytesBase, novo = o.bytes;
    if (!(novo.length > base.length)) throw new Error('O PDF assinado não acrescenta nada ao documento.');
    for (let i = 0; i < base.length; i++) if (novo[i] !== base[i]) throw new Error('O PDF assinado não continua o documento do processo (o início do arquivo mudou).');
    if (novo.length > limiteAnexo(f)) throw new Error('O PDF assinado passou do tamanho máximo do anexo.');
    const delta = novo.subarray(base.length);
    const partes = [];
    for (let i = 0; i < delta.length; i += Sel.PARTE_BYTES) partes.push(delta.subarray(i, Math.min(i + Sel.PARTE_BYTES, delta.length)));
    if (partes.length > 5) throw new Error('A assinatura acrescentou mais do que o esperado ao PDF.');
    const ref = db.collection(`fluxos/${fluxoId}/arquivos`).doc();
    const dados = {
      arquivo: String(o.arquivo || 'assinado.pdf').slice(0, 200), tipo: 'application/pdf', tamanho: novo.length,
      partes: partes.length, sha256: await Sel.sha256(novo), tramite: null, uid: usuario.uid, nome: usuario.nome, em: ST(),
      versaoDe: String(o.raiz.id).slice(0, 40), base: String(o.base.id).slice(0, 40), baseTamanho: base.length, delta: true,
      icp: { assinantes: String((o.icp && o.icp.assinantes) || '').slice(0, 400), integra: true, plataforma: true },
    };
    const b = db.batch();
    b.set(ref, dados);
    partes.forEach((p, k) => b.set(ref.collection('partes').doc('p' + k), { dados: firebase.firestore.Blob.fromUint8Array(p) }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    return Object.assign({ id: ref.id }, dados, { tramite: null });
  }

  const verificarSelos = (tramites) => Sel.verificarCadeia(tramites);

  // ---------- Setores e assuntos (perfil master) ----------

  /**
   * Quando muda a lista de membros de um setor, atualiza quem está com os processos em tramitação que estão na
   * caixa do setor (emCaixaDe, acesso e avisos de “não lido”). Quem já teve acesso o mantém.
   */
  async function sincronizarSetor(setorId) {
    const { db, FV, docDados, erro } = I();
    try {
      const setores = (await db.collection('setores').get({ source: 'server' })).docs.map(docDados);
      const porId = Object.fromEntries(setores.map((s) => [s.id, s]));
      const procs = (await db.collection('fluxos').where('comSetores', 'array-contains', setorId).get()).docs.map(docDados)
        .filter((f) => f.status === 'tramitando');
      let n = 0;
      let b = db.batch(), ops = 0;
      for (const f of procs) {
        const novos = uniq((f.comUids || []).concat(...(f.comSetores || []).map((sid) => (porId[sid] ? porId[sid].membrosUids || [] : []))));
        const antes = f.emCaixaDe || [];
        if (novos.length === antes.length && novos.every((x) => antes.includes(x))) continue;
        const entraram = novos.filter((x) => !antes.includes(x));
        const campos = { emCaixaDe: novos, naoLidoPor: uniq((f.naoLidoPor || []).filter((x) => novos.includes(x) || (f.copiaPara || []).includes(x) || (f.interessados || []).includes(x)).concat(entraram)) };
        if (entraram.length) campos.acesso = FV().arrayUnion(...entraram);
        b.update(db.doc('fluxos/' + f.id), campos);
        n++;
        if (++ops >= 400) { await b.commit(); b = db.batch(); ops = 0; }
      }
      if (ops) await b.commit();
      return n;
    } catch (e) { throw erro(e); }
  }

  /** Cadastra ou altera um setor. Se a lista de membros mudou, ajusta os processos que estão na caixa do setor. */
  async function salvarSetor(s, antigo) {
    const { db, usuario, ST, erro, novoLog, logDoc } = I();
    const nome = String(s.nome || '').trim();
    if (!nome) throw new Error('Informe o nome do setor.');
    const membros = (s.membros || []).map((m) => ({ uid: m.uid, nome: m.nome, cargo: String(m.cargo || '').trim().slice(0, 120) }));
    if (membros.some((m) => !m.cargo)) throw new Error('Informe o cargo de cada membro do setor.');
    if (new Set(membros.map((m) => m.uid)).size !== membros.length) throw new Error('Há uma pessoa repetida na lista de membros.');
    const ref = s.id ? db.doc('setores/' + s.id) : db.collection('setores').doc();
    const dados = {
      nome: nome.slice(0, 120), abrev: String(s.abrev || '').trim().slice(0, 30), ativo: s.ativo !== false,
      superior: s.superior || '', membros, membrosUids: membros.map((m) => m.uid),
      atualizadoEm: ST(), atualizadoPor: usuario.uid,
    };
    const b = db.batch();
    b.set(ref, dados);
    b.set(novoLog(), logDoc('setor_salvo', `${s.id ? 'Alterou' : 'Cadastrou'} o setor ${nome}`, { setorId: ref.id }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    const mudou = !antigo || JSON.stringify((antigo.membrosUids || []).slice().sort()) !== JSON.stringify(dados.membrosUids.slice().sort());
    let ajustados = 0;
    if (mudou && s.id) ajustados = await sincronizarSetor(ref.id);
    return { id: ref.id, ajustados };
  }

  /**
   * Leva para o acesso novo (novo: { uid, nome }) os setores, o carimbo de assinatura e as etapas de roteiro do acesso antigo; sem novo, a pessoa
   * só sai dos setores. A caixa do setor acompanha (sincronizarSetor).
   */
  async function trocarPessoa(antigo, novo) {
    const { db, docDados, erro } = I();
    let setores;
    try { setores = (await db.collection('setores').where('membrosUids', 'array-contains', antigo).get({ source: 'server' })).docs.map(docDados); } catch (e) { throw erro(e); }
    for (const s of setores) {
      const membros = (s.membros || []).filter((m) => !novo || m.uid !== novo.uid)
        .map((m) => (m.uid !== antigo ? m : novo ? { uid: novo.uid, nome: novo.nome, cargo: m.cargo } : null)).filter(Boolean);
      await salvarSetor(Object.assign({}, s, { membros }), s);
    }
    if (!novo) return;
    const carimbo = await lerCarimboPessoal(antigo);
    if (carimbo) await salvarCarimboPessoal(novo.uid, carimbo, novo.nome);
    // roteiros de assuntos com destino fixo nesta pessoa
    try {
      const doAntigo = (p) => p.destino && p.destino.tipo === 'usuario' && p.destino.id === antigo;
      for (const d of (await db.collection('assuntos').get({ source: 'server' })).docs) {
        const roteiro = d.data().roteiro || [];
        if (roteiro.some(doAntigo)) await d.ref.update({ roteiro: roteiro.map((p) => (doAntigo(p) ? Object.assign({}, p, { destino: Object.assign({}, p.destino, { id: novo.uid, nome: novo.nome }) }) : p)) });
      }
    } catch (e) { throw erro(e); }
  }

  /** Processos que só a própria pessoa move (na caixa pessoal, à espera da assinatura dela ou em rascunho): não mudam de acesso. */
  async function processosPessoais(uid) {
    const { db, docDados, erro } = I();
    try {
      return (await db.collection('fluxos').where('acesso', 'array-contains', uid).get({ source: 'server' })).docs.map(docDados)
        .filter((f) => (f.status === 'rascunho' ? f.criadoPor === uid
          : f.status === 'tramitando' && ((f.comUids || []).includes(uid) || (f.assinar || []).includes(uid))));
    } catch (e) { throw erro(e); }
  }

  async function salvarAssunto(a) {
    const { db, usuario, ST, erro, novoLog, logDoc } = I();
    const nome = String(a.nome || '').trim();
    if (!nome) throw new Error('Informe o nome do assunto.');
    const ref = a.id ? db.doc('assuntos/' + a.id) : db.collection('assuntos').doc();
    const dados = {
      nome: nome.slice(0, 160), tipo: String(a.tipo || '').trim().slice(0, 80), descricao: String(a.descricao || '').trim().slice(0, 600),
      layout: a.layout || 'geral', ativo: a.ativo !== false, exigeAnexo: !!a.exigeAnexo, permitePular: !!a.permitePular,
      prazoAbertura: a.prazoAbertura || { tipo: 'sem', valor: 0 }, aberturaSetores: a.aberturaSetores || [], aberturaGerentes: !!a.aberturaGerentes,
      aberturaContadores: !!a.aberturaContadores,
      roteiro: (a.roteiro || []).map((e) => ({
        descricao: String(e.descricao || '').trim().slice(0, 300), destino: e.destino || { tipo: 'livre', id: '', nome: '' },
        prazo: e.prazo || { tipo: 'sem', valor: 0 }, arquivar: !!e.arquivar,
        assinar: !!e.assinar, papel: String(e.papel || '').trim().slice(0, 60),
      })),
      campos: (a.campos || []).map((c) => ({
        id: c.id, rotulo: String(c.rotulo || '').trim().slice(0, 120), tipo: c.tipo || 'texto', obrigatorio: !!c.obrigatorio,
        opcoes: (c.opcoes || []).map((x) => String(x).trim()).filter(Boolean).slice(0, 30),
      })),
      atualizadoEm: ST(), atualizadoPor: usuario.uid,
    };
    // balancete mensal: o modelo da montagem (documentos, textos que os reconhecem e onde vai o carimbo)
    if (dados.layout === 'balancete' && a.montagem && RG.balancete) dados.montagem = RG.balancete.normalizarModelo(a.montagem);
    const b = db.batch();
    b.set(ref, dados);
    b.set(novoLog(), logDoc('assunto_salvo', `${a.id ? 'Alterou' : 'Cadastrou'} o assunto ${nome}`, { assuntoId: ref.id }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    return ref.id;
  }

  /** Cria o assunto das retenções da EFD-Reinf, com o roteiro e os prazos padrão (id fixo, não duplica). */
  async function instalarAssuntoReinf() {
    const { db, erro } = I();
    const ref = db.doc('assuntos/retencoes-reinf');
    try { if ((await ref.get({ source: 'server' })).exists) return { jaExistia: true, id: ref.id }; } catch (e) { throw erro(e); }
    return { jaExistia: false, id: await salvarAssunto(Object.assign(M.assuntoReinf(), { id: 'retencoes-reinf' })) };
  }

  /** Cria o assunto do balancete mensal assinado pelo ordenador (id fixo, não duplica). */
  async function instalarAssuntoBalancete() {
    const { db, erro } = I();
    const ref = db.doc('assuntos/' + M.ID_ASSUNTO_BALANCETE);
    try { if ((await ref.get({ source: 'server' })).exists) return { jaExistia: true, id: ref.id }; } catch (e) { throw erro(e); }
    return { jaExistia: false, id: await salvarAssunto(Object.assign(M.assuntoBalancete(), { id: M.ID_ASSUNTO_BALANCETE })) };
  }

  /** Cria o assunto "Processo geral" (id fixo, não duplica; se o contador o desativou, não o recria). */
  async function instalarAssuntoGeral() {
    const { db, erro } = I();
    const ref = db.doc('assuntos/' + M.ID_ASSUNTO_GERAL);
    try { if ((await ref.get({ source: 'server' })).exists) return { jaExistia: true, id: ref.id }; } catch (e) { throw erro(e); }
    return { jaExistia: false, id: await salvarAssunto(Object.assign(M.assuntoGeral(), { id: M.ID_ASSUNTO_GERAL })) };
  }

  /** Cria o assunto "Comunicações" (CI, ofício e despacho; id fixo, não duplica nem recria se o contador o desativou). */
  async function instalarAssuntoComunicacoes() {
    const { db, erro } = I();
    const ref = db.doc('assuntos/' + M.ID_ASSUNTO_COMUNICACOES);
    try { if ((await ref.get({ source: 'server' })).exists) return { jaExistia: true, id: ref.id }; } catch (e) { throw erro(e); }
    return { jaExistia: false, id: await salvarAssunto(Object.assign(M.assuntoComunicacoes(), { id: M.ID_ASSUNTO_COMUNICACOES })) };
  }

  const padraoVerificado = new Set();
  /**
   * Para o contador: garante, uma vez por sessão, que os assuntos padrão ("Processo geral" e "Comunicações") existam,
   * sem avisar nem falhar. Se o contador os desativou ou editou, não são recriados.
   */
  function garantirAssuntoGeral(assuntos) {
    if (!RG.nuvem.ehMaster() || !assuntos) return;
    [[M.ID_ASSUNTO_GERAL, instalarAssuntoGeral], [M.ID_ASSUNTO_COMUNICACOES, instalarAssuntoComunicacoes]].forEach(([id, instalar]) => {
      if (padraoVerificado.has(id)) return;
      padraoVerificado.add(id);
      if (assuntos.some((a) => a.id === id)) return;
      instalar().catch(() => { padraoVerificado.delete(id); });
    });
  }

  RG.fluxos = {
    TIPOS, ACOES, TIPOS_ENCAM,
    situacao, rotuloNumero, identificacao, rotuloTramite, nomeArquivo, avulsa, tipoDoc, proximoNumeroDoc, numeroDocUsado, registrarNumerosAntigos, minhasUGs, avaliar, pode, ultimoEncaminhamento,
    pastaPessoal, pastaSetor, prazoVigente,
    setoresDoUsuario, montarDiretorio, destinosPossiveis, expandir, nomesCom,
    sugerirProximo, destinosDaResposta, resolverDestino,
    assinarFluxos, assinarFluxo, assinarTramites, assinarArquivos, assinarVistas, assinarSetores, assinarAssuntos,
    criarProcesso, salvarConteudo, descartarRascunho,
    assinarHomologacao, definirHomologacao, motivoNaoExcluir, excluirProcesso, excluirProcessos, zerarNumeracao, limparHomologacao,
    processosDoSetor, excluirSetor, tramitar, receber, situacaoRecebimento, recebimentosPendentes,
    assinarDocumento, codigoParaAssinar, carimbarDocumento, retirarCarimbo, pedirAssinatura, assinaturasPendentes, normalizarPedidos,
    assinarModelosCarimbo, salvarModeloCarimbo, instalarModelosCarimbo, lerConferencia,
    assinarCarimboPessoal, lerCarimboPessoal, assinarCarimbosPessoais, salvarCarimboPessoal, salvarCarimboOrdenador, carimboDoOrdenador,
    marcarVisto, marcarLido, marcarLidos, favoritar, arquivarParaMim, arquivarNoSetor,
    anexar, limiteAnexo, removerAnexo, lerAnexo, cadeiaIcp, anexarVersaoIcp, verificarSelos,
    salvarSetor, sincronizarSetor, trocarPessoa, processosPessoais, salvarAssunto, instalarAssuntoReinf, instalarAssuntoGeral, instalarAssuntoComunicacoes, garantirAssuntoGeral,
    instalarAssuntoBalancete, lerFluxo, lerTramites, lerArquivos,
  };
})(window.RG = window.RG || {});
