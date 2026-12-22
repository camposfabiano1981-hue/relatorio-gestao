/*
 * Telas da montagem do balancete mensal (modo online, Fluxos):
 *   - RG.fluxosBalancete.montar(o): diálogo "Montar o balancete" na página do processo (layout balancete). A pessoa
 *     escolhe (ou arrasta) os PDFs, com qualquer nome; a tabela mostra o documento reconhecido pelo conteúdo e a conta
 *     bancária, que podem ser corrigidos à mão; os avisos dizem o que falta ou sobra; "Ver prévia" abre o PDF montado
 *     com os lugares dos carimbos tracejados; "Montar e juntar ao processo" anexa o PDF (até 10 MB) com as reservas.
 *     O ordenador de despesa assina na plataforma (lugar reservado) ou à mão (o carimbo dele sai impresso nas folhas).
 *   - RG.fluxosBalancete.editorModelo(a): o modelo da montagem no editor do assunto (página Assuntos), para o layout
 *     balancete: documentos na ordem, textos que os reconhecem, por conta, junto do anterior, carimbo e obrigatório.
 * O motor (leitura, ordem, capa, junção e espaço dos carimbos) fica em js/balancete-montagem.js.
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const UI = RG.ui;
  const F = RG.fluxos;
  const A = RG.assinaturas;
  const B = RG.balancete;
  const X = RG.fluxosUI;
  const { por, kb } = X;

  /**
   * Quem assina o balancete (da esquerda para a direita): o ordenador de despesa e o contador da UG. O ordenador que
   * assina à mão (mao) não precisa de login; ordenador: true o identifica.
   */
  async function assinantesDaUG(f, ctx) {
    const ug = (ctx.ugs || []).find((g) => g.id === f.ugId) || null;
    if (!ug) return [];
    const dir = F.montarDiretorio(ctx.setores, ctx.ugs);
    const l = [];
    const nomeOrd = String(ug.ordenadorNome || '').trim() || (dir.get(ug.ordenadorUid) || {}).nome || '';
    if (ug.ordenadorUid || nomeOrd) {
      l.push({ uid: ug.ordenadorUid || '', nome: nomeOrd, papel: 'Ordenador de despesa', cargo: ug.ordenadorCargo || '', ordenador: true, mao: B.ordenadorAMao(ug) });
    }
    if (ug.contadorUid && ug.contadorUid !== ug.ordenadorUid) l.push({ uid: ug.contadorUid, nome: ug.contadorNome || (dir.get(ug.contadorUid) || {}).nome || '', papel: 'Contador responsável', cargo: (dir.get(ug.contadorUid) || {}).cargo || '' });
    for (const a of l) {
      a.gravado = a.uid ? await F.lerCarimboPessoal(a.uid) : F.carimboDoOrdenador(ug);
      a.carimbo = a.gravado || A.carimboPadrao(a.nome, a.cargo);
    }
    return l;
  }

  const nomeArquivo = (f, ug) => {
    const m = /^(\d{4})-(\d{2})$/.exec(f.competencia || '');
    const sigla = String((ug && (ug.sigla || ug.nome)) || f.ugSigla || f.ugNome || 'UG').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return `balancete-${m ? `${m[2]}-${m[1]}` : 'mensal'}-${sigla || 'UG'}.pdf`.toLowerCase();
  };

  function abrirBlob(bytes, nome) {
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    if (!window.open(url, '_blank')) { RG.download(blob, nome); RG.toast('O navegador bloqueou a nova aba: a prévia foi baixada.'); }
    setTimeout(() => URL.revokeObjectURL(url), 180000);
  }

  /**
   * Diálogo da montagem. o = { f, ugs, setores, assunto, timbrados, arquivos (do processo), usuario }.
   * Resolve com o anexo criado, ou null.
   */
  async function montar(o) {
    const modelo = B.normalizarModelo(o.assunto && o.assunto.montagem);
    const ug = (o.ugs || []).find((g) => g.id === o.f.ugId) || null;
    const itens = [];
    let assinantes = [];
    let versao = 0, gerado = null, ocupado = false;
    let folhasCapa = 1; // a última capa gerada (com muitos documentos e contas, o índice e o quadro podem ocupar 2 folhas)
    const mudou = () => { versao++; gerado = null; };

    const $prog = h('p', { class: 'help bal-prog', 'aria-live': 'polite' });
    const $tabela = h('div', { class: 'bal-tabela' });
    const $avisos = h('div', { class: 'bal-avisos' });
    const $contas = h('div', { class: 'bal-contas-caixa' });
    const $assin = h('div', { class: 'bal-assin' }, h('p', { class: 'help' }, 'Lendo quem assina…'));
    const ent = h('input', { type: 'file', accept: '.pdf,application/pdf', multiple: true, hidden: true, 'aria-label': 'PDFs do balancete' });
    const $zona = h('div', { class: 'bal-zona', tabindex: '0' },
      h('p', {}, h('strong', {}, 'Arraste para cá os PDFs do balancete'), ' (relatórios do SCPI, extratos do banco e outros documentos) ou'),
      h('button', { type: 'button', class: 'btn', onclick: () => ent.click() }, 'Escolher os PDFs…'), ent);
    const ativos = (o.timbrados || []).filter((t) => t.ativo !== false);
    const sug = (ativos.find((t) => o.f.ugId && t.ugId === o.f.ugId) || ativos.find((t) => t.padrao) || {}).id || '';
    const selTimb = h('select', { name: 'timbrado', 'aria-label': 'Papel timbrado da capa', onchange: mudou },
      h('option', { value: '' }, '(sem timbrado)'),
      ativos.map((t) => h('option', { value: t.id, selected: t.id === sug || null }, `${t.padrao ? '★ ' : ''}${t.nome}${t.ugNome ? ' – ' + t.ugNome : ''}`)));

    async function acrescentar(lista) {
      const pdfs = Array.from(lista || []);
      if (!pdfs.length || ocupado) return;
      if (itens.length + pdfs.length > B.MAX_ARQUIVOS) { RG.toast(`No máximo ${B.MAX_ARQUIVOS} arquivos por balancete.`, 'erro'); return; }
      ocupado = true; mudou();
      try {
        for (let i = 0; i < pdfs.length; i++) {
          $prog.textContent = `Lendo ${i + 1} de ${pdfs.length}: ${pdfs[i].name}…`;
          try { itens.push(await B.lerArquivo(pdfs[i])); } catch (e) { itens.push({ id: 'x' + Date.now() + i, nome: pdfs[i].name, tamanho: pdfs[i].size, erro: e.message || 'não foi possível ler', incluir: false, folhas: [], textos: [] }); }
        }
        B.reconhecerTodos(itens, modelo);
        B.marcarRepetidos(itens);
      } finally { ocupado = false; $prog.textContent = ''; }
      desenhar();
    }
    ent.addEventListener('change', () => { const l = Array.from(ent.files || []); ent.value = ''; acrescentar(l); });
    ['dragenter', 'dragover'].forEach((ev) => $zona.addEventListener(ev, (e) => { e.preventDefault(); $zona.classList.add('sobre'); }));
    ['dragleave', 'drop'].forEach((ev) => $zona.addEventListener(ev, (e) => { e.preventDefault(); $zona.classList.remove('sobre'); }));
    $zona.addEventListener('drop', (e) => acrescentar(Array.from((e.dataTransfer && e.dataTransfer.files) || []).filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf')));

    const opcoesTipo = (it) => [h('option', { value: B.OUTROS.id, selected: it.tipo === B.OUTROS.id || null }, `${B.OUTROS.nome} (sem carimbo)`)]
      .concat(modelo.documentos.map((d) => h('option', { value: d.id, selected: it.tipo === d.id || null }, d.nome)));

    function desenhar() {
      const ordem = B.organizar(itens, modelo);
      const fora = itens.filter((it) => !ordem.includes(it));
      $tabela.innerHTML = '';
      if (!itens.length) { por($tabela, h('p', { class: 'help' }, 'Nenhum PDF escolhido ainda.')); desenharAvisos(); return; }
      let fl = folhasCapa + 1;
      const linha = (it, n) => {
        const d = B.docDoModelo(modelo, it.tipo);
        const nFl = it.folhas.length;
        const folhas = n ? (nFl > 1 ? `${fl} a ${fl + nFl - 1}` : String(fl)) : String(nFl || '–');
        if (n) fl += nFl;
        const sel = h('select', { 'aria-label': `Documento: ${it.nome}`, disabled: it.erro ? true : null, onchange: (e) => { it.tipo = e.target.value; it.tipoManual = true; mudou(); desenhar(); } }, opcoesTipo(it));
        const conta = d.porConta ? h('input', {
          class: 'bal-conta', value: it.conta || '', placeholder: '00000-0', maxlength: 20, 'aria-label': `Conta de ${it.nome}`,
          onchange: (e) => { it.conta = B.normalizarConta(e.target.value) || e.target.value.trim(); it.contaManual = true; mudou(); desenhar(); },
          onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }, // Enter não envia o diálogo
        }) : h('span', { class: 'help' }, '–');
        const incl = h('input', { type: 'checkbox', checked: it.incluir || null, disabled: it.erro ? true : null, 'aria-label': `Incluir ${it.nome}`, onchange: (e) => { it.incluir = e.target.checked; it.incluirManual = true; mudou(); desenhar(); } });
        const situacao = it.erro ? `não entra: ${it.erro}` : it.identico ? 'arquivo idêntico a outro' : it.repetido ? 'repetido (mesmo texto de outro)' : !it.incluir ? 'deixado de fora' : '';
        return h('tr', { class: n ? '' : 'bal-fora' },
          h('td', { class: 'num' }, n ? String(n) : '–'),
          h('td', {}, h('div', { class: 'bal-arq' }, it.nome), h('div', { class: 'help' }, kb(it.tamanho || 0), situacao ? ` · ${situacao}` : '', !it.erro && it.tipoAuto === B.OUTROS.id && !it.tipoManual ? ' · não reconhecido' : '', it.tipoManual ? ' · escolhido à mão' : '')),
          h('td', {}, sel), h('td', {}, conta), h('td', { class: 'num' }, folhas),
          h('td', { class: 'num' }, n && assinantes.length && d.carimbo !== 'nenhum' ? (d.carimbo === 'todas' ? 'Todas' : 'Última') : '–'),
          h('td', { class: 'num' }, incl),
          h('td', {}, h('button', { type: 'button', class: 'btn small', 'aria-label': `Tirar ${it.nome} da lista`, title: 'Tirar da lista', onclick: () => { itens.splice(itens.indexOf(it), 1); B.marcarRepetidos(itens); mudou(); desenhar(); } }, '✕')));
      };
      por($tabela, h('table', { class: 'tabela bal' },
        h('thead', {}, h('tr', {}, ['Nº', 'Arquivo', 'Documento', 'Conta', 'Folhas', 'Carimbo', 'Incluir', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, ordem.map((it, i) => linha(it, i + 1)), fora.map((it) => linha(it, 0)))),
      h('p', { class: 'help' }, `${ordem.length} documento(s) no balancete, ${ordem.reduce((n, it) => n + it.folhas.length, 0)} folha(s) além da capa. A ordem segue o modelo do assunto; para mudar um documento de lugar, escolha outro tipo para ele.`));
      desenharContas();
      desenharAvisos();
    }

    /** Correspondência de cada conta: folha de conciliação × extrato contábil (SCPI) × extratos do banco, com os saldos. */
    function desenharContas() {
      $contas.innerHTML = '';
      const contas = B.correspondencia(itens, modelo);
      if (!contas.length) return;
      const R = (v) => (v == null ? 'não lido' : `R$ ${B.moeda(v)}`);
      const arqs = (rot, l) => h('div', { class: l.length ? '' : 'n-erro' }, h('span', { class: 'help' }, `${rot}: `), l.length ? l.map((it) => it.nome).join(', ') : 'falta');
      const comp = (a, b, ok) => h('span', {}, R(a), ok == null ? ' · ' : ok ? ' = ' : ' ≠ ', R(b));
      por($contas, h('h3', { class: 'bal-sub' }, 'Correspondência das contas bancárias'),
        h('p', { class: 'help' }, 'Para cada conta, a folha de conciliação, o extrato contábil (extrato bancário do período, do SCPI) e os extratos do banco, com os saldos lidos nos documentos. A capa do balancete traz este quadro com as folhas de cada conta.'),
        h('table', { class: 'tabela bal bal-contas' },
          h('thead', {}, h('tr', {}, ['Conta', 'Documentos', 'Saldo contábil (conciliação · SCPI)', 'Saldo no banco (conciliação · extratos do banco)', 'Situação'].map((t) => h('th', {}, t)))),
          h('tbody', {}, contas.map((c) => {
            const sit = B.situacaoConta(c);
            const partes = [c.docs.cc.length ? `conta corrente ${R(c.cc)}` : '', c.docs.inv.length ? `investimentos ${R(c.inv)}` : ''].filter(Boolean);
            return h('tr', { 'data-conta': c.conta },
              h('td', { class: 'num' }, h('strong', {}, c.conta)),
              h('td', {}, arqs('Conciliação', c.docs.conc), arqs('Extrato contábil', c.docs.scpi), arqs('Banco', c.docs.cc.concat(c.docs.inv))),
              h('td', {}, comp(c.conc && c.conc.contabil, c.contabil, c.confereContabil)),
              h('td', {}, comp(c.conc && c.conc.banco, c.banco, c.confereBanco), partes.length > 1 ? h('div', { class: 'help' }, partes.join(' + ')) : null),
              h('td', { class: 'bal-sit ' + (sit.ok === false ? 'nao' : sit.ok ? 'ok' : '') }, sit.ok === false ? '⚠ ' : sit.ok ? '✔ ' : '', sit.texto));
          }))));
    }

    function desenharAvisos(extras) {
      $avisos.innerHTML = '';
      if (!itens.length) return;
      const av = B.conferir(itens, modelo, { competencia: o.f.competencia, assinantes }).concat(extras || []);
      const ordem = { erro: 0, alerta: 1, info: 2 };
      av.sort((a, b) => ordem[a.nivel] - ordem[b.nivel]);
      if (!av.length) { por($avisos, h('div', { class: 'notice info' }, '✔ Todos os documentos do modelo foram encontrados.')); return; }
      por($avisos, h('div', { class: 'notice ' + (av.some((x) => x.nivel !== 'info') ? 'warn' : 'info') },
        h('strong', {}, 'Conferência'), h('ul', { class: 'lista-simples' }, av.map((x) => h('li', { class: x.nivel === 'erro' ? 'n-erro' : '' }, (x.nivel === 'info' ? 'ℹ ' : '⚠ ') + x.texto)))));
    }

    function desenharAssinantes() {
      $assin.innerHTML = '';
      if (!assinantes.length) { por($assin, h('div', { class: 'notice warn' }, 'A UG não tem ordenador de despesa nem contador definidos (UGs › Editar): o balancete será montado sem os carimbos.')); return; }
      const ord = assinantes.find((a) => a.ordenador);
      if (ord) {
        const sel = h('select', { name: 'ordenadorAssina', onchange: (e) => { ord.mao = e.target.value === 'mao'; mudou(); desenharAssinantes(); desenharAvisos(); } },
          h('option', { value: 'plataforma', disabled: !ord.uid || null, selected: !ord.mao || null }, `Na plataforma, com a senha ou o certificado digital${ord.uid ? '' : ' (precisa de login)'}`),
          h('option', { value: 'mao', selected: ord.mao || null }, 'À mão, no documento impresso (o balancete já sai com o carimbo)'));
        por($assin, h('div', { class: 'grid' }, h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, `Como o ordenador de despesa (${ord.nome}) assina`), sel,
          h('span', { class: 'help' }, ord.mao
            ? `O carimbo dele é impresso nas folhas, com o espaço para a assinatura à mão. ${assinantes.some((a) => !a.mao) ? 'O contador assina na plataforma e depois baixa o PDF para imprimir.' : ''}${ord.uid ? '' : ' Este ordenador não tem login: para assinar na plataforma, vincule o login em UGs › Editar.'}`
            : 'O lugar do carimbo fica reservado, e o carimbo entra quando ele assinar. O padrão de cada UG é definido em UGs › Editar.'))));
      } else por($assin, h('div', { class: 'notice warn' }, 'A UG não tem ordenador de despesa definido (UGs › Editar): só o carimbo do contador irá nas folhas.'));
      por($assin, h('p', { class: 'help' }, 'Carimbos na última folha de cada relatório, da esquerda para a direita (o QR code leva à página de conferência da assinatura):'),
        h('div', { class: 'bal-carimbos' }, assinantes.map((a) => {
          const c = a.mao ? a.carimbo : A.comQr(a.carimbo);
          const info = a.mao ? { mao: true } : {};
          const t = A.tamCarimboPessoal(c, info);
          return h('figure', { class: a.mao ? 'mao' : '' }, A.carimboSVG(c, info, t.w * 1.1, t.h * 1.1),
            h('figcaption', { class: 'help' }, `${a.papel}: ${a.nome}${a.mao ? ' (assina à mão)' : ''}`,
              a.ordenador && a.mao && RG.nuvem.ehMaster() ? h('div', {}, h('button', { type: 'button', class: 'btn small', onclick: () => editarCarimbo(a) }, 'Editar o carimbo')) : null));
        })));
    }

    /** Carimbo do ordenador que assina à mão: com login, o carimbo pessoal dele; sem login, o que fica na UG. */
    async function editarCarimbo(a) {
      const c = await RG.carimboPessoal.editar({
        uid: a.uid, nome: a.nome, cargo: a.cargo, atual: a.gravado, mao: true, salvar: a.uid ? null : (x) => F.salvarCarimboOrdenador(ug, x),
      });
      if (!c) return;
      a.gravado = c; a.carimbo = c;
      mudou(); desenharAssinantes();
      RG.toast(`Carimbo de ${a.nome} salvo.`);
    }

    async function gerar() {
      if (gerado && gerado.versao === versao) return gerado.res;
      if (!itens.some((it) => it.incluir && !it.erro)) throw new Error('Escolha os PDFs do balancete.');
      const v = versao;
      const timbrado = selTimb.value ? ativos.find((t) => t.id === selTimb.value) || null : null;
      const res = await B.montar(itens, modelo, {
        competencia: o.f.competencia, ugNome: (ug && ug.nome) || o.f.ugNome || '', cnpj: (ug && ug.cnpj) || '',
        processo: F.identificacao(o.f), timbrado: timbrado ? RG.timbrado.normalizar(timbrado) : null,
        assinantes, montadoPor: o.usuario.nome, agora: new Date(),
        progresso: (t) => { $prog.textContent = t; },
      });
      $prog.textContent = `Balancete montado: ${res.folhas} folhas, ${(res.bytes.length / 1048576).toFixed(1).replace('.', ',')} MB.`;
      gerado = { versao: v, res };
      if (res.capa !== folhasCapa) { folhasCapa = res.capa; desenhar(); }
      desenharAvisos(res.avisos);
      return res;
    }

    const anteriores = (o.arquivos || []).filter((a) => a.montagem && a.tramite == null && a.uid === o.usuario.uid);
    let anexo = null;
    const r = await UI.dialogo({
      titulo: 'Montar o balancete', largo: true, classe: 'dlg-balancete',
      corpo: [
        h('p', { class: 'help' }, `Escolha todos os PDFs do mês, com qualquer nome. A plataforma reconhece cada documento pelo conteúdo, põe na ordem do modelo (${modelo.contas === 'tipo' ? 'com várias contas bancárias, agrupado por tipo: as folhas de conciliação, depois os extratos do SCPI e os do banco' : 'com várias contas bancárias, conta a conta: a folha de conciliação, o extrato contábil (SCPI) e o extrato do banco de cada conta'}), faz a capa com o índice das folhas e põe os carimbos do ordenador de despesa e do contador na última folha de cada relatório. A capa, os extratos bancários e os outros documentos não recebem carimbo. Nada é enviado enquanto você monta.`),
        $zona, $prog, $tabela, $contas, $avisos,
        h('div', { class: 'grid' }, h('label', { class: 'field wide' }, h('span', { class: 'lbl' }, 'Papel timbrado da capa'), selTimb)),
        $assin,
        anteriores.length ? h('div', { class: 'notice warn' }, `Já há um balancete montado e ainda não selado neste processo (“${anteriores.map((a) => a.arquivo).join('”, “')}”). Ao juntar o novo, ele será substituído.`) : null,
      ],
      botoes: [
        { rotulo: 'Cancelar', valor: null },
        {
          rotulo: 'Ver prévia (PDF)', acao: async (btn) => {
            if (ocupado) return;
            ocupado = true; btn.disabled = true;
            try { const res = await gerar(); abrirBlob(await B.previa(res), 'previa-' + nomeArquivo(o.f, ug)); } catch (e) { RG.toast(e.message, 'erro'); $prog.textContent = ''; } finally { ocupado = false; btn.disabled = false; }
          },
        },
        { rotulo: 'Montar e juntar ao processo', valor: 'ok', primario: true, enviar: true },
      ],
      validar: async () => {
        if (ocupado) return 'Aguarde a leitura dos arquivos.';
        ocupado = true;
        try {
          const res = await gerar();
          const alertas = B.conferir(itens, modelo, { competencia: o.f.competencia, assinantes }).concat(res.avisos).filter((x) => x.nivel !== 'info');
          if (alertas.length && !(await UI.confirmar([`Há ${alertas.length} aviso(s) na conferência:`, h('ul', { class: 'lista-simples' }, alertas.slice(0, 12).map((x) => h('li', {}, x.texto))), 'Juntar o balancete ao processo mesmo assim?'], { ok: 'Juntar mesmo assim' }))) return 'Corrija os avisos ou confirme para juntar.';
          $prog.textContent = 'Enviando o balancete ao servidor…';
          const file = new File([res.bytes], nomeArquivo(o.f, ug), { type: 'application/pdf' });
          anexo = await F.anexar(o.f.id, file, {
            limite: F.limiteAnexo(o.f),
            reservas: res.reservas.filter((x) => x.pos.length),
            montagem: Object.assign({}, res.montagem, { em: new Date().toISOString(), por: o.usuario.nome }),
          });
          for (const a of anteriores) { try { await F.removerAnexo(o.f.id, a); } catch (e) { RG.toast(`O balancete anterior (${a.arquivo}) não foi removido: ${e.message}`, 'erro'); } }
          return null;
        } catch (e) { $prog.textContent = ''; return e.message; } finally { ocupado = false; }
      },
      aoAbrir: () => {
        desenhar();
        assinantesDaUG(o.f, o).then((l) => { assinantes = l; mudou(); desenharAssinantes(); desenhar(); }).catch(() => { assinantes = []; desenharAssinantes(); });
      },
    });
    return r && anexo ? anexo : null;
  }

  /** Resumo da montagem para o cartão Anexos (ou null). */
  const minuscula = (t) => { const x = String(t || ''); return x.charAt(0).toLowerCase() + x.slice(1); };
  function resumoMontagem(a) {
    const m = a && a.montagem;
    if (!m || !Array.isArray(m.docs)) return null;
    const rs = B.reservasDoAnexo(a);
    const mao = B.aMaoDe(a);
    return h('div', { class: 'help' }, `Balancete montado na plataforma${m.por ? ` por ${m.por}` : ''}: ${m.docs.length} documento(s) em ${m.folhas} folha(s), com a capa e o índice${m.capa > 1 ? ` (folhas 1 a ${m.capa})` : ' na folha 1'}`,
      rs.length ? `; carimbos reservados para ${rs.map((r) => `${r.nome} (${r.papel.toLowerCase()})`).join(' e ')} em ${rs[0].pos.length} folha(s)` : '',
      mao.length ? `; carimbo impresso de ${mao.map((x) => `${x.nome} (${x.papel.toLowerCase()})`).join(' e ')}, para assinar à mão, em ${mao[0].folhas} folha(s).` : '.',
      Array.isArray(m.contas) && m.contas.length ? h('span', { class: 'bal-resumo-contas' }, ` Contas: ${m.contas.map((c) => `${c.conta} (${c.confere === false ? '⚠ ' : ''}${minuscula(c.situacao)})`).join('; ')}.`) : null);
  }

  // ---------- Modelo da montagem (página Assuntos) ----------

  /** Editor do modelo; altera a.montagem. Devolve o elemento. */
  function editorModelo(a) {
    a.montagem = B.normalizarModelo(a.montagem);
    const docs = a.montagem.documentos;
    const $lista = h('div', { class: 'bal-modelo' });
    // com várias contas bancárias: conta a conta (padrão) ou agrupado por tipo
    const selContas = h('select', { name: 'ordemContas', 'aria-label': 'Ordem dos documentos com várias contas bancárias', onchange: (e) => { a.montagem.contas = e.target.value; } },
      Object.entries(B.ORDENS_CONTAS).map(([k, v]) => h('option', { value: k, selected: k === a.montagem.contas || null }, v)));
    function desenhar() {
      $lista.innerHTML = '';
      docs.forEach((d, i) => {
        const rec = h('textarea', { rows: 2, maxlength: 1200, 'aria-label': `Textos que reconhecem ${d.nome}`, placeholder: 'Ex.: FOLHA DE CONCILIAÇÃO BANCÁRIA' });
        rec.value = d.reconhecer.join('\n');
        rec.addEventListener('input', () => { d.reconhecer = rec.value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8); });
        por($lista, h('div', { class: 'bal-doc-ed' },
          h('div', { class: 'passo-n' }, `Documento ${i + 1}`),
          h('input', { 'aria-label': `Nome do documento ${i + 1}`, value: d.nome, maxlength: 120, placeholder: 'Nome do documento (aparece no índice da capa)', oninput: (e) => { d.nome = e.target.value; } }),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Texto da 1ª folha que o reconhece (um por linha; use + para exigir dois trechos, como “BALANCETE FINANCEIRO + DESPESA PAGA”)'), rec),
          h('div', { class: 'passo-linha' },
            h('span', { class: 'help' }, 'Carimbo:'),
            h('select', { 'aria-label': `Carimbo do documento ${i + 1}`, onchange: (e) => { d.carimbo = e.target.value; } },
              Object.entries(B.CARIMBOS).map(([k, v]) => h('option', { value: k, selected: k === d.carimbo || null }, v)))),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.porConta || null, onchange: (e) => { d.porConta = e.target.checked; } }), 'Um por conta bancária', h('small', {}, ' (o número da conta é lido do documento)')),
          i > 0 ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.junto || null, onchange: (e) => { d.junto = e.target.checked; } }), 'Junto do documento anterior, conta a conta', h('small', {}, ' (ex.: o extrato de conta corrente logo depois do de investimentos da mesma conta)')) : null,
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.obrigatorio || null, onchange: (e) => { d.obrigatorio = e.target.checked; } }), 'Obrigatório', h('small', {}, ' (avisa quando falta; nos documentos por conta, avisa a conta que ficou sem ele)')),
          h('div', { class: 'passo-acoes' },
            h('button', { type: 'button', class: 'btn small', disabled: i === 0 || null, onclick: () => { docs.splice(i - 1, 0, docs.splice(i, 1)[0]); desenhar(); } }, '↑'),
            h('button', { type: 'button', class: 'btn small', disabled: i === docs.length - 1 || null, onclick: () => { docs.splice(i + 1, 0, docs.splice(i, 1)[0]); desenhar(); } }, '↓'),
            h('button', { type: 'button', class: 'btn small danger', onclick: () => { docs.splice(i, 1); desenhar(); } }, 'Remover'))));
      });
    }
    desenhar();
    return h('div', { class: 'field full bal-modelo-ed' },
      h('span', { class: 'lbl' }, 'Montagem do balancete (documentos, na ordem)'),
      h('p', { class: 'help' }, 'Na página do processo, “Montar o balancete” lê os PDFs escolhidos e reconhece cada um pelo texto da primeira folha, conforme esta lista. Os que não combinam com nenhum vão ao fim, como “Outros documentos”, sem carimbo. A capa vem sempre primeiro e não recebe carimbo.'),
      h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Com várias contas bancárias, os documentos “um por conta bancária” seguidos na lista vão'), selContas),
      $lista,
      h('div', { class: 'pag-acoes' },
        h('button', { type: 'button', class: 'btn', onclick: () => { if (docs.length >= 40) return; docs.push({ id: '', nome: '', reconhecer: [], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: false }); desenhar(); } }, '+ Acrescentar documento'),
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          if (!(await UI.confirmar('Voltar ao modelo padrão (o balancete de Corumbá, com os 12 documentos)? As alterações desta lista serão perdidas.', { ok: 'Voltar ao padrão' }))) return;
          docs.splice(0, docs.length, ...B.normalizarModelo(null).documentos);
          a.montagem.contas = 'conta'; selContas.value = 'conta';
          desenhar();
        } }, 'Voltar ao modelo padrão')));
  }

  /** Confere o modelo antes de salvar o assunto: devolve a mensagem de erro ou ''. */
  function validarModelo(m) {
    const docs = (m && m.documentos) || [];
    for (let i = 0; i < docs.length; i++) {
      if (!String(docs[i].nome || '').trim()) return `Dê um nome ao documento ${i + 1} da montagem do balancete.`;
      if (!(docs[i].reconhecer || []).some((x) => B.chave(x))) return `Informe o texto que reconhece “${docs[i].nome}” (montagem do balancete).`;
    }
    return '';
  }

  RG.fluxosBalancete = { montar, resumoMontagem, editorModelo, validarModelo, assinantesDaUG, nomeArquivo };
})(window.RG = window.RG || {});
