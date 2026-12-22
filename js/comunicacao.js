/*
 * Comunicações oficiais (CI, ofício e despacho) em papel timbrado: pré-visualização na tela, PDF (pdfmake) e Word
 * (docx). Um só modelo de blocos (blocos()) alimenta as três saídas. O papel timbrado (js/timbrado.js) fornece o
 * cabeçalho (imagem e linhas), o rodapé (imagem esmaecida, setor, página e endereço) e as cores.
 *
 * Estrutura seguida (Manual de Redação da Presidência da República, adaptada ao modelo da Prefeitura):
 *  - CI: título e número, data, De, Para, Assunto, texto, fecho e assinatura;
 *  - ofício: tipo e número, local e data à direita, assunto, destinatário, vocativo, texto, fecho e assinatura;
 *  - despacho: título (com o número, se houver), processo, interessado, assunto, texto, local e data e assinatura.
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const U = RG.util;
  const M = RG.fluxosModelos;
  const T = RG.timbrado;

  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const A4 = { w: 595.28, h: 841.89 }; // pontos
  const MARGEM = 56.7; // 2 cm

  function dataExtenso(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? `${m[3]} de ${MESES[+m[2] - 1]} de ${m[1]}` : '';
  }

  const dh = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
  const paragrafos = (t) => String(t || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);

  // ---------- Modelo de blocos ----------

  /**
   * Blocos do documento. ctx = { selo: { nome, cargo, instante, hash } | null, processo: 'AAAA-N', numero }.
   * ctx.numero (comunicação avulsa) substitui o número digitado: é o número dado no envio, ou "___/AAAA" antes dele.
   * ctx.assinatura: o documento já foi assinado na plataforma ({ nome, instante, codigo, icp, carimbo }, a marca da
   * assinatura): a prévia mostra o carimbo sobre a linha, e o texto do fim diz como foi assinado.
   * Tipos: titulo, numero (tipo e número à esquerda), dir (à direita), campo, linhas, vocativo, par, fecho, assinatura, selo.
   */
  function blocos(d, ctx) {
    ctx = ctx || {};
    const t = M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci;
    const v0 = (k) => String(d[k] == null ? '' : d[k]).trim();
    const v = (k) => (k === 'numero' && ctx.numero != null ? String(ctx.numero).trim() : v0(k));
    const b = [];
    const campo = (rotulo, texto) => { if (String(texto || '').trim()) b.push({ k: 'campo', rotulo, texto: String(texto).trim() }); };
    const dataLocal = () => [v('local'), dataExtenso(d.data)].filter(Boolean).join(', ') + '.';

    if (t.id === 'ci') {
      b.push({ k: 'titulo', texto: `${t.titulo}${v('numero') ? ' Nº ' + v('numero') : ''}` });
      campo('Data', dataExtenso(d.data));
      campo('De', v('de'));
      campo('Para', v('para'));
      campo('Assunto', v('assunto'));
      b.push({ k: 'espaco' });
    } else if (t.id === 'oficio') {
      b.push({ k: 'numero', texto: `${t.rotulo}${v('numero') ? ' nº ' + v('numero') : ''}` });
      b.push({ k: 'dir', texto: dataLocal() });
      campo('Assunto', v('assunto'));
      campo('Ref.', v('referencia'));
      const dest = [v('tratamento'), v('destNome'), v('destCargo'), v('destOrgao'), v('destEndereco')].filter(Boolean);
      if (dest.length) b.push({ k: 'linhas', linhas: dest.map((x, i) => ({ texto: x, negrito: !!v('destNome') && x === v('destNome') && i === dest.indexOf(v('destNome')) })) });
      if (v('vocativo')) b.push({ k: 'vocativo', texto: v('vocativo') });
    } else {
      b.push({ k: 'titulo', texto: `${t.titulo}${v('numero') ? ' Nº ' + v('numero') : ''}` });
      campo(v('refRotulo') || 'Processo nº', v('processo'));
      campo('Interessado', v('interessado'));
      campo('Assunto', v('assunto'));
      b.push({ k: 'espaco' });
    }

    paragrafos(d.texto).forEach((p) => b.push({ k: 'par', texto: p }));
    if (v('fecho')) b.push({ k: 'fecho', texto: v('fecho') });
    if (t.id === 'despacho') b.push({ k: 'dir', texto: dataLocal(), junto: true });
    b.push({ k: 'assinatura', linhas: [v('assNome').toLocaleUpperCase('pt-BR'), v('assCargo'), v('assComplemento')].filter(Boolean) });
    if (ctx.assinatura) {
      const a = ctx.assinatura;
      const cod = a.codigo ? ` Código de conferência ${RG.assinaturas.formatarCodigo(a.codigo)}, em ${RG.assinaturas.urlConferencia(a.codigo).replace(/^https?:\/\//, '')}.` : '';
      b.push({ k: 'selo', texto: a.icp
        ? `Documento assinado com certificado digital ICP-Brasil por ${a.nome} em ${dh(a.instante)}.${cod} O original assinado é o arquivo em PDF; confira a assinatura digital em validar.iti.gov.br.`
        : `Documento assinado eletronicamente, com a senha do sistema, por ${a.nome} em ${dh(a.instante)}.${cod}` });
    } else if (ctx.selo) {
      b.push({
        k: 'selo',
        texto: `Documento selado eletronicamente em ${dh(ctx.selo.instante)} por ${ctx.selo.nome}${ctx.selo.cargo ? ' (' + ctx.selo.cargo + ')' : ''}` +
          `${ctx.processo ? ', no processo ' + ctx.processo : ''}. Selo SHA-256: ${RG.selo.codigo(ctx.selo.hash)}. O selo garante a integridade do conteúdo e a autoria por login e senha; não é assinatura digital ICP-Brasil.`,
      });
    }
    return b;
  }

  // ---------- Pré-visualização (HTML) ----------

  const PX = 96 / 72; // pontos para pixels de tela

  /** Carimbo da assinatura feita na plataforma, sobre a linha de assinatura (como sai no PDF). */
  function carimboNaTela(a) {
    const A = RG.assinaturas;
    const t = A.tamCarimboPessoal(a.carimbo, { icp: !!a.icp });
    return h('div', { class: 'pc-carimbo' }, A.carimboSVG(a.carimbo, { instante: a.instante, codigo: a.codigo, icp: !!a.icp }, t.w * PX, t.h * PX));
  }

  /** Folha em HTML com o timbrado (texto sempre como texto; imagens só PNG/JPEG em data URL). */
  function prever(d, timbradoRaw, ctx) {
    const t = timbradoRaw ? T.normalizar(timbradoRaw) : null;
    const folha = h('div', { class: 'papel', role: 'document', 'aria-label': 'Pré-visualização do documento' });
    if (t && (t.cabImg || t.cabLinhas.length)) {
      const cab = h('div', { class: 'papel-cab' });
      if (t.cabImg) cab.append(h('img', { src: t.cabImg, alt: '', style: `height:${Math.round(t.cabAlt * PX)}px` }));
      cab.append(h('div', { class: 'papel-regua', style: `border-color:${t.corA}` }));
      t.cabLinhas.forEach((x, i) => cab.append(h('div', { class: i === 0 ? 'papel-cab-t' : 'papel-cab-s', style: `color:${i === 0 ? t.corA : t.corB}` }, i === 0 ? x.toLocaleUpperCase('pt-BR') : x)));
      cab.append(h('div', { class: 'papel-regua fina' }));
      folha.append(cab);
    }
    const corpo = h('div', { class: 'papel-corpo' });
    blocos(d, ctx).forEach((x) => {
      switch (x.k) {
        case 'titulo': corpo.append(h('p', { class: 'pc-titulo' }, x.texto)); break;
        case 'numero': corpo.append(h('p', { class: 'pc-numero' }, x.texto)); break;
        case 'dir': corpo.append(h('p', { class: 'pc-dir' }, x.texto)); break;
        case 'campo': corpo.append(h('p', { class: 'pc-campo' }, h('strong', {}, x.rotulo + ': '), x.texto)); break;
        case 'linhas': corpo.append(h('div', { class: 'pc-linhas' }, x.linhas.map((l) => h('div', l.negrito ? { class: 'neg' } : {}, l.texto)))); break;
        case 'vocativo': corpo.append(h('p', { class: 'pc-vocativo' }, x.texto)); break;
        case 'par': corpo.append(h('p', { class: 'pc-par' }, x.texto)); break;
        case 'fecho': corpo.append(h('p', { class: 'pc-fecho' }, x.texto)); break;
        case 'assinatura': corpo.append(h('div', { class: 'pc-assinatura' },
          ctx && ctx.assinatura && ctx.assinatura.carimbo ? carimboNaTela(ctx.assinatura) : null, h('div', { class: 'linha' }, '_________________________________'), x.linhas.map((l, i) => h('div', i === 0 ? { class: 'neg' } : {}, l)))); break;
        case 'selo': corpo.append(h('p', { class: 'pc-selo' }, x.texto)); break;
        case 'espaco': corpo.append(h('div', { class: 'pc-esp' })); break;
        default: break;
      }
    });
    folha.append(corpo);
    if (t && (t.rodImg || t.rodLinhas.length || t.rodNome || t.paginar)) {
      const rod = h('div', { class: 'papel-rod' });
      if (t.rodImg) rod.append(h('img', { class: 'papel-rod-img', src: t.rodImg, alt: '', style: `opacity:${t.rodOpac}` }));
      const txt = h('div', { class: 'papel-rod-txt' }, h('div', { class: 'papel-regua', style: `border-color:${t.corA}` }));
      if (t.rodNome || t.paginar) {
        txt.append(h('div', { class: 'papel-rod-nome' }, t.rodNome ? h('strong', { style: `color:${t.corA}` }, t.rodNome) : null,
          t.paginar ? h('span', {}, `${t.rodNome ? '     |     ' : ''}Página 1 de 1`) : null));
      }
      t.rodLinhas.forEach((x) => txt.append(h('div', { class: 'papel-rod-l' }, x)));
      rod.append(txt);
      folha.append(rod);
    }
    // a folha tem a largura de uma A4 (794 px); em telas estreitas, reduz o conjunto
    const caixa = h('div', { class: 'papel-caixa' }, folha);
    const ajustar = () => { const larg = caixa.clientWidth; if (larg > 0) folha.style.zoom = String(Math.min(1, larg / 794)); };
    if (typeof ResizeObserver === 'function') new ResizeObserver(ajustar).observe(caixa); else setTimeout(ajustar, 0);
    return caixa;
  }

  // ---------- Utilitários de imagem ----------

  function bytesDe(dataUrl) {
    const b64 = String(dataUrl).split(',')[1] || '';
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }

  /** Imagens do timbrado prontas para o PDF e o Word: dimensões e rodapé já esmaecido. */
  async function prepararTimbrado(t) {
    if (!t) return null;
    const r = { t };
    if (t.cabImg) { const d = await T.dimensoes(t.cabImg); r.cab = { url: t.cabImg, wPt: t.cabAlt * d.w / d.h, hPt: t.cabAlt }; }
    if (t.rodImg) {
      const d = await T.dimensoes(t.rodImg);
      r.rod = { url: await T.comOpacidade(t.rodImg, t.rodOpac), wPt: A4.w, hPt: A4.w * d.h / d.w };
    }
    return r;
  }

  const nomeBase = (d, ctx) => {
    const t = M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci;
    const numero = ctx && ctx.numero != null ? ctx.numero : d.numero;
    const n = String(numero || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');
    return `${t.id}${n ? '-' + n : ''}${ctx && ctx.processo ? '-processo-' + ctx.processo : ''}`.toLowerCase();
  };

  /** Data local (AAAA-MM-DD) de um instante. */
  const isoLocal = (x) => { const d = new Date(x); return isNaN(d) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  /**
   * Despacho feito dentro de um processo: o texto é o do trâmite e os demais dados (assunto, interessado, local,
   * assinatura, timbrado e referência ao processo) ficam em extraJSON.despacho; tudo entra no selo do trâmite. O despacho
   * assinado na plataforma leva também a data do documento e o anexo com o PDF assinado (assinado).
   * Devolve os dados no formato da comunicação (tipo despacho), ou null se o trâmite não tem despacho.
   */
  function dadosDespacho(t) {
    let x = null;
    try { x = t && t.extraJSON ? JSON.parse(t.extraJSON).despacho : null; } catch (e) { x = null; }
    if (!x || typeof x !== 'object') return null;
    const s = (k) => String(x[k] == null ? '' : x[k]);
    return {
      versao: 1, tipo: 'despacho', numero: '', data: /^\d{4}-\d{2}-\d{2}$/.test(s('data')) ? s('data') : isoLocal(t.instante), local: s('local'), assunto: s('assunto'),
      processo: s('processo'), refRotulo: s('refRotulo'), interessado: s('interessado'),
      de: '', para: '', tratamento: '', destNome: '', destCargo: '', destOrgao: '', destEndereco: '', vocativo: '', referencia: '',
      texto: String(t.texto || ''), fecho: '', assNome: s('assNome'), assCargo: s('assCargo'), assComplemento: s('assComplemento'),
      timbradoId: s('timbradoId'), assinado: s('assinado'),
    };
  }

  /** Selo de um trâmite no formato usado pelos documentos. */
  const seloDe = (t) => (t ? { nome: t.nome, cargo: t.cargo, instante: t.instante, hash: t.hash } : null);

  // ---------- PDF (pdfmake) ----------

  // No texto justificado o pdfmake quebra palavras no hífen e insere espaço ("Providencie- se");
  // o hífen inseparável (U+2011) evita isso, como em js/render-pdf.js.
  const semQuebraNoHifen = (t) => String(t).replace(/(\p{L})-(?=\p{L})/gu, '$1\u2011');

  const ALT_LINHA_CAB = 14, ALT_LINHA_ROD = 11.5;

  /** Medidas do cabeçalho e do rodapé (em pontos) para reservar o espaço nas margens da página. */
  function medidas(p) {
    const t = p && p.t;
    let topo = MARGEM, base = MARGEM;
    const cab = t && (t.cabImg || t.cabLinhas.length), rod = t && (t.rodImg || t.rodLinhas.length || t.rodNome || t.paginar);
    if (cab) topo = 22 + (p.cab ? p.cab.hPt + 4 : 0) + 10 + t.cabLinhas.length * ALT_LINHA_CAB + 10 + 14;
    if (rod) base = 10 + 8 + ((t.rodNome || t.paginar) ? ALT_LINHA_ROD + 2 : 0) + t.rodLinhas.length * ALT_LINHA_ROD + 22;
    return { topo, base, cab: !!cab, rod: !!rod };
  }

  /**
   * ctx.lugar = { w, h }: versão para assinar na plataforma, com espaço para o carimbo sobre a linha de assinatura; a
   * posição da linha fica em ctx.lugar.linha ({ pageNumber, left, top }) depois de gerado o PDF.
   */
  function definicaoPDF(d, p, ctx) {
    const content = [];
    const bl = blocos(d, ctx);
    const lugar = ctx && ctx.lugar;
    // o fecho, a data do despacho e a assinatura ficam juntos na mesma página
    const iniGrupo = bl.findIndex((x) => x.k === 'fecho' || x.k === 'assinatura' || (x.k === 'dir' && x.junto));
    const grupo = [];
    bl.forEach((x, i) => {
      let nodo = null;
      switch (x.k) {
        case 'titulo': nodo = { text: x.texto, bold: true, alignment: 'center', fontSize: 13, margin: [0, 4, 0, 12] }; break;
        case 'numero': nodo = { text: x.texto, bold: true, margin: [0, 4, 0, 2] }; break;
        case 'dir': nodo = { text: x.texto, alignment: 'right', margin: [0, x.junto ? 10 : 2, 0, x.junto ? 6 : 12] }; break;
        case 'campo': nodo = { text: [{ text: x.rotulo + ': ', bold: true }, x.texto], margin: [0, 0, 0, 4] }; break;
        case 'linhas': nodo = { stack: x.linhas.map((l) => ({ text: l.texto, bold: l.negrito })), margin: [0, 10, 0, 0] }; break;
        case 'vocativo': nodo = { text: x.texto, margin: [0, 14, 0, 10] }; break;
        case 'par': nodo = { text: semQuebraNoHifen(x.texto), alignment: 'justify', leadingIndent: 34, margin: [0, 0, 0, 8] }; break;
        case 'fecho': nodo = { text: x.texto, leadingIndent: 34, margin: [0, 8, 0, 0] }; break;
        case 'assinatura': nodo = {
          stack: [Object.assign({ text: '_________________________________', margin: [0, lugar ? lugar.h + 6 : 36, 0, 0] }, lugar ? { id: 'com-linha' } : {})].concat(x.linhas.map((l, j) => ({ text: l, bold: j === 0 }))),
          margin: [0, 0, 0, 6],
        }; break;
        case 'selo': nodo = { text: x.texto, fontSize: 7.5, color: '#5d6677', margin: [0, 10, 0, 0] }; break;
        case 'espaco': nodo = { text: '', margin: [0, 0, 0, 6] }; break;
        default: break;
      }
      if (!nodo) return;
      if (x.k !== 'selo' && iniGrupo >= 0 && i >= iniGrupo) grupo.push(nodo);
      else if (x.k !== 'selo') content.push(nodo);
    });
    // num bloco "inquebrável" o pdfmake informa a posição do bloco, e não a da linha: na versão para assinar, o bloco leva
    // um id e passa inteiro para a folha seguinte se fosse dividido (pageBreakBefore, como no relatório de gestão)
    if (grupo.length) content.push(lugar ? { id: 'com-bloco', stack: grupo } : { unbreakable: true, stack: grupo });
    const selo = bl.find((x) => x.k === 'selo');
    if (selo) content.push({ text: selo.texto, fontSize: 7.5, color: '#5d6677', margin: [0, 10, 0, 0] });
    if (!content.length) content.push({ text: '' });
    const numero = (ctx && ctx.numero) || d.numero;
    const dd = moldura(p, content, { title: `${(M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci).nome}${numero ? ' ' + numero : ''}` });
    if (lugar) {
      dd.pageBreakBefore = (no) => {
        if (!no.id || !no.startPosition) return false;
        if (no.id === 'com-linha') lugar.linha = Object.assign({}, no.startPosition);
        return no.id === 'com-bloco' && no.pageNumbers.length > 1 && no.startPosition.verticalRatio > 0.02;
      };
    }
    return dd;
  }

  /**
   * Folha A4 em papel timbrado (pdfmake): margens, cabeçalho, rodapé e a imagem do rodapé, em volta do conteúdo dado.
   * Usada pelas comunicações e pela capa do balancete mensal (js/balancete-montagem.js).
   */
  function moldura(p, content, info) {
    const t = p && p.t;
    const med = medidas(p);
    const larguraUtil = A4.w - 2 * MARGEM;
    const regua = (cor, esp) => ({ canvas: [{ type: 'line', x1: 0, y1: 0, x2: larguraUtil, y2: 0, lineWidth: esp, lineColor: cor }] });
    const images = {};
    if (p && p.cab) images.cab = p.cab.url;
    if (p && p.rod) images.rod = p.rod.url;

    const header = med.cab ? { margin: [MARGEM, 22, MARGEM, 0], stack: [].concat(
      p.cab ? [{ image: 'cab', width: p.cab.wPt, height: p.cab.hPt, alignment: 'center', margin: [0, 0, 0, 4] }] : [],
      [Object.assign(regua(t.corA, 1.2), { margin: [0, 2, 0, 6] })],
      t.cabLinhas.map((x, i) => ({ text: i === 0 ? x.toLocaleUpperCase('pt-BR') : x, alignment: 'center', bold: i === 0, color: i === 0 ? t.corA : t.corB, fontSize: i === 0 ? 9.5 : 10, margin: [0, 0, 0, 2] })),
      [Object.assign(regua('#B0BEC5', 0.6), { margin: [0, 6, 0, 0] })]) } : null;

    const footer = med.rod ? (pagina, total) => ({
      margin: [MARGEM, 10, MARGEM, 0],
      stack: [].concat(
        [regua(t.corA, 0.9)],
        (t.rodNome || t.paginar) ? [{
          alignment: 'center', margin: [0, 6, 0, 2], fontSize: 8.5,
          text: [t.rodNome ? { text: t.rodNome, bold: true, color: t.corA } : '', t.paginar ? { text: `${t.rodNome ? '     |     ' : ''}Página ${pagina} de ${total}`, color: '#666666' } : ''].filter((x) => x !== ''),
        }] : [{ text: '', margin: [0, 4, 0, 0] }],
        t.rodLinhas.map((x) => ({ text: x, alignment: 'center', fontSize: 8.5, color: '#333333', margin: [0, 1, 0, 0] }))),
    }) : null;

    const dd = {
      pageSize: 'A4', pageMargins: [MARGEM, med.topo, MARGEM, med.base],
      info: { title: String((info && info.title) || '').slice(0, 200) },
      defaultStyle: { font: 'Roboto', fontSize: 11.5, lineHeight: 1.3 },
      content,
    };
    if (Object.keys(images).length) dd.images = images;
    if (header) dd.header = header;
    if (footer) dd.footer = footer;
    if (p && p.rod) dd.background = () => ({ image: 'rod', width: p.rod.wPt, height: p.rod.hPt, absolutePosition: { x: 0, y: A4.h - p.rod.hPt } });
    return dd;
  }

  /** PDF da comunicação em papel timbrado (Blob). */
  async function pdf(d, timbradoRaw, ctx) {
    if (!window.pdfMake) throw new Error('Biblioteca PDF não carregada.');
    const p = await prepararTimbrado(timbradoRaw ? T.normalizar(timbradoRaw) : null);
    const def = definicaoPDF(d, p, ctx);
    return new Promise((resolve, reject) => {
      try { window.pdfMake.createPdf(def).getBlob(resolve); } catch (e) { reject(e); }
    });
  }

  /**
   * PDF para assinar na plataforma: o mesmo documento, com o lugar do carimbo (tam = { w, h }, em pontos) reservado sobre
   * a linha de assinatura. Devolve { bytes, pos: { p, x, y, w, h } (folha e posição a partir do canto superior esquerdo),
   * folhas }.
   */
  async function pdfParaAssinar(d, timbradoRaw, ctx, tam) {
    if (!window.pdfMake) throw new Error('Biblioteca PDF não carregada.');
    const p = await prepararTimbrado(timbradoRaw ? T.normalizar(timbradoRaw) : null);
    const lugar = { w: tam.w, h: tam.h, linha: null };
    const def = definicaoPDF(d, p, Object.assign({}, ctx, { lugar, selo: null, assinatura: null }));
    const bytes = await new Promise((ok, falha) => {
      try { window.pdfMake.createPdf(def).getBuffer((b) => ok(new Uint8Array(b))); } catch (e) { falha(e); }
    });
    if (!lugar.linha) throw new Error('Não foi possível achar o lugar da assinatura no documento.');
    const r1 = (n) => Math.round(n * 10) / 10;
    return { bytes, pos: { p: lugar.linha.pageNumber - 1, x: r1(lugar.linha.left), y: r1(lugar.linha.top + 8 - tam.h), w: tam.w, h: tam.h } };
  }

  // ---------- Word (docx) ----------

  const hex = (c) => String(c || '#000000').replace('#', '').toUpperCase();
  const FONTE = 'Arial';

  async function docx(d, timbradoRaw, ctx) {
    const D = window.docx;
    if (!D) throw new Error('Biblioteca do Word não carregada.');
    const { Document, Packer, Paragraph, TextRun, AlignmentType, BorderStyle, Header, Footer, PageNumber, ImageRun,
      HorizontalPositionRelativeFrom, VerticalPositionRelativeFrom, VerticalPositionAlign, TextWrappingType } = D;
    const p = await prepararTimbrado(timbradoRaw ? T.normalizar(timbradoRaw) : null);
    const t = p && p.t;
    const px = (pt) => Math.round(pt * PX);
    const imgTipo = (url) => (T.tipoImagem(url) === 'png' ? 'png' : 'jpg');
    const run = (texto, o) => new TextRun(Object.assign({ text: texto, font: FONTE }, o || {}));
    const base = { spacing: { line: 360, lineRule: 'auto', after: 120 } };

    const headers = {}, footers = {};
    if (t && (t.cabImg || t.cabLinhas.length)) {
      const filhos = [];
      if (p.cab) {
        filhos.push(new Paragraph({
          alignment: AlignmentType.CENTER, spacing: { after: 60, line: 240, lineRule: 'auto' },
          // espaçamento de linha explícito: herdando o padrão do documento, o LibreOffice corta a imagem
          children: [new ImageRun({ type: imgTipo(p.cab.url), data: bytesDe(p.cab.url), transformation: { width: px(p.cab.wPt), height: px(p.cab.hPt) } })],
        }));
      }
      filhos.push(new Paragraph({ spacing: { after: 80, line: 240, lineRule: 'auto' }, border: { bottom: { style: BorderStyle.SINGLE, size: 12, space: 4, color: hex(t.corA) } }, children: [] }));
      t.cabLinhas.forEach((x, i) => filhos.push(new Paragraph({
        alignment: AlignmentType.CENTER, spacing: { before: i === 0 ? 60 : 40, after: 40, line: 240, lineRule: 'auto' },
        children: [run(i === 0 ? x.toLocaleUpperCase('pt-BR') : x, { bold: i === 0, color: hex(i === 0 ? t.corA : t.corB), size: i === 0 ? 19 : 21 })],
      })));
      filhos.push(new Paragraph({ spacing: { line: 240, lineRule: 'auto' }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, space: 2, color: 'B0BEC5' } }, children: [] }));
      headers.default = new Header({ children: filhos });
    }
    if (t && (t.rodImg || t.rodLinhas.length || t.rodNome || t.paginar)) {
      const filhos = [];
      const primeiro = [];
      if (p.rod) {
        primeiro.push(new ImageRun({
          type: 'png', data: bytesDe(p.rod.url), transformation: { width: px(A4.w), height: px(p.rod.hPt) },
          floating: {
            horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: 0 },
            verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, align: VerticalPositionAlign.BOTTOM },
            behindDocument: true, allowOverlap: true, wrap: { type: TextWrappingType.NONE },
          },
        }));
      }
      filhos.push(new Paragraph({ spacing: { after: 60, line: 240, lineRule: 'auto' }, border: { top: { style: BorderStyle.SINGLE, size: 8, space: 4, color: hex(t.corA) } }, children: primeiro }));
      if (t.rodNome || t.paginar) {
        const f = [];
        if (t.rodNome) f.push(run(t.rodNome, { bold: true, color: hex(t.corA), size: 17 }));
        if (t.paginar) f.push(run(`${t.rodNome ? '     |     ' : ''}Página `, { color: '666666', size: 17 }), new TextRun({ children: [PageNumber.CURRENT], font: FONTE, color: '666666', size: 17 }),
          run(' de ', { color: '666666', size: 17 }), new TextRun({ children: [PageNumber.TOTAL_PAGES], font: FONTE, color: '666666', size: 17 }));
        filhos.push(new Paragraph({ style: 'RodapeTimbrado', alignment: AlignmentType.CENTER, spacing: { after: 20, line: 240, lineRule: 'auto' }, children: f }));
      }
      t.rodLinhas.forEach((x) => filhos.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, line: 240, lineRule: 'auto' }, children: [run(x, { color: '333333', size: 17 })] })));
      footers.default = new Footer({ children: filhos });
    }

    const corpo = [];
    const bl = blocos(d, ctx);
    const iniGrupo = bl.findIndex((x) => x.k === 'fecho' || x.k === 'assinatura' || (x.k === 'dir' && x.junto));
    bl.forEach((x, i) => {
      const junto = iniGrupo >= 0 && i >= iniGrupo && x.k !== 'selo';
      const manter = junto ? { keepNext: x.k !== 'assinatura', keepLines: true } : {};
      switch (x.k) {
        case 'titulo': corpo.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 240 }, children: [run(x.texto, { bold: true, size: 26 })] })); break;
        case 'numero': corpo.push(new Paragraph({ spacing: { before: 120, after: 40 }, children: [run(x.texto, { bold: true })] })); break;
        case 'dir': corpo.push(new Paragraph(Object.assign({ alignment: AlignmentType.RIGHT, spacing: { before: x.junto ? 200 : 40, after: x.junto ? 120 : 240 } }, manter, { children: [run(x.texto)] }))); break;
        case 'campo': corpo.push(new Paragraph({ spacing: { after: 80 }, children: [run(x.rotulo + ': ', { bold: true }), run(x.texto)] })); break;
        case 'linhas': x.linhas.forEach((l, j) => corpo.push(new Paragraph({ spacing: { before: j === 0 ? 200 : 0, after: 0 }, children: [run(l.texto, { bold: l.negrito })] }))); break;
        case 'vocativo': corpo.push(new Paragraph({ spacing: { before: 280, after: 200 }, children: [run(x.texto)] })); break;
        case 'par': corpo.push(new Paragraph(Object.assign({ alignment: AlignmentType.JUSTIFIED, indent: { firstLine: 709 }, children: [run(x.texto)] }, base))); break;
        case 'fecho': corpo.push(new Paragraph(Object.assign({ indent: { firstLine: 709 }, spacing: { before: 160, after: 0 } }, manter, { children: [run(x.texto)] }))); break;
        case 'assinatura':
          corpo.push(new Paragraph(Object.assign({ spacing: { before: 720, after: 0 } }, { keepNext: true, keepLines: true }, { children: [run('_________________________________')] })));
          x.linhas.forEach((l, j) => corpo.push(new Paragraph({ keepNext: j < x.linhas.length - 1, keepLines: true, spacing: { after: 0 }, children: [run(l, { bold: j === 0 })] })));
          break;
        case 'selo': corpo.push(new Paragraph({ spacing: { before: 280 }, children: [run(x.texto, { size: 15, color: '5D6677' })] })); break;
        case 'espaco': corpo.push(new Paragraph({ spacing: { after: 60 }, children: [] })); break;
        default: break;
      }
    });

    const doc = new Document({
      creator: 'Relatório de Gestão', title: `${(M.TIPOS_COM[d.tipo] || M.TIPOS_COM.ci).nome}${d.numero ? ' ' + d.numero : ''}`,
      // o estilo do rodapé faz os campos de página (número e total) saírem no mesmo tamanho do texto
      styles: {
        default: { document: { run: { font: FONTE, size: 24 } } },
        paragraphStyles: [{ id: 'RodapeTimbrado', name: 'Rodape do timbrado', basedOn: 'Normal', run: { font: FONTE, size: 17, color: '666666' } }],
      },
      sections: [{
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, right: 1134, bottom: 1134, left: 1134, header: 708, footer: 708 } } },
        headers, footers, children: corpo.length ? corpo : [new Paragraph({ children: [] })],
      }],
    });
    return Packer.toBlob(doc);
  }

  RG.comunicacao = { blocos, prever, pdf, pdfParaAssinar, docx, dataExtenso, nomeBase, medidas, definicaoPDF, moldura, prepararTimbrado, dadosDespacho, seloDe, isoLocal };
})(window.RG = window.RG || {});
