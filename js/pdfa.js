/*
 * PDF/A-2u (ISO 19005-2, nível U: o nível B mais o texto pesquisável, com cada letra ligada ao seu caractere Unicode)
 * para o relatório de gestão, exigido pelo TCE-MS para os documentos da prestação de contas. O pdfmake já embute as
 * fontes (Roboto) com o mapa de texto (ToUnicode); falta o que o PDF/A acrescenta ao PDF comum, feito aqui com o
 * pdf-lib: metadados XMP (com a identificação PDF/A) coerentes com o dicionário Info, a intenção de saída
 * (OutputIntent) com o perfil de cor sRGB, o identificador do arquivo (/ID), anotações marcadas para impressão,
 * o hífen inseparável lido como hífen comum (hifenPesquisavel) e cabeçalho PDF 1.7.
 * A parte 2 (e não a 1) porque o brasão em PNG pode ter transparência, que o PDF/A-1 não admite.
 * Conferido com o validador veraPDF (perfil PDF/A-2U). O arquivo sai sem fluxos de objetos (object streams), para as
 * assinaturas digitais poderem ser acrescentadas depois por atualização incremental (RG.icp).
 *
 * RG.pdfa.converter(bytes, { titulo, autor, assunto, palavras, criador }) → Promise<Uint8Array>
 * RG.pdfa.aplicar(doc, opcoes) faz o mesmo num PDFDocument já aberto (sem salvar).
 */
(function (RG) {
  'use strict';

  // Perfil de cor sRGB IEC61966-2.1 (gerado pela biblioteca LittleCMS, "sRGB built-in", uso livre), 588 bytes.
  const ICC_SRGB = 'AAACTGxjbXMEQAAAbW50clJHQiBYWVogB+oADAAVAAsAMwAGYWNzcEFQUEwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1sY21zAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALZGVzYwAAAQgAAAA2Y3BydAAAAUAAAABMd3RwdAAAAYwAAAAUY2hhZAAAAaAAAAAsclhZWgAAAcwAAAAUYlhZWgAAAeAAAAAUZ1hZWgAAAfQAAAAUclRSQwAAAggAAAAgZ1RSQwAAAggAAAAgYlRSQwAAAggAAAAgY2hybQAAAigAAAAkbWx1YwAAAAAAAAABAAAADGVuVVMAAAAaAAAAHABzAFIARwBCACAAYgB1AGkAbAB0AC0AaQBuAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAADAAAAAcAE4AbwAgAGMAbwBwAHkAcgBpAGcAaAB0ACwAIAB1AHMAZQAgAGYAcgBlAGUAbAB5WFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDEIAAAXe///zJQAAB5MAAP2Q///7of///aIAAAPcAADAblhZWiAAAAAAAABvoAAAOPUAAAOQWFlaIAAAAAAAACSfAAAPhAAAtsNYWVogAAAAAAAAYpcAALeHAAAY2XBhcmEAAAAAAAMAAAACZmYAAPKnAAANWQAAE9AAAApbY2hybQAAAAAAAwAAAACj1wAAVHsAAEzNAACZmgAAJmYAAA9c';
  const CONDICAO = 'sRGB IEC61966-2.1';
  const PRODUTOR = 'Relatório de Gestão – Anexo II (pdfmake e pdf-lib)';

  function deB64(t) {
    const s = atob(t);
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  }

  const xml = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    // caracteres de controle não são aceitos em XML
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');

  /** Data no formato do XMP, em UTC e sem frações de segundo (o dicionário Info guarda até os segundos). */
  const dataXmp = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

  function xmp(m) {
    const linhas = [
      '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
      ' <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
      '  <rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">',
      '   <pdfaid:part>2</pdfaid:part>',
      '   <pdfaid:conformance>U</pdfaid:conformance>',
      '  </rdf:Description>',
      '  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">',
      '   <dc:format>application/pdf</dc:format>',
    ];
    if (m.titulo) linhas.push(`   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xml(m.titulo)}</rdf:li></rdf:Alt></dc:title>`);
    if (m.autor) linhas.push(`   <dc:creator><rdf:Seq><rdf:li>${xml(m.autor)}</rdf:li></rdf:Seq></dc:creator>`);
    if (m.assunto) linhas.push(`   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xml(m.assunto)}</rdf:li></rdf:Alt></dc:description>`);
    linhas.push(
      '  </rdf:Description>',
      '  <rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">',
      `   <xmp:CreatorTool>${xml(m.criador)}</xmp:CreatorTool>`,
      `   <xmp:CreateDate>${dataXmp(m.criacao)}</xmp:CreateDate>`,
      `   <xmp:ModifyDate>${dataXmp(m.modificacao)}</xmp:ModifyDate>`,
      `   <xmp:MetadataDate>${dataXmp(m.modificacao)}</xmp:MetadataDate>`,
      '  </rdf:Description>',
      '  <rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">',
      `   <pdf:Producer>${xml(m.produtor)}</pdf:Producer>`);
    if (m.palavras) linhas.push(`   <pdf:Keywords>${xml(m.palavras)}</pdf:Keywords>`);
    linhas.push('  </rdf:Description>', ' </rdf:RDF>', '</x:xmpmeta>', '<?xpacket end="w"?>');
    return linhas.join('\n');
  }

  /** Bytes aleatórios em hexadecimal (identificador do arquivo). */
  function hexAleatorio(n) {
    const b = new Uint8Array(n);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  /**
   * No texto justificado o render-pdf troca o hífen entre letras pelo hífen inseparável (U+2011), por causa do
   * pdfmake ("Ressalta- se"). O desenho fica, mas no mapa de texto (ToUnicode) das fontes ele passa a valer como hífen
   * comum (U+002D): sem isso, a busca por "auto-organização" ou "e-Sfinge" não acha a palavra, e o texto copiado
   * leva o caractere especial.
   */
  function hifenPesquisavel(doc) {
    const L = window.PDFLib;
    const ctx = doc.context;
    const feitos = new Set();
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      if (!(obj instanceof L.PDFDict) || obj.get(L.PDFName.of('Type')) !== L.PDFName.of('Font')) continue;
      const ref = obj.get(L.PDFName.of('ToUnicode'));
      if (!(ref instanceof L.PDFRef) || feitos.has(ref.toString())) continue;
      feitos.add(ref.toString());
      const st = ctx.lookup(ref);
      if (!(st instanceof L.PDFRawStream)) continue;
      let txt = '';
      try {
        const b = L.decodePDFRawStream(st).decode();
        for (let i = 0; i < b.length; i += 0x8000) txt += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      } catch (e) { continue; }
      // Só nos valores (entre colchetes do bfrange e no destino do bfchar), nunca nos códigos das letras.
      const trocar = (s) => s.replace(/(<|\s)2011(?=[>\s])/gi, '$1002d');
      const novo = txt
        .replace(/\[([^\]]*)\]/g, (m, dentro) => '[' + trocar(dentro) + ']')
        .replace(/(beginbfchar[\s\S]*?endbfchar)/g, (bloco) => bloco.replace(/(<[0-9a-f]+>\s+)<([0-9a-f\s]+)>/gi, (m, src, dst) => src + trocar('<' + dst + '>')));
      if (novo === txt) continue;
      const bytes = new Uint8Array(novo.length);
      for (let i = 0; i < novo.length; i++) bytes[i] = novo.charCodeAt(i) & 0xff;
      ctx.assign(ref, ctx.flateStream(bytes));
    }
  }

  /** Acrescenta ao PDFDocument aberto o que o PDF/A-2u exige (não salva). */
  function aplicar(doc, o) {
    o = o || {};
    const { PDFName, PDFString, PDFHexString, PDFNumber, PDFDict, PDFHeader } = window.PDFLib;
    const ctx = doc.context;
    // Datas sem frações de segundo, para o Info e o XMP dizerem exatamente o mesmo.
    const seg = (d) => new Date(Math.floor(d.getTime() / 1000) * 1000);
    const m = {
      titulo: o.titulo != null ? o.titulo : (doc.getTitle() || ''),
      autor: o.autor != null ? o.autor : (doc.getAuthor() || ''),
      assunto: o.assunto != null ? o.assunto : (doc.getSubject() || ''),
      palavras: o.palavras != null ? o.palavras : (doc.getKeywords() || ''),
      criador: o.criador || doc.getCreator() || 'Relatório de Gestão – Anexo II',
      produtor: PRODUTOR,
      criacao: seg(o.criacao || doc.getCreationDate() || new Date()),
      modificacao: seg(o.modificacao || new Date()),
    };
    if (m.modificacao < m.criacao) m.modificacao = m.criacao;

    // Dicionário Info refeito com os mesmos valores do XMP (o PDF/A exige que concordem).
    const info = ctx.obj({});
    const texto = (v) => PDFHexString.fromText(v);
    if (m.titulo) info.set(PDFName.of('Title'), texto(m.titulo));
    if (m.autor) info.set(PDFName.of('Author'), texto(m.autor));
    if (m.assunto) info.set(PDFName.of('Subject'), texto(m.assunto));
    if (m.palavras) info.set(PDFName.of('Keywords'), texto(m.palavras));
    info.set(PDFName.of('Creator'), texto(m.criador));
    info.set(PDFName.of('Producer'), texto(m.produtor));
    info.set(PDFName.of('CreationDate'), PDFString.fromDate(m.criacao));
    info.set(PDFName.of('ModDate'), PDFString.fromDate(m.modificacao));
    ctx.trailerInfo.Info = ctx.register(info);

    const cat = doc.catalog;
    const meta = ctx.stream(new TextEncoder().encode(xmp(m)), { Type: 'Metadata', Subtype: 'XML' });
    cat.set(PDFName.of('Metadata'), ctx.register(meta));

    const icc = ctx.flateStream(deB64(ICC_SRGB), { N: 3 });
    const intencao = ctx.obj({ Type: 'OutputIntent', S: 'GTS_PDFA1' });
    intencao.set(PDFName.of('OutputConditionIdentifier'), PDFString.of(CONDICAO));
    intencao.set(PDFName.of('Info'), PDFString.of(CONDICAO));
    intencao.set(PDFName.of('RegistryName'), PDFString.of('http://www.color.org'));
    intencao.set(PDFName.of('DestOutputProfile'), ctx.register(icc));
    cat.set(PDFName.of('OutputIntents'), ctx.obj([ctx.register(intencao)]));
    if (!cat.get(PDFName.of('Lang'))) cat.set(PDFName.of('Lang'), PDFString.of(o.idioma || 'pt-BR'));

    // Anotações (links, campos de assinatura): impressas e visíveis, como o PDF/A exige.
    doc.getPages().forEach((p) => {
      const annots = p.node.Annots();
      if (!annots) return;
      for (let i = 0; i < annots.size(); i++) {
        const a = annots.lookup(i, PDFDict);
        if (!a) continue;
        const tipo = a.lookup(PDFName.of('Subtype'));
        if (tipo && tipo.asString && tipo.asString() === '/Popup') continue;
        const f = a.lookup(PDFName.of('F'));
        const atual = f && f.asNumber ? f.asNumber() : 0;
        a.set(PDFName.of('F'), PDFNumber.of((atual | 4) & ~(1 | 2 | 32)));
      }
    });
    const form = cat.lookup(PDFName.of('AcroForm'));
    if (form instanceof PDFDict) form.delete(PDFName.of('NeedAppearances'));

    hifenPesquisavel(doc);

    if (!ctx.trailerInfo.ID) {
      const id = hexAleatorio(16);
      ctx.trailerInfo.ID = ctx.obj([PDFHexString.of(id), PDFHexString.of(id)]);
    }
    ctx.header = PDFHeader.forVersion(1, 7);
    return m;
  }

  const salvar = (doc) => doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });

  /** Converte o PDF gerado pelo pdfmake em PDF/A-2u. */
  async function converter(bytes, o) {
    const doc = await window.PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    aplicar(doc, o);
    return salvar(doc);
  }

  RG.pdfa = { converter, aplicar, salvar, xmp, CONDICAO };
})(window.RG = window.RG || {});
