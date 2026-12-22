/*
 * Página do processo (modo online): conteúdo (comunicação interna das retenções, comunicação em papel timbrado
 * — CI, ofício ou despacho —, ou texto e campos do assunto), barra de ações no estilo FlowDocs (encaminhar, responder, informar, pausar, arquivar…), roteiro
 * sugerido, participantes, anexos e linha do tempo com o selo de cada trâmite.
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
  const A = RG.assinaturas;
  const X = RG.fluxosUI;
  const L = RG.comunicacaoListas;
  const DocICP = RG.comunicacaoIcp;
  const { por, cat, kb, mono, EXTENSOES } = X;

  function renderProcesso($app, id) {
    const u = N.usuario();
    const est = { f: null, tramites: [], arquivos: [], vistas: [], setores: null, ugs: null, assuntos: null, timbrados: null, modelos: [] };
    const carregou = { f: false, t: false, a: false, s: false, g: false, as: false, tb: false };
    let dados = null; // conteúdo em edição
    let tituloEd = ''; // título em edição (assuntos de layout geral)
    let salvoJSON = null; // último conteúdo gravado ou recebido do servidor
    const meus = new Set(); // conteúdos que esta tela gravou (para ignorar o eco do servidor)
    let timer = null, salvando = null, modoEd = null, jsonExibido = null, marcado = false, fechada = false;
    let homolog = false; // modo homologação (só o contador acompanha): exclusão de processo já enviado
    let vis = null; // visualizador de documentos aberto
    document.title = 'Processo – Fluxos';

    const $cab = h('div'), $aviso = h('div'), $barra = h('div', { class: 'pag-acoes acoes-fluxo barra-processo' });
    const $conteudo = h('section', { class: 'card' }), $roteiro = h('section', { class: 'card' }), $partic = h('section', { class: 'card' });
    const $anexos = h('section', { class: 'card' }), $linha = h('section', { class: 'card' });
    const $estado = h('span', { class: 'help', role: 'status' });
    $app.innerHTML = '';
    // seção "Assinar": os documentos que pedem assinatura, com os botões à vista (js/fluxos-assinar.js)
    const secaoAss = RG.fluxosAssinar.criar({
      est: () => est,
      motivo: (k) => (est.f ? av()[k] : 'O processo não está disponível.'),
      abrirVisualizador: (aid, aba) => abrirVisualizador(aid, aba),
    });
    por($app, RG.acesso.topo('fluxos'), h('main', { class: 'pagina larga' },
      h('p', {}, h('a', { href: '#/fluxos' }, '← Caixas de entrada')), $cab, $aviso, $barra, secaoAss.el,
      h('div', { class: 'proc-grid' }, h('div', {}, $conteudo, $roteiro), h('div', {}, $partic, $anexos, $linha))));
    por($conteudo, UI.carregando('Abrindo o processo…'));

    // --- Consultas ---

    const av = () => {
      const a = F.avaliar(est.f, u, est.tramites);
      // em exclusão, o processo não muda mais (as regras recusam): só resta concluir a exclusão
      if (est.f.excluindo) Object.keys(a).forEach((k) => { a[k] = 'O processo está sendo excluído pelo contador.'; });
      a.excluir = F.motivoNaoExcluir(est.f, u, homolog);
      return a;
    };
    const layout = () => M.LAYOUTS[est.f.layout] || M.LAYOUTS.geral;
    const assunto = () => (est.assuntos || []).find((a) => a.id === est.f.assuntoId) || M.normalizarAssunto({ nome: est.f.assuntoNome, layout: est.f.layout });
    const ctxModelo = () => ({ assunto: assunto(), avulsa: F.avulsa(est.f) });
    const nAnexos = () => est.arquivos.length;
    const pendentes = () => est.arquivos.filter((a) => a.tramite == null);
    const ctxRoteiro = () => ({ setores: est.setores, ugs: est.ugs, tramites: est.tramites });
    const diretorio = () => F.montarDiretorio(est.setores, est.ugs);
    function nomeDe(uid) {
      const p = diretorio().get(uid);
      if (p) return p.nome;
      const t = est.tramites.find((x) => x.uid === uid);
      return t ? t.nome : 'usuário';
    }
    const tipoArq = (a) => RG.fluxosPDF.tipoDe(a);
    const ehPdf = (a) => tipoArq(a) === 'pdf';
    const nomeArq = (aid) => (est.arquivos.find((x) => x.id === aid) || {}).arquivo || 'documento';
    const ultimoSelado = () => { for (let i = est.tramites.length - 1; i >= 0; i--) if (est.tramites[i].dadosJSON != null) return est.tramites[i].dadosJSON; return null; };

    // --- Salvamento do conteúdo ---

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
      if (!est.f || av().editar !== null || !dados) return;
      const json = JSON.stringify(dados);
      // geral: título digitado; comunicação: título montado com o tipo, o número e o assunto do documento
      const tituloNovo = est.f.layout === 'geral' ? tituloEd : est.f.layout === 'comunicacao' ? M.tituloComunicacao(dados, { avulsa: F.avulsa(est.f) }) : null;
      const tituloMudou = tituloNovo != null && tituloNovo.trim() && tituloNovo.trim() !== est.f.titulo;
      if (json === salvoJSON && !tituloMudou) { estado('Salvo'); return; }
      meus.add(json);
      estado('Salvando…');
      // Se o usuário mexeu durante a gravação, continua “não salvo” até o próximo ciclo.
      salvando = F.salvarConteudo(est.f, dados, tituloNovo)
        .then(() => { salvoJSON = json; estado(timer ? 'Alterações não salvas…' : 'Salvo'); }, (e) => { meus.delete(json); estado('Não foi possível salvar: ' + e.message, true); });
      await salvando;
      salvando = null;
    }

    // --- Atualização a cada mudança no servidor ---

    function atualizar() {
      if (fechada || !Object.values(carregou).every(Boolean)) return;
      if (!est.f) { X.erroPagina($app, 'Processo não encontrado ou sem permissão de acesso.'); return; }
      if (!marcado) { marcado = true; F.marcarVisto(est.f); }
      desenharCab(); desenharAvisos(); desenharBarra(); desenharRoteiro(); desenharPartic(); desenharAnexos(); desenharLinha();
      secaoAss.atualizar();
      if (vis && vis.aberto) vis.atualizar();
      if ($previa) { desenharSitDoc(); atualizarPrevia(); }
      registrarRecebimentos();
      const ed = av().editar === null;
      const remoto = est.f.dadosJSON !== salvoJSON && !meus.has(est.f.dadosJSON);
      if (ed !== modoEd || (ed && remoto && !timer && !salvando) || (!ed && est.f.dadosJSON !== jsonExibido)) {
        if (ed) { dados = JSON.parse(est.f.dadosJSON); salvoJSON = est.f.dadosJSON; tituloEd = est.f.titulo; estado('Salvo'); }
        modoEd = ed; jsonExibido = est.f.dadosJSON;
        desenharConteudo();
      } else if (ed) { atualizarVerificacao(); }
    }

    function desenharCab() {
      const f = est.f;
      const com = F.nomesCom(f, est.setores, est.ugs);
      $cab.innerHTML = '';
      por($cab,
        h('div', { class: 'pag-cab' },
          h('div', {},
            h('div', { class: 'help num-proc-cab' }, F.identificacao(f)),
            h('h1', {}, f.titulo),
            h('p', { class: 'help' }, cat(f.assuntoNome, f.ugNome ? `UG: ${f.ugNome}` : '', f.competencia ? `Competência ${M.rotuloCompetencia(f.competencia)}` : '',
              `${F.avulsa(f) ? 'Criada' : 'Aberto'} por ${f.criadoPorNome}`, f.status === 'tramitando' ? `Com: ${com.join(', ') || '—'}` : ''))),
          h('div', { class: 'cab-selos' }, X.seloSituacao(f), h('div', {}, X.textoPrazo(f)),
            est.tramites.length ? h('div', { class: 'help' }, 'Selo atual: ', mono(est.tramites[est.tramites.length - 1].hash)) : null)));
    }

    // O documento com lugares reservados (balancete montado) é assinado na seção Assinar, logo abaixo:
    // o botão do aviso leva até ela e põe o cursor na senha.
    function irParaSecao(aid, ir) {
      const arq = est.arquivos.find((x) => x.id === aid);
      if (!arq || !(arq.reservas || []).some((r) => r.uid === N.usuario().uid)) return false;
      if (!ir) return true;
      const doc = [...secaoAss.el.querySelectorAll('.secao-assinar-doc')].find((d) => d.dataset.arquivo === aid);
      const alvo = doc || secaoAss.el;
      alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const senha = alvo.querySelector('input[name=senha]');
      if (senha) setTimeout(() => senha.focus({ preventScroll: true }), 350);
      return true;
    }

    function desenharAvisos() {
      const f = est.f;
      $aviso.innerHTML = '';
      if (f.excluindo) {
        por($aviso, h('div', { class: 'notice warn' }, h('strong', {}, 'Processo em exclusão. '), 'A exclusão deste processo foi iniciada pelo contador e ainda não terminou; ele não pode mais ser alterado.',
          av().excluir === null ? h('span', {}, ' ', h('button', { type: 'button', class: 'btn small danger', onclick: acaoExcluir }, 'Concluir a exclusão')) : null));
      }
      if (f.status === 'arquivado' && f.arquivamento) por($aviso, h('div', { class: 'notice info' }, h('strong', {}, `Arquivado por ${f.arquivamento.nome}`, f.arquivamento.em ? ` em ${UI.dataHora(f.arquivamento.em)}` : '', ': '), f.arquivamento.motivo));
      if (f.pausado && f.status === 'tramitando') {
        const p = est.tramites.filter((t) => t.tipo === 'pausa').pop();
        por($aviso, h('div', { class: 'notice warn' }, h('strong', {}, 'Processo pausado'), p ? ` por ${p.nome}${p.texto ? ': ' + p.texto : '.'}` : '.', ' Nada tramita até que seja retomado.'));
      }
      // só o envio cancelado (o rascunho assinado ou carimbado antes do envio também tem seq > 0, mas nunca foi enviado)
      if (f.status === 'rascunho' && f.enviadoEm) {
        por($aviso, h('div', { class: 'notice warn' }, F.avulsa(f)
          ? `Esta comunicação voltou a ser rascunho porque o envio foi cancelado${f.docNumero ? `; ela mantém o número ${M.numeroDoc(f)}` : ''}. Revise e envie novamente.`
          : 'Este processo voltou a ser rascunho porque o envio foi cancelado. Revise e envie novamente.'));
      }
      if (f.status === 'rascunho' && f.layout === 'retencoes_reinf' && est.ugs && !F.resolverDestino({ tipo: 'ug_contador' }, f, ctxRoteiro()).length) {
        por($aviso, h('div', { class: 'notice warn' }, 'Esta UG ainda não tem contador responsável (definido em UGs): o roteiro não tem destinatário sugerido, mas você pode escolher o destinatário ao enviar.'));
      }
      if (f.layout === 'balancete' && f.status === 'rascunho' && est.ugs && ordenadorAMao()) {
        por($aviso, h('div', { class: 'notice info aviso-mao' }, `O ordenador de despesa${ugDoProcesso().ordenadorNome ? ` (${ugDoProcesso().ordenadorNome})` : ''} assina este balancete à mão: o PDF montado já sai com o carimbo dele, e só o contador assina na plataforma. Para mudar, escolha em “Montar o balancete…”; o padrão da UG é definido na página UGs.`));
      } else if (f.layout === 'balancete' && f.status !== 'arquivado' && est.ugs && !ordenadorAMao() && !F.resolverDestino({ tipo: 'ug_ordenador' }, f, ctxRoteiro()).length) {
        por($aviso, h('div', { class: 'notice warn' }, 'Esta UG ainda não tem o login do ordenador de despesa (definido em UGs, campo “Login do ordenador”): o roteiro não sabe a quem pedir a assinatura. Cadastre o ordenador com o perfil “Ordenador de despesa” e vincule-o à UG. Se ele assina à mão, basta informar o nome e o cargo na UG: o balancete sairá com o carimbo dele.'));
      }
      const pend = A.pendentesDe(est.tramites, u.uid).filter((p) => est.arquivos.some((x) => x.id === p.arquivo));
      if (pend.length && f.status === 'tramitando' && !f.excluindo) {
        const motivo = av().assinatura;
        por($aviso, h('div', { class: 'notice info aviso-assinar' }, h('strong', {}, 'Assinatura pendente. '),
          `${pend[0].pedido.porNome} pediu a sua assinatura em: `,
          pend.map((p, i) => [i ? '; ' : '', h('strong', {}, nomeArq(p.arquivo)), p.papel ? ` (como ${p.papel})` : '']), '. ',
          motivo ? h('span', { class: 'help' }, motivo)
            : irParaSecao(pend[0].arquivo)
              ? h('button', { type: 'button', class: 'btn small primary', onclick: () => irParaSecao(pend[0].arquivo, true) }, 'Assinar agora')
              : h('button', { type: 'button', class: 'btn small primary', onclick: () => abrirVisualizador(pend[0].arquivo, 'assinar') }, pend.length > 1 ? 'Abrir e assinar o primeiro' : 'Abrir e assinar')));
      }
      const selado = ultimoSelado();
      if (f.status !== 'rascunho' && selado != null && selado !== f.dadosJSON) {
        por($aviso, h('div', { class: 'notice info' }, 'O conteúdo foi alterado pelo autor depois do último selo de conteúdo. O próximo encaminhamento do autor selará a versão atual.'));
      }
    }

    // --- Recebimento: ao abrir, o destinatário (ou um membro do setor destinatário) o registra na tramitação ---

    const tentativas = new Map(); // destino pendente → tentativas nesta tela (no máximo 3)
    let recebendo = false, recebendoP = null;
    async function registrarRecebimentos() {
      if (recebendo || fechada || !est.f || !est.setores || est.f.excluindo) return;
      const ult = est.tramites[est.tramites.length - 1];
      if (!ult || ult.seq !== est.f.seq) return; // espera o controle e os trâmites chegarem na mesma versão
      const chave = (r) => `${r.encSeq}:${r.destino.tipo}:${r.destino.id}`;
      const r = F.recebimentosPendentes(est.f, est.tramites, est.setores, u.uid).find((x) => (tentativas.get(chave(x)) || 0) < 3);
      if (!r) return;
      tentativas.set(chave(r), (tentativas.get(chave(r)) || 0) + 1);
      recebendo = true;
      let ok = false;
      try {
        recebendoP = F.receber(est.f, r, est.setores);
        const sel = await recebendoP;
        ok = true;
        RG.toast(`Recebimento registrado na tramitação${r.destino.tipo === 'setor' ? ` em nome do setor ${r.destino.nome}` : ''} (trâmite ${sel.seq}).`);
      } catch (e) {
        if (window.RG_CONFIG && RG_CONFIG.depurar) console.warn('[fluxos] recebimento não registrado:', e.message);
      } finally { recebendo = false; recebendoP = null; }
      // outro destino pendente do mesmo usuário (outro setor seu) é registrado em seguida
      if (ok) setTimeout(registrarRecebimentos, 0);
    }

    /** Situação do recebimento do último envio: quem recebeu, quando, e quem ainda não. */
    function listaRecebimento() {
      const sr = F.situacaoRecebimento(est.f, est.tramites);
      if (!sr) return '—';
      const nome = (d) => (d.tipo === 'setor' ? `Setor ${d.nome}` : d.nome);
      const itens = sr.recebidos.map((x) => h('li', { class: 'receb-ok' }, `✔ ${nome(x.destino)}: recebido${x.destino.tipo === 'setor' ? ' por ' + x.t.nome : ''} em ${UI.dataHora(x.t.em || x.t.instante)}`))
        .concat(sr.pendentes.map((d) => h('li', { class: 'receb-pend' }, `⏳ ${nome(d)}: aguardando recebimento`)));
      return itens.length ? h('ul', { class: 'lista-receb' }, itens) : '—';
    }

    // --- Barra de ações ---

    function desenharBarra() {
      const f = est.f;
      const a = av();
      const botao = (rotulo, fn, cls) => h('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: fn }, rotulo);
      const fav = (f.favoritoPor || []).includes(u.uid);
      const meu = (f.acesso || []).includes(u.uid);
      const arqMim = (f.arquivadoPor || []).includes(u.uid);
      const meusSetores = F.setoresDoUsuario(est.setores || [], u.uid).filter((s) => (f.comSetores || []).includes(s.id) || (f.participouSetores || []).includes(s.id));
      // a barra é redesenhada a cada atualização do processo (por exemplo, quando outra pessoa o abre): o menu que estava
      // aberto continua aberto, senão ele fecharia sozinho na mão de quem ia escolher uma ação
      const menuAberto = $barra.querySelector('.menu-susp-lista:not([hidden])');
      const rotuloAberto = menuAberto ? menuAberto.parentNode.querySelector('button').textContent : null;
      $barra.innerHTML = '';
      if (a.envio === null) por($barra, botao('Enviar', acaoEnviar, 'primary'));
      if (a.encaminhamento === null) por($barra, botao('Encaminhar', () => acaoDestino('encaminhamento'), 'primary'));
      if (a.resposta === null) por($barra, X.menuSuspenso('Responder', [
        { rotulo: 'Responder', acao: () => acaoDestino('resposta', { todos: false }) },
        { rotulo: 'Responder todos', acao: () => acaoDestino('resposta', { todos: true }) }]));
      if (a.informacao === null) por($barra, botao('Adicionar informação', () => acaoInformacao()));
      // despacho em papel timbrado: o texto do trâmite vira o despacho, selado com ele
      const despachos = [];
      if (a.encaminhamento === null) despachos.push({ rotulo: 'Despachar e encaminhar…', acao: () => acaoDestino('encaminhamento', { despacho: true }) });
      if (a.resposta === null) despachos.push({ rotulo: 'Despachar e devolver ao remetente…', acao: () => acaoDestino('resposta', { todos: false, despacho: true }) });
      if (a.informacao === null) despachos.push({ rotulo: 'Juntar despacho ao processo (sem encaminhar)…', acao: () => acaoInformacao({ despacho: true }) });
      if (a.arquivamento === null) despachos.push({ rotulo: 'Despachar e arquivar…', acao: () => acaoArquivar({ despacho: true }) });
      if (despachos.length) por($barra, X.menuSuspenso('Despacho', despachos, { titulo: 'Despacho em papel timbrado' }));
      if (a.retomada === null) por($barra, botao('Retomar', acaoPausaRetomada('retomada')));
      else if (a.pausa === null) por($barra, botao('Pausar', acaoPausaRetomada('pausa')));
      if (a.desarquivamento === null) por($barra, botao('Desarquivar', acaoDesarquivar));
      const itensArq = [];
      if (a.arquivamento === null) itensArq.push({ rotulo: 'Arquivar e finalizar', acao: () => acaoArquivar() });
      if (meu && f.status !== 'rascunho') {
        itensArq.push({ rotulo: arqMim ? 'Desarquivar para mim' : 'Arquivar para mim', acao: () => estadoPessoal(() => F.arquivarParaMim(f, !arqMim), arqMim ? 'Processo devolvido à sua caixa.' : 'Processo arquivado só para você.') });
        meusSetores.forEach((s) => {
          const no = (f.arquivadoSetores || []).includes(s.id);
          itensArq.push({ rotulo: `${no ? 'Desarquivar' : 'Arquivar'} no setor ${s.abrev || s.nome}`, acao: () => estadoPessoal(() => F.arquivarNoSetor(f, s.id, !no), no ? 'Processo devolvido à caixa do setor.' : 'Processo arquivado no setor.') });
        });
      }
      if (itensArq.length) por($barra, X.menuSuspenso('Arquivar', itensArq));

      const mais = [];
      if (a.pedido === null && est.arquivos.some(ehPdf)) mais.push({ rotulo: 'Pedir assinatura…', acao: acaoPedido });
      if (a.interessado === null) mais.push({ rotulo: 'Adicionar interessado', acao: acaoInteressado });
      if (a.prazo === null) mais.push({ rotulo: 'Alterar prazo', acao: acaoPrazo });
      if (a.cancelamento === null) mais.push({ rotulo: 'Cancelar o último trâmite', acao: acaoCancelar, perigo: true });
      if (f.layout === 'retencoes_reinf' && a.informacao === null && f.status === 'tramitando') mais.push({ rotulo: 'Registrar transmissão da EFD-Reinf', acao: acaoTransmissao });
      if (mais.length) mais.push(null);
      mais.push({ rotulo: 'Conferir selos', acao: acaoConferirSelos }, { rotulo: 'Baixar PDF do processo (com os anexos)', acao: acaoPDF });
      if (meu) {
        mais.push(null, { rotulo: fav ? 'Remover dos favoritos' : 'Marcar como favorito', acao: () => estadoPessoal(() => F.favoritar(f, !fav), fav ? 'Removido dos favoritos.' : 'Marcado como favorito.') });
        mais.push({ rotulo: 'Marcar como não lido', acao: () => estadoPessoal(() => F.marcarLido(f, false), 'Marcado como não lido.') });
      }
      if (a.descartar === null) mais.push(null, { rotulo: 'Descartar rascunho', acao: acaoDescartar, perigo: true });
      if (a.excluir === null) mais.push(null, { rotulo: f.excluindo ? 'Concluir a exclusão…' : 'Excluir o processo…', acao: acaoExcluir, perigo: true });
      por($barra, X.menuSuspenso('⋮ Mais', mais, { titulo: 'Mais ações' }),
        h('button', { type: 'button', class: 'btn small ajuda-acoes', title: 'Por que não vejo uma ação?', 'aria-label': 'Por que não vejo uma ação?', onclick: acaoPorQue }, '?'), $estado);
      if (rotuloAberto) {
        const igual = [...$barra.querySelectorAll('.menu-susp > button')].find((b) => b.textContent === rotuloAberto);
        if (igual) igual.click();
      }
    }

    async function estadoPessoal(fn, msg) {
      try { await fn(); RG.toast(msg); } catch (e) { RG.toast(e.message, 'erro'); }
    }

    function acaoPorQue() {
      const a = av();
      const ordem = ['envio', 'encaminhamento', 'resposta', 'informacao', 'assinatura', 'pedido', 'carimbo', 'pausa', 'retomada', 'arquivamento', 'desarquivamento', 'cancelamento', 'interessado', 'prazo', 'editar', 'anexar', 'descartar', 'excluir'];
      return UI.dialogo({
        titulo: 'Por que não vejo uma ação?', largo: true,
        corpo: [h('p', { class: 'help' }, 'Cada ação depende da situação do processo e de você estar com ele (na sua caixa ou na de um setor seu).'),
          h('table', { class: 'tab-painel' }, h('thead', {}, h('tr', {}, h('th', {}, 'Ação'), h('th', {}, 'Situação'))),
            h('tbody', {}, ordem.map((k) => h('tr', {}, h('td', {}, F.ACOES[k]), h('td', {}, a[k] === null ? h('span', { class: 'n-ok' }, 'Disponível para você') : a[k])))))],
      });
    }

    // --- Diálogos assinados ---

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

    const campoTexto = (rotulo, o) => h('label', { class: 'field full' }, h('span', { class: 'lbl' }, rotulo),
      h('textarea', { name: 'texto', rows: 3, required: o && o.obrigatorio ? true : null, minlength: o && o.min ? o.min : null, maxlength: 4000, placeholder: (o && o.dica) || '' }));

    const campoArquivo = (nome, rotulo) => h('label', { class: 'field full' }, h('span', { class: 'lbl' }, rotulo || 'Anexo (opcional)'), h('input', { type: 'file', name: nome, accept: EXTENSOES }));

    /**
     * Abre o diálogo de uma ação assinada e executa o trâmite quando confirmado.
     * o = { titulo, corpo, botao, pronto, conferir(d, form) → mensagem, extra(d, form, botão, base) → opções do trâmite,
     *   semAnexos, perigo, largo, docAss (bloco da assinatura do documento em papel timbrado: acrescenta o botão do
     *   certificado digital quando quem está usando a plataforma é quem assina o documento) }
     * extra pode devolver também: reler (o processo ganhou a assinatura do documento: relê o servidor antes do trâmite) e
     * desfazer (retira o que foi preparado, se o trâmite falhar).
     */
    async function acaoAssinada(tipo, o) {
      const base = est.f; // se o processo mudar enquanto o diálogo está aberto, o servidor recusa por numeração
      let selo = null;
      const r = await UI.dialogo({
        titulo: o.titulo, largo: !!o.largo,
        corpo: [].concat(o.corpo || [], blocoSenha(), o.docAss ? o.docAss.progresso : []),
        botoes: [{ rotulo: 'Cancelar', valor: null }].concat(o.docAss ? [{ rotulo: o.docAss.rotulo('icp'), valor: 'icp', primario: !o.perigo, perigo: o.perigo, enviar: true }] : [],
          [{ rotulo: o.botao, valor: 'ok', primario: !o.perigo, perigo: o.perigo, enviar: true }]),
        aoAbrir: (form, dlg) => { if (o.docAss) o.docAss.abrir(form, o.botao); if (o.aoAbrir) o.aoAbrir(form, dlg); },
        validar: async (d, form, botao) => {
          let extra = {};
          try {
            const msg = o.conferir ? await o.conferir(d, form) : null;
            if (msg) return msg;
            // Com preparo antes do trâmite (anexos), confirma a senha primeiro para não deixar anexos soltos.
            if (o.extra) await N.confirmarSenha(d.senha);
            extra = o.extra ? await o.extra(d, form, botao, base) : {};
            const { reler, desfazer, ...opcoes } = extra;
            // depois da assinatura do documento, a situação vem do servidor (o ouvinte em tempo real pode estar atrasado)
            const [fAgora, tAgora, aAgora] = reler ? await Promise.all([F.lerFluxo(base.id), F.lerTramites(base.id), F.lerArquivos(base.id)]) : [null, null, null];
            const pend = aAgora ? aAgora.filter((a) => a.tramite == null) : pendentes();
            // O anexo novo pode já ter chegado pelo ouvinte em tempo real (então já está em pendentes()): conta uma vez só.
            const anexos = o.semAnexos ? [] : pend.concat((extra.anexosNovos || []).filter((n) => !pend.some((p) => p.id === n.id)));
            // Recebimentos registrados enquanto o diálogo estava aberto, e a assinatura do documento feita por esta pessoa
            // antes do trâmite, não mudam a situação do processo: segue com a versão atual (qualquer outro trâmite no meio
            // continua sendo recusado como alteração de outra pessoa).
            if (recebendoP) { try { await recebendoP; } catch (e) { /* segue: o servidor confere */ } }
            const f1 = fAgora || est.f;
            const depois = (tAgora || est.tramites).filter((t) => t.seq > base.seq);
            const alvo = f1 && f1.seq > base.seq && depois.length === f1.seq - base.seq && depois.every((t) => t.tipo === 'recebimento' || (t.tipo === 'assinatura' && t.uid === u.uid)) ? f1 : base;
            selo = await F.tramitar(alvo, tipo, Object.assign({ texto: d.texto, senha: d.senha, senhaConfirmada: !!o.extra, anexos, setores: est.setores }, opcoes));
          } catch (e) {
            if (extra.desfazer) await extra.desfazer();
            if (o.docAss) o.docAss.progresso.replaceChildren();
            return e.cancelado || e.tipo || e.resposta ? RG.fluxosIcp.avisoErro(e) : e.message;
          }
          return null;
        },
      });
      if (r && selo) RG.toast(`${o.pronto || 'Trâmite registrado'}${selo.docNumero ? ` com o número ${selo.docNumero}` : ''}. Selo ${Sel.codigo(selo.hash)}.`);
      return !!(r && selo);
    }

    /** Anexa o arquivo escolhido no diálogo (se houver) e devolve os anexos novos. */
    async function anexoDoDialogo(form, nome) {
      const file = form.querySelector(`[name="${nome}"]`).files[0];
      return file ? [await F.anexar(est.f.id, file)] : [];
    }

    /**
     * Campos do despacho em papel timbrado (assunto, interessado, local, assinatura e timbrado). O texto do despacho
     * é o texto do trâmite. o = { verbo (do botão), pedido (o trâmite aceita pedido de assinatura) }. Devolve { el, rodape,
     * ler(d) → dados de extra.despacho, conferir(d) → mensagem, ass (blocoAssinaturaDoc) }.
     */
    function blocoDespacho(setorId, o) {
      const f = est.f;
      const meus = F.setoresDoUsuario(est.setores || [], u.uid);
      const s0 = meus.find((s) => s.id === setorId) || meus[0];
      const cargo0 = s0 ? ((s0.membros || []).find((m) => m.uid === u.uid) || {}).cargo || '' : '';
      const sug = RG.timbrado.sugerido(est.timbrados || [], N.ehMaster() ? [] : F.minhasUGs(est.ugs));
      const selT = h('select', { name: 'dTimbrado' }, h('option', { value: '' }, '(sem timbrado)'),
        (est.timbrados || []).filter((t) => t.ativo !== false).map((t) => h('option', { value: t.id, selected: t.id === sug || null }, `${t.padrao ? '★ ' : ''}${t.nome}${t.ugNome ? ' – ' + t.ugNome : ''}`)));
      const inp = (name, value, max, dica) => h('input', { name, value: value || '', maxlength: max, placeholder: dica || null });
      const lista = (rotulo, name, valor, opcoes, x) => X.listaOuTexto(Object.assign({ rotulo, name, valor, opcoes }, x));
      const ref = F.avulsa(f) ? { refRotulo: 'Referência', processo: F.identificacao(f) } : { refRotulo: 'Processo nº', processo: F.rotuloNumero(f) };
      const t0 = (x) => String(x == null ? '' : x).trim();
      const ler = (d) => ({
        assunto: t0(d.dAssunto), interessado: t0(d.dInteressado), local: t0(d.dLocal),
        assNome: t0(d.dAssNome), assCargo: t0(d.dAssCargo), assComplemento: t0(d.dAssComp), timbradoId: d.dTimbrado || '',
        refRotulo: ref.refRotulo, processo: ref.processo,
      });
      /** Conteúdo do despacho como documento (o mesmo que a linha do trâmite monta depois). */
      const documento = (d) => RG.comunicacao.dadosDespacho({ extraJSON: JSON.stringify({ despacho: ler(d) }), texto: String(d.texto || '').trim(), instante: new Date() });
      const $prev = h('div', { class: 'previa-doc', hidden: true });
      const prever = (e) => {
        const form = e.currentTarget.closest('form');
        if (!form) return;
        const d = Object.fromEntries(new FormData(form));
        const x = ler(d);
        const dados = documento(d);
        const tb = x.timbradoId ? (est.timbrados || []).find((t) => t.id === x.timbradoId) || null : null;
        $prev.innerHTML = '';
        $prev.hidden = false;
        por($prev, RG.comunicacao.prever(dados, tb, { processo: F.avulsa(f) ? '' : F.rotuloNumero(f) }));
      };
      // quem assina: escolhido na lista, com o cargo cadastrado; o login serve para assinar o documento na plataforma
      let assUid = u.uid;
      const cCargo = lista('Cargo', 'dAssCargo', cargo0, L.cargos(est), { max: 120, dica: 'Ex.: Contador' });
      const cNome = lista('Assina (nome)', 'dAssNome', u.nome, L.assina(est, u, cargo0), { max: 120, vazio: 'Escolha quem assina…',
        aoMudar: (t, op) => {
          assUid = op && op.dados ? op.dados.uid : '';
          if (op) { if (op.dados && op.dados.cargo) cCargo.definir(op.dados.cargo); iComp.value = complementoDe(op.valor); }
          ass.atualizar();
        } });
      const iComp = inp('dAssComp', complementoDe(u.nome), 120);
      const nDesp = est.arquivos.filter((a) => (DocICP.documentoDe(a) || {}).origem === 'despacho').length;
      const ass = blocoAssinaturaDoc({
        origem: 'despacho', quem: () => ({ uid: assUid, nome: cNome.valor() }), cargo: () => cCargo.valor(), verbo: o.verbo, pedido: !!o.pedido, rotuloDoc: 'o despacho',
        documento: (d) => ({ dados: documento(d), ctx: {}, titulo: `Despacho – ${F.identificacao(f)}`, nome: `despacho-${F.nomeArquivo(f)}${nDesp ? '-' + (nDesp + 1) : ''}`, identificacao: F.identificacao(f) }),
      });
      const el = h('div', { class: 'bloco-despacho' },
        h('div', { class: 'notice info' }, 'O despacho sai em papel timbrado com o texto escrito abaixo, entra no selo deste trâmite e no PDF do processo, e pode ser baixado na Tramitação.'),
        h('div', { class: 'grid' },
          campo('Assunto do despacho', inp('dAssunto', f.titulo, 200), 'wide'),
          lista('Interessado (opcional)', 'dInteressado', f.ugNome || '', L.interessado(est), { vazio: '(sem interessado)' }).el,
          lista('Local', 'dLocal', RG.storage.getPref('despacho-local', 'Corumbá/MS'), L.locais(), { max: 80, vazio: '(sem local)', dica: 'Ex.: Corumbá/MS' }).el),
        h('div', { class: 'grid' }, cNome.el, cCargo.el,
          campo('Portaria, CRC ou matrícula (opcional)', iComp, 'cel'),
          campo('Papel timbrado', selT, 'cel')),
        ass.el);
      const botaoPrev = h('button', { type: 'button', class: 'btn small', onclick: prever }, 'Pré-visualizar o despacho');
      const conferir = (d) => {
        const x = ler(d);
        if (!x.assNome || !x.assCargo) return 'Informe o nome e o cargo de quem assina o despacho.';
        if (String(d.texto || '').trim().length < 10) return 'Escreva o texto do despacho.';
        if (x.local) RG.storage.setPref('despacho-local', x.local);
        lembrarComplemento(x.assNome, x.assComplemento);
        if (x.timbradoId) RG.storage.setPref('timbrado-escolhido', x.timbradoId);
        return null;
      };
      return { el, rodape: [botaoPrev, $prev], ler, conferir, ass };
    }

    /**
     * Assinatura do documento em papel timbrado (a comunicação, no envio, ou o despacho), conforme quem assina:
     *  - quem está usando a plataforma: o botão "Assinar com certificado digital (ICP-Brasil) e …", ao lado do da senha;
     *  - outra pessoa com login: o PDF vai no mesmo trâmite, com o lugar dela reservado e o pedido de assinatura;
     *  - quem não tem login: assina à mão, no documento impresso.
     * o = { origem ('comunicacao' | 'despacho'), quem() → { uid, nome }, cargo(), verbo ('enviar'…), pedido (aceita pedido
     *   de assinatura), rotuloDoc ('a CI'…), documento(d) → { dados, ctx, titulo, nome, identificacao }, aoMudar(modo, pessoa) }.
     */
    function blocoAssinaturaDoc(o) {
      const $txt = h('div', { class: 'ass-doc-txt' });
      const $pedir = h('input', { type: 'checkbox', name: 'pedirDoc', checked: true });
      const progresso = h('div', { class: 'ass-doc-prog', 'aria-live': 'polite' });
      const prog = (t) => { progresso.replaceChildren(UI.carregando(t)); };
      let bIcp = null, bSenha = null, rotuloSenha = '', sit = { modo: 'vazio' };
      const pedindo = () => sit.modo === 'outro' && !!o.pedido && $pedir.checked;
      $pedir.addEventListener('change', () => { if (o.aoMudar) o.aoMudar(sit, pedindo()); });
      const testar = () => h('a', { href: '#/certificado', target: '_blank', rel: 'noopener' }, 'Testar meu certificado');
      function atualizar() {
        const q = o.quem();
        const nome = String(q.nome || '').trim();
        const p = nome ? L.acharPessoa(est, u, q.uid, nome) : null;
        sit = !nome ? { modo: 'vazio' } : !p ? { modo: 'mao', nome } : p.uid === u.uid ? { modo: 'eu', p, nome } : { modo: 'outro', p, nome };
        $txt.innerHTML = '';
        if (sit.modo === 'eu') {
          por($txt, h('p', {}, h('strong', {}, `Você assina ${o.rotuloDoc}. `),
            'Com o certificado digital, o PDF sai assinado em ICP-Brasil, com o carimbo e o QR code de conferência sobre a linha de assinatura: abra antes o ',
            h('a', { href: RG.icp.DOWNLOAD || '#', target: '_blank', rel: 'noopener' }, 'Assinador SERPRO'), ' neste computador (token A3, cartão, A1 ou certificado em nuvem). ', testar(), '.'),
          h('p', { class: 'help' }, 'Com a senha, o documento leva o selo eletrônico do sistema, que não é assinatura ICP-Brasil.'));
        } else if (sit.modo === 'outro' && o.pedido) {
          por($txt, h('label', { class: 'check' }, $pedir, ` Pedir a assinatura de ${sit.p.nome} n${o.rotuloDoc} (com certificado digital ou com a senha)`),
            h('p', { class: 'help' }, `O PDF vai com o lugar da assinatura reservado, e ${sit.p.nome} assina na seção “Assinar” do processo. Sem o pedido, ${sit.p.nome} assina à mão, no documento impresso.`));
        } else if (sit.modo === 'outro' || sit.modo === 'mao') {
          por($txt, h('p', { class: 'help' }, `${sit.nome} ${sit.modo === 'mao' ? 'não tem login na plataforma e ' : ''}assina à mão, no documento impresso. ${sit.modo === 'mao' ? 'Para assinar aqui, com certificado digital ou com a senha, é preciso ter login. ' : 'Para pedir a assinatura na plataforma, despache e encaminhe. '}O selo registra o trâmite em seu nome.`));
        }
        $txt.parentNode.hidden = !$txt.childNodes.length;
        if (bIcp) {
          // o botão só existe para quem assina o documento (a tecla Enter aciona o primeiro botão de envio do diálogo)
          bIcp.remove();
          if (sit.modo === 'eu') { if (RG.storage.getPref('assina-documento', '') === 'icp') bSenha.before(bIcp); else bSenha.after(bIcp); }
          bSenha.textContent = sit.modo === 'eu' ? rotulo('senha') : rotuloSenha;
        }
        if (o.aoMudar) o.aoMudar(sit, pedindo());
      }
      const rotulo = (k) => (k === 'icp' ? `Assinar com certificado digital (ICP-Brasil) e ${o.verbo}` : `Assinar com a senha e ${o.verbo}`);
      function abrir(form, rotuloBotao) {
        bIcp = form.querySelector('.dialog-actions button[value=icp]');
        bSenha = form.querySelector('.dialog-actions button[value=ok]');
        rotuloSenha = rotuloBotao;
        atualizar();
      }

      /**
       * Prepara o documento antes do trâmite (a senha já foi conferida). Devolve { assinado (id do anexo), anexosNovos,
       * pedidos, reler, desfazer } — vazio quando só há o selo da senha.
       */
      async function preparar(d, botao) {
        if (botao !== 'icp' && !pedindo()) { if (sit.modo === 'eu') RG.storage.setPref('assina-documento', 'senha'); return {}; }
        const x = o.documento(d);
        const comum = {
          fluxo: () => est.f, arquivos: () => est.arquivos, tramites: () => est.tramites, usuario: u, origem: o.origem, dados: x.dados, timbrado: timbradoDe(x.dados),
          ctx: x.ctx, nome: x.nome, titulo: x.titulo, identificacao: x.identificacao, setores: est.setores, progresso: prog,
        };
        if (pedindo()) {
          const r = await DocICP.prepararPedido(Object.assign(comum, { assinante: { uid: sit.p.uid, nome: sit.nome, cargo: o.cargo() } }));
          return { assinado: r.anexo.id, anexosNovos: [r.anexo], pedidos: [r.pedido], desfazer: async () => { try { await F.removerAnexo(est.f.id, r.anexo); } catch (e) { /* fica sem selo; o autor pode removê-lo */ } } };
        }
        const cargo = o.cargo();
        const r = await DocICP.assinar(Object.assign(comum, { cargo, carimbo: est.meuCarimbo || A.carimboPadrao(u.nome, cargo), senhaConfirmada: true, confirmar: (corpo, op) => UI.confirmar(corpo, op) }));
        if (!r) throw new Error('A assinatura foi descartada, e nada foi enviado. Escolha o certificado certo e tente de novo.');
        RG.storage.setPref('assina-documento', 'icp');
        prog('Documento assinado. Registrando o trâmite…');
        return { assinado: r.anexo.id, reler: true };
      }
      return { el: h('fieldset', { class: 'bloco-ass-doc' }, h('legend', {}, 'Assinatura do documento'), $txt), progresso, abrir, atualizar, preparar, rotulo, situacao: () => sit, pedindo };
    }

    // Portaria, CRC ou matrícula de quem assina: fica neste navegador, por nome, e volta quando a pessoa é escolhida de novo
    function complementoDe(nome) {
      const m = RG.storage.getPref('assinante-complemento', null);
      return (m && typeof m === 'object' && m[RG.icp.chaveNome(nome)]) || '';
    }
    function lembrarComplemento(nome, texto) {
      const k = RG.icp.chaveNome(nome);
      if (!k) return;
      const m = Object.assign({}, RG.storage.getPref('assinante-complemento', null) || {});
      if (String(texto || '').trim()) m[k] = String(texto).trim().slice(0, 120); else delete m[k];
      RG.storage.setPref('assinante-complemento', m);
    }

    const textoDespacho = () => campoTexto('Texto do despacho', { obrigatorio: true, min: 10, dica: 'Ex.: Ao Setor de Contabilidade, para os registros cabíveis.' });

    // Enviar / Encaminhar / Responder: escolha de destinatários, cópia, prazo e etapa do roteiro.
    /**
     * Pedido de assinatura nos documentos em PDF, junto com o envio, o encaminhamento ou a resposta (ou sozinho, em
     * "Pedir assinatura…"). pre = [{ uid, nome, papel }] já marcados (pelo roteiro). o = { sempre, novo (há campo de
     * anexo novo no diálogo) }. Devolve { el, definir(pre), conferir(form) → mensagem, ler(novos) → pedidos | null }.
     */
    let dlPapeis = 0;
    function blocoPedidos(opcoes, pre, o) {
      o = o || {};
      const pessoas = opcoes.filter((x) => x.tipo === 'usuario');
      const pdfs = est.arquivos.filter(ehPdf);
      // a versão assinada no gov.br/ICP (versaoDe) já tem assinatura: não entra marcada no pedido
      // (nem a comunicação e o despacho gerados para a assinatura, que têm pedido próprio)
      const originais = pdfs.filter((a) => !a.versaoDe && !DocICP.documentoDe(a));
      const st = { ativo: !!o.sempre || pre.length > 0, docs: new Set(originais.map((a) => a.id)), lista: pre.map((x) => Object.assign({}, x)), ordem: 'livre' };
      if (o.novo && !originais.length) st.docs.add('__novo__');
      const idDl = `papeis-proc-${++dlPapeis}`;
      const chk = h('input', { type: 'checkbox', name: 'pedirAssinatura', checked: st.ativo || null });
      const $corpo = h('div', { class: 'pedido-corpo' });
      chk.addEventListener('change', () => { st.ativo = chk.checked; desenhar(); });
      function desenhar() {
        $corpo.innerHTML = '';
        $corpo.hidden = !st.ativo;
        if (!st.ativo) return;
        const marcaDoc = (id, rotulo) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: id, checked: st.docs.has(id) || null,
          onchange: (e) => { if (e.target.checked) st.docs.add(id); else st.docs.delete(id); } }), rotulo);
        const livres = pessoas.filter((p) => !st.lista.some((x) => x.uid === p.id));
        const add = h('select', { 'aria-label': 'Acrescentar quem assina' }, h('option', { value: '' }, '+ acrescentar quem assina…'),
          livres.map((p) => h('option', { value: p.id }, p.nome + (p.detalhe ? ` – ${p.detalhe}` : ''))));
        add.addEventListener('change', () => {
          const p = pessoas.find((x) => x.id === add.value);
          if (p && st.lista.length < 8) st.lista.push({ uid: p.id, nome: p.nome, papel: '' });
          desenhar();
        });
        const ordem = h('select', { name: 'ordemAssinatura', 'aria-label': 'Ordem das assinaturas' },
          h('option', { value: 'livre', selected: st.ordem === 'livre' || null }, 'Todos podem assinar ao mesmo tempo'),
          h('option', { value: 'seq', selected: st.ordem === 'seq' || null }, 'Um de cada vez, na ordem da lista'));
        ordem.addEventListener('change', () => { st.ordem = ordem.value; });
        por($corpo,
          h('div', { class: 'lbl' }, 'Documentos'),
          h('div', { class: 'lista-checks' }, pdfs.map((a) => marcaDoc(a.id, a.arquivo + (a.tramite == null ? ' (aguardando selo)' : ''))),
            o.novo ? marcaDoc('__novo__', 'O arquivo escolhido no campo “Anexo” abaixo (se for PDF)') : null),
          !pdfs.length && !o.novo ? h('p', { class: 'help' }, 'Não há documento em PDF neste processo.') : null,
          h('div', { class: 'lbl' }, 'Quem assina'),
          st.lista.length ? h('ol', { class: 'lista-assinantes' }, st.lista.map((x, i) => h('li', {},
            h('span', { class: 'membro-nome' }, x.nome),
            h('input', { 'aria-label': `Papel de ${x.nome}`, value: x.papel || '', maxlength: 60, list: idDl, placeholder: 'Assina como (ex.: Ordenador de despesa)', oninput: (e) => { x.papel = e.target.value; } }),
            h('button', { type: 'button', class: 'btn small', disabled: i === 0 || null, title: 'Subir', onclick: () => { st.lista.splice(i - 1, 0, st.lista.splice(i, 1)[0]); desenhar(); } }, '↑'),
            h('button', { type: 'button', class: 'btn small danger', onclick: () => { st.lista.splice(i, 1); desenhar(); } }, 'Tirar'))))
            : h('p', { class: 'help' }, 'Ninguém escolhido.'),
          st.lista.length < 8 ? add : null,
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Ordem'), ordem),
          h('p', { class: 'help' }, 'Quem assina ganha acesso ao processo e o vê na aba “Para assinar” da caixa. Assina-se abrindo o documento no visualizador (com a senha); o selo de assinatura com o código e o QR code de conferência é desenhado no PDF.'));
      }
      desenhar();
      return {
        el: h('fieldset', { class: 'bloco-pedido' }, h('legend', {}, 'Pedido de assinatura'),
          o.sempre ? null : h('label', { class: 'check' }, chk, 'Pedir assinatura nos documentos em PDF'), $corpo,
          h('datalist', { id: idDl }, A.PAPEIS.map((x) => h('option', { value: x })))),
        definir(l) { st.lista = l.map((x) => Object.assign({}, x)); st.ativo = st.ativo || l.length > 0; chk.checked = st.ativo; desenhar(); },
        conferir(form) {
          if (!st.ativo) return null;
          if (!st.lista.length) return 'Escolha quem deve assinar (ou desmarque “Pedir assinatura”).';
          if (st.lista.some((x) => !String(x.papel || '').trim())) return 'Informe o papel de cada pessoa que assina (por exemplo, Ordenador de despesa).';
          if (!st.docs.size) return 'Marque o documento em PDF a ser assinado.';
          if (st.docs.has('__novo__')) {
            const inp = form.querySelector('[name="anexoNovo"]');
            const file = inp && inp.files[0];
            if (!file) return 'Escolha o arquivo em PDF no campo “Anexo”, ou desmarque esse item no pedido de assinatura.';
            if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return 'O anexo escolhido não é PDF: só documentos em PDF podem ser assinados.';
          }
          return null;
        },
        ler(novos) {
          if (!st.ativo) return null;
          const docs = [...st.docs].map((id) => (id === '__novo__' ? (novos && novos[0] ? { arquivo: novos[0].id, nome: novos[0].arquivo } : null) : { arquivo: id, nome: nomeArq(id) })).filter(Boolean);
          return docs.map((d) => Object.assign(d, { ordem: st.ordem, assinantes: st.lista.map((x) => ({ uid: x.uid, nome: x.nome, papel: String(x.papel || '').trim() })) }));
        },
      };
    }

    /**
     * Próxima etapa do roteiro. No balancete em que o ordenador assina à mão não há pedido de assinatura a ele; se ele
     * não tem login, sugere os gerentes de GAF da UG, que imprimem o balancete e colhem a assinatura.
     */
    function sugerir(a, f, ctx, pular) {
      const s = F.sugerirProximo(a, f, ctx, pular);
      if (!s || s.sem || f.layout !== 'balancete' || !s.passo.destino || s.passo.destino.tipo !== 'ug_ordenador' || !ordenadorAMao()) return s;
      s.assinar = false; s.mao = true;
      if (!s.destinos.length) s.destinos = F.resolverDestino({ tipo: 'ug_gerentes' }, f, ctx).filter((d) => d.id !== u.uid);
      return s;
    }

    /** Quem o roteiro manda assinar (destinos pessoais da etapa sugerida). */
    const assinantesSugeridos = (sug) => (sug && !sug.sem && sug.assinar ? sug.destinos.filter((d) => d.tipo === 'usuario').map((d) => ({ uid: d.id, nome: d.nome, papel: sug.papel || '' })) : []);

    async function acaoDestino(tipo, o) {
      o = o || {};
      const f = est.f;
      const a = assunto();
      const ctx = ctxRoteiro();
      const opcoes = F.destinosPossiveis(est.setores, est.ugs, f);
      const meusSetores = F.setoresDoUsuario(est.setores, u.uid);
      // comunicação avulsa: o setor escolhido ao criar (trâmite 0) é o padrão do envio
      const setorCriacao = F.avulsa(f) && est.tramites[0] ? meusSetores.find((s) => s.id === est.tramites[0].deSetor) : null;
      const padraoSetor = (setorCriacao || meusSetores.find((s) => (f.comSetores || []).includes(s.id)) || meusSetores[0] || {}).id || '';
      const numerar = tipo === 'envio' && F.avulsa(f) && !f.docNumero;
      if (numerar && !meusSetores.length) {
        RG.toast('Para enviar a comunicação você precisa ser membro de um setor: o número segue a sequência do setor. Peça ao contador para incluí-lo em um setor.', 'erro');
        return;
      }
      const resp = tipo === 'resposta';
      const verbo = tipo === 'envio' ? 'enviar' : resp ? 'responder' : 'encaminhar';
      const desp = o.despacho ? blocoDespacho(padraoSetor, { verbo, pedido: true }) : null;
      let sug = resp ? null : sugerir(a, f, ctx, false);
      const pre = resp ? F.destinosDaResposta(f, est.tramites, u.uid, !!o.todos) : (sug && !sug.sem ? sug.destinos.slice() : []);
      // o conteúdo da comunicação (no envio, o que acabou de ser salvo por esta tela)
      const com = f.layout === 'comunicacao' && !resp ? JSON.parse(tipo === 'envio' && dados ? JSON.stringify(dados) : f.dadosJSON) : null;
      // o “Para” do documento escolhido na lista já vem como destinatário: no envio e quando quem assinou o encaminha
      const doDocumento = com && com.paraId && com.paraId !== u.uid ? opcoes.filter((x) => x.tipo === com.paraTipo && x.id === com.paraId) : [];
      const quemAssinaCom = com ? L.acharPessoa(est, u, com.assUid, com.assNome) : null;
      if (!pre.length && doDocumento.length && (tipo === 'envio' || (quemAssinaCom && quemAssinaCom.uid === u.uid && f.criadoPor !== u.uid))) pre.push(doDocumento[0]);
      const sdest = X.seletorDestinos(opcoes, pre, { rotulo: 'Destinatários', max: 30, vazio: 'Escolha para quem enviar.' });
      const bped = blocoPedidos(opcoes, assinantesSugeridos(sug), { novo: true });
      const scopia = X.seletorDestinos(opcoes, [], { rotulo: 'Cópia', dica: 'Pessoa ou setor em cópia (só ciência)…', vazio: 'Ninguém em cópia.' });
      const prazo = h('input', { type: 'date', name: 'prazo', value: (sug && !sug.sem && sug.prazo) || '' });
      const $sug = h('div', { class: 'notice info sug-roteiro', hidden: true });
      const pular = h('input', { type: 'checkbox', name: 'pular' });
      const podePular = !resp && a.permitePular && (a.roteiro || []).length > (f.etapa || 0) + 1;
      const selSetor = h('select', { name: 'setor' }, numerar ? null : h('option', { value: '' }, '(nenhum)'), meusSetores.map((s) => h('option', { value: s.id }, s.nome)));
      selSetor.value = padraoSetor;
      // Número da comunicação: escrito por quem envia, do jeito que o setor numera; o sistema sugere o seguinte ao último
      // e só não deixa repetir o número de ordem no setor e no ano.
      const td = F.tipoDoc(f);
      const anoDoc = new Date().getFullYear();
      const docPronto = tipo === 'envio' && com ? DocICP.daComunicacao(est, com) : null;
      const jaAssinado = docPronto && (DocICP.marcaDe(est.tramites, docPronto) || {}).icp ? docPronto : null;
      const inNum = h('input', { type: 'text', name: 'numeroTexto', maxlength: 40, required: numerar || null, class: 'num-doc', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Número da comunicação', placeholder: `Ex.: 045/${anoDoc}` });
      const $ordem = h('p', { class: 'help num-doc-ordem' });
      const $numInfo = h('p', { class: 'help' });
      const $num = h('div', { class: 'notice info bloco-numero', hidden: !numerar },
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, `Número ${td.id === 'ci' ? 'da CI' : 'do ofício'}`),
          h('span', { class: 'num-doc-linha' }, `${td.rotulo} nº `, inNum)),
        $ordem, $numInfo);
      const mostrarOrdem = () => {
        const n = M.numeroDaSequencia(inNum.value, anoDoc);
        $ordem.textContent = !String(inNum.value).trim() ? '' : n ? `Número de ordem no setor: ${n} (é ele que não pode se repetir em ${anoDoc}).` : /\d/.test(inNum.value) ? 'O número de ordem deve ficar entre 1 e 999999.' : 'O número precisa ter algarismos.';
        $ordem.classList.toggle('n-erro', !!String(inNum.value).trim() && !n);
      };
      inNum.addEventListener('input', mostrarOrdem);
      async function mostrarNumero() {
        if (!numerar) return;
        const s = meusSetores.find((x) => x.id === selSetor.value);
        if (!s) return;
        $numInfo.textContent = 'Consultando o último número do setor…';
        try {
          const sg = await F.proximoNumeroDoc(s, td.id);
          // documento já assinado com certificado (o envio não se completou): mantém o número impresso nele
          inNum.value = jaAssinado ? DocICP.documentoDe(jaAssinado).numero : sg.texto;
          $numInfo.textContent = (sg.ultimo ? `O último número do setor ${s.nome} em ${anoDoc} foi ${sg.ultimoTexto || sg.ultimo}; sugerimos o seguinte. ` : `É ${td.id === 'ci' ? 'a primeira CI' : 'o primeiro ofício'} do setor ${s.nome} em ${anoDoc} no sistema. `)
            + 'Escreva o número como o seu setor numera (pode ser outro, maior ou menor, e em outro formato). O sistema só não deixa repetir um número já usado pelo setor no ano, e o número não muda depois do envio.';
        } catch (e) {
          $numInfo.textContent = 'Não foi possível consultar o último número do setor. Escreva o número da comunicação.';
        }
        mostrarOrdem();
      }
      selSetor.addEventListener('change', mostrarNumero);

      function descreverSugestao() {
        // sem roteiro (comunicações, processo geral) não há o que sugerir
        if (!sug || (sug.sem && !(a.roteiro || []).length)) { $sug.hidden = true; return; }
        $sug.hidden = false;
        $sug.innerHTML = '';
        if (sug.sem) { por($sug, 'O roteiro deste assunto não tem mais etapas: escolha livremente os destinatários.'); return; }
        por($sug, h('strong', {}, `Roteiro, etapa ${sug.idx + 1} de ${(a.roteiro || []).length}: `), sug.descricao || 'sem descrição', '. ',
          sug.destinos.length ? `Destinatário sugerido: ${sug.destinos.map((d) => d.nome).join(', ')}.` : 'Sem destinatário sugerido: escolha quem receberá.',
          sug.arquivar ? ' Ao concluir, arquive o processo (Arquivar e finalizar).' : '', sug.assinar ? ` Nesta etapa o roteiro pede a assinatura do destinatário${sug.papel ? ` (${sug.papel})` : ''} nos documentos em PDF.` : '',
          sug.mao ? ` O ordenador de despesa${ugDoProcesso().ordenadorNome ? ` (${ugDoProcesso().ordenadorNome})` : ''} assina à mão: envie a quem vai imprimir o balancete e colher a assinatura${podePular ? ', ou, se for você mesmo, pule esta etapa' : ''}.` : '',
          h('span', { class: 'help' }, ' A sugestão não obriga: você pode escolher qualquer pessoa ou setor.'));
      }
      pular.addEventListener('change', () => {
        sug = sugerir(a, f, ctx, pular.checked);
        if (!sug.sem) { sdest.definir(sug.destinos); prazo.value = sug.prazo || ''; if (sug.assinar) bped.definir(assinantesSugeridos(sug)); }
        descreverSugestao();
      });

      // assinatura do documento: da comunicação, no envio, ou do despacho
      const $caminho = h('p', { class: 'help caminho-assinatura', hidden: true });
      const tipoCom = com ? M.TIPOS_COM[com.tipo] || M.TIPOS_COM.ci : null;
      const rotCom = tipoCom ? { ci: 'a CI', oficio: 'o ofício', despacho: 'o despacho' }[tipoCom.id] || 'o documento' : '';
      const numeroEnvio = (d) => (F.avulsa(f) ? (f.docNumero ? M.numeroDoc(f) : M.limparNumeroDoc(d.numeroTexto)) : '');
      const ass = desp ? desp.ass : tipo === 'envio' && com ? blocoAssinaturaDoc({
        origem: 'comunicacao', quem: () => ({ uid: com.assUid, nome: com.assNome }), cargo: () => com.assCargo || '', verbo, pedido: true, rotuloDoc: rotCom,
        documento: (d) => {
          const numero = numeroEnvio(d);
          const id = F.avulsa(f) ? `${td.rotulo} nº ${numero}` : F.identificacao(f);
          return {
            dados: com, ctx: numero ? { numero } : { processo: F.rotuloNumero(f) }, titulo: F.avulsa(f) ? id : `${tipoCom.rotulo}${com.numero ? ' nº ' + com.numero : ''}`, identificacao: id,
            nome: RG.comunicacao.nomeBase(com, numero ? { numero } : { processo: String(F.rotuloNumero(f)).replace('/', '-') }),
          };
        },
        aoMudar: (q, pedindo) => {
          // com pedido de assinatura, o documento vai primeiro a quem assina, que depois o encaminha ao destinatário
          const deQuem = q.p ? opcoes.filter((x) => x.tipo === 'usuario' && x.id === q.p.uid) : [];
          $caminho.hidden = !(pedindo && deQuem.length);
          $caminho.textContent = pedindo && deQuem.length ? `${rotCom.charAt(0).toUpperCase() + rotCom.slice(1)} vai primeiro a ${q.p.nome}, que assina e encaminha${com.para || com.destNome ? ` a ${com.para || com.destNome}` : ' ao destinatário'}. Se preferir, escolha outros destinatários.` : '';
          if (q.modo === 'outro' && deQuem.length && (!sug || sug.sem || !sug.destinos.length)) sdest.definir(pedindo ? deQuem : doDocumento.slice(0, 1));
        },
      }) : null;

      const titulos = { envio: F.avulsa(f) ? 'Enviar a comunicação' : 'Enviar o processo', encaminhamento: o.despacho ? 'Despachar e encaminhar' : 'Encaminhar o processo', resposta: o.despacho ? 'Despachar e devolver ao remetente' : o.todos ? 'Responder a todos' : 'Responder' };
      const dadosParaSelar = f.criadoPor === u.uid && !resp && tipo !== 'envio' && f.dadosJSON !== ultimoSelado() ? f.dadosJSON : null;
      await acaoAssinada(tipo, {
        titulo: titulos[tipo], botao: tipo === 'envio' ? 'Assinar e enviar' : resp ? 'Assinar e responder' : 'Assinar e encaminhar', largo: true,
        docAss: ass,
        pronto: tipo === 'envio' ? (F.avulsa(f) ? 'Comunicação enviada' : 'Processo enviado') : resp ? 'Resposta registrada' : 'Processo encaminhado',
        corpo: [
          $num,
          jaAssinado ? h('div', { class: 'notice info ja-assinado' }, `O documento já está assinado com certificado digital${numerar ? `, com o nº ${DocICP.documentoDe(jaAssinado).numero}. Mantenha esse número: com outro, ele precisa ser assinado de novo` : ''}.`) : null,
          $sug,
          tipo === 'envio' && ass ? ass.el : null,
          h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Para'), sdest.el, $caminho),
          h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Cópia (opcional)'), scopia.el),
          h('div', { class: 'grid' },
            h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Prazo para esta etapa (opcional)'), prazo),
            meusSetores.length ? h('label', { class: 'field' }, h('span', { class: 'lbl' }, numerar ? 'Em nome do setor (dá o número)' : 'Em nome do setor'), selSetor) : null),
          podePular ? h('label', { class: 'check' }, pular, 'Pular a próxima etapa do roteiro') : null,
          tipo === 'envio' ? h('p', { class: 'help' }, `Será selado o conteúdo atual ${F.avulsa(f) ? 'da comunicação' : 'do processo'} e os anexos abaixo.`) : null,
          desp ? desp.el : null,
          listaPendentes(),
          desp ? textoDespacho() : campoTexto(resp ? 'Resposta' : 'Mensagem aos destinatários' + (tipo === 'envio' ? ' (opcional)' : ' (opcional)'), { obrigatorio: resp, min: resp ? 1 : 0, dica: resp ? 'Escreva a resposta.' : '' }),
          desp ? desp.rodape : null,
          campoArquivo('anexoNovo'),
          bped.el],
        aoAbrir: () => { descreverSugestao(); mostrarNumero(); },
        conferir: async (d, form) => {
          if (!sdest.valor().length) return 'Escolha pelo menos um destinatário.';
          const msgPed = bped.conferir(form);
          if (msgPed) return msgPed;
          if (numerar && !d.setor) return 'Escolha o setor em nome do qual a comunicação é enviada: o número segue a sequência do setor.';
          if (numerar) {
            const n = M.numeroDaSequencia(d.numeroTexto, anoDoc);
            if (!String(d.numeroTexto || '').trim()) return 'Informe o número da comunicação.';
            if (!n) return /\d/.test(d.numeroTexto) ? 'O número de ordem da comunicação deve ficar entre 1 e 999999.' : `O número da comunicação precisa ter algarismos (por exemplo, 045/${anoDoc}).`;
          }
          const msgDesp = desp ? desp.conferir(d) : null;
          if (msgDesp) return msgDesp;
          if (numerar) {
            // aviso antecipado (o servidor confere de novo na gravação)
            const n = M.numeroDaSequencia(d.numeroTexto, anoDoc);
            const s = meusSetores.find((x) => x.id === d.setor);
            let ja = null;
            try { ja = await F.numeroDocUsado(s, td.id, n); } catch (e) { /* sem conexão: a gravação confere */ }
            if (ja) return `O número ${n} já foi usado pelo setor ${s.nome} em ${anoDoc} (${td.rotulo} nº ${ja}). Escolha outro número.`;
          }
          return null;
        },
        extra: async (d, form, botao) => {
          const doc = ass ? await ass.preparar(d, botao) : {};
          let novos = [];
          try { novos = await anexoDoDialogo(form, 'anexoNovo'); } catch (e) { if (doc.desfazer) await doc.desfazer(); throw e; }
          const pedidos = (bped.ler(novos) || []).concat(doc.pedidos || []);
          const nova = resp ? Math.max(0, (f.etapa || 0) - 1) : sug && !sug.sem ? sug.novaEtapa : (f.etapa || 0) + 1 + (pular.checked ? 1 : 0);
          return {
            para: sdest.valor(), copia: scopia.valor(), prazo: d.prazo || null, etapa: nova, deSetor: d.setor || '',
            dadosJSON: dadosParaSelar, anexosNovos: novos.concat(doc.anexosNovos || []), extra: desp ? { despacho: despachoDoTramite(desp, d, doc) } : null,
            numeroTexto: numerar ? M.limparNumeroDoc(d.numeroTexto) : null, pedidos: pedidos.length ? pedidos : null, reler: doc.reler, desfazer: doc.desfazer,
          };
        },
      });
    }

    /** Dados do despacho para o trâmite; o assinado (ou enviado para a assinatura) leva a data e o anexo com o PDF. */
    const despachoDoTramite = (desp, d, doc) => Object.assign(desp.ler(d), doc.assinado ? { assinado: doc.assinado, data: RG.comunicacao.isoLocal(new Date()) } : {});

    async function acaoEnviar() {
      await salvarAgora();
      const v = layout().validar(dados, nAnexos(), ctxModelo());
      if (v.erros.length) {
        await UI.dialogo({
          titulo: 'Ainda falta preencher', largo: true,
          corpo: [h('p', {}, 'Corrija os itens abaixo para enviar o processo:'), h('ul', { class: 'lista-simples n-erro' }, v.erros.map((e) => h('li', {}, e)))],
        });
        // leva o usuário ao primeiro campo de valor que falta
        const falta = $conteudo.querySelector('input.falta');
        if (falta) { falta.scrollIntoView({ block: 'center' }); falta.focus(); }
        return;
      }
      await acaoDestino('envio');
    }

    /** Setor do usuário mais ligado ao processo (para o cargo de quem assina o despacho). */
    const setorDoProcesso = () => {
      const meus = F.setoresDoUsuario(est.setores || [], u.uid);
      return (meus.find((s) => (est.f.comSetores || []).includes(s.id)) || meus[0] || {}).id || '';
    };

    async function acaoInformacao(o) {
      o = o || {};
      const aceita = av().anexar === null;
      const desp = o.despacho ? blocoDespacho(setorDoProcesso(), { verbo: 'juntar ao processo' }) : null;
      await acaoAssinada('informacao', {
        docAss: desp ? desp.ass : null,
        titulo: desp ? 'Juntar despacho ao processo' : 'Adicionar informação', botao: 'Assinar e registrar', pronto: desp ? 'Despacho juntado ao processo' : 'Informação registrada', largo: !!desp,
        corpo: [desp ? desp.el : null, desp ? textoDespacho() : campoTexto('Informação', { obrigatorio: true, min: 1 }), desp ? desp.rodape : null,
          aceita ? campoArquivo('anexoNovo') : null, aceita ? listaPendentes() : null],
        conferir: desp ? (d) => desp.conferir(d) : null,
        extra: async (d, form, botao) => {
          const doc = desp ? await desp.ass.preparar(d, botao) : {};
          return { anexosNovos: aceita ? await anexoDoDialogo(form, 'anexoNovo') : [], extra: desp ? { despacho: despachoDoTramite(desp, d, doc) } : null, reler: doc.reler };
        },
      });
    }

    async function acaoTransmissao() {
      const evs = M.EVENTOS_REINF.map((e) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'ev-' + e, value: e }), e));
      await acaoAssinada('informacao', {
        titulo: 'Registrar transmissão da EFD-Reinf', botao: 'Assinar e registrar', pronto: 'Transmissão registrada', largo: true,
        corpo: [
          h('p', { class: 'help' }, 'A transmissão é feita fora da plataforma, com o certificado digital do CNPJ da UG (e-CAC ou sistema contábil). Aqui fica o registro do recibo.'),
          h('div', { class: 'grid' },
            h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Número do recibo'), h('input', { name: 'recibo', required: true, maxlength: 120 })),
            h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Data da transmissão'), h('input', { type: 'date', name: 'data', required: true, value: U.todayISO() }))),
          h('div', {}, h('div', { class: 'lbl' }, 'Eventos transmitidos'), h('div', { class: 'chips' }, evs)),
          campoArquivo('comprovante', 'Comprovante / recibo (opcional)'), listaPendentes(), campoTexto('Observação (opcional)')],
        conferir: (d) => (String(d.recibo || '').trim() ? null : 'Informe o número do recibo.'),
        extra: async (d, form) => {
          const eventos = M.EVENTOS_REINF.filter((e) => form.querySelector(`[name="ev-${e}"]`).checked);
          const recibo = String(d.recibo).trim();
          const texto = `Transmissão à EFD-Reinf registrada. Recibo ${recibo}${d.data ? ' em ' + U.dateBR(d.data) : ''}${eventos.length ? ` (eventos ${eventos.join(', ')})` : ''}.${String(d.texto || '').trim() ? ' ' + String(d.texto).trim() : ''}`;
          return { texto, anexosNovos: await anexoDoDialogo(form, 'comprovante'), extra: { transmissao: { recibo, data: d.data, eventos } } };
        },
      });
    }

    const acaoPausaRetomada = (tipo) => () => acaoAssinada(tipo, {
      titulo: tipo === 'pausa' ? 'Pausar o processo' : 'Retomar o processo', botao: tipo === 'pausa' ? 'Assinar e pausar' : 'Assinar e retomar', pronto: tipo === 'pausa' ? 'Processo pausado' : 'Processo retomado', semAnexos: true,
      corpo: [h('p', {}, tipo === 'pausa' ? 'Com o processo pausado, ninguém encaminha, responde, arquiva nem adiciona informação até que ele seja retomado.' : 'O processo volta a tramitar.'),
        campoTexto(tipo === 'pausa' ? 'Motivo da pausa (opcional)' : 'Observação (opcional)')],
    });

    function acaoArquivar(o) {
      o = o || {};
      const reinf = est.f.layout === 'retencoes_reinf';
      const semTransm = reinf && !est.tramites.some((t) => t.extraJSON && t.extraJSON.includes('"transmissao"'));
      const desp = o.despacho ? blocoDespacho(setorDoProcesso(), { verbo: 'arquivar' }) : null;
      return acaoAssinada('arquivamento', {
        docAss: desp ? desp.ass : null,
        titulo: desp ? 'Despachar e arquivar' : 'Arquivar e finalizar', botao: 'Assinar e arquivar', pronto: 'Processo arquivado', perigo: true, largo: !!desp,
        corpo: [h('p', {}, 'O processo é encerrado para todos e vai para a pasta Arquivados. Só quem estava com ele (ou quem o arquivou) pode desarquivá-lo.'),
          semTransm ? h('div', { class: 'notice warn' }, 'Nenhuma transmissão da EFD-Reinf foi registrada neste processo (menu ⋮ Mais › Registrar transmissão). Arquive somente se isso não se aplica.') : null,
          desp ? desp.el : null,
          listaPendentes(), desp ? textoDespacho() : campoTexto('Motivo do arquivamento', { obrigatorio: true, min: 1, dica: 'Ex.: Concluído; EFD-Reinf transmitida.' }),
          desp ? h('p', { class: 'help' }, 'O início do texto do despacho também aparece como motivo do arquivamento.') : null, desp ? desp.rodape : null],
        conferir: desp ? (d) => desp.conferir(d) : null,
        extra: desp ? async (d, form, botao) => { const doc = await desp.ass.preparar(d, botao); return { extra: { despacho: despachoDoTramite(desp, d, doc) }, reler: doc.reler }; } : null,
      });
    }

    const acaoDesarquivar = () => acaoAssinada('desarquivamento', {
      titulo: 'Desarquivar o processo', botao: 'Assinar e desarquivar', pronto: 'Processo desarquivado', semAnexos: true,
      corpo: [h('p', {}, 'O processo volta a tramitar e permanece com quem o tinha.'), campoTexto('Motivo (opcional)')],
    });

    function acaoCancelar() {
      const alvo = F.ultimoEncaminhamento(est.tramites);
      const primeiro = alvo && alvo.tipo === 'envio';
      return acaoAssinada('cancelamento', {
        titulo: 'Cancelar o último trâmite', botao: 'Assinar e cancelar', pronto: 'Trâmite cancelado', perigo: true, semAnexos: true,
        corpo: [h('p', {}, primeiro
          ? 'O envio será desfeito: o processo volta a ser rascunho para você e os destinatários perdem o acesso a ele.'
          : 'O encaminhamento será desfeito: o processo volta para a sua caixa, e os destinatários deixam de recebê-lo (continuam vendo o que já foi registrado).'),
        campoTexto('Motivo (opcional)')],
      });
    }

    function acaoInteressado() {
      const sdest = X.seletorDestinos(F.destinosPossiveis(est.setores, est.ugs, est.f), [], { rotulo: 'Interessados', max: 30, vazio: 'Escolha quem acompanhará o processo.' });
      return acaoAssinada('interessado', {
        titulo: 'Adicionar interessado', botao: 'Assinar e adicionar', pronto: 'Interessado adicionado', semAnexos: true,
        corpo: [h('p', { class: 'help' }, 'O interessado passa a ver o processo e a receber o aviso de movimentação. Não tramita nem encaminha; pode acrescentar informação.'),
          h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Interessados'), sdest.el), campoTexto('Mensagem (opcional)')],
        conferir: () => (sdest.valor().length ? null : 'Escolha pelo menos uma pessoa ou setor.'),
        extra: async () => ({ para: sdest.valor() }),
      });
    }

    const acaoPrazo = () => acaoAssinada('prazo', {
      titulo: 'Alterar o prazo', botao: 'Assinar e alterar', pronto: 'Prazo alterado', semAnexos: true,
      corpo: [h('p', { class: 'help' }, 'Por exemplo, para o dia útil anterior ou posterior ao dia 15, conforme a orientação vigente da Receita Federal. Deixe em branco para remover o prazo.'),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Novo prazo'), h('input', { type: 'date', name: 'prazo', value: est.f.prazo || '' })), campoTexto('Motivo (opcional)')],
      extra: async (d) => ({ prazo: d.prazo || null }),
    });

    /** Pedido de assinatura sem encaminhar (o processo continua com quem está; os assinantes ganham acesso). */
    async function acaoPedido(aid) {
      const opcoes = F.destinosPossiveis(est.setores, est.ugs, est.f);
      const bped = blocoPedidos(opcoes, [], { sempre: true });
      await acaoAssinada('pedido', {
        titulo: 'Pedir assinatura', botao: 'Assinar e pedir', pronto: 'Pedido de assinatura registrado', largo: true, semAnexos: true,
        corpo: [h('p', { class: 'help' }, 'O processo continua com quem está com ele. Quem assina recebe o processo na aba “Para assinar” e, ao assinar, quem pediu é avisado.'),
          bped.el, campoTexto('Mensagem (opcional)', { dica: 'Ex.: Favor conferir e assinar o balancete de novembro.' })],
        aoAbrir: (dlg) => {
          if (!aid) return;
          (dlg || document).querySelectorAll('.bloco-pedido input[type=checkbox][value]').forEach((c) => { if (c.value !== aid && c.checked) c.click(); else if (c.value === aid && !c.checked) c.click(); });
        },
        conferir: (d, form) => bped.conferir(form),
        extra: () => ({ pedidos: bped.ler([]) }),
      });
    }

    // --- Visualizador de documentos (assinatura e carimbo) ---

    /** Junta ao processo a versão do documento assinada no gov.br ou com certificado ICP-Brasil (PDF com PAdES). */
    async function anexarVersao(original, file) {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error('Escolha o PDF assinado.');
      if (file.size > 3000000) throw new Error('O arquivo passa de 3 MB, o limite dos anexos.');
      const info = await RG.pades.ler(await file.arrayBuffer());
      if (!info.assinaturas.length) throw new Error('Este PDF não tem assinatura digital. Assine-o no gov.br ou com o certificado ICP-Brasil e escolha o arquivo assinado (não o original).');
      const anexo = await F.anexar(est.f.id, file, { versaoDe: original.id, icp: RG.pades.sintese(info) });
      return { pades: info, anexo };
    }

    function abrirVisualizador(aid, aba) {
      if (vis && vis.aberto) vis.fechar();
      vis = RG.visualizador.abrir({
        arquivoId: aid, aba,
        dados: () => ({ f: est.f, tramites: est.tramites, arquivos: est.arquivos, setores: est.setores, ugs: est.ugs, modelos: est.modelos || [], meuCarimbo: est.meuCarimbo || null }),
        motivo: (k) => (est.f ? av()[k] : 'O processo não está disponível.'),
        anexarVersao,
        aoFechar: () => { vis = null; },
      });
    }

    async function acaoDescartar() {
      if (!(await UI.confirmar('Descartar este rascunho e seus anexos? Como o processo nunca foi enviado, ele será apagado.', { titulo: 'Descartar rascunho', ok: 'Descartar', perigo: true }))) return;
      try { fechada = true; await F.descartarRascunho(est.f, est.arquivos); location.hash = '#/fluxos'; } catch (e) { fechada = false; RG.toast(e.message, 'erro'); }
    }

    /** Exclusão definitiva pelo contador (rascunho a qualquer tempo; processo enviado, só no modo homologação). */
    async function acaoExcluir() {
      fechada = true; // a página não reage ao processo sumindo durante a exclusão
      const n = await X.dialogoExcluir([est.f], { aviso: est.f.status === 'rascunho' && !est.f.seq ? '' : 'O modo homologação está ligado: o processo já enviado pode ser excluído.' });
      if (n) { RG.toast('Processo excluído.'); location.hash = '#/fluxos'; return; }
      fechada = false;
      atualizar();
    }

    async function acaoConferirSelos() {
      const r = await F.verificarSelos(est.tramites);
      const ultimo = est.tramites[est.tramites.length - 1];
      const ligado = !ultimo || ultimo.hash === est.f.ultimoHash;
      await UI.dialogo({
        titulo: 'Conferência dos selos', largo: true,
        corpo: [
          h('div', { class: 'notice ' + (r.ok && ligado ? 'info' : 'warn') }, r.ok && ligado
            ? `Cadeia íntegra: ${r.itens.length} trâmite(s) conferido(s). Cada selo foi recalculado agora no seu navegador e confere com o registrado.`
            : 'ATENÇÃO: foram encontradas inconsistências. Informe o contador responsável.'),
          !ligado ? h('p', { class: 'n-erro' }, 'O último selo da cadeia não confere com o selo gravado no controle do processo.') : null,
          h('table', { class: 'tab-painel' }, h('thead', {}, h('tr', {}, ['Trâmite', 'Ação', 'Selo', 'Resultado'].map((t) => h('th', {}, t)))),
            h('tbody', {}, r.itens.map((it, i) => h('tr', {}, h('td', {}, it.seq), h('td', {}, F.TIPOS[est.tramites[i].tipo] || est.tramites[i].tipo), h('td', {}, mono(est.tramites[i].hash)),
              h('td', {}, it.ok ? h('span', { class: 'n-ok' }, 'Íntegro') : h('span', { class: 'n-erro' }, it.problemas.join(' ')))))))],
      });
    }

    async function acaoPDF() {
      const ctx = { setores: est.setores, ugs: est.ugs, assunto: assunto(), timbrados: est.timbrados };
      try {
        const temAnexos = est.arquivos.length > 0;
        if (temAnexos) estado('Montando o PDF com os anexos…');
        const blob = await RG.fluxosPDF.gerarCompleto(est.f, est.tramites, est.arquivos, ctx, (m) => estado(m));
        RG.download(blob, `${F.nomeArquivo(est.f)}.pdf`);
        estado(salvoJSON === JSON.stringify(dados) ? 'Salvo' : '');
        if (blob.problemas && blob.problemas.length) RG.toast(`PDF gerado, mas houve problema ao incorporar: ${blob.problemas.join(', ')}. Veja a folha de aviso no PDF.`, 'erro');
        else RG.toast(temAnexos ? 'PDF do processo gerado, com os anexos e o carimbo do selo em cada página.' : 'PDF do processo gerado.');
      } catch (e) { estado(''); RG.toast('Não foi possível gerar o PDF: ' + e.message, 'erro'); }
    }

    // --- Conteúdo ---

    let $verif = null, $previa = null, $sitDoc = null, timerPrevia = null;

    /** Timbrado escolhido no documento (null = sem timbrado ou ainda não encontrado). */
    const timbradoDe = (d) => (d && d.timbradoId ? (est.timbrados || []).find((t) => t.id === d.timbradoId) || null : null);
    /** Selo do documento: só aparece se o conteúdo atual é exatamente o que foi selado (envio ou encaminhamento do autor). */
    function seloDoc() {
      if (!est.f || est.f.status === 'rascunho') return null;
      for (let i = est.tramites.length - 1; i >= 0; i--) {
        const t = est.tramites[i];
        if (t.dadosJSON != null) return t.dadosJSON === est.f.dadosJSON ? { nome: t.nome, cargo: t.cargo, instante: t.instante, hash: t.hash } : null;
      }
      return null;
    }
    /** A assinatura feita na plataforma (marca) como o documento a mostra. */
    const assinaturaDe = (m) => (m ? { nome: (m.icp && m.icp.titular) || m.nome, instante: m.instante, codigo: m.codigo, icp: !!m.icp, carimbo: m.carimbo } : null);
    /** PDF da comunicação como está agora, gerado para a assinatura, e a assinatura feita nele: { a, m } (ou nulos). */
    function docAssinado() {
      const a = est.f.layout === 'comunicacao' ? DocICP.daComunicacao(est, docAtual()) : null;
      return { a, m: DocICP.marcaDe(est.tramites, a) };
    }
    /** Contexto do documento: na comunicação avulsa, o número é o do envio (ou "___/AAAA" antes dele), sem processo. */
    const ctxDoc = () => {
      const { a, m } = docAssinado();
      const x = { selo: seloDoc(), assinatura: assinaturaDe(m) };
      return F.avulsa(est.f)
        ? Object.assign(x, { processo: '', numero: M.numeroDoc(est.f) || (m ? DocICP.documentoDe(a).numero : '') || `___/${new Date().getFullYear()}` })
        : Object.assign(x, { processo: F.rotuloNumero(est.f) });
    };
    const docAtual = () => (av().editar === null && dados ? dados : JSON.parse(est.f.dadosJSON));

    function atualizarPrevia() {
      clearTimeout(timerPrevia);
      timerPrevia = setTimeout(() => {
        if (!$previa || !est.f || fechada) return;
        const d = docAtual();
        $previa.innerHTML = '';
        por($previa, h('h3', { class: 'sub-titulo' }, 'Pré-visualização'),
          h('p', { class: 'help' }, 'Assim o documento sairá em PDF e em Word; a quebra de páginas é definida na geração do arquivo.'),
          d.timbradoId && !timbradoDe(d) ? h('div', { class: 'notice warn' }, 'O timbrado escolhido não foi encontrado (pode ter sido removido ou você não tem acesso). Escolha outro.') : null,
          RG.comunicacao.prever(d, timbradoDe(d), ctxDoc()));
      }, 200);
    }

    async function baixarDocumento(fmt, botao) {
      botao.disabled = true;
      try {
        const d = docAtual();
        const { a, m } = docAssinado();
        if (fmt === 'pdf' && m) {
          const como = await DocICP.baixar(est, a);
          RG.toast(como === 'icp' ? 'PDF assinado com certificado digital. É este o arquivo a enviar e a conferir no validar.iti.gov.br.' : 'PDF assinado gerado.');
          return;
        }
        const blob = await RG.comunicacao[fmt](d, timbradoDe(d), ctxDoc());
        const nome = F.avulsa(est.f) ? RG.comunicacao.nomeBase(d, { numero: M.numeroDoc(est.f) || 'rascunho' }) : RG.comunicacao.nomeBase(d, { processo: String(F.rotuloNumero(est.f)).replace('/', '-') });
        RG.download(blob, `${nome}.${fmt}`);
        RG.toast(fmt === 'pdf' ? 'PDF do documento gerado.' : 'Documento do Word gerado.');
      } catch (e) { RG.toast('Não foi possível gerar o documento: ' + e.message, 'erro'); } finally { botao.disabled = false; }
    }

    function atualizarVerificacao() {
      if ($previa) { desenharSitDoc(); atualizarPrevia(); }
      if (!$verif || !dados) return;
      const v = layout().validar(dados, nAnexos(), ctxModelo());
      const pct = layout().progresso(dados, nAnexos(), ctxModelo());
      $verif.innerHTML = '';
      por($verif, UI.barra(pct, `${pct}% completo`),
        v.erros.length ? h('details', {}, h('summary', { class: 'n-erro' }, `${v.erros.length} pendência(s) para o envio`), h('ul', { class: 'lista-simples' }, v.erros.map((e) => h('li', {}, e)))) : h('p', { class: 'n-ok' }, 'Tudo preenchido: o processo pode ser enviado.'),
        v.avisos.length ? h('ul', { class: 'lista-simples n-alerta' }, v.avisos.map((a) => h('li', {}, a))) : null);
    }

    const campo = (rotulo, el, cls) => h('label', { class: 'field ' + (cls || 'full') }, h('span', { class: 'lbl' }, rotulo), el);
    const liga = (el, obj, chave) => { el.addEventListener('input', () => { obj[chave] = el.value; agendar(); atualizarVerificacao(); }); return el; };

    function desenharConteudo() {
      $conteudo.innerHTML = '';
      $verif = null; $previa = null; $sitDoc = null;
      const ed = av().editar === null;
      const d = ed ? dados : JSON.parse(est.f.dadosJSON);
      const titulos = { retencoes_reinf: 'Comunicação interna (CI)', comunicacao: 'Comunicação em papel timbrado', balancete: 'Balancete mensal' };
      por($conteudo, h('h2', { class: 'card-title' }, titulos[est.f.layout] || 'Conteúdo do processo'));
      if (est.f.layout === 'retencoes_reinf') (ed ? formReinf(d) : visaoReinf(d));
      else if (est.f.layout === 'comunicacao') (ed ? formComunicacao(d) : visaoComunicacao(d));
      else if (est.f.layout === 'balancete') (ed ? formBalancete(d) : visaoBalancete(d));
      else (ed ? formGeral(d) : visaoGeral(d));
    }

    function formGeral(d) {
      const a = assunto();
      const inpTitulo = h('input', { value: tituloEd, maxlength: 200, 'aria-label': 'Título do processo' });
      inpTitulo.addEventListener('input', () => { tituloEd = inpTitulo.value; agendar(); });
      por($conteudo,
        campo('Título do processo', inpTitulo),
        campo('Descrição / texto', liga(h('textarea', { rows: 7, value: d.texto || '', maxlength: 20000 }), d, 'texto')));
      (a.campos || []).forEach((c) => {
        d.campos = d.campos || {};
        let el;
        if (c.tipo === 'multilinha') el = h('textarea', { rows: 3, value: d.campos[c.id] || '', maxlength: 4000 });
        else if (c.tipo === 'lista') el = h('select', {}, h('option', { value: '' }, 'Escolha…'), (c.opcoes || []).map((o) => h('option', { value: o, selected: o === d.campos[c.id] || null }, o)));
        else el = h('input', { type: c.tipo === 'data' ? 'date' : 'text', inputmode: c.tipo === 'numero' || c.tipo === 'moeda' ? 'decimal' : null, value: d.campos[c.id] || '', maxlength: 400 });
        por($conteudo, campo(c.rotulo + (c.obrigatorio ? ' *' : ''), liga(el, d.campos, c.id), c.tipo === 'multilinha' ? 'full' : ''));
        if (el.tagName === 'SELECT') el.addEventListener('change', () => { d.campos[c.id] = el.value; agendar(); atualizarVerificacao(); });
      });
      por($conteudo, ($verif = h('div', { class: 'verificacao' })));
      atualizarVerificacao();
    }

    function visaoGeral(d) {
      const a = assunto();
      por($conteudo, (d.texto || '').split(/\n+/).filter(Boolean).map((p) => h('p', {}, p)),
        (a.campos || []).length ? h('dl', { class: 'campos-doc' }, (a.campos || []).map((c) => [h('dt', {}, c.rotulo), h('dd', {}, String((d.campos || {})[c.id] || '—'))])) : null);
    }

    function formReinf(d) {
      const m = M.LAYOUTS.retencoes_reinf;
      const contador = F.resolverDestino({ tipo: 'ug_contador' }, est.f, ctxRoteiro())[0];
      por($conteudo,
        h('p', { class: 'help' }, `Origem: ${est.f.ugNome} · Competência ${M.rotuloCompetencia(est.f.competencia)} · Destino sugerido: ${contador ? contador.nome : 'contador não definido'}. O relatório de retenções extraído do SCPI (e, se quiser, as notas fiscais) vai em anexo.`),
        campo('Nº da CI (ex.: 045/2026)', liga(h('input', { value: d.ci.numero, maxlength: 40 }), d.ci, 'numero')),
        campo('Assunto', liga(h('input', { value: d.ci.assunto, maxlength: 200 }), d.ci, 'assunto')),
        campo('Texto da CI', liga(h('textarea', { rows: 5, value: d.ci.texto, maxlength: 4000 }), d.ci, 'texto')),
        campo('Observações (opcional)', liga(h('textarea', { rows: 3, value: d.resumo.obs, maxlength: 2000 }), d.resumo, 'obs')),
        h('div', { class: 'lbl' }, 'Declarações do gerente de GAF'),
        m.declaracoes.map((x) => { const c = h('input', { type: 'checkbox', checked: d.declaracoes[x.id] || null }); c.addEventListener('change', () => { d.declaracoes[x.id] = c.checked; agendar(); atualizarVerificacao(); }); return h('label', { class: 'check' }, c, x.texto); }),
        ($verif = h('div', { class: 'verificacao' })));
      atualizarVerificacao();
    }

    function visaoReinf(d) {
      const m = M.LAYOUTS.retencoes_reinf;
      const contador = F.resolverDestino({ tipo: 'ug_contador' }, est.f, ctxRoteiro())[0];
      por($conteudo, h('div', { class: 'doc-ci' },
        h('p', { class: 'help' }, `Origem: ${est.f.ugNome} · Competência ${M.rotuloCompetencia(est.f.competencia)} · Destino: ${contador ? contador.nome : '—'}`),
        h('p', {}, h('strong', {}, `CI nº ${d.ci.numero || '—'}`), ' · ', d.ci.assunto),
        (d.ci.texto || '').split(/\n+/).map((p) => h('p', {}, p)),
        d.resumo && d.resumo.obs ? h('p', {}, h('strong', {}, 'Observações: '), d.resumo.obs) : null,
        h('ul', { class: 'lista-simples' }, m.declaracoes.map((x) => h('li', { class: (d.declaracoes || {})[x.id] ? 'n-ok' : 'n-erro' }, ((d.declaracoes || {})[x.id] ? '✔ ' : '✘ ') + x.texto)))));
    }

    // --- Balancete mensal (assinado pelo contador e pelo ordenador) ---

    const ugDoProcesso = () => (est.ugs || []).find((g) => g.id === est.f.ugId) || {};
    /** O ordenador assina à mão? (o que foi escolhido na última montagem ou, sem montagem, o cadastro da UG) */
    const ordenadorAMao = () => est.f.layout === 'balancete' && RG.balancete.processoAMao(est.arquivos, ugDoProcesso());

    function cabBalancete() {
      const ord = F.resolverDestino({ tipo: 'ug_ordenador' }, est.f, ctxRoteiro())[0];
      const ug = ugDoProcesso();
      return h('p', { class: 'help' }, `UG: ${est.f.ugNome} · Competência ${M.rotuloCompetencia(est.f.competencia)} · Ordenador de despesa: ${ord ? ord.nome : ug.ordenadorNome || 'não definido'}${ordenadorAMao() ? ' (assina à mão)' : ''}`);
    }

    function formBalancete(d) {
      por($conteudo, cabBalancete(),
        h('p', { class: 'help' }, 'Use “Montar o balancete…” (em Anexos) para juntar os PDFs do mês num só: a plataforma reconhece cada documento pelo conteúdo, ordena, faz a capa e põe os carimbos do ordenador e do contador. O ordenador assina na plataforma ou à mão, sobre o carimbo já impresso (a escolha é feita na montagem). Depois assine o balancete na seção “Assinar”, no alto da página; se o ordenador assina na plataforma, o pedido de assinatura a ele já vem marcado no envio.'),
        campo('Mensagem ao ordenador', liga(h('textarea', { rows: 4, value: d.texto || '', maxlength: 4000 }), d, 'texto')),
        campo('Observações (opcional)', liga(h('textarea', { rows: 3, value: d.obs || '', maxlength: 2000 }), d, 'obs')),
        ($verif = h('div', { class: 'verificacao' })));
      atualizarVerificacao();
    }

    function visaoBalancete(d) {
      por($conteudo, cabBalancete(),
        (d.texto || '').split(/\n+/).filter(Boolean).map((p) => h('p', {}, p)),
        d.obs ? h('p', {}, h('strong', {}, 'Observações: '), d.obs) : null);
    }

    // --- Comunicação (CI, ofício e despacho) ---

    function barraDocumento() {
      const pdf = h('button', { type: 'button', class: 'btn small', onclick: (e) => baixarDocumento('pdf', e.currentTarget) }, 'Baixar PDF');
      const word = h('button', { type: 'button', class: 'btn small', onclick: (e) => baixarDocumento('docx', e.currentTarget) }, 'Baixar Word (.docx)');
      return h('div', { class: 'pag-acoes' }, pdf, word);
    }

    /** Situação da assinatura da comunicação, com o que a pessoa pode fazer (assinar, pedir a assinatura…). */
    function desenharSitDoc() {
      if (!$sitDoc || !est.f || est.f.layout !== 'comunicacao' || fechada) return;
      const d = docAtual();
      const v = av();
      const { a, m } = docAssinado();
      const p = L.acharPessoa(est, u, d.assUid, d.assNome);
      const botao = (rotulo, fn, cls) => h('button', { type: 'button', class: 'btn small' + (cls ? ' ' + cls : ''), onclick: fn }, rotulo);
      const antigo = !m && est.arquivos.some((x) => (DocICP.documentoDe(x) || {}).origem === 'comunicacao' && DocICP.marcaDe(est.tramites, x));
      const ped = a && !m ? A.pedidos(est.tramites).find((x) => x.arquivo === a.id && !x.concluido) : null;
      const selo = seloDoc();
      $sitDoc.innerHTML = '';
      if (m) {
        por($sitDoc, h('span', { class: 'n-ok' }, `✔ Assinado por ${m.nome} ${m.icp ? 'com certificado digital (ICP-Brasil)' : 'com a senha do sistema'} em ${A.dh(m.instante)}`), h('span', { class: 'help' }, ` · código ${A.formatarCodigo(m.codigo)}`), ' ',
          botao('Ver assinatura', () => abrirVisualizador(a.id, 'assinaturas')));
        return;
      }
      if (antigo) por($sitDoc, h('div', { class: 'notice warn' }, 'O documento mudou depois de assinado: o PDF assinado, em Anexos, é da versão anterior. Para valer o texto atual, é preciso assinar de novo.'));
      if (ped) {
        const eu = ped.agora.includes(u.uid);
        por($sitDoc, h('span', { class: 'aviso-inline' }, `⏳ Aguardando a assinatura de ${ped.itens.filter((i) => !i.feita).map((i) => i.nome).join(', ')}`), ' ', eu && v.assinatura === null ? botao('Assinar agora', () => irParaSecao(a.id, true), 'primary') : null);
        return;
      }
      if (est.f.status === 'rascunho') {
        por($sitDoc, h('span', { class: 'help' }, !p ? 'Quem assina não tem login na plataforma: o documento é assinado à mão, depois de impresso.'
          : p.uid === u.uid ? 'A assinatura, com certificado digital (ICP-Brasil) ou com a senha, é feita ao clicar em “Enviar”.' : `Ao enviar, você pode pedir a assinatura de ${p.nome}, com certificado digital (ICP-Brasil) ou com a senha.`));
        return;
      }
      if (selo) por($sitDoc, h('span', { class: 'help' }, `Selado com a senha por ${selo.nome} em ${A.dh(selo.instante)} (o selo não é assinatura ICP-Brasil). `));
      if (!p) return;
      if (p.uid === u.uid) { if (v.assinatura === null && v.anexar === null) por($sitDoc, botao('Assinar com certificado digital (ICP-Brasil)…', acaoAssinarDoc, 'primary')); return; }
      if (v.pedido === null && v.anexar === null) por($sitDoc, botao(`Pedir a assinatura de ${p.nome}…`, () => acaoPedirDoc(p), 'primary'));
      else if (est.f.status === 'tramitando') por($sitDoc, h('span', { class: 'help' }, `Sem a assinatura de ${p.nome} na plataforma: quem está com o processo pode pedi-la aqui, ou o documento é assinado à mão.`));
    }

    /** Dados da comunicação já enviada para o PDF de assinatura. */
    function documentoCom() {
      const d = docAtual();
      const numero = F.avulsa(est.f) ? M.numeroDoc(est.f) : '';
      const t = M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci;
      const id = F.identificacao(est.f);
      return {
        fluxo: () => est.f, arquivos: () => est.arquivos, tramites: () => est.tramites, usuario: u, origem: 'comunicacao', dados: d, timbrado: timbradoDe(d), setores: est.setores,
        ctx: numero ? { numero } : { processo: F.rotuloNumero(est.f) }, titulo: numero ? id : `${t.rotulo}${d.numero ? ' nº ' + d.numero : ''}`, identificacao: id,
        nome: RG.comunicacao.nomeBase(d, numero ? { numero } : { processo: String(F.rotuloNumero(est.f)).replace('/', '-') }),
      };
    }

    /** Assina com o certificado digital a comunicação já enviada (por quem a assina). */
    async function acaoAssinarDoc() {
      const x = documentoCom();
      const $prog = h('div', { class: 'ass-doc-prog', 'aria-live': 'polite' });
      let feito = null;
      const r = await UI.dialogo({
        titulo: 'Assinar com certificado digital (ICP-Brasil)', largo: true,
        corpo: [
          h('p', {}, h('strong', {}, x.titulo), ` – o PDF é gerado com o carimbo e o QR code de conferência sobre a linha de assinatura e assinado com o seu certificado. Abra antes o `,
            h('a', { href: RG.icp.DOWNLOAD, target: '_blank', rel: 'noopener' }, 'Assinador SERPRO'), ' neste computador. ', h('a', { href: '#/certificado', target: '_blank', rel: 'noopener' }, 'Testar meu certificado'), '.'),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Sua senha do sistema (registra a assinatura no processo)'), h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' })), $prog],
        botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Assinar com certificado digital (ICP-Brasil)', valor: 'icp', primario: true, enviar: true }],
        validar: async (d) => {
          try {
            feito = await DocICP.assinar(Object.assign(x, {
              cargo: x.dados.assCargo || '', carimbo: est.meuCarimbo || A.carimboPadrao(u.nome, x.dados.assCargo || ''), senha: d.senha,
              progresso: (t) => $prog.replaceChildren(UI.carregando(t)), confirmar: (corpo, op) => UI.confirmar(corpo, op),
            }));
            if (!feito) { $prog.replaceChildren(); return 'A assinatura foi descartada. O documento continua como antes.'; }
          } catch (e) { $prog.replaceChildren(); return e.cancelado || e.tipo || e.resposta ? RG.fluxosIcp.avisoErro(e) : e.message; }
          return null;
        },
      });
      if (r && feito) RG.toast(`Documento assinado com certificado digital (${feito.nome}). Código de conferência ${A.formatarCodigo(feito.codigo)}.`);
    }

    /** Pede a assinatura da comunicação já enviada a quem a assina (p = { uid, nome }). */
    function acaoPedirDoc(p) {
      const x = documentoCom();
      return acaoAssinada('pedido', {
        titulo: `Pedir a assinatura de ${p.nome}`, botao: 'Assinar e pedir', pronto: 'Pedido de assinatura registrado', semAnexos: true,
        corpo: [h('p', {}, h('strong', {}, x.titulo), `: o PDF vai com o lugar da assinatura reservado. ${p.nome} recebe o processo na aba “Para assinar” e assina com o certificado digital ou com a senha.`), campoTexto('Mensagem (opcional)')],
        extra: async () => {
          const r = await DocICP.prepararPedido(Object.assign(x, { assinante: { uid: p.uid, nome: x.dados.assNome, cargo: x.dados.assCargo || '' } }));
          return { pedidos: [r.pedido], anexos: [r.anexo], desfazer: async () => { try { await F.removerAnexo(est.f.id, r.anexo); } catch (e) { /* fica sem selo */ } } };
        },
      });
    }

    function formComunicacao(d) {
      const tipo = M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci;
      const sug = M.SUGESTOES_COM;
      const avulsa = F.avulsa(est.f);
      // comunicação avulsa: só CI e ofício (o despacho é feito no processo); depois de numerada, o tipo não muda
      const tiposForm = avulsa ? Object.values(M.TIPOS_COM).filter((x) => M.TIPOS_AVULSA.includes(x.id) || x.id === d.tipo) : Object.values(M.TIPOS_COM);
      const selTipo = h('select', { 'aria-label': 'Tipo de comunicação', disabled: avulsa && est.f.docNumero ? true : null }, tiposForm.map((x) => h('option', { value: x.id, selected: x.id === d.tipo || null }, x.nome)));
      selTipo.addEventListener('change', () => {
        const antigo = d.tipo;
        d.tipo = selTipo.value;
        if (d.tipo === 'despacho' && d.fecho === 'Atenciosamente,') d.fecho = '';
        if (antigo === 'despacho' && d.tipo !== 'despacho' && !d.fecho) d.fecho = 'Atenciosamente,';
        if (d.tipo === 'ci' && !String(d.de || '').trim()) {
          // sugestão para o campo “De”: o setor de quem redige e o nome
          const meu = F.setoresDoUsuario(est.setores || [], u.uid)[0];
          d.de = [meu ? meu.nome : '', d.assNome].filter(Boolean).join(' – ');
        }
        agendar();
        desenharConteudo();
      });
      const lista = est.timbrados || [];
      const selTimbrado = h('select', { 'aria-label': 'Papel timbrado' }, h('option', { value: '' }, '(sem timbrado)'),
        lista.filter((t) => t.ativo !== false || t.id === d.timbradoId).map((t) => h('option', { value: t.id, selected: t.id === d.timbradoId || null }, `${t.padrao ? '★ ' : ''}${t.nome}${t.ugNome ? ' – ' + t.ugNome : ''}${t.ativo === false ? ' (inativo)' : ''}`)));
      selTimbrado.addEventListener('change', () => { d.timbradoId = selTimbrado.value; if (selTimbrado.value) RG.storage.setPref('timbrado-escolhido', selTimbrado.value); agendar(); atualizarVerificacao(); });
      const rotNumero = { ci: 'Nº da CI (ex.: 045/2026)', oficio: 'Nº do ofício (ex.: 012/2026)', despacho: 'Nº do despacho (opcional)' }[tipo.id];
      const T = (rotulo, chave, o) => campo(rotulo, liga(h('input', { value: d[chave] || '', maxlength: (o && o.max) || 200, placeholder: (o && o.dica) || null }), d, chave), (o && o.cls) || 'cel');
      // lista suspensa com a opção de escrever; aoMudar(texto, opção) completa outros campos
      const listas = {};
      const Ls = (rotulo, chave, opcoes, o) => {
        o = o || {};
        listas[chave] = X.listaOuTexto({ rotulo, valor: d[chave] || '', opcoes, max: o.max, dica: o.dica, vazio: o.vazio, classe: o.cls || 'cel',
          aoMudar: (t, op) => { d[chave] = t; if (o.aoMudar) o.aoMudar(t, op); agendar(); atualizarVerificacao(); } });
        return listas[chave].el;
      };
      const preencher = (chave, texto) => { d[chave] = texto || ''; if (listas[chave]) listas[chave].definir(d[chave]); };
      // o destinatário escolhido na lista já vem como “Para” ao enviar (digitado, a pessoa o escolhe no envio)
      const destinatario = (op) => { const x = op && op.dados; d.paraTipo = x ? x.tipo : ''; d.paraId = x ? x.id : ''; };
      const setorDoc = (est.tramites[0] || {}).deSetor || '';
      const cargoMeu = (((est.setores || []).find((s) => s.id === setorDoc) || {}).membros || []).filter((m) => m.uid === u.uid).map((m) => m.cargo)[0] || '';
      const iComp = liga(h('input', { value: d.assComplemento || '', maxlength: 200 }), d, 'assComplemento');
      iComp.addEventListener('change', () => lembrarComplemento(d.assNome, d.assComplemento));
      const numeroAuto = () => campo('Número', h('input', { value: M.numeroDoc(est.f) ? `${tipo.rotulo} nº ${M.numeroDoc(est.f)}` : 'Definido no envio (você o escreve ao enviar)', readonly: true, class: 'valor-fixo', 'aria-readonly': 'true' }), 'wide');
      por($conteudo,
        h('div', { class: 'doc-barra' }, h('p', { class: 'help' }, 'Redija o documento; o papel timbrado é aplicado ao gerar o PDF e o Word. Nas listas, escolha uma opção ou “Outro (escrever)…”.'), barraDocumento()),
        ($sitDoc = h('div', { class: 'sit-doc' })),
        h('div', { class: 'grid' },
          campo('Tipo', selTipo, 'wide'),
          avulsa ? numeroAuto() : T(rotNumero, 'numero', { max: 40, cls: 'wide' }),
          campo('Data do documento', liga(h('input', { type: 'date', value: d.data || '' }), d, 'data'), 'cel'),
          tipo.id !== 'ci' ? Ls('Local', 'local', L.locais(), { max: 80, dica: 'Ex.: Corumbá/MS' }) : null),
        tipo.id === 'ci' ? h('div', { class: 'grid' },
          Ls('De (quem emite)', 'de', L.de(est, u), { cls: 'wide', dica: 'Ex.: Setor de Contabilidade – Nome' }),
          Ls('Para (destinatário)', 'para', L.para(est, u), { cls: 'wide', dica: 'Ex.: Gerência de Administração e Finanças – Nome', aoMudar: (t, op) => destinatario(op) })) : null,
        tipo.id === 'oficio' ? h('div', { class: 'grid' },
          Ls('Tratamento', 'tratamento', L.simples(sug.tratamento), { dica: 'Ex.: A Sua Excelência o Senhor' }),
          Ls('Nome do destinatário', 'destNome', L.destinatario(est, u), { dica: 'Nome de quem recebe o ofício',
            aoMudar: (t, op) => { destinatario(op); if (op) { preencher('destCargo', op.dados.cargo); preencher('destOrgao', op.dados.orgao); } } }),
          Ls('Cargo do destinatário', 'destCargo', L.cargos(est), { dica: 'Ex.: Secretário Municipal de Saúde' }), Ls('Órgão', 'destOrgao', L.orgaos(est), { dica: 'Ex.: Câmara Municipal de Corumbá' }),
          T('Endereço (opcional)', 'destEndereco', { cls: 'wide' }),
          Ls('Vocativo', 'vocativo', L.simples(sug.vocativo), { dica: 'Ex.: Senhor Secretário,' }), T('Referência (opcional)', 'referencia', { dica: 'Ex.: Ofício nº 10/2026 da origem' })) : null,
        tipo.id === 'despacho' ? h('div', { class: 'grid' }, T('Processo nº a que se refere', 'processo', { dica: 'Ex.: 2026-12 ou o nº do processo administrativo' }), Ls('Interessado (opcional)', 'interessado', L.interessado(est), { vazio: '(sem interessado)' })) : null,
        T('Assunto', 'assunto', { cls: 'full' }),
        campo('Texto (separe os parágrafos com uma linha em branco)', liga(h('textarea', { rows: 10, value: d.texto || '', maxlength: 20000, placeholder: tipo.id === 'despacho' ? 'Ex.: Encaminhe-se ao Setor de Contabilidade para os registros cabíveis.' : 'Parágrafo de abertura: finalidade. Desenvolvimento: informações e fundamentos. Encerramento: providências esperadas.' }), d, 'texto')),
        Ls('Fecho', 'fecho', sug.fecho.map((x) => ({ valor: x, rotulo: x + (/^Respeitosamente/.test(x) ? ' (autoridade superior)' : /^Atenciosamente/.test(x) ? ' (mesma hierarquia ou inferior)' : '') })), { cls: 'full', max: 80, vazio: '(sem fecho)' }),
        h('div', { class: 'lbl' }, 'Assinatura'),
        h('div', { class: 'grid' },
          Ls('Quem assina', 'assNome', L.assina(est, u, cargoMeu), { dica: 'Nome completo', vazio: 'Escolha quem assina…', aoMudar: (t, op) => {
            d.assUid = op && op.dados ? op.dados.uid : '';
            if (op) { if (op.dados && op.dados.cargo) preencher('assCargo', op.dados.cargo); d.assComplemento = complementoDe(op.valor); iComp.value = d.assComplemento; }
          } }),
          Ls('Cargo de quem assina', 'assCargo', L.cargos(est), { dica: 'Ex.: Contador' }), campo('Portaria, CRC ou matrícula (opcional)', iComp, 'wide')),
        h('div', { class: 'lbl' }, 'Papel timbrado'),
        campo('Timbrado deste documento', selTimbrado),
        h('p', { class: 'help' }, lista.length ? '' : (est.tbErro ? 'Não foi possível ler os timbrados (as regras do Firestore precisam ser republicadas). ' : 'Nenhum timbrado cadastrado ainda. '),
          'Cadastre ou ajuste os timbrados da Prefeitura e da sua UG em ', h('a', { href: '#/timbrados' }, 'Timbrados'), '.'),
        ($verif = h('div', { class: 'verificacao' })), ($previa = h('div', { class: 'previa-doc' })));
      atualizarVerificacao();
    }

    function visaoComunicacao(d) {
      por($conteudo,
        h('div', { class: 'doc-barra' }, h('p', { class: 'help' }, F.avulsa(est.f) ? F.identificacao(est.f) : `${(M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci).nome}${d.numero ? ' nº ' + d.numero : ''}`), barraDocumento()),
        ($sitDoc = h('div', { class: 'sit-doc' })),
        ($previa = h('div', { class: 'previa-doc' })));
      desenharSitDoc();
      atualizarPrevia();
    }

    // --- Roteiro ---

    function rotuloDestino(d) {
      if (!d) return 'a critério de quem encaminha';
      if (d.tipo === 'usuario') return nomeDe(d.id) || d.nome;
      if (d.tipo === 'setor') { const s = (est.setores || []).find((x) => x.id === d.id); return s ? `setor ${s.nome}` : d.nome || 'setor'; }
      return (M.TIPOS_DESTINO[d.tipo] || '').toLowerCase();
    }

    function desenharRoteiro() {
      const f = est.f, a = assunto();
      const passos = a.roteiro || [];
      $roteiro.innerHTML = '';
      por($roteiro, h('h2', { class: 'card-title' }, 'Roteiro do assunto'));
      if (!passos.length) { por($roteiro, h('p', { class: 'help' }, 'Este assunto não tem roteiro: o processo é encaminhado livremente.')); return; }
      const fim = f.status === 'arquivado';
      const atual = fim ? -1 : (f.etapa || 0) - 1; // índice no roteiro (-1: elaboração)
      const itens = [{ titulo: 'Elaboração e envio', detalhe: `Autor: ${f.criadoPorNome}`, estado: fim || atual >= 0 ? 'feito' : 'atual' }].concat(passos.map((p, i) => ({
        titulo: p.descricao || `Etapa ${i + 1}`,
        detalhe: cat(`Sugestão: ${rotuloDestino(p.destino)}`, `prazo: ${M.rotuloPrazo(p.prazo)}`, p.arquivar ? 'finaliza com arquivamento' : ''),
        estado: fim || i < atual ? 'feito' : i === atual ? 'atual' : 'pendente',
      })));
      por($roteiro, h('p', { class: 'help' }, 'O roteiro é uma sugestão: quem está com o processo pode encaminhá-lo a qualquer pessoa ou setor.'),
        h('ol', { class: 'roteiro' }, itens.map((it) => h('li', { class: 'passo ' + it.estado }, h('strong', {}, it.titulo), h('div', { class: 'help' }, it.detalhe)))));
    }

    // --- Participantes ---

    function desenharPartic() {
      const f = est.f;
      const nomes = (l) => (l || []).map(nomeDe).join(', ') || '—';
      const visto = est.vistas.filter((v) => v.uid !== u.uid).sort((a, b) => b.em - a.em).map((v) => `${v.nome} (${UI.relativo(v.em)})`);
      $partic.innerHTML = '';
      por($partic, h('h2', { class: 'card-title' }, 'Participantes'),
        h('dl', { class: 'campos-doc' },
          h('dt', {}, F.avulsa(f) ? 'Criada por' : 'Aberto por'), h('dd', {}, `${f.criadoPorNome}${f.criadoEm ? ' em ' + UI.dataHora(f.criadoEm) : ''}`),
          h('dt', {}, 'Com'), h('dd', {}, f.status === 'tramitando' ? (F.nomesCom(f, est.setores, est.ugs).join(', ') || '—') : f.status === 'rascunho' ? 'Autor (rascunho)' : '—'),
          h('dt', {}, 'Recebimento'), h('dd', { class: 'dd-recebimento' }, listaRecebimento()),
          h('dt', {}, 'Em cópia'), h('dd', {}, nomes(f.copiaPara)),
          h('dt', {}, 'Interessados'), h('dd', {}, nomes(f.interessados)),
          h('dt', {}, 'Visto por'), h('dd', {}, visto.join('; ') || '—')));
    }

    // --- Anexos ---

    function desenharAnexos() {
      const pode = av().anexar === null;
      const entrada = h('input', { type: 'file', accept: EXTENSOES, hidden: true });
      const conferir = h('input', { type: 'file', hidden: true });
      entrada.addEventListener('change', async () => {
        const file = entrada.files[0];
        entrada.value = '';
        if (!file) return;
        try { RG.toast('Lendo e calculando o hash do arquivo…'); await F.anexar(est.f.id, file, { limite: F.limiteAnexo(est.f) }); RG.toast('Arquivo anexado. Ele será selado quando você assinar o próximo trâmite.'); } catch (e) { RG.toast(e.message, 'erro'); }
      });
      conferir.addEventListener('change', async () => {
        const file = conferir.files[0];
        conferir.value = '';
        if (!file) return;
        const hash = await Sel.sha256(file);
        const a = est.arquivos.find((x) => x.sha256 === hash);
        await UI.dialogo({
          titulo: 'Conferência de arquivo',
          corpo: [h('div', { class: 'notice ' + (a ? 'info' : 'warn') }, a ? `O arquivo “${file.name}” é idêntico ao anexo “${a.arquivo}” deste processo${a.tramite != null ? ` (selado no trâmite ${a.tramite})` : ''}.` : `O arquivo “${file.name}” NÃO corresponde a nenhum anexo deste processo.`),
            h('p', { class: 'help' }, 'SHA-256 calculado no seu navegador: ', mono(hash, true)), h('p', { class: 'help' }, 'O arquivo não foi enviado a nenhum servidor.')],
        });
      });
      $anexos.innerHTML = '';
      por($anexos, h('h2', { class: 'card-title' }, 'Anexos'),
        h('p', { class: 'card-desc' }, `Até ${est.f.layout === 'balancete' ? '10' : '3'} MB por arquivo. O SHA-256 de cada arquivo entra no selo do trâmite em que ele é enviado.`),
        est.arquivos.length ? h('ul', { class: 'lista-anexos' }, est.arquivos.map((a) => h('li', {},
          h('div', { class: 'anexo-nome' }, h('strong', {}, a.arquivo), h('div', { class: 'help' }, cat(kb(a.tamanho), `por ${a.nome}`, UI.relativo(a.em)), ' · SHA-256 ', mono(a.sha256)), RG.fluxosBalancete.resumoMontagem(a)),
          h('span', { class: 'selo ' + (a.tramite != null ? 'sit-ok' : 'sit-alerta') }, a.tramite != null ? `Selado no trâmite ${a.tramite}${seloDoTramite(a.tramite)}` : 'Aguardando selo'),
          situacaoAssinaturas(a),
          ['pdf', 'png', 'jpg'].includes(tipoArq(a)) ? h('button', { type: 'button', class: 'btn small primary', onclick: () => abrirVisualizador(a.id, 'assinaturas') }, 'Visualizar') : null,
          /\.(pdf|png|jpe?g)$/i.test(a.arquivo) ? h('button', { type: 'button', class: 'btn small', onclick: async (e) => {
            const b = e.currentTarget; b.disabled = true;
            try {
              const r = await F.lerAnexo(est.f.id, a);
              if (!r.confere) RG.toast('ATENÇÃO: o hash do arquivo não confere com o registrado.', 'erro');
              const url = URL.createObjectURL(r.blob);
              if (!window.open(url, '_blank')) RG.toast('O navegador bloqueou a janela. Permita pop-ups ou use Baixar.', 'erro');
              setTimeout(() => URL.revokeObjectURL(url), 120000);
            } catch (er) { RG.toast(er.message, 'erro'); } finally { b.disabled = false; }
          } }, 'Abrir') : null,
          h('button', { type: 'button', class: 'btn small', onclick: async (e) => {
            const b = e.currentTarget; b.disabled = true;
            try { const r = await F.lerAnexo(est.f.id, a); if (!r.confere) RG.toast('ATENÇÃO: o hash do arquivo não confere com o registrado.', 'erro'); RG.download(r.blob, a.arquivo); } catch (er) { RG.toast(er.message, 'erro'); } finally { b.disabled = false; }
          } }, 'Baixar'),
          a.tramite == null && pode && (a.uid === u.uid || N.ehMaster()) ? h('button', { type: 'button', class: 'btn small danger', onclick: async () => { if (await UI.confirmar(`Remover “${a.arquivo}”?`, { ok: 'Remover', perigo: true })) { try { await F.removerAnexo(est.f.id, a); } catch (er) { RG.toast(er.message, 'erro'); } } } }, 'Remover') : null)))
          : h('p', { class: 'help' }, 'Nenhum anexo ainda.'),
        h('div', { class: 'pag-acoes' },
          pode && est.f.layout === 'balancete' && est.f.status !== 'arquivado' ? h('button', { type: 'button', class: 'btn primary', onclick: montarBalancete }, 'Montar o balancete…') : null,
          pode ? h('button', { type: 'button', class: 'btn', onclick: () => entrada.click() }, 'Adicionar arquivo') : null,
          h('button', { type: 'button', class: 'btn', title: 'Calcula o hash de um arquivo do seu computador e compara com os anexos do processo', onclick: () => conferir.click() }, 'Conferir arquivo do meu computador'),
          entrada, conferir));
      if (modoEd) atualizarVerificacao();
    }

    /** Montagem do balancete (js/fluxos-balancete.js): lê os PDFs, monta, reserva os carimbos e junta ao processo. */
    async function montarBalancete() {
      if (!est.ugs || !est.setores) { RG.toast('Aguarde os dados do processo carregarem.', 'erro'); return; }
      const a = await RG.fluxosBalancete.montar({ f: est.f, ugs: est.ugs, setores: est.setores, assunto: assunto(), timbrados: est.timbrados || [], arquivos: est.arquivos, usuario: u });
      if (a) RG.toast('Balancete montado e juntado ao processo. Confira-o em “Visualizar” e assine na seção “Assinar”, no alto da página.');
    }

    /** Resumo das assinaturas e carimbos do documento (e da versão assinada fora da plataforma). */
    function situacaoAssinaturas(a) {
      const itens = [];
      const doc = DocICP.documentoDe(a);
      if (doc) {
        const s = DocICP.situacao(est, a);
        itens.push(h('div', { class: 'help' }, `PDF de “${doc.titulo || 'comunicação'}” para a assinatura (${doc.folhas} folha${doc.folhas === 1 ? '' : 's'})`,
          s === 'antigo' ? h('span', { class: 'aviso-inline' }, doc.origem === 'despacho' ? ' · não faz parte de um trâmite' : ' · versão anterior: o documento mudou depois') : ''));
      }
      if (a.delta) {
        const i = a.icp || {};
        const cadeia = F.cadeiaIcp(est.arquivos, a.versaoDe);
        const ultima = cadeia.length && cadeia[cadeia.length - 1].id === a.id;
        itens.push(h('div', { class: 'help' }, `Versão assinada com certificado digital (ICP-Brasil) de “${nomeArq(a.versaoDe)}”`, i.assinantes ? `: ${i.assinantes}` : '',
          ultima ? ' · versão atual (com todas as assinaturas)' : ' · versão anterior (a atual tem mais assinaturas)'));
      } else if (a.versaoDe) {
        const i = a.icp || {};
        itens.push(h('div', { class: 'help' }, `Versão assinada (gov.br/ICP-Brasil) de “${nomeArq(a.versaoDe)}”`, i.assinantes ? `: ${i.assinantes}` : '', i.integra ? ' · íntegra' : ' · conferir no validar.iti.gov.br'));
      }
      if (!ehPdf(a)) return itens.length ? itens : null;
      const marcas = A.marcasDoArquivo(est.tramites, a.id).filter((m) => !m.repeticao);
      const ass = marcas.filter((m) => m.tipo === 'assinatura');
      const car = marcas.filter((m) => m.tipo === 'carimbo');
      if (ass.length) itens.push(h('div', { class: 'help ok-inline' }, '✍ Assinado por ', ass.map((m) => `${m.nome}${m.papel ? ` (${m.papel})` : ''}${(m.folhas || []).length > 1 ? `, em ${m.folhas.length} folhas` : ''}${m.icp ? ', com certificado digital ICP-Brasil' : ''}`).join('; ')));
      if (car.length) itens.push(h('div', { class: 'help' }, `▣ ${car.length} carimbo(s): `, car.map((m) => m.titulo).join(', ')));
      A.pedidos(est.tramites).filter((p) => p.arquivo === a.id && !p.concluido).forEach((p) => {
        const falta = p.itens.filter((x) => !x.feita).map((x) => x.nome);
        itens.push(h('div', { class: 'help aviso-inline' }, `⏳ Aguardando assinatura de ${falta.join(', ')}${p.ordem === 'seq' ? ' (nessa ordem)' : ''}`));
      });
      return itens.length ? h('div', { class: 'anexo-assin' }, itens) : null;
    }

    const seloDoTramite = (seq) => { const t = est.tramites.find((x) => x.seq === seq); return t ? ` · selo ${Sel.codigo(t.hash)}` : ''; };

    // --- Linha do tempo ---

    function desenharLinha() {
      const cancelados = new Set();
      est.tramites.filter((t) => t.tipo === 'cancelamento').forEach((t) => { try { JSON.parse(t.extraJSON || '[]').forEach((n) => cancelados.add(n)); } catch (e) { /* ignora */ } });
      const lista = (l) => (l || []).map((p) => (p.tipo === 'setor' ? `setor ${p.nome}` : p.nome)).join(', ');
      $linha.innerHTML = '';
      por($linha, h('h2', { class: 'card-title' }, 'Tramitação'),
        h('ol', { class: 'linha-tempo' }, est.tramites.slice().reverse().map((t) => {
          let extra = null;
          try { extra = t.extraJSON ? JSON.parse(t.extraJSON) : null; } catch (e) { extra = null; }
          const cancelado = cancelados.has(t.seq);
          return h('li', { class: 'tramite tp-' + t.tipo + (cancelado ? ' cancelado' : '') },
            h('div', { class: 'tramite-cab' }, h('strong', {}, `Trâmite ${t.seq} · ${F.rotuloTramite(est.f, t)}`, cancelado ? ' (cancelado)' : ''), h('span', { class: 'help' }, UI.dataHora(t.em || t.instante))),
            h('div', { class: 'help' }, `${t.nome}${t.cargo ? ' – ' + t.cargo : ''}`, (t.para || []).length ? ` → ${lista(t.para)}` : '', (t.copia || []).length ? ` · cópia: ${lista(t.copia)}` : ''),
            t.texto && t.tipo !== 'abertura' ? h('p', { class: 'tramite-texto' }, t.texto) : null,
            extra && extra.transmissao ? h('div', { class: 'help' }, `Recibo ${extra.transmissao.recibo}${extra.transmissao.data ? ' · ' + U.dateBR(extra.transmissao.data) : ''}${(extra.transmissao.eventos || []).length ? ' · ' + extra.transmissao.eventos.join(', ') : ''}`) : null,
            extra && extra.documento ? h('div', { class: 'help' }, `Número dado: ${(M.TIPOS_COM[extra.documento.tipo] || M.TIPOS_COM.ci).rotulo} nº ${M.numeroDoc({ docNumero: extra.documento.numero, docTexto: extra.documento.texto, docAno: extra.documento.ano, docSigla: extra.documento.sigla })}`) : null,
            extra && extra.despacho ? linhaDespacho(t) : null,
            extra && extra.assina ? h('div', { class: 'help' }, `✍ Assinou “${extra.assina.nome || nomeArq(extra.assina.arquivo)}”${extra.assina.papel ? ` como ${extra.assina.papel}` : ''}${extra.assina.icp ? ` com certificado digital ICP-Brasil${extra.assina.icp.titular ? ` (${extra.assina.icp.titular})` : ''}` : ''} · código de conferência ${A.formatarCodigo(extra.assina.codigo || '')}`,
              ' ', h('button', { type: 'button', class: 'btn small', onclick: () => abrirVisualizador(extra.assina.arquivo, 'assinaturas') }, 'Ver')) : null,
            extra && extra.carimbo ? h('div', { class: 'help' }, `▣ Carimbo ${extra.carimbo.titulo} em “${extra.carimbo.nome || nomeArq(extra.carimbo.arquivo)}”${extra.carimbo.codigo ? ` · código ${A.formatarCodigo(extra.carimbo.codigo)}` : ''}`,
              ' ', h('button', { type: 'button', class: 'btn small', onclick: () => abrirVisualizador(extra.carimbo.arquivo, 'assinaturas') }, 'Ver')) : null,
            extra && Number.isInteger(extra.remove) ? h('div', { class: 'help' }, `Retirou o carimbo do trâmite ${extra.remove}`) : null,
            extra && Array.isArray(extra.pedidos) ? h('ul', { class: 'lista-simples' }, extra.pedidos.map((p) => h('li', {}, `✍ Pediu a assinatura de ${(p.assinantes || []).map((x) => x.nome + (x.papel ? ` (${x.papel})` : '')).join(', ')} em “${p.nome || nomeArq(p.arquivo)}”${p.ordem === 'seq' ? ', nessa ordem' : ''}`))) : null,
            (t.anexos || []).length ? h('ul', { class: 'lista-simples' }, t.anexos.map((a) => h('li', {}, '📎 ', a.nome))) : null,
            h('div', { class: 'help' }, 'Selo ', mono(t.hash), t.confirmacao === 'senha' ? ' · senha confirmada' : t.tipo === 'recebimento' ? ' · registrado ao abrir, com o login da sessão' : ''));
        })));
    }

    /** Despacho de um trâmite: ver, baixar em PDF e em Word. */
    function linhaDespacho(t) {
      const dd = RG.comunicacao.dadosDespacho(t);
      if (!dd) return null;
      const tb = dd.timbradoId ? (est.timbrados || []).find((x) => x.id === dd.timbradoId) || null : null;
      const arq = DocICP.doDespacho(est, t), m = DocICP.marcaDe(est.tramites, arq);
      const ctx = { processo: F.avulsa(est.f) ? '' : F.rotuloNumero(est.f), selo: RG.comunicacao.seloDe(t), assinatura: assinaturaDe(m) };
      const ped = arq && !m ? A.pedidos(est.tramites).find((x) => x.arquivo === arq.id && !x.concluido) : null;
      const nome = `despacho-${F.nomeArquivo(est.f)}-tramite-${t.seq}`;
      const baixar = (fmt) => async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { if (fmt === 'pdf' && m) await DocICP.baixar(est, arq); else RG.download(await RG.comunicacao[fmt](dd, tb, ctx), `${nome}.${fmt}`); } catch (er) { RG.toast('Não foi possível gerar o despacho: ' + er.message, 'erro'); } finally { b.disabled = false; }
      };
      return h('div', { class: 'tramite-doc' }, h('span', {}, '📄 Despacho em papel timbrado',
        m ? h('span', { class: 'n-ok' }, ` · ✔ assinado por ${m.nome} ${m.icp ? 'com certificado digital (ICP-Brasil)' : 'com a senha'}`) : null,
        ped ? h('span', { class: 'aviso-inline' }, ` · ⏳ aguardando a assinatura de ${ped.itens.filter((i) => !i.feita).map((i) => i.nome).join(', ')}`) : null),
        h('button', { type: 'button', class: 'btn small', onclick: () => UI.dialogo({ titulo: `Despacho – trâmite ${t.seq}`, largo: true, corpo: [RG.comunicacao.prever(dd, tb, ctx)] }) }, 'Ver'),
        h('button', { type: 'button', class: 'btn small', onclick: baixar('pdf') }, 'PDF'),
        h('button', { type: 'button', class: 'btn small', onclick: baixar('docx') }, 'Word'));
    }

    // --- Assinaturas e encerramento ---

    const falha = (m) => { Object.keys(carregou).forEach((k) => { carregou[k] = true; }); est.f = null; X.erroPagina($app, m); };
    const paradas = [
      F.assinarFluxo(id, (x) => { est.f = x; carregou.f = true; atualizar(); }, falha),
      F.assinarTramites(id, (l) => { est.tramites = l; carregou.t = true; atualizar(); }, falha),
      F.assinarArquivos(id, (l) => { est.arquivos = l; carregou.a = true; atualizar(); }, falha),
      F.assinarVistas(id, (l) => { est.vistas = l; if (Object.values(carregou).every(Boolean) && est.f) desenharPartic(); }, () => {}),
      F.assinarSetores((l) => { est.setores = l; carregou.s = true; atualizar(); }, falha),
      N.assinarTodasUGs((l) => { est.ugs = l; carregou.g = true; atualizar(); }, falha),
      F.assinarAssuntos((l) => { est.assuntos = l; carregou.as = true; atualizar(); }, falha),
      // o timbrado só é usado nas comunicações: se a leitura falhar, as demais telas continuam funcionando
      RG.timbrado.assinar((l) => { est.timbrados = l; carregou.tb = true; atualizar(); if ($previa) atualizarPrevia(); }, () => { est.timbrados = []; est.tbErro = true; carregou.tb = true; atualizar(); }),
      F.assinarModelosCarimbo((l) => { est.modelos = l; if (vis && vis.aberto) vis.atualizar(); }, () => { est.modelos = []; }),
      // o carimbo de assinatura da pessoa (se a leitura falhar, as assinaturas usam o nome e o cargo)
      F.assinarCarimboPessoal(N.usuario().uid, (c) => { est.meuCarimbo = c; if (vis && vis.aberto) vis.atualizar(); if (est.f && !fechada && Object.values(carregou).every(Boolean)) secaoAss.atualizar(); }, () => { est.meuCarimbo = null; }),
      N.ehMaster() ? F.assinarHomologacao((v) => { homolog = v; if (!fechada && est.f && Object.values(carregou).every(Boolean)) { desenharAvisos(); desenharBarra(); } }) : () => {},
    ];
    const aoOcultar = () => { if (document.hidden) salvarAgora(); };
    document.addEventListener('visibilitychange', aoOcultar);

    return () => {
      fechada = true;
      if (vis && vis.aberto) vis.fechar();
      document.removeEventListener('visibilitychange', aoOcultar);
      salvarAgora();
      paradas.forEach((p) => p());
    };
  }

  RG.fluxosProcesso = { renderProcesso };
})(window.RG = window.RG || {});
