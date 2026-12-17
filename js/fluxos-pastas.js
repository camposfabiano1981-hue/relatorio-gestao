/*
 * Pastas personalizadas das caixas dos Fluxos, como no FlowDocs: cada caixa (a pessoal e a de cada setor) pode ter
 * pastas e subpastas. A pasta pode ter triagem automática (assunto, unidade gestora e remetente inicial): o processo
 * que está na Caixa de Entrada e combina com ela vai direto para a pasta. Também se move o processo à mão (Mover para
 * ou arrastando). Quando alguém de fora da caixa acrescenta informação a um processo guardado numa pasta, ele volta
 * para a Caixa de Entrada.
 *
 * Gravação (regras em firestore.rules): pastasUsuario/{uid} (a própria pessoa) e pastasSetor/{sid} (o contador cria
 * as pastas; os membros do setor só guardam os processos que movem). A pasta de cada processo é calculada aqui, no
 * navegador, como as demais pastas das caixas (F.pastaPessoal, F.pastaSetor).
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const N = RG.nuvem;
  const F = RG.fluxos;
  const UI = RG.ui;
  const X = RG.fluxosUI;
  const { por } = X;

  const MAX_PASTAS = 60;
  const MAX_NIVEL = 3;
  const vazio = () => ({ pastas: [], colocados: {} });
  const lista = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);
  const ALFA = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const novoId = () => 'p' + Array.from({ length: 8 }, () => ALFA[Math.floor(Math.random() * ALFA.length)]).join('');

  // ---------- Dados ----------

  /** caixa = 'pessoal' ou 'setor:<id>' (os mesmos nomes da tela das caixas). */
  function docDaCaixa(caixa) {
    const { db } = N.interno();
    return caixa === 'pessoal' ? db.doc('pastasUsuario/' + N.usuario().uid) : db.doc('pastasSetor/' + String(caixa).slice(6));
  }

  const limparPasta = (p) => ({
    id: String(p.id), nome: String(p.nome || '').trim().slice(0, 60), superior: String(p.superior || ''),
    assuntos: lista(p.assuntos).slice(0, 50), ugs: lista(p.ugs).slice(0, 100), remetentes: lista(p.remetentes).slice(0, 50),
    manual: p.manual === true,
  });

  function normalizar(d) {
    const c = vazio();
    if (d && Array.isArray(d.pastas)) c.pastas = d.pastas.filter((p) => p && p.id && p.nome).map(limparPasta);
    if (d && d.colocados && typeof d.colocados === 'object' && !Array.isArray(d.colocados)) c.colocados = d.colocados;
    const ids = new Set(c.pastas.map((p) => p.id));
    c.pastas.forEach((p) => { if (p.superior && !ids.has(p.superior)) p.superior = ''; });
    return c;
  }

  function assinar(caixa, cb, falha) {
    return docDaCaixa(caixa).onSnapshot((s) => cb(normalizar(s.exists ? s.data() : null)), (e) => falha && falha(N.mensagem(e), e));
  }

  async function ler(caixa) {
    const { erro } = N.interno();
    try { const s = await docDaCaixa(caixa).get(); return normalizar(s.exists ? s.data() : null); } catch (e) { throw erro(e); }
  }

  async function salvarPastas(caixa, pastas) {
    const { usuario, ST, erro } = N.interno();
    try { await docDaCaixa(caixa).set({ pastas: pastas.map(limparPasta), atualizadoEm: ST(), atualizadoPor: usuario.uid }, { merge: true }); } catch (e) { throw erro(e); }
  }

  /** Guarda os processos na pasta (ou na Caixa de Entrada: destino 'entrada'), com o número do trâmite atual. */
  async function mover(caixa, fluxos, destino) {
    const { usuario, ST, erro } = N.interno();
    const colocados = {};
    fluxos.forEach((f) => { colocados[f.id] = { p: destino, s: f.seq || 0 }; });
    try { await docDaCaixa(caixa).set({ colocados, atualizadoEm: ST(), atualizadoPor: usuario.uid }, { merge: true }); } catch (e) { throw erro(e); }
  }

  /** Esquece os processos movidos que já foram arquivados (a lista não cresce sem fim). Só os visíveis na lista. */
  async function limpar(caixa, cfg, fluxos, base) {
    const porId = new Map((fluxos || []).map((f) => [f.id, f]));
    const fora = Object.keys(cfg.colocados || {}).filter((id) => porId.has(id) && base(porId.get(id)) === 'arquivados');
    if (!fora.length) return 0;
    const { usuario, ST, FV } = N.interno();
    const colocados = {};
    fora.slice(0, 400).forEach((id) => { colocados[id] = FV().delete(); });
    try { await docDaCaixa(caixa).set({ colocados, atualizadoEm: ST(), atualizadoPor: usuario.uid }, { merge: true }); } catch (e) { return 0; }
    return fora.length;
  }

  // ---------- Árvore e triagem ----------

  /** Pastas na ordem da árvore (cada pasta seguida das suas subpastas), com o nível (1 a 3) e o caminho de ids. */
  function arvore(pastas) {
    const out = [];
    const visita = (sup, nivel, caminho) => pastas.filter((p) => (p.superior || '') === sup).forEach((p) => {
      if (caminho.includes(p.id) || nivel > MAX_NIVEL) return;
      out.push({ pasta: p, nivel, caminho: caminho.concat(p.id) });
      visita(p.id, nivel + 1, caminho.concat(p.id));
    });
    visita('', 1, []);
    return out;
  }

  /** Ids da pasta e de todas as subpastas dela. */
  function subarvore(pastas, id) {
    return new Set(arvore(pastas).filter((x) => x.caminho.includes(id)).map((x) => x.pasta.id));
  }

  /** Níveis abaixo da pasta (0 = sem subpastas). */
  function altura(pastas, id) {
    const a = arvore(pastas);
    const eu = a.find((x) => x.pasta.id === id);
    if (!eu) return 0;
    return Math.max(0, ...a.filter((x) => x.caminho.includes(id)).map((x) => x.nivel - eu.nivel));
  }

  const CRITERIOS = [['remetentes', (f) => f.criadoPor], ['assuntos', (f) => f.assuntoId], ['ugs', (f) => f.ugId]];
  const temTriagem = (p) => CRITERIOS.some(([c]) => (p[c] || []).length);

  /**
   * Pasta da triagem automática: a subpasta só recebe o que também combina com as pastas de cima; os critérios de
   * tipos diferentes valem juntos e, no mesmo tipo, basta um. Se combinar com várias, vale a que tem mais critérios
   * preenchidos (contando os das pastas de cima); empatando, a primeira da lista.
   */
  function triar(f, pastas) {
    const porId = new Map(pastas.map((p) => [p.id, p]));
    let melhor = null, nota = 0;
    arvore(pastas).forEach(({ pasta, caminho }) => {
      let n = 0;
      for (const id of caminho) {
        const p = porId.get(id);
        for (const [campo, valor] of CRITERIOS) {
          const l = p[campo] || [];
          if (!l.length) continue;
          if (!l.includes(valor(f))) return;
          n++;
        }
      }
      if (n > nota) { melhor = pasta.id; nota = n; }
    });
    return melhor;
  }

  /**
   * Pasta personalizada de um processo que está na Caixa de Entrada da caixa. cfg = { pastas, colocados };
   * gente = quem é da caixa (a pessoa ou os membros do setor). Devolve { pasta: id ou 'entrada', voltou: id da pasta
   * de onde a informação nova o trouxe de volta }.
   *  1. Movido à mão: fica na pasta escolhida (a Caixa de Entrada escolhida vale até o processo chegar de novo).
   *  2. Sem isso, a triagem automática.
   *  3. Informação acrescentada por alguém de fora da caixa depois de o processo ir para a pasta: volta à entrada.
   */
  function pastaDe(f, cfg, gente) {
    const ids = new Set(cfg.pastas.map((p) => p.id));
    const mv = f.mov && Number.isInteger(f.mov.seq) ? f.mov : null;
    const novidade = mv && mv.tipo === 'info' && !(gente || []).includes(mv.uid) ? mv.seq : 0;
    const chegada = mv && mv.tipo === 'chegada' ? mv.seq : 0;
    let r = (cfg.colocados || {})[f.id];
    if (r && (typeof r.p !== 'string' || !Number.isInteger(r.s))) r = null;
    if (r && r.p === 'entrada' && r.s < chegada) r = null; // chegou de novo: a triagem volta a valer
    const destino = r ? (r.p !== 'entrada' && ids.has(r.p) ? r.p : 'entrada') : (triar(f, cfg.pastas) || 'entrada');
    if (destino !== 'entrada' && novidade > (r ? r.s : 0)) return { pasta: 'entrada', voltou: destino, manual: r };
    return { pasta: destino, voltou: null, manual: r };
  }

  /**
   * Explica, para um processo da Caixa de Entrada de uma caixa (ou de uma pasta dela), onde ele está e por quê, e o
   * resultado da triagem em cada pasta. Devolve { resumo, pastas: [{ nome, nivel, texto, entra }] }.
   */
  function explicar(f, cfg, gente, o) {
    const nm = nomes(o);
    const porId = new Map(cfg.pastas.map((p) => [p.id, p]));
    const sit = pastaDe(f, cfg, gente);
    const vencedora = triar(f, cfg.pastas);
    const doProcesso = {
      assuntos: `o assunto do processo é “${f.assuntoNome || nm.assunto(f.assuntoId)}”`,
      ugs: f.ugId ? `a UG do processo é ${nm.ug(f.ugId)}` : 'o processo não tem UG (só as retenções da EFD-Reinf têm)',
      remetentes: `o processo foi aberto por ${f.criadoPorNome || nm.pessoa(f.criadoPor)}`,
    };
    const pede = {
      assuntos: (l) => (l.length > 1 ? 'os assuntos ' : 'o assunto ') + l.map((id) => `“${nm.assunto(id)}”`).join(' ou '),
      ugs: (l) => (l.length > 1 ? 'as UGs ' : 'a UG ') + l.map(nm.ug).join(' ou '),
      remetentes: (l) => 'aberto por ' + l.map(nm.pessoa).join(' ou '),
    };
    const pastas = arvore(cfg.pastas).map(({ pasta, nivel, caminho }) => {
      const falhas = [];
      let n = 0;
      caminho.forEach((id) => {
        const p = porId.get(id);
        CRITERIOS.forEach(([campo, valor]) => {
          const l = p[campo] || [];
          if (!l.length) return;
          if (l.includes(valor(f))) { n++; return; }
          falhas.push(`${doProcesso[campo]}, e ${p.id === pasta.id ? 'a pasta' : `a pasta de cima “${p.nome}”`} pede ${pede[campo](l)}`);
        });
      });
      let texto, entra = false;
      if (falhas.length) texto = 'Não entra: ' + falhas.join('; ') + '.';
      else if (!n) texto = pasta.manual ? 'Pasta de organização manual: só recebe o que for movido à mão.' : 'Sem critério de triagem: nenhum processo entra sozinho. Edite a pasta e marque o assunto.';
      else if (pasta.id === vencedora) { entra = true; texto = 'Combina com a triagem.'; }
      else texto = `Combina, mas vale a pasta “${nomeDaPasta(cfg.pastas, vencedora)}”, que tem mais critérios ou vem antes na lista.`;
      return { nome: pasta.nome, nivel, texto, entra };
    });
    const r = sit.manual;
    let resumo;
    if (sit.voltou) resumo = `Estava na pasta “${nomeDaPasta(cfg.pastas, sit.voltou)}” e voltou para a Caixa de Entrada porque alguém de fora da caixa acrescentou informação. Use “devolver à pasta” para guardá-lo de novo.`;
    else if (r && r.p === 'entrada') resumo = 'Foi movido à mão para a Caixa de Entrada e fica nela até chegar de novo (novo encaminhamento ou resposta). Para usar a triagem, mova-o para a pasta.';
    else if (r && sit.pasta !== 'entrada') resumo = `Foi movido à mão para a pasta “${nomeDaPasta(cfg.pastas, sit.pasta)}” (o movimento manual vale mais que a triagem).`;
    else if (r) resumo = 'Tinha sido movido à mão para uma pasta que foi excluída; por isso voltou para a Caixa de Entrada.';
    else if (sit.pasta !== 'entrada') resumo = `Está na pasta “${nomeDaPasta(cfg.pastas, sit.pasta)}” pela triagem automática.`;
    else resumo = 'Está na Caixa de Entrada porque não combina com a triagem de nenhuma pasta. Veja abaixo o motivo em cada pasta.';
    return { resumo, pastas };
  }

  /** Diálogo "Por que este processo está aqui?". Devolve true se a pessoa pediu para editar as pastas. */
  async function porQue(f, cfg, gente, o) {
    const x = explicar(f, cfg, gente, o);
    const r = await UI.dialogo({
      titulo: 'Por que este processo está aqui?', largo: true,
      corpo: [
        h('p', {}, h('strong', {}, F.rotuloNumero(f) + ' – ' + f.titulo)),
        h('p', { class: 'help' }, [f.assuntoNome ? 'Assunto: ' + f.assuntoNome : '', f.ugId ? 'UG: ' + (f.ugSigla || f.ugNome || f.ugId) : 'Sem UG', f.criadoPorNome ? 'aberto por ' + f.criadoPorNome : ''].filter(Boolean).join(' · ')),
        h('div', { class: 'notice info' }, x.resumo),
        h('h3', { class: 'dlg-sub' }, 'Triagem em cada pasta desta caixa'),
        h('ul', { class: 'porque-lista' }, x.pastas.map((p) => h('li', { class: p.entra ? 'entra' : 'fora', style: p.nivel > 1 ? `margin-left:${(p.nivel - 1) * 20}px` : null },
          h('span', { class: 'porque-marca', 'aria-hidden': 'true' }, p.entra ? '✓' : '✗'), h('div', {}, h('strong', {}, p.nome), h('div', { class: 'help' }, p.texto))))),
        o.podeEditar ? null : h('p', { class: 'help' }, 'As pastas da caixa do setor são criadas e alteradas pelo contador.'),
      ],
      botoes: [{ rotulo: 'Fechar', valor: null }].concat(o.podeEditar ? [{ rotulo: 'Editar as pastas', valor: 'pastas', primario: true }] : []),
    });
    return !!(r && r.valor === 'pastas');
  }

  const nomeDaPasta = (pastas, id) => {
    const a = arvore(pastas).find((x) => x.pasta.id === id);
    if (!a) return '';
    return a.caminho.map((i) => (pastas.find((p) => p.id === i) || {}).nome).join(' › ');
  };

  // ---------- Telas: gerenciar as pastas de uma caixa ----------

  function nomes(o) {
    const dir = F.montarDiretorio(o.setores || [], o.ugs || []);
    return {
      assunto: (id) => ((o.assuntos || []).find((a) => a.id === id) || {}).nome || id,
      ug: (id) => { const g = (o.ugs || []).find((x) => x.id === id); return g ? g.sigla || g.nome : id; },
      pessoa: (id) => (dir.get(id) || {}).nome || id,
      dir,
    };
  }

  function resumoCriterios(p, nm) {
    const partes = [];
    if (p.assuntos.length) partes.push((p.assuntos.length > 1 ? 'assuntos ' : 'assunto ') + p.assuntos.map(nm.assunto).join(' ou '));
    if (p.ugs.length) partes.push((p.ugs.length > 1 ? 'UGs ' : 'UG ') + p.ugs.map(nm.ug).join(' ou '));
    if (p.remetentes.length) partes.push('aberto por ' + p.remetentes.map(nm.pessoa).join(' ou '));
    if (partes.length) return 'Triagem: ' + partes.join(' e ');
    return p.manual ? 'Sem triagem automática: pasta de organização manual (Mover para ou arrastar)'
      : 'Sem critério de triagem: nenhum processo entra sozinho nesta pasta. Clique em Editar e marque o assunto.';
  }
  /** Assuntos marcados na pasta cujos processos não têm UG (todos menos as retenções), quando a pasta também pede UG. */
  const assuntosSemUG = (p, assuntos) => ((p.ugs || []).length
    ? (p.assuntos || []).map((id) => (assuntos || []).find((a) => a.id === id)).filter((a) => a && a.layout !== 'retencoes_reinf') : []);
  const nomesAssuntos = (l) => (l.length > 1 ? 'dos assuntos ' + l.map((a) => `“${a.nome}”`).join(' e ') : `do assunto “${l[0].nome}”`);
  /** Pasta sem critério e sem a escolha de "organização manual" (criada antes do aviso, ou por engano). */
  const semCriterio = (p) => !temTriagem(p) && !p.manual;
  /** Texto da triagem de uma pasta ("Triagem: assunto X e UG Y"), para as telas das caixas. o = { assuntos, ugs, setores }. */
  const descreverTriagem = (p, o) => resumoCriterios(limparPasta(p), nomes(o));

  /** O processo combina com os critérios da pasta e das pastas de cima? (Pasta sem critério não combina com nada.) */
  function combina(f, pastas, id) {
    const a = arvore(pastas).find((x) => x.pasta.id === id);
    if (!a) return false;
    const porId = new Map(pastas.map((p) => [p.id, p]));
    let n = 0;
    for (const pid of a.caminho) {
      const p = porId.get(pid);
      for (const [campo, valor] of CRITERIOS) {
        const l = p[campo] || [];
        if (!l.length) continue;
        if (!l.includes(valor(f))) return false;
        n++;
      }
    }
    return n > 0;
  }

  /** Para onde vai o processo, pelo destino de uma etapa do roteiro (texto). */
  function descreverDestino(d, nm, setores) {
    switch (d.tipo) {
      case 'ug_contador': return 'o contador responsável pela UG do processo, na caixa pessoal dele';
      case 'ug_gerentes': return 'os gerentes de GAF da UG do processo, na caixa pessoal de cada um';
      case 'usuario': return `${d.nome || nm.pessoa(d.id)}, na caixa pessoal`;
      case 'solicitante': return 'quem abriu o processo, na caixa pessoal';
      case 'anterior': return 'quem encaminhou por último, na caixa pessoal';
      case 'setor': { const s = (setores || []).find((x) => x.id === d.id); return `o setor ${s ? s.nome : d.nome || d.id}`; }
      default: return '';
    }
  }

  /**
   * Avisos sobre o roteiro dos assuntos marcados numa pasta, quando ele manda os processos para outra caixa: na caixa de
   * um setor, se nenhuma etapa tem o setor como destino e a primeira manda a uma pessoa ou a outro setor (as retenções,
   * por exemplo, vão ao contador da UG, na caixa pessoal dele); na caixa pessoal, se todas as etapas mandam a setores.
   * o = { caixa, assuntos, setores, ugs }. Devolve uma lista de textos.
   */
  function avisosRoteiro(assuntoIds, o) {
    const caixa = o.caixa || '';
    const sid = caixa.startsWith('setor:') ? caixa.slice(6) : '';
    if (!sid && caixa !== 'pessoal') return [];
    const nm = nomes(o);
    return (assuntoIds || []).map((id) => (o.assuntos || []).find((a) => a.id === id)).filter(Boolean).map((a) => {
      const rot = (a.roteiro || []).filter((e) => e && e.destino && e.destino.tipo);
      if (!rot.length || rot[0].destino.tipo === 'livre') return null;
      const vai = descreverDestino(rot[0].destino, nm, o.setores);
      if (sid) {
        if (rot.some((e) => e.destino.tipo === 'setor' && e.destino.id === sid)) return null;
        return `Pelo roteiro, os processos do assunto “${a.nome}” vão para ${vai}, e não para a caixa deste setor: só entram nesta pasta `
          + 'os que alguém enviar ao setor. Para recebê-los aqui, mude o destino da etapa para este setor (página Assuntos); '
          + 'ou crie a pasta na caixa pessoal de quem os recebe (“⚙ Pastas” em “Minha caixa”).';
      }
      if (!rot.every((e) => e.destino.tipo === 'setor')) return null;
      return `Pelo roteiro, os processos do assunto “${a.nome}” vão para ${vai}, e não para a sua caixa pessoal: aparecem na caixa do setor, `
        + 'cujas pastas o contador organiza em Setores › Pastas.';
    }).filter(Boolean);
  }

  /** Caixas de marcar (o FormData do diálogo guarda só um valor por nome, então são lidas direto do formulário). */
  function marcas(classe, itens, marcados) {
    if (!itens.length) return h('p', { class: 'help' }, 'Nenhum cadastrado.');
    return h('div', { class: 'lista-checks marcas ' + classe }, itens.map(([id, rotulo, detalhe]) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: id, checked: marcados.includes(id) || null }), h('span', {}, rotulo, detalhe ? h('small', {}, ' ' + detalhe) : null))));
  }
  const marcados = (form, classe) => [...form.querySelectorAll(`.marcas.${classe} input:checked`)].map((x) => x.value);

  /** Diálogo de uma pasta (nova ou existente). Devolve a pasta alterada ou null. */
  async function editarPasta(p, todas, o) {
    const nm = nomes(o);
    const proibidas = subarvore(todas, p.id);
    const alt = altura(todas, p.id);
    const supOpcoes = arvore(todas).filter((x) => !proibidas.has(x.pasta.id) && x.nivel + 1 + alt <= MAX_NIVEL);
    const assuntos = (o.assuntos || []).filter((a) => a.ativo !== false || p.assuntos.includes(a.id))
      .map((a) => [a.id, a.nome, a.ativo === false ? '(inativo)' : '']);
    const ugs = (o.ugs || []).filter((g) => g.ativo !== false || p.ugs.includes(g.id))
      .map((g) => [g.id, g.sigla ? `${g.sigla} – ${g.nome}` : g.nome, g.ativo === false ? '(inativa)' : '']);
    const pessoas = [...nm.dir.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt'))
      .map((x) => ({ tipo: 'usuario', id: x.uid, nome: x.nome, detalhe: [x.cargo, x.setores.join(', ')].filter(Boolean).join(' · ') }));
    const remet = X.seletorDestinos(pessoas, p.remetentes.map((id) => ({ tipo: 'usuario', id, nome: nm.pessoa(id) })),
      { rotulo: 'Remetente inicial', dica: 'Digite o nome de quem abre o processo…', vazio: 'Qualquer pessoa.', max: 50 });
    // o roteiro do assunto pode mandar os processos a outra caixa (as retenções vão ao contador da UG, na caixa pessoal)
    const $rot = h('div', { class: 'avisos-roteiro' });
    const mostrarRoteiro = (ids) => { $rot.innerHTML = ''; por($rot, avisosRoteiro(ids, o).map((t) => h('p', { class: 'help aviso-inline' }, t))); };
    mostrarRoteiro(p.assuntos);

    let res = null;
    const r = await UI.dialogo({
      titulo: p.nome ? `Pasta “${p.nome}”` : 'Nova pasta', largo: true,
      corpo: [
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Nome da pasta'), h('input', { name: 'nome', maxlength: 60, required: true, value: p.nome, placeholder: 'Ex.: EFD-Reinf' })),
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Dentro da pasta'),
          h('select', { name: 'superior' }, h('option', { value: '' }, '(nenhuma: pasta principal)'),
            supOpcoes.map((x) => h('option', { value: x.pasta.id, selected: x.pasta.id === p.superior || null }, '— '.repeat(x.nivel - 1) + x.pasta.nome)))),
        h('h3', { class: 'dlg-sub' }, 'Triagem automática'),
        h('p', { class: 'help' }, 'Os processos da Caixa de Entrada que combinam com os critérios abaixo vão direto para esta pasta, inclusive os que já estão nela. Para separar um processo rotineiro, marque o assunto dele (se ele é aberto como “Processo geral”, cadastre antes um assunto próprio na página Assuntos). Critérios de tipos diferentes valem juntos (por exemplo, o assunto e a UG); dentro de um mesmo tipo, basta um. A subpasta só recebe o que também combina com a pasta de cima.'),
        h('div', { class: 'field full', onchange: (e) => mostrarRoteiro(marcados(e.currentTarget, 'm-assuntos')) },
          h('span', { class: 'lbl' }, 'Assuntos'), marcas('m-assuntos', assuntos, p.assuntos), $rot),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Unidades gestoras do processo'), marcas('m-ugs', ugs, p.ugs),
          h('p', { class: 'help' }, 'Só os processos das retenções da EFD-Reinf têm UG. Os demais (formulário livre, como o relatório do almoxarifado, e as comunicações) não têm: para eles, deixe as UGs em branco.')),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Remetente inicial (quem abriu o processo)'), remet.el),
        h('label', { class: 'check full' }, h('input', { type: 'checkbox', name: 'manual', checked: (p.manual && !temTriagem(p)) || null }),
          h('span', {}, 'Pasta só para organização manual, sem triagem automática', h('small', {}, ' (os processos entram nela por “Mover para” ou arrastando)'))),
      ],
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Aplicar', valor: 'ok', primario: true, enviar: true }],
      validar: (d, form) => {
        const nome = String(d.nome || '').trim().replace(/\s+/g, ' ');
        if (!nome) return 'Informe o nome da pasta.';
        const superior = d.superior || '';
        const igual = todas.find((x) => x.id !== p.id && (x.superior || '') === superior && x.nome.toLowerCase() === nome.toLowerCase());
        if (igual) return `Já existe a pasta “${igual.nome}” neste nível. Escolha outro nome.`;
        const crit = { assuntos: marcados(form, 'm-assuntos'), ugs: marcados(form, 'm-ugs'), remetentes: remet.valor().map((x) => x.id) };
        const tem = crit.assuntos.length || crit.ugs.length || crit.remetentes.length;
        // a UG só existe nos processos das retenções: com UG marcada, os de outro formato nunca entrariam na pasta
        const semUG = assuntosSemUG(crit, o.assuntos);
        if (semUG.length) {
          return `Os processos ${nomesAssuntos(semUG)} não têm UG (só as retenções da EFD-Reinf têm). Com UG marcada, eles nunca entrariam nesta pasta: desmarque as UGs.`;
        }
        const manual = !!(form.querySelector('input[name=manual]') || {}).checked;
        if (!tem && !manual) {
          return 'Nenhum critério de triagem marcado: assim, nenhum processo vai sozinho para esta pasta. Marque o assunto do processo '
            + '(ou a UG, ou quem o abre). Se a pasta for só para organizar à mão, marque “Pasta só para organização manual”.';
        }
        res = limparPasta(Object.assign({ id: p.id, nome, superior, manual: !tem && manual }, crit));
        return null;
      },
    });
    return r ? res : null;
  }

  /**
   * Diálogo para criar, editar, ordenar e excluir as pastas de uma caixa. o = { caixa, rotulo, pastas, assuntos, ugs,
   * setores, contar(ids) → número de processos nessas pastas (opcional) }. Grava ao confirmar. Devolve true se gravou.
   */
  async function gerenciar(o) {
    let todas = (o.pastas || []).map((p) => limparPasta(p));
    const nm = nomes(o);
    const $arv = h('div', { class: 'pastas-arvore' });
    const $n = h('span', { class: 'help' });

    function trocar(a, b) {
      const i = todas.indexOf(a), j = todas.indexOf(b);
      todas[i] = b; todas[j] = a;
      desenhar();
    }

    async function editar(p) {
      const novo = await editarPasta(p, todas, o);
      if (!novo) return;
      const i = todas.findIndex((x) => x.id === p.id);
      if (i >= 0) {
        // mudou de pasta de cima: vai para o fim das irmãs novas
        if (todas[i].superior !== novo.superior) { todas.splice(i, 1); todas.push(novo); } else todas[i] = novo;
      } else todas.push(novo);
      desenhar();
    }

    async function excluir(p) {
      const ids = subarvore(todas, p.id);
      const subs = ids.size - 1;
      const n = o.contar ? o.contar(ids) : null;
      const ok = await UI.confirmar([
        `Excluir a pasta “${p.nome}”${subs ? ` e ${subs === 1 ? 'a subpasta dela' : `as ${subs} subpastas dela`}` : ''}?`,
        n ? `${n === 1 ? 'O processo que está nela volta' : `Os ${n} processos que estão nela voltam`} para a Caixa de Entrada (ou para outra pasta cuja triagem os inclua).`
          : 'Os processos que estiverem nela voltam para a Caixa de Entrada (ou para outra pasta cuja triagem os inclua).',
        'A exclusão só vale quando você clicar em “Salvar as pastas”.',
      ], { titulo: 'Excluir pasta', ok: 'Excluir', perigo: true });
      if (!ok) return;
      todas = todas.filter((x) => !ids.has(x.id));
      desenhar();
    }

    function desenhar() {
      $arv.innerHTML = '';
      const arv = arvore(todas);
      $n.textContent = `${arv.length} de ${MAX_PASTAS} pastas.`;
      if (!arv.length) { por($arv, h('p', { class: 'help' }, 'Nenhuma pasta. Use “Nova pasta”.')); return; }
      arv.forEach(({ pasta, nivel }) => {
        const irmas = todas.filter((x) => (x.superior || '') === (pasta.superior || ''));
        const i = irmas.indexOf(pasta);
        const b = (rot, titulo, acao, des) => h('button', { type: 'button', class: 'btn small', title: titulo, 'aria-label': titulo, disabled: des || null, onclick: acao }, rot);
        por($arv, h('div', { class: 'pasta-item', style: `padding-left:${8 + (nivel - 1) * 24}px` },
          h('span', { class: 'pasta-ico', 'aria-hidden': 'true' }),
          h('div', { class: 'pasta-item-txt' }, h('strong', {}, pasta.nome), (() => {
            const semUG = assuntosSemUG(pasta, o.assuntos);
            const rot = avisosRoteiro(pasta.assuntos, o);
            const extra = (semUG.length ? ` Atenção: os processos ${nomesAssuntos(semUG)} não têm UG, então nunca entram nesta pasta. Clique em Editar e desmarque as UGs.` : '')
              + (rot.length ? ' ' + rot.join(' ') : '');
            return h('div', { class: 'help' + (semCriterio(pasta) || semUG.length || rot.length ? ' aviso-inline' : '') }, resumoCriterios(pasta, nm) + extra);
          })()),
          h('div', { class: 'pasta-item-acoes' },
            b('↑', `Subir “${pasta.nome}”`, () => trocar(pasta, irmas[i - 1]), i === 0),
            b('↓', `Descer “${pasta.nome}”`, () => trocar(pasta, irmas[i + 1]), i === irmas.length - 1),
            b('Editar', `Editar “${pasta.nome}”`, () => editar(pasta)),
            b('+ Subpasta', `Nova subpasta em “${pasta.nome}”`, () => novaPasta(pasta.id), nivel >= MAX_NIVEL || todas.length >= MAX_PASTAS),
            b('Excluir', `Excluir “${pasta.nome}”`, () => excluir(pasta)))));
      });
    }

    function novaPasta(superior) {
      if (todas.length >= MAX_PASTAS) { RG.toast(`Cada caixa tem no máximo ${MAX_PASTAS} pastas.`, 'erro'); return; }
      editar({ id: novoId(), nome: '', superior: superior || '', assuntos: [], ugs: [], remetentes: [] });
    }

    const r = await UI.dialogo({
      titulo: `Pastas – ${o.rotulo}`, largo: true,
      corpo: [
        h('p', { class: 'help' }, o.caixa === 'pessoal'
          ? 'Organize a sua caixa pessoal em pastas e subpastas (até três níveis). Só você vê estas pastas.'
          : 'Pastas da caixa do setor, vistas por todos os membros dele. Os membros movem processos entre as pastas; criar, alterar e excluir pastas é com o contador.'),
        h('p', { class: 'help' }, 'Com triagem automática, o processo que chega à Caixa de Entrada vai direto para a pasta (como no FlowDocs). Se alguém de fora da caixa acrescentar informação a um processo guardado numa pasta, ele volta para a Caixa de Entrada. Se um processo combinar com mais de uma pasta, vai para a que tem mais critérios; empatando, para a primeira da lista.'),
        h('div', { class: 'pastas-barra' },
          h('button', { type: 'button', class: 'btn', onclick: () => novaPasta('') }, '+ Nova pasta'),
          h('button', { type: 'button', class: 'btn', title: 'Pôr as pastas (e as subpastas de cada uma) em ordem alfabética', onclick: () => { todas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt')); desenhar(); } }, 'Ordenar de A a Z'),
          $n),
        $arv,
      ],
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Salvar as pastas', valor: 'ok', primario: true, enviar: true }],
      aoAbrir: desenhar,
      validar: async () => {
        try { await salvarPastas(o.caixa, todas); } catch (e) { return e.message; }
        return null;
      },
    });
    if (r) RG.toast('Pastas salvas.');
    return !!r;
  }

  /** Página Setores: o contador organiza as pastas da caixa de um setor. ctx = { assuntos, ugs, setores }. */
  async function gerenciarSetor(setor, ctx) {
    let cfg;
    try { cfg = await ler('setor:' + setor.id); } catch (e) { RG.toast(`Não foi possível ler as pastas do setor: ${e.message}`, 'erro'); return false; }
    return gerenciar(Object.assign({ caixa: 'setor:' + setor.id, rotulo: setor.nome, pastas: cfg.pastas }, ctx));
  }

  RG.fluxosPastas = {
    MAX_PASTAS, MAX_NIVEL,
    assinar, ler, salvarPastas, mover, limpar,
    arvore, subarvore, triar, pastaDe, nomeDaPasta, temTriagem, semCriterio, explicar, porQue,
    combina, avisosRoteiro, descreverTriagem,
    gerenciar, gerenciarSetor,
  };
})(window.RG = window.RG || {});
