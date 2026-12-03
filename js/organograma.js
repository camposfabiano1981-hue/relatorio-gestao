/* Organograma: desenho em SVG a partir de um modelo estruturado, usado na pré-visualização, no PDF e no DOCX.
   Modelo: { topo, lateral[], assessoria[], grupos[{ titulo, itens[] }], indireta[{ titulo, itens[] }] } (textos simples). */
(function (RG) {
  'use strict';

  const COR = {
    topo: '#1F3864', grupo: '#2E5496', linha: '#8497B0', texto: '#1F2937', borda: '#8EA9DB',
    caixa: '#FFFFFF', assess: '#F7F9FC', indireta: '#F2F2F2', bordaInd: '#A6A6A6', cinza: '#595959',
  };
  const FONTE = 'Roboto, "Segoe UI", Arial, sans-serif';
  const W = 1000, M = 10, GAP = 18, COL_MAX = 330;
  const LH = 1.22; // altura da linha de texto, em múltiplos do corpo

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** Lista de unidades a partir do texto (uma por linha; aceita marcadores "-" ou "•"). */
  const linhas = (txt) => String(txt || '').split(/\r?\n/).map((l) => l.replace(/^\s*[-•*]\s*/, '').trim()).filter(Boolean);

  let ctx2d = null;
  function largura(txt, tam, negrito) {
    try {
      ctx2d = ctx2d || document.createElement('canvas').getContext('2d');
      ctx2d.font = `${negrito ? 'bold ' : ''}${tam}px Arial`;
      return ctx2d.measureText(txt).width * 1.05; // folga para fontes um pouco mais largas que a Arial
    } catch (e) { return txt.length * tam * (negrito ? 0.58 : 0.52); }
  }
  function quebrar(txt, maxW, tam, negrito) {
    const out = [];
    let atual = '';
    for (const p of String(txt).split(/\s+/).filter(Boolean)) {
      const t = atual ? `${atual} ${p}` : p;
      if (!atual || largura(t, tam, negrito) <= maxW) atual = t;
      else { out.push(atual); atual = p; }
    }
    if (atual) out.push(atual);
    return out.length ? out : [''];
  }

  /** Normaliza o modelo e diz se há algo para desenhar. */
  function normalizar(m) {
    const grupos = (m.grupos || []).map((g) => ({ titulo: String(g.titulo || '').trim(), itens: g.itens || [] })).filter((g) => g.titulo || g.itens.length);
    const indireta = (m.indireta || []).map((g) => ({ titulo: String(g.titulo || '').trim(), itens: g.itens || [] })).filter((g) => g.itens.length);
    return { topo: String(m.topo || '').trim(), lateral: m.lateral || [], assessoria: m.assessoria || [], grupos, indireta };
  }
  const temConteudo = (m) => {
    const n = normalizar(m);
    // Só os títulos-padrão das colunas não bastam: exige ao menos uma unidade informada.
    return !!(n.topo && (n.assessoria.length || n.grupos.some((g) => g.itens.length) || n.indireta.length));
  };

  function svg(modelo, opts) {
    const m = normalizar(modelo);
    const fonte = (opts && opts.fonte) || FONTE;
    const ind = m.indireta;
    const GUT = ind.length ? 26 : 0; // corredor à esquerda para a linha de vinculação
    const out = [];
    const caixa = (x, y, w, h, o) => out.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${o.rx == null ? 5 : o.rx}" fill="${o.fill}" stroke="${o.stroke || 'none'}" stroke-width="1.2"${o.dash ? ` stroke-dasharray="${o.dash}"` : ''}/>`);
    const texto = (x, y, ls, tam, cor, negrito, ancora) => ls.forEach((l, i) => out.push(
      `<text x="${x.toFixed(1)}" y="${(y + i * tam * LH).toFixed(1)}" font-family='${fonte}' font-size="${tam}" fill="${cor}"${negrito ? ' font-weight="bold"' : ''} text-anchor="${ancora || 'middle'}">${esc(l)}</text>`));
    const linha = (x1, y1, x2, y2, o) => out.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${COR.linha}" stroke-width="1.6"${o && o.dash ? ' stroke-dasharray="5 4"' : ''}/>`);
    const altura = (txt, w, tam, negrito, pad) => quebrar(txt, w - (pad || 16), tam, negrito).length * tam * LH + 14;
    /** Caixa com texto centralizado; devolve a altura. */
    const bloco = (x, y, w, txt, o) => {
      const tam = o.tam || 14, pad = o.barra ? 26 : 16;
      const ls = quebrar(txt, w - pad, tam, o.negrito);
      const h = Math.max(o.minH || 0, ls.length * tam * LH + 14);
      caixa(x, y, w, h, o);
      if (o.barra) out.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="5" height="${h.toFixed(1)}" rx="2" fill="${o.barra}"/>`);
      texto(x + w / 2 + (o.barra ? 2 : 0), y + (h - ls.length * tam * LH) / 2 + tam * 0.92, ls, tam, o.cor || COR.texto, o.negrito);
      return h;
    };

    const cx = W / 2;
    let y = M;
    // Topo
    const topoW = 300;
    const topoH = bloco(cx - topoW / 2, y, topoW, m.topo, { fill: COR.topo, cor: '#FFFFFF', negrito: true, tam: 20, minH: 52, rx: 7 });
    const topoMeio = y + topoH / 2;
    let fimTopo = y + topoH;
    // Ao lado do topo (vice, conselhos): coluna à direita, ligada em tracejado
    if (m.lateral.length) {
      const lw = 200, lx = cx + topoW / 2 + 54, xc = lx - 22;
      let ly = y;
      const meios = [];
      m.lateral.forEach((t) => {
        const h = Math.max(40, altura(t, lw, 15));
        const yy = m.lateral.length === 1 ? Math.max(M, topoMeio - h / 2) : ly;
        bloco(lx, yy, lw, t, { fill: COR.caixa, stroke: COR.borda, tam: 15, minH: h });
        meios.push(yy + h / 2);
        ly = yy + h + 10;
      });
      linha(cx + topoW / 2, topoMeio, xc, topoMeio, { dash: true });
      if (meios.length > 1) linha(xc, Math.min(topoMeio, meios[0]), xc, meios[meios.length - 1], { dash: true });
      meios.forEach((mm) => linha(xc, mm, lx, mm, { dash: true }));
      fimTopo = Math.max(fimTopo, ly - 10);
    }
    const troncoTop = y + topoH;
    y = fimTopo;

    // Assessoramento e controle: caixas dos dois lados do tronco
    const assW = 330;
    let yA = y + 22;
    for (let i = 0; i < m.assessoria.length; i += 2) {
      const esq = m.assessoria[i], dir = m.assessoria[i + 1];
      const h = Math.max(38, altura(esq, assW, 15), dir ? altura(dir, assW, 15) : 0);
      const meio = yA + h / 2;
      bloco(cx - 40 - assW, yA, assW, esq, { fill: COR.assess, stroke: COR.borda, tam: 15, minH: h });
      linha(cx - 40, meio, cx, meio);
      if (dir) { bloco(cx + 40, yA, assW, dir, { fill: COR.assess, stroke: COR.borda, tam: 15, minH: h }); linha(cx, meio, cx + 40, meio); }
      yA += h + 12;
    }
    y = m.assessoria.length ? yA + 8 : y + 26;

    // Grupos (colunas) pendurados num barramento horizontal
    const n = m.grupos.length;
    if (n) {
      const disp = W - 2 * M - GUT;
      const colW = Math.min(COL_MAX, (disp - (n - 1) * GAP) / n);
      const x0 = M + GUT + (disp - (n * colW + (n - 1) * GAP)) / 2;
      const barraY = y;
      const centros = m.grupos.map((_, i) => x0 + i * (colW + GAP) + colW / 2);
      linha(cx, troncoTop, cx, barraY);
      if (n > 1) linha(Math.min(centros[0], cx), barraY, Math.max(centros[n - 1], cx), barraY);
      let yFim = barraY;
      m.grupos.forEach((gp, i) => {
        const x = x0 + i * (colW + GAP);
        let yy = barraY + 16;
        linha(centros[i], barraY, centros[i], yy);
        if (gp.titulo) {
          yy += bloco(x, yy, colW, gp.titulo, { fill: COR.grupo, cor: '#FFFFFF', negrito: true, tam: 15, minH: 50 });
          // unidades em "pente", à direita de uma linha vertical
          const xL = x + 14, ini = yy;
          let ult = yy;
          gp.itens.forEach((it) => {
            yy += 10;
            const h = Math.max(40, altura(it, colW - 28, 14.5, false, 26));
            linha(xL, yy + h / 2, x + 28, yy + h / 2);
            bloco(x + 28, yy, colW - 28, it, { fill: COR.caixa, stroke: COR.borda, tam: 14.5, minH: h, barra: COR.grupo });
            ult = yy + h / 2;
            yy += h;
          });
          if (gp.itens.length) linha(xL, ini, xL, ult);
        } else {
          // sem título: unidades empilhadas no eixo da coluna
          const alturas = gp.itens.map((it) => Math.max(40, altura(it, colW, 14.5, false, 26)));
          const fim = yy + alturas.reduce((a, h) => a + h + 10, 0) - 10 - alturas[alturas.length - 1] / 2;
          if (gp.itens.length > 1) linha(centros[i], yy, centros[i], fim);
          gp.itens.forEach((it, k) => {
            bloco(x, yy, colW, it, { fill: COR.caixa, stroke: COR.borda, tam: 14.5, minH: alturas[k], barra: COR.grupo });
            yy += alturas[k] + 10;
          });
          yy -= 10;
        }
        yFim = Math.max(yFim, yy);
      });
      y = yFim + 34;
    } else {
      linha(cx, troncoTop, cx, y - 8);
      y += 10;
    }

    // Administração indireta: vinculação em tracejado
    if (ind.length) {
      const rotY = y;
      texto(M + GUT, rotY + 4, ['ADMINISTRAÇÃO INDIRETA – ENTIDADES VINCULADAS'], 14, COR.cinza, true, 'start');
      const xV = M + 6;
      linha(cx - topoW / 2, topoMeio, xV, topoMeio, { dash: true });
      linha(xV, topoMeio, xV, rotY + 31, { dash: true });
      y = rotY + 16;
      const disp = W - 2 * M - GUT - (ind.length - 1) * GAP;
      const tot = ind.reduce((a, b) => a + b.itens.length, 0);
      let x = M + GUT;
      let yMax = y;
      ind.forEach((b, bi) => {
        const w = (disp * b.itens.length) / tot;
        if (bi === 0) linha(xV, y + 15, x, y + 15, { dash: true });
        const hT = bloco(x, y, w, b.titulo || 'Entidades vinculadas', { fill: COR.cinza, cor: '#FFFFFF', negrito: true, tam: 14.5, minH: 34, rx: 4 });
        const cols = Math.max(1, Math.min(b.itens.length, Math.round(w / 205)));
        const cw = (w - (cols - 1) * 10) / cols;
        let yy = y + hT + 10;
        for (let i = 0; i < b.itens.length; i += cols) {
          const fila = b.itens.slice(i, i + cols);
          const h = Math.max(40, ...fila.map((t) => altura(t, cw, 14)));
          const desloc = ((cols - fila.length) * (cw + 10)) / 2; // fila incompleta centralizada
          fila.forEach((t, j) => bloco(x + desloc + j * (cw + 10), yy, cw, t, { fill: COR.indireta, stroke: COR.bordaInd, dash: '4 3', tam: 14, minH: h }));
          yy += h + 10;
        }
        yMax = Math.max(yMax, yy);
        x += w + GAP;
      });
      y = yMax + 6;
    }

    // Legenda (só do que aparece no desenho)
    const yl = y + 14;
    let xl = M;
    const item = (desenho, rotulo) => { desenho(xl); texto(xl + 42, yl + 4, [rotulo], 13, COR.cinza, false, 'start'); xl += 42 + largura(rotulo, 13) + 30; };
    if (n || m.assessoria.length) item((x) => linha(x, yl, x + 34, yl), 'Subordinação');
    if (ind.length || m.lateral.length) item((x) => linha(x, yl, x + 34, yl, { dash: true }), ind.length ? 'Vinculação (administração indireta)' : 'Vinculação');
    if (m.assessoria.length) item((x) => caixa(x + 2, yl - 8, 30, 16, { fill: COR.assess, stroke: COR.borda, rx: 3 }), 'Assessoramento e controle');
    const H = Math.ceil(yl + 14);
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${out.join('')}</svg>`, w: W, h: H };
  }

  /** PNG do desenho (DOCX: imagem de reserva para versões do Word que não exibem SVG). */
  function png(svgTexto, w, h, escala) {
    const k = escala || 2;
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = Math.round(w * k); c.height = Math.round(h * k);
          const g = c.getContext('2d');
          g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((blob) => {
            if (!blob) { reject(new Error('Não foi possível gerar a imagem do organograma.')); return; }
            blob.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject);
          }, 'image/png');
        } catch (e) { reject(e); }
      };
      img.onerror = () => reject(new Error('Não foi possível gerar a imagem do organograma.'));
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgTexto);
    });
  }

  RG.organograma = { svg, png, linhas, temConteudo };
})(window.RG = window.RG || {});
