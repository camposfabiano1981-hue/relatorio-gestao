/*
 * Telas do módulo Fluxos (modo online): caixas de entrada (pessoal e de cada setor), abertura de processo e
 * acompanhamento das retenções por competência. Dados e regras em js/fluxos.js; a página do processo fica em
 * js/fluxos-processo.js.
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const U = RG.util;
  const N = RG.nuvem;
  const F = RG.fluxos;
  const M = RG.fluxosModelos;
  const UI = RG.ui;
  const X = RG.fluxosUI;
  const P = RG.fluxosPastas;
  const { por, cat } = X;

  const PASTAS = { entrada: 'Caixa de Entrada', assinar: 'Para assinar', enviados: 'Itens Enviados', rascunhos: 'Rascunhos', arquivados: 'Arquivados' };
  const A = RG.assinaturas;
  const FILTROS = [['todos', 'Todos'], ['lidos', 'Lidos'], ['nao_lidos', 'Não lidos'], ['favoritos', 'Favoritos'], ['vencidos', 'Vencidos'], ['pausados', 'Pausados'], ['nao_arquivados', 'Não arquivados']];
  const ORDENS = [['data', 'Data'], ['titulo', 'Título'], ['assunto', 'Assunto'], ['numero', 'Número/Ano'], ['prazo', 'Prazo']];

  function competenciaAnterior() {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  const restrito = (a) => !!((a.aberturaSetores || []).length || a.aberturaGerentes || a.aberturaContadores);
  /** A pessoa só abre o assunto por ser gerente de GAF (não é do setor liberado nem contador): abre só para as UGs dela. */
  function soComoGerente(a, setores, uid) {
    if (!restrito(a) || N.ehMaster()) return false;
    const meus = F.setoresDoUsuario(setores, uid).map((s) => s.id);
    return !(a.aberturaSetores || []).some((s) => meus.includes(s));
  }
  /**
   * Assuntos que o usuário pode abrir: ativos e, se o assunto restringe quem abre, o contador, quem é de um setor
   * marcado e, com "Gerentes de GAF" marcado, quem é gerente de GAF de alguma UG ativa (ugs).
   */
  function assuntosAbriveis(assuntos, setores, uid, ugs) {
    const meus = F.setoresDoUsuario(setores, uid).map((s) => s.id);
    const gerente = F.minhasUGs(ugs).some((g) => g.ativo !== false);
    return (assuntos || []).filter((a) => a.ativo !== false && (!restrito(a) || N.ehMaster()
      || (a.aberturaSetores || []).some((s) => meus.includes(s)) || (!!a.aberturaGerentes && gerente)));
  }

  /** Assuntos ativos (de processo) que existem, mas que a pessoa não pode abrir por causa de "Quem pode abrir". */
  function restritosParaMim(est, uid) {
    const pode = new Set(assuntosAbriveis(est.assuntos, est.setores, uid, est.ugs).map((a) => a.id));
    return (est.assuntos || []).filter((a) => a.ativo !== false && a.layout !== 'comunicacao' && !pode.has(a.id));
  }
  function textoRestritos(restritos, est) {
    const nomeSetor = (id) => { const s = (est.setores || []).find((x) => x.id === id); return s ? s.nome : 'um setor excluído'; };
    const quem = (a) => {
      const l = a.aberturaSetores || [];
      const setores = l.length ? `quem é ${l.length > 1 ? 'dos setores ' : 'do setor '}${l.map(nomeSetor).join(', ')}` : '';
      return [a.aberturaContadores ? 'os contadores' : '', setores, a.aberturaGerentes ? 'os gerentes de GAF (para as próprias UGs)' : ''].filter(Boolean).join(' ou por ');
    };
    const linhas = restritos.map((a) => `“${a.nome}” só pode ser aberto por ${quem(a)}`);
    return `${linhas.join('; ')}. ${N.ehMaster() ? 'Para liberar, edite o assunto em Assuntos (“Quem pode abrir este assunto”) ou inclua a pessoa no setor.' : 'Se precisar abrir, peça ao contador para liberar o assunto em Assuntos ou para incluí-lo no setor.'}`;
  }
  async function avisoRestritos(restritos, est) {
    await UI.dialogo({ titulo: 'Novo processo', corpo: [h('div', { class: 'notice warn restritos' }, textoRestritos(restritos, est))], botoes: [{ rotulo: 'Fechar', valor: null, primario: true }] });
  }

  /**
   * Espera os dados que o diálogo usa (assuntos, UGs, setores...) chegarem do servidor, em vez de recusar o clique:
   * numa conexão lenta o botão parecia "travado". Devolve false se não chegarem a tempo ou se a leitura falhar.
   */
  async function esperarDados(est, chaves, ms) {
    const pronto = () => chaves.every((k) => est[k]);
    if (pronto()) return true;
    RG.toast('Carregando os dados do servidor…');
    const fim = Date.now() + (ms || 20000);
    while (!pronto() && !est.erro && Date.now() < fim) await new Promise((r) => setTimeout(r, 200));
    if (pronto()) return true;
    RG.toast(est.erro ? `Não foi possível carregar os dados: ${est.erro}` : 'O servidor não respondeu a tempo. Confira a conexão e tente de novo.', 'erro');
    return false;
  }

  // ---------- Novo processo ----------

  async function dialogoNovo(est, pre) {
    pre = pre || {};
    if (!(await esperarDados(est, ['assuntos', 'ugs', 'setores']))) return;
    const u = N.usuario();
    // CI e ofício têm botão próprio (Nova comunicação), sem número de processo
    const assuntos = assuntosAbriveis(est.assuntos, est.setores, u.uid, est.ugs).filter((a) => a.layout !== 'comunicacao');
    const restritos = restritosParaMim(est, u.uid);
    if (!assuntos.length) {
      if (restritos.length) { await avisoRestritos(restritos, est); return; }
      RG.toast(N.ehMaster() ? 'Nenhum assunto cadastrado. Cadastre em “Assuntos” (ou instale o modelo das retenções da EFD-Reinf).' : 'Nenhum assunto disponível para você abrir. Fale com o contador.', 'erro');
      return;
    }
    // qualquer pessoa abre as retenções de qualquer UG ativa; as UGs em que ela é gerente de GAF vêm primeiro
    const minhas = F.minhasUGs(est.ugs).map((g) => g.id);
    const ugs = est.ugs.filter((g) => g.ativo !== false).sort((a, b) => (minhas.includes(b.id) ? 1 : 0) - (minhas.includes(a.id) ? 1 : 0));
    const meusSetores = F.setoresDoUsuario(est.setores, u.uid);
    const selAssunto = h('select', { name: 'assunto', required: true }, assuntos.map((a) => h('option', { value: a.id, selected: a.id === pre.assuntoId || null }, a.nome)));
    const descricao = h('p', { class: 'help' });
    const titulo = h('input', { name: 'titulo', maxlength: 200, placeholder: 'Ex.: Solicitação de material de expediente' });
    const rotuloUG = (g) => (g.sigla ? `${g.sigla} – ${g.nome}` : g.nome);
    const opcoesUG = (lista, sel) => (!lista.length ? h('option', { value: '' }, '(nenhuma UG ativa cadastrada)')
      : minhas.length && lista.length > minhas.length
        ? [h('optgroup', { label: 'Minhas UGs (gerente de GAF)' }, lista.filter((g) => minhas.includes(g.id)).map((g) => h('option', { value: g.id, selected: g.id === sel || null }, rotuloUG(g)))),
          h('optgroup', { label: 'Demais UGs' }, lista.filter((g) => !minhas.includes(g.id)).map((g) => h('option', { value: g.id, selected: g.id === sel || null }, rotuloUG(g))))]
        : lista.map((g) => h('option', { value: g.id, selected: g.id === sel || null }, rotuloUG(g))));
    const ugsDoAssunto = (a) => (a && soComoGerente(a, est.setores, u.uid) ? ugs.filter((g) => minhas.includes(g.id)) : ugs);
    const selUG = h('select', { name: 'ug' }, opcoesUG(ugs, pre.ugId));
    let listaUG = ugs;
    const mes = h('input', { type: 'month', name: 'competencia', value: pre.competencia || competenciaAnterior() });
    const selSetor = h('select', { name: 'setor' }, h('option', { value: '' }, '(minha caixa pessoal)'), meusSetores.map((s) => h('option', { value: s.id }, s.nome)));
    if (meusSetores.length) selSetor.value = meusSetores[0].id;
    const aviso = h('div', { class: 'notice warn', hidden: true });
    const $geral = h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Título do processo'), titulo);
    const $rotUG = h('span', { class: 'lbl' }), $rotMes = h('span', { class: 'lbl' });
    const $reinf = h('div', {},
      h('label', { class: 'field full' }, $rotUG, selUG),
      h('label', { class: 'field full' }, $rotMes, mes));

    const atual = () => assuntos.find((a) => a.id === selAssunto.value);
    function mudou() {
      const a = atual();
      const reinf = !!a && M.porCompetencia(a.layout);
      const bal = !!a && a.layout === 'balancete';
      $rotUG.textContent = bal ? 'Unidade gestora do balancete' : 'Unidade gestora (CNPJ que transmite a EFD-Reinf)';
      $rotMes.textContent = bal ? 'Competência (mês do balancete)' : 'Competência (mês das retenções)';
      const lista = ugsDoAssunto(a);
      if (lista !== listaUG) {
        const antes = selUG.value;
        listaUG = lista;
        selUG.innerHTML = '';
        por(selUG, opcoesUG(lista, antes));
      }
      $geral.hidden = reinf; $reinf.hidden = !reinf;
      descricao.textContent = (a && a.descricao) || '';
      const g = ugs.find((x) => x.id === selUG.value);
      const aMao = bal && RG.balancete.ordenadorAMao(g);
      aviso.hidden = !(reinf && (!ugs.length || aMao || (g && (bal ? !g.ordenadorUid : !g.contadorUid))));
      aviso.className = 'notice ' + (aMao ? 'info' : 'warn');
      aviso.textContent = !ugs.length
        ? (N.ehMaster() ? 'Nenhuma UG ativa cadastrada. Cadastre a UG na página UGs.' : 'Nenhuma UG ativa cadastrada. Peça ao contador para cadastrar a UG.')
        : aMao ? `O ordenador de despesa desta UG (${g.ordenadorNome}) assina à mão: o balancete montado sai com o carimbo dele, e só o contador assina na plataforma. Para mudar, use a página UGs.`
        : bal ? 'Esta UG ainda não tem o login do ordenador de despesa (página UGs, “Login do ordenador”): o roteiro não saberá a quem pedir a assinatura. Se ele assina à mão, informe ali o nome e o cargo: o balancete sairá com o carimbo dele.'
          : 'Esta UG ainda não tem contador responsável: o roteiro não terá destinatário sugerido. Você poderá escolher o destinatário ao enviar.';
    }
    selAssunto.addEventListener('change', mudou);
    selUG.addEventListener('change', mudou);

    let criado = null;
    const r = await UI.dialogo({
      titulo: 'Novo processo',
      corpo: [
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Assunto'), selAssunto), descricao, $geral, $reinf, aviso,
        h('p', { class: 'help' }, 'Para uma CI ou um ofício, use “Nova comunicação”: ela não abre processo e recebe o número do setor no envio.'),
        restritos.length ? h('div', { class: 'notice warn restritos' }, textoRestritos(restritos, est)) : null,
        meusSetores.length ? h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Abrir em nome do setor'), selSetor) : null,
      ],
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Abrir processo', valor: 'ok', primario: true, enviar: true }],
      aoAbrir: mudou,
      validar: async (d) => {
        const a = atual();
        if (!a) return 'Escolha o assunto.';
        const reinf = M.porCompetencia(a.layout);
        const g = ugsDoAssunto(a).find((x) => x.id === d.ug);
        if (reinf) {
          if (!g) return 'Escolha a unidade gestora.';
          if (!M.COMP_RE.test(d.competencia)) return 'Informe a competência (mês e ano).';
          const igual = (est.fluxos || []).find((f) => f.assuntoId === a.id && f.ugId === g.id && f.competencia === d.competencia && f.status !== 'arquivado');
          if (igual) { criado = igual.id; return null; } // já existe: apenas abre
        } else if (String(d.titulo || '').trim().length < 3) return 'Informe o título do processo.';
        return abrindo(() => F.criarProcesso({ assunto: a, titulo: d.titulo, ug: g, competencia: d.competencia, deSetor: d.setor || '' }), (id) => { criado = id; });
      },
    });
    if (r && criado) location.hash = '#/fluxos/' + criado;
  }

  /**
   * Cria o processo mostrando o andamento no próprio diálogo. Se o servidor demorar mais de 25 s, devolve uma mensagem
   * (o diálogo volta a aceitar cliques) e, se a criação terminar depois, abre o processo criado.
   */
  async function abrindo(criar, aoCriar, texto) {
    const dlg = document.querySelector('dialog[open]');
    const msg = dlg && dlg.querySelector('.dlg-erro');
    const status = h('p', { class: 'help dlg-andamento', role: 'status' }, texto || 'Abrindo o processo no servidor…');
    if (msg) msg.before(status);
    let atrasou = false;
    const p = criar();
    try {
      const id = await Promise.race([p, new Promise((res) => setTimeout(() => res(null), 25000))]);
      if (id) { aoCriar(id); return null; }
      atrasou = true;
      p.then((id2) => {
        if (!id2) return;
        RG.toast('O processo foi aberto.');
        const aberto = document.querySelector('dialog[open]');
        if (aberto) aberto.close();
        location.hash = '#/fluxos/' + id2;
      }).catch(() => {});
      return 'O servidor está demorando para responder. Aguarde: se o processo for aberto, ele aparece sozinho; se não, confira a conexão e tente de novo.';
    } catch (e) {
      return e.message;
    } finally {
      if (!atrasou) status.remove(); else status.textContent = '';
    }
  }

  // ---------- Nova comunicação (CI ou ofício, sem número de processo) ----------

  async function dialogoComunicacao(est) {
    if (!(await esperarDados(est, ['assuntos', 'setores']))) return;
    const u = N.usuario();
    const abriveis = assuntosAbriveis(est.assuntos, est.setores, u.uid, est.ugs).filter((a) => a.layout === 'comunicacao');
    const assunto = abriveis.find((a) => a.id === M.ID_ASSUNTO_COMUNICACOES) || abriveis[0];
    if (!assunto) {
      RG.toast(N.ehMaster() ? 'O assunto “Comunicações” está desativado ou não existe. Ative-o em “Assuntos”.' : 'As comunicações ainda não estão disponíveis. Peça ao contador para abrir a página Fluxos uma vez (o sistema instala o assunto).', 'erro');
      return;
    }
    const meusSetores = F.setoresDoUsuario(est.setores, u.uid);
    const selTipo = h('select', { name: 'tipo' }, M.TIPOS_AVULSA.map((id) => h('option', { value: id }, M.TIPOS_COM[id].nome)));
    const inpAssunto = h('input', { name: 'assunto', maxlength: 200, placeholder: 'Ex.: Solicitação de informações sobre o empenho 123' });
    const selSetor = h('select', { name: 'setor' }, meusSetores.map((s) => h('option', { value: s.id }, `${s.nome}${s.abrev ? ' (' + s.abrev + ')' : ''}`)));
    const exemplo = h('p', { class: 'help' });
    const mostrarExemplo = () => {
      const s = meusSetores.find((x) => x.id === selSetor.value);
      const t = M.TIPOS_COM[selTipo.value];
      exemplo.textContent = s ? `O número é escrito por você no envio, do jeito que o setor numera (por exemplo, ${t.rotulo} nº 045/${new Date().getFullYear()}${s.abrev ? '/' + s.abrev : ''}); o sistema sugere o seguinte ao último do setor e não deixa repetir. Não é preciso abrir processo.` : '';
    };
    selTipo.addEventListener('change', mostrarExemplo);
    selSetor.addEventListener('change', mostrarExemplo);
    let criado = null;
    const r = await UI.dialogo({
      titulo: 'Nova comunicação',
      corpo: meusSetores.length ? [
        h('div', { class: 'grid' },
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Tipo'), selTipo),
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Em nome do setor'), selSetor)),
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Assunto'), inpAssunto),
        exemplo,
        h('p', { class: 'help' }, 'Destinatário, texto, assinatura e papel timbrado são preenchidos em seguida; o documento sai em PDF e em Word. O despacho é feito dentro de um processo (botão Despacho).'),
      ] : [h('div', { class: 'notice warn' }, 'Você ainda não é membro de nenhum setor. A comunicação é numerada pelo setor; peça ao contador para incluí-lo em um setor (página Setores).')],
      botoes: meusSetores.length ? [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Criar e redigir', valor: 'ok', primario: true, enviar: true }] : [{ rotulo: 'Fechar', valor: null }],
      aoAbrir: mostrarExemplo,
      validar: async (d) => {
        if (String(d.assunto || '').trim().length < 3) return 'Informe o assunto.';
        const setor = meusSetores.find((x) => x.id === d.setor);
        if (!setor) return 'Escolha o setor.';
        // quem redige já aparece como assinante (nome e cargo no setor escolhido) e, na CI, como remetente
        const membro = (setor.membros || []).find((m) => m.uid === u.uid);
        const extra = {
          tipo: d.tipo, assunto: d.assunto, autor: { uid: u.uid, nome: u.nome, cargo: membro ? membro.cargo : '', setor: setor.nome, complemento: (RG.storage.getPref('assinante-complemento', null) || {})[RG.icp.chaveNome(u.nome)] || '' },
          timbradoId: RG.timbrado.sugerido(est.timbrados || [], N.ehMaster() ? [] : F.minhasUGs(est.ugs)),
        };
        return abrindo(() => F.criarProcesso({ assunto, deSetor: setor.id, extra }), (id) => { criado = id; }, 'Criando a comunicação no servidor…');
      },
    });
    if (r && criado) location.hash = '#/fluxos/' + criado;
  }

  // ---------- Caixas ----------

  function renderCaixas($app) {
    const u = N.usuario();
    const master = N.ehMaster();
    const est = { fluxos: null, ugs: null, setores: null, assuntos: null, erro: null };
    const filtro = { busca: '', modo: 'todos', assunto: '', ordem: 'data', desc: true };
    let caixa = RG.storage.getPref('fluxos-caixa', 'pessoal');
    let pasta = RG.storage.getPref('fluxos-pasta', 'entrada');
    let compAcomp = competenciaAnterior();
    let acompLayout = RG.storage.getPref('fluxos-acomp', 'retencoes_reinf') === 'balancete' ? 'balancete' : 'retencoes_reinf';
    const marcados = new Set();
    document.title = 'Fluxos – Relatório de Gestão';

    const $caixas = h('div', { class: 'caixas', role: 'tablist', 'aria-label': 'Caixas' });
    const $pastas = h('div', { class: 'pastas', role: 'tablist', 'aria-label': 'Pastas' });
    const $subpastas = h('div', { class: 'subpastas', 'aria-label': 'Subpastas', hidden: true });
    // pastas personalizadas de cada caixa (js/fluxos-pastas.js): caixa → { pastas, colocados }
    const pcfg = {};
    const pOuvintes = {};
    let pastasFalha = null;
    const $filtros = h('div', { class: 'filtros' });
    const $lote = h('div', { class: 'lote', hidden: true });
    const $lista = h('div');
    const $erro = h('div');
    // modo homologação (só o contador vê): exclusão de processos já enviados e limpeza da homologação
    let homolog = false;
    const $homolog = h('div', { class: 'homolog' });

    $app.innerHTML = '';
    por($app, RG.acesso.topo('fluxos'), h('main', { class: 'pagina larga' },
      h('div', { class: 'pag-cab' },
        h('div', {}, h('h1', {}, 'Fluxos'),
          h('p', { class: 'help' }, 'Processos que tramitam entre pessoas e setores, com caixa de entrada, anexos e selo por hash em cada trâmite.')),
        h('div', { class: 'pag-acoes' },
          h('button', { type: 'button', class: 'btn', onclick: () => dialogoComunicacao(est) }, '+ Nova comunicação'),
          h('button', { type: 'button', class: 'btn primary', onclick: () => dialogoNovo(est, { competencia: compAcomp }) }, '+ Novo processo'))),
      $homolog, $erro, $caixas, $pastas, $subpastas, $filtros, $lote, $lista));

    const busca = h('input', { type: 'search', placeholder: 'Buscar por número, título, assunto ou nome…', 'aria-label': 'Buscar', oninput: (e) => { filtro.busca = X.semAcento(e.target.value.trim()); desenharLista(); } });
    const selModo = h('select', { 'aria-label': 'Filtro', onchange: (e) => { filtro.modo = e.target.value; desenharLista(); } }, FILTROS.map(([k, v]) => h('option', { value: k }, v)));
    const selAssunto = h('select', { 'aria-label': 'Assunto', onchange: (e) => { filtro.assunto = e.target.value; desenharLista(); } });
    const selOrdem = h('select', { 'aria-label': 'Ordenar por', onchange: (e) => { filtro.ordem = e.target.value; desenharLista(); } }, ORDENS.map(([k, v]) => h('option', { value: k }, 'Ordenar: ' + v)));
    const btnDir = h('button', { type: 'button', class: 'btn small', title: 'Inverter a ordem', 'aria-label': 'Inverter a ordem', onclick: () => { filtro.desc = !filtro.desc; btnDir.textContent = filtro.desc ? '↓' : '↑'; desenharLista(); } }, '↓');
    por($filtros, busca, selModo, selAssunto, selOrdem, btnDir);

    // --- Caixas e pastas ---

    function caixasDisponiveis() {
      const meus = F.setoresDoUsuario(est.setores || [], u.uid);
      const l = [{ id: 'pessoal', rotulo: 'Minha caixa' }].concat(meus.map((s) => ({ id: 'setor:' + s.id, rotulo: s.abrev || s.nome, titulo: s.nome })));
      if (master) l.push({ id: 'todos', rotulo: 'Todos os processos' }, { id: 'acomp', rotulo: 'Acompanhamento mensal' });
      return l;
    }

    const comPastas = (c) => c === 'pessoal' || c.startsWith('setor:');
    const pastasDaCaixa = () => (caixa === 'pessoal' ? ['entrada', 'assinar', 'enviados', 'rascunhos', 'arquivados'] : caixa.startsWith('setor:') ? ['entrada', 'enviados', 'arquivados'] : []);
    /** Processos com documento à espera da assinatura do usuário (pedida a ele e na vez dele). */
    const podeAssinarEm = (f) => (f.assinar || []).includes(u.uid) && f.status === 'tramitando' && !f.pausado && !f.excluindo;
    const paraAssinar = () => (est.fluxos || []).filter(podeAssinarEm);
    /** Pasta-padrão do processo na caixa (entrada, enviados, rascunhos, arquivados), sem as pastas personalizadas. */
    const baseNaCaixa = (f, c) => (c === 'pessoal' ? F.pastaPessoal(f, u.uid) : c.startsWith('setor:') ? F.pastaSetor(f, c.slice(6)) : 'todos');
    /** Quem é da caixa: a pessoa, ou os membros do setor (a informação deles não devolve o processo à entrada). */
    const genteDaCaixa = (c) => (c === 'pessoal' ? [u.uid] : (((est.setores || []).find((s) => s.id === c.slice(6)) || {}).membrosUids || []));
    // a pasta de cada processo é calculada uma vez por desenho
    let memo = new Map();
    function situar(f, c) {
      const k = c + '|' + f.id;
      if (memo.has(k)) return memo.get(k);
      const b = baseNaCaixa(f, c);
      let r = { pasta: b, voltou: null };
      if (b === 'entrada' && pcfg[c] && pcfg[c].pastas.length) {
        const x = P.pastaDe(f, pcfg[c], genteDaCaixa(c));
        r = { pasta: x.pasta === 'entrada' ? 'entrada' : 'p:' + x.pasta, voltou: x.voltou };
      }
      memo.set(k, r);
      return r;
    }
    const pastaNaCaixa = (f, c) => situar(f, c).pasta;
    /** A pasta é uma das personalizadas ('p:<id>')? (A pasta-padrão pode ser null: o processo não aparece na caixa.) */
    const emPasta = (p) => typeof p === 'string' && p.startsWith('p:');
    const naoLido = (f) => (f.naoLidoPor || []).includes(u.uid);
    const naCaixa = (c, p) => (est.fluxos || []).filter((f) => pastaNaCaixa(f, c) === p);
    /** Processos numa pasta personalizada, contando as subpastas dela. */
    function naPasta(c, id) {
      const ids = P.subarvore(pcfg[c] ? pcfg[c].pastas : [], id);
      return (est.fluxos || []).filter((f) => { const p = pastaNaCaixa(f, c); return emPasta(p) && ids.has(p.slice(2)); });
    }
    const pastasPers = () => (pcfg[caixa] ? pcfg[caixa].pastas : []);
    const podeGerenciar = () => caixa === 'pessoal' || (caixa.startsWith('setor:') && master);

    function validar() {
      const ids = caixasDisponiveis().map((c) => c.id);
      if (!ids.includes(caixa)) caixa = 'pessoal';
      const ps = pastasDaCaixa();
      // a pasta personalizada escolhida vale enquanto existir (e espera as pastas da caixa chegarem do servidor)
      if (pasta.startsWith('p:')) { if (!comPastas(caixa) || (pcfg[caixa] !== undefined && !pastasPers().some((x) => x.id === pasta.slice(2)))) pasta = 'entrada'; }
      else if (ps.length && !ps.includes(pasta)) pasta = 'entrada';
    }

    function desenharCaixas() {
      validar();
      $caixas.innerHTML = '';
      caixasDisponiveis().forEach((c) => {
        // os não lidos da caixa contam também os que a triagem levou para as pastas
        const nao = comPastas(c.id) ? (est.fluxos || []).filter((f) => baseNaCaixa(f, c.id) === 'entrada' && naoLido(f)).length : 0;
        por($caixas, h('button', {
          type: 'button', role: 'tab', class: 'caixa-aba' + (c.id === caixa ? ' ativa' : ''), 'aria-selected': c.id === caixa ? 'true' : 'false', title: c.titulo || null,
          onclick: () => { caixa = c.id; marcados.clear(); RG.storage.setPref('fluxos-caixa', c.id); atualizar(); },
        }, c.rotulo, nao ? h('span', { class: 'badge', title: 'Não lidos' }, nao) : null));
      });
    }

    function irPara(p) { pasta = p; marcados.clear(); RG.storage.setPref('fluxos-pasta', p); desenharPastas(); desenharLista(); }

    /** Arrastar processos da lista até uma pasta (como no FlowDocs). */
    const TIPO_ARRASTE = 'application/x-rg-fluxos';
    function alvoDeArraste(el, destino) {
      el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes(TIPO_ARRASTE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('alvo-arraste'); } });
      el.addEventListener('dragleave', () => el.classList.remove('alvo-arraste'));
      el.addEventListener('drop', (e) => {
        el.classList.remove('alvo-arraste');
        let ids = [];
        try { ids = JSON.parse(e.dataTransfer.getData(TIPO_ARRASTE) || '[]'); } catch (er) { ids = []; }
        if (!ids.length) return;
        e.preventDefault();
        moverPara(ids, destino);
      });
      return el;
    }

    function desenharPastas() {
      $pastas.innerHTML = '';
      $subpastas.innerHTML = '';
      $pastas.hidden = !pastasDaCaixa().length;
      $subpastas.hidden = true;
      if (!pastasDaCaixa().length) return;
      const pers = pastasPers();
      const arv = P.arvore(pers);
      const atual = pasta.startsWith('p:') ? arv.find((x) => x.pasta.id === pasta.slice(2)) : null;
      const topoAtivo = atual ? atual.caminho[0] : null;
      const aba = (chave, rotulo, itens, ativa, o) => {
        const nao = itens.filter(naoLido).length;
        const b = h('button', {
          type: 'button', role: 'tab', class: 'pasta' + (o && o.pers ? ' pasta-pers' : '') + (ativa ? ' ativa' : ''), 'aria-selected': ativa ? 'true' : 'false',
          title: o && o.titulo ? o.titulo : null, onclick: () => irPara(chave),
        }, o && o.pers ? h('span', { class: 'pasta-ico', 'aria-hidden': 'true' }) : null, rotulo, h('span', { class: 'pasta-n' }, itens.length), nao ? h('span', { class: 'badge', title: 'Não lidos' }, nao) : null);
        return o && o.destino ? alvoDeArraste(b, o.destino) : b;
      };
      pastasDaCaixa().forEach((p) => {
        if (p === 'assinar') {
          const l = paraAssinar();
          // a aba só aparece para quem tem algo a assinar (ou é ordenador, que só assina)
          if (l.length || pasta === 'assinar' || u.perfil === 'ordenador') {
            por($pastas, h('button', { type: 'button', role: 'tab', class: 'pasta pasta-assinar' + (pasta === 'assinar' ? ' ativa' : ''), 'aria-selected': pasta === 'assinar' ? 'true' : 'false',
              title: 'Processos com documento à espera da sua assinatura', onclick: () => irPara('assinar') }, '✍ Para assinar', h('span', { class: 'pasta-n' }, l.length), l.length ? h('span', { class: 'badge' }, l.length) : null));
          }
          return;
        }
        por($pastas, aba(p, PASTAS[p], naCaixa(caixa, p), p === pasta, p === 'entrada' && pers.length ? { destino: 'entrada' } : null));
        // as pastas personalizadas ficam logo depois da Caixa de Entrada
        if (p === 'entrada') {
          arv.filter((x) => x.nivel === 1).forEach((x) => por($pastas, aba('p:' + x.pasta.id, x.pasta.nome, naPasta(caixa, x.pasta.id), x.pasta.id === topoAtivo,
            { pers: true, destino: x.pasta.id, titulo: P.temTriagem(x.pasta) ? 'Pasta com triagem automática' : 'Pasta sem triagem automática (os processos entram por “Mover para” ou arrastando)' })));
        }
      });
      if (podeGerenciar()) {
        por($pastas, h('button', { type: 'button', class: 'pasta pasta-config', title: 'Criar e organizar as pastas desta caixa', onclick: gerenciarPastas }, '⚙ Pastas'));
      }
      // subpastas da pasta escolhida
      const filhas = topoAtivo ? arv.filter((x) => x.caminho[0] === topoAtivo && x.nivel > 1) : [];
      if (!filhas.length) return;
      $subpastas.hidden = false;
      const chip = (id, rotulo, itens, nivel) => {
        const nao = itens.filter(naoLido).length;
        return alvoDeArraste(h('button', {
          type: 'button', class: 'subpasta' + (pasta === 'p:' + id ? ' ativa' : ''), style: nivel > 2 ? `margin-left:${(nivel - 2) * 10}px` : null,
          'aria-pressed': pasta === 'p:' + id ? 'true' : 'false', onclick: () => irPara('p:' + id),
        }, rotulo, h('span', { class: 'pasta-n' }, itens.length), nao ? h('span', { class: 'badge', title: 'Não lidos' }, nao) : null), id);
      };
      const topo = arv.find((x) => x.pasta.id === topoAtivo);
      por($subpastas, chip(topoAtivo, 'Toda a pasta', naPasta(caixa, topoAtivo), 1),
        filhas.map((x) => chip(x.pasta.id, (x.nivel > 2 ? '› ' : '') + x.pasta.nome, naPasta(caixa, x.pasta.id), x.nivel)));
      $subpastas.setAttribute('aria-label', `Subpastas de ${topo.pasta.nome}`);
    }

    async function gerenciarPastas() {
      if (pastasFalha) { RG.toast(pastasFalha, 'erro'); return; }
      if (!(await esperarDados(est, ['assuntos', 'ugs', 'setores', 'fluxos']))) return;
      const c = caixasDisponiveis().find((x) => x.id === caixa);
      await P.gerenciar({
        caixa, rotulo: caixa === 'pessoal' ? 'Minha caixa' : (c && (c.titulo || c.rotulo)) || 'Setor',
        pastas: pastasPers(), assuntos: est.assuntos, ugs: est.ugs, setores: est.setores,
        contar: (ids) => (est.fluxos || []).filter((f) => { const p = pastaNaCaixa(f, caixa); return emPasta(p) && ids.has(p.slice(2)); }).length,
      });
    }

    /** Move os processos (ids) para a pasta da caixa atual ('entrada' = Caixa de Entrada). */
    async function moverPara(ids, destino) {
      if (!comPastas(caixa)) return;
      const todos = (est.fluxos || []).filter((f) => ids.includes(f.id));
      const alvo = todos.filter((f) => baseNaCaixa(f, caixa) === 'entrada');
      const fora = todos.length - alvo.length;
      const nomeDest = destino === 'entrada' ? 'Caixa de Entrada' : P.nomeDaPasta(pastasPers(), destino);
      if (!alvo.length) { RG.toast('Só os processos da Caixa de Entrada (e das pastas dela) podem ser movidos. Itens enviados, rascunhos e arquivados ficam onde estão.', 'erro'); return; }
      try {
        await P.mover(caixa, alvo, destino);
        RG.toast(`${alvo.length === 1 ? '1 processo movido' : `${alvo.length} processos movidos`} para “${nomeDest}”.${fora ? ` ${fora} fora da Caixa de Entrada não ${fora === 1 ? 'foi movido' : 'foram movidos'}.` : ''}`);
        marcados.clear();
        desenharLote();
      } catch (e) { RG.toast(e.message, 'erro'); }
    }

    function desenharAssuntos() {
      const nomes = new Map();
      (est.fluxos || []).forEach((f) => nomes.set(f.assuntoId, f.assuntoNome));
      selAssunto.innerHTML = '';
      por(selAssunto, h('option', { value: '' }, 'Todos os assuntos'), [...nomes].sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => h('option', { value: id, selected: id === filtro.assunto || null }, n)));
    }

    // --- Lista ---

    function visiveis() {
      const ids = pasta.startsWith('p:') ? P.subarvore(pastasPers(), pasta.slice(2)) : null;
      let l = (est.fluxos || []).filter((f) => {
        if (caixa === 'todos') return true;
        if (pasta === 'assinar' && caixa === 'pessoal') return podeAssinarEm(f);
        const p = pastaNaCaixa(f, caixa);
        return ids ? emPasta(p) && ids.has(p.slice(2)) : p === pasta;
      });
      if (filtro.assunto) l = l.filter((f) => f.assuntoId === filtro.assunto);
      const m = filtro.modo;
      if (m === 'lidos') l = l.filter((f) => !naoLido(f));
      else if (m === 'nao_lidos') l = l.filter(naoLido);
      else if (m === 'favoritos') l = l.filter((f) => (f.favoritoPor || []).includes(u.uid));
      else if (m === 'vencidos') l = l.filter(X.vencido);
      else if (m === 'pausados') l = l.filter((f) => f.pausado && f.status === 'tramitando');
      else if (m === 'nao_arquivados') l = l.filter((f) => f.status !== 'arquivado' && !(f.arquivadoPor || []).includes(u.uid));
      if (filtro.busca) {
        l = l.filter((f) => X.semAcento(`${F.rotuloNumero(f)} ${f.titulo} ${f.assuntoNome} ${f.ugNome || ''} ${f.ugSigla || ''} ${f.criadoPorNome || ''} ${F.nomesCom(f, est.setores, est.ugs).join(' ')} ${M.rotuloCompetencia(f.competencia)}`).includes(filtro.busca));
      }
      const t = (v) => (v ? +new Date(v) : 0);
      const chave = {
        data: (f) => t(f.atualizadoEm), titulo: (f) => f.titulo.toLowerCase(), assunto: (f) => (f.assuntoNome || '').toLowerCase(),
        numero: (f) => (F.avulsa(f) ? (f.docAno || f.ano) * 1e6 + (f.docNumero || 0) : f.ano * 1e6 + f.numero), prazo: (f) => (f.prazo ? +new Date(f.prazo) : 8.64e15),
      }[filtro.ordem];
      l.sort((a, b) => { const x = chave(a), y = chave(b); return (x < y ? -1 : x > y ? 1 : 0) * (filtro.desc ? -1 : 1); });
      return l;
    }

    function desenharLote() {
      $lote.innerHTML = '';
      $lote.hidden = !marcados.size;
      if (!marcados.size) return;
      const alvo = () => (est.fluxos || []).filter((f) => marcados.has(f.id));
      const marca = (lido) => async () => {
        try { const n = await F.marcarLidos(alvo(), lido); RG.toast(`${n} processo(s) marcado(s) como ${lido ? 'lido(s)' : 'não lido(s)'}.`); marcados.clear(); desenharLote(); desenharLista(); } catch (e) { RG.toast(e.message, 'erro'); }
      };
      const arv = comPastas(caixa) ? P.arvore(pastasPers()) : [];
      const menuMover = arv.length ? X.menuSuspenso('Mover para', [{ rotulo: 'Caixa de Entrada', acao: () => moverPara([...marcados], 'entrada') }, null]
        .concat(arv.map((x) => ({ rotulo: '\u00a0\u00a0'.repeat(x.nivel - 1) + (x.nivel > 1 ? '› ' : '') + x.pasta.nome, acao: () => moverPara([...marcados], x.pasta.id) }))), { titulo: 'Guardar os selecionados numa pasta desta caixa' }) : null;
      if (menuMover) menuMover.querySelector('button').classList.add('small');
      por($lote, h('strong', {}, `${marcados.size} selecionado(s)`),
        menuMover,
        alvo().some(podeAssinarEm) ? h('button', { type: 'button', class: 'btn small primary assinar-lote', onclick: () => assinarLote(alvo().filter(podeAssinarEm)) }, `Assinar ${alvo().filter(podeAssinarEm).length === 1 ? 'o selecionado' : 'os selecionados'}…`) : null,
        h('button', { type: 'button', class: 'btn small', onclick: marca(true) }, 'Marcar como lido'),
        h('button', { type: 'button', class: 'btn small', onclick: marca(false) }, 'Marcar como não lido'),
        master && alvo().some(podeExcluir) ? h('button', { type: 'button', class: 'btn small danger excluir-lote', onclick: () => excluir(alvo()) }, 'Excluir…') : null,
        h('button', { type: 'button', class: 'btn small', onclick: () => { marcados.clear(); desenharLote(); desenharLista(); } }, 'Limpar seleção'));
    }

    /** Tamanho das folhas (em pt, como exibidas) de um PDF, para a posição padrão do selo de assinatura. */
    async function folhasDoPdf(bytes) {
      const doc = await window.PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      return doc.getPages().map((pg) => {
        const t = pg.getSize();
        const r = ((pg.getRotation().angle % 360) + 360) % 360;
        return r === 90 || r === 270 ? { w: t.height, h: t.width } : { w: t.width, h: t.height };
      });
    }

    /**
     * Assinatura em lote (como no FlowDocs): a senha é pedida uma vez; cada documento pendente recebe o carimbo de
     * assinatura da pessoa na posição padrão (última folha). Opcionalmente devolve o processo a quem pediu.
     */
    async function assinarLote(lista) {
      if (!lista.length) return;
      if (!(await esperarDados(est, ['assuntos', 'ugs', 'setores']))) return;
      RG.toast('Lendo os documentos a assinar…');
      const itens = [];
      for (const f of lista) {
        try {
          const [tramites, arquivos] = await Promise.all([F.lerTramites(f.id), F.lerArquivos(f.id)]);
          const pend = A.pendentesDe(tramites, u.uid).map((p) => Object.assign({}, p, { a: arquivos.find((x) => x.id === p.arquivo) })).filter((p) => p.a && RG.fluxosPDF.tipoDe(p.a) === 'pdf');
          itens.push({ f, tramites, arquivos, pend, erro: pend.length ? '' : 'nenhum documento em PDF à espera da sua assinatura' });
        } catch (e) { itens.push({ f, pend: [], erro: e.message }); }
      }
      const total = itens.reduce((n, x) => n + x.pend.length, 0);
      if (!total) { RG.toast('Nenhum documento à espera da sua assinatura nos processos selecionados.', 'erro'); return; }
      const dir = F.montarDiretorio(est.setores, est.ugs);
      const ugOrd = (f) => (est.ugs || []).find((g) => g.id === f.ugId && g.ordenadorUid === u.uid);
      const cargoPadrao = (f) => { const g = ugOrd(f); return (g && g.ordenadorCargo) || ((dir.get(u.uid) || {}).cargo) || ''; };
      const papelLivre = h('input', { name: 'papel', maxlength: 60, list: 'papeis-lote', placeholder: 'Ex.: Ordenador de despesa', value: u.perfil === 'ordenador' ? 'Ordenador de despesa' : '' });
      const cargo = h('input', { name: 'cargo', maxlength: 120, value: cargoPadrao(lista[0]), placeholder: 'Seu cargo' });
      // o carimbo de assinatura da pessoa (quem não montou o seu assina com o nome e o cargo)
      const meu = await F.lerCarimboPessoal(u.uid);
      const carimbo = () => meu || A.carimboPadrao(u.nome, cargo.value.trim());
      // no balancete montado e no documento em papel timbrado, o carimbo leva o código e o QR code de conferência
      const carimboEm = (a) => (RG.balancete ? RG.balancete.carimboNoDocumento(a, u.uid, carimbo()) : carimbo());
      const primeiro = itens.find((x) => x.pend.length).pend[0].a;
      const $carimbo = h('div', { class: 'lote-carimbo' });
      const desenharCarimbo = () => { $carimbo.innerHTML = ''; const c = carimboEm(primeiro), t = A.tamCarimboPessoal(c); por($carimbo, A.carimboSVG(c, {}, t.w * 1.3, t.h * 1.3)); };
      desenharCarimbo();
      if (!meu) cargo.addEventListener('input', desenharCarimbo);
      const devolver = h('input', { type: 'checkbox', name: 'devolver', checked: true });
      const $prog = h('p', { class: 'help lote-prog', role: 'status' });
      const semPapel = itens.some((x) => x.pend.some((p) => !p.papel));
      const relatorio = [];
      const r = await UI.dialogo({
        titulo: `Assinar ${total} documento(s)`, largo: true,
        corpo: [
          h('ul', { class: 'lista-simples lote-docs' }, itens.map((x) => h('li', {}, h('strong', {}, F.rotuloNumero(x.f) || x.f.titulo), ` – ${x.f.titulo}`,
            x.pend.length ? h('ul', {}, x.pend.map((p) => h('li', {}, `✍ ${p.a.arquivo}${p.papel ? ` (como ${p.papel})` : ''} · pedido por ${p.pedido.porNome}`))) : h('div', { class: 'aviso-inline' }, `Não será assinado: ${x.erro}.`)))),
          semPapel ? h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Assina como (onde o pedido não diz o papel)'), papelLivre) : null,
          h('datalist', { id: 'papeis-lote' }, A.PAPEIS.map((x) => h('option', { value: x }))),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Cargo'), cargo),
          h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Seu carimbo de assinatura'), $carimbo,
            meu ? null : h('p', { class: 'help' }, 'Você ainda não montou o seu carimbo: vai o nome e o cargo. Monte-o na página ', h('a', { href: '#/carimbos' }, 'Carimbos'), '.')),
          h('label', { class: 'check' }, devolver, 'Depois de assinar, devolver cada processo a quem pediu a assinatura (quando ele estiver com você)'),
          h('div', { class: 'notice info' }, 'O seu carimbo, com a data e a hora e o código de conferência, vai para a última folha de cada documento, sem sobrepor as marcas que já estão lá; no balancete montado na plataforma, vai em todos os lugares reservados para você na montagem, e na CI, no ofício e no despacho, sobre a linha de assinatura. Cada assinatura é um trâmite selado por hash. Não é assinatura digital ICP-Brasil: para isso, abra cada processo e assine com o certificado na seção “Assinar”.'),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Sua senha'), h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' })),
          $prog],
        botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: `Assinar ${total} documento(s)`, valor: 'ok', primario: true, enviar: true }],
        validar: async (d) => {
          if (semPapel && !String(d.papel || '').trim()) return 'Informe o papel em que você assina (por exemplo, Ordenador de despesa).';
          try { await N.confirmarSenha(d.senha); } catch (e) { return e.message; }
          let feitos = 0;
          for (const x of itens) {
            if (!x.pend.length) continue;
            let f = x.f, tramites = x.tramites;
            const nomes = [];
            let falhou = '';
            for (const p of x.pend) {
              $prog.textContent = `Assinando ${feitos + 1} de ${total}: ${p.a.arquivo}…`;
              try {
                f = await F.lerFluxo(f.id);
                tramites = await F.lerTramites(f.id);
                const lido = await F.lerAnexo(f.id, p.a);
                if (!lido.confere) throw new Error('o arquivo no servidor não confere com o hash registrado');
                const folhas = await folhasDoPdf(new Uint8Array(await lido.blob.arrayBuffer()));
                const c = carimboEm(p.a);
                const tam = A.tamCarimboPessoal(c);
                // balancete montado na plataforma: o carimbo vai em todos os lugares reservados para a pessoa
                const res = RG.balancete ? RG.balancete.reservasDe(p.a, u.uid).filter((q) => folhas[q.p]) : [];
                const lugares = res.map((q) => A.limitar(RG.balancete.encaixar(q, tam), folhas[q.p]));
                const pos = lugares.length ? lugares[0] : A.posicaoPadrao(folhas, A.marcasDoArquivo(tramites, p.a.id), tam);
                await F.assinarDocumento(f, { arquivo: p.a, papel: p.papel || String(d.papel || '').trim(), cargo: String(d.cargo || '').trim(), carimbo: c, pos, mais: lugares.slice(1), senhaConfirmada: true, setores: est.setores });
                feitos++;
                nomes.push(p.a.arquivo);
              } catch (e) { falhou = `${p.a.arquivo}: ${e.message}`; break; }
            }
            let devolvido = '';
            if (!falhou && devolver.checked) {
              try { devolvido = await devolverAQuemPediu(x.f.id, x.pend[0].pedido); } catch (e) { devolvido = `não devolvido (${e.message})`; }
            }
            relatorio.push({ f: x.f, nomes, falhou, devolvido });
          }
          $prog.textContent = '';
          return null;
        },
      });
      if (!r) return;
      marcados.clear(); desenharLote(); desenharLista();
      const ok = relatorio.reduce((n, x) => n + x.nomes.length, 0);
      await UI.dialogo({
        titulo: 'Assinatura em lote', largo: true,
        corpo: [h('div', { class: 'notice ' + (relatorio.some((x) => x.falhou) ? 'warn' : 'info') }, `${ok} documento(s) assinado(s).`),
          h('ul', { class: 'lista-simples' }, relatorio.map((x) => h('li', {}, h('strong', {}, F.rotuloNumero(x.f) || x.f.titulo), ': ',
            x.nomes.length ? `assinado(s) ${x.nomes.join(', ')}` : '', x.falhou ? h('span', { class: 'aviso-inline' }, ` · não assinado: ${x.falhou}`) : '', x.devolvido ? ` · ${x.devolvido}` : '')))],
        botoes: [{ rotulo: 'Fechar', valor: null, primario: true }],
      });
    }

    /**
     * Devolve o processo a quem pediu a assinatura: encaminha se a próxima etapa do roteiro é essa pessoa; senão
     * responde, se quem pediu foi quem o enviou. Devolve o texto do que foi feito.
     */
    async function devolverAQuemPediu(id, pedido) {
      const f = await F.lerFluxo(id);
      const tramites = await F.lerTramites(id);
      const av = F.avaliar(f, u, tramites);
      const assunto = (est.assuntos || []).find((a) => a.id === f.assuntoId) || M.normalizarAssunto({ nome: f.assuntoNome, layout: f.layout });
      const para = [{ tipo: 'usuario', id: pedido.por, nome: pedido.porNome }];
      const texto = 'Documento(s) assinado(s). Devolvo para prosseguimento.';
      if (av.encaminhamento === null) {
        const sug = F.sugerirProximo(assunto, f, { setores: est.setores, ugs: est.ugs, tramites }, false);
        if (sug && !sug.sem && sug.destinos.some((d) => d.tipo === 'usuario' && d.id === pedido.por)) {
          await F.tramitar(f, 'encaminhamento', { para, copia: [], prazo: sug.prazo || null, etapa: sug.novaEtapa, texto, senhaConfirmada: true, setores: est.setores, anexos: [] });
          return `encaminhado a ${pedido.porNome}`;
        }
      }
      if (av.resposta === null && F.destinosDaResposta(f, tramites, u.uid, false).some((d) => d.tipo === 'usuario' && d.id === pedido.por)) {
        await F.tramitar(f, 'resposta', { para, copia: [], prazo: null, etapa: Math.max(0, (f.etapa || 0) - 1), texto, senhaConfirmada: true, setores: est.setores, anexos: [] });
        return `devolvido a ${pedido.porNome}`;
      }
      if (av.encaminhamento === null) {
        await F.tramitar(f, 'encaminhamento', { para, copia: [], prazo: null, etapa: f.etapa || 0, texto, senhaConfirmada: true, setores: est.setores, anexos: [] });
        return `encaminhado a ${pedido.porNome}`;
      }
      return 'não devolvido: o processo não está com você (quem pediu é avisado da assinatura)';
    }

    function desenharLista() {
      const acomp = caixa === 'acomp';
      $filtros.hidden = acomp;
      desenharLote();
      $lista.innerHTML = '';
      if (est.erro) { $erro.innerHTML = ''; por($erro, h('div', { class: 'notice warn' }, est.erro)); }
      if (!est.fluxos || !est.ugs || !est.setores) { por($lista, UI.carregando('Carregando os processos…')); return; }
      if (acomp) { por($lista, acompanhamento()); return; }
      const l = visiveis();
      const pp = emPasta(pasta) ? pastasPers().find((x) => x.id === pasta.slice(2)) : null;
      // processos que combinam com a pasta, mas estão noutro lugar (ainda rascunho, na caixa pessoal em vez da do setor…)
      const fora = pp && P.temTriagem(pp) ? foraDaPasta(pp) : [];
      const avisos = pp && P.temTriagem(pp) ? P.avisosRoteiro(pp.assuntos, ctxPastas()) : [];
      if (!l.length) {
        // pasta personalizada vazia: explica o que entra nela sozinho e, sem critério de triagem, por que nada entra
        const dica = pp && P.semCriterio(pp)
          ? `A pasta “${pp.nome}” não tem critério de triagem, então nenhum processo entra nela sozinho. ${podeGerenciar() ? 'Em “⚙ Pastas”' : 'O contador pode, em Setores › Pastas,'} marcar o assunto (ou a UG, ou quem abre o processo) para os processos irem direto para ela; ou mova-os para cá com “Mover para” ou arrastando.`
          : pp && P.temTriagem(pp)
            ? `${P.descreverTriagem(pp, ctxPastas())}. Entram nesta pasta, sozinhos, os processos com esses critérios que chegam à Caixa de Entrada ${caixa === 'pessoal' ? 'da sua caixa pessoal' : 'da caixa deste setor'}.`
            : 'Use “Novo processo” para abrir um processo ou “Nova comunicação” para redigir uma CI ou um ofício.';
        if (pasta === 'assinar' && caixa === 'pessoal') { por($lista, h('div', { class: 'empty-state' }, 'Nenhum documento à espera da sua assinatura.', h('div', { class: 'help' }, 'Quando alguém pedir a sua assinatura num documento, o processo aparece aqui.'))); return; }
        por($lista, h('div', { class: 'empty-state' }, pasta === 'entrada' && caixa !== 'todos' ? 'Sua caixa de entrada está vazia.' : 'Nenhum processo nesta pasta.',
          h('div', { class: 'help' + (pp && P.semCriterio(pp) ? ' aviso-inline' : '') }, dica)),
          !fora.length && avisos.length ? h('div', { class: 'notice warn aviso-roteiro' }, avisos.map((t) => h('p', {}, t))) : null,
          blocoFora(fora, avisos, true));
        return;
      }
      if (master && homolog && !acomp) {
        const nomePasta = emPasta(pasta) ? (pp ? pp.nome : 'pasta') : ({ entrada: 'Caixa de Entrada', enviados: 'Itens Enviados', rascunhos: 'Rascunhos', arquivados: 'Arquivados', todos: 'Todos os processos' })[caixa === 'todos' ? 'todos' : pasta] || 'pasta';
        por($lista, h('div', { class: 'esvaziar-barra' }, h('button', { type: 'button', class: 'btn small danger esvaziar', onclick: () => excluir(l, {
          titulo: `Esvaziar “${nomePasta}”`,
          aviso: `Serão excluídos os ${l.length} processo(s) listados em “${nomePasta}”${filtro.busca || filtro.modo !== 'todos' || filtro.assunto ? ', com a busca e os filtros atuais' : ''}. A exclusão vale para todos: eles somem também das caixas de quem os enviou ou recebeu.`,
        }) }, `Esvaziar esta pasta (${l.length})…`)));
      }
      if (pasta === 'assinar' && caixa === 'pessoal') {
        por($lista, h('div', { class: 'notice info' }, 'Abra o processo e use “Abrir e assinar” para ver o documento e escolher onde fica o selo de assinatura, ou selecione vários e use “Assinar os selecionados…”: o selo vai para a última folha de cada documento, sem sobrepor as assinaturas que já estão lá.'));
      }
      const todos = h('input', { type: 'checkbox', 'aria-label': 'Selecionar todos', checked: l.every((f) => marcados.has(f.id)) || null, onchange: (e) => { l.forEach((f) => (e.target.checked ? marcados.add(f.id) : marcados.delete(f.id))); desenharLote(); desenharLista(); } });
      por($lista, h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel lista-fluxos' },
        h('thead', {}, h('tr', {}, h('th', { class: 'col-sel' }, todos), h('th', { class: 'col-fav' }), ['Nº', 'Processo', 'Com', 'Situação', 'Prazo', 'Última movimentação', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, l.map(linha)))), blocoFora(fora, avisos, false));
    }

    const ctxPastas = () => ({ caixa, assuntos: est.assuntos || [], ugs: est.ugs || [], setores: est.setores || [], podeEditar: podeGerenciar() });

    /**
     * Processos que combinam com a triagem da pasta, mas não estão nela, e onde estão: na Caixa de Entrada ou noutra
     * pasta desta caixa (movidos à mão, pasta mais específica…), ainda em rascunho (com o destino que o roteiro sugere),
     * na caixa pessoal de um membro em vez da caixa do setor (o roteiro das retenções manda ao contador da UG), ou na
     * caixa do setor em vez da pessoal. Os que a caixa já enviou adiante e os arquivados não entram.
     */
    function foraDaPasta(pp) {
      const pastas = pastasPers();
      const ids = P.subarvore(pastas, pp.id);
      const gente = genteDaCaixa(caixa);
      const sid = caixa.startsWith('setor:') ? caixa.slice(6) : '';
      const meusSetores = F.setoresDoUsuario(est.setores || [], u.uid).map((s) => s.id);
      const dir = F.montarDiretorio(est.setores || [], est.ugs || []);
      const nomeDe = (id) => (dir.get(id) || {}).nome || id;
      const setor = (id) => ((est.setores || []).find((s) => s.id === id) || {}).nome || id;
      const lista = (l) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1] : l[0]);
      const soEu = (ids) => ids.length === 1 && ids[0] === u.uid;
      const caixaDe = (ids) => (soEu(ids) ? 'você, na sua caixa pessoal (“Minha caixa”)' : lista(ids.map(nomeDe)) + ', na caixa pessoal');
      const ctx = { setores: est.setores || [], ugs: est.ugs || [], tramites: [] };
      const out = [];
      (est.fluxos || []).forEach((f) => {
        if (f.status === 'arquivado' || !P.combina(f, pastas, pp.id)) return;
        const p = pastaNaCaixa(f, caixa);
        if (emPasta(p) && ids.has(p.slice(2))) return;
        const base = baseNaCaixa(f, caixa);
        if (base === 'enviados' || base === 'arquivados') return;
        let texto;
        if (base === 'entrada') texto = P.explicar(f, pcfg[caixa], gente, ctxPastas()).resumo;
        else if (f.status === 'rascunho') {
          const quem = base === 'rascunhos' || f.criadoPor === u.uid ? 'seu' : `de ${f.criadoPorNome || nomeDe(f.criadoPor)}`;
          const a = (est.assuntos || []).find((x) => x.id === f.assuntoId);
          const s = F.sugerirProximo(a, f, ctx);
          const dest = s.sem ? [] : s.destinos || [];
          const aqui = dest.some((d) => (d.tipo === 'setor' ? (sid ? d.id === sid : false) : !sid && d.id === u.uid));
          const pessoas = sid ? dest.filter((d) => d.tipo === 'usuario' && gente.includes(d.id)) : [];
          const setores = sid ? [] : dest.filter((d) => d.tipo === 'setor' && meusSetores.includes(d.id));
          if (base !== 'rascunhos' && !aqui && !pessoas.length && !setores.length) return;
          texto = `Ainda é rascunho ${quem}: não foi enviado.`;
          if (aqui) texto += ' Pelo roteiro, virá para esta caixa quando for enviado.';
          else if (pessoas.length) texto += ` Pelo roteiro, irá para ${caixaDe(pessoas.map((d) => d.id))}, e não para a caixa deste setor.`;
          else if (setores.length) texto += ` Pelo roteiro, irá para o setor ${lista(setores.map((d) => setor(d.id)))}, e não para a sua caixa pessoal.`;
        } else if (sid) {
          const com = (f.comUids || []).filter((x) => gente.includes(x));
          if (!com.length) return;
          texto = `Está com ${caixaDe(com)}, e não na caixa deste setor: foi enviado ${soEu(com) ? 'a você' : com.length > 1 ? 'a essas pessoas' : 'à pessoa'}, e não ao setor.`;
        } else {
          const com = (f.comSetores || []).filter((x) => meusSetores.includes(x));
          if (!com.length) return;
          texto = `Está na caixa do setor ${lista(com.map(setor))}, e não na sua caixa pessoal: foi enviado ao setor.`;
        }
        out.push({ f, texto });
      });
      return out;
    }

    /** Quadro "processos que combinam com esta pasta, mas não estão nela" (aberto quando a pasta está vazia). */
    function blocoFora(fora, avisos, aberto) {
      if (!fora.length) return null;
      const MAX = 10;
      const n = fora.length;
      return h('details', { class: 'fora-pasta', open: aberto || null },
        h('summary', {}, n === 1 ? '1 processo combina com a triagem desta pasta, mas não está nela' : `${n} processos combinam com a triagem desta pasta, mas não estão nela`),
        avisos.map((t) => h('p', { class: 'help aviso-inline' }, t)),
        h('ul', {}, fora.slice(0, MAX).map(({ f, texto }) => h('li', {},
          h('a', { href: '#/fluxos/' + f.id }, F.rotuloNumero(f) + ' – ' + f.titulo), h('div', { class: 'help' }, texto)))),
        n > MAX ? h('p', { class: 'help' }, `… e mais ${n - MAX}.`) : null);
    }

    function linha(f) {
      const nao = naoLido(f);
      const fav = (f.favoritoPor || []).includes(u.uid);
      const meu = (f.acesso || []).includes(u.uid);
      const arq = (f.arquivadoPor || []).includes(u.uid);
      const noSetor = caixa.startsWith('setor:');
      const sid = noSetor ? caixa.slice(6) : null;
      const arqSetor = noSetor && (f.arquivadoSetores || []).includes(sid);
      const com = F.nomesCom(f, est.setores, est.ugs);
      const abrir = () => { location.hash = '#/fluxos/' + f.id; };
      let botao = null;
      if (f.status === 'rascunho') botao = null;
      else if (noSetor && f.status !== 'arquivado' && F.pastaSetor(f, sid) !== null) {
        botao = h('button', { type: 'button', class: 'btn small', title: arqSetor ? 'Devolver à caixa do setor' : 'Tirar da caixa de entrada do setor', onclick: async (e) => { e.stopPropagation(); try { await F.arquivarNoSetor(f, sid, !arqSetor); } catch (er) { RG.toast(er.message, 'erro'); } } }, arqSetor ? 'Desarquivar' : 'Arquivar no setor');
      } else if (meu && (caixa === 'pessoal') && (f.status !== 'arquivado' || arq)) {
        botao = h('button', { type: 'button', class: 'btn small', title: arq ? 'Devolver à sua caixa' : 'Tirar só da sua caixa de entrada', onclick: async (e) => { e.stopPropagation(); try { await F.arquivarParaMim(f, !arq); } catch (er) { RG.toast(er.message, 'erro'); } } }, arq ? 'Desarquivar' : 'Arquivar para mim');
      }
      // processo guardado numa pasta que voltou à Caixa de Entrada porque alguém de fora da caixa acrescentou informação
      const sit = comPastas(caixa) ? situar(f, caixa) : { voltou: null };
      const voltou = sit.voltou && pastasPers().some((x) => x.id === sit.voltou) ? sit.voltou : null;
      const nomeVoltou = voltou ? P.nomeDaPasta(pastasPers(), voltou) : '';
      // arrastar até uma pasta (só o que está na Caixa de Entrada desta caixa e se ela tem pastas)
      const arrasta = comPastas(caixa) && pastasPers().length && baseNaCaixa(f, caixa) === 'entrada';
      const aoArrastar = (e) => {
        const ids = marcados.has(f.id) ? [...marcados] : [f.id];
        e.dataTransfer.setData(TIPO_ARRASTE, JSON.stringify(ids));
        e.dataTransfer.setData('text/plain', ids.length > 1 ? `${ids.length} processos` : F.rotuloNumero(f));
        e.dataTransfer.effectAllowed = 'move';
      };
      return h('tr', { class: 'linha-fluxo' + (nao ? ' nao-lido' : ''), tabindex: 0, draggable: arrasta ? 'true' : null, ondragstart: arrasta ? aoArrastar : null, onclick: abrir, onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) abrir(); } },
        h('td', { class: 'col-sel', onclick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', 'aria-label': 'Selecionar', checked: marcados.has(f.id) || null, onchange: (e) => { if (e.target.checked) marcados.add(f.id); else marcados.delete(f.id); desenharLote(); } })),
        h('td', { class: 'col-fav', onclick: (e) => e.stopPropagation() }, meu ? h('button', { type: 'button', class: 'fav' + (fav ? ' ligado' : ''), title: fav ? 'Remover dos favoritos' : 'Marcar como favorito', 'aria-label': fav ? 'Remover dos favoritos' : 'Marcar como favorito', onclick: async () => { try { await F.favoritar(f, !fav); } catch (er) { RG.toast(er.message, 'erro'); } } }, fav ? '★' : '☆') : null),
        h('td', { class: 'num-proc' }, F.rotuloNumero(f)),
        h('td', {}, nao ? h('span', { class: 'ponto', title: 'Não lido', 'aria-label': 'Não lido' }) : null,
          h('a', { href: '#/fluxos/' + f.id, onclick: (e) => e.stopPropagation() }, f.titulo), nao ? h('span', { class: 'etiqueta-novo' }, 'Novo') : null,
          f.excluindo ? h('span', { class: 'etiqueta-excluindo', title: 'A exclusão deste processo foi iniciada e não terminou.' }, 'Em exclusão') : null,
          voltou ? h('span', { class: 'etiqueta-voltou', title: `Estava na pasta “${nomeVoltou}” e voltou para a Caixa de Entrada porque alguém de fora da caixa acrescentou informação.` }, 'Informação nova') : null,
          h('div', { class: 'help' }, cat(f.assuntoNome, f.criadoPorNome ? `aberto por ${f.criadoPorNome}` : ''),
            voltou ? h('span', { class: 'voltou-acao' }, ' · ', h('button', { type: 'button', class: 'link', title: `Guardar de novo na pasta “${nomeVoltou}”`, onclick: (e) => { e.stopPropagation(); moverPara([f.id], voltou); } }, `devolver à pasta “${nomeVoltou}”`)) : null)),
        h('td', {}, f.status === 'tramitando' ? (com.join(', ') || '—') : f.status === 'rascunho' ? h('span', { class: 'help' }, 'Autor') : '—'),
        h('td', {}, X.seloSituacao(f)),
        h('td', {}, X.textoPrazo(f)),
        h('td', {}, f.atualizadoPorNome || '—', h('div', { class: 'help' }, UI.relativo(f.atualizadoEm))),
        h('td', { class: 'act' }, arrasta ? h('button', { type: 'button', class: 'btn small porque', title: 'Por que este processo está nesta pasta?', 'aria-label': `Por que ${F.rotuloNumero(f)} está nesta pasta?`, onclick: (e) => { e.stopPropagation(); porQue(f); } }, '?') : null, botao,
          podeExcluir(f) ? h('button', { type: 'button', class: 'btn small danger excluir', title: f.excluindo ? 'Concluir a exclusão interrompida' : 'Excluir o processo (contador)', 'aria-label': `Excluir ${F.rotuloNumero(f) || f.titulo}`, onclick: (e) => { e.stopPropagation(); excluir([f]); } }, f.excluindo ? 'Concluir exclusão' : 'Excluir') : null));
    }

    /** Explica onde o processo está nas pastas da caixa e o resultado da triagem em cada pasta. */
    async function porQue(f) {
      const cfg = pcfg[caixa];
      if (!cfg) return;
      const editar = await P.porQue(f, cfg, genteDaCaixa(caixa), ctxPastas());
      if (editar) gerenciarPastas();
    }

    // --- Acompanhamento das retenções por competência (perfil master) ---

    function acompanhamento() {
      const bal = acompLayout === 'balancete';
      const ugs = est.ugs.filter((g) => g.ativo !== false);
      const modelos = (est.assuntos || []).filter((a) => a.layout === acompLayout && a.ativo !== false);
      const porUG = {};
      (est.fluxos || []).filter((f) => f.layout === acompLayout && f.competencia === compAcomp).forEach((f) => { if (!porUG[f.ugId] || f.status !== 'arquivado') porUG[f.ugId] = f; });
      const contagem = { nao_aberto: 0, rascunho: 0, tramitando: 0, pausado: 0, arquivado: 0, atraso: 0, assinar: 0 };
      const prazoPadrao = modelos[0] ? M.calcularPrazo(modelos[0].prazoAbertura, { competencia: compAcomp }) : null;
      ugs.forEach((g) => {
        const f = porUG[g.id];
        contagem[f ? F.situacao(f).id : 'nao_aberto']++;
        if (f && (f.assinar || []).length) contagem.assinar++;
        if (f ? X.vencido(f) || (f.status === 'rascunho' && f.prazo && UI.diasAte(f.prazo) < 0) : (prazoPadrao && UI.diasAte(prazoPadrao) < 0)) contagem.atraso++;
      });
      const bloco = (n, rot, cls) => h('div', { class: 'bloco-n ' + (cls || ''), style: 'cursor:default' }, h('span', { class: 'bloco-num' }, n), h('span', { class: 'bloco-rot' }, rot));
      const selComp = h('input', { type: 'month', value: compAcomp, 'aria-label': 'Competência', onchange: (e) => { if (M.COMP_RE.test(e.target.value)) { compAcomp = e.target.value; desenharLista(); } } });
      const selRotina = h('select', { 'aria-label': 'Rotina', onchange: (e) => { acompLayout = e.target.value; RG.storage.setPref('fluxos-acomp', acompLayout); desenharLista(); } },
        h('option', { value: 'retencoes_reinf', selected: !bal || null }, 'Retenções – EFD-Reinf'), h('option', { value: 'balancete', selected: bal || null }, 'Balancete mensal'));
      const gerentes = (g) => (g.gerentesNomes || []).map((x) => x.nome).join(', ');
      const dir = F.montarDiretorio(est.setores, est.ugs);
      const nomeUid = (uid) => ((dir.get(uid) || {}).nome) || ((est.ugs || []).find((g) => g.ordenadorUid === uid) || {}).ordenadorNome || 'usuário';
      const assinaturas = (f) => (!f ? '—' : (f.assinar || []).length ? h('span', { class: 'aviso-inline' }, `aguardando ${f.assinar.map(nomeUid).join(', ')}`) : f.status === 'arquivado' ? 'concluído' : f.status === 'rascunho' ? '—' : 'sem pendência');
      const ordenador = (g) => (RG.balancete.ordenadorAMao(g) ? [g.ordenadorNome, h('span', { class: 'help' }, ' (assina à mão)')]
        : g.ordenadorUid ? g.ordenadorNome || nomeUid(g.ordenadorUid) : h('span', { class: 'n-erro' }, 'não definido'));

      const linhas = ugs.map((g) => {
        const f = porUG[g.id];
        return h('tr', {},
          h('td', {}, g.sigla ? `${g.sigla} – ${g.nome}` : g.nome),
          bal ? h('td', {}, ordenador(g)) : h('td', {}, gerentes(g) || h('span', { class: 'n-erro' }, 'sem gerente')),
          h('td', {}, g.contadorNome || h('span', { class: 'n-erro' }, 'não definido')),
          h('td', {}, f ? X.seloSituacao(f) : h('span', { class: 'selo' }, 'Não aberto')),
          bal ? h('td', {}, assinaturas(f)) : null,
          h('td', {}, f && f.status === 'tramitando' ? (F.nomesCom(f, est.setores, est.ugs).join(', ') || '—') : '—'),
          h('td', {}, f ? X.textoPrazo(f) : (prazoPadrao ? h('span', { class: UI.diasAte(prazoPadrao) < 0 ? 'n-erro' : '' }, `${U.dateBR(prazoPadrao)} (envio)`) : '—')),
          h('td', {}, f && f.enviadoEm ? UI.dataHora(f.enviadoEm) : '—'),
          h('td', { class: 'act' }, f
            ? h('a', { class: 'btn small', href: '#/fluxos/' + f.id }, 'Abrir')
            : modelos[0] ? h('button', { type: 'button', class: 'btn small', onclick: () => dialogoNovo(est, { assuntoId: modelos[0].id, ugId: g.id, competencia: compAcomp }) }, 'Abrir processo') : null));
      });

      const exportar = () => UI.baixarCSV(`${bal ? 'balancete' : 'retencoes'}-${compAcomp}.csv`,
        ['UG', 'Competência', bal ? 'Ordenador de despesa' : 'Gerente(s) de GAF', 'Contador', 'Situação'].concat(bal ? ['Assinaturas pendentes'] : [], ['Com', 'Prazo', 'Enviado em']),
        ugs.map((g) => {
          const f = porUG[g.id];
          return [g.sigla || g.nome, M.rotuloCompetencia(compAcomp), bal ? g.ordenadorNome || '' : gerentes(g), g.contadorNome || '', f ? F.situacao(f).rotulo : 'Não aberto']
            .concat(bal ? [f && (f.assinar || []).length ? f.assinar.map(nomeUid).join(', ') : ''] : [],
              [f && f.status === 'tramitando' ? F.nomesCom(f, est.setores, est.ugs).join(', ') : '', f && F.prazoVigente(f) ? U.dateBR(F.prazoVigente(f)) : '', f && f.enviadoEm ? UI.dataHora(f.enviadoEm) : '']);
        }));

      return h('div', {},
        !modelos.length ? h('div', { class: 'notice warn' }, bal ? 'Nenhum assunto de balancete mensal ativo. Instale o modelo em “Assuntos”.' : 'Nenhum assunto de retenções da EFD-Reinf ativo. Instale o modelo em “Assuntos”.') : null,
        h('div', { class: 'filtros' }, h('label', { class: 'inline' }, 'Rotina', selRotina), h('label', { class: 'inline' }, 'Competência', selComp), h('button', { type: 'button', class: 'btn small', onclick: exportar }, 'Baixar CSV')),
        h('div', { class: 'blocos' },
          bloco(contagem.nao_aberto, 'Não abertos', 'st-nao_iniciado'), bloco(contagem.rascunho, bal ? 'Rascunhos' : 'Rascunhos (GAF)', 'st-em_preenchimento'),
          bloco(contagem.tramitando, 'Em tramitação', 'st-enviado'), bal ? bloco(contagem.assinar, 'Aguardando assinatura', 'st-devolvido') : bloco(contagem.pausado, 'Pausados', 'st-devolvido'),
          bloco(contagem.arquivado, 'Concluídos', 'st-aprovado'), bloco(contagem.atraso, 'Com prazo vencido', 'atraso')),
        ugs.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
          h('thead', {}, h('tr', {}, ['UG', bal ? 'Ordenador de despesa' : 'Gerente(s) de GAF', 'Contador responsável', 'Situação'].concat(bal ? ['Assinaturas'] : [], ['Com', 'Prazo', 'Enviado em', '']).map((t) => h('th', {}, t)))),
          h('tbody', {}, linhas))) : h('div', { class: 'empty-state' }, 'Nenhuma UG cadastrada.'));
    }

    function atualizar() { memo = new Map(); desenharHomolog(); desenharCaixas(); desenharPastas(); desenharAssuntos(); desenharLista(); podar(); }

    // --- Modo homologação e exclusão (só o contador) ---

    const podeExcluir = (f) => master && F.motivoNaoExcluir(f, u, homolog) === null;

    function desenharHomolog() {
      $homolog.innerHTML = '';
      if (!master) return;
      if (!homolog) {
        por($homolog, h('div', { class: 'homolog-off' }, h('button', { type: 'button', class: 'btn small link-homolog', title: 'Durante os testes: permite ao contador excluir processos já enviados e limpar toda a homologação', onclick: ligarHomolog }, 'Modo homologação…')));
        return;
      }
      por($homolog, h('div', { class: 'notice warn homolog-on' },
        h('div', {}, h('strong', {}, 'Modo homologação ligado. '),
          'O contador pode excluir processos já enviados (botão Excluir na linha, na seleção em lote ou “Esvaziar esta pasta”) e limpar toda a homologação. Ao entrar em produção, desligue: processos enviados deixam de poder ser excluídos.'),
        h('div', { class: 'homolog-acoes' },
          h('button', { type: 'button', class: 'btn small danger', onclick: limparTudo }, 'Limpar toda a homologação…'),
          h('button', { type: 'button', class: 'btn small', onclick: desligarHomolog }, 'Desligar (produção)'))));
    }

    async function ligarHomolog() {
      const ok = await UI.confirmar([
        'Com o modo homologação ligado, o contador pode excluir processos e comunicações já enviados e tramitados (com os trâmites selados e os anexos), esvaziar caixas e pastas, e limpar toda a homologação, zerando a numeração.',
        'Use só durante os testes. Ao entrar em produção, desligue: a partir daí, processo enviado não pode mais ser excluído, e o registro selado fica preservado.',
      ], { titulo: 'Ligar o modo homologação', ok: 'Ligar' });
      if (!ok) return;
      try { await F.definirHomologacao(true); RG.toast('Modo homologação ligado.'); } catch (e) { RG.toast(e.message, 'erro'); }
    }

    async function desligarHomolog() {
      const ok = await UI.confirmar('Desligar o modo homologação? Os processos já enviados deixam de poder ser excluídos (só o rascunho que nunca foi enviado continua podendo ser excluído pelo contador).', { titulo: 'Desligar o modo homologação', ok: 'Desligar' });
      if (!ok) return;
      try { await F.definirHomologacao(false); RG.toast('Modo homologação desligado: produção.'); } catch (e) { RG.toast(e.message, 'erro'); }
    }

    /** Exclui os processos (os que o contador pode excluir agora); o diálogo pede a senha e mostra o progresso. */
    async function excluir(lista, o) {
      const ok = lista.filter(podeExcluir);
      if (!ok.length) { RG.toast('Nenhum dos processos escolhidos pode ser excluído agora: os já enviados só com o modo homologação ligado.', 'erro'); return; }
      const fora = lista.length - ok.length;
      const aviso = [o && o.aviso, fora ? `${fora} dos processos escolhidos não ${fora === 1 ? 'pode' : 'podem'} ser excluído(s) agora e ${fora === 1 ? 'fica' : 'ficam'} de fora.` : ''].filter(Boolean).join(' ');
      const n = await X.dialogoExcluir(ok, Object.assign({}, o, { aviso }));
      if (!n) return;
      ok.forEach((f) => marcados.delete(f.id));
      desenharLote();
      RG.toast(n === 1 ? 'Processo excluído.' : `${n} processos excluídos.`);
    }

    async function limparTudo() {
      const l = est.fluxos || [];
      const com = l.filter((f) => F.avulsa(f)).length;
      const rasc = l.filter((f) => f.status === 'rascunho').length;
      const $prog = h('p', { class: 'help excl-progresso', role: 'status' });
      const r = await UI.dialogo({
        titulo: 'Limpar toda a homologação', largo: true,
        corpo: [
          h('div', { class: 'notice warn' }, h('strong', {}, 'Exclusão definitiva de todos os processos e comunicações. '),
            `Serão excluídos ${l.length} registro(s): ${l.length - com} processo(s) e ${com} comunicação(ões) (CI e ofício), ${rasc} deles ainda em rascunho, com os trâmites, anexos e recebimentos. Não há como desfazer; fica o registro no log de auditoria.`),
          h('p', { class: 'help' }, 'Continuam como estão: usuários, UGs, setores, assuntos, timbrados, as pastas das caixas (sem os processos) e os relatórios de gestão.'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'zerar', checked: true }),
            h('span', {}, 'Zerar também a numeração', h('small', {}, ' (o próximo processo volta a ser o nº 1 do ano, e a próxima CI ou ofício de cada setor sugere 001)'))),
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Para confirmar, digite LIMPAR'), h('input', { name: 'confirma', autocomplete: 'off', required: true })),
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Sua senha (confirmação)'), h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' })),
          $prog,
        ],
        botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Limpar toda a homologação', valor: 'ok', perigo: true, enviar: true }],
        validar: async (d, form) => {
          if (String(d.confirma || '').trim().toUpperCase() !== 'LIMPAR') return 'Digite LIMPAR no campo de confirmação.';
          const zerar = form.querySelector('input[name=zerar]').checked;
          let n;
          try {
            await N.confirmarSenha(d.senha);
            n = await F.limparHomologacao({ zerar, aoProgresso: (i, t) => { $prog.textContent = i < t ? `Excluindo ${i + 1} de ${t}…` : zerar ? 'Zerando a numeração…' : 'Concluindo…'; } });
          } catch (e) { $prog.textContent = ''; return e.message; }
          RG.toast(`Homologação limpa: ${n} registro(s) excluído(s)${zerar ? ' e numeração zerada' : ''}.`);
          return null;
        },
      });
      if (r) { marcados.clear(); desenharLote(); }
    }

    // --- Pastas personalizadas: um ouvinte por caixa (a pessoal e a de cada setor do usuário) ---

    function assinarPastas() {
      const ids = caixasDisponiveis().map((c) => c.id).filter(comPastas);
      Object.keys(pOuvintes).filter((c) => !ids.includes(c)).forEach((c) => { pOuvintes[c](); delete pOuvintes[c]; delete pcfg[c]; });
      ids.filter((c) => !pOuvintes[c]).forEach((c) => {
        pOuvintes[c] = P.assinar(c, (cfg) => { pcfg[c] = cfg; podados.delete(c); atualizar(); }, (msg, e) => {
          // sem as regras novas publicadas, as caixas continuam funcionando, só sem as pastas
          pcfg[c] = null;
          pastasFalha = e && e.code === 'permission-denied'
            ? 'As pastas ainda não estão disponíveis: o contador precisa publicar as regras novas do Firestore (Firestore › Regras).'
            : `Não foi possível ler as pastas: ${msg}`;
          atualizar();
        });
      });
    }

    // esquece os processos movidos que já foram arquivados (uma vez por caixa a cada leitura das pastas)
    const podados = new Set();
    function podar() {
      if (!est.fluxos) return;
      Object.keys(pcfg).forEach((c) => {
        const cfg = pcfg[c];
        if (!cfg || podados.has(c) || !Object.keys(cfg.colocados || {}).length) return;
        podados.add(c);
        P.limpar(c, cfg, est.fluxos, (f) => baseNaCaixa(f, c));
      });
    }

    assinarPastas();
    atualizar();

    const falha = (m) => { est.erro = m; desenharLista(); };
    const paradas = [
      F.assinarFluxos((l) => { est.fluxos = l; atualizar(); if (master) F.registrarNumerosAntigos(l); }, falha),
      N.assinarTodasUGs((l) => { est.ugs = l; atualizar(); }, falha),
      F.assinarSetores((l) => { est.setores = l; assinarPastas(); atualizar(); }, falha),
      F.assinarAssuntos((l) => { est.assuntos = l; F.garantirAssuntoGeral(l); desenharLista(); }, falha),
      // o timbrado só é usado nas comunicações: se a leitura falhar, as demais telas continuam funcionando
      RG.timbrado.assinar((l) => { est.timbrados = l; }, () => { est.timbrados = []; }),
      master ? F.assinarHomologacao((v) => { homolog = v; atualizar(); }) : () => {},
    ];
    return () => { paradas.forEach((p) => p()); Object.values(pOuvintes).forEach((p) => p()); };
  }

  RG.fluxosCaixas = { renderCaixas, dialogoNovo, dialogoComunicacao, assuntosAbriveis };
})(window.RG = window.RG || {});
