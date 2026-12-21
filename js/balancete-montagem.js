/*
 * Montagem do balancete mensal (modo online, Fluxos). O contador escolhe os PDFs extraídos do SCPI e os extratos do
 * banco, com qualquer nome de arquivo; a plataforma:
 *   1. lê o texto de cada PDF (pdf.js) e reconhece o documento pelo conteúdo, conforme o modelo do assunto
 *      (assunto.montagem; sem modelo, MODELO_PADRAO), e o número da conta bancária nos documentos "por conta";
 *   2. separa os arquivos idênticos (mesmo SHA-256) e os repetidos (mesmo texto em todas as folhas), que ficam de fora;
 *   3. ordena pelo modelo, agrupado por tipo: as conciliações de todas as contas, depois os extratos do SCPI, depois
 *      os extratos do banco (conta a conta); os documentos não reconhecidos vão ao fim, sem carimbo;
 *   4. faz a capa em papel timbrado da UG (pdfmake), com o índice das folhas, e junta tudo num PDF (pdf-lib);
 *   5. acha, na última folha de cada relatório que leva carimbo, um espaço livre para os carimbos do ordenador de
 *      despesa e do contador (desenha a folha num canvas e procura uma área sem tinta) e grava essas posições no anexo
 *      (reservas). A capa, os extratos bancários e os outros documentos não recebem carimbo.
 * Nada é enviado a servidor durante a montagem; o PDF montado é juntado ao processo como um anexo comum (até 10 MB).
 *
 * RG.balancete = { MODELO_PADRAO, normalizarModelo, chave, lerArquivo, organizar, conferir, montar, previa, ... }
 */
(function (RG) {
  'use strict';

  const CARIMBOS = { ultima: 'Última folha', todas: 'Todas as folhas', nenhum: 'Sem carimbo' };
  const MAX_DOCS_MODELO = 40;
  const MAX_ARQUIVOS = 80;
  const MAX_BYTES_MONTADO = 10500000; // limite do anexo do balancete (regras do Firestore)
  const MAX_POSICOES = 100; // posições reservadas por pessoa (a assinatura leva até 100 folhas: RG.assinaturas.MAX_MAIS)

  /**
   * Modelo do balancete de Corumbá (UG com uma conta; com várias contas, os documentos "por conta" se repetem).
   * reconhecer: alternativas; numa alternativa, os termos separados por "+" precisam aparecer todos na 1ª folha.
   * junto: fica junto do documento anterior, conta a conta (extrato de investimentos e de conta corrente do banco).
   */
  const MODELO_PADRAO = {
    versao: 1,
    documentos: [
      { id: 'disponibilidade', nome: 'Disponibilidade financeira', reconhecer: ['DISPONIBILIDADE FINANCEIRA'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'conciliacao', nome: 'Folha de conciliação bancária', reconhecer: ['FOLHA DE CONCILIAÇÃO BANCÁRIA', 'CONCILIAÇÃO BANCÁRIA'], porConta: true, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'extrato_scpi', nome: 'Extrato bancário do período (SCPI)', reconhecer: ['EXTRATO BANCÁRIO DO PERÍODO'], porConta: true, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'extrato_investimentos', nome: 'Extrato de investimentos (banco)', reconhecer: ['INVESTIMENTOS FUNDOS', 'EXTRATO + INVESTIMENTO'], porConta: true, junto: false, carimbo: 'nenhum', obrigatorio: false },
      { id: 'extrato_cc', nome: 'Extrato de conta corrente (banco)', reconhecer: ['EXTRATO DE CONTA CORRENTE', 'EXTRATO DE CONTA'], porConta: true, junto: true, carimbo: 'nenhum', obrigatorio: true },
      { id: 'receita', nome: 'Comparativo da receita orçada com a arrecadada', reconhecer: ['COMPARATIVO DA RECEITA ORÇADA'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'fin_paga', nome: 'Balancete financeiro – despesa paga', reconhecer: ['BALANCETE FINANCEIRO + DESPESA PAGA'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'fin_empenhada', nome: 'Balancete financeiro – despesa empenhada', reconhecer: ['BALANCETE FINANCEIRO + DESPESA EMPENHADA'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'sintetico_despesa', nome: 'Balancete sintético da despesa', reconhecer: ['BALANCETE SINTÉTICO DA DESPESA'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'despesa_autorizada', nome: 'Comparativo da despesa autorizada/realizada', reconhecer: ['COMPARATIVO DA DESPESA AUTORIZADA'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'ordens_pagamento', nome: 'Listagem das ordens de pagamento', reconhecer: ['LISTAGEM DAS ORDENS DE PAGAMENTO'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
      { id: 'balancete_isolado', nome: 'Balancete isolado (contas contábeis)', reconhecer: ['BALANCETE ISOLADO'], porConta: false, junto: false, carimbo: 'ultima', obrigatorio: true },
    ],
  };
  const OUTROS = { id: 'outros', nome: 'Outros documentos', reconhecer: [], porConta: false, junto: false, carimbo: 'nenhum', obrigatorio: false };

  // ---------- Modelo ----------

  const txt = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  const idDe = (nome) => txt(nome, 60).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'doc';

  /** Modelo com valores válidos (venha do assunto, do editor ou do padrão). */
  function normalizarModelo(m) {
    const fonte = m && Array.isArray(m.documentos) && m.documentos.length ? m.documentos : MODELO_PADRAO.documentos;
    const usados = new Set(['outros']);
    const documentos = [];
    fonte.slice(0, MAX_DOCS_MODELO).forEach((d, i) => {
      d = d || {};
      const nome = txt(d.nome, 120);
      if (!nome) return;
      let id = /^[a-z0-9_]{1,40}$/.test(d.id || '') ? d.id : idDe(nome);
      while (usados.has(id)) id = `${id.slice(0, 36)}_${i}`;
      usados.add(id);
      const reconhecer = (Array.isArray(d.reconhecer) ? d.reconhecer : String(d.reconhecer || '').split('\n'))
        .map((x) => txt(x, 200)).filter((x) => chave(x)).slice(0, 8);
      documentos.push({
        id, nome, reconhecer,
        porConta: !!d.porConta, junto: !!d.junto && documentos.length > 0,
        carimbo: Object.prototype.hasOwnProperty.call(CARIMBOS, d.carimbo) ? d.carimbo : 'ultima',
        obrigatorio: !!d.obrigatorio,
      });
    });
    return { versao: 1, documentos };
  }

  // ---------- Texto ----------

  /** Chave de comparação: sem acentos, maiúsculas, só letras e algarismos ("Conciliação Bancária" → "CONCILIACAOBANCARIA"). */
  const chave = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
  /** Texto sem acentos, em maiúsculas e com os espaços normalizados (mantém a pontuação: "C/C 12345-6"). */
  const plano = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

  /** Termos de uma alternativa de reconhecimento ("BALANCETE FINANCEIRO + DESPESA PAGA" → 2 termos). */
  const termos = (alt) => String(alt || '').split('+').map(chave).filter(Boolean);

  /**
   * Tipo do documento pelo texto da 1ª folha: vence a alternativa mais específica (soma do tamanho dos termos).
   * Devolve { id, pontos, empate: [ids] } (id 'outros' quando nada combina).
   */
  function reconhecer(textoChave, modelo) {
    let melhor = { id: OUTROS.id, pontos: 0, empate: [] };
    modelo.documentos.forEach((d) => {
      let pts = 0;
      d.reconhecer.forEach((alt) => {
        const ts = termos(alt);
        if (ts.length && ts.every((t) => textoChave.includes(t))) pts = Math.max(pts, ts.reduce((n, t) => n + t.length, 0));
      });
      if (!pts) return;
      if (pts > melhor.pontos) melhor = { id: d.id, pontos: pts, empate: [] };
      else if (pts === melhor.pontos) melhor.empate.push(d.id);
    });
    return melhor;
  }

  /**
   * Número da conta bancária (ex.: "12345-6"): o primeiro número com dígito verificador logo depois de "C/C",
   * "CONTA CORRENTE" ou "CONTA" (até 45 caracteres adiante); vence o que mais aparece na folha.
   */
  function contaDoTexto(t) {
    const s = plano(t);
    const cont = new Map();
    const re = /C\/C|CONTA CORRENTE|CONTA/g;
    let m;
    while ((m = re.exec(s))) {
      const janela = s.slice(m.index + m[0].length, m.index + m[0].length + 45);
      const n = /(\d[\d.]{2,14})\s?-\s?([0-9X])(?![0-9])/.exec(janela);
      if (!n) continue;
      const k = normalizarConta(`${n[1]}-${n[2]}`);
      if (k) cont.set(k, (cont.get(k) || 0) + 1);
    }
    let melhor = '', vezes = 0;
    cont.forEach((v, k) => { if (v > vezes) { melhor = k; vezes = v; } });
    return melhor;
  }

  /** Conta no formato "12345-6" (sem pontos e zeros à esquerda); '' se não parece uma conta. */
  function normalizarConta(c) {
    const m = /^\s*([\d.]+)\s*-?\s*([0-9Xx])\s*$/.exec(String(c || ''));
    if (!m) return '';
    const n = m[1].replace(/\./g, '').replace(/^0+(?=\d)/, '');
    return n.length >= 1 && n.length <= 14 ? `${n}-${m[2].toUpperCase()}` : '';
  }
  const numeroConta = (c) => { const n = parseInt(String(c || '').replace(/\D/g, ''), 10); return Number.isFinite(n) ? n : Infinity; };

  // ---------- Leitura dos arquivos ----------

  const MESES = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];
  const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  async function sha256(bytes) { return hex(await crypto.subtle.digest('SHA-256', bytes)); }

  let seq = 0;
  /**
   * Lê um arquivo PDF (File ou { name, bytes }): bytes, SHA-256, folhas (tamanho na orientação exibida), texto de cada
   * folha e o documento aberto no pdf.js e no pdf-lib (para a junção e o espaço dos carimbos).
   * Um PDF protegido por senha ou que não abre volta com { erro }.
   */
  async function lerArquivo(arq) {
    const nome = String(arq.name || arq.nome || 'documento.pdf');
    // atenção: no Chrome recente o File tem o método bytes(); por isso confere o tipo em vez de testar arq.bytes
    const dado = arq.bytes;
    const bytes = dado instanceof Uint8Array || dado instanceof ArrayBuffer ? new Uint8Array(dado) : new Uint8Array(await arq.arrayBuffer());
    const item = { id: `a${++seq}`, nome, tamanho: bytes.length, bytes, sha256: await sha256(bytes), folhas: [], textos: [], tipoAuto: OUTROS.id, conta: '', contaAuto: '', incluir: true };
    if (!String.fromCharCode.apply(null, bytes.subarray(0, Math.min(1024, bytes.length))).includes('%PDF-')) {
      item.erro = 'não é um PDF'; item.incluir = false; return item;
    }
    try {
      item.lib = await window.PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    } catch (e) {
      item.erro = /encrypt/i.test(String(e && (e.name || e.message))) ? 'PDF protegido por senha: salve uma cópia sem proteção e escolha-a de novo' : 'o PDF não pôde ser aberto';
      item.incluir = false;
      return item;
    }
    try {
      const lib = await RG.visualizador.carregarPdfJs();
      item.pdfjs = await lib.getDocument({ data: bytes.slice() }).promise;
      for (let i = 1; i <= item.pdfjs.numPages; i++) {
        const pg = await item.pdfjs.getPage(i);
        const vp = pg.getViewport({ scale: 1 });
        item.folhas.push({ w: vp.width, h: vp.height });
        const tc = await pg.getTextContent();
        item.textos.push(tc.items.map((x) => x.str).join(' '));
      }
    } catch (e) {
      item.erro = 'não foi possível ler o texto do PDF'; item.incluir = false;
      return item;
    }
    item.chave1 = chave(item.textos[0] || '');
    item.chaveTudo = item.textos.map(chave).join('|');
    item.semTexto = !item.textos.some((t) => chave(t).length > 20);
    return item;
  }

  /** Reconhece o tipo e a conta de cada item pelo modelo (o que a pessoa escolheu à mão é mantido). */
  function reconhecerTodos(itens, modelo) {
    itens.forEach((it) => {
      if (it.erro) return;
      const r = reconhecer(it.chave1 || '', modelo);
      it.tipoAuto = r.id;
      it.empate = r.empate;
      it.contaAuto = contaDoTexto(it.textos[0] || '') || contaDoTexto(it.textos.join(' '));
      if (!it.tipoManual) it.tipo = it.tipoAuto;
      if (!it.contaManual) it.conta = it.contaAuto;
    });
  }

  /** Marca os arquivos idênticos (mesmo SHA-256) e os repetidos (mesmo texto em todas as folhas). */
  function marcarRepetidos(itens) {
    const porHash = new Map(), porTexto = new Map();
    // o que fica é o primeiro pelo nome do arquivo ("10.pdf" antes de "11.pdf"), qualquer que seja a ordem da escolha
    itens.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' })).forEach((it) => {
      it.identico = null; it.repetido = null;
      if (!it.incluirManual) it.incluir = !it.erro;
      if (it.erro) return;
      if (porHash.has(it.sha256)) { it.identico = porHash.get(it.sha256); if (!it.incluirManual) it.incluir = false; return; }
      porHash.set(it.sha256, it.id);
      if (!it.semTexto && it.chaveTudo) {
        if (porTexto.has(it.chaveTudo)) { it.repetido = porTexto.get(it.chaveTudo); if (!it.incluirManual) it.incluir = false; return; }
        porTexto.set(it.chaveTudo, it.id);
      }
    });
  }

  // ---------- Ordem ----------

  const docDoModelo = (modelo, id) => modelo.documentos.find((d) => d.id === id) || OUTROS;

  /**
   * Itens incluídos na ordem do balancete: pelo modelo, agrupado por tipo; os documentos "junto" ficam com o anterior,
   * conta a conta; os não reconhecidos vão ao fim, na ordem em que foram escolhidos.
   */
  function organizar(itens, modelo) {
    const grupoDe = [];
    modelo.documentos.forEach((d, i) => { grupoDe[i] = d.junto && i > 0 ? grupoDe[i - 1] : i; });
    const idx = (id) => { const i = modelo.documentos.findIndex((d) => d.id === id); return i < 0 ? Infinity : i; };
    const natural = (a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' });
    const ordem = itens.map((it, k) => ({ it, k })).filter((x) => x.it.incluir && !x.it.erro);
    ordem.sort((a, b) => {
      const ia = idx(a.it.tipo), ib = idx(b.it.tipo);
      const ga = ia === Infinity ? Infinity : grupoDe[ia], gb = ib === Infinity ? Infinity : grupoDe[ib];
      if (ga !== gb) return ga < gb ? -1 : 1;
      if (ga === Infinity) return a.k - b.k;
      const da = docDoModelo(modelo, a.it.tipo), db = docDoModelo(modelo, b.it.tipo);
      const ca = da.porConta ? numeroConta(a.it.conta) : 0, cb = db.porConta ? numeroConta(b.it.conta) : 0;
      if (ca !== cb) return ca < cb ? -1 : 1;
      if (ia !== ib) return ia - ib;
      return natural(a.it, b.it) || a.k - b.k;
    });
    return ordem.map((x) => x.it);
  }

  // ---------- Conferência ----------

  /**
   * Meses citados no texto das duas primeiras folhas ("30/11/2026", "11/2026", "NOVEMBRO DE 2026", "NOVEMBRO/2026"),
   * como números AAAA*12+MM.
   */
  function mesesCitados(it) {
    const t = plano(it.textos.slice(0, 2).join(' '));
    const l = new Set();
    let m;
    const re1 = /(?:^|[^\d])(?:\d{1,2}\/)?(0?[1-9]|1[0-2])\/(20\d\d)(?!\d)/g;
    while ((m = re1.exec(t))) l.add(Number(m[2]) * 12 + Number(m[1]));
    const re2 = new RegExp(`(${MESES.join('|')})\\s*(?:DE|\\/)?\\s*(20\\d\\d)`, 'g');
    while ((m = re2.exec(t))) l.add(Number(m[2]) * 12 + MESES.indexOf(m[1]) + 1);
    return l;
  }

  /**
   * O documento parece de um mês anterior à competência: cita só meses anteriores a ela (e talvez posteriores, como a
   * data em que foi emitido). Documentos sem mês (o comparativo anual da receita) ou que citam a competência passam.
   */
  function deOutroMes(it, competencia) {
    const m = /^(\d{4})-(\d{2})$/.exec(competencia || '');
    if (!m) return null;
    const alvo = Number(m[1]) * 12 + Number(m[2]);
    const l = mesesCitados(it);
    if (l.has(alvo)) return null;
    const antes = Array.from(l).filter((x) => x < alvo);
    if (!antes.length) return null;
    const x = Math.max(...antes);
    const mes = ((x - 1) % 12) + 1, ano = Math.floor((x - 1) / 12);
    return `${MESES_EXT[mes - 1]} de ${ano}`;
  }

  /** Avisos da montagem: [{ nivel: 'erro' | 'alerta' | 'info', texto }]. */
  function conferir(itens, modelo, ctx) {
    ctx = ctx || {};
    const av = [];
    const ok = itens.filter((it) => !it.erro && it.incluir);
    itens.filter((it) => it.erro).forEach((it) => av.push({ nivel: 'erro', texto: `“${it.nome}”: ${it.erro}. Ele fica de fora.` }));
    itens.filter((it) => it.identico).forEach((it) => av.push({ nivel: 'info', texto: `“${it.nome}” é idêntico a “${nomeDe(itens, it.identico)}”${it.incluir ? ' e foi incluído mesmo assim' : ' e fica de fora'}.` }));
    itens.filter((it) => it.repetido).forEach((it) => av.push({ nivel: 'alerta', texto: `“${it.nome}” tem o mesmo texto de “${nomeDe(itens, it.repetido)}” (documento repetido)${it.incluir ? ' e foi incluído mesmo assim' : ' e fica de fora'}.` }));
    if (!ok.length) { av.push({ nivel: 'erro', texto: 'Nenhum documento para montar.' }); return av; }
    const contas = new Set(ok.filter((it) => docDoModelo(modelo, it.tipo).porConta && it.conta).map((it) => it.conta));
    modelo.documentos.forEach((d) => {
      const deste = ok.filter((it) => it.tipo === d.id);
      if (d.obrigatorio && !deste.length) av.push({ nivel: 'alerta', texto: `Falta: ${d.nome}.` });
      if (d.porConta) {
        deste.filter((it) => !it.conta).forEach((it) => av.push({ nivel: 'alerta', texto: `Não achei o número da conta em “${it.nome}” (${d.nome}): informe-o na tabela.` }));
        if (d.obrigatorio && deste.length) contas.forEach((c) => { if (!deste.some((it) => it.conta === c)) av.push({ nivel: 'alerta', texto: `Conta ${c}: falta ${d.nome}.` }); });
      } else if (deste.length > 1) av.push({ nivel: 'alerta', texto: `Há ${deste.length} documentos do tipo “${d.nome}”: confira se algum está sobrando.` });
    });
    ok.filter((it) => it.empate && it.empate.length && !it.tipoManual).forEach((it) => av.push({ nivel: 'alerta', texto: `“${it.nome}” combina com mais de um tipo do modelo; confira o tipo escolhido.` }));
    ok.filter((it) => it.semTexto).forEach((it) => av.push({ nivel: 'alerta', texto: `“${it.nome}” não tem texto (parece digitalizado): escolha o tipo na tabela.` }));
    const outros = ok.filter((it) => it.tipo === OUTROS.id);
    if (outros.length) av.push({ nivel: 'info', texto: `${outros.length} documento(s) não reconhecido(s) vão ao fim, como “Outros documentos”, sem carimbo: ${outros.map((it) => `“${it.nome}”`).join(', ')}.` });
    if (ctx.competencia) ok.forEach((it) => { const o = deOutroMes(it, ctx.competencia); if (o) av.push({ nivel: 'alerta', texto: `“${it.nome}” parece ser de ${o}, e não da competência ${compExtenso(ctx.competencia)}: confira.` }); });
    if (!(ctx.assinantes || []).length) av.push({ nivel: 'alerta', texto: 'A UG não tem ordenador de despesa nem contador com login: os espaços dos carimbos não serão reservados.' });
    else if (ctx.assinantes.length < 2) av.push({ nivel: 'alerta', texto: `Só ${ctx.assinantes[0].papel.toLowerCase()} tem login vinculado à UG: só o espaço desse carimbo será reservado.` });
    return av;
  }
  const nomeDe = (itens, id) => { const x = itens.find((it) => it.id === id); return x ? x.nome : '?'; };

  // ---------- Espaço livre para os carimbos ----------

  /** Mapa de tinta da folha (desenhada a 1 px por ponto): soma(x, y, w, h) = pixels escuros no retângulo. */
  async function mapaDeTinta(pagina) {
    const vp = pagina.getViewport({ scale: 1 });
    const W = Math.ceil(vp.width), H = Math.ceil(vp.height);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    await pagina.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;
    const px = ctx.getImageData(0, 0, W, H).data;
    const S = new Int32Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) {
      let linha = 0;
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        if (Math.min(px[o], px[o + 1], px[o + 2]) < 232) linha++;
        S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + linha;
      }
    }
    cv.width = 1; cv.height = 1;
    const soma = (x, y, w, h) => {
      const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(W, Math.ceil(x + w)), y1 = Math.min(H, Math.ceil(y + h));
      if (x1 <= x0 || y1 <= y0) return 0;
      return S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0];
    };
    return { W, H, soma };
  }

  const MARGEM = 18, VAO = 18, FOLGA = 6;
  const r1 = (v) => Math.round(v * 10) / 10;

  /**
   * Posições dos carimbos (um por assinante, da esquerda para a direita) num espaço livre da folha.
   * Tenta, em ordem (cada passo no tamanho normal, depois a 80% e a 65%): os carimbos lado a lado logo abaixo do fim
   * do conteúdo; lado a lado em qualquer área livre (de baixo para cima); cada um numa área livre; por último, no pé
   * da folha, sobre o conteúdo (com aviso).
   * Devolve { pos: [{ x, y, w, h }], sobre: bool, escala }.
   */
  function posicionar(mapa, tams) {
    const { W, H, soma } = mapa;
    const livre = (x, y, w, h) => x >= MARGEM - 0.5 && y >= MARGEM - 0.5 && x + w <= W - MARGEM + 0.5 && y + h <= H - MARGEM + 0.5
      && soma(x - FOLGA, y - FOLGA, w + 2 * FOLGA, h + 2 * FOLGA) === 0;
    const ESCALAS = [1, 0.8, 0.65];
    const medidas = (k) => {
      const t = tams.map((x) => ({ w: x.w * k, h: x.h * k }));
      const larg = t.reduce((n, x) => n + x.w, 0) + VAO * (t.length - 1);
      const alt = Math.max(...t.map((x) => x.h));
      const fila = (x0, y) => { let x = x0; return t.map((s) => { const p = { x: r1(x), y: r1(y + (alt - s.h) / 2), w: r1(s.w), h: r1(s.h) }; x += s.w + VAO; return p; }); };
      return { t, larg, alt, fila, cabe: larg <= W - 2 * MARGEM };
    };
    // 1) o par na faixa inteira livre logo abaixo do fim do conteúdo (de baixo para cima, a 1ª faixa onde cabe),
    //    reduzindo os carimbos se preciso: é o lugar natural, como o carimbo de almofada
    const vazia = (y) => soma(MARGEM, y, W - 2 * MARGEM, 1) === 0;
    for (const k of ESCALAS) {
      const { larg, alt, fila, cabe } = medidas(k);
      if (!cabe) continue;
      let y = H - MARGEM, fim = -1;
      while (y > MARGEM) {
        while (y > MARGEM && !vazia(y - 1)) y--;
        const baixo = y;
        while (y > MARGEM && vazia(y - 1)) y--;
        const topo = y; // faixa vazia [topo, baixo)
        if (baixo - topo >= alt + 2 * FOLGA + 4 && topo > MARGEM + 1) { fim = topo; break; }
      }
      if (fim < 0) continue;
      const y0 = fim + Math.min(22, Math.max(FOLGA + 2, (H - MARGEM - fim - alt) / 3));
      const p = fila((W - larg) / 2, y0);
      if (p.every((q) => livre(q.x, q.y, q.w, q.h))) return { pos: p, sobre: false, escala: k };
    }
    // 2) o par em qualquer área livre, de baixo para cima e do centro para as bordas
    for (const k of ESCALAS) {
      const { larg, alt, fila, cabe } = medidas(k);
      if (!cabe) continue;
      const meio = (W - larg) / 2;
      for (let yy = H - MARGEM - alt; yy >= MARGEM; yy -= 4) {
        for (let d = 0; d <= meio; d += 8) {
          for (const x0 of d ? [meio - d, meio + d] : [meio]) {
            if (x0 < MARGEM || x0 + larg > W - MARGEM) continue;
            const p = fila(x0, yy);
            if (p.every((q) => livre(q.x, q.y, q.w, q.h))) return { pos: p, sobre: false, escala: k };
          }
        }
      }
    }
    // 3) cada carimbo numa área livre (sem sobrepor o anterior)
    for (const k of ESCALAS) {
      const { t } = medidas(k);
      const postos = [];
      for (const s of t) {
        let achou = null;
        for (let yy = H - MARGEM - s.h; yy >= MARGEM && !achou; yy -= 4) {
          for (let x = MARGEM; x + s.w <= W - MARGEM; x += 8) {
            if (!livre(x, yy, s.w, s.h)) continue;
            if (postos.some((o) => x < o.x + o.w + VAO && x + s.w + VAO > o.x && yy < o.y + o.h + FOLGA && yy + s.h + FOLGA > o.y)) continue;
            achou = { x: r1(x), y: r1(yy), w: r1(s.w), h: r1(s.h) };
            break;
          }
        }
        if (!achou) break;
        postos.push(achou);
      }
      if (postos.length === t.length) return { pos: postos, sobre: false, escala: k };
    }
    // 4) sem espaço livre: no pé da folha, lado a lado, sobre o conteúdo
    const t = tams.map((x) => ({ w: x.w * 0.8, h: x.h * 0.8 }));
    const larg = t.reduce((n, x) => n + x.w, 0) + VAO * (t.length - 1);
    let x = Math.max(MARGEM, (W - larg) / 2);
    const pos = t.map((s) => { const p = { x: r1(x), y: r1(Math.max(0, H - MARGEM - s.h)), w: r1(s.w), h: r1(s.h) }; x += s.w + VAO; return p; });
    return { pos, sobre: true, escala: 0.8 };
  }

  // ---------- Capa ----------

  const MESES_EXT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const compExtenso = (c) => { const m = /^(\d{4})-(\d{2})$/.exec(c || ''); return m ? `${MESES_EXT[Number(m[2]) - 1]} de ${m[1]}` : String(c || ''); };
  const dataHora = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()} às ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const semQuebraNoHifen = (t) => String(t).replace(/(\p{L})-(?=\p{L})/gu, '$1\u2011');

  /**
   * Definição (pdfmake) da capa com o índice das folhas. linhas: [{ n, rotulo, conta, ini, fim, carimbo }].
   * O rótulo dos outros documentos traz o nome do arquivo, que pode ser longo e sem espaço: passa por
   * RG.util.quebravel, senão a coluna Documento se alargava e a tabela saía da folha pela direita.
   */
  function definicaoCapa(ctx, linhas, p) {
    const comp = compExtenso(ctx.competencia);
    const celula = (t, o) => Object.assign({ text: t, fontSize: 9, margin: [2, 2, 2, 2] }, o || {});
    const cab = ['Nº', 'Documento', 'Conta', 'Folhas', 'Carimbo'].map((t) => celula(t, { bold: true, fillColor: '#E8ECF3' }));
    const corpo = linhas.map((l) => [
      celula(String(l.n), { alignment: 'center' }), celula(RG.util.quebravel(semQuebraNoHifen(l.rotulo))), celula(l.conta || '–', { alignment: 'center' }),
      celula(l.ini === l.fim ? String(l.ini) : `${l.ini} a ${l.fim}`, { alignment: 'center' }), celula(l.carimbo ? 'Sim' : '–', { alignment: 'center' }),
    ]);
    const content = [
      { text: 'BALANCETE MENSAL', bold: true, fontSize: 22, alignment: 'center', margin: [0, 18, 0, 6], color: '#1F3864' },
      { text: `Competência: ${comp}`, fontSize: 13, alignment: 'center', margin: [0, 0, 0, 14] },
      { text: ctx.ugNome || '', bold: true, fontSize: 12, alignment: 'center', margin: [0, 0, 0, 2] },
      ctx.cnpj ? { text: `CNPJ ${ctx.cnpj}`, fontSize: 10, alignment: 'center', margin: [0, 0, 0, 2] } : null,
      ctx.processo ? { text: ctx.processo, fontSize: 10, alignment: 'center', color: '#555555', margin: [0, 0, 0, 2] } : null,
      { text: 'Documentos', bold: true, fontSize: 11, margin: [0, 16, 0, 6] },
      { table: { headerRows: 1, widths: [24, '*', 62, 52, 44], body: [cab].concat(corpo) }, layout: { hLineColor: () => '#B0BEC5', vLineColor: () => '#B0BEC5', hLineWidth: () => 0.6, vLineWidth: () => 0.6 } },
      (ctx.assinantes || []).length ? {
        margin: [0, 14, 0, 0], fontSize: 9.5,
        text: [{ text: 'Assinam: ', bold: true }, ctx.assinantes.map((a) => `${a.nome} (${a.papel.toLowerCase()})`).join(' e '),
          '. Os carimbos vão na última folha de cada relatório marcado com “Sim”; a capa, os extratos bancários e os outros documentos não recebem carimbo.'],
      } : null,
      { text: `Montado na plataforma em ${dataHora(ctx.agora || new Date())}${ctx.montadoPor ? ` por ${ctx.montadoPor}` : ''}, a partir de ${ctx.nArquivos} arquivo(s) em PDF. As folhas são numeradas a partir desta capa.`, fontSize: 8, color: '#5d6677', margin: [0, 10, 0, 0] },
    ].filter(Boolean);
    const dd = RG.comunicacao.moldura(p, content, { title: `Balancete mensal ${ctx.competencia ? `${ctx.competencia.slice(5)}/${ctx.competencia.slice(0, 4)}` : ''} – ${ctx.ugNome || ''}` });
    dd.defaultStyle = Object.assign({}, dd.defaultStyle, { fontSize: 11, lineHeight: 1.2 });
    return dd;
  }

  const pdfmakeBytes = (dd) => new Promise((resolve, reject) => {
    try { window.pdfMake.createPdf(dd).getBuffer((b) => resolve(new Uint8Array(b))); } catch (e) { reject(e); }
  });

  // ---------- Montagem ----------

  /**
   * Monta o balancete: capa (com o índice), documentos na ordem e as posições reservadas para os carimbos.
   * ctx: { competencia, ugNome, cnpj, processo, timbrado (normalizado ou null), assinantes: [{ uid, nome, papel, carimbo }],
   *   montadoPor, progresso(texto) }.
   * Devolve { bytes, folhas, capa, linhas, reservas: [{ uid, nome, papel, pos: [{ p, x, y, w, h }], icp: { assinatura, carimbos } }],
   *   avisos, montagem }.
   * (O Firestore não aceita lista dentro de lista: cada posição é um mapa.)
   */
  async function montar(itens, modeloRaw, ctx) {
    const PDFLib = window.PDFLib;
    if (!PDFLib || !window.pdfMake) throw new Error('As bibliotecas de PDF não carregaram. Recarregue a página.');
    const modelo = normalizarModelo(modeloRaw);
    const prog = ctx.progresso || (() => {});
    const lista = organizar(itens, modelo);
    if (!lista.length) throw new Error('Nenhum documento para montar.');
    const assinantes = (ctx.assinantes || []).filter((a) => a && a.uid);
    const A = RG.assinaturas;
    // o espaço cabe o carimbo da assinatura com a senha e o da assinatura com o certificado digital (outra 1ª linha)
    const tams = assinantes.map((a) => {
      const c = a.carimbo || A.carimboPadrao(a.nome, a.cargo || '');
      const t1 = A.tamCarimboPessoal(c), t2 = A.tamCarimboPessoal(c, { icp: true });
      return { w: Math.max(t1.w, t2.w), h: Math.max(t1.h, t2.h) };
    });

    // capa: refeita até o número de folhas dela ficar estável (o índice depende de onde cada documento começa)
    const p = ctx.timbrado ? await RG.comunicacao.prepararTimbrado(ctx.timbrado) : null;
    let nCapa = 1, capaBytes = null, capaDoc = null, linhas = [];
    for (let tentativa = 0; tentativa < 4; tentativa++) {
      let fl = nCapa + 1;
      linhas = lista.map((it, i) => {
        const d = docDoModelo(modelo, it.tipo);
        const n = it.lib.getPageCount();
        const l = { n: i + 1, it, d, rotulo: d.id === OUTROS.id ? `${OUTROS.nome}: ${it.nome.replace(/\.pdf$/i, '')}` : d.nome, conta: d.porConta ? it.conta : '', ini: fl, fim: fl + n - 1, carimbo: assinantes.length > 0 && d.carimbo !== 'nenhum' };
        fl += n;
        return l;
      });
      prog('Fazendo a capa…');
      capaBytes = await pdfmakeBytes(definicaoCapa(Object.assign({}, ctx, { assinantes, nArquivos: lista.length }), linhas, p));
      capaDoc = await PDFLib.PDFDocument.load(capaBytes);
      if (capaDoc.getPageCount() === nCapa) break;
      nCapa = capaDoc.getPageCount();
    }

    prog('Juntando os documentos…');
    const out = await PDFLib.PDFDocument.create();
    (await out.copyPages(capaDoc, capaDoc.getPageIndices())).forEach((pg) => out.addPage(pg));
    for (const l of linhas) (await out.copyPages(l.it.lib, l.it.lib.getPageIndices())).forEach((pg) => out.addPage(pg));
    const titulo = `Balancete ${ctx.competencia ? `${ctx.competencia.slice(5)}/${ctx.competencia.slice(0, 4)}` : ''} – ${ctx.ugNome || ''}`.trim();
    out.setTitle(titulo);
    out.setSubject('Balancete mensal montado na plataforma Relatório de Gestão – Fluxos');
    out.setCreator('Relatório de Gestão – Fluxos');
    out.setProducer('pdf-lib');
    out.setCreationDate(ctx.agora || new Date());
    out.setModificationDate(ctx.agora || new Date());

    // espaços dos carimbos (na orientação exibida, como o visualizador mostra a folha)
    const reservas = assinantes.map((a) => ({ uid: a.uid, nome: a.nome, papel: a.papel, pos: [] }));
    const avisos = [];
    if (assinantes.length) {
      for (const l of linhas) {
        if (!l.carimbo) continue;
        const n = l.it.pdfjs.numPages;
        const quais = l.d.carimbo === 'todas' ? Array.from({ length: n }, (_, i) => i) : [n - 1];
        for (const i of quais) {
          prog(`Procurando espaço para os carimbos: ${l.rotulo}${l.conta ? ` (${l.conta})` : ''}, folha ${l.ini + i}…`);
          const mapa = await mapaDeTinta(await l.it.pdfjs.getPage(i + 1));
          const r = posicionar(mapa, tams);
          if (r.sobre) avisos.push({ nivel: 'alerta', texto: `Folha ${l.ini + i} (${l.rotulo}): não há espaço livre; os carimbos ficarão no pé da folha, sobre o conteúdo.` });
          else if (r.escala < 1) avisos.push({ nivel: 'info', texto: `Folha ${l.ini + i} (${l.rotulo}): pouco espaço livre; os carimbos ficarão em ${Math.round(r.escala * 100)}% do tamanho.` });
          r.pos.forEach((q, k) => { if (reservas[k].pos.length < MAX_POSICOES) reservas[k].pos.push({ p: l.ini + i - 1, x: q.x, y: q.y, w: q.w, h: q.h }); });
        }
      }
      if (reservas.some((x) => x.pos.length >= MAX_POSICOES)) avisos.push({ nivel: 'alerta', texto: `Mais de ${MAX_POSICOES} folhas com carimbo: só as primeiras ${MAX_POSICOES} foram reservadas.` });
    }

    // Campos para a assinatura com certificado digital (ICP-Brasil): o de assinatura na última folha reservada da
    // pessoa e campos de texto vazios (somente leitura) nas outras, preenchidos com o carimbo na mesma assinatura.
    // Vazios, não aparecem; existem desde o início para as assinaturas seguintes não invalidarem as anteriores.
    if (RG.icp && RG.icp.reservarCampos) {
      const campos = [];
      reservas.forEach((r, k) => {
        if (!r.pos.length) return;
        const n = k + 1;
        const nomes = r.pos.map((q, j) => (j === r.pos.length - 1 ? `Assinatura${n}` : `Carimbo${n}_${j + 1}`));
        r.icp = { assinatura: nomes[nomes.length - 1], carimbos: nomes.slice(0, -1) };
        r.pos.forEach((q, j) => campos.push({
          nome: r.nome, cargo: r.papel, pagina: q.p, campo: nomes[j], tipo: j === r.pos.length - 1 ? 'assinatura' : 'carimbo',
          rect: RG.icp.retanguloPdf(out.getPage(q.p), q),
        }));
      });
      if (campos.length) RG.icp.reservarCampos(out, campos);
    }

    prog('Gravando o PDF…');
    const bytes = await out.save({ useObjectStreams: false });
    if (bytes.length > MAX_BYTES_MONTADO) {
      throw new Error(`O balancete montado tem ${(bytes.length / 1048576).toFixed(1)} MB, acima do limite de 10 MB do anexo. Retire os documentos que não precisam ir (por exemplo, extratos repetidos) ou reduza o tamanho dos PDFs.`);
    }
    const montagem = {
      versao: 1, competencia: ctx.competencia || '', capa: nCapa, folhas: out.getPageCount(),
      docs: linhas.slice(0, 200).map((l) => ({ n: l.n, tipo: l.d.id, rotulo: l.rotulo.slice(0, 160), conta: l.conta || '', arquivo: l.it.nome.slice(0, 160), sha256: l.it.sha256, ini: l.ini, fim: l.fim, carimbo: l.carimbo })),
    };
    return { bytes, folhas: out.getPageCount(), capa: nCapa, linhas, reservas, avisos, montagem, titulo };
  }

  /**
   * Cópia do PDF montado com os espaços reservados desenhados (tracejados), para conferir antes de juntar. As folhas
   * são desenhadas em pé, como são exibidas (mesmo método do PDF com as marcações, em js/fluxos-pdf.js).
   */
  async function previa(res) {
    const PDFLib = window.PDFLib;
    const { rgb, StandardFonts, degrees } = PDFLib;
    const origem = await PDFLib.PDFDocument.load(res.bytes);
    const doc = await PDFLib.PDFDocument.create();
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const paginas = origem.getPages();
    const embutidas = await doc.embedPages(paginas);
    const cores = [rgb(0.1, 0.23, 0.56), rgb(0.55, 0.1, 0.1), rgb(0.1, 0.4, 0.15)];
    embutidas.forEach((emb, i) => {
      const ang = (((paginas[i].getRotation().angle % 360) + 360) % 360);
      const W = ang % 180 ? emb.height : emb.width, H = ang % 180 ? emb.width : emb.height;
      const pg = doc.addPage([W, H]);
      if (ang === 0) pg.drawPage(emb, { x: 0, y: 0 });
      else if (ang === 90) pg.drawPage(emb, { x: 0, y: H, rotate: degrees(-90) });
      else if (ang === 180) pg.drawPage(emb, { x: W, y: H, rotate: degrees(-180) });
      else pg.drawPage(emb, { x: W, y: 0, rotate: degrees(-270) });
      res.reservas.forEach((r, k) => r.pos.filter((q) => q.p === i).forEach(({ x, y, w, h }) => {
        const cor = cores[k % cores.length];
        pg.drawRectangle({ x, y: H - y - h, width: w, height: h, borderColor: cor, borderWidth: 1, borderDashArray: [4, 3], color: rgb(1, 1, 1), opacity: 0.55 });
        const s = Math.max(5, Math.min(8, w / 24));
        [`Carimbo: ${seguro(r.papel)}`, seguro(r.nome).slice(0, 48)].forEach((t, j) => {
          const lw = fonte.widthOfTextAtSize(t, s);
          pg.drawText(t, { x: x + (w - lw) / 2, y: H - y - h / 2 + (j ? -s * 1.1 : s * 0.3), size: s, font: fonte, color: cor });
        });
      }));
    });
    return doc.save({ useObjectStreams: false });
  }
  const seguro = (t) => String(t || '').normalize('NFC').replace(/[\u2010-\u2015]/g, '-').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '');

  /** Reservas do anexo no formato das marcas: [{ uid, nome, papel, pos: [{ p, x, y, w, h }] }]. */
  function reservasDoAnexo(a) {
    const rs = a && Array.isArray(a.reservas) ? a.reservas : [];
    return rs.filter((r) => r && typeof r.uid === 'string' && Array.isArray(r.pos)).map((r) => ({
      uid: r.uid, nome: String(r.nome || ''), papel: String(r.papel || ''),
      pos: r.pos.map((q) => (Array.isArray(q) ? { p: q[0], x: q[1], y: q[2], w: q[3], h: q[4] } : q || {}))
        .map((q) => ({ p: Number(q.p), x: Number(q.x), y: Number(q.y), w: Number(q.w), h: Number(q.h) }))
        .filter((q) => Number.isInteger(q.p) && q.p >= 0 && [q.x, q.y, q.w, q.h].every(Number.isFinite) && q.w > 0 && q.h > 0),
      icp: r.icp && typeof r.icp.assinatura === 'string' && r.icp.assinatura
        ? { assinatura: r.icp.assinatura, carimbos: (Array.isArray(r.icp.carimbos) ? r.icp.carimbos : []).filter((x) => typeof x === 'string' && x) }
        : null,
    })).filter((r) => r.pos.length);
  }

  /** Posições reservadas para uma pessoa no anexo (ou [] se não há). */
  const reservasDe = (a, uid) => { const r = reservasDoAnexo(a).find((x) => x.uid === uid); return r ? r.pos : []; };

  /**
   * Campos do certificado digital reservados para a pessoa no balancete montado ({ assinatura, carimbos } ou null, se o
   * anexo foi montado antes de a plataforma reservá-los ou se a pessoa não tem lugar reservado).
   */
  const camposIcpDe = (a, uid) => { const r = reservasDoAnexo(a).find((x) => x.uid === uid); return r && r.icp ? r.icp : null; };

  /**
   * Carimbo do tamanho tam (pessoal) encaixado na posição reservada: mesmo canto superior, centrado na largura,
   * sem passar do espaço (diminui, se o carimbo da pessoa for maior que o reservado).
   */
  function encaixar(reservada, tam) {
    const k = Math.min(1, reservada.w / tam.w, reservada.h / tam.h);
    const w = r1(tam.w * k), hh = r1(tam.h * k);
    return { p: reservada.p, x: r1(reservada.x + (reservada.w - w) / 2), y: r1(reservada.y + (reservada.h - hh) / 2), w, h: hh };
  }

  RG.balancete = {
    MODELO_PADRAO, OUTROS, CARIMBOS, MAX_ARQUIVOS, MAX_BYTES_MONTADO, MAX_POSICOES,
    normalizarModelo, chave, plano, termos, reconhecer, contaDoTexto, normalizarConta,
    lerArquivo, reconhecerTodos, marcarRepetidos, organizar, conferir, docDoModelo, mesesCitados, deOutroMes,
    mapaDeTinta, posicionar, definicaoCapa, montar, previa, reservasDoAnexo, reservasDe, camposIcpDe, encaixar, compExtenso,
  };
})(window.RG = window.RG || {});
