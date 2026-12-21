/*
 * Visualizador de documentos dos processos (modo online), no estilo do FlowDocs: folhas do PDF (pdf.js, carregado só
 * quando o visualizador é aberto) ou a imagem, com zoom e navegação, e o painel lateral com as abas Assinaturas,
 * Assinar, Carimbos e Arquivos. As assinaturas e os carimbos aparecem por cima das folhas, como serão desenhados no
 * PDF "com as marcações"; o arquivo original nunca é alterado.
 *
 * RG.visualizador.abrir({ arquivoId, dados: () => ({ f, tramites, arquivos, setores, ugs, modelos }), aba, motivo(acao),
 *   anexarVersao(arquivo, file) }) → { atualizar(), fechar() }
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const UI = RG.ui;
  const N = RG.nuvem;
  const F = RG.fluxos;
  const A = RG.assinaturas;
  const Sel = RG.selo;
  const X = RG.fluxosUI;
  const { por, kb, mono } = X;

  const PT_PX = 96 / 72; // 100% = tamanho real (1 pt = 4/3 px)
  const PAPEIS = A.PAPEIS;
  const I_DOWNLOAD = () => (RG.icp ? RG.icp.DOWNLOAD : 'https://artefatos-assinador.serpro.gov.br/');

  // ---------- pdf.js (vendor/pdfjs), carregado na primeira abertura ----------

  let carregando = null;
  function versao() {
    const s = document.querySelector('script[src*="js/app.js"]');
    const m = s && /\?v=[^"'&]+/.exec(s.getAttribute('src') || '');
    return m ? m[0] : '';
  }
  function carregarPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!carregando) {
      carregando = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'vendor/pdfjs/pdf.min.js' + versao();
        s.onload = () => {
          if (!window.pdfjsLib) { reject(new Error('O visualizador de PDF não carregou.')); return; }
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js' + versao();
          resolve(window.pdfjsLib);
        };
        s.onerror = () => { carregando = null; reject(new Error('Não foi possível carregar o visualizador de PDF. Confira a conexão.')); };
        document.head.appendChild(s);
      });
    }
    return carregando;
  }

  const corSegura = (c) => (/^#[0-9a-fA-F]{6}$/.test(c || '') ? c : '#1F3864');
  const num = (v, pad) => (Number.isFinite(Number(v)) ? Number(v) : pad);
  const ehPdf = (a) => RG.fluxosPDF.tipoDe(a) === 'pdf';
  const ehImagem = (a) => ['png', 'jpg'].includes(RG.fluxosPDF.tipoDe(a));

  /** Elemento de uma marca (assinatura ou carimbo) na escala s; nova = posição ainda não gravada. */
  function elMarca(m, s, nova) {
    const p = m.pos;
    const cor = corSegura(m.cor);
    const box = h('div', {
      class: `vis-marca ${m.tipo}${nova ? ' nova' : ''}`, 'data-seq': m.seq != null ? String(m.seq) : '',
      style: `left:${num(p.x, 0) * s}px;top:${num(p.y, 0) * s}px;width:${num(p.w, 100) * s}px;height:${num(p.h, 50) * s}px;--cor:${cor}`,
      title: m.tipo === 'assinatura' ? `Assinado por ${m.nome}` : `Carimbo ${m.titulo} – ${m.nome}`,
    });
    // assinatura com o carimbo da pessoa (nome, cargo, registro…), desenhado em SVG com as medidas do PDF
    if (m.tipo === 'assinatura' && m.carimbo) {
      box.classList.add('pessoal');
      por(box, A.carimboSVG(m.carimbo, { instante: m.instante, codigo: m.codigo, icp: !!m.icp }, num(p.w, 100) * s, num(p.h, 50) * s));
      return box;
    }
    const dentro = h('div', { class: 'vis-marca-in', style: `width:${num(p.w, 100)}px;height:${num(p.h, 50)}px;transform:scale(${s})` });
    if (m.tipo === 'assinatura') {
      const lado = Math.min(num(p.h, 50) - 6, 58);
      por(dentro,
        m.codigo ? h('div', { class: 'vis-qr', style: `width:${lado}px;height:${lado}px` }, A.qrSVG(A.urlConferencia(m.codigo))) : h('div', { class: 'vis-qr vazio', style: `width:${lado}px;height:${lado}px` }, 'QR'),
        h('div', { class: 'vis-ass-txt' },
          h('b', { class: 'cor' }, 'ASSINADO ELETRONICAMENTE'), h('strong', {}, m.nome),
          h('span', {}, [m.papel, m.cargo].filter(Boolean).filter((v, i, l) => l.indexOf(v) === i).join(' · ')),
          h('span', {}, m.instante ? `em ${A.dh(m.instante)}` : 'data e hora da assinatura'),
          h('b', { class: 'cor' }, m.codigo ? `Código ${A.formatarCodigo(m.codigo)}` : 'Código gerado ao assinar'),
          m.codigo ? h('small', {}, `Conferir: ${A.urlConferencia(m.codigo).replace(/^https?:\/\//, '')}`) : null));
    } else {
      por(dentro, h('div', { class: 'vis-car' + (m.borda ? ' borda' : '') },
        h('div', { class: 'vis-car-txt' }, h('div', { class: 'vis-car-tit' }, m.titulo), (m.linhas || []).map((l) => h('div', {}, l))),
        m.qr ? h('div', { class: 'vis-qr' }, m.codigo ? A.qrSVG(A.urlConferencia(m.codigo)) : 'QR') : null));
    }
    por(box, dentro);
    return box;
  }

  function abrir(o) {
    const u = N.usuario();
    const st = {
      aid: o.arquivoId, aba: o.aba || 'assinaturas', pdf: null, paginas: [], escala: 1, ajustar: true, blob: null, confere: true,
      fantasma: null, extras: [], usarReservas: true, ocupado: false, fechado: false, carregamento: 0, img: null,
      papel: null, cargo: null, carimboVisto: JSON.stringify(o.dados().meuCarimbo || null),
    };
    const D = () => o.dados();
    const arq = () => (D().arquivos || []).find((a) => a.id === st.aid) || null;

    const $titulo = h('div', { class: 'vis-titulo' });
    const $pg = h('span', { class: 'vis-pg', 'aria-live': 'polite' });
    const $zoom = h('span', { class: 'vis-zoom' });
    const $paginas = h('div', { class: 'vis-paginas', tabindex: '0' });
    const $abas = h('div', { class: 'vis-abas', role: 'tablist' });
    const $painel = h('div', { class: 'vis-painel-corpo' });
    const $aviso = h('div', { class: 'vis-aviso' });
    const botao = (rotulo, fn, o2) => h('button', Object.assign({ type: 'button', class: 'btn small', onclick: fn }, o2 || {}), rotulo);
    const $fechar = botao('✕ Fechar', () => fechar(), { 'aria-label': 'Fechar o visualizador' });
    const $raiz = h('div', { class: 'vis', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Visualizador de documentos' },
      h('header', { class: 'vis-barra' },
        $titulo,
        h('div', { class: 'vis-ctl' },
          botao('◀', () => irPara(paginaAtual() - 1), { title: 'Folha anterior', 'aria-label': 'Folha anterior' }), $pg,
          botao('▶', () => irPara(paginaAtual() + 1), { title: 'Próxima folha', 'aria-label': 'Próxima folha' })),
        h('div', { class: 'vis-ctl' },
          botao('−', () => zoom(st.escala / 1.2), { title: 'Diminuir', 'aria-label': 'Diminuir o zoom' }), $zoom,
          botao('+', () => zoom(st.escala * 1.2), { title: 'Aumentar', 'aria-label': 'Aumentar o zoom' }),
          botao('Ajustar', () => { st.ajustar = true; ajustar(); }, { title: 'Ajustar à largura' })),
        h('div', { class: 'vis-ctl' },
          X.menuSuspenso('Baixar', [
            { rotulo: 'Arquivo original', acao: baixarOriginal },
            { rotulo: 'PDF com as marcações (assinaturas, carimbos e folhas numeradas)', acao: baixarMarcado },
            { rotulo: 'Versão assinada com certificado digital (ICP-Brasil)', acao: () => { const a = arq(); baixarVersaoIcp(a && a.delta ? a.versaoDe : a && a.id); } },
          ]),
          botao('Abrir em nova aba', abrirAba), $fechar)),
      h('div', { class: 'vis-corpo' },
        h('div', { class: 'vis-esq' }, $aviso, $paginas),
        h('aside', { class: 'vis-painel', 'aria-label': 'Painel do documento' }, $abas, $painel)));
    document.body.appendChild($raiz);
    document.body.classList.add('vis-aberto');
    const foco = document.activeElement;
    $fechar.focus();

    const aoTeclar = (e) => {
      if (e.key !== 'Escape' || document.querySelector('.modal-backdrop, dialog[open]')) return;
      if (st.fantasma) { st.fantasma = null; desenharCamadas(); return; }
      fechar();
    };
    document.addEventListener('keydown', aoTeclar);
    const aoRedim = () => { if (st.ajustar) ajustar(); };
    window.addEventListener('resize', aoRedim);

    // ---------- Arquivo ----------

    async function carregar() {
      const a = arq();
      const vez = ++st.carregamento;
      st.pdf = null; st.paginas = []; st.blob = null; st.fantasma = null; st.img = null;
      $paginas.innerHTML = ''; $aviso.innerHTML = '';
      $titulo.innerHTML = '';
      if (!a) { por($paginas, h('p', { class: 'vis-msg' }, 'Documento não encontrado.')); desenharPainel(); return; }
      por($titulo, h('strong', {}, a.arquivo), h('span', { class: 'help' }, ` ${kb(a.tamanho)} · `, a.tramite != null ? `selado no trâmite ${a.tramite}` : 'aguardando selo'));
      por($paginas, h('p', { class: 'vis-msg' }, 'Abrindo o documento…'));
      desenharPainel();
      try {
        const r = await F.lerAnexo(D().f.id, a);
        if (vez !== st.carregamento || st.fechado) return;
        st.blob = r.blob; st.confere = r.confere;
        if (!r.confere) por($aviso, h('div', { class: 'notice warn' }, 'ATENÇÃO: o arquivo guardado não confere com o SHA-256 registrado (alterado ou corrompido). Avise o contador.'));
        else if (a.delta) {
          const raiz = (D().arquivos || []).find((x) => x.id === a.versaoDe);
          const cadeia = F.cadeiaIcp(D().arquivos, a.versaoDe);
          const n = cadeia.findIndex((x) => x.id === a.id) + 1;
          por($aviso, h('div', { class: 'notice info' },
            `Versão assinada com certificado digital (ICP-Brasil)${n ? ` nº ${n} de ${cadeia.length}` : ''}${(a.icp && a.icp.assinantes) ? `: ${a.icp.assinantes}` : ''}. `,
            'Os carimbos desta versão estão dentro do PDF. Para conferir as assinaturas, baixe o arquivo e valide-o no ', h('a', { href: 'https://validar.iti.gov.br/', target: '_blank', rel: 'noopener' }, 'validar.iti.gov.br'), '.',
            raiz ? h('div', { class: 'vis-li-acoes' }, botao('Voltar ao balancete (original)', () => { st.aid = raiz.id; carregar(); })) : null));
        }
        $paginas.innerHTML = '';
        if (ehPdf(a)) await abrirPdf(new Uint8Array(await r.blob.arrayBuffer()), vez);
        else if (ehImagem(a)) abrirImagem(r.blob);
        else por($paginas, h('div', { class: 'vis-msg' }, h('p', {}, 'Este tipo de arquivo não tem pré-visualização.'), botao('Baixar o arquivo', baixarOriginal)));
      } catch (e) {
        if (vez !== st.carregamento) return;
        $paginas.innerHTML = '';
        por($paginas, h('div', { class: 'vis-msg' }, h('p', { class: 'n-erro' }, 'Não foi possível abrir o documento: ' + e.message), botao('Baixar o arquivo', baixarOriginal)));
      }
      desenharPainel();
    }

    async function abrirPdf(bytes, vez) {
      const lib = await carregarPdfJs();
      const doc = await lib.getDocument({ data: bytes, isEvalSupported: false }).promise;
      if (vez !== st.carregamento || st.fechado) { doc.destroy(); return; }
      st.pdf = doc;
      for (let i = 1; i <= doc.numPages; i++) {
        const p = await doc.getPage(i);
        const vp = p.getViewport({ scale: 1 });
        const canvas = h('canvas', { class: 'vis-canvas', 'aria-hidden': 'true' });
        const camada = h('div', { class: 'vis-camada' });
        const el = h('div', { class: 'vis-folha', 'data-pg': String(i - 1), role: 'img', 'aria-label': `Folha ${i} de ${doc.numPages}` }, canvas, camada,
          h('span', { class: 'vis-fl' }, `Fl. ${i}/${doc.numPages}`));
        st.paginas.push({ i: i - 1, w: vp.width, h: vp.height, page: p, el, canvas, camada, feita: 0 });
        el.addEventListener('click', (e) => colocarAqui(e, i - 1));
        por($paginas, el);
      }
      ajustar();
    }

    function abrirImagem(blob) {
      const url = URL.createObjectURL(blob);
      st.img = url;
      const img = h('img', { src: url, alt: arq() ? arq().arquivo : 'imagem', class: 'vis-img' });
      por($paginas, h('div', { class: 'vis-folha img' }, img));
      $pg.textContent = 'Imagem';
      st.ajustar = false;
      $zoom.textContent = '';
    }

    // ---------- Escala e desenho das folhas ----------

    function ajustar() {
      if (!st.paginas.length) return;
      const larg = Math.max(200, $paginas.clientWidth - 40);
      const maior = Math.max(...st.paginas.map((p) => p.w));
      aplicarEscala(Math.min(3, larg / maior), true);
    }

    function zoom(s) { st.ajustar = false; aplicarEscala(Math.max(0.3, Math.min(4, s))); }

    function aplicarEscala(s, auto) {
      if (!st.paginas.length) return;
      const atual = paginaAtual();
      st.escala = s;
      if (!auto) st.ajustar = false;
      $zoom.textContent = `${Math.round((s / PT_PX) * 100)}%`;
      st.paginas.forEach((p) => {
        p.el.style.width = `${p.w * s}px`; p.el.style.height = `${p.h * s}px`;
        p.feita = 0;
      });
      desenharCamadas();
      irPara(atual, true);
      renderizarVisiveis();
    }

    let fila = Promise.resolve();
    function renderizarVisiveis() {
      const topo = $paginas.scrollTop, base = topo + $paginas.clientHeight;
      st.paginas.forEach((p) => {
        const y = p.el.offsetTop, alt = p.el.offsetHeight;
        if (y + alt < topo - 600 || y > base + 600 || p.feita === st.escala) return;
        p.feita = st.escala;
        const s = st.escala, dpr = Math.min(2, window.devicePixelRatio || 1);
        fila = fila.then(async () => {
          if (st.fechado || p.feita !== s) return;
          const vp = p.page.getViewport({ scale: s * dpr });
          const c = document.createElement('canvas');
          c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
          c.className = 'vis-canvas';
          c.setAttribute('aria-hidden', 'true');
          try {
            await p.page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
            if (p.feita !== s) return;
            p.canvas.replaceWith(c); p.canvas = c;
          } catch (e) { p.feita = 0; }
        });
      });
      atualizarPg();
    }
    let tRolar = null;
    $paginas.addEventListener('scroll', () => { clearTimeout(tRolar); tRolar = setTimeout(renderizarVisiveis, 60); atualizarPg(); });

    function paginaAtual() {
      if (!st.paginas.length) return 0;
      const meio = $paginas.scrollTop + $paginas.clientHeight / 3;
      let k = 0;
      st.paginas.forEach((p, i) => { if (p.el.offsetTop <= meio) k = i; });
      return k;
    }
    function atualizarPg() { if (st.paginas.length) $pg.textContent = `Folha ${paginaAtual() + 1} de ${st.paginas.length}`; }
    function irPara(i, semAnimar) {
      if (!st.paginas.length) return;
      const k = Math.max(0, Math.min(st.paginas.length - 1, i));
      $paginas.scrollTo({ top: st.paginas[k].el.offsetTop - 12, behavior: semAnimar ? 'auto' : 'smooth' });
      setTimeout(atualizarPg, 50);
    }

    function marcas() { const a = arq(); return a ? A.marcasDoArquivo(D().tramites, a.id) : []; }

    function desenharCamadas() {
      const ms = marcas();
      st.paginas.forEach((p) => {
        p.camada.innerHTML = '';
        ms.filter((m) => m.pos && m.pos.p === p.i).forEach((m) => por(p.camada, elMarca(m, st.escala)));
        if (st.fantasma && st.fantasma.pos.p === p.i) por(p.camada, elFantasma());
        // as demais folhas em que a mesma assinatura vai (lugares reservados na montagem do balancete)
        if (st.fantasma && st.fantasma.tipo === 'assinatura') st.extras.filter((e) => e.pos.p === p.i).forEach((e) => por(p.camada, elFantasma(e)));
      });
    }

    /**
     * A marca nova (ainda não gravada): arrasta-se com o mouse ou o dedo; um clique numa folha leva a principal para lá.
     * extra: uma das demais folhas da mesma assinatura (lugar reservado na montagem do balancete).
     */
    function elFantasma(extra) {
      const fa = extra || st.fantasma;
      const el = elMarca(extra ? Object.assign({}, st.fantasma, { pos: extra.pos }) : fa, st.escala, true);
      el.setAttribute('tabindex', '0');
      el.setAttribute('aria-label', 'Posição da marca: arraste ou use as setas do teclado');
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        const ini = { x: e.clientX, y: e.clientY, px: fa.pos.x, py: fa.pos.y };
        el.setPointerCapture(e.pointerId);
        const mover = (ev) => {
          const pg = st.paginas[fa.pos.p];
          fa.pos = A.limitar(Object.assign({}, fa.pos, { x: ini.px + (ev.clientX - ini.x) / st.escala, y: ini.py + (ev.clientY - ini.y) / st.escala }), pg);
          el.style.left = `${fa.pos.x * st.escala}px`; el.style.top = `${fa.pos.y * st.escala}px`;
        };
        const soltar = () => { el.removeEventListener('pointermove', mover); el.removeEventListener('pointerup', soltar); el.removeEventListener('pointercancel', soltar); };
        el.addEventListener('pointermove', mover); el.addEventListener('pointerup', soltar); el.addEventListener('pointercancel', soltar);
      });
      el.addEventListener('click', (e) => e.stopPropagation());
      el.addEventListener('keydown', (e) => {
        const d = e.shiftKey ? 20 : 4;
        const mv = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
        if (!mv) return;
        e.preventDefault();
        fa.pos = A.limitar(Object.assign({}, fa.pos, { x: fa.pos.x + mv[0], y: fa.pos.y + mv[1] }), st.paginas[fa.pos.p]);
        el.style.left = `${fa.pos.x * st.escala}px`; el.style.top = `${fa.pos.y * st.escala}px`;
      });
      return el;
    }

    function colocarAqui(e, i) {
      if (!st.fantasma) return;
      const r = st.paginas[i].el.getBoundingClientRect();
      const fa = st.fantasma;
      fa.pos = A.limitar({ p: i, x: (e.clientX - r.left) / st.escala - fa.pos.w / 2, y: (e.clientY - r.top) / st.escala - fa.pos.h / 2, w: fa.pos.w, h: fa.pos.h }, st.paginas[i]);
      desenharCamadas();
      atualizarLocal();
    }

    /** Lugares reservados para o carimbo de quem está assinando (montagem do balancete), dentro das folhas do PDF. */
    const reservasMinhas = () => (RG.balancete ? RG.balancete.reservasDe(arq(), u.uid).filter((q) => q.p < st.paginas.length) : []);
    const encaixarNaFolha = (q, tam) => A.limitar(RG.balancete.encaixar(q, tam), st.paginas[q.p]);

    function novoFantasma(m, tam) {
      // antes de o PDF abrir não se sabe quantas folhas há: a marca é posta quando as folhas chegarem (desenharPainel)
      st.extras = [];
      if (!st.paginas.length) { st.fantasma = null; return; }
      const res = m.tipo === 'assinatura' && st.usarReservas ? reservasMinhas() : [];
      const pos = res.length ? encaixarNaFolha(res[0], tam) : A.posicaoPadrao(st.paginas.map((p) => ({ w: p.w, h: p.h })), marcas(), tam);
      st.extras = res.slice(1).map((q) => ({ pos: encaixarNaFolha(q, tam) }));
      st.fantasma = Object.assign({ pos }, m);
      desenharCamadas();
      irPara(pos.p, true);
      setTimeout(() => { const el = $paginas.querySelector('.vis-marca.nova'); if (el) el.scrollIntoView({ block: 'center' }); }, 80);
    }

    /** Troca o carimbo da marca nova (o tamanho muda; a folha e o canto ficam). */
    function trocarCarimboDoFantasma(c) {
      const fa = st.fantasma;
      if (!fa || fa.tipo !== 'assinatura') return;
      const t = A.tamCarimboPessoal(c);
      fa.carimbo = c; fa.cor = c.cor;
      const res = st.usarReservas ? reservasMinhas() : [];
      if (res.length) {
        // nos lugares reservados, o carimbo é encaixado de novo em cada um
        fa.pos = encaixarNaFolha(res[0], t);
        st.extras = res.slice(1).map((q) => ({ pos: encaixarNaFolha(q, t) }));
        desenharCamadas();
        return;
      }
      const pg = st.paginas[fa.pos.p];
      fa.pos = pg ? A.limitar(Object.assign({}, fa.pos, { w: t.w, h: t.h }), pg) : Object.assign({}, fa.pos, { w: t.w, h: t.h });
      desenharCamadas();
    }

    let $local = null;
    function atualizarLocal() {
      if (!$local) return;
      if (st.fantasma && st.fantasma.tipo === 'assinatura' && st.extras.length) {
        const fls = [st.fantasma.pos.p].concat(st.extras.map((e) => e.pos.p)).map((p) => p + 1);
        $local.textContent = `${fls.length} folhas (${fls.join(', ')}), nos lugares reservados na montagem do balancete. Arraste uma marca para ajustá-la.`;
      } else if (st.fantasma) $local.textContent = `Folha ${st.fantasma.pos.p + 1} de ${st.paginas.length}. Arraste a marca para ajustar ou clique em outra folha para levá-la até lá.`;
      else if (!st.paginas.length) $local.textContent = 'Abrindo o documento…';
    }

    // ---------- Painel ----------

    const ABAS = [['assinaturas', 'Assinaturas'], ['assinar', 'Assinar'], ['carimbos', 'Carimbos'], ['arquivos', 'Arquivos']];
    function desenharPainel() {
      $abas.innerHTML = '';
      por($abas, ABAS.map(([id, rot]) => h('button', {
        type: 'button', role: 'tab', class: 'vis-aba' + (st.aba === id ? ' ativa' : ''), 'aria-selected': st.aba === id ? 'true' : 'false',
        onclick: () => { st.aba = id; if (!['assinar', 'carimbos'].includes(id) && st.fantasma) { st.fantasma = null; desenharCamadas(); } desenharPainel(); },
      }, rot)));
      $painel.innerHTML = '';
      $local = null;
      const a = arq();
      if (!a) return;
      if (st.aba === 'assinaturas') painelAssinaturas(a);
      else if (st.aba === 'assinar') painelAssinar(a);
      else if (st.aba === 'carimbos') painelCarimbos(a);
      else painelArquivos(a);
    }

    /** Painel Assinaturas de uma versão assinada com certificado (as marcas e os pedidos ficam no original). */
    function painelAssinaturasVersao(a) {
      const d = D();
      const raiz = (d.arquivos || []).find((x) => x.id === a.versaoDe);
      const cadeia = raiz ? F.cadeiaIcp(d.arquivos, raiz.id) : [];
      const ate = cadeia.slice(0, cadeia.findIndex((v) => v.id === a.id) + 1);
      const ids = new Set(ate.map((v) => v.id));
      const ms = raiz ? A.marcasDoArquivo(d.tramites, raiz.id).filter((m) => !m.repeticao && m.icp && ids.has(m.icp.versao)) : [];
      por($painel,
        h('p', { class: 'help' }, 'SHA-256 do arquivo: ', mono(a.sha256)),
        h('h3', {}, 'Assinaturas com certificado digital neste arquivo'),
        ms.length ? h('ul', { class: 'vis-lista' }, ms.map((m) => h('li', {},
          h('strong', {}, '✍ ', m.nome), m.papel ? ` – ${m.papel}` : '',
          h('div', { class: 'help' }, `Certificado de ${m.icp.titular || '—'}${m.icp.emissor ? `, emitido por ${m.icp.emissor}` : ''}`),
          h('div', { class: 'help' }, `${A.dh(m.instante)} · ${(m.folhas || []).length > 1 ? `carimbo em ${m.folhas.length} folhas` : `folha ${m.pos.p + 1}`} · trâmite ${m.seq}`, m.codigo ? ` · código ${A.formatarCodigo(m.codigo)}` : ''),
          h('div', { class: 'vis-li-acoes' }, botao('Ver na folha', () => { irPara(m.pos.p); })))))
          : h('p', { class: 'help' }, `${ate.length} assinatura(s) com certificado: ${ate.map((v) => (v.icp && v.icp.assinantes) || v.nome).join('; ')}.`),
        h('p', { class: 'help' }, 'Os carimbos desta versão estão dentro do PDF, e cada assinatura foi acrescentada ao fim do arquivo sem alterar as anteriores. Os pedidos de assinatura, a assinatura com a senha e os carimbos do processo ficam no balancete original.'),
        raiz ? h('div', { class: 'vis-li-acoes' }, botao('Abrir o balancete (original)', () => { st.aid = raiz.id; carregar(); })) : null,
        h('p', { class: 'help vis-juridico' }, 'A assinatura com certificado digital ICP-Brasil é assinatura eletrônica qualificada (Lei 14.063/2020, art. 4º, III). A plataforma confere a integridade de cada assinatura, mas não a cadeia nem a revogação do certificado: a validação oficial é a do validar.iti.gov.br.'));
    }

    function painelAssinaturas(a) {
      if (a.delta) { painelAssinaturasVersao(a); return; }
      const d = D();
      const ms = marcas().filter((m) => !m.repeticao);
      const pedidos = A.pedidos(d.tramites).filter((p) => p.arquivo === a.id);
      const versoes = (d.arquivos || []).filter((x) => x.versaoDe === a.id && !x.delta);
      const cadeia = F.cadeiaIcp(d.arquivos, a.id);
      por($painel,
        h('p', { class: 'help' }, 'SHA-256 do arquivo: ', mono(a.sha256)),
        pedidos.length ? h('div', {}, h('h3', {}, 'Pedidos de assinatura'), pedidos.map((p) => h('div', { class: 'vis-pedido' },
          h('div', { class: 'help' }, `Pedido por ${p.porNome} no trâmite ${p.seq} · ${p.ordem === 'seq' ? 'na ordem abaixo' : 'em qualquer ordem'}`),
          h('ul', { class: 'lista-simples' }, p.itens.map((i) => h('li', { class: i.feita ? 'n-ok' : '' },
            i.feita ? '✔ ' : p.agora.includes(i.uid) ? '✍ ' : '⏳ ', `${i.nome}${i.papel ? ' – ' + i.papel : ''}`,
            h('span', { class: 'help' }, i.feita ? ` · assinou em ${A.dh(i.feita.instante)}` : p.agora.includes(i.uid) ? ' · pode assinar agora' : ' · aguardando a vez'))))))) : null,
        h('h3', {}, 'Assinaturas e carimbos neste documento'),
        ms.length ? h('ul', { class: 'vis-lista' }, ms.map((m) => h('li', {},
          h('strong', {}, m.tipo === 'assinatura' ? (m.icp ? '✍ Assinatura com certificado digital (ICP-Brasil)' : '✍ Assinatura') : `▣ Carimbo ${m.titulo}`), ` – ${m.nome}`,
          h('div', { class: 'help' }, [m.tipo === 'assinatura' ? m.papel : '', m.cargo].filter(Boolean).join(' · ')),
          m.icp ? h('div', { class: 'help' }, `Certificado de ${m.icp.titular || '—'}${m.icp.emissor ? `, emitido por ${m.icp.emissor}` : ''}`) : null,
          h('div', { class: 'help' }, `${A.dh(m.instante)} · ${(m.folhas || []).length > 1 ? `folhas ${m.folhas.map((p) => p + 1).join(', ')}` : `folha ${m.pos.p + 1}`} · trâmite ${m.seq}`, m.codigo ? ` · código ${A.formatarCodigo(m.codigo)}` : ''),
          h('div', { class: 'vis-li-acoes' },
            botao('Ver na folha', () => { irPara(m.pos.p); }),
            m.tipo === 'carimbo' && m.uid === u.uid && !o.motivo('carimbo') ? botao('Retirar', () => retirar(m), { class: 'btn small danger' }) : null))))
          : h('p', { class: 'help' }, 'Ninguém assinou nem carimbou este documento ainda.'),
        cadeia.length ? h('div', { class: 'vis-cadeia-icp' }, h('h3', {}, 'Versão assinada com certificado digital (ICP-Brasil)'),
          h('p', { class: 'help' }, `${cadeia.length} assinatura(s) com certificado: ${cadeia.map((v) => (v.icp && v.icp.assinantes) || v.nome).join('; ')}. Cada assinatura foi acrescentada ao fim do arquivo, sem alterar as anteriores. É este arquivo que vale como documento assinado digitalmente; as marcas desenhadas sobre o original são só a representação.`),
          h('div', { class: 'vis-li-acoes' },
            botao('Abrir a versão assinada', () => { st.aid = cadeia[cadeia.length - 1].id; carregar(); }),
            botao('Baixar a versão assinada', () => baixarVersaoIcp(a.id)))) : null,
        versoes.length ? h('div', {}, h('h3', {}, 'Versões assinadas fora da plataforma (gov.br ou ICP-Brasil)'),
          h('ul', { class: 'vis-lista' }, versoes.map((v) => h('li', {}, h('strong', {}, v.arquivo), h('div', { class: 'help' }, cat2(v)), botao('Abrir', () => { st.aid = v.id; carregar(); }))))) : null,
        h('p', { class: 'help vis-juridico' }, 'A assinatura com a senha do sistema e o carimbo ficam registrados no selo SHA-256 do trâmite e podem ser conferidos pelo código ou pelo QR code. Não são assinatura digital ICP-Brasil: para ter validade além do âmbito interno, o Município precisa admiti-los por decreto ou portaria (Lei 14.063/2020, art. 5º). Para assinatura qualificada, use o gov.br ou um certificado ICP-Brasil (aba Assinar).'));
    }

    /** Baixa a última versão assinada com certificado digital do documento. */
    async function baixarVersaoIcp(raizId) {
      const v = RG.fluxosIcp.versaoAtual(D().arquivos, raizId);
      if (!v) { RG.toast('Ainda não há assinatura com certificado digital neste documento.', 'erro'); return; }
      try {
        const r = await F.lerAnexo(D().f.id, v);
        if (!r.confere) { RG.toast('ATENÇÃO: o arquivo não confere com o hash registrado; avise o contador.', 'erro'); return; }
        RG.download(r.blob, v.arquivo);
      } catch (e) { RG.toast(e.message, 'erro'); }
    }

    const cat2 = (v) => {
      const i = v.icp || {};
      return [kb(v.tamanho), v.nome ? `juntado por ${v.nome}` : '', i.assinantes ? `assinaturas encontradas: ${i.assinantes}` : '', v.tramite != null ? `selado no trâmite ${v.tramite}` : 'aguardando selo'].filter(Boolean).join(' · ');
    };

    /** Bloco de senha e mensagem de erro das ações do painel. */
    function blocoSenha() {
      const senha = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Sua senha' });
      const erro = h('p', { class: 'n-erro', role: 'alert' });
      return { senha, erro, el: h('div', {}, h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Sua senha (assina o trâmite)'), senha), erro) };
    }

    function papelPadrao(d) {
      const pend = A.pendentesDe(d.tramites, u.uid).find((x) => x.arquivo === st.aid);
      if (pend && pend.papel) return pend.papel;
      const ug = (d.ugs || []).find((g) => g.id === d.f.ugId);
      if (ug && ug.ordenadorUid === u.uid) return 'Ordenador de despesa';
      if (ug && ug.contadorUid === u.uid) return 'Contador responsável';
      if (ug && (ug.gerentes || []).includes(u.uid)) return 'Gerente de Administração e Finanças';
      return '';
    }
    function cargoPadrao(d) {
      const ug = (d.ugs || []).find((g) => g.id === d.f.ugId);
      if (ug && ug.ordenadorUid === u.uid && ug.ordenadorCargo) return ug.ordenadorCargo;
      const p = F.montarDiretorio(d.setores, d.ugs).get(u.uid);
      return (p && p.cargo) || (u.cargo || '');
    }

    function painelAssinar(a) {
      const d = D();
      if (!ehPdf(a)) { por($painel, h('p', { class: 'help' }, 'Só documentos em PDF podem ser assinados aqui. Abra um PDF na aba Arquivos.')); return; }
      if (a.delta) {
        const raiz = (d.arquivos || []).find((x) => x.id === a.versaoDe);
        por($painel, h('div', { class: 'notice info' }, 'Esta é uma versão já assinada com certificado digital. Para assinar, abra o balancete (o original): a plataforma continua a partir desta versão.'),
          raiz ? botao('Abrir o balancete para assinar', () => { st.aid = raiz.id; carregar(); }) : null);
        return;
      }
      const ja = A.assinou(d.tramites, a.id, u.uid);
      const motivo = o.motivo('assinatura');
      const pend = A.pendentesDe(d.tramites, u.uid).find((x) => x.arquivo === a.id);
      if ((ja || motivo) && st.fantasma) { st.fantasma = null; desenharCamadas(); }
      if (ja) por($painel, h('div', { class: 'notice info' }, `Você assinou este documento em ${A.dh(ja.instante)} (trâmite ${ja.seq}).`));
      else if (motivo) por($painel, h('div', { class: 'notice warn' }, motivo));
      else {
        if (pend) por($painel, h('div', { class: 'notice info' }, `${pend.pedido.porNome} pediu a sua assinatura${pend.papel ? ` como ${pend.papel}` : ''}.`));
        const espera = A.pedidos(d.tramites).find((p) => p.arquivo === a.id && !p.agora.includes(u.uid) && p.itens.some((i) => i.uid === u.uid && !i.feita));
        if (espera) por($painel, h('div', { class: 'notice warn' }, 'O pedido de assinatura segue uma ordem e ainda não é a sua vez. Você pode assinar mesmo assim, mas o normal é aguardar.'));
        const papel = h('input', { list: 'vis-papeis', maxlength: 60, value: st.papel != null ? st.papel : papelPadrao(d), placeholder: 'Ex.: Ordenador de despesa' });
        const cargo = h('input', { maxlength: 120, value: st.cargo != null ? st.cargo : cargoPadrao(d), placeholder: 'Ex.: Secretário(a) Municipal de …' });
        const sb = blocoSenha();
        const btn = h('button', { type: 'button', class: 'btn primary' }, 'Assinar com a senha');
        // balancete montado com os campos do certificado digital reservados para a pessoa
        const icp = RG.fluxosIcp ? RG.fluxosIcp.disponivel(a, u.uid) : { motivo: '' };
        const btnIcp = icp.campos ? h('button', { type: 'button', class: 'btn primary vis-btn-icp' }, 'Assinar com certificado digital (ICP-Brasil)') : null;
        const $icpMsg = h('div', { class: 'vis-icp-msg', 'aria-live': 'polite' });
        $local = h('p', { class: 'help vis-local' });
        // balancete montado na plataforma: o carimbo vai em todas as folhas reservadas para a pessoa
        const reservas = RG.balancete ? RG.balancete.reservasDe(a, u.uid) : [];
        const usar = h('input', { type: 'checkbox', checked: st.usarReservas });
        usar.addEventListener('change', () => { st.usarReservas = usar.checked; novoFantasma(fantasmaAss(), A.tamCarimboPessoal(carimbo())); atualizarLocal(); });
        const blocoReservas = reservas.length ? h('div', { class: 'notice info vis-reservas' },
          h('p', {}, `Na montagem do balancete foram reservados ${reservas.length} lugar(es) para o seu carimbo, na última folha de cada relatório (folhas ${reservas.map((q) => q.p + 1).join(', ')}). Uma só assinatura vale para todas essas folhas.`),
          h('label', { class: 'check' }, usar, ` Assinar em todas as folhas reservadas (${reservas.length})`)) : null;
        const meu = D().meuCarimbo || null;
        const carimbo = () => meu || A.carimboPadrao(u.nome, cargo.value.trim());
        const $previa = h('div', { class: 'vis-meu-carimbo' });
        const desenharPrevia = () => { $previa.innerHTML = ''; const t = A.tamCarimboPessoal(carimbo()); por($previa, A.carimboSVG(carimbo(), {}, t.w * 1.3, t.h * 1.3)); };
        const editar = async () => {
          const c = await RG.carimboPessoal.editar({ uid: u.uid, nome: u.nome, cargo: cargo.value.trim(), atual: meu });
          if (c) RG.toast('Carimbo salvo. Ele aparece nas próximas assinaturas; as já feitas não mudam.');
        };
        por($painel,
          h('h3', {}, 'Assinar com a senha do sistema'),
          h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Seu carimbo de assinatura'), $previa,
            meu ? null : h('p', { class: 'help' }, 'Você ainda não montou o seu carimbo: vai o nome e o cargo. Monte-o como o de almofada que você usa no papel (nome, cargo, registro).'),
            h('div', { class: 'vis-li-acoes' }, botao(meu ? 'Editar meu carimbo' : 'Montar meu carimbo', editar))),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Assina como (papel)'), papel, h('datalist', { id: 'vis-papeis' }, PAPEIS.map((p) => h('option', { value: p })))),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Cargo'), cargo, h('span', { class: 'help' }, 'Fica no registro da assinatura e na página de conferência.')),
          blocoReservas,
          h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Local do carimbo'), $local,
            h('div', { class: 'vis-li-acoes' }, botao(reservas.length ? 'Voltar aos lugares iniciais' : 'Posição padrão (última folha)', () => { novoFantasma(fantasmaAss(), A.tamCarimboPessoal(carimbo())); atualizarLocal(); }))),
          sb.el, h('div', { class: 'vis-li-acoes vis-botoes-assinar' }, btn, btnIcp), $icpMsg,
          h('p', { class: 'help' }, 'Com a senha: o seu carimbo, com a data e a hora e o código de conferência da assinatura, é desenhado sobre o PDF; o arquivo original não muda. A assinatura entra no selo SHA-256 do trâmite.'),
          icp.campos ? h('p', { class: 'help' }, 'Com o certificado digital (token A3, cartão, A1 ou certificado em nuvem, pelo ',
            h('a', { href: I_DOWNLOAD(), target: '_blank', rel: 'noopener' }, 'Assinador SERPRO'),
            `): a plataforma assina o PDF com o seu certificado e põe o seu carimbo, com “Assinado digitalmente (ICP-Brasil)”, nos ${icp.reservas.length} lugar(es) reservados na montagem, com um só PIN. Cada assinatura é acrescentada ao fim do arquivo e as anteriores continuam válidas. A senha do sistema também é pedida: ela registra a assinatura no processo. `,
            h('a', { href: '#/certificado', target: '_blank', rel: 'noopener' }, 'Testar meu certificado'), '.') : null,
          icp.motivo ? h('div', { class: 'notice warn vis-icp-indisp' }, icp.motivo) : null);
        desenharPrevia();
        const fantasmaAss = () => ({ tipo: 'assinatura', nome: u.nome, papel: papel.value.trim(), cargo: cargo.value.trim(), carimbo: carimbo(), cor: carimbo().cor });
        if (!st.fantasma || st.fantasma.tipo !== 'assinatura') novoFantasma(fantasmaAss(), A.tamCarimboPessoal(carimbo()));
        else trocarCarimboDoFantasma(carimbo());
        atualizarLocal();
        const refletir = () => {
          st.papel = papel.value; st.cargo = cargo.value;
          if (!meu) desenharPrevia();
          if (st.fantasma && st.fantasma.tipo === 'assinatura') { Object.assign(st.fantasma, { papel: papel.value.trim(), cargo: cargo.value.trim() }); trocarCarimboDoFantasma(carimbo()); }
        };
        papel.addEventListener('input', refletir); cargo.addEventListener('input', refletir);
        btn.addEventListener('click', async () => {
          sb.erro.textContent = '';
          if (!sb.senha.value) { sb.erro.textContent = 'Informe a sua senha.'; sb.senha.focus(); return; }
          if (!papel.value.trim()) { sb.erro.textContent = 'Informe o papel em que você assina (ex.: Ordenador de despesa).'; papel.focus(); return; }
          if (!st.fantasma) novoFantasma(fantasmaAss(), A.tamCarimboPessoal(carimbo()));
          if (!st.fantasma) { sb.erro.textContent = 'Aguarde o documento abrir para escolher o local da assinatura.'; return; }
          btn.disabled = true; btn.textContent = 'Assinando…';
          try {
            const r = await F.assinarDocumento(D().f, { arquivo: arq(), papel: papel.value.trim(), cargo: cargo.value.trim(), carimbo: carimbo(), pos: st.fantasma.pos, mais: st.extras.map((e) => e.pos), senha: sb.senha.value, setores: D().setores });
            st.fantasma = null; st.extras = []; st.papel = null; st.cargo = null;
            RG.toast(`Documento assinado. Código de conferência ${A.formatarCodigo(r.codigo)}; selo ${Sel.codigo(r.hash)}.`);
            st.aba = 'assinaturas';
            if (o.aoAgir) o.aoAgir('assinatura');
          } catch (e) { sb.erro.textContent = e.message; btn.disabled = false; btn.textContent = 'Assinar com a senha'; return; }
          desenharPainel();
        });
        if (btnIcp) btnIcp.addEventListener('click', async () => {
          sb.erro.textContent = '';
          $icpMsg.innerHTML = '';
          if (!sb.senha.value) { sb.erro.textContent = 'Informe a sua senha do sistema (ela registra a assinatura no processo).'; sb.senha.focus(); return; }
          if (!papel.value.trim()) { sb.erro.textContent = 'Informe o papel em que você assina (ex.: Ordenador de despesa).'; papel.focus(); return; }
          if (!st.paginas.length) { sb.erro.textContent = 'Aguarde o documento abrir.'; return; }
          btn.disabled = true; btnIcp.disabled = true; st.ocupado = true;
          const prog = (t) => { $icpMsg.innerHTML = ''; por($icpMsg, UI.carregando(t)); };
          try {
            const r = await RG.fluxosIcp.assinar({
              fluxo: () => D().f, raiz: arq(), arquivos: () => D().arquivos || [], usuario: u, papel: papel.value.trim(), cargo: cargo.value.trim(),
              carimbo: carimbo(), senha: sb.senha.value, setores: D().setores, competencia: D().f.competencia || '', progresso: prog,
              confirmar: (corpo, op) => UI.confirmar(corpo, op),
            });
            if (!r) { $icpMsg.innerHTML = ''; por($icpMsg, h('div', { class: 'notice info' }, 'A assinatura foi descartada. O balancete continua como antes.')); btn.disabled = false; btnIcp.disabled = false; st.ocupado = false; return; }
            st.fantasma = null; st.extras = []; st.papel = null; st.cargo = null; st.ocupado = false;
            RG.toast(`Balancete assinado com certificado digital (${r.assinatura.nome || u.nome}). Código de conferência ${A.formatarCodigo(r.codigo)}; selo ${Sel.codigo(r.hash)}.`);
            st.aba = 'assinaturas';
            if (o.aoAgir) o.aoAgir('assinatura');
            desenharPainel();
          } catch (e) {
            st.ocupado = false; btn.disabled = false; btnIcp.disabled = false;
            $icpMsg.innerHTML = '';
            if (e && e.cancelado) { por($icpMsg, h('div', { class: 'notice warn' }, 'Você cancelou na janela do Assinador. Clique em “Assinar com certificado digital” para tentar de novo.')); return; }
            if (e && e.tipo === 'fechado') {
              por($icpMsg, h('div', { class: 'notice warn' }, h('strong', {}, 'O Assinador SERPRO não respondeu neste computador. '),
                'Abra o Assinador (o ícone fica perto do relógio do Windows) e tente de novo. Se ainda não o tem, baixe-o em ', h('a', { href: I_DOWNLOAD(), target: '_blank', rel: 'noopener' }, 'artefatos-assinador.serpro.gov.br'),
                ' (gratuito; a instalação pede permissão de administrador). Se o navegador perguntar sobre o acesso à rede local, clique em Permitir. ', h('a', { href: '#/certificado', target: '_blank', rel: 'noopener' }, 'Testar meu certificado')));
              return;
            }
            if (e && e.tipo === 'autorizar') {
              por($icpMsg, h('div', { class: 'notice warn' }, h('strong', {}, 'O Assinador está aberto, mas o navegador ainda não autorizou a conexão segura com ele. '),
                'Abra ', h('a', { href: RG.icp.URL_VERIFICA, target: '_blank', rel: 'noopener' }, 'Autorizar o Assinador'), ' (nova aba); se não resolver, abra ', h('a', { href: RG.icp.URL_AUTORIZA, target: '_blank', rel: 'noopener' }, RG.icp.URL_AUTORIZA),
                ' e, no aviso de conexão não particular, clique em “Avançado” e “Continuar para 127.0.0.1”. Depois tente de novo.'));
              return;
            }
            por($icpMsg, h('div', { class: 'notice warn' }, h('strong', {}, 'Não foi possível assinar com o certificado. '),
              e && e.resposta ? `O Assinador SERPRO informou: ${e.message}` : (e && e.message) || String(e),
              e && e.resposta ? h('div', { class: 'help' }, 'Confira se o token ou o cartão está conectado e se o PIN está correto.') : null));
          }
        });
      }
      // assinatura ICP-Brasil / gov.br (opcional)
      if (o.anexarVersao && !o.motivo('anexar')) {
        const ent = h('input', { type: 'file', accept: '.pdf,application/pdf', hidden: true });
        const $res = h('div', {});
        ent.addEventListener('change', async () => {
          const file = ent.files[0]; ent.value = '';
          if (!file) return;
          $res.innerHTML = '';
          por($res, h('p', { class: 'help' }, 'Lendo o arquivo e as assinaturas…'));
          try {
            const info = await o.anexarVersao(arq(), file);
            $res.innerHTML = '';
            por($res, RG.pades.resumo(info.pades), h('div', { class: 'notice info' }, `Versão assinada juntada ao processo como “${info.anexo.arquivo}”. Ela será selada no próximo trâmite (por exemplo, ao responder ou encaminhar).`));
          } catch (e) { $res.innerHTML = ''; por($res, h('p', { class: 'n-erro' }, e.message)); }
        });
        por($painel, h('details', { class: 'vis-icp' },
          h('summary', {}, 'Assinar também no gov.br ou com certificado ICP-Brasil (opcional)'),
          h('ol', { class: 'vis-passos' },
            h('li', {}, 'Baixe o PDF com as marcações: ', botao('Baixar PDF para assinar', baixarMarcado)),
            h('li', {}, 'Assine no ', h('a', { href: 'https://assinador.iti.br/', target: '_blank', rel: 'noopener' }, 'assinador gov.br'), ' (conta prata ou ouro) ou no programa do seu certificado ICP-Brasil, sem alterar o PDF depois de assinar.'),
            h('li', {}, 'Junte aqui a versão assinada: ', botao('Escolher o PDF assinado…', () => ent.click()), ent)),
          h('p', { class: 'help' }, 'A plataforma lê as assinaturas do PDF e confere se o conteúdo assinado continua íntegro. A validação oficial é feita no ', h('a', { href: 'https://validar.iti.gov.br/', target: '_blank', rel: 'noopener' }, 'validar.iti.gov.br'), '.'),
          h('p', { class: 'help' }, 'Tem certificado A1, A3 ou em nuvem? ', h('a', { href: '#/certificado', target: '_blank', rel: 'noopener', class: 'link-certificado' }, 'Testar meu certificado digital com o Assinador SERPRO'), ' (abre em outra aba).'),
          $res));
      }
    }

    function painelCarimbos(a) {
      const d = D();
      if (!ehPdf(a)) { por($painel, h('p', { class: 'help' }, 'Só documentos em PDF podem ser carimbados aqui.')); return; }
      const motivo = o.motivo('carimbo');
      if (motivo) { if (st.fantasma) { st.fantasma = null; desenharCamadas(); } por($painel, h('div', { class: 'notice warn' }, motivo)); return; }
      const modelos = (d.modelos || []).filter((m) => m.ativo !== false);
      if (!modelos.length) {
        por($painel, h('p', { class: 'help' }, 'Nenhum modelo de carimbo cadastrado.'),
          N.ehMaster() ? h('p', {}, 'Cadastre os modelos na página ', h('a', { href: '#/carimbos' }, 'Carimbos'), ' (há um botão para instalar RECEBIDO, CONFERIDO, CONFERE COM O ORIGINAL e VISTO).') : h('p', { class: 'help' }, 'Peça ao contador para cadastrar os modelos (página Carimbos).'));
        return;
      }
      const sel = h('select', {}, modelos.map((m) => h('option', { value: m.id }, m.nome)));
      if (st.modeloCarimbo && modelos.some((m) => m.id === st.modeloCarimbo)) sel.value = st.modeloCarimbo;
      const sb = blocoSenha();
      const btn = h('button', { type: 'button', class: 'btn primary' }, 'Carimbar');
      $local = h('p', { class: 'help vis-local' });
      const vars = () => {
        const p = F.montarDiretorio(d.setores, d.ugs).get(u.uid);
        const agora = new Date();
        return {
          data: agora.toLocaleDateString('pt-BR'), hora: agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          nome: u.nome, cargo: cargoPadrao(d), setor: p && p.setores.length ? p.setores[0] : '', processo: F.identificacao(d.f), entidade: d.f.ugNome || '', documento: a.arquivo,
        };
      };
      const resolvido = () => {
        const m = modelos.find((x) => x.id === sel.value) || modelos[0];
        const v = vars();
        return { tipo: 'carimbo', modelo: m.id, nome: u.nome, titulo: A.resolver(m.titulo, v), linhas: (m.linhas || []).map((l) => A.resolver(l, v)).filter(Boolean), cor: corSegura(m.cor), borda: m.borda !== false, qr: !!m.qr, tam: A.tamCarimbo(m) };
      };
      const colocar = () => { const r = resolvido(); st.modeloCarimbo = r.modelo; novoFantasma(r, r.tam); atualizarLocal(); };
      sel.addEventListener('change', colocar);
      por($painel,
        h('h3', {}, 'Aplicar carimbo'),
        h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Modelo'), sel),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Local'), $local, h('div', { class: 'vis-li-acoes' }, botao('Posição padrão', colocar))),
        sb.el, btn,
        h('p', { class: 'help' }, 'O carimbo é registrado no selo do trâmite, com o seu nome e a data, e desenhado sobre o PDF; o arquivo original não muda. Quem o pôs pode retirá-lo (a retirada também fica registrada).'));
      if (!st.fantasma || st.fantasma.tipo !== 'carimbo' || st.fantasma.modelo !== sel.value) colocar();
      atualizarLocal();
      btn.addEventListener('click', async () => {
        sb.erro.textContent = '';
        if (!sb.senha.value) { sb.erro.textContent = 'Informe a sua senha.'; sb.senha.focus(); return; }
        if (!st.fantasma) colocar();
        if (!st.fantasma) { sb.erro.textContent = 'Aguarde o documento abrir para escolher o local do carimbo.'; return; }
        const r = st.fantasma;
        btn.disabled = true; btn.textContent = 'Carimbando…';
        try {
          await F.carimbarDocumento(D().f, { arquivo: arq(), modelo: r.modelo, titulo: r.titulo, linhas: r.linhas, cor: r.cor, borda: r.borda, qr: r.qr, pos: r.pos, cargo: cargoPadrao(D()), senha: sb.senha.value, setores: D().setores });
          st.fantasma = null;
          RG.toast(`Carimbo ${r.titulo} aplicado.`);
          st.aba = 'assinaturas';
          if (o.aoAgir) o.aoAgir('carimbo');
        } catch (e) { sb.erro.textContent = e.message; btn.disabled = false; btn.textContent = 'Carimbar'; return; }
        desenharPainel();
      });
    }

    async function retirar(m) {
      const motivo = h('input', { name: 'motivo', maxlength: 200, placeholder: 'Ex.: aplicado no documento errado' });
      const senha = h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' });
      await UI.dialogo({
        titulo: `Retirar o carimbo ${m.titulo}`,
        corpo: [h('p', {}, 'O carimbo deixa de aparecer no documento. A aplicação e a retirada continuam registradas na tramitação.'),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Motivo (opcional)'), motivo),
          h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Sua senha'), senha)],
        botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Assinar e retirar', valor: 'ok', perigo: true, enviar: true }],
        validar: async (dd) => {
          try { await F.retirarCarimbo(D().f, { seq: m.seq, titulo: m.titulo, motivo: dd.motivo, senha: dd.senha }); } catch (e) { return e.message; }
          RG.toast('Carimbo retirado.');
          return null;
        },
      });
    }

    function painelArquivos(a) {
      const d = D();
      const lista = RG.fluxosPDF.ordenar(d.arquivos);
      por($painel, h('ul', { class: 'vis-lista' }, lista.map((x) => {
        const ms = A.marcasDoArquivo(d.tramites, x.id).filter((m) => !m.repeticao);
        const ass = ms.filter((m) => m.tipo === 'assinatura').length, car = ms.length - ass;
        return h('li', { class: x.id === a.id ? 'atual' : '' },
          h('button', { type: 'button', class: 'link', onclick: () => { if (x.id !== st.aid) { st.aid = x.id; carregar(); } } }, x.arquivo),
          h('div', { class: 'help' }, [kb(x.tamanho), x.tramite != null ? `selado no trâmite ${x.tramite}` : 'aguardando selo',
            ass ? `${ass} assinatura(s)` : '', car ? `${car} carimbo(s)` : '', x.delta ? 'versão assinada com certificado digital' : x.versaoDe ? 'versão assinada fora da plataforma' : ''].filter(Boolean).join(' · ')));
      })));
    }

    // ---------- Baixar e abrir ----------

    function baixarOriginal() { if (st.blob) RG.download(st.blob, arq().arquivo); else RG.toast('O arquivo ainda está sendo aberto.', 'erro'); }
    async function baixarMarcado() {
      const a = arq();
      if (!a || !ehPdf(a)) { RG.toast('Só documentos PDF têm a versão com as marcações.', 'erro'); return; }
      try {
        RG.toast('Montando o PDF com as marcações…');
        const blob = await RG.fluxosPDF.documentoComMarcas(D().f, a, D().tramites, D().arquivos);
        RG.download(blob, a.arquivo.replace(/\.pdf$/i, '') + '-com-marcacoes.pdf');
      } catch (e) { RG.toast('Não foi possível montar o PDF: ' + e.message, 'erro'); }
    }
    function abrirAba() {
      if (!st.blob) { RG.toast('O arquivo ainda está sendo aberto.', 'erro'); return; }
      const url = URL.createObjectURL(st.blob);
      if (!window.open(url, '_blank')) RG.toast('O navegador bloqueou a janela. Permita pop-ups ou use Baixar.', 'erro');
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    }

    function fechar() {
      if (st.fechado) return;
      st.fechado = true;
      document.removeEventListener('keydown', aoTeclar);
      window.removeEventListener('resize', aoRedim);
      if (st.pdf) st.pdf.destroy();
      if (st.img) URL.revokeObjectURL(st.img);
      $raiz.remove();
      if (!document.querySelector('.vis')) document.body.classList.remove('vis-aberto');
      if (foco && foco.focus) try { foco.focus(); } catch (e) { /* ignora */ }
      if (o.aoFechar) o.aoFechar();
    }

    carregar();

    return {
      /** Chamado pela página do processo a cada mudança (trâmites, anexos): redesenha as marcas e o painel informativo. */
      atualizar() {
        if (st.fechado) return;
        if (!arq()) { fechar(); return; }
        desenharCamadas();
        const foco2 = document.activeElement;
        const digitando = foco2 && $painel.contains(foco2) && /INPUT|SELECT|TEXTAREA/.test(foco2.tagName);
        // o carimbo de assinatura da pessoa mudou (editado agora ou em outra aba): a aba Assinar mostra o novo
        const carimbo = JSON.stringify(D().meuCarimbo || null);
        const carimboMudou = carimbo !== st.carimboVisto;
        st.carimboVisto = carimbo;
        if (!digitando && (!['assinar', 'carimbos'].includes(st.aba) || (carimboMudou && st.aba === 'assinar'))) desenharPainel();
      },
      fechar,
      get aberto() { return !st.fechado; },
    };
  }

  RG.visualizador = { abrir, carregarPdfJs, elMarca };
})(window.RG = window.RG || {});
