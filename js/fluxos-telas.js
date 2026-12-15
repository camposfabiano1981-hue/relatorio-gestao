/*
 * Telas do módulo Fluxos (modo online): caixas de entrada, acompanhamento por competência e a página do processo
 * (comunicação interna, anexos, linha do tempo e selos). Dados e regras de tramitação em js/fluxos.js.
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const U = RG.util;
  const N = RG.nuvem;
  const F = RG.fluxos;
  const M = RG.fluxosModelos;
  const UI = RG.ui;
  const Sel = RG.selo;

  const MODELO_PADRAO = 'retencoes_reinf';
  const PASTAS = [['entrada', 'Caixa de Entrada'], ['enviados', 'Itens Enviados'], ['rascunhos', 'Rascunhos'], ['arquivados', 'Arquivados']];
  const PREF_PASTA = 'fluxos-pasta';
  const EXTENSOES = '.pdf,.xlsx,.xls,.csv,.txt,.xml,.png,.jpg,.jpeg,.docx';

  // ---------- Auxiliares ----------

  const seloFluxo = (status) => h('span', { class: 'selo fx-' + status }, F.STATUS[status] || status);
  const mono = (hash, completo) => h('code', { class: 'selo-hash', title: hash }, completo ? hash : Sel.codigo(hash));
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const cat = (...a) => a.filter(Boolean).join(' · ');
  /** Acrescenta filhos ao elemento: achata listas e ignora null/false (o append() nativo escreveria “null” e “[object …]”). */
  const por = (el, ...filhos) => { el.append(...filhos.flat(Infinity).filter((x) => x != null && x !== false)); return el; };

  function competenciaAnterior() {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function textoPrazo(f) {
    const p = F.prazoVigente(f);
    if (!p) return h('span', { class: 'help' }, '—');
    const dias = UI.diasAte(p);
    const rotulo = f.status === 'rascunho' || f.status === 'devolvido' ? 'GAF' : 'EFD-Reinf';
    const txt = `${U.dateBR(p)} (${rotulo})`;
    if (dias != null && dias < 0) return h('span', { class: 'n-erro', title: 'Prazo vencido' }, txt, ' · vencido');
    if (dias != null && dias <= 2) return h('span', { class: 'n-alerta' }, txt, dias === 0 ? ' · hoje' : ` · ${dias} d`);
    return h('span', {}, txt);
  }

  function erroPagina($app, msg) {
    $app.innerHTML = '';
    por($app, RG.acesso.topo('fluxos'), h('main', { class: 'pagina' }, h('div', { class: 'notice warn' }, msg), h('a', { class: 'btn', href: '#/fluxos' }, 'Voltar às caixas')));
  }

  // ---------- Caixas de entrada ----------

  function renderCaixas($app) {
    const u = N.usuario();
    const master = N.ehMaster();
    const est = { fluxos: null, ugs: null, erro: null };
    const filtro = { busca: '', comp: '', naoLidos: false, status: '' };
    let pasta = RG.storage.getPref(PREF_PASTA, 'entrada');
    if (!PASTAS.some((p) => p[0] === pasta) && pasta !== 'acompanhamento' && !(master && pasta === 'todos')) pasta = 'entrada';
    let compAcomp = competenciaAnterior();
    document.title = 'Fluxos – Relatório de Gestão';

    const $pastas = h('div', { class: 'pastas', role: 'tablist' });
    const $filtros = h('div', { class: 'filtros' });
    const $lista = h('div');
    const $erro = h('div');

    const btnNovo = h('button', { type: 'button', class: 'btn primary', onclick: () => dialogoNovo(est, compAcomp) }, '+ Novo processo');
    $app.innerHTML = '';
    por($app, RG.acesso.topo('fluxos'), h('main', { class: 'pagina larga' },
      h('div', { class: 'pag-cab' },
        h('div', {}, h('h1', {}, 'Fluxos'),
          h('p', { class: 'help' }, 'Processos que tramitam entre setores, com caixa de entrada, anexos e selo por hash em cada trâmite. Modelo disponível: relatório mensal de retenções para a EFD-Reinf.')),
        h('div', { class: 'pag-acoes' }, btnNovo)),
      $erro, $pastas, $filtros, $lista));

    const busca = h('input', { type: 'search', placeholder: 'Buscar por processo, UG ou competência…', 'aria-label': 'Buscar', oninput: (e) => { filtro.busca = e.target.value.trim().toLowerCase(); desenharLista(); } });
    const selStatus = h('select', { 'aria-label': 'Situação', onchange: (e) => { filtro.status = e.target.value; desenharLista(); } },
      h('option', { value: '' }, 'Todas as situações'), Object.entries(F.STATUS).map(([k, v]) => h('option', { value: k }, v)));
    const selComp = h('select', { 'aria-label': 'Competência', onchange: (e) => { filtro.comp = e.target.value; desenharLista(); } });
    const chkNao = h('input', { type: 'checkbox', onchange: (e) => { filtro.naoLidos = e.target.checked; desenharLista(); } });
    por($filtros, busca, selStatus, selComp, h('label', { class: 'check' }, chkNao, 'Somente não lidos'));

    function visiveis() {
      return (est.fluxos || []).filter((f) => {
        if (pasta === 'todos') return true;
        return F.pastaDe(f, u.uid) === pasta;
      });
    }

    function desenharPastas() {
      $pastas.innerHTML = '';
      const todas = est.fluxos || [];
      const naoLidos = todas.filter((f) => (f.naoLidoPor || []).includes(u.uid) && F.pastaDe(f, u.uid) !== 'arquivados').length;
      const itens = PASTAS.map(([id, rotulo]) => {
        const n = todas.filter((f) => F.pastaDe(f, u.uid) === id).length;
        return [id, rotulo, id === 'entrada' ? naoLidos : 0, n];
      });
      if (master) itens.push(['todos', 'Setor Contabilidade (todos)', 0, todas.length]);
      itens.push(['acompanhamento', 'Acompanhamento por competência', 0, null]);
      itens.forEach(([id, rotulo, nao, n]) => {
        por($pastas, h('button', {
          type: 'button', role: 'tab', class: 'pasta' + (id === pasta ? ' ativa' : ''), 'aria-selected': id === pasta ? 'true' : 'false',
          onclick: () => { pasta = id; RG.storage.setPref(PREF_PASTA, id); desenharPastas(); desenharLista(); },
        }, rotulo, n != null ? h('span', { class: 'pasta-n' }, n) : null, nao ? h('span', { class: 'badge', title: 'Não lidos' }, nao) : null));
      });
    }

    function desenharCompetencias() {
      const comps = new Set((est.fluxos || []).map((f) => f.competencia));
      comps.add(competenciaAnterior());
      const lista = [...comps].sort().reverse();
      selComp.innerHTML = '';
      por(selComp, h('option', { value: '' }, 'Todas as competências'), lista.map((c) => h('option', { value: c, selected: c === filtro.comp || null }, M.rotuloCompetencia(c))));
    }

    function desenharLista() {
      $filtros.hidden = pasta === 'acompanhamento';
      $lista.innerHTML = '';
      if (est.erro) { $erro.innerHTML = ''; por($erro, h('div', { class: 'notice warn' }, est.erro)); }
      if (!est.fluxos || !est.ugs) { por($lista, UI.carregando('Carregando os processos…')); return; }
      if (pasta === 'acompanhamento') { por($lista, acompanhamento(est, compAcomp, (c) => { compAcomp = c; desenharLista(); })); return; }
      let l = visiveis();
      if (filtro.status) l = l.filter((f) => f.status === filtro.status);
      if (filtro.comp) l = l.filter((f) => f.competencia === filtro.comp);
      if (filtro.naoLidos) l = l.filter((f) => (f.naoLidoPor || []).includes(u.uid));
      if (filtro.busca) l = l.filter((f) => `${f.titulo} ${f.ugNome} ${f.ugSigla} ${M.rotuloCompetencia(f.competencia)}`.toLowerCase().includes(filtro.busca));
      l.sort((a, b) => (b.atualizadoEm || 0) - (a.atualizadoEm || 0));
      if (!l.length) {
        por($lista, h('div', { class: 'empty-state' }, pasta === 'entrada' ? 'Sua caixa de entrada está vazia.' : 'Nenhum processo nesta pasta.',
          h('div', { class: 'help' }, 'Use “Novo processo” para abrir o relatório de retenções de uma competência.')));
        return;
      }
      por($lista, h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel lista-fluxos' },
        h('thead', {}, h('tr', {}, ['Processo', 'UG', 'Competência', 'Situação', 'Prazo', 'Última movimentação', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, l.map((f) => linha(f))))));
    }

    function linha(f) {
      const nao = (f.naoLidoPor || []).includes(u.uid);
      const arq = (f.arquivadoPor || []).includes(u.uid);
      return h('tr', { class: 'linha-fluxo' + (nao ? ' nao-lido' : ''), tabindex: 0, onclick: () => { location.hash = '#/fluxos/' + f.id; },
        onkeydown: (e) => { if (e.key === 'Enter') location.hash = '#/fluxos/' + f.id; } },
      h('td', {}, nao ? h('span', { class: 'ponto', title: 'Não lido', 'aria-label': 'Não lido' }) : null,
        h('a', { href: '#/fluxos/' + f.id, onclick: (e) => e.stopPropagation() }, f.titulo),
        f.status === 'enviado' ? h('div', { class: 'help' }, `Com ${f.contadorNome || 'o contador'}`) : null),
      h('td', {}, f.ugSigla || f.ugNome),
      h('td', {}, M.rotuloCompetencia(f.competencia)),
      h('td', {}, seloFluxo(f.status)),
      h('td', {}, textoPrazo(f)),
      h('td', {}, f.atualizadoPorNome || '—', h('div', { class: 'help' }, UI.relativo(f.atualizadoEm))),
      h('td', { class: 'act' }, h('button', {
        type: 'button', class: 'btn small', title: arq ? 'Devolver à caixa' : 'Tirar só da minha caixa',
        onclick: async (e) => { e.stopPropagation(); try { await F.arquivarParaMim(f, !arq); } catch (er) { RG.toast(er.message, 'erro'); } },
      }, arq ? 'Desarquivar' : 'Arquivar')));
    }

    function atualizar() { desenharPastas(); desenharCompetencias(); desenharLista(); }
    atualizar();

    const falha = (m) => { est.erro = m; desenharLista(); };
    const paradas = [
      F.assinarFluxos((l) => { est.fluxos = l; atualizar(); }, falha),
      N.assinarUGs((l) => { est.ugs = l; atualizar(); }, falha),
    ];
    return () => paradas.forEach((p) => p());
  }

  /** Quadro por competência: situação do processo de cada UG (quem ainda não enviou, quem está atrasado). */
  function acompanhamento(est, comp, aoMudar) {
    const ugs = est.ugs.filter((g) => g.ativo !== false);
    const porUG = Object.fromEntries(est.fluxos.filter((f) => f.competencia === comp && f.modelo === MODELO_PADRAO).map((f) => [f.ugId, f]));
    const contagem = { nao_aberto: 0, rascunho: 0, enviado: 0, devolvido: 0, aceito: 0, transmitido: 0, atraso: 0 };
    ugs.forEach((g) => {
      const f = porUG[g.id];
      contagem[f ? f.status : 'nao_aberto']++;
      if (f ? (F.prazoVigente(f) && UI.diasAte(F.prazoVigente(f)) < 0) : (UI.diasAte(M.MODELOS[MODELO_PADRAO].prazosPadrao(comp).gaf) < 0)) contagem.atraso++;
    });
    const bloco = (n, rot, cls) => h('div', { class: 'bloco-n ' + (cls || ''), style: 'cursor:default' }, h('span', { class: 'bloco-num' }, n), h('span', { class: 'bloco-rot' }, rot));
    const selComp = h('input', { type: 'month', value: comp, 'aria-label': 'Competência', onchange: (e) => { if (M.COMP_RE.test(e.target.value)) aoMudar(e.target.value); } });
    const prazos = M.MODELOS[MODELO_PADRAO].prazosPadrao(comp);

    const linhas = ugs.map((g) => {
      const f = porUG[g.id];
      return h('tr', {},
        h('td', {}, g.sigla ? `${g.sigla} – ${g.nome}` : g.nome),
        h('td', {}, (g.gerentesNomes || []).map((x) => x.nome).join(', ') || h('span', { class: 'n-erro' }, 'sem gerente')),
        h('td', {}, g.contadorNome || h('span', { class: 'n-erro' }, 'não definido')),
        h('td', {}, f ? seloFluxo(f.status) : h('span', { class: 'selo' }, 'Não aberto')),
        h('td', {}, f ? textoPrazo(f) : h('span', { class: UI.diasAte(prazos.gaf) < 0 ? 'n-erro' : '' }, `${U.dateBR(prazos.gaf)} (GAF)`)),
        h('td', {}, f && f.enviadoEm ? UI.dataHora(f.enviadoEm) : '—'),
        h('td', { class: 'act' }, f
          ? h('a', { class: 'btn small', href: '#/fluxos/' + f.id }, 'Abrir')
          : h('button', { type: 'button', class: 'btn small', onclick: () => dialogoNovo(est, comp, g.id) }, 'Abrir processo')));
    });

    const exportar = () => UI.baixarCSV(`retencoes-${comp}.csv`,
      ['UG', 'Competência', 'Gerente(s) de GAF', 'Contador', 'Situação', 'Prazo vigente', 'Enviado em'],
      ugs.map((g) => { const f = porUG[g.id]; return [g.sigla || g.nome, M.rotuloCompetencia(comp), (g.gerentesNomes || []).map((x) => x.nome).join(', '), g.contadorNome || '', f ? F.STATUS[f.status] : 'Não aberto', f && F.prazoVigente(f) ? U.dateBR(F.prazoVigente(f)) : '', f && f.enviadoEm ? UI.dataHora(f.enviadoEm) : '']; }));

    return h('div', {},
      h('div', { class: 'filtros' }, h('label', { class: 'inline' }, 'Competência', selComp),
        h('button', { type: 'button', class: 'btn small', onclick: exportar }, 'Baixar CSV')),
      h('div', { class: 'blocos' },
        bloco(contagem.nao_aberto, 'Não abertos', 'st-nao_iniciado'), bloco(contagem.rascunho, 'Rascunhos', 'st-em_preenchimento'),
        bloco(contagem.enviado, 'Aguardando conferência', 'st-enviado'), bloco(contagem.devolvido, 'Devolvidos', 'st-devolvido'),
        bloco(contagem.aceito, 'A transmitir', 'st-enviado'), bloco(contagem.transmitido, 'Concluídos', 'st-aprovado'),
        bloco(contagem.atraso, 'Com prazo vencido', 'atraso')),
      ugs.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
        h('thead', {}, h('tr', {}, ['UG', 'Gerente(s) de GAF', 'Contador responsável', 'Situação', 'Prazo', 'Enviado em', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, linhas))) : h('div', { class: 'empty-state' }, 'Nenhuma UG cadastrada.'));
  }

  // ---------- Novo processo ----------

  async function dialogoNovo(est, comp, ugId) {
    if (!est.ugs) { RG.toast('Aguarde o carregamento das UGs.', 'erro'); return; }
    const ugs = est.ugs.filter((g) => g.ativo !== false);
    if (!ugs.length) { RG.toast('Nenhuma UG disponível. O contador precisa cadastrar a UG e vincular o gerente.', 'erro'); return; }
    const selUG = h('select', { name: 'ug', required: true }, ugs.map((g) => h('option', { value: g.id, selected: g.id === ugId || null }, g.sigla ? `${g.sigla} – ${g.nome}` : g.nome)));
    const mes = h('input', { type: 'month', name: 'competencia', value: comp || competenciaAnterior(), required: true });
    const aviso = h('div', { class: 'notice warn', hidden: true });
    const confere = () => {
      const g = ugs.find((x) => x.id === selUG.value);
      aviso.hidden = !!(g && g.contadorUid);
      aviso.textContent = 'Esta UG ainda não tem contador responsável. Você poderá preparar o rascunho, mas só poderá enviá-lo depois que o contador o definir em UGs.';
    };
    selUG.addEventListener('change', confere);
    let criado = null;
    const r = await UI.dialogo({
      titulo: 'Novo processo',
      corpo: [
        h('p', { class: 'help' }, `Modelo: ${M.MODELOS[MODELO_PADRAO].nome}. ${M.MODELOS[MODELO_PADRAO].descricao}`),
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Unidade gestora (CNPJ que transmite a EFD-Reinf)'), selUG),
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Competência (mês das retenções)'), mes),
        aviso],
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Abrir processo', valor: 'ok', primario: true, enviar: true }],
      aoAbrir: confere,
      validar: async (d) => {
        const g = ugs.find((x) => x.id === d.ug);
        if (!g) return 'Escolha a unidade gestora.';
        if (!M.COMP_RE.test(d.competencia)) return 'Informe a competência (mês e ano).';
        const id = `${MODELO_PADRAO}_${g.id}_${d.competencia}`;
        if (await F.existe(id)) { criado = id; return null; }
        try { criado = await F.criarFluxo(g, d.competencia, MODELO_PADRAO); } catch (e) { return e.message; }
        return null;
      },
    });
    if (r && criado) location.hash = '#/fluxos/' + criado;
  }

  // ---------- Página do processo ----------

  function renderProcesso($app, id) {
    const u = N.usuario();
    let f = null, tramites = [], arquivos = [], vistas = [];
    let carregou = { f: false, t: false, a: false };
    let dados = null; // conteúdo em edição
    let salvoJSON = null; // último conteúdo gravado ou recebido do servidor
    const meus = new Set(); // conteúdos que esta tela gravou (para ignorar o eco do servidor)
    let timer = null, salvando = null, modoEd = null, jsonExibido = null, marcado = false, fechada = false;
    document.title = 'Processo – Fluxos';

    const $cab = h('div'), $aviso = h('div'), $acoes = h('div', { class: 'pag-acoes acoes-fluxo' });
    const $ci = h('section', { class: 'card' }), $anexos = h('section', { class: 'card' }), $linha = h('section', { class: 'card' });
    const $estado = h('span', { class: 'help', role: 'status' });
    $app.innerHTML = '';
    por($app, RG.acesso.topo('fluxos'), h('main', { class: 'pagina larga' },
      h('p', {}, h('a', { href: '#/fluxos' }, '← Caixas de entrada')), $cab, $aviso, $acoes,
      h('div', { class: 'proc-grid' }, h('div', {}, $ci), h('div', {}, $anexos, $linha))));
    por($ci, UI.carregando('Abrindo o processo…'));

    const nAnexos = () => arquivos.length;
    const modelo = () => M.MODELOS[(f && f.modelo) || MODELO_PADRAO];

    // --- Salvamento do rascunho ---

    function estado(txt, erro) { $estado.textContent = txt; $estado.className = 'help' + (erro ? ' n-erro' : ''); }

    function agendar() {
      estado('Alterações não salvas…');
      clearTimeout(timer);
      timer = setTimeout(salvarAgora, 1200);
    }

    async function salvarAgora() {
      clearTimeout(timer);
      timer = null;
      if (salvando) await salvando;
      if (!f || !F.podeEditar(f, u) || !dados) return;
      const json = JSON.stringify(dados);
      if (json === salvoJSON) { estado('Salvo'); return; }
      meus.add(json);
      estado('Salvando…');
      // Se o usuário mexeu durante a gravação, continua “não salvo” até o próximo ciclo.
      salvando = F.salvarConteudo(f, dados).then(() => { salvoJSON = json; estado(timer ? 'Alterações não salvas…' : 'Salvo'); }, (e) => { meus.delete(json); estado('Não foi possível salvar: ' + e.message, true); });
      await salvando;
      salvando = null;
    }

    // --- Atualização a cada mudança no servidor ---

    function atualizar() {
      if (fechada || !(carregou.f && carregou.t && carregou.a)) return;
      if (!f) { erroPagina($app, 'Processo não encontrado ou sem permissão de acesso.'); return; }
      if (!marcado) { marcado = true; F.marcarVisto(f); }
      desenharCab(); desenharAvisos(); desenharAcoes(); desenharAnexos(); desenharLinha();
      const ed = F.podeEditar(f, u);
      const remoto = f.dadosJSON !== salvoJSON && !meus.has(f.dadosJSON);
      if (ed !== modoEd || (ed && remoto && !timer && !salvando) || (!ed && f.dadosJSON !== jsonExibido)) {
        if (ed) { dados = JSON.parse(f.dadosJSON); salvoJSON = f.dadosJSON; estado('Salvo'); }
        modoEd = ed; jsonExibido = f.dadosJSON;
        desenharCI();
      } else if (ed) { atualizarVerificacao(); }
    }

    function desenharCab() {
      const ultimo = tramites[tramites.length - 1];
      const visto = vistas.filter((v) => v.uid !== u.uid).sort((a, b) => b.em - a.em).map((v) => `${v.nome} (${UI.relativo(v.em)})`);
      $cab.innerHTML = '';
      por($cab, 
        h('div', { class: 'pag-cab' },
          h('div', {},
            h('h1', {}, f.titulo),
            h('p', { class: 'help' }, cat(`UG: ${f.ugNome}`, `Competência ${M.rotuloCompetencia(f.competencia)}`,
              `GAF: ${(f.gerentesNomes || []).map((g) => g.nome).join(', ') || '—'}`, `Contador: ${f.contadorNome || 'não definido'}`))),
          h('div', { class: 'cab-selos' }, seloFluxo(f.status), h('div', {}, textoPrazo(f)),
            ultimo ? h('div', { class: 'help' }, 'Selo atual: ', mono(ultimo.hash)) : null)),
        visto.length ? h('p', { class: 'help' }, 'Visto por: ', visto.join('; ')) : null);
    }

    function desenharAvisos() {
      $aviso.innerHTML = '';
      const dev = tramites.filter((t) => t.tipo === 'devolucao').pop();
      if (f.status === 'devolvido' && dev) por($aviso, h('div', { class: 'notice warn' }, h('strong', {}, `Devolvido por ${dev.nome}: `), dev.texto));
      if (['rascunho', 'devolvido'].includes(f.status) && !f.contadorUid) por($aviso, h('div', { class: 'notice warn' }, 'Esta UG ainda não tem contador responsável. O envio só será liberado depois que o contador o definir em UGs.'));
      if (f.status === 'transmitido' && f.transmissao) {
        const t = f.transmissao;
        por($aviso, h('div', { class: 'notice info' }, h('strong', {}, 'Transmitido à EFD-Reinf. '), cat(`Recibo: ${t.recibo}`, t.data ? `em ${U.dateBR(t.data)}` : '', (t.eventos || []).length ? `eventos ${t.eventos.join(', ')}` : '', t.por ? `por ${t.por}` : '')));
      }
    }

    // --- Ações ---

    function desenharAcoes() {
      const disp = F.acoesDisponiveis(f, u);
      const eu = u.uid;
      const arq = (f.arquivadoPor || []).includes(eu);
      const btn = (rotulo, fn, cls) => h('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: fn }, rotulo);
      $acoes.innerHTML = '';
      if (disp.includes('envio')) por($acoes, btn(f.status === 'devolvido' ? 'Corrigir e reencaminhar ao contador' : 'Encaminhar ao contador', acaoEnvio, 'primary'));
      if (disp.includes('aceite')) por($acoes, btn('Conferir e aceitar', acaoAceite, 'primary'));
      if (disp.includes('transmissao')) por($acoes, btn('Registrar transmissão', acaoTransmissao, 'primary'));
      if (disp.includes('devolucao')) por($acoes, btn('Devolver ao GAF', acaoDevolucao));
      if (disp.includes('cancelamento')) por($acoes, btn('Cancelar envio', acaoCancelamento));
      if (disp.includes('despacho')) por($acoes, btn('Adicionar informação', acaoDespacho));
      if (disp.includes('prazo')) por($acoes, btn('Ajustar prazos', acaoPrazo));
      por($acoes, btn('Conferir selos', acaoConferirSelos), btn('Baixar PDF (CI e selos)', acaoPDF));
      if (f.status !== 'rascunho') por($acoes, btn(arq ? 'Desarquivar' : 'Arquivar para mim', async () => { try { await F.arquivarParaMim(f, !arq); RG.toast(arq ? 'Processo devolvido à sua caixa.' : 'Processo arquivado só para você.'); } catch (e) { RG.toast(e.message, 'erro'); } }));
      if (f.seq === 0 && f.status === 'rascunho' && F.podeEditar(f, u)) por($acoes, btn('Descartar rascunho', acaoDescartar, 'danger'));
      por($acoes, $estado);
    }

    const pendentes = () => arquivos.filter((a) => a.tramite == null);

    /** Campo de senha + explicação do selo, comuns às ações assinadas. */
    function blocoSenha() {
      return [
        h('div', { class: 'notice info' }, 'Ao confirmar, o sistema registra o trâmite com o seu nome, a data e a hora e calcula o selo SHA-256 (impressão digital), encadeado ao do trâmite anterior. Confirme com a senha da sua conta.'),
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Sua senha'), h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' })),
      ];
    }

    const listaPendentes = () => (pendentes().length
      ? h('div', {}, h('div', { class: 'lbl' }, 'Anexos que serão selados neste trâmite'),
        h('ul', { class: 'lista-simples' }, pendentes().map((a) => h('li', {}, a.arquivo, ' ', h('span', { class: 'help' }, `${kb(a.tamanho)} · SHA-256 ${Sel.codigo(a.sha256)}`)))))
      : null);

    /** Abre o diálogo de uma ação assinada e executa o trâmite quando confirmado. */
    async function acaoAssinada(tipo, o) {
      let selo = null;
      const r = await UI.dialogo({
        titulo: o.titulo, largo: !!o.largo,
        corpo: [].concat(o.corpo || [], blocoSenha()),
        botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: o.botao, valor: 'ok', primario: !o.perigo, perigo: o.perigo, enviar: true }],
        validar: async (d, form) => {
          try {
            // Com preparo antes do trâmite (ex.: envio do recibo), confirma a senha primeiro para não deixar anexos soltos.
            if (o.extra) await N.confirmarSenha(d.senha);
            const extra = o.extra ? await o.extra(d, form) : {};
            selo = await F.tramitar(f, tipo, Object.assign({ texto: d.texto, senha: d.senha, senhaConfirmada: !!o.extra, anexos: o.semAnexos ? [] : pendentes() }, extra));
          } catch (e) { return e.message; }
          return null;
        },
      });
      if (r && selo) RG.toast(`${o.pronto || 'Trâmite registrado'}. Selo ${Sel.codigo(selo.hash)}.`);
      return !!(r && selo);
    }

    const campoTexto = (rotulo, o) => h('label', { class: 'field full' }, h('span', { class: 'lbl' }, rotulo),
      h('textarea', { name: 'texto', rows: 3, required: o && o.obrigatorio ? true : null, minlength: o && o.min ? o.min : null, maxlength: 4000, placeholder: (o && o.dica) || '' }));

    async function acaoEnvio() {
      await salvarAgora();
      const v = modelo().validar(dados, nAnexos());
      if (!f.contadorUid) v.erros.unshift('A UG não tem contador responsável definido.');
      if (v.erros.length) {
        await UI.dialogo({
          titulo: 'Ainda falta preencher', largo: true,
          corpo: [h('p', {}, 'Corrija os itens abaixo para encaminhar o processo ao contador:'), h('ul', { class: 'lista-simples n-erro' }, v.erros.map((e) => h('li', {}, e)))],
        });
        return;
      }
      await acaoAssinada('envio', {
        titulo: 'Encaminhar ao contador', botao: 'Assinar e encaminhar', pronto: 'Processo encaminhado', largo: true,
        corpo: [
          h('p', {}, 'Destinatário: ', h('strong', {}, f.contadorNome), ' (Setor de Contabilidade).'),
          h('p', {}, `Será selado o conteúdo atual da CI e do resumo por tributo (${M.rotuloCompetencia(f.competencia)}).`),
          v.avisos.length ? h('ul', { class: 'lista-simples n-alerta' }, v.avisos.map((a) => h('li', {}, a))) : null,
          listaPendentes(), campoTexto('Mensagem ao contador (opcional)')],
      });
    }

    const acaoCancelamento = () => acaoAssinada('cancelamento', {
      titulo: 'Cancelar envio', botao: 'Cancelar envio', pronto: 'Envio cancelado', semAnexos: true,
      corpo: [h('p', {}, 'O processo volta a ser rascunho para você. Só é possível enquanto o contador ainda não abriu o processo.'), campoTexto('Motivo (opcional)')],
    });

    const acaoAceite = () => acaoAssinada('aceite', {
      titulo: 'Conferir e aceitar', botao: 'Assinar e aceitar', pronto: 'Conferência registrada',
      corpo: [h('p', {}, `Confirmo que conferi o relatório do SCPI e o resumo por tributo da competência ${M.rotuloCompetencia(f.competencia)} de ${f.ugSigla || f.ugNome}.`), listaPendentes(), campoTexto('Observação (opcional)')],
    });

    const acaoDevolucao = () => acaoAssinada('devolucao', {
      titulo: 'Devolver ao GAF', botao: 'Assinar e devolver', pronto: 'Processo devolvido', perigo: false,
      corpo: [h('p', {}, 'O processo volta para a caixa do gerente de GAF, que poderá corrigir e reencaminhar.'), listaPendentes(), campoTexto('Motivo da devolução', { obrigatorio: true, min: 5, dica: 'Explique o que precisa ser corrigido.' })],
    });

    async function acaoTransmissao() {
      const evs = F.EVENTOS_REINF.map((e) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'ev-' + e, value: e }), e));
      const arquivo = h('input', { type: 'file', name: 'comprovante', accept: EXTENSOES });
      await acaoAssinada('transmissao', {
        titulo: 'Registrar transmissão à EFD-Reinf', botao: 'Assinar e concluir', pronto: 'Transmissão registrada', largo: true,
        corpo: [
          h('p', { class: 'help' }, 'A transmissão é feita fora da plataforma, com o certificado digital do CNPJ da UG (e-CAC ou sistema contábil). Aqui fica o registro do recibo.'),
          h('div', { class: 'grid' },
            h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Número do recibo'), h('input', { name: 'recibo', required: true, maxlength: 120 })),
            h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Data da transmissão'), h('input', { type: 'date', name: 'data', required: true, value: U.todayISO() }))),
          h('div', {}, h('div', { class: 'lbl' }, 'Eventos transmitidos'), h('div', { class: 'chips' }, evs)),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Comprovante / recibo (opcional)'), arquivo),
          listaPendentes(), campoTexto('Observação (opcional)')],
        extra: async (d, form) => {
          const eventos = F.EVENTOS_REINF.filter((e) => form.querySelector(`[name="ev-${e}"]`).checked);
          if (!String(d.recibo || '').trim()) throw new Error('Informe o número do recibo.');
          const novos = pendentes();
          const file = form.querySelector('[name="comprovante"]').files[0];
          if (file) novos.push(await F.anexar(f.id, file));
          return { anexos: novos, transmissao: { recibo: String(d.recibo).trim(), data: d.data, eventos } };
        },
      });
    }

    async function acaoDespacho() {
      const aceita = F.podeAnexar(f, u);
      const arquivo = h('input', { type: 'file', name: 'anexo', accept: EXTENSOES });
      await acaoAssinada('despacho', {
        titulo: 'Adicionar informação', botao: 'Assinar e registrar', pronto: 'Informação registrada',
        corpo: [campoTexto('Informação', { obrigatorio: true, min: 1 }),
          aceita ? h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Anexo (opcional)'), arquivo) : null, aceita ? listaPendentes() : null],
        extra: async (d, form) => {
          const novos = aceita ? pendentes() : [];
          const file = aceita ? form.querySelector('[name="anexo"]').files[0] : null;
          if (file) novos.push(await F.anexar(f.id, file));
          return { anexos: novos };
        },
      });
    }

    const acaoPrazo = () => acaoAssinada('prazo', {
      titulo: 'Ajustar prazos', botao: 'Assinar e ajustar', pronto: 'Prazos ajustados', semAnexos: true,
      corpo: [h('p', { class: 'help' }, 'Ajuste, por exemplo, para o dia útil anterior ou posterior ao dia 15, conforme a orientação vigente da Receita Federal.'),
        h('div', { class: 'grid' },
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Prazo do GAF (envio ao contador)'), h('input', { type: 'date', name: 'prazoGAF', value: f.prazoGAF || '' })),
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Prazo da EFD-Reinf'), h('input', { type: 'date', name: 'prazoReinf', value: f.prazoReinf || '' }))),
        campoTexto('Motivo (opcional)')],
      extra: async (d) => ({ prazoGAF: d.prazoGAF || null, prazoReinf: d.prazoReinf || null }),
    });

    async function acaoDescartar() {
      if (!(await UI.confirmar('Descartar este rascunho e seus anexos? Como o processo nunca foi enviado, ele será apagado.', { titulo: 'Descartar rascunho', ok: 'Descartar', perigo: true }))) return;
      try { fechada = true; await F.descartarRascunho(f, arquivos); location.hash = '#/fluxos'; } catch (e) { fechada = false; RG.toast(e.message, 'erro'); }
    }

    async function acaoConferirSelos() {
      const r = await F.verificarSelos(tramites);
      const ultimo = tramites[tramites.length - 1];
      const ligado = !ultimo || ultimo.hash === f.ultimoHash;
      await UI.dialogo({
        titulo: 'Conferência dos selos', largo: true,
        corpo: [
          h('div', { class: 'notice ' + (r.ok && ligado ? 'info' : 'warn') }, r.ok && ligado
            ? `Cadeia íntegra: ${r.itens.length} trâmite(s) conferido(s). Cada selo foi recalculado agora no seu navegador e confere com o registrado.`
            : 'ATENÇÃO: foram encontradas inconsistências. Informe o contador responsável.'),
          !ligado ? h('p', { class: 'n-erro' }, 'O último selo da cadeia não confere com o selo gravado no controle do processo.') : null,
          h('table', { class: 'tab-painel' }, h('thead', {}, h('tr', {}, ['Trâmite', 'Ação', 'Selo', 'Resultado'].map((t) => h('th', {}, t)))),
            h('tbody', {}, r.itens.map((it, i) => h('tr', {}, h('td', {}, it.seq), h('td', {}, F.TIPOS[tramites[i].tipo] || tramites[i].tipo), h('td', {}, mono(tramites[i].hash)),
              h('td', {}, it.ok ? h('span', { class: 'n-ok' }, 'Íntegro') : h('span', { class: 'n-erro' }, it.problemas.join(' ')))))))],
      });
    }

    async function acaoPDF() {
      try { RG.download(await RG.fluxosPDF.gerar(f, tramites, arquivos), `processo-${f.id}.pdf`); } catch (e) { RG.toast('Não foi possível gerar o PDF: ' + e.message, 'erro'); }
    }

    // --- Comunicação interna ---

    function campoNum(linha, chave, fmt, desabilitado) {
      const v = linha[chave];
      const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'num', 'aria-label': chave, disabled: desabilitado || null, value: v == null ? '' : fmt(v) });
      inp.addEventListener('input', () => { const n = M.numero(inp.value); linha[chave] = n; agendar(); recalcular(); });
      inp.addEventListener('blur', () => { const n = M.numero(inp.value); inp.value = n == null ? '' : fmt(n); });
      return inp;
    }

    let $totais = null;
    function recalcular() {
      if ($totais) {
        const t = modelo().totais(dados);
        $totais.innerHTML = '';
        por($totais, h('td', { colspan: 2 }, 'Total'), h('td', { class: 'num' }, U.int(t.qtd)), h('td', { class: 'num' }, U.money(t.bruto)), h('td', { class: 'num' }, U.money(t.base)), h('td', { class: 'num' }, U.money(t.retido)));
      }
      atualizarVerificacao();
    }

    let $verif = null;
    function atualizarVerificacao() {
      if (!$verif || !dados) return;
      const v = modelo().validar(dados, nAnexos());
      const pct = modelo().progresso(dados, nAnexos());
      $verif.innerHTML = '';
      por($verif, UI.barra(pct, `${pct}% completo`),
        v.erros.length ? h('details', {}, h('summary', { class: 'n-erro' }, `${v.erros.length} pendência(s) para o envio`), h('ul', { class: 'lista-simples' }, v.erros.map((e) => h('li', {}, e)))) : h('p', { class: 'n-ok' }, 'Tudo preenchido: o processo pode ser encaminhado ao contador.'),
        v.avisos.length ? h('ul', { class: 'lista-simples n-alerta' }, v.avisos.map((a) => h('li', {}, a))) : null);
    }

    function desenharCI() {
      $ci.innerHTML = '';
      $totais = null; $verif = null;
      const ed = F.podeEditar(f, u);
      const d = ed ? dados : JSON.parse(f.dadosJSON);
      const m = modelo();
      por($ci, h('h2', { class: 'card-title' }, 'Comunicação interna (CI) e resumo das retenções'));
      if (!ed) { por($ci, visaoCI(d, m)); return; }

      const campo = (rotulo, el, cls) => h('label', { class: 'field ' + (cls || 'full') }, h('span', { class: 'lbl' }, rotulo), el);
      const liga = (el, obj, chave) => { el.addEventListener('input', () => { obj[chave] = el.value; agendar(); atualizarVerificacao(); }); return el; };
      por($ci, 
        h('p', { class: 'help' }, `Origem: ${f.ugNome} · Destino: ${f.contadorNome || 'contador não definido'} (Setor de Contabilidade). O resumo é conferido pelo contador com o relatório do SCPI anexo.`),
        h('div', { class: 'grid' }, campo('Nº da CI (ex.: 045/2026)', liga(h('input', { value: d.ci.numero, maxlength: 40 }), d.ci, 'numero'), ''),
          campo('Assunto', liga(h('input', { value: d.ci.assunto, maxlength: 200 }), d.ci, 'assunto'), 'wide')),
        campo('Texto da CI', liga(h('textarea', { rows: 5, value: d.ci.texto, maxlength: 4000 }), d.ci, 'texto')),
        h('div', { class: 'lbl' }, 'Resumo por tributo retido na competência ' + M.rotuloCompetencia(f.competencia)));

      const linhas = m.tributos.map((t) => {
        const l = d.resumo.linhas[t.id];
        const sel = h('select', { 'aria-label': 'Movimento: ' + t.rotulo },
          h('option', { value: '' }, 'Informe…'), h('option', { value: 'sim', selected: l.mov === 'sim' || null }, 'Houve'), h('option', { value: 'nao', selected: l.mov === 'nao' || null }, 'Sem movimento'));
        const celulas = [campoNum(l, 'qtd', U.int, l.mov !== 'sim'), campoNum(l, 'bruto', U.money, l.mov !== 'sim'), campoNum(l, 'base', U.money, l.mov !== 'sim'), campoNum(l, 'retido', U.money, l.mov !== 'sim')];
        sel.addEventListener('change', () => {
          l.mov = sel.value;
          celulas.forEach((c) => { c.disabled = l.mov !== 'sim'; });
          if (l.mov !== 'sim') { ['qtd', 'bruto', 'base', 'retido'].forEach((k) => { l[k] = null; }); celulas.forEach((c) => { c.value = ''; }); }
          agendar(); recalcular();
        });
        return h('tr', {}, h('td', {}, h('strong', {}, t.rotulo), h('div', { class: 'help' }, `${t.evento} · ${t.ajuda}`)), h('td', {}, sel), celulas.map((c) => h('td', {}, c)));
      });
      $totais = h('tr', { class: 'total' });
      por($ci, h('div', { class: 'scroll-x' }, h('table', { class: 'ed-table resumo-tab' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Tributo (evento)'), h('th', {}, 'Movimento'), ['Qtde de notas/pagamentos', 'Valor bruto', 'Base de cálculo', 'Valor retido'].map((t) => h('th', { class: 'num' }, t)))),
        h('tbody', {}, linhas), h('tfoot', {}, $totais))));
      recalcular();
      por($ci, 
        campo('Observações (opcional)', liga(h('textarea', { rows: 3, value: d.resumo.obs, maxlength: 2000 }), d.resumo, 'obs')),
        h('div', { class: 'lbl' }, 'Declarações do gerente de GAF'),
        m.declaracoes.map((x) => { const c = h('input', { type: 'checkbox', checked: d.declaracoes[x.id] || null }); c.addEventListener('change', () => { d.declaracoes[x.id] = c.checked; agendar(); atualizarVerificacao(); }); return h('label', { class: 'check' }, c, x.texto); }),
        ($verif = h('div', { class: 'verificacao' })));
      atualizarVerificacao();
    }

    function visaoCI(d, m) {
      const t = m.totais(d);
      return h('div', { class: 'doc-ci' },
        h('p', { class: 'help' }, `Origem: ${f.ugNome} · Destino: ${f.contadorNome || '—'} (Setor de Contabilidade)`),
        h('p', {}, h('strong', {}, `CI nº ${d.ci.numero || '—'}`), ' · ', d.ci.assunto),
        (d.ci.texto || '').split(/\n+/).map((p) => h('p', {}, p)),
        h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
          h('thead', {}, h('tr', {}, ['Tributo (evento)', 'Movimento', 'Qtde', 'Valor bruto', 'Base de cálculo', 'Valor retido'].map((x, i) => h('th', { class: i > 1 ? 'num' : '' }, x)))),
          h('tbody', {}, m.tributos.map((x) => {
            const l = d.resumo.linhas[x.id] || {}, mov = l.mov === 'sim';
            return h('tr', {}, h('td', {}, x.rotulo, h('div', { class: 'help' }, x.evento)), h('td', {}, mov ? 'Houve' : l.mov === 'nao' ? 'Sem movimento' : '—'),
              h('td', { class: 'num' }, mov ? U.int(l.qtd) : ''), h('td', { class: 'num' }, mov ? U.money(l.bruto) : ''), h('td', { class: 'num' }, mov ? U.money(l.base) : ''), h('td', { class: 'num' }, mov ? U.money(l.retido) : ''));
          })),
          h('tfoot', {}, h('tr', { class: 'total' }, h('td', { colspan: 2 }, 'Total'), h('td', { class: 'num' }, U.int(t.qtd)), h('td', { class: 'num' }, U.money(t.bruto)), h('td', { class: 'num' }, U.money(t.base)), h('td', { class: 'num' }, U.money(t.retido)))))),
        d.resumo.obs ? h('p', {}, h('strong', {}, 'Observações: '), d.resumo.obs) : null,
        h('ul', { class: 'lista-simples' }, m.declaracoes.map((x) => h('li', { class: d.declaracoes[x.id] ? 'n-ok' : 'n-erro' }, (d.declaracoes[x.id] ? '✔ ' : '✘ ') + x.texto))));
    }

    // --- Anexos ---

    function desenharAnexos() {
      const pode = F.podeAnexar(f, u);
      const entrada = h('input', { type: 'file', accept: EXTENSOES, hidden: true });
      const conferir = h('input', { type: 'file', hidden: true });
      entrada.addEventListener('change', async () => {
        const file = entrada.files[0];
        entrada.value = '';
        if (!file) return;
        try { RG.toast('Lendo e calculando o hash do arquivo…'); await F.anexar(f.id, file); RG.toast('Arquivo anexado. Ele será selado quando você assinar o trâmite.'); } catch (e) { RG.toast(e.message, 'erro'); }
      });
      conferir.addEventListener('change', async () => {
        const file = conferir.files[0];
        conferir.value = '';
        if (!file) return;
        const hash = await Sel.sha256(file);
        const a = arquivos.find((x) => x.sha256 === hash);
        await UI.dialogo({
          titulo: 'Conferência de arquivo',
          corpo: [h('div', { class: 'notice ' + (a ? 'info' : 'warn') }, a ? `O arquivo “${file.name}” é idêntico ao anexo “${a.arquivo}” deste processo${a.tramite != null ? ` (selado no trâmite ${a.tramite})` : ''}.` : `O arquivo “${file.name}” NÃO corresponde a nenhum anexo deste processo.`),
            h('p', { class: 'help' }, 'SHA-256 calculado no seu navegador: ', mono(hash, true)), h('p', { class: 'help' }, 'O arquivo não foi enviado a nenhum servidor.')],
        });
      });
      $anexos.innerHTML = '';
      por($anexos, h('h2', { class: 'card-title' }, 'Anexos'),
        h('p', { class: 'card-desc' }, 'Relatório extraído do SCPI e demais documentos. Até 3 MB por arquivo. O SHA-256 de cada arquivo entra no selo do trâmite.'),
        arquivos.length ? h('ul', { class: 'lista-anexos' }, arquivos.map((a) => h('li', {},
          h('div', { class: 'anexo-nome' }, h('strong', {}, a.arquivo), h('div', { class: 'help' }, cat(kb(a.tamanho), `por ${a.nome}`, UI.relativo(a.em)), ' · SHA-256 ', mono(a.sha256))),
          h('span', { class: 'selo ' + (a.tramite != null ? 'sit-ok' : 'sit-alerta') }, a.tramite != null ? `Selado no trâmite ${a.tramite}` : 'Aguardando selo'),
          h('button', { type: 'button', class: 'btn small', onclick: async (e) => {
            const b = e.currentTarget; b.disabled = true;
            try { const r = await F.lerAnexo(f.id, a); if (!r.confere) RG.toast('ATENÇÃO: o hash do arquivo não confere com o registrado.', 'erro'); RG.download(r.blob, a.arquivo); } catch (er) { RG.toast(er.message, 'erro'); } finally { b.disabled = false; }
          } }, 'Baixar'),
          a.tramite == null && pode && (a.uid === u.uid || N.ehMaster()) ? h('button', { type: 'button', class: 'btn small danger', onclick: async () => { if (await UI.confirmar(`Remover “${a.arquivo}”?`, { ok: 'Remover', perigo: true })) { try { await F.removerAnexo(f.id, a); } catch (er) { RG.toast(er.message, 'erro'); } } } }, 'Remover') : null)))
          : h('p', { class: 'help' }, 'Nenhum anexo ainda.'),
        h('div', { class: 'pag-acoes' },
          pode ? h('button', { type: 'button', class: 'btn', onclick: () => entrada.click() }, 'Adicionar arquivo') : null,
          h('button', { type: 'button', class: 'btn', title: 'Calcula o hash de um arquivo do seu computador e compara com os anexos do processo', onclick: () => conferir.click() }, 'Conferir arquivo do meu computador'),
          entrada, conferir));
      if (modoEd) atualizarVerificacao();
    }

    // --- Linha do tempo ---

    function desenharLinha() {
      $linha.innerHTML = '';
      por($linha, h('h2', { class: 'card-title' }, 'Tramitação'),
        h('ol', { class: 'linha-tempo' }, tramites.slice().reverse().map((t) => h('li', { class: 'tramite tp-' + t.tipo },
          h('div', { class: 'tramite-cab' }, h('strong', {}, `Trâmite ${t.seq} · ${F.TIPOS[t.tipo] || t.tipo}`), h('span', { class: 'help' }, UI.dataHora(t.em || t.instante))),
          h('div', { class: 'help' }, `${t.nome}${t.cargo ? ' – ' + t.cargo : ''}`, (t.para || []).length ? ` → ${t.para.map((p) => p.nome).join(', ')}` : ''),
          t.texto && t.tipo !== 'abertura' ? h('p', { class: 'tramite-texto' }, t.texto) : null,
          (t.anexos || []).length ? h('ul', { class: 'lista-simples' }, t.anexos.map((a) => h('li', {}, '📎 ', a.nome))) : null,
          h('div', { class: 'help' }, 'Selo ', mono(t.hash), t.confirmacao === 'senha' ? ' · senha confirmada' : '')))));
    }

    // --- Assinaturas e encerramento ---

    const falha = (m) => { carregou = { f: true, t: true, a: true }; f = null; erroPagina($app, m); };
    const paradas = [
      F.assinarFluxo(id, (x) => { f = x; carregou.f = true; atualizar(); }, falha),
      F.assinarTramites(id, (l) => { tramites = l; carregou.t = true; atualizar(); }, falha),
      F.assinarArquivos(id, (l) => { arquivos = l; carregou.a = true; atualizar(); }, falha),
      F.assinarVistas(id, (l) => { vistas = l; if (carregou.f && carregou.t && carregou.a && f) desenharCab(); }, () => {}),
    ];
    const aoOcultar = () => { if (document.hidden) salvarAgora(); };
    document.addEventListener('visibilitychange', aoOcultar);

    return () => {
      fechada = true;
      document.removeEventListener('visibilitychange', aoOcultar);
      salvarAgora();
      paradas.forEach((p) => p());
    };
  }

  RG.fluxosTelas = { renderCaixas, renderProcesso };
})(window.RG = window.RG || {});
