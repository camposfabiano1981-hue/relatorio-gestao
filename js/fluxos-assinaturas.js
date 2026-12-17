/*
 * Assinaturas e carimbos nos documentos dos processos (modo online), no estilo do FlowDocs.
 *
 *  - Assinatura com a senha: trâmite "assinatura" selado, com o documento (id, nome e SHA-256 do arquivo), o papel de
 *    quem assina (ex.: "Ordenador de despesa"), o local do selo de assinatura na página e um código de conferência.
 *  - Carimbo (RECEBIDO, CONFERIDO, VISTO…): trâmite "carimbo" com o modelo já resolvido (variáveis trocadas pelo
 *    nome, cargo, data…) e o local. O carimbo pode ser retirado por quem o pôs (outro trâmite "carimbo", com remove).
 *  - Pedido de assinatura: vai no envio, no encaminhamento, na resposta ou num trâmite "pedido" (extra.pedidos), por
 *    documento, com os assinantes em ordem (sequencial) ou em qualquer ordem. Quem pode assinar agora é calculado a
 *    partir dos trâmites e gravado em "assinar" no controle (aviso nas caixas).
 *  - Nada altera o arquivo original: as marcações são desenhadas por cima no visualizador e no PDF baixado "com as
 *    marcações" (pdf-lib). O selo é a garantia; a assinatura não é ICP-Brasil (veja o aviso jurídico no CLAUDE.md).
 *  - Conferência pública: conferencias/{código} (12 caracteres), criada no mesmo lote do trâmite; o QR code e o
 *    código no selo de assinatura levam à página #/c/<código>, que qualquer pessoa abre sem login.
 *
 * Posições: { p (página, a partir de 0), x, y, w, h } em pontos, na página como é exibida (com a rotação), origem no
 * canto superior esquerdo.
 */
(function (RG) {
  'use strict';

  const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem I, O, 0 e 1 (32 símbolos)
  const CODIGO_RE = /^[A-HJ-NP-Z2-9]{12}$/;

  const json = (t) => { try { return t ? JSON.parse(t) : {}; } catch (e) { return {}; } };
  const extraDe = (t) => (t && t.extraJSON ? json(t.extraJSON) : {});
  const uniq = (l) => [...new Set(l)];

  /** Código de conferência aleatório (12 caracteres). */
  function novoCodigo() {
    const b = new Uint8Array(12);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => ALFABETO[x & 31]).join('');
  }

  /** "ABCD2345EFGH" → "ABCD-2345-EFGH"; aceita o código digitado com traços, espaços e minúsculas. */
  const formatarCodigo = (c) => String(c || '').replace(/(.{4})(?=.)/g, '$1-');
  const limparCodigo = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const codigoValido = (c) => CODIGO_RE.test(limparCodigo(c));

  /** Endereço da página pública de conferência (o QR code leva a ela). */
  function baseSite() {
    try { return location.origin + location.pathname.replace(/index\.html$/, ''); } catch (e) { return ''; }
  }
  const urlConferencia = (cod) => `${baseSite()}#/c/${limparCodigo(cod)}`;

  // ---------- Pedidos de assinatura e situação ----------

  /** Trâmites cancelados (os pedidos e as marcas deles não valem). */
  function cancelados(tramites) {
    const s = new Set();
    (tramites || []).filter((t) => t.tipo === 'cancelamento').forEach((t) => { try { JSON.parse(t.extraJSON || '[]').forEach((n) => s.add(n)); } catch (e) { /* ignora */ } });
    return s;
  }

  /** Assinaturas registradas: [{ t, a (extra.assina) }]. */
  function assinaturas(tramites) {
    return (tramites || []).filter((t) => t.tipo === 'assinatura').map((t) => ({ t, a: extraDe(t).assina })).filter((x) => x.a && x.a.arquivo);
  }

  /**
   * Pedidos de assinatura do processo, com a situação de cada assinante:
   * [{ seq, por, porNome, em, arquivo, nome, ordem: 'seq'|'livre', itens[{ uid, nome, papel, feita (trâmite) }], agora[uid], concluido }]
   * Vale a assinatura do assinante naquele documento feita a qualquer tempo (antes ou depois do pedido).
   */
  function pedidos(tramites) {
    const canc = cancelados(tramites);
    const ass = assinaturas(tramites);
    const lista = [];
    (tramites || []).forEach((t) => {
      if (canc.has(t.seq)) return;
      (extraDe(t).pedidos || []).forEach((p) => {
        if (!p || !p.arquivo || !Array.isArray(p.assinantes)) return;
        const itens = p.assinantes.map((s) => {
          const f = ass.find((x) => x.a.arquivo === p.arquivo && x.t.uid === s.uid);
          return { uid: s.uid, nome: s.nome, papel: s.papel || '', feita: f ? f.t : null };
        });
        let agora;
        if (p.ordem === 'seq') { const prox = itens.find((i) => !i.feita); agora = prox ? [prox.uid] : []; } else agora = itens.filter((i) => !i.feita).map((i) => i.uid);
        lista.push({ seq: t.seq, por: t.uid, porNome: t.nome, em: t.instante, arquivo: p.arquivo, nome: p.nome || '', ordem: p.ordem === 'seq' ? 'seq' : 'livre', itens, agora, concluido: itens.every((i) => i.feita) });
      });
    });
    return lista;
  }

  /** Quem pode assinar agora (vai para "assinar" no controle): só quem tem acesso ao processo, até 60. */
  function listaAssinar(tramites, acesso) {
    const ac = new Set(acesso || []);
    return uniq([].concat(...pedidos(tramites).map((p) => p.agora))).filter((u) => ac.has(u)).slice(0, 60);
  }

  /** Assinaturas que o usuário pode fazer agora: [{ pedido, arquivo, nome, papel }]. */
  function pendentesDe(tramites, uid) {
    const l = [];
    pedidos(tramites).forEach((p) => {
      if (!p.agora.includes(uid)) return;
      const it = p.itens.find((i) => i.uid === uid);
      if (!l.some((x) => x.arquivo === p.arquivo)) l.push({ pedido: p, arquivo: p.arquivo, nome: p.nome, papel: it ? it.papel : '' });
    });
    return l;
  }

  /** O usuário já assinou este documento? Devolve o trâmite ou null. */
  const assinou = (tramites, aid, uid) => { const x = assinaturas(tramites).find((y) => y.a.arquivo === aid && y.t.uid === uid); return x ? x.t : null; };

  /**
   * Marcas (assinaturas e carimbos vigentes) de um documento, na ordem dos trâmites:
   * [{ tipo, seq, t, uid, nome, cargo, papel, instante, codigo, pos, titulo, linhas, cor, borda, qr }]
   */
  function marcasDoArquivo(tramites, aid) {
    const canc = cancelados(tramites);
    const removidos = new Set();
    (tramites || []).forEach((t) => { if (t.tipo === 'carimbo' && !canc.has(t.seq)) { const r = extraDe(t).remove; if (Number.isInteger(r)) removidos.add(r); } });
    const l = [];
    (tramites || []).forEach((t) => {
      if (canc.has(t.seq) || !['assinatura', 'carimbo'].includes(t.tipo)) return;
      const ex = extraDe(t);
      const m = t.tipo === 'assinatura' ? ex.assina : ex.carimbo;
      if (!m || m.arquivo !== aid || !m.pos) return;
      if (t.tipo === 'carimbo' && removidos.has(t.seq)) return;
      l.push({
        tipo: t.tipo, seq: t.seq, t, uid: t.uid, nome: t.nome, cargo: t.cargo || '', papel: m.papel || '', instante: t.instante, codigo: m.codigo || '',
        pos: m.pos, titulo: m.titulo || '', linhas: m.linhas || [], cor: m.cor || '#1F3864', borda: m.borda !== false, qr: t.tipo === 'assinatura' ? true : !!m.qr,
        modelo: m.modelo || '', sha256: m.sha256 || '',
      });
    });
    return l;
  }

  /** Carimbos retirados (para a lista do visualizador): [{ seq retirado, t (trâmite da retirada) }]. */
  function retiradas(tramites) {
    const canc = cancelados(tramites);
    return (tramites || []).filter((t) => t.tipo === 'carimbo' && !canc.has(t.seq) && Number.isInteger(extraDe(t).remove)).map((t) => ({ seq: extraDe(t).remove, t }));
  }

  // ---------- Modelos de carimbo ----------

  const VARIAVEIS = [
    ['{data}', 'data (dd/mm/aaaa)'], ['{hora}', 'hora (hh:mm)'], ['{nome}', 'nome de quem carimba'], ['{cargo}', 'cargo'],
    ['{setor}', 'setor'], ['{processo}', 'número do processo'], ['{entidade}', 'UG do processo'], ['{documento}', 'nome do documento'],
  ];

  /** Papéis sugeridos para quem assina (o campo é livre). */
  const PAPEIS = ['Ordenador de despesa', 'Contador responsável', 'Gerente de Administração e Finanças', 'Responsável pelo setor', 'Responsável técnico', 'Fiscal do contrato', 'Testemunha'];

  const MODELOS_PADRAO = [
    { id: 'recebido', nome: 'Recebido', titulo: 'RECEBIDO', linhas: ['Em {data} às {hora}', '{nome}', '{cargo}'], cor: '#1F3864', borda: true, qr: false, largura: 150, altura: 62 },
    { id: 'conferido', nome: 'Conferido', titulo: 'CONFERIDO', linhas: ['{nome} – {cargo}', 'Em {data}'], cor: '#1B5E20', borda: true, qr: false, largura: 170, altura: 52 },
    { id: 'confere-original', nome: 'Confere com o original', titulo: 'CONFERE COM O ORIGINAL', linhas: ['{nome} – {cargo}', 'Em {data}'], cor: '#1B5E20', borda: true, qr: false, largura: 190, altura: 52 },
    { id: 'visto', nome: 'Visto', titulo: 'VISTO', linhas: ['{nome}', '{data}'], cor: '#8B0000', borda: true, qr: false, largura: 120, altura: 50 },
  ];

  /** Troca as variáveis do modelo pelos valores. v = { data, hora, nome, cargo, setor, processo, entidade, documento }. */
  function resolver(texto, v) {
    return String(texto || '').replace(/\{(data|hora|nome|cargo|setor|processo|entidade|documento)\}/g, (x, k) => String(v[k] == null ? '' : v[k]))
      .replace(/\s+–\s*$/, '').replace(/^\s*–\s+/, '').trim();
  }

  /** Dimensões padrão (em pontos) do selo de assinatura e de um carimbo. */
  const TAM_ASSINATURA = { w: 214, h: 66 };
  const tamCarimbo = (m) => ({ w: Math.max(60, Math.min(400, Number(m && m.largura) || 160)), h: Math.max(30, Math.min(200, Number(m && m.altura) || 56)) });

  /** Posição padrão: última página, canto inferior esquerdo, sem sobrepor as marcas que já estão lá. */
  function posicaoPadrao(paginas, marcas, tam, ultimaPg) {
    const p = Math.max(0, (ultimaPg != null ? ultimaPg : paginas.length - 1));
    const pg = paginas[p] || { w: 595, h: 842 };
    const m = 36;
    const ocupadas = (marcas || []).filter((x) => x.pos && x.pos.p === p).map((x) => x.pos);
    const livre = (x, y) => !ocupadas.some((o) => x < o.x + o.w && x + tam.w > o.x && y < o.y + o.h && y + tam.h > o.y);
    for (let y = pg.h - m - tam.h; y >= m; y -= tam.h + 6) {
      for (let x = m; x + tam.w <= pg.w - m; x += tam.w + 6) if (livre(x, y)) return { p, x, y, w: tam.w, h: tam.h };
    }
    return { p, x: m, y: Math.max(0, pg.h - m - tam.h), w: tam.w, h: tam.h };
  }

  /** Mantém a posição dentro da página. */
  function limitar(pos, pg) {
    const w = Math.min(pos.w, pg.w), h = Math.min(pos.h, pg.h);
    return { p: pos.p, x: Math.round(Math.max(0, Math.min(pg.w - w, pos.x)) * 10) / 10, y: Math.round(Math.max(0, Math.min(pg.h - h, pos.y)) * 10) / 10, w, h };
  }

  // ---------- QR code (vendor/qrcode.js) ----------

  /** Módulos do QR code: { n, escuro(l, c) }, ou null se a biblioteca não carregou. */
  function qrModulos(texto) {
    if (typeof window.qrcode !== 'function') return null;
    const q = window.qrcode(0, 'L');
    q.addData(String(texto));
    q.make();
    const n = q.getModuleCount();
    return { n, escuro: (l, c) => q.isDark(l, c) };
  }

  /** QR code em SVG (elemento), para a tela. */
  function qrSVG(texto, tam) {
    const ns = 'http://www.w3.org/2000/svg';
    const q = qrModulos(texto);
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'qr');
    if (!q) return svg;
    const n = q.n + 2;
    svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
    if (tam) { svg.setAttribute('width', tam); svg.setAttribute('height', tam); }
    svg.setAttribute('shape-rendering', 'crispEdges');
    const fundo = document.createElementNS(ns, 'rect');
    fundo.setAttribute('width', n); fundo.setAttribute('height', n); fundo.setAttribute('fill', '#fff');
    svg.appendChild(fundo);
    let d = '';
    for (let l = 0; l < q.n; l++) for (let c = 0; c < q.n; c++) if (q.escuro(l, c)) d += `M${c + 1} ${l + 1}h1v1h-1z`;
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d); path.setAttribute('fill', '#000');
    svg.appendChild(path);
    return svg;
  }

  // ---------- Desenho das marcas no PDF (pdf-lib) ----------

  const seguro = (t) => String(t == null ? '' : t).replace(/[‐‑]/g, '-').replace(/[^\x20-\x7E -ÿ–—‘’“”•…]/g, '?');
  const dh = (d) => (d ? new Date(d && d.toDate ? d.toDate() : d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

  function corRGB(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    const v = m ? parseInt(m[1], 16) : 0x1F3864;
    return window.PDFLib.rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
  }

  /** Texto que cabe na largura: reduz o tamanho até o mínimo e, se ainda não couber, corta com reticências. */
  function caber(fonte, texto, tam, largura, minimo) {
    let t = seguro(texto), s = tam;
    while (s > (minimo || 4.5) && fonte.widthOfTextAtSize(t, s) > largura) s -= 0.25;
    while (t.length > 3 && fonte.widthOfTextAtSize(t, s) > largura) t = t.slice(0, -2) + '…';
    return { t: seguro(t), s };
  }

  function desenharQR(page, texto, x, y, lado) {
    const q = qrModulos(texto);
    if (!q) return;
    const { rgb } = window.PDFLib;
    page.drawRectangle({ x, y, width: lado, height: lado, color: rgb(1, 1, 1) });
    const m = lado / (q.n + 2);
    for (let l = 0; l < q.n; l++) {
      let c = 0;
      while (c < q.n) {
        if (!q.escuro(l, c)) { c++; continue; }
        let fim = c;
        while (fim + 1 < q.n && q.escuro(l, fim + 1)) fim++;
        page.drawRectangle({ x: x + (c + 1) * m, y: y + lado - (l + 2) * m, width: (fim - c + 1) * m + 0.02, height: m + 0.02, color: rgb(0, 0, 0) });
        c = fim + 1;
      }
    }
  }

  /**
   * Desenha as marcas de uma página. o = { fonte, negrito, base (y da parte de baixo da área da página original),
   * altura (altura da página exibida) }.
   */
  function desenharMarcas(page, marcas, o) {
    const { rgb } = window.PDFLib;
    (marcas || []).forEach((m) => {
      const { x, w, h } = m.pos;
      const y = o.base + o.altura - m.pos.y - h;
      const cor = corRGB(m.cor);
      if (m.tipo === 'assinatura') {
        page.drawRectangle({ x, y, width: w, height: h, color: rgb(1, 1, 1), opacity: 0.88, borderColor: cor, borderWidth: 0.9 });
        const lado = Math.min(h - 6, 58);
        const url = urlConferencia(m.codigo);
        if (m.codigo) desenharQR(page, url, x + 3, y + (h - lado) / 2, lado);
        const tx = x + (m.codigo ? lado + 7 : 5), larg = w - (tx - x) - 4;
        const linhas = [
          [o.negrito, 'ASSINADO ELETRONICAMENTE', 6.2, cor],
          [o.negrito, m.nome, 7.6, rgb(0, 0, 0)],
          [o.fonte, [m.papel, m.cargo].filter(Boolean).filter((v, i, l) => l.indexOf(v) === i).join(' · '), 6.4, rgb(0.15, 0.15, 0.15)],
          [o.fonte, `em ${dh(m.instante)}`, 6.4, rgb(0.15, 0.15, 0.15)],
          m.codigo ? [o.negrito, `Código ${formatarCodigo(m.codigo)}`, 6.4, cor] : null,
          m.codigo ? [o.fonte, `Conferir: ${url.replace(/^https?:\/\//, '')}`, 5, rgb(0.3, 0.3, 0.3)] : null,
        ].filter((l) => l && String(l[1]).trim());
        const passo = Math.min(9.2, (h - 6) / linhas.length);
        linhas.forEach(([fonte, texto, tam], i) => {
          const r = caber(fonte, texto, Math.min(tam, passo - 0.8), larg);
          page.drawText(r.t, { x: tx, y: y + h - 4 - (i + 1) * passo + 1.6, size: r.s, font: fonte, color: linhas[i][3] });
        });
        return;
      }
      // carimbo
      if (m.borda) {
        page.drawRectangle({ x, y, width: w, height: h, borderColor: cor, borderWidth: 1.4 });
        page.drawRectangle({ x: x + 2.2, y: y + 2.2, width: w - 4.4, height: h - 4.4, borderColor: cor, borderWidth: 0.5 });
      }
      const lado = m.qr && m.codigo ? Math.min(h - 8, 54) : 0;
      if (lado) desenharQR(page, urlConferencia(m.codigo), x + w - lado - 5, y + (h - lado) / 2, lado);
      const larg = w - 10 - (lado ? lado + 4 : 0);
      const cx = x + 5 + larg / 2;
      const linhas = [[o.negrito, m.titulo, 12]].concat((m.linhas || []).map((l) => [o.fonte, l, 7.2]));
      const total = linhas.length;
      const passo = Math.min(13, (h - 8) / Math.max(1, total));
      linhas.forEach(([fonte, texto, tam], i) => {
        if (!String(texto || '').trim()) return;
        const r = caber(fonte, texto, i === 0 ? Math.min(tam, passo) : Math.min(tam, passo - 1.5), larg);
        const lw = fonte.widthOfTextAtSize(r.t, r.s);
        const yy = y + h - 4 - (i + 1) * passo + (passo - r.s) / 2 + 1;
        page.drawText(r.t, { x: cx - lw / 2, y: yy, size: r.s, font: fonte, color: cor });
      });
    });
  }

  RG.assinaturas = {
    novoCodigo, formatarCodigo, limparCodigo, codigoValido, urlConferencia, baseSite,
    cancelados, pedidos, listaAssinar, pendentesDe, assinou, marcasDoArquivo, retiradas,
    PAPEIS, VARIAVEIS, MODELOS_PADRAO, resolver, TAM_ASSINATURA, tamCarimbo, posicaoPadrao, limitar,
    qrModulos, qrSVG, desenharMarcas, dh, extraDe,
  };
})(window.RG = window.RG || {});
