/*
 * Listas suspensas do formulário das comunicações (CI, ofício e despacho): as opções vêm dos setores, das UGs e das
 * pessoas cadastradas, mais as fórmulas de costume (RG.fluxosModelos.SUGESTOES_COM). Em todas é possível escrever outro
 * texto (RG.fluxosUI.listaOuTexto). Cada opção é { valor (o texto que vai ao documento), rotulo, grupo, dados }.
 *
 * est = { setores, ugs } (como na página do processo); u = usuário conectado.
 *
 * RG.comunicacaoListas = { pessoas, de, para, destinatario, cargos, orgaos, interessado, locais, assina, simples, acharPessoa }
 */
(function (RG) {
  'use strict';
  const F = RG.fluxos;
  const M = RG.fluxosModelos;
  const pt = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { sensitivity: 'base' });
  const juntar = (...x) => x.filter(Boolean).join(' – ');
  const ativos = (l) => (l || []).filter((x) => x.ativo !== false);
  const unicos = (l) => { const v = new Set(); return l.filter((x) => x.valor && !v.has(x.valor) && v.add(x.valor)); };
  const simples = (l, grupo) => l.map((x) => ({ valor: x, grupo }));

  const setoresAtivos = (est) => ativos(est.setores).slice().sort((a, b) => pt(a.nome, b.nome));
  const ugsAtivas = (est) => ativos(est.ugs).slice().sort((a, b) => pt(a.nome, b.nome));

  /** Pessoas com login: membros dos setores, contadores, gerentes de GAF e ordenadores: [{ uid, nome, cargo, setor, orgao, ordenador }]. */
  function pessoas(est) {
    const ugs = ugsAtivas(est);
    return [...F.montarDiretorio(ativos(est.setores), ugs).values()].map((p) => {
      const ugOrd = ugs.find((g) => g.ordenadorUid === p.uid);
      return {
        uid: p.uid, nome: p.nome, setor: p.setores[0] || '', ordenador: !!ugOrd,
        // o ordenador é tratado pelo cargo que tem na UG (por exemplo, Secretário Municipal)
        cargo: (ugOrd && ugOrd.ordenadorCargo) || p.cargo || '', orgao: ugOrd ? ugOrd.nome : p.setores[0] || '',
      };
    }).sort((a, b) => pt(a.nome, b.nome));
  }

  /** “Setor – Nome”, como se escreve no De e no Para da CI (sem setor, o órgão ou o cargo). */
  const setorNome = (p) => juntar(p.setor || p.orgao || p.cargo, p.nome);

  function de(est, u) {
    const meus = F.setoresDoUsuario(est.setores || [], u.uid);
    const outros = setoresAtivos(est).filter((s) => !meus.some((m) => m.id === s.id));
    return unicos([].concat(
      ...meus.map((s) => [{ valor: juntar(s.nome, u.nome), grupo: 'Meus setores' }, { valor: s.nome, grupo: 'Meus setores' }]),
      outros.map((s) => ({ valor: s.nome, grupo: 'Outros setores' })),
      pessoas(est).filter((p) => p.uid !== u.uid).map((p) => ({ valor: setorNome(p), grupo: 'Pessoas' }))));
  }

  function para(est, u) {
    return unicos([].concat(
      setoresAtivos(est).map((s) => ({ valor: s.nome, grupo: 'Setores', dados: { tipo: 'setor', id: s.id } })),
      pessoas(est).filter((p) => p.uid !== u.uid).map((p) => ({ valor: setorNome(p), grupo: 'Pessoas', dados: { tipo: 'usuario', id: p.uid } }))));
  }

  const rotuloPessoa = (p) => juntar(p.nome, p.cargo);

  /** Destinatário do ofício: a escolha preenche também o cargo e o órgão. */
  function destinatario(est, u) {
    const l = pessoas(est).filter((p) => p.uid !== u.uid);
    const op = (grupo) => (p) => ({ valor: p.nome, rotulo: rotuloPessoa(p), grupo, dados: { tipo: 'usuario', id: p.uid, cargo: p.cargo, orgao: p.orgao } });
    return unicos(l.filter((p) => p.ordenador).map(op('Ordenadores de despesa')).concat(l.filter((p) => !p.ordenador).map(op('Pessoas dos setores e das UGs'))));
  }

  function cargos(est) {
    const cad = [...new Set(pessoas(est).map((p) => p.cargo).filter(Boolean))].sort(pt);
    return unicos(simples(cad, 'Cargos cadastrados').concat(simples(M.SUGESTOES_COM.cargo, 'Outros cargos')));
  }

  function orgaos(est) {
    return unicos([].concat(simples(ugsAtivas(est).map((g) => g.nome), 'Unidades gestoras'), simples(setoresAtivos(est).map((s) => s.nome), 'Setores'),
      simples(M.SUGESTOES_COM.orgao, 'Outros órgãos')));
  }

  function interessado(est) {
    return unicos([].concat(simples(ugsAtivas(est).map((g) => g.nome), 'Unidades gestoras'), simples(setoresAtivos(est).map((s) => s.nome), 'Setores'),
      simples(pessoas(est).map((p) => p.nome), 'Pessoas')));
  }

  /** O último local digitado também entra na lista. */
  function locais() {
    const usado = String(RG.storage.getPref('despacho-local', '') || '').trim();
    return unicos(simples(M.SUGESTOES_COM.local.concat(usado ? [usado] : [])));
  }

  /** Quem assina: a escolha preenche o cargo e guarda o login (uid), para a assinatura na plataforma. cargoMeu: o do setor escolhido. */
  function assina(est, u, cargoMeu) {
    const l = pessoas(est).filter((p) => p.uid !== u.uid);
    const eu = pessoas(est).find((p) => p.uid === u.uid) || { uid: u.uid, nome: u.nome, cargo: '' };
    const cargo = cargoMeu || eu.cargo;
    const op = (grupo) => (p) => ({ valor: p.nome, rotulo: rotuloPessoa(p), grupo, dados: { uid: p.uid, cargo: p.cargo } });
    // quem só tem o nome na UG (sem login) também aparece: assina à mão
    const semLogin = ugsAtivas(est).filter((g) => g.ordenadorNome && !g.ordenadorUid)
      .map((g) => ({ valor: g.ordenadorNome, rotulo: juntar(g.ordenadorNome, g.ordenadorCargo || 'Ordenador de despesa', 'sem login'), grupo: 'Ordenadores de despesa', dados: { uid: '', cargo: g.ordenadorCargo || 'Ordenador de despesa' } }));
    return unicos([{ valor: u.nome, rotulo: juntar(u.nome, cargo), grupo: 'Eu', dados: { uid: u.uid, cargo } }].concat(
      l.filter((p) => p.ordenador).map(op('Ordenadores de despesa')), semLogin, l.filter((p) => !p.ordenador).map(op('Pessoas dos setores e das UGs'))));
  }

  /** Pessoa com login que tem este uid ou, sem ele, este nome (sem acento nem maiúsculas); null se não há ou se há duas. */
  function acharPessoa(est, u, uid, nome) {
    const k = RG.icp ? RG.icp.chaveNome : (t) => String(t || '').trim().toUpperCase();
    if (!k(nome)) return null;
    const l = pessoas(est).some((p) => p.uid === u.uid) ? pessoas(est) : pessoas(est).concat({ uid: u.uid, nome: u.nome, cargo: '' });
    const p = uid && l.find((x) => x.uid === uid);
    // o login só vale enquanto o nome impresso é o dele
    if (p && k(p.nome) === k(nome)) return p;
    if (k(u.nome) === k(nome)) return l.find((x) => x.uid === u.uid);
    const iguais = l.filter((x) => k(x.nome) === k(nome));
    return iguais.length === 1 ? iguais[0] : null;
  }

  RG.comunicacaoListas = { pessoas, de, para, destinatario, cargos, orgaos, interessado, locais, assina, simples, acharPessoa };
})(window.RG = window.RG || {});
