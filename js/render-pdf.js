/* Geração do arquivo .pdf (biblioteca pdfmake, em vendor/). */
(function (RG) {
  'use strict';

  const NAVY = '#1F3864';
  const BLUE = '#2E5496';
  const MARGIN_X = 56.7; // 2 cm
  const CONTENT_W = 595.28 - 2 * MARGIN_X;
  const PAD = 4;

  // No texto justificado o pdfmake quebra palavras no hífen e insere espaço ("Ressalta- se");
  // o hífen inseparável (U+2011) evita isso.
  const nbHyphen = (s) => String(s).replace(/(\p{L})-(?=\p{L})/gu, '$1‑');

  const inline = (runs) => (runs || []).map((r) => {
    const o = { text: nbHyphen(r.text) };
    if (r.bold) o.bold = true;
    if (r.italic) o.italics = true;
    if (r.pending) o.background = 'yellow';
    return o;
  });

  function tableNode(b) {
    const total = b.columns.reduce((a, c) => a + c.w, 0);
    const n = b.columns.length;
    const avail = CONTENT_W - n * 2 * PAD - (n + 1) * 0.5;
    const widths = b.columns.map((c) => +(avail * c.w / total).toFixed(2));
    const header = b.columns.map((c) => ({ text: c.header, bold: true, color: '#FFFFFF', fillColor: NAVY, alignment: 'center', fontSize: 8.5 }));
    const body = b.rows.map((row, ri) => {
      const fill = row.kind === 'total' ? '#D9E2F3' : (ri % 2 ? '#F2F2F2' : '#FFFFFF');
      return row.cells.map((cell, ci) => {
        if (!cell) return '';
        const col = b.columns[ci] || {};
        const o = {
          text: inline(RG.util.runs(cell.text)),
          alignment: cell.align || col.align || 'left',
          fillColor: cell.rowSpan > 1 ? '#FFFFFF' : fill,
        };
        if (cell.bold || row.kind === 'total') o.bold = true;
        if (cell.colSpan > 1) o.colSpan = cell.colSpan;
        if (cell.rowSpan > 1) o.rowSpan = cell.rowSpan;
        return o;
      });
    });
    const line = () => 0.5;
    const color = () => '#BFBFBF';
    const node = {
      table: { headerRows: 1, dontBreakRows: true, widths, body: [header].concat(body) },
      layout: {
        hLineWidth: line, vLineWidth: line, hLineColor: color, vLineColor: color,
        paddingLeft: () => PAD, paddingRight: () => PAD, paddingTop: () => 2.5, paddingBottom: () => 2.5,
      },
      fontSize: 9,
      lineHeight: 1.05,
      margin: [0, 2, 0, 10],
    };
    // Tabelas curtas não são divididas entre páginas.
    return b.rows.length <= 15 ? { stack: [node], unbreakable: true } : node;
  }

  function coverNode(b) {
    const stack = [];
    const lg = b.logo && b.logo.data ? b.logoPt : null;
    // brasão maior: os vãos da capa encolhem na mesma medida, para ela continuar numa folha só
    const vao = (pt) => pt - RG.builder.recuoCapa(b);
    if (lg) stack.push({ image: b.logo.data, width: lg.w, height: lg.h, alignment: 'center', margin: [0, 0, 0, 14] });
    else stack.push({ text: '', margin: [0, 60, 0, 0] });
    stack.push({ text: b.estado, bold: true, fontSize: 13, color: NAVY });
    if (b.orgaoSuperior) stack.push({ text: b.orgaoSuperior, bold: true, fontSize: 12, color: NAVY, margin: [0, 4, 0, 0] });
    stack.push({ text: b.denominacao, bold: true, fontSize: 15, color: NAVY, margin: [0, 8, 0, 0] });
    stack.push({ text: b.linha1, bold: true, fontSize: 16, margin: [0, vao(130), 0, 4] });
    stack.push({ text: b.linha2, bold: true, fontSize: 14 });
    stack.push({
      margin: [0, vao(120), 0, 6],
      table: { widths: ['*'], body: [[{ text: b.titulo, bold: true, fontSize: 15, color: NAVY, margin: [0, 6, 0, 6] }]] },
      layout: {
        hLineWidth: () => 1.5, vLineWidth: () => 0, hLineColor: () => NAVY,
      },
    });
    if (b.subtitulo) stack.push({ text: inline(RG.util.runs(b.subtitulo)), italics: true, fontSize: 11 });
    if (b.localData) stack.push({ text: b.localData, fontSize: 11, margin: [0, vao(110), 0, 0] });
    return { stack, alignment: 'center' };
  }

  /**
   * o.campos (lista): versão para assinatura digital. Cada linha de assinatura com nome ganha um id e entra na lista
   * ({ id, nome, cargo, largura }); as posições finais vêm do pageBreakBefore (o.posicoes) e as linhas de assinatura
   * seguintes ficam mais afastadas, para o carimbo da assinatura caber acima da linha.
   */
  function definition(doc, o) {
    o = o || {};
    const campos = o.campos || null;
    const posicoes = o.posicoes || {};
    let nAssin = 0;
    const content = [];
    // Títulos aguardam o bloco seguinte para formar um conjunto inquebrável (evita título órfão no pé da página).
    let heads = [];
    const flushHeads = () => {
      if (heads.length) heads[0].headlineLevel = 1;
      content.push(...heads);
      heads = [];
    };
    const emit = (node, groupable) => {
      if (heads.length && groupable) {
        const inner = node.unbreakable && node.stack ? node.stack : [node];
        content.push({ stack: heads.concat(inner), unbreakable: true });
        heads = [];
      } else {
        flushHeads();
        content.push(node);
      }
    };

    for (const b of doc.blocks) {
      switch (b.t) {
        case 'cover': emit(coverNode(b), false); break;
        case 'pagebreak': emit({ text: '', pageBreak: 'after' }, false); break;
        case 'toc': emit({ toc: { title: { text: 'SUMÁRIO', bold: true, fontSize: 14, color: NAVY, margin: [0, 0, 0, 12] } } }, false); break;
        case 'h1':
          heads.push({
            margin: [0, 14, 0, 8],
            table: { widths: ['*'], body: [[{ text: b.text, tocItem: true, tocStyle: { bold: true }, bold: true, color: '#FFFFFF', fillColor: NAVY, fontSize: 12.5, margin: [4, 3, 4, 3] }]] },
            layout: 'noBorders',
          });
          break;
        case 'h2': heads.push({ text: b.text, tocItem: true, tocMargin: [14, 0, 0, 0], bold: true, color: NAVY, fontSize: 12, margin: [0, 10, 0, 5] }); break;
        case 'h3': heads.push({ text: b.text, bold: true, color: BLUE, fontSize: 11, margin: [0, 8, 0, 4] }); break;
        case 'p': emit({ text: inline(b.runs), alignment: b.align || 'justify', margin: [0, 0, 0, 6] }, true); break;
        case 'source': emit({ text: inline(b.runs), italics: true, fontSize: 8.5, color: '#595959', margin: [0, -6, 0, 10] }, true); break;
        case 'ul': emit({ ul: b.items.map((it) => ({ text: inline(it), alignment: 'justify', margin: [0, 0, 0, 3] })), margin: [12, 0, 0, 6] }, b.items.length <= 6); break;
        case 'table': emit(tableNode(b), b.rows.length <= 15); break;
        case 'organograma': {
          const o = RG.organograma.svg(b.modelo);
          emit({
            stack: [
              { text: b.titulo, bold: true, alignment: 'center', fontSize: 10, margin: [0, 4, 0, 6] },
              { svg: o.svg, fit: [595.28 - 2 * MARGIN_X, 620], alignment: 'center' },
            ],
            unbreakable: true, margin: [0, 0, 0, 8],
          }, false);
          break;
        }
        case 'spacer': emit({ text: '', margin: [0, b.h, 0, 0] }, false); break;
        case 'signs': {
          const sign = (a, line, largura) => {
            const linha = { text: line };
            if (campos && String(a.nome || '').trim()) {
              linha.id = `rg-assinatura-${++nAssin}`;
              campos.push({ id: linha.id, nome: String(a.nome).trim(), cargo: String(a.cargo || '').trim(), largura });
            }
            return {
              alignment: 'center',
              stack: [linha, { text: (a.nome || '').toUpperCase(), bold: true, margin: [0, 2, 0, 0] }, { text: a.cargo || '' }],
            };
          };
          const local = b.local ? [{ text: b.local, alignment: 'right', margin: [0, 0, 0, 72] }] : [];
          const linhas = [];
          // Cada linha de assinaturas também tem id: se o grupo for maior que a folha, a linha que se dividiria passa
          // inteira para a seguinte (pageBreakBefore).
          const fileira = (no) => Object.assign(no, { id: `rg-linha-${++nAssin}` });
          if (b.items.length === 1) linhas.push(fileira(sign(b.items[0], '_______________________________________________', CONTENT_W)));
          // Várias assinaturas: duas por linha.
          for (let i = 0; b.items.length > 1 && i < b.items.length; i += 2) {
            const itens = b.items.slice(i, i + 2);
            const pair = itens.map((a) => sign(a, '___________________________________', itens.length === 2 ? (CONTENT_W - 24) / 2 : CONTENT_W));
            const row = pair.length === 2 ? { columns: pair, columnGap: 24 } : pair[0];
            linhas.push(fileira({ stack: [row], margin: [0, i ? (campos ? 66 : 40) : 0, 0, 0] }));
          }
          // Local/data e todas as linhas de assinatura formam um bloco só, para nenhuma assinatura ficar sozinha numa
          // folha. O bloco não é "inquebrável": o pdfmake some com um bloco inquebrável maior que a folha e, dentro dele,
          // informa a posição do bloco, e não a de cada linha (a versão para assinatura precisa dela). Leva um id, e o
          // pageBreakBefore o passa inteiro para a folha seguinte se ele se dividir.
          emit({ id: `rg-bloco-${++nAssin}`, stack: local.concat(linhas) }, false);
          break;
        }
        default: break;
      }
    }
    flushHeads();

    const small = { fontSize: 8, color: '#555555' };
    return {
      pageSize: 'A4',
      pageMargins: [MARGIN_X, 60, MARGIN_X, 62],
      info: { title: doc.title, creator: 'Relatório de Gestão – Anexo II' },
      defaultStyle: { font: 'Roboto', fontSize: 10.5, lineHeight: 1.18 },
      header: (page) => (page === 1 ? null : {
        margin: [MARGIN_X, 26, MARGIN_X, 0],
        stack: [
          Object.assign({ text: doc.header, alignment: 'right' }, small),
          { canvas: [{ type: 'line', x1: 0, y1: 3, x2: CONTENT_W, y2: 3, lineWidth: 0.5, lineColor: '#BFBFBF' }] },
        ],
      }),
      footer: (page, pages) => (page === 1 ? null : {
        margin: [MARGIN_X, 14, MARGIN_X, 0],
        stack: [
          { canvas: [{ type: 'line', x1: 0, y1: 0, x2: CONTENT_W, y2: 0, lineWidth: 0.5, lineColor: '#BFBFBF' }] },
          Object.assign({ text: doc.footer, alignment: 'center', margin: [0, 3, 0, 0] }, small),
          Object.assign({ text: `Página ${page} de ${pages}`, alignment: 'center' }, small),
        ],
      }),
      // Títulos seguidos de tabelas/listas longas (não agrupados) não começam no pé da página, e o bloco de
      // assinaturas (ou, se ele for maior que a folha, a linha de assinaturas) dividido entre duas folhas passa
      // inteiro para a seguinte, se já não começa no alto da folha.
      // (Na versão para assinatura, guarda também a posição das linhas de assinatura: cada nó é avaliado uma vez,
      // e os que vêm antes de uma quebra inserida não mudam de lugar nas passadas seguintes.)
      pageBreakBefore: (node) => {
        if (node.id && node.startPosition) {
          if (campos) posicoes[node.id] = Object.assign({}, node.startPosition);
          if (/^rg-(bloco|linha)-/.test(node.id) && node.pageNumbers.length > 1 && node.startPosition.verticalRatio > 0.02) return true;
        }
        return !!node.headlineLevel && node.startPosition.verticalRatio > 0.85;
      },
      content,
    };
  }

  /** PDF do pdfmake (bytes), antes da conversão em PDF/A. */
  function bruto(doc, o) {
    if (!window.pdfMake) return Promise.reject(new Error('Biblioteca PDF não carregada.'));
    return new Promise((resolve, reject) => {
      try {
        window.pdfMake.createPdf(definition(doc, o)).getBuffer((buf) => resolve(new Uint8Array(buf)));
      } catch (e) {
        reject(e);
      }
    });
  }

  const metadados = (doc) => ({ titulo: doc.title, assunto: 'Relatório de Gestão – Anexo II da Prestação de Contas Anual', criador: 'Relatório de Gestão – Anexo II' });

  /** PDF do relatório em PDF/A-2u (exigência do TCE-MS para os documentos da prestação de contas). */
  async function render(doc) {
    const bytes = await bruto(doc);
    return new Blob([await RG.pdfa.converter(bytes, metadados(doc))], { type: 'application/pdf' });
  }

  /**
   * Versão para assinatura digital (ICP-Brasil): o mesmo PDF/A, com mais espaço entre as linhas de assinatura e um
   * campo de assinatura reservado para cada signatário (pelo nome), acima da última linha em que ele aparece.
   * Devolve { bytes, campos: [{ nome, cargo, pagina, rect }] }.
   */
  async function renderAssinatura(doc) {
    const o = { campos: [], posicoes: {} };
    const bytes = await bruto(doc, o);
    const ALTURA = 841.89;
    const chave = (t) => RG.icp.chaveNome(t);
    const porPessoa = new Map();
    o.campos.forEach((c) => {
      const p = o.posicoes[c.id];
      if (!p) return;
      const w = Math.min(c.largura - 8, RG.icp.CARIMBO_RELATORIO.w);
      const h = RG.icp.CARIMBO_RELATORIO.h;
      const x = p.left + c.largura / 2 - w / 2;
      const base = ALTURA - p.top - 5; // a base do carimbo encosta na linha de assinatura
      porPessoa.set(chave(c.nome), { nome: c.nome, cargo: c.cargo, pagina: p.pageNumber - 1, rect: [x, base, x + w, base + h].map((v) => Math.round(v * 100) / 100) });
    });
    const campos = [...porPessoa.values()];
    const pdf = await window.PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    RG.icp.reservarCampos(pdf, campos);
    RG.pdfa.aplicar(pdf, metadados(doc));
    return { bytes: await RG.pdfa.salvar(pdf), campos };
  }

  RG.renderPDF = render;
  RG.renderPDFAssinatura = renderAssinatura;
  RG.pdfDefinition = definition;
})(window.RG = window.RG || {});
