/*
 * Assinaturas e carimbos nos documentos dos processos (modo online), no estilo do FlowDocs.
 *
 *  - Assinatura com a senha: trâmite "assinatura" selado, com o documento (id, nome e SHA-256 do arquivo), o papel de
 *    quem assina (ex.: "Ordenador de despesa"), o carimbo de assinatura da pessoa (nome, cargo, registro…, como o de
 *    almofada), o local do carimbo na página e um código de conferência.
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
      // assinatura com o carimbo da pessoa (desde 19/12/2026); as anteriores têm o selo “ASSINADO ELETRONICAMENTE”
      const carimbo = t.tipo === 'assinatura' && m.carimbo ? normalizarCarimbo(m.carimbo) : null;
      const marca = {
        tipo: t.tipo, seq: t.seq, t, uid: t.uid, nome: t.nome, cargo: t.cargo || '', papel: m.papel || '', instante: t.instante, codigo: m.codigo || '',
        pos: m.pos, titulo: m.titulo || '', linhas: m.linhas || [], cor: carimbo ? carimbo.cor : (m.cor || '#1F3864'), borda: m.borda !== false,
        qr: t.tipo === 'assinatura' ? (carimbo ? carimbo.qr : true) : !!m.qr, carimbo,
        modelo: m.modelo || '', sha256: m.sha256 || '',
        // assinatura com certificado digital ICP-Brasil (a versão assinada é o anexo m.icp.versao)
        icp: t.tipo === 'assinatura' && m.icp && typeof m.icp === 'object' ? m.icp : null,
      };
      // a mesma assinatura em várias folhas (as reservadas na montagem do balancete): uma marca por folha; as listas
      // mostram só a primeira (repeticao = false), com todas as folhas em marca.folhas
      const mais = t.tipo === 'assinatura' ? posicoesExtras(m.mais) : [];
      marca.folhas = [m.pos.p].concat(mais.map((q) => q.p));
      l.push(marca);
      mais.forEach((q) => l.push(Object.assign({}, marca, { pos: q, repeticao: true })));
    });
    return l;
  }

  /** Posições extras de uma assinatura (extra.assina.mais = [[p, x, y, w, h], …]). */
  function posicoesExtras(mais) {
    if (!Array.isArray(mais)) return [];
    return mais.slice(0, MAX_MAIS).filter((q) => Array.isArray(q) && q.length === 5 && q.every((v) => Number.isFinite(Number(v))))
      .map(([p, x, y, w, h]) => ({ p: Number(p), x: Number(x), y: Number(y), w: Number(w), h: Number(h) }))
      .filter((q) => Number.isInteger(q.p) && q.p >= 0 && q.w > 0 && q.h > 0);
  }
  const MAX_MAIS = 100;
  /** Posições extras compactas para o trâmite (pontos inteiros: cabem no limite de 4000 caracteres do extraJSON). */
  const compactarMais = (l) => (l || []).slice(0, MAX_MAIS).map((q) => [q.p, Math.round(q.x), Math.round(q.y), Math.round(q.w), Math.round(q.h)]);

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

  // ---------- Carimbo de assinatura da pessoa (como o de almofada usado no papel) ----------
  // Cada pessoa monta o seu (nome, cargo, registro…) na página Carimbos; o contador pode montar o de qualquer pessoa.
  // Ao assinar, o carimbo é copiado para o trâmite (extra.assina.carimbo) e entra no selo: o que já foi assinado não
  // muda quando a pessoa altera o carimbo depois.

  const CORES_TINTA = [['#1A3A8F', 'Azul'], ['#111111', 'Preto'], ['#8B0000', 'Vermelho'], ['#1B5E20', 'Verde'], ['#4A148C', 'Roxo']];
  const LETRAS = { p: 7, m: 8.5, g: 10 };
  const TAM_LINHA = { menor: 0.85, normal: 1, maior: 1.2 };
  const BORDAS = { nenhuma: 'Sem borda', simples: 'Simples', dupla: 'Dupla', arredondada: 'Arredondada' };
  const MAX_LINHAS_CARIMBO = 6;
  const tem = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /** Carimbo com valores válidos (venha do servidor, do trâmite ou do editor). */
  function normalizarCarimbo(c) {
    c = c || {};
    const linhas = (Array.isArray(c.linhas) ? c.linhas : []).map((l) => (typeof l === 'string' ? { t: l } : (l || {})))
      .map((l) => ({ t: String(l.t == null ? '' : l.t).replace(/\s+/g, ' ').trim().slice(0, 80), negrito: !!l.negrito, tam: tem(TAM_LINHA, l.tam) ? l.tam : 'normal' }))
      .filter((l) => l.t).slice(0, MAX_LINHAS_CARIMBO);
    const codigo = c.codigo !== false;
    return {
      versao: 1, linhas,
      letra: tem(LETRAS, c.letra) ? c.letra : 'm',
      alinhar: c.alinhar === 'esquerda' ? 'esquerda' : 'centro',
      borda: tem(BORDAS, c.borda) ? c.borda : 'nenhuma',
      cor: /^#[0-9a-fA-F]{6}$/.test(c.cor || '') ? c.cor : CORES_TINTA[0][0],
      fundo: c.fundo !== false,
      linhaAssinatura: c.linhaAssinatura !== false, data: c.data !== false, codigo, qr: codigo && !!c.qr,
      ...(c.compacto ? { compacto: true } : {}),
    };
  }

  /**
   * Carimbo compacto, para o documento que já traz impressos a linha de assinatura, o nome e o cargo (CI, ofício e
   * despacho em papel timbrado): só diz como e quando foi assinado, com o código e o QR code. Usa a cor da tinta do
   * carimbo da pessoa.
   */
  const carimboCompacto = (c) => normalizarCarimbo({ compacto: true, linhas: [], cor: c && c.cor, letra: 'm', alinhar: 'esquerda', borda: 'nenhuma', fundo: false, linhaAssinatura: false, data: true, codigo: true, qr: true });

  /** Carimbo de quem ainda não montou o seu: o nome (em negrito) e o cargo. */
  function carimboPadrao(nome, cargo) {
    return normalizarCarimbo({ linhas: [{ t: nome || 'Nome', negrito: true }, cargo ? { t: cargo } : null].filter(Boolean) });
  }

  /** O mesmo carimbo com o código e o QR code de conferência (as assinaturas do balancete montado levam os dois). */
  const comQr = (c) => Object.assign({}, normalizarCarimbo(c), { codigo: true, qr: true });

  /** O que é gravado (no servidor e no trâmite): só os campos do carimbo. */
  function carimboParaGravar(c) {
    const n = normalizarCarimbo(c);
    return { versao: n.versao, linhas: n.linhas, letra: n.letra, alinhar: n.alinhar, borda: n.borda, cor: n.cor, fundo: n.fundo, linhaAssinatura: n.linhaAssinatura, data: n.data, codigo: n.codigo, qr: n.qr, ...(n.compacto ? { compacto: true } : {}) };
  }

  /** Reduz o tamanho da letra até o texto caber na largura; se ainda não couber, corta com reticências (corta = false: devolve null). */
  function encaixar(medir, t, s, negrito, larg, min, corta) {
    let tam = s;
    while (tam > min && medir(t, tam, negrito) > larg) tam = Math.round((tam - 0.2) * 100) / 100;
    if (medir(t, tam, negrito) <= larg + 0.01) return { t, s: tam };
    if (corta === false) return null;
    let x = t;
    while (x.length > 4 && medir(x + '…', tam, negrito) > larg) x = x.slice(0, -1);
    return { t: x + '…', s: tam };
  }

  const REF_DATA = '00/00/0000, 00:00';
  const REF_COD = 'WWWW-WWWW-WWWW';
  const ALT_LINHA = 1.25;
  // carimbo impresso para assinar à mão: altura em branco para a assinatura e largura mínima (em pontos)
  const ESPACO_MAO = 34, LARGURA_MAO = 160;
  // carimbo compacto: largura do texto e lado do QR code fixos, para o tamanho não depender de como a pessoa assina
  const LARGURA_COMPACTO = 168, QR_COMPACTO = 50;

  /**
   * Desenho do carimbo de assinatura em pontos, com a origem no canto superior esquerdo: { w, h, itens }.
   * info = { instante (da assinatura; na prévia, agora), codigo ('' na prévia), icp (assinatura com certificado: "Assinado digitalmente (ICP-Brasil)"), mao (carimbo impresso
   * no documento, para assinar à mão: espaço em branco sobre a linha de assinatura e só as linhas do carimbo, sem data,
   * código nem QR code) }; medir(texto, tamanho, negrito) devolve a largura em pontos. O tamanho do carimbo é calculado com textos de referência para a data e o código, para a
   * prévia e a assinatura terem o mesmo tamanho; cada texto é reduzido, se preciso, para caber.
   * itens: { tipo: 'texto', t, x, y (linha de base), s, negrito, meio } | { tipo: 'linha', x1, x2, y, e }
   *        | { tipo: 'borda', estilo, x, y, w, h } | { tipo: 'qr', x, y, lado, url, vazio }
   */
  function layoutCarimbo(cOriginal, info, medir) {
    const c = normalizarCarimbo(cOriginal);
    info = info || {};
    const mao = !!info.mao;
    if (mao) { c.data = false; c.codigo = false; c.qr = false; }
    const base = LETRAS[c.letra];
    const pad = c.borda === 'nenhuma' ? 3 : 6;
    const peq = Math.max(5, Math.round(base * 0.68 * 10) / 10);
    const quando = dh(info.instante || new Date());
    const cod = info.codigo ? formatarCodigo(info.codigo) : 'XXXX-XXXX-XXXX';
    const url = urlConferencia(info.codigo || '');
    // assinatura com certificado (ICP-Brasil) × assinatura com a senha do sistema
    const frase = info.icp ? 'Assinado digitalmente (ICP-Brasil)' : 'Assinado eletronicamente';
    const linhas = c.linhas.map((l) => ({ t: l.t, s: Math.round(base * TAM_LINHA[l.tam] * 10) / 10, negrito: l.negrito }));
    if (c.compacto) linhas.splice(0, linhas.length, { t: frase, s: base, negrito: true }, { t: `em ${quando}`, s: Math.round(base * 0.88 * 10) / 10 });
    if (!linhas.length) linhas.push({ t: 'Nome', s: base, negrito: true });
    const topo = c.linhaAssinatura && !mao ? { t: frase + (c.data ? ` em ${quando}` : ''), ref: frase + (c.data ? ` em ${REF_DATA}` : ''), s: peq } : null;
    const rodape = [];
    if (!c.linhaAssinatura && c.data && !c.compacto) rodape.push({ t: `${frase} em ${quando}`, ref: `${frase} em ${REF_DATA}`, s: peq });
    if (c.codigo) rodape.push({ t: `Código de conferência ${cod}`, ref: `Código de conferência ${REF_COD}`, s: peq, negrito: true });
    // o endereço de conferência não define a largura: entra se couber (com o QR code ele não é preciso)
    if (c.codigo && !c.qr) rodape.push({ t: `Conferir em ${url.replace(/^https?:\/\//, '')}`, s: Math.max(4, peq * 0.85), flex: true });
    if (c.compacto && info.icp) rodape.push({ t: 'Validação oficial: validar.iti.gov.br', ref: 'Validação oficial: validar.iti.gov.br', s: peq });

    let tw = Math.max(mao ? LARGURA_MAO : c.compacto ? LARGURA_COMPACTO : 80, ...linhas.map((l) => medir(l.t, l.s, l.negrito)), topo ? medir(topo.ref, topo.s, false) : 0,
      ...rodape.filter((r) => !r.flex).map((r) => medir(r.ref, r.s, !!r.negrito)));
    tw = Math.min(300, Math.ceil(tw + 1));
    let ch = 0;
    if (topo) ch += topo.s * ALT_LINHA + 3.5;
    if (mao) ch += ESPACO_MAO + 3.5;
    linhas.forEach((l) => { ch += l.s * ALT_LINHA; });
    if (rodape.length) ch += 1.5 + rodape.reduce((n, r) => n + r.s * ALT_LINHA, 0);
    const lado = c.qr ? (c.compacto ? QR_COMPACTO : Math.max(34, Math.min(56, ch))) : 0;
    const corpoH = Math.max(ch, lado);
    const w = Math.ceil(pad * 2 + tw + (lado ? lado + 5 : 0));
    const hh = Math.ceil(pad * 2 + corpoH);

    const itens = [];
    if (c.borda !== 'nenhuma') itens.push({ tipo: 'borda', estilo: c.borda, x: 0.7, y: 0.7, w: w - 1.4, h: hh - 1.4 });
    const meio = c.alinhar === 'centro';
    const tx = pad + (meio ? tw / 2 : 0);
    let y = pad + (corpoH - ch) / 2;
    const texto = (t, s, negrito, min, corta) => {
      const r = encaixar(medir, t, s, negrito, tw, min, corta);
      if (r) itens.push({ tipo: 'texto', t: r.t, x: tx, y: y + s * 0.9, s: r.s, negrito: !!negrito, meio });
      y += s * ALT_LINHA;
    };
    const linhaAss = () => {
      const larg = tw * 0.9;
      itens.push({ tipo: 'linha', x1: meio ? tx - larg / 2 : pad, x2: meio ? tx + larg / 2 : pad + larg, y: y + 1, e: 0.6 });
    };
    if (topo) {
      texto(topo.t, topo.s, false, topo.s * 0.7);
      linhaAss();
      y += 3.5;
    }
    if (mao) {
      y += ESPACO_MAO; // em branco: é onde a pessoa assina, à mão
      if (c.linhaAssinatura) linhaAss();
      y += 3.5;
    }
    linhas.forEach((l) => texto(l.t, l.s, l.negrito, l.s * 0.6));
    if (rodape.length) y += 1.5;
    rodape.forEach((r) => texto(r.t, r.s, r.negrito, r.flex ? 3.2 : r.s * 0.7, r.flex ? false : true));
    if (lado) itens.push({ tipo: 'qr', x: pad + tw + 5, y: pad + (corpoH - lado) / 2, lado, url, vazio: !info.codigo });
    return { w, h: hh, itens, c };
  }

  /** Largura do texto na tela (Helvetica/Arial, com as mesmas proporções da fonte do PDF). */
  let ctxMedida = null;
  function medirTela(t, s, negrito) {
    if (!ctxMedida) ctxMedida = document.createElement('canvas').getContext('2d');
    ctxMedida.font = `${negrito ? 'bold ' : ''}${s * 10}px Helvetica, Arial, sans-serif`;
    return ctxMedida.measureText(String(t)).width / 10;
  }

  /** Tamanho do carimbo (em pontos) para a posição na folha. */
  function tamCarimboPessoal(c, opcoes) {
    const L = layoutCarimbo(c, { icp: !!(opcoes && opcoes.icp), mao: !!(opcoes && opcoes.mao) }, medirTela);
    return { w: L.w, h: L.h };
  }

  /** Carimbo de assinatura em SVG (tela): cabe em larguraPx × alturaPx, sem distorcer. */
  function carimboSVG(cOriginal, info, larguraPx, alturaPx) {
    const L = layoutCarimbo(cOriginal, info, medirTela);
    const c = L.c;
    const ns = 'http://www.w3.org/2000/svg';
    const el = (tag, at) => { const e = document.createElementNS(ns, tag); Object.entries(at).forEach(([k, v]) => e.setAttribute(k, String(v))); return e; };
    const svg = el('svg', {
      viewBox: `0 0 ${L.w} ${L.h}`, width: larguraPx || L.w, height: alturaPx || L.h, preserveAspectRatio: 'xMidYMid meet',
      class: 'carimbo-svg', role: 'img', 'aria-label': c.compacto ? 'Marca da assinatura' : 'Carimbo de assinatura: ' + c.linhas.map((l) => l.t).join(', '),
    });
    const raio = c.borda === 'arredondada' ? 6 : 0;
    if (c.fundo) svg.appendChild(el('rect', { x: 0, y: 0, width: L.w, height: L.h, rx: raio, fill: '#fff', 'fill-opacity': 0.82 }));
    L.itens.forEach((it) => {
      if (it.tipo === 'borda') {
        svg.appendChild(el('rect', { x: it.x, y: it.y, width: it.w, height: it.h, rx: raio, fill: 'none', stroke: c.cor, 'stroke-width': it.estilo === 'dupla' ? 1.4 : 1.1 }));
        if (it.estilo === 'dupla') svg.appendChild(el('rect', { x: it.x + 2.2, y: it.y + 2.2, width: it.w - 4.4, height: it.h - 4.4, fill: 'none', stroke: c.cor, 'stroke-width': 0.5 }));
      } else if (it.tipo === 'linha') {
        svg.appendChild(el('line', { x1: it.x1, x2: it.x2, y1: it.y, y2: it.y, stroke: c.cor, 'stroke-width': it.e }));
      } else if (it.tipo === 'texto') {
        const t = el('text', { x: it.x, y: it.y, 'font-size': it.s, 'font-family': 'Helvetica, Arial, sans-serif', 'font-weight': it.negrito ? 'bold' : 'normal', 'text-anchor': it.meio ? 'middle' : 'start', fill: c.cor });
        t.textContent = it.t;
        svg.appendChild(t);
      } else if (it.tipo === 'qr') {
        if (it.vazio) {
          svg.appendChild(el('rect', { x: it.x, y: it.y, width: it.lado, height: it.lado, fill: 'none', stroke: c.cor, 'stroke-width': 0.6, 'stroke-dasharray': '2 2' }));
          const t = el('text', { x: it.x + it.lado / 2, y: it.y + it.lado / 2 + 3, 'font-size': 8, 'text-anchor': 'middle', 'font-family': 'Helvetica, Arial, sans-serif', fill: c.cor });
          t.textContent = 'QR';
          svg.appendChild(t);
        } else {
          const q = qrSVG(it.url);
          [['x', it.x], ['y', it.y], ['width', it.lado], ['height', it.lado]].forEach(([k, v]) => q.setAttribute(k, v));
          svg.appendChild(q);
        }
      }
    });
    return svg;
  }

  /** Contorno de retângulo com cantos arredondados (caminho SVG, para o pdf-lib). */
  function caminhoArredondado(w, h, r) {
    const k = r * 0.5523;
    return `M ${r} 0 L ${w - r} 0 C ${w - r + k} 0 ${w} ${r - k} ${w} ${r} L ${w} ${h - r} C ${w} ${h - r + k} ${w - r + k} ${h} ${w - r} ${h} `
      + `L ${r} ${h} C ${r - k} ${h} 0 ${h - r + k} 0 ${h - r} L 0 ${r} C 0 ${r - k} ${r - k} 0 ${r} 0 Z`;
  }

  /** Desenha o carimbo de assinatura no PDF (pdf-lib), dentro da posição da marca, sem distorcer. */
  function desenharCarimboPessoal(page, m, o) {
    const { rgb } = window.PDFLib;
    const medir = (t, s, negrito) => (negrito ? o.negrito : o.fonte).widthOfTextAtSize(seguro(t), s);
    const L = layoutCarimbo(m.carimbo, { instante: m.instante, codigo: m.codigo, icp: !!m.icp, mao: !!m.mao }, medir);
    const c = L.c;
    const k = Math.min(m.pos.w / L.w, m.pos.h / L.h);
    const ox = m.pos.x + (m.pos.w - L.w * k) / 2;
    const topo = o.base + o.altura - m.pos.y - (m.pos.h - L.h * k) / 2;
    const X = (x) => ox + x * k;
    const Y = (y) => topo - y * k;
    const cor = corRGB(c.cor);
    const raio = c.borda === 'arredondada' ? 6 * k : 0;
    if (c.fundo) {
      if (raio) page.drawSvgPath(caminhoArredondado(L.w * k, L.h * k, raio), { x: X(0), y: Y(0), color: rgb(1, 1, 1), opacity: 0.82 });
      else page.drawRectangle({ x: X(0), y: Y(L.h), width: L.w * k, height: L.h * k, color: rgb(1, 1, 1), opacity: 0.82 });
    }
    L.itens.forEach((it) => {
      if (it.tipo === 'borda') {
        if (raio) page.drawSvgPath(caminhoArredondado(it.w * k, it.h * k, raio), { x: X(it.x), y: Y(it.y), borderColor: cor, borderWidth: 1.1 * k });
        else {
          page.drawRectangle({ x: X(it.x), y: Y(it.y + it.h), width: it.w * k, height: it.h * k, borderColor: cor, borderWidth: (it.estilo === 'dupla' ? 1.4 : 1.1) * k });
          if (it.estilo === 'dupla') page.drawRectangle({ x: X(it.x + 2.2), y: Y(it.y + it.h - 2.2), width: (it.w - 4.4) * k, height: (it.h - 4.4) * k, borderColor: cor, borderWidth: 0.5 * k });
        }
      } else if (it.tipo === 'linha') {
        page.drawLine({ start: { x: X(it.x1), y: Y(it.y) }, end: { x: X(it.x2), y: Y(it.y) }, thickness: it.e * k, color: cor });
      } else if (it.tipo === 'texto') {
        const f = it.negrito ? o.negrito : o.fonte;
        const s = it.s * k;
        const t = seguro(it.t);
        const lw = f.widthOfTextAtSize(t, s);
        page.drawText(t, { x: it.meio ? X(it.x) - lw / 2 : X(it.x), y: Y(it.y), size: s, font: f, color: cor });
      } else if (it.tipo === 'qr' && !it.vazio) {
        desenharQR(page, it.url, X(it.x), Y(it.y + it.lado), it.lado * k);
      }
    });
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
      if (m.tipo === 'assinatura' && m.carimbo) { desenharCarimboPessoal(page, m, o); return; }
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
    cancelados, pedidos, listaAssinar, pendentesDe, assinou, marcasDoArquivo, posicoesExtras, compactarMais, MAX_MAIS, retiradas,
    PAPEIS, VARIAVEIS, MODELOS_PADRAO, resolver, TAM_ASSINATURA, tamCarimbo, posicaoPadrao, limitar,
    qrModulos, qrSVG, desenharMarcas, dh, extraDe,
    CORES_TINTA, LETRAS, TAM_LINHA, BORDAS, MAX_LINHAS_CARIMBO, normalizarCarimbo, carimboPadrao, carimboParaGravar, carimboCompacto, comQr,
    layoutCarimbo, tamCarimboPessoal, carimboSVG, medirTela,
  };
})(window.RG = window.RG || {});
