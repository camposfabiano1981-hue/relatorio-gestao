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
  const X = RG.fluxosUI;
  const { por, cat, kb, mono, EXTENSOES } = X;

  function renderProcesso($app, id) {
    const u = N.usuario();
    const est = { f: null, tramites: [], arquivos: [], vistas: [], setores: null, ugs: null, assuntos: null, timbrados: null };
    const carregou = { f: false, t: false, a: false, s: false, g: false, as: false, tb: false };
    let dados = null; // conteúdo em edição
    let tituloEd = ''; // título em edição (assuntos de layout geral)
    let salvoJSON = null; // último conteúdo gravado ou recebido do servidor
    const meus = new Set(); // conteúdos que esta tela gravou (para ignorar o eco do servidor)
    let timer = null, salvando = null, modoEd = null, jsonExibido = null, marcado = false, fechada = false;
    let homolog = false; // modo homologação (só o contador acompanha): exclusão de processo já enviado
    document.title = 'Processo – Fluxos';

    const $cab = h('div'), $aviso = h('div'), $barra = h('div', { class: 'pag-acoes acoes-fluxo barra-processo' });
    const $conteudo = h('section', { class: 'card' }), $roteiro = h('section', { class: 'card' }), $partic = h('section', { class: 'card' });
    const $anexos = h('section', { class: 'card' }), $linha = h('section', { class: 'card' });
    const $estado = h('span', { class: 'help', role: 'status' });
    $app.innerHTML = '';
    por($app, RG.acesso.topo('fluxos'), h('main', { class: 'pagina larga' },
      h('p', {}, h('a', { href: '#/fluxos' }, '← Caixas de entrada')), $cab, $aviso, $barra,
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
      if (f.status === 'rascunho' && f.seq > 0) {
        por($aviso, h('div', { class: 'notice warn' }, F.avulsa(f)
          ? `Esta comunicação voltou a ser rascunho porque o envio foi cancelado${f.docNumero ? `; ela mantém o número ${M.numeroDoc(f)}` : ''}. Revise e envie novamente.`
          : 'Este processo voltou a ser rascunho porque o envio foi cancelado. Revise e envie novamente.'));
      }
      if (f.status === 'rascunho' && f.layout === 'retencoes_reinf' && est.ugs && !F.resolverDestino({ tipo: 'ug_contador' }, f, ctxRoteiro()).length) {
        por($aviso, h('div', { class: 'notice warn' }, 'Esta UG ainda não tem contador responsável (definido em UGs): o roteiro não tem destinatário sugerido, mas você pode escolher o destinatário ao enviar.'));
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
      const ordem = ['envio', 'encaminhamento', 'resposta', 'informacao', 'pausa', 'retomada', 'arquivamento', 'desarquivamento', 'cancelamento', 'interessado', 'prazo', 'editar', 'anexar', 'descartar', 'excluir'];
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
     * o = { titulo, corpo, botao, pronto, conferir(d, form) → mensagem, extra(d, form) → opções do trâmite, semAnexos, perigo, largo }
     */
    async function acaoAssinada(tipo, o) {
      const base = est.f; // se o processo mudar enquanto o diálogo está aberto, o servidor recusa por numeração
      let selo = null;
      const r = await UI.dialogo({
        titulo: o.titulo, largo: !!o.largo,
        corpo: [].concat(o.corpo || [], blocoSenha()),
        botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: o.botao, valor: 'ok', primario: !o.perigo, perigo: o.perigo, enviar: true }],
        aoAbrir: o.aoAbrir,
        validar: async (d, form) => {
          try {
            const msg = o.conferir ? await o.conferir(d, form) : null;
            if (msg) return msg;
            // Com preparo antes do trâmite (anexos), confirma a senha primeiro para não deixar anexos soltos.
            if (o.extra) await N.confirmarSenha(d.senha);
            const extra = o.extra ? await o.extra(d, form) : {};
            // O anexo novo pode já ter chegado pelo ouvinte em tempo real (então já está em pendentes()): conta uma vez só.
            const anexos = o.semAnexos ? [] : pendentes().concat((extra.anexosNovos || []).filter((n) => !pendentes().some((p) => p.id === n.id)));
            // Recebimentos registrados enquanto o diálogo estava aberto não mudam a situação do processo: segue com a
            // versão atual (qualquer outro trâmite no meio continua sendo recusado como alteração de outra pessoa).
            if (recebendoP) { try { await recebendoP; } catch (e) { /* segue: o servidor confere */ } }
            const depois = est.tramites.filter((t) => t.seq > base.seq);
            const alvo = est.f && est.f.seq > base.seq && depois.length === est.f.seq - base.seq && depois.every((t) => t.tipo === 'recebimento') ? est.f : base;
            selo = await F.tramitar(alvo, tipo, Object.assign({ texto: d.texto, senha: d.senha, senhaConfirmada: !!o.extra, anexos, setores: est.setores }, extra));
          } catch (e) { return e.message; }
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
     * é o texto do trâmite. Devolve { el, ler(d) → dados de extra.despacho, conferir(d) → mensagem }.
     */
    function blocoDespacho(setorId) {
      const f = est.f;
      const meus = F.setoresDoUsuario(est.setores || [], u.uid);
      const s0 = meus.find((s) => s.id === setorId) || meus[0];
      const cargo0 = s0 ? ((s0.membros || []).find((m) => m.uid === u.uid) || {}).cargo || '' : '';
      const sug = RG.timbrado.sugerido(est.timbrados || [], N.ehMaster() ? [] : F.minhasUGs(est.ugs));
      const selT = h('select', { name: 'dTimbrado' }, h('option', { value: '' }, '(sem timbrado)'),
        (est.timbrados || []).filter((t) => t.ativo !== false).map((t) => h('option', { value: t.id, selected: t.id === sug || null }, `${t.padrao ? '★ ' : ''}${t.nome}${t.ugNome ? ' – ' + t.ugNome : ''}`)));
      const inp = (name, value, max, dica) => h('input', { name, value: value || '', maxlength: max, placeholder: dica || null });
      const ref = F.avulsa(f) ? { refRotulo: 'Referência', processo: F.identificacao(f) } : { refRotulo: 'Processo nº', processo: F.rotuloNumero(f) };
      const t0 = (x) => String(x == null ? '' : x).trim();
      const ler = (d) => ({
        assunto: t0(d.dAssunto), interessado: t0(d.dInteressado), local: t0(d.dLocal),
        assNome: t0(d.dAssNome), assCargo: t0(d.dAssCargo), assComplemento: t0(d.dAssComp), timbradoId: d.dTimbrado || '',
        refRotulo: ref.refRotulo, processo: ref.processo,
      });
      const $prev = h('div', { class: 'previa-doc', hidden: true });
      const prever = (e) => {
        const form = e.currentTarget.closest('form');
        if (!form) return;
        const d = Object.fromEntries(new FormData(form));
        const x = ler(d);
        const dados = RG.comunicacao.dadosDespacho({ extraJSON: JSON.stringify({ despacho: x }), texto: d.texto || '', instante: new Date() });
        const tb = x.timbradoId ? (est.timbrados || []).find((t) => t.id === x.timbradoId) || null : null;
        $prev.innerHTML = '';
        $prev.hidden = false;
        por($prev, RG.comunicacao.prever(dados, tb, { processo: F.avulsa(f) ? '' : F.rotuloNumero(f) }));
      };
      const el = h('div', { class: 'bloco-despacho' },
        h('div', { class: 'notice info' }, 'O despacho sai em papel timbrado com o texto escrito abaixo, entra no selo deste trâmite e no PDF do processo, e pode ser baixado na Tramitação.'),
        h('div', { class: 'grid' },
          campo('Assunto do despacho', inp('dAssunto', f.titulo, 200), 'wide'),
          campo('Interessado (opcional)', inp('dInteressado', f.ugNome || '', 200), 'cel'),
          campo('Local', inp('dLocal', RG.storage.getPref('despacho-local', 'Corumbá/MS'), 80), 'cel')),
        h('div', { class: 'grid' },
          campo('Assina (nome)', inp('dAssNome', u.nome, 120), 'cel'), campo('Cargo', inp('dAssCargo', cargo0, 120), 'cel'),
          campo('Portaria, CRC ou matrícula (opcional)', inp('dAssComp', '', 120), 'cel'),
          campo('Papel timbrado', selT, 'cel')));
      const botaoPrev = h('button', { type: 'button', class: 'btn small', onclick: prever }, 'Pré-visualizar o despacho');
      const conferir = (d) => {
        const x = ler(d);
        if (!x.assNome || !x.assCargo) return 'Informe o nome e o cargo de quem assina o despacho.';
        if (String(d.texto || '').trim().length < 10) return 'Escreva o texto do despacho.';
        if (x.local) RG.storage.setPref('despacho-local', x.local);
        if (x.timbradoId) RG.storage.setPref('timbrado-escolhido', x.timbradoId);
        return null;
      };
      return { el, rodape: [botaoPrev, $prev], ler, conferir };
    }

    const textoDespacho = () => campoTexto('Texto do despacho', { obrigatorio: true, min: 10, dica: 'Ex.: Ao Setor de Contabilidade, para os registros cabíveis.' });

    // Enviar / Encaminhar / Responder: escolha de destinatários, cópia, prazo e etapa do roteiro.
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
      const desp = o.despacho ? blocoDespacho(padraoSetor) : null;
      const resp = tipo === 'resposta';
      let sug = resp ? null : F.sugerirProximo(a, f, ctx, false);
      const pre = resp ? F.destinosDaResposta(f, est.tramites, u.uid, !!o.todos) : (sug && !sug.sem ? sug.destinos : []);
      const sdest = X.seletorDestinos(opcoes, pre, { rotulo: 'Destinatários', max: 30, vazio: 'Escolha para quem enviar.' });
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
          inNum.value = sg.texto;
          $numInfo.textContent = (sg.ultimo ? `O último número do setor ${s.nome} em ${anoDoc} foi ${sg.ultimoTexto || sg.ultimo}; sugerimos o seguinte. ` : `É ${td.id === 'ci' ? 'a primeira CI' : 'o primeiro ofício'} do setor ${s.nome} em ${anoDoc} no sistema. `)
            + 'Escreva o número como o seu setor numera (pode ser outro, maior ou menor, e em outro formato). O sistema só não deixa repetir um número já usado pelo setor no ano, e o número não muda depois do envio.';
        } catch (e) {
          $numInfo.textContent = 'Não foi possível consultar o último número do setor. Escreva o número da comunicação.';
        }
        mostrarOrdem();
      }
      selSetor.addEventListener('change', mostrarNumero);

      function descreverSugestao() {
        if (!sug) { $sug.hidden = true; return; }
        $sug.hidden = false;
        $sug.innerHTML = '';
        if (sug.sem) { por($sug, 'O roteiro deste assunto não tem mais etapas: escolha livremente os destinatários.'); return; }
        por($sug, h('strong', {}, `Roteiro, etapa ${sug.idx + 1} de ${(a.roteiro || []).length}: `), sug.descricao || 'sem descrição', '. ',
          sug.destinos.length ? `Destinatário sugerido: ${sug.destinos.map((d) => d.nome).join(', ')}.` : 'Sem destinatário sugerido: escolha quem receberá.',
          sug.arquivar ? ' Ao concluir, arquive o processo (Arquivar e finalizar).' : '', h('span', { class: 'help' }, ' A sugestão não obriga: você pode escolher qualquer pessoa ou setor.'));
      }
      pular.addEventListener('change', () => {
        sug = F.sugerirProximo(a, f, ctx, pular.checked);
        if (!sug.sem) { sdest.definir(sug.destinos); prazo.value = sug.prazo || ''; }
        descreverSugestao();
      });

      const titulos = { envio: F.avulsa(f) ? 'Enviar a comunicação' : 'Enviar o processo', encaminhamento: o.despacho ? 'Despachar e encaminhar' : 'Encaminhar o processo', resposta: o.despacho ? 'Despachar e devolver ao remetente' : o.todos ? 'Responder a todos' : 'Responder' };
      const dadosParaSelar = f.criadoPor === u.uid && !resp && tipo !== 'envio' && f.dadosJSON !== ultimoSelado() ? f.dadosJSON : null;
      await acaoAssinada(tipo, {
        titulo: titulos[tipo], botao: tipo === 'envio' ? 'Assinar e enviar' : resp ? 'Assinar e responder' : 'Assinar e encaminhar', largo: true,
        pronto: tipo === 'envio' ? (F.avulsa(f) ? 'Comunicação enviada' : 'Processo enviado') : resp ? 'Resposta registrada' : 'Processo encaminhado',
        corpo: [
          $num,
          $sug,
          h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Para'), sdest.el),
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
          campoArquivo('anexoNovo')],
        aoAbrir: () => { descreverSugestao(); mostrarNumero(); },
        conferir: async (d) => {
          if (!sdest.valor().length) return 'Escolha pelo menos um destinatário.';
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
        extra: async (d, form) => {
          const novos = await anexoDoDialogo(form, 'anexoNovo');
          const nova = resp ? Math.max(0, (f.etapa || 0) - 1) : sug && !sug.sem ? sug.novaEtapa : (f.etapa || 0) + 1 + (pular.checked ? 1 : 0);
          return {
            para: sdest.valor(), copia: scopia.valor(), prazo: d.prazo || null, etapa: nova, deSetor: d.setor || '',
            dadosJSON: dadosParaSelar, anexosNovos: novos, extra: desp ? { despacho: desp.ler(d) } : null,
            numeroTexto: numerar ? M.limparNumeroDoc(d.numeroTexto) : null,
          };
        },
      });
    }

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
      const desp = o.despacho ? blocoDespacho(setorDoProcesso()) : null;
      await acaoAssinada('informacao', {
        titulo: desp ? 'Juntar despacho ao processo' : 'Adicionar informação', botao: 'Assinar e registrar', pronto: desp ? 'Despacho juntado ao processo' : 'Informação registrada', largo: !!desp,
        corpo: [desp ? desp.el : null, desp ? textoDespacho() : campoTexto('Informação', { obrigatorio: true, min: 1 }), desp ? desp.rodape : null,
          aceita ? campoArquivo('anexoNovo') : null, aceita ? listaPendentes() : null],
        conferir: desp ? (d) => desp.conferir(d) : null,
        extra: async (d, form) => ({ anexosNovos: aceita ? await anexoDoDialogo(form, 'anexoNovo') : [], extra: desp ? { despacho: desp.ler(d) } : null }),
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
      const desp = o.despacho ? blocoDespacho(setorDoProcesso()) : null;
      return acaoAssinada('arquivamento', {
        titulo: desp ? 'Despachar e arquivar' : 'Arquivar e finalizar', botao: 'Assinar e arquivar', pronto: 'Processo arquivado', perigo: true, largo: !!desp,
        corpo: [h('p', {}, 'O processo é encerrado para todos e vai para a pasta Arquivados. Só quem estava com ele (ou quem o arquivou) pode desarquivá-lo.'),
          semTransm ? h('div', { class: 'notice warn' }, 'Nenhuma transmissão da EFD-Reinf foi registrada neste processo (menu ⋮ Mais › Registrar transmissão). Arquive somente se isso não se aplica.') : null,
          desp ? desp.el : null,
          listaPendentes(), desp ? textoDespacho() : campoTexto('Motivo do arquivamento', { obrigatorio: true, min: 1, dica: 'Ex.: Concluído; EFD-Reinf transmitida.' }),
          desp ? h('p', { class: 'help' }, 'O início do texto do despacho também aparece como motivo do arquivamento.') : null, desp ? desp.rodape : null],
        conferir: desp ? (d) => desp.conferir(d) : null,
        extra: desp ? async (d) => ({ extra: { despacho: desp.ler(d) } }) : null,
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

    let $verif = null, $previa = null, timerPrevia = null;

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
    /** Contexto do documento: na comunicação avulsa, o número é o do envio (ou "___/AAAA" antes dele), sem processo. */
    const ctxDoc = () => (F.avulsa(est.f)
      ? { processo: '', numero: M.numeroDoc(est.f) || `___/${new Date().getFullYear()}`, selo: seloDoc() }
      : { processo: F.rotuloNumero(est.f), selo: seloDoc() });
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
        const blob = await RG.comunicacao[fmt](d, timbradoDe(d), ctxDoc());
        const nome = F.avulsa(est.f) ? RG.comunicacao.nomeBase(d, { numero: M.numeroDoc(est.f) || 'rascunho' }) : RG.comunicacao.nomeBase(d, { processo: String(F.rotuloNumero(est.f)).replace('/', '-') });
        RG.download(blob, `${nome}.${fmt}`);
        RG.toast(fmt === 'pdf' ? 'PDF do documento gerado.' : 'Documento do Word gerado.');
      } catch (e) { RG.toast('Não foi possível gerar o documento: ' + e.message, 'erro'); } finally { botao.disabled = false; }
    }

    function atualizarVerificacao() {
      if ($previa) atualizarPrevia();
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
      $verif = null; $previa = null;
      const ed = av().editar === null;
      const d = ed ? dados : JSON.parse(est.f.dadosJSON);
      const titulos = { retencoes_reinf: 'Comunicação interna (CI)', comunicacao: 'Comunicação em papel timbrado' };
      por($conteudo, h('h2', { class: 'card-title' }, titulos[est.f.layout] || 'Conteúdo do processo'));
      if (est.f.layout === 'retencoes_reinf') (ed ? formReinf(d) : visaoReinf(d));
      else if (est.f.layout === 'comunicacao') (ed ? formComunicacao(d) : visaoComunicacao(d));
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

    // --- Comunicação (CI, ofício e despacho) ---

    let dlSeq = 0;
    const listaSugestoes = (opcoes) => { const id = `sug-${id0()}-${++dlSeq}`; return { id, el: h('datalist', { id }, opcoes.map((o) => h('option', { value: o }))) }; };
    const id0 = () => String(est.f.id).replace(/\W/g, '');

    function barraDocumento() {
      const pdf = h('button', { type: 'button', class: 'btn small', onclick: (e) => baixarDocumento('pdf', e.currentTarget) }, 'Baixar PDF');
      const word = h('button', { type: 'button', class: 'btn small', onclick: (e) => baixarDocumento('docx', e.currentTarget) }, 'Baixar Word (.docx)');
      return h('div', { class: 'pag-acoes' }, pdf, word);
    }

    function formComunicacao(d) {
      const tipo = M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci;
      const sug = M.SUGESTOES_COM;
      const dlFecho = listaSugestoes(sug.fecho), dlVoc = listaSugestoes(sug.vocativo), dlTrat = listaSugestoes(sug.tratamento);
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
      const T = (rotulo, chave, o) => campo(rotulo, liga(h('input', { value: d[chave] || '', maxlength: (o && o.max) || 200, placeholder: (o && o.dica) || null, list: (o && o.lista) || null }), d, chave), (o && o.cls) || 'cel');
      const numeroAuto = () => campo('Número', h('input', { value: M.numeroDoc(est.f) ? `${tipo.rotulo} nº ${M.numeroDoc(est.f)}` : 'Definido no envio: você escreve o número como o setor numera (o sistema sugere o seguinte ao último)', readonly: true, class: 'valor-fixo', 'aria-readonly': 'true' }), 'wide');
      por($conteudo,
        h('div', { class: 'doc-barra' }, h('p', { class: 'help' }, 'Redija o documento; o papel timbrado é aplicado ao gerar o PDF e o Word.'), barraDocumento()),
        dlFecho.el, dlVoc.el, dlTrat.el,
        h('div', { class: 'grid' },
          campo('Tipo', selTipo, 'wide'),
          avulsa ? numeroAuto() : T(rotNumero, 'numero', { max: 40, cls: 'wide' }),
          campo('Data do documento', liga(h('input', { type: 'date', value: d.data || '' }), d, 'data'), 'cel'),
          tipo.id !== 'ci' ? T('Local', 'local', { max: 80, dica: 'Corumbá/MS' }) : null),
        tipo.id === 'ci' ? h('div', { class: 'grid' }, T('De (quem emite)', 'de', { cls: 'wide', dica: 'Ex.: Setor de Contabilidade – Nome' }), T('Para (destinatário)', 'para', { cls: 'wide', dica: 'Ex.: Gerência de Administração e Finanças – Nome' })) : null,
        tipo.id === 'oficio' ? h('div', { class: 'grid' },
          T('Tratamento', 'tratamento', { lista: dlTrat.id, dica: 'Ex.: A Sua Excelência o Senhor' }), T('Nome do destinatário', 'destNome'),
          T('Cargo', 'destCargo'), T('Órgão', 'destOrgao'), T('Endereço (opcional)', 'destEndereco', { cls: 'wide' }),
          T('Vocativo', 'vocativo', { lista: dlVoc.id, dica: 'Ex.: Senhor Secretário,' }), T('Referência (opcional)', 'referencia', { dica: 'Ex.: Ofício nº 10/2026 da origem' })) : null,
        tipo.id === 'despacho' ? h('div', { class: 'grid' }, T('Processo nº a que se refere', 'processo', { dica: 'Ex.: 2026-12 ou o nº do processo administrativo' }), T('Interessado (opcional)', 'interessado')) : null,
        T('Assunto', 'assunto', { cls: 'full' }),
        campo('Texto (separe os parágrafos com uma linha em branco)', liga(h('textarea', { rows: 10, value: d.texto || '', maxlength: 20000, placeholder: tipo.id === 'despacho' ? 'Ex.: Encaminhe-se ao Setor de Contabilidade para os registros cabíveis.' : 'Parágrafo de abertura: finalidade. Desenvolvimento: informações e fundamentos. Encerramento: providências esperadas.' }), d, 'texto')),
        T('Fecho', 'fecho', { cls: 'full', lista: dlFecho.id, max: 80, dica: 'Atenciosamente, (mesma hierarquia ou inferior) · Respeitosamente, (autoridade superior)' }),
        h('div', { class: 'lbl' }, 'Assinatura'),
        h('div', { class: 'grid' }, T('Nome', 'assNome'), T('Cargo', 'assCargo'), T('Portaria, CRC ou matrícula (opcional)', 'assComplemento', { cls: 'wide' })),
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
        ($previa = h('div', { class: 'previa-doc' })));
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
        try { RG.toast('Lendo e calculando o hash do arquivo…'); await F.anexar(est.f.id, file); RG.toast('Arquivo anexado. Ele será selado quando você assinar o próximo trâmite.'); } catch (e) { RG.toast(e.message, 'erro'); }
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
        h('p', { class: 'card-desc' }, 'Até 3 MB por arquivo. O SHA-256 de cada arquivo entra no selo do trâmite em que ele é enviado.'),
        est.arquivos.length ? h('ul', { class: 'lista-anexos' }, est.arquivos.map((a) => h('li', {},
          h('div', { class: 'anexo-nome' }, h('strong', {}, a.arquivo), h('div', { class: 'help' }, cat(kb(a.tamanho), `por ${a.nome}`, UI.relativo(a.em)), ' · SHA-256 ', mono(a.sha256))),
          h('span', { class: 'selo ' + (a.tramite != null ? 'sit-ok' : 'sit-alerta') }, a.tramite != null ? `Selado no trâmite ${a.tramite}${seloDoTramite(a.tramite)}` : 'Aguardando selo'),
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
          pode ? h('button', { type: 'button', class: 'btn', onclick: () => entrada.click() }, 'Adicionar arquivo') : null,
          h('button', { type: 'button', class: 'btn', title: 'Calcula o hash de um arquivo do seu computador e compara com os anexos do processo', onclick: () => conferir.click() }, 'Conferir arquivo do meu computador'),
          entrada, conferir));
      if (modoEd) atualizarVerificacao();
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
            (t.anexos || []).length ? h('ul', { class: 'lista-simples' }, t.anexos.map((a) => h('li', {}, '📎 ', a.nome))) : null,
            h('div', { class: 'help' }, 'Selo ', mono(t.hash), t.confirmacao === 'senha' ? ' · senha confirmada' : t.tipo === 'recebimento' ? ' · registrado ao abrir, com o login da sessão' : ''));
        })));
    }

    /** Despacho de um trâmite: ver, baixar em PDF e em Word. */
    function linhaDespacho(t) {
      const dd = RG.comunicacao.dadosDespacho(t);
      if (!dd) return null;
      const tb = dd.timbradoId ? (est.timbrados || []).find((x) => x.id === dd.timbradoId) || null : null;
      const ctx = { processo: F.avulsa(est.f) ? '' : F.rotuloNumero(est.f), selo: RG.comunicacao.seloDe(t) };
      const nome = `despacho-${F.nomeArquivo(est.f)}-tramite-${t.seq}`;
      const baixar = (fmt) => async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { RG.download(await RG.comunicacao[fmt](dd, tb, ctx), `${nome}.${fmt}`); } catch (er) { RG.toast('Não foi possível gerar o despacho: ' + er.message, 'erro'); } finally { b.disabled = false; }
      };
      return h('div', { class: 'tramite-doc' }, h('span', {}, '📄 Despacho em papel timbrado'),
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
      N.ehMaster() ? F.assinarHomologacao((v) => { homolog = v; if (!fechada && est.f && Object.values(carregou).every(Boolean)) { desenharAvisos(); desenharBarra(); } }) : () => {},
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

  RG.fluxosProcesso = { renderProcesso };
})(window.RG = window.RG || {});
