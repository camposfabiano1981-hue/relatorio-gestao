/*
 * PDF do processo: o conteúdo (comunicação interna das retenções, texto e campos do assunto, ou a comunicação
 * em papel timbrado, que abre o PDF), o índice de anexos e o registro de tramitação com os selos SHA-256
 * completos (pdfmake). Em seguida, os documentos anexos
 * são incorporados ao PDF (pdf-lib, de vendor/), cada página com um carimbo: nome, SHA-256 do arquivo e o selo do
 * trâmite que o selou; todas as folhas recebem a numeração "Fls. n/N". Anexos que não são PDF nem imagem entram
 * como folha de identificação (nome, tamanho e hash), pois não podem ser convertidos.
 */
(function (RG) {
  'use strict';
  const U = RG.util;
  const M = RG.fluxosModelos;
  const NAVY = '#1F3864';

  const dh = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
  const dia = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '');
  const moeda = (v) => (v == null || v === '' ? '' : U.money(v));
  // nome de arquivo longo sem espaço alargaria a coluna '*' além da folha (veja RG.util.quebravel)
  const celula = (text, o) => Object.assign({ text: U.quebravel(text), fontSize: 8.5 }, o || {});
  const cab = (t, al) => ({ text: t, bold: true, color: '#FFFFFF', fillColor: NAVY, fontSize: 8.5, alignment: al || 'left' });
  const nomes = (l) => (l || []).map((p) => (p.tipo === 'setor' ? `setor ${p.nome}` : p.nome)).join(', ');

  function tabela(widths, header, body) {
    return {
      table: { headerRows: 1, dontBreakRows: true, widths, body: [header].concat(body) },
      layout: {
        hLineWidth: () => 0.5, vLineWidth: () => 0.5, hLineColor: () => '#BFBFBF', vLineColor: () => '#BFBFBF',
        paddingLeft: () => 4, paddingRight: () => 4, paddingTop: () => 2.5, paddingBottom: () => 2.5,
      },
      margin: [0, 4, 0, 10],
    };
  }

  const quadro = (linhas) => ({
    table: { widths: [76, '*'], body: linhas.map(([r, v]) => [celula(r, { bold: true }), celula(v)]) },
    layout: { hLineWidth: () => 0.5, vLineWidth: () => 0, hLineColor: () => '#BFBFBF', paddingTop: () => 3, paddingBottom: () => 3 },
    margin: [0, 6, 0, 10],
  });

  /** Conteúdo da CI de retenções (o relatório do SCPI segue em anexo). */
  function conteudoReinf(f, dados, selado, destino) {
    const c = dados.ci || {};
    const conteudo = [
      { text: 'COMUNICAÇÃO INTERNA' + (c.numero ? ` Nº ${c.numero}` : ''), style: 'titulo' },
      quadro([
        ['Origem', `${f.ugNome}${f.ugSigla ? ' (' + f.ugSigla + ')' : ''} – Gerência de Administração e Finanças${selado ? ' · ' + selado.nome : ''}`],
        ['Destino', destino || 'Contador responsável – Setor de Contabilidade'],
        ['Data', selado ? dia(selado.instante) : '(rascunho – ainda não enviado)'],
        ['Assunto', c.assunto || ''],
      ]),
      { text: c.texto || '', alignment: 'justify', margin: [0, 0, 0, 8] },
      { text: `Competência ${M.rotuloCompetencia(f.competencia)}`, bold: true, color: NAVY, fontSize: 9.5, margin: [0, 0, 0, 6] },
    ];
    if (String((dados.resumo || {}).obs || '').trim()) conteudo.push({ text: [{ text: 'Observações: ', bold: true }, dados.resumo.obs], fontSize: 9.5, margin: [0, 0, 0, 8] });
    conteudo.push({ text: 'Atenciosamente,', margin: [0, 6, 0, 2] });
    if (selado) {
      conteudo.push({ text: `${selado.nome}${selado.cargo ? ' – ' + selado.cargo : ''}`, bold: true });
      conteudo.push({ text: `Assinado eletronicamente por selo SHA-256 em ${dh(selado.instante)}. Selo: ${RG.selo.codigo(selado.hash)}`, fontSize: 8, color: '#5d6677' });
    }
    return conteudo;
  }

  /** Contexto do documento da comunicação: a avulsa usa o número dado no envio e não tem número de processo. */
  function ctxComunicacao(f, selado) {
    const selo = selado ? RG.comunicacao.seloDe(selado) : null;
    return RG.fluxos.avulsa(f)
      ? { processo: '', numero: M.numeroDoc(f) || `___/${new Date().getFullYear()}`, selo }
      : { processo: RG.fluxos.rotuloNumero(f), selo };
  }

  /** Comunicação (CI, ofício ou despacho): nas folhas do próprio PDF, em papel timbrado, ou, sem pdf-lib, só o texto. */
  function conteudoComunicacao(f, dados, selado, ctx) {
    const t = M.TIPOS_COM[dados.tipo] || M.TIPOS_COM.ci;
    const rotulo = RG.fluxos.avulsa(f) ? RG.fluxos.identificacao(f) : `${t.nome}${dados.numero ? ' nº ' + dados.numero : ''}`;
    if (ctx.documentoEmFolhas) {
      return [{ text: [{ text: 'Documento: ', bold: true }, `${rotulo} – ${dados.assunto || ''}. O documento, em papel timbrado, está nas primeiras folhas deste PDF.`], fontSize: 9.5, margin: [0, 4, 0, 8] }];
    }
    return [{ text: rotulo, style: 'sub' }].concat(RG.comunicacao.definicaoPDF(dados, null, ctxComunicacao(f, selado)).content);
  }

  /** Conteúdo de um processo geral: texto livre e campos do assunto. */
  function conteudoGeral(f, dados, assunto) {
    const campos = ((assunto && assunto.campos) || []).map((c) => [celula(c.rotulo, { bold: true }), celula(String((dados.campos || {})[c.id] || '—'))]);
    return [
      { text: String(dados.texto || '').trim() || '(sem texto)', alignment: 'justify', margin: [0, 4, 0, 8] },
      campos.length ? { table: { widths: [150, '*'], body: campos }, layout: { hLineWidth: () => 0.5, vLineWidth: () => 0, hLineColor: () => '#BFBFBF' }, margin: [0, 0, 0, 10] } : null,
    ].filter(Boolean);
  }

  function definicao(f, tramites, arquivos, ctx) {
    ctx = ctx || {};
    const envios = tramites.filter((t) => t.dadosJSON != null);
    const selado = envios.length ? envios[envios.length - 1] : null;
    const dados = JSON.parse((selado && selado.dadosJSON) || f.dadosJSON);
    const primeiroEnvio = tramites.find((t) => t.tipo === 'envio');
    const destino = primeiroEnvio ? nomes(primeiroEnvio.para) : '';
    const sit = RG.fluxos.situacao(f).rotulo;

    const anexos = ordenarAnexos(arquivos);
    const conteudo = [
      { text: RG.fluxos.identificacao(f).toLocaleUpperCase('pt-BR'), style: 'titulo' },
      quadro([['Título', f.titulo], ['Assunto', f.assuntoNome || ''], [RG.fluxos.avulsa(f) ? 'Criada por' : 'Aberto por', `${f.criadoPorNome}${f.criadoEm ? ' em ' + dh(f.criadoEm) : ''}`], ['Situação', sit]]),
    ];
    if (f.layout === 'retencoes_reinf') conteudo.push(...conteudoReinf(f, dados, selado, destino));
    else if (f.layout === 'comunicacao') conteudo.push(...conteudoComunicacao(f, dados, selado, ctx));
    else conteudo.push(...conteudoGeral(f, dados, ctx.assunto));

    conteudo.push({ text: 'Anexos', style: 'sub' });
    conteudo.push(anexos.length
      ? tabela([18, '*', 40, 52, 232], [cab('Nº', 'center'), cab('Arquivo'), cab('Tamanho', 'right'), cab('Selado em'), cab('SHA-256 do arquivo')],
        anexos.map((a, i) => [celula(i + 1, { alignment: 'center' }), ctx.nasFolhas && ctx.nasFolhas.has(a.id) ? { stack: [celula(a.arquivo), celula(ctx.nasFolhas.get(a.id), { fontSize: 7.5, color: '#5d6677' })] } : celula(a.arquivo), celula(`${(a.tamanho / 1024).toFixed(0)} KB`, { alignment: 'right' }),
          celula(a.tramite != null ? `trâmite ${a.tramite}` : 'aguardando selo', { fontSize: 7.5 }), celula(a.sha256, { fontSize: 6.3 })]))
      : { text: 'Nenhum anexo.', fontSize: 9, margin: [0, 2, 0, 8] });
    if (ctx.incorporar && anexos.some((a) => !ctx.nasFolhas || !ctx.nasFolhas.has(a.id))) conteudo.push({ text: 'Os documentos anexos seguem nas folhas seguintes, cada página com o carimbo do selo.', fontSize: 8.5, color: '#5d6677', margin: [0, 0, 0, 4] });

    // assinaturas e carimbos aplicados nos documentos (desenhados nas folhas dos anexos)
    const marcas = [].concat(...anexos.map((a, i) => RG.assinaturas.marcasDoArquivo(tramites, a.id).filter((m) => !m.repeticao).map((m) => Object.assign({ n: i + 1, doc: a.arquivo }, m))));
    if (marcas.length) {
      conteudo.push({ text: 'Assinaturas e carimbos nos documentos', style: 'sub' });
      conteudo.push(tabela([18, '*', 60, 110, 62, 70], [cab('Doc.', 'center'), cab('Documento'), cab('Marca'), cab('Por'), cab('Data'), cab('Código')],
        marcas.map((m) => [celula(m.n, { alignment: 'center' }), celula(m.doc), celula(m.tipo === 'assinatura' ? `Assinatura${m.icp ? ' ICP-Brasil' : ''}${(m.folhas || []).length > 1 ? ` (${m.folhas.length} folhas)` : ''}` : `Carimbo ${m.titulo}`),
          celula(`${m.nome}${m.papel && m.tipo === 'assinatura' ? ' – ' + m.papel : m.cargo ? ' – ' + m.cargo : ''}`), celula(dh(m.instante), { fontSize: 7.5 }),
          celula(m.codigo ? RG.assinaturas.formatarCodigo(m.codigo) : '—', { fontSize: 7.5 })])));
      conteudo.push({ text: `A assinatura com a senha do sistema e o carimbo são registrados no selo do trâmite e podem ser conferidos pelo código em ${RG.assinaturas.baseSite()}#/conferir; não são assinatura digital ICP-Brasil.${marcas.some((m) => m.icp) ? ' A assinatura ICP-Brasil, feita com certificado digital, está no arquivo em PDF assinado, guardado nos anexos do processo: confira-o em https://validar.iti.gov.br (este PDF do processo é uma cópia e não traz a assinatura digital).' : ''}`, fontSize: 8, color: '#5d6677', margin: [0, 0, 0, 4] });
    }

    conteudo.push({ text: 'Registro de tramitação e selos', style: 'sub', pageBreak: 'before' });
    conteudo.push({
      text: 'Cada trâmite recebe um selo: o SHA-256 de seus dados (processo, número, ação, responsável, instante, destinatários, texto, conteúdo e anexos) somado ao selo do trâmite anterior. Qualquer alteração posterior muda o selo e rompe a cadeia, o que o sistema confere em “Conferir selos”. O selo comprova integridade e ordem, e a identidade de quem confirmou a senha na conta do sistema (o recebimento é registrado quando o destinatário abre o processo, com o login da sessão); não é assinatura digital ICP-Brasil.',
      fontSize: 8.5, color: '#5d6677', margin: [0, 0, 0, 4],
    });
    conteudo.push(tabela([22, 84, '*', 82],
      [cab('Nº', 'center'), cab('Ação'), cab('Responsável, destinatários e selo (SHA-256)'), cab('Data e hora')],
      tramites.map((t) => [
        celula(t.seq, { alignment: 'center' }),
        celula(RG.fluxos.rotuloTramite(f, t)),
        { stack: [
          celula(`${t.nome}${t.cargo ? ' – ' + t.cargo : ''}`),
          (t.para || []).length ? celula(`Para: ${nomes(t.para)}`, { fontSize: 8 }) : '',
          (t.copia || []).length ? celula(`Cópia: ${nomes(t.copia)}`, { fontSize: 8 }) : '',
          celula(t.hash, { fontSize: 6.5, color: '#444444' }),
          t.texto && t.tipo !== 'abertura' ? celula('“' + t.texto + '”', { italics: true, fontSize: 8 }) : '',
          temDespacho(t) ? celula(ctx.incorporar ? 'Despacho em papel timbrado: segue nas folhas adiante, na ordem dos trâmites.' : 'Despacho em papel timbrado (baixe-o na página do processo).', { bold: true, fontSize: 8 }) : '',
        ].filter((x) => x !== '') },
        celula(dh(t.instante)),
      ])));
    conteudo.push({ text: `${RG.fluxos.identificacao(f)} (${f.id}) · Situação: ${sit} · Último selo: ${f.ultimoHash}`, fontSize: 6.5, color: '#5d6677' });

    return {
      pageSize: 'A4', pageMargins: [56.7, 56.7, 56.7, 56.7],
      defaultStyle: { fontSize: 10.5, lineHeight: 1.1 },
      styles: {
        titulo: { fontSize: 14, bold: true, color: NAVY, alignment: 'center', margin: [0, 0, 0, 4] },
        sub: { fontSize: 11.5, bold: true, color: NAVY, margin: [0, 8, 0, 2] },
      },
      footer: (pagina, total) => ({ text: ctx.incorporar ? `${RG.fluxos.identificacao(f)} · ${f.titulo}` : `${RG.fluxos.identificacao(f)} · ${f.titulo} · página ${pagina} de ${total}`, alignment: 'center', fontSize: 8, color: '#5d6677', margin: [0, 12, 0, 0] }),
      content: conteudo,
    };
  }

  const temDespacho = (t) => !!(RG.comunicacao && RG.comunicacao.dadosDespacho(t));

  /** Anexos na ordem em que foram selados (os ainda sem selo, por último). */
  function ordenarAnexos(arquivos) {
    return (arquivos || []).map((a, i) => ({ a, i })).sort((x, y) => (x.a.tramite == null ? 1e9 : x.a.tramite) - (y.a.tramite == null ? 1e9 : y.a.tramite) || x.i - y.i).map((x) => x.a);
  }

  /** PDF só com o conteúdo, o índice de anexos e o registro de tramitação. */
  function gerar(f, tramites, arquivos, ctx) {
    if (!window.pdfMake) return Promise.reject(new Error('Biblioteca PDF não carregada.'));
    return new Promise((resolve, reject) => {
      try { window.pdfMake.createPdf(definicao(f, tramites, arquivos, ctx)).getBlob(resolve); } catch (e) { reject(e); }
    });
  }

  // ---------- Incorporação dos anexos (pdf-lib) ----------

  const FAIXA = 38; // altura reservada ao carimbo, na parte de baixo de cada página incorporada
  const AZUL = () => window.PDFLib.rgb(0.12, 0.22, 0.39);
  /** Só caracteres que as fontes padrão do PDF (WinAnsi) conseguem desenhar. */
  const seguro = (t) => String(t == null ? '' : t).replace(/[‐‑]/g, '-').replace(/[^\x20-\x7E -ÿ–—‘’“”•…]/g, '?');

  function tipoDe(a) {
    const nome = String(a.arquivo || '').toLowerCase(), mime = String(a.tipo || '').toLowerCase();
    if (mime === 'application/pdf' || nome.endsWith('.pdf')) return 'pdf';
    if (mime === 'image/png' || nome.endsWith('.png')) return 'png';
    if (mime === 'image/jpeg' || nome.endsWith('.jpg') || nome.endsWith('.jpeg')) return 'jpg';
    return 'outro';
  }

  /** Quebra o texto em linhas que caibam na largura; palavra maior que a linha (nome de arquivo sem espaço) é cortada. */
  function quebrar(texto, fonte, tamanho, largura) {
    const linhas = [];
    const cabe = (t) => fonte.widthOfTextAtSize(t, tamanho) <= largura;
    let atual = '';
    String(texto).split(/\s+/).forEach((p) => {
      const tent = atual ? `${atual} ${p}` : p;
      if (cabe(tent)) { atual = tent; return; }
      if (atual) linhas.push(atual);
      atual = p;
      while (atual.length > 1 && !cabe(atual)) {
        let i = atual.length - 1;
        while (i > 1 && !cabe(atual.slice(0, i))) i--;
        linhas.push(atual.slice(0, i));
        atual = atual.slice(i);
      }
    });
    if (atual) linhas.push(atual);
    return linhas;
  }

  /** Carimbo na faixa inferior da página: documento, hash do arquivo e selo do trâmite. */
  function carimbar(page, ctx, info, pg, npg) {
    const { fonte, negrito, f, tramites } = ctx;
    const W = page.getWidth();
    const t = info.a.tramite != null ? tramites.find((x) => x.seq === info.a.tramite) : null;
    const linhas = [
      `${RG.fluxos.identificacao(f)} · Documento ${info.n} de ${info.total}: ${info.a.arquivo}${npg > 1 ? ` · página ${pg} de ${npg} do documento` : ''}`,
      `SHA-256 do arquivo: ${info.a.sha256}`,
      t ? `Selado no trâmite ${t.seq} (${RG.fluxos.TIPOS[t.tipo] || t.tipo}) em ${dh(t.instante)} por ${t.nome} · Selo ${RG.selo.codigo(t.hash)}`
        : 'AGUARDANDO SELO: este anexo ainda não foi selado por um trâmite.',
    ].map(seguro);
    page.drawLine({ start: { x: 28, y: FAIXA - 2 }, end: { x: W - 28, y: FAIXA - 2 }, thickness: 0.6, color: AZUL() });
    linhas.forEach((ln, i) => {
      const tam = Math.min(6.6, (W - 120) / Math.max(1, fonte.widthOfTextAtSize(ln, 1)));
      page.drawText(ln, { x: 28, y: FAIXA - 11 - i * 9, size: tam, font: i === 0 ? negrito : fonte, color: AZUL() });
    });
  }

  /** Folha com o texto dado (anexo não incorporável ou com problema). */
  function folhaAviso(doc, ctx, info, titulo, mensagem) {
    const { fonte, negrito } = ctx;
    const page = doc.addPage([595.28, 841.89]);
    page.drawText(seguro(titulo), { x: 57, y: 770, size: 13, font: negrito, color: AZUL() });
    let y = 744;
    const a = info.a;
    [`Arquivo: ${a.arquivo}`, `Tamanho: ${(a.tamanho / 1024).toFixed(0)} KB · Tipo: ${a.tipo || 'não informado'}`, `SHA-256: ${a.sha256}`, `Enviado por: ${a.nome || '—'}`]
      .forEach((ln) => { quebrar(seguro(ln), fonte, 9.5, 480).forEach((l) => { page.drawText(l, { x: 57, y, size: 9.5, font: fonte }); y -= 13; }); });
    y -= 8;
    quebrar(seguro(mensagem), fonte, 10, 480).forEach((l) => { page.drawText(l, { x: 57, y, size: 10, font: fonte }); y -= 14; });
    carimbar(page, ctx, info, 1, 1);
  }

  /**
   * Incorpora as páginas do PDF anexo, em pé como são exibidas, cada uma com a faixa do carimbo do selo embaixo (sem
   * reduzir a página) e, por cima, as assinaturas e os carimbos aplicados (info.marcas). o.folha(page, i, n): numeração.
   */
  async function incorporarPdf(doc, ctx, info, bytes, o) {
    const { PDFDocument, degrees } = window.PDFLib;
    const origem = await PDFDocument.load(bytes, { updateMetadata: false });
    const paginas = origem.getPages();
    if (!paginas.length) throw new Error('o PDF não tem páginas.');
    const embutidas = await doc.embedPages(paginas);
    embutidas.forEach((emb, i) => {
      const ang = (((paginas[i].getRotation().angle % 360) + 360) % 360);
      const w0 = emb.width, h0 = emb.height;
      const W = ang % 180 ? h0 : w0, H = ang % 180 ? w0 : h0;
      // a página original é desenhada inteira, sem reduzir, e a página ganha uma faixa extra embaixo para o carimbo
      const page = doc.addPage([W, H + FAIXA]);
      const op = {};
      if (ang === 0) page.drawPage(emb, Object.assign(op, { x: 0, y: FAIXA }));
      else if (ang === 90) page.drawPage(emb, Object.assign(op, { x: 0, y: FAIXA + H, rotate: degrees(-90) }));
      else if (ang === 180) page.drawPage(emb, Object.assign(op, { x: W, y: FAIXA + H, rotate: degrees(-180) }));
      else page.drawPage(emb, Object.assign(op, { x: W, y: FAIXA, rotate: degrees(-270) }));
      const marcas = (info.marcas || []).filter((m) => m.pos && m.pos.p === i);
      if (marcas.length) RG.assinaturas.desenharMarcas(page, marcas, { fonte: ctx.fonte, negrito: ctx.negrito, base: FAIXA, altura: H });
      carimbar(page, ctx, info, i + 1, embutidas.length);
      if (o && o.folha) o.folha(page, i, embutidas.length);
    });
  }

  /**
   * Um documento anexo (PDF) com as marcações: as assinaturas e os carimbos aplicados, a faixa do selo e as folhas
   * numeradas ("Processo nº … · Fl. i/N"). O arquivo original continua guardado sem alteração.
   */
  async function documentoComMarcas(f, a, tramites, arquivos) {
    if (!window.PDFLib) throw new Error('Biblioteca PDF não carregada.');
    const { PDFDocument, StandardFonts } = window.PDFLib;
    const r = await RG.fluxos.lerAnexo(f.id, a);
    if (!r.confere) throw new Error('o arquivo guardado não confere com o hash registrado; baixe o original e avise o contador.');
    const doc = await PDFDocument.create();
    const c = { fonte: await doc.embedFont(StandardFonts.Helvetica), negrito: await doc.embedFont(StandardFonts.HelveticaBold), f, tramites };
    const lista = ordenarAnexos(arquivos || [a]);
    const n = Math.max(1, lista.findIndex((x) => x.id === a.id) + 1);
    const info = { a, n, total: lista.length || 1, marcas: RG.assinaturas.marcasDoArquivo(tramites, a.id) };
    await incorporarPdf(doc, c, info, new Uint8Array(await r.blob.arrayBuffer()), {
      folha: (page, i, total) => {
        const txt = seguro(`${RG.fluxos.identificacao(f)} · Doc. ${n} · Fl. ${i + 1}/${total}`);
        const w = c.negrito.widthOfTextAtSize(txt, 7.5);
        page.drawText(txt, { x: page.getWidth() - 20 - w, y: page.getHeight() - 14, size: 7.5, font: c.negrito, color: AZUL() });
      },
    });
    doc.setTitle(seguro(`${a.arquivo} - ${RG.fluxos.identificacao(f)}`));
    return new Blob([await doc.save()], { type: 'application/pdf' });
  }

  /**
   * Folhas da comunicação ou do despacho gerado para a assinatura (js/comunicacao-icp.js), copiadas para doc como são no
   * original, sem a faixa do selo. Devolve { paginas, marcar }: depois de pôr as folhas em doc, marcar() desenha nelas os
   * carimbos das assinaturas e os demais carimbos do processo.
   */
  async function folhasDoDocumento(doc, c, f, a, tramites) {
    const { PDFDocument, PDFName } = window.PDFLib;
    const r = await RG.fluxos.lerAnexo(f.id, a);
    if (!r.confere) throw new Error('o arquivo guardado não confere com o hash registrado; avise o contador.');
    const origem = await PDFDocument.load(await r.blob.arrayBuffer(), { updateMetadata: false });
    const paginas = await doc.copyPages(origem, origem.getPageIndices());
    paginas.forEach((pg) => pg.node.delete(PDFName.of('Annots'))); // o campo da assinatura, vazio no original
    const marcas = RG.assinaturas.marcasDoArquivo(tramites, a.id);
    return { paginas, marcar: () => paginas.forEach((pg, i) => RG.assinaturas.desenharMarcas(pg, marcas.filter((m) => m.pos && m.pos.p === i), { fonte: c.fonte, negrito: c.negrito, base: 0, altura: pg.getHeight() })) };
  }

  /** O documento gerado para a assinatura com os carimbos desenhados (o arquivo a entregar de quem assinou com a senha). */
  async function documentoAssinado(f, a, tramites) {
    if (!window.PDFLib) throw new Error('Biblioteca PDF não carregada.');
    const { PDFDocument, StandardFonts } = window.PDFLib;
    const doc = await PDFDocument.create();
    const c = { fonte: await doc.embedFont(StandardFonts.Helvetica), negrito: await doc.embedFont(StandardFonts.HelveticaBold) };
    const x = await folhasDoDocumento(doc, c, f, a, tramites);
    x.paginas.forEach((pg) => doc.addPage(pg));
    x.marcar();
    doc.setTitle(seguro(String(a.arquivo || '').replace(/\.pdf$/i, '')));
    return new Blob([await doc.save()], { type: 'application/pdf' });
  }

  async function incorporarImagem(doc, ctx, info, bytes, tipo) {
    const img = tipo === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const paisagem = img.width > img.height * 1.15;
    const W = paisagem ? 841.89 : 595.28, H = paisagem ? 595.28 : 841.89;
    const page = doc.addPage([W, H]);
    const m = 36, areaW = W - 2 * m, areaH = H - FAIXA - 2 * m;
    const esc = Math.min(areaW / img.width, areaH / img.height, 1.5);
    const w = img.width * esc, h = img.height * esc;
    page.drawImage(img, { x: (W - w) / 2, y: FAIXA + m + (areaH - h) / 2, width: w, height: h });
    carimbar(page, ctx, info, 1, 1);
  }

  /**
   * PDF completo do processo: o PDF-resumo (conteúdo, índice de anexos e tramitação) seguido dos documentos
   * anexos, com o carimbo do selo em cada página e a numeração de folhas.
   */
  async function gerarCompleto(f, tramites, arquivos, ctx, aoProgresso) {
    ctx = Object.assign({}, ctx);
    const lista = ordenarAnexos(arquivos);
    // a comunicação em papel timbrado é montada à parte (pdfmake) e entra nas primeiras folhas do PDF
    const comDoc = f.layout === 'comunicacao' && !!window.PDFLib && !!RG.comunicacao;
    // despachos em papel timbrado: entram entre os anexos, na ordem dos trâmites
    const despachos = tramites.filter(temDespacho);
    // documentos gerados para a assinatura: a comunicação como está agora e os despachos entram no lugar deles (com as
    // assinaturas), e não de novo entre os anexos
    const D = RG.comunicacaoIcp;
    const envios = tramites.filter((t) => t.dadosJSON != null);
    const selado = envios.length ? envios[envios.length - 1] : null;
    const dadosCom = comDoc ? JSON.parse((selado && selado.dadosJSON) || f.dadosJSON) : null;
    const estado = { f, tramites, arquivos: lista };
    const docCom = D && comDoc ? D.daComunicacao(estado, dadosCom) : null;
    const nasFolhas = new Map();
    const repetido = (a, texto) => { if (a) lista.forEach((x) => { if (x.id === a.id || (x.delta && x.versaoDe === a.id)) nasFolhas.set(x.id, texto); }); };
    repetido(docCom, 'É o documento das primeiras folhas deste PDF.');
    if (D) despachos.forEach((t) => repetido(D.doDespacho(estado, t), `É o despacho do trâmite ${t.seq}, nas folhas adiante.`));
    ctx.nasFolhas = nasFolhas;
    if (!window.PDFLib || (!lista.length && !comDoc && !despachos.length)) return gerar(f, tramites, arquivos, ctx);
    const { PDFDocument, StandardFonts } = window.PDFLib;
    ctx.incorporar = true;
    ctx.documentoEmFolhas = comDoc;
    const base = await gerar(f, tramites, arquivos, ctx);
    const doc = await PDFDocument.load(await base.arrayBuffer());
    let nDoc = 0;
    const c = { fonte: await doc.embedFont(StandardFonts.Helvetica), negrito: await doc.embedFont(StandardFonts.HelveticaBold), f, tramites };
    const problemas = [];
    if (comDoc) {
      if (aoProgresso) aoProgresso('Montando o documento em papel timbrado…');
      const dados = dadosCom;
      let assinado = null;
      if (docCom && D.marcaDe(tramites, docCom)) { try { assinado = await folhasDoDocumento(doc, c, f, docCom, tramites); } catch (e) { problemas.push(docCom.arquivo); } }
      const timbrado = dados.timbradoId ? (ctx.timbrados || []).find((x) => x.id === dados.timbradoId) || null : null;
      let paginas = assinado && assinado.paginas;
      if (!paginas) {
        const docPdf = await RG.comunicacao.pdf(dados, timbrado, ctxComunicacao(f, selado));
        const origem = await PDFDocument.load(await docPdf.arrayBuffer());
        paginas = await doc.copyPages(origem, origem.getPageIndices());
      }
      paginas.forEach((pg, i) => doc.insertPage(i, pg));
      if (assinado) assinado.marcar();
      nDoc = paginas.length;
    }
    // folhas em papel timbrado (documento e despachos): a numeração vai no canto superior direito
    const timbradas = new Set(Array.from({ length: nDoc }, (x, i) => i));
    // anexos e despachos na ordem dos trâmites (no mesmo trâmite, o despacho vem antes dos anexos)
    const itens = lista.map((a, i) => ({ a, n: i + 1, ordem: (a.tramite == null ? 1e9 : a.tramite) + 0.5 })).filter((x) => !nasFolhas.has(x.a.id))
      .concat(despachos.map((t) => ({ t, ordem: t.seq })))
      .sort((x, y) => x.ordem - y.ordem);
    for (const item of itens) {
      if (item.t) {
        const t = item.t;
        if (aoProgresso) aoProgresso(`Montando o despacho do trâmite ${t.seq}…`);
        try {
          const dd = RG.comunicacao.dadosDespacho(t);
          const arq = D ? D.doDespacho(estado, t) : null;
          if (arq) {
            const x = await folhasDoDocumento(doc, c, f, arq, tramites);
            x.paginas.forEach((pg) => { timbradas.add(doc.getPageCount()); doc.addPage(pg); });
            x.marcar();
            continue;
          }
          const tb = dd.timbradoId ? (ctx.timbrados || []).find((x) => x.id === dd.timbradoId) || null : null;
          const pdfD = await RG.comunicacao.pdf(dd, tb, { processo: RG.fluxos.avulsa(f) ? '' : RG.fluxos.rotuloNumero(f), selo: RG.comunicacao.seloDe(t) });
          const origemD = await PDFDocument.load(await pdfD.arrayBuffer());
          const pags = await doc.copyPages(origemD, origemD.getPageIndices());
          pags.forEach((pg) => { timbradas.add(doc.getPageCount()); doc.addPage(pg); });
        } catch (e) { problemas.push(`despacho do trâmite ${t.seq}`); }
        continue;
      }
      const a = item.a;
      const i = item.n - 1;
      const info = { a, n: item.n, total: lista.length, marcas: RG.assinaturas.marcasDoArquivo(tramites, a.id) };
      // versão assinada com certificado digital: as folhas são as do documento original (já incorporado, com as
      // assinaturas desenhadas); entra uma folha de referência, e o arquivo assinado é baixado no processo
      if (a.delta) {
        const raiz = lista.find((x) => x.id === a.versaoDe);
        folhaAviso(doc, c, info, 'Versão assinada com certificado digital (ICP-Brasil)',
          `Este anexo é o documento ${raiz ? `"${raiz.arquivo}"` : 'original'} com a(s) assinatura(s) digital(is) ICP-Brasil acrescentada(s) ao fim do arquivo${a.icp && a.icp.assinantes ? `: ${a.icp.assinantes}` : ''}. As folhas são as do documento original, incorporado neste PDF com as assinaturas desenhadas. Para conferir as assinaturas, baixe o arquivo em Anexos (ou no visualizador) e valide-o em https://validar.iti.gov.br.`);
        continue;
      }
      if (aoProgresso) aoProgresso(`Incorporando o anexo ${i + 1} de ${lista.length}: ${a.arquivo}…`);
      const antes = doc.getPageCount();
      try {
        const r = await RG.fluxos.lerAnexo(f.id, a);
        if (!r.confere) { folhaAviso(doc, c, info, 'ATENÇÃO: o arquivo não confere com o hash registrado', 'O conteúdo guardado no servidor tem SHA-256 diferente do registrado no selo do processo (arquivo alterado ou corrompido). O conteúdo não foi incorporado a este PDF.'); problemas.push(a.arquivo); continue; }
        const bytes = new Uint8Array(await r.blob.arrayBuffer());
        const tipo = tipoDe(a);
        if (tipo === 'pdf') await incorporarPdf(doc, c, info, bytes);
        else if (tipo === 'png' || tipo === 'jpg') await incorporarImagem(doc, c, info, bytes, tipo);
        else folhaAviso(doc, c, info, 'Documento anexo: arquivo não incorporável ao PDF', 'Este tipo de arquivo (planilha, XML, texto ou outro) não pode ser convertido em páginas. Ele está guardado no processo: use o botão Baixar em Anexos. O SHA-256 acima identifica o arquivo e consta do selo do trâmite.');
      } catch (e) {
        while (doc.getPageCount() > antes) doc.removePage(doc.getPageCount() - 1);
        folhaAviso(doc, c, info, 'Documento anexo: não foi possível incorporar ao PDF', `Motivo: ${e.message}. O arquivo continua guardado no processo (botão Baixar em Anexos).`);
        problemas.push(a.arquivo);
      }
    }
    // numeração de folhas em todas as páginas
    const n = doc.getPageCount();
    doc.getPages().forEach((page, k) => {
      const txt = `Fls. ${k + 1}/${n}`;
      const w = c.negrito.widthOfTextAtSize(txt, 8);
      // nas folhas do documento timbrado o rodapé é ilustrado: a numeração vai no canto superior direito
      page.drawText(txt, { x: page.getWidth() - 28 - w, y: timbradas.has(k) ? page.getHeight() - 20 : 8, size: 8, font: c.negrito, color: AZUL() });
    });
    doc.setTitle(seguro(`${RG.fluxos.identificacao(f)} - ${f.titulo}`));
    const saida = await doc.save();
    const blob = new Blob([saida], { type: 'application/pdf' });
    blob.problemas = problemas;
    return blob;
  }

  RG.fluxosPDF = { gerar, gerarCompleto, documentoComMarcas, documentoAssinado, tipoDe, ordenar: ordenarAnexos };
})(window.RG = window.RG || {});
