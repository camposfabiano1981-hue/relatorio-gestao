/*
 * Assinatura digital ICP-Brasil com o Assinador SERPRO (programa gratuito do SERPRO, instalado no computador de quem
 * assina; funciona com certificado A1 ou A3 de qualquer autoridade certificadora da ICP-Brasil).
 *
 * Conversa com o Assinador (protocolo publicado pelo SERPRO em assinadorserpro.estaleiro.serpro.gov.br/minimalista):
 *  - http://127.0.0.1:65056/verify.gif responde quando o programa está aberto;
 *  - wss://127.0.0.1:65156/signer/ recebe comandos em JSON ({ command, type, inputData, requestId }) e responde com o
 *    mesmo requestId: { signature (base64), original } | { actionCanceled: true } | { error }.
 *  - "sign" com type "hash" assina o resumo (SHA-256 no Windows, por limitação do driver do token; SHA-512 nos demais)
 *    e devolve a assinatura CMS destacada (CAdES), que é encaixada no PDF; type "pdf" assina o PDF inteiro.
 *
 * PDF com assinatura (PAdES, SubFilter ETSI.CAdES.detached): campo de assinatura com a aparência do carimbo da
 * pessoa, /ByteRange e /Contents com espaço reservado; o resumo cobre o arquivo todo, menos o espaço da assinatura.
 * PDF de teste (#/certificado): a assinatura entra salvando o PDF de novo (prepararPdf). Relatório de gestão, com vários
 * signatários: os campos de assinatura são reservados ao gerar o PDF/A (reservarCampos) e cada assinatura é
 * acrescentada no fim do arquivo, por atualização incremental (prepararCampo), sem alterar o que já foi assinado.
 * Nada sai do computador: o PDF é montado no navegador e assinado pelo Assinador local.
 */
(function (RG) {
  'use strict';

  const PORTA_WS = 65156;
  const PORTA_HTTP = 65056;
  const URL_WS = `wss://127.0.0.1:${PORTA_WS}/signer/`;
  const URL_VERIFICA = `http://127.0.0.1:${PORTA_HTTP}/`;
  const URL_AUTORIZA = `https://127.0.0.1:${PORTA_WS}/`;
  const DOWNLOAD = 'https://artefatos-assinador.serpro.gov.br/downloads/';
  const ESPACO = 16384; // bytes reservados no PDF para a assinatura (CMS com a cadeia de certificados)
  const ESPACO_RELATORIO = 24576; // no relatório (PDF/A: o texto da assinatura não pode passar de 32767 bytes)
  const MARCA = '**********';
  const CARIMBO_RELATORIO = { w: 210, h: 58 }; // tamanho do carimbo da assinatura no relatório (pt)

  class Cancelado extends Error {
    constructor() { super('A assinatura foi cancelada na janela do Assinador SERPRO.'); this.cancelado = true; }
  }

  // ---------- base64 ----------

  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function deB64(t) {
    const s = atob(String(t || '').replace(/\s+/g, ''));
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  }
  const latin1 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return s; };

  /** Algoritmo do resumo: SHA-256 no Windows (o driver do token não aceita SHA-512 lá, segundo o SERPRO), SHA-512 nos demais. */
  function algoritmoResumo() {
    const p = navigator.platform || (navigator.userAgentData && navigator.userAgentData.platform) || '';
    return /^win/i.test(p) ? 'SHA-256' : 'SHA-512';
  }

  // ---------- Assinador SERPRO ----------

  /** O Assinador está aberto neste computador? (imagem servida por ele; não depende do certificado do canal seguro) */
  function assinadorAberto(ms) {
    return new Promise((ok) => {
      const img = new Image();
      const t = setTimeout(() => { img.onload = img.onerror = null; ok(false); }, ms || 4000);
      img.onload = () => { clearTimeout(t); ok(true); };
      img.onerror = () => { clearTimeout(t); ok(false); };
      img.src = URL_VERIFICA + 'verify.gif?t=' + Date.now();
    });
  }

  let ws = null;
  let seq = 0;
  const pendentes = new Map();

  function falharPendentes(erro) {
    pendentes.forEach((p) => { clearTimeout(p.t); p.falha(erro); });
    pendentes.clear();
  }

  /** Abre o canal seguro com o Assinador (wss). Falha quando o programa não está aberto ou o navegador não o autorizou. */
  function conectar(ms) {
    if (ws && ws.readyState === 1) return Promise.resolve(true);
    if (ws && ws.readyState === 0) ws.close();
    return new Promise((ok, falha) => {
      let aberto = false;
      const sock = new WebSocket(URL_WS);
      ws = sock;
      const t = setTimeout(() => { if (!aberto) { sock.close(); falha(new Error('O Assinador SERPRO não respondeu a tempo.')); } }, ms || 6000);
      sock.onopen = () => { aberto = true; clearTimeout(t); ok(true); };
      sock.onerror = () => { if (!aberto) { clearTimeout(t); falha(new Error('O navegador não conseguiu abrir o canal seguro com o Assinador SERPRO.')); } };
      sock.onclose = () => {
        if (!aberto) { clearTimeout(t); falha(new Error('O Assinador SERPRO recusou a conexão.')); }
        if (ws === sock) ws = null;
        falharPendentes(new Error('O Assinador SERPRO fechou a conexão.'));
      };
      sock.onmessage = (e) => {
        let r = null;
        try { r = JSON.parse(e.data); } catch (x) { return; }
        const id = r && r.requestId != null ? String(r.requestId) : '';
        const p = id && pendentes.get(id);
        if (!p) { if (r && r.error && pendentes.size === 1) { const [k, q] = [...pendentes][0]; pendentes.delete(k); clearTimeout(q.t); q.falha(Object.assign(new Error(String(r.error)), { resposta: r })); } return; }
        pendentes.delete(id);
        clearTimeout(p.t);
        if (r.error) p.falha(Object.assign(new Error(String(r.error)), { resposta: r }));
        else p.ok(r);
      };
    });
  }

  function desconectar() {
    if (ws) { const s = ws; ws = null; try { s.close(); } catch (e) { /* ignora */ } }
    falharPendentes(new Error('Conexão encerrada.'));
  }

  const conectado = () => !!(ws && ws.readyState === 1);

  /** Envia um comando e espera a resposta (a pessoa pode levar um tempo digitando o PIN). */
  async function comando(obj, ms) {
    await conectar();
    const requestId = Date.now() * 100 + (seq++ % 100);
    const pedido = Object.assign({}, obj, { requestId });
    return new Promise((ok, falha) => {
      const t = setTimeout(() => { pendentes.delete(String(requestId)); falha(new Error('O Assinador SERPRO não respondeu a tempo (a janela de assinatura pode ter ficado aberta atrás de outra janela).')); }, ms || 180000);
      pendentes.set(String(requestId), { ok, falha, t });
      try { ws.send(JSON.stringify(pedido)); } catch (e) { pendentes.delete(String(requestId)); clearTimeout(t); falha(e); }
    });
  }

  /** Lista os comandos aceitos (diagnóstico; não pede o PIN). */
  const listar = () => comando({ command: 'list' }, 15000);

  /** Assina o resumo (bytes) com o certificado escolhido na janela do Assinador: devolve a assinatura CMS (bytes). */
  async function assinarResumo(resumo) {
    const r = await comando({ command: 'sign', type: 'hash', inputData: b64(resumo) });
    if (r.actionCanceled) throw new Cancelado();
    if (!r.signature) throw new Error('O Assinador SERPRO não devolveu a assinatura.');
    return { cms: deB64(r.signature), resposta: r };
  }

  /** Pede ao Assinador para assinar o PDF inteiro (o formato sai como configurado no Assinador). */
  async function assinarPdfInteiro(bytes) {
    const r = await comando({ command: 'sign', type: 'pdf', inputData: b64(bytes) });
    if (r.actionCanceled) throw new Cancelado();
    if (!r.signature) throw new Error('O Assinador SERPRO não devolveu o PDF assinado.');
    return { bytes: deB64(r.signature), resposta: r };
  }

  // ---------- PDF com espaço para a assinatura ----------

  /**
   * PDF de uma página com o carimbo desenhado (vira a aparência da assinatura). Sem caixa, a página tem o tamanho do
   * carimbo; com caixa { w, h }, a página tem o tamanho da caixa e o carimbo fica no meio (reduzido, se não couber).
   * info.mao: o carimbo impresso para assinar à mão (sem "Assinado digitalmente", data, código e QR code).
   */
  async function carimboPdf(carimbo, info, caixa) {
    const A = RG.assinaturas;
    const { PDFDocument, StandardFonts } = window.PDFLib;
    const mao = !!(info && info.mao);
    const tam = A.tamCarimboPessoal(carimbo, mao ? { mao: true } : { icp: true });
    const W = caixa ? caixa.w : tam.w;
    const H = caixa ? caixa.h : tam.h;
    const k = Math.min(1, W / tam.w, H / tam.h);
    const doc = await PDFDocument.create();
    const page = doc.addPage([W, H]);
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
    const pos = { p: 0, x: (W - tam.w * k) / 2, y: (H - tam.h * k) / 2, w: tam.w * k, h: tam.h * k };
    const m = { tipo: 'assinatura', icp: !mao, mao, pos, carimbo: A.normalizarCarimbo(carimbo),
      instante: (info && info.instante) || new Date(), codigo: (info && info.codigo) || '', cor: carimbo.cor };
    A.desenharMarcas(page, [m], { fonte, negrito, base: 0, altura: H });
    return { bytes: await doc.save(), w: W, h: H };
  }

  /** Ângulo da página (0, 90, 180 ou 270). */
  const anguloDe = (page) => (((page.getRotation().angle % 360) + 360) % 360);

  /**
   * Retângulo do PDF ([x1, y1, x2, y2], origem embaixo, sem a rotação da página) de uma posição como é exibida
   * ({ x, y, w, h } em pt, origem no canto superior esquerdo da folha em pé, como as marcas e as reservas). Usa a área
   * visível da folha (CropBox, ou a MediaBox), como o pdf.js e os leitores de PDF.
   */
  function retanguloPdf(page, pos) {
    const mb = page.getCropBox();
    const W = mb.width, H = mb.height;
    const { x, y, w, h } = pos;
    const ang = anguloDe(page);
    let r;
    if (ang === 90) r = [y, x, y + h, x + w];
    else if (ang === 180) r = [W - x - w, y, W - x, y + h];
    else if (ang === 270) r = [W - y - h, H - x - w, W - y, H - x];
    else r = [x, H - y - h, x + w, H - y];
    return [r[0] + mb.x, r[1] + mb.y, r[2] + mb.x, r[3] + mb.y].map((n) => Math.round(n * 100) / 100);
  }

  /**
   * Imprime na folha (conteúdo do PDF, não uma marca nem um campo) o carimbo de quem assina à mão, na posição dada (como
   * é exibida: { x, y, w, h }). Só antes da 1ª assinatura digital, que passa a cobri-lo. cache: Map para reaproveitar o
   * desenho entre as folhas.
   */
  async function imprimirCarimbo(doc, page, pos, carimbo, cache) {
    const { degrees } = window.PDFLib;
    const w = Math.round(pos.w * 100) / 100, hh = Math.round(pos.h * 100) / 100;
    const chave = `${w}x${hh}`;
    if (!cache.has(chave)) {
      const [emb] = await doc.embedPdf((await carimboPdf(carimbo, { mao: true }, { w, h: hh })).bytes);
      cache.set(chave, emb);
    }
    const [x1, y1, x2, y2] = retanguloPdf(page, pos);
    const ang = anguloDe(page);
    const [x, y] = ang === 90 ? [x2, y1] : ang === 180 ? [x2, y2] : ang === 270 ? [x1, y2] : [x1, y1];
    page.drawPage(cache.get(chave), { x, y, rotate: degrees(ang) });
  }

  /** Matriz da aparência para o carimbo ficar em pé numa folha girada (a aparência gira junto com a página). */
  const MATRIZ_ROTACAO = { 90: [0, 1, -1, 0, 0, 0], 180: [-1, 0, 0, -1, 0, 0], 270: [0, -1, 1, 0, 0, 0] };

  /**
   * Acrescenta a um PDFDocument (ainda sem assinatura) o campo de assinatura e o espaço reservado, e salva.
   * o = { pagina (índice), rect [x1, y1, x2, y2] em pt com origem embaixo (vazio = assinatura invisível),
   *       aparencia (bytes de um PDF de uma página: o carimbo), campo, nome, motivo, local, espaco }
   * Devolve { bytes, intervalo [0, a, b, c], espaco }.
   */
  async function prepararPdf(doc, o) {
    const { PDFName, PDFNumber, PDFHexString } = window.PDFLib;
    const ctx = doc.context;
    const espaco = o.espaco || ESPACO;
    const sigRef = ctx.register(dicionarioAssinatura(ctx, o, espaco));
    const page = doc.getPage(o.pagina == null ? doc.getPageCount() - 1 : o.pagina);
    const rect = o.rect && o.aparencia ? o.rect : [0, 0, 0, 0];
    const widget = ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', F: 4 + 128, Rect: rect });
    widget.set(PDFName.of('V'), sigRef);
    widget.set(PDFName.of('T'), PDFHexString.fromText(o.campo || 'Assinatura1'));
    widget.set(PDFName.of('P'), page.ref);
    if (o.aparencia) {
      const [emb] = await doc.embedPdf(o.aparencia);
      widget.set(PDFName.of('AP'), ctx.obj({ N: emb.ref }));
    }
    const widgetRef = ctx.register(widget);
    page.node.addAnnot(widgetRef);
    const form = doc.catalog.getOrCreateAcroForm();
    form.addField(widgetRef);
    form.dict.set(PDFName.of('SigFlags'), PDFNumber.of(3));

    const bytes = await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
    return marcarIntervalo(bytes, 0, espaco);
  }

  /**
   * Marca o /ByteRange da assinatura acrescentada a partir de `desde` (bytes do arquivo inteiro, alterados no lugar).
   * Devolve { bytes, intervalo [0, a, b, c], espaco }.
   */
  function marcarIntervalo(bytes, desde, espaco) {
    const s = latin1(bytes);
    const zeros = '<' + '0'.repeat(espaco * 2) + '>';
    const a = s.indexOf(zeros, desde);
    if (a < 0 || s.indexOf(zeros, a + 1) >= 0) throw new Error('Não foi possível reservar o espaço da assinatura no PDF.');
    const b = a + zeros.length;
    const intervalo = [0, a, b, bytes.length - b];
    const iBr = s.indexOf('/ByteRange', desde);
    const ini = s.indexOf('[', iBr);
    const fim = s.indexOf(']', ini);
    if (iBr < 0 || ini < 0 || fim < 0 || s.slice(ini, fim).indexOf(MARCA) < 0) throw new Error('Não foi possível marcar o intervalo assinado no PDF.');
    let txt = `[${intervalo.join(' ')}`;
    const largura = fim - ini;
    if (txt.length > largura) throw new Error('O intervalo assinado não coube no PDF.');
    txt += ' '.repeat(largura - txt.length);
    for (let i = 0; i < txt.length; i++) bytes[ini + i] = txt.charCodeAt(i);
    return { bytes, intervalo, espaco };
  }

  /** Dicionário da assinatura com o intervalo e o espaço ainda por preencher. */
  function dicionarioAssinatura(ctx, o, espaco) {
    const { PDFName, PDFNumber, PDFHexString, PDFString, PDFArray } = window.PDFLib;
    const br = PDFArray.withContext(ctx);
    br.push(PDFNumber.of(0));
    br.push(PDFName.of(MARCA)); br.push(PDFName.of(MARCA)); br.push(PDFName.of(MARCA));
    const sig = ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'ETSI.CAdES.detached' });
    sig.set(PDFName.of('ByteRange'), br);
    sig.set(PDFName.of('Contents'), PDFHexString.of('0'.repeat(espaco * 2)));
    sig.set(PDFName.of('M'), PDFString.fromDate(o.instante || new Date()));
    if (o.motivo) sig.set(PDFName.of('Reason'), PDFHexString.fromText(o.motivo));
    if (o.local) sig.set(PDFName.of('Location'), PDFHexString.fromText(o.local));
    return sig;
  }

  // ---------- Vários signatários: campos reservados e atualização incremental ----------

  /** Nome para comparar pessoas: sem acentos, em maiúsculas, sem espaços repetidos. */
  const chaveNome = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

  /**
   * Reserva, num PDFDocument ainda não assinado, um campo de assinatura (vazio) para cada signatário:
   * campos = [{ nome, cargo, pagina (índice), rect [x1, y1, x2, y2], campo, tipo }]. O nome do campo é c.campo ou
   * "AssinaturaN" e o rótulo (/TU), "NOME – cargo". Os campos existem antes da 1ª assinatura, então cada assinante só
   * preenche o seu, sem acrescentar nada ao documento (as assinaturas anteriores continuam válidas). Não salva.
   * tipo 'carimbo': campo de texto somente leitura, vazio, que recebe o carimbo de quem assina numa folha a mais (o
   * balancete leva o carimbo em várias folhas e uma só assinatura); é preenchido na mesma revisão da assinatura, o que
   * os validadores tratam como preenchimento de formulário (permitido depois das assinaturas anteriores).
   */
  function reservarCampos(doc, campos) {
    const { PDFName, PDFNumber, PDFHexString, PDFString, PDFDict } = window.PDFLib;
    const ctx = doc.context;
    if (!campos.length) return;
    const form = doc.catalog.getOrCreateAcroForm();
    campos.forEach((c, i) => {
      const page = doc.getPage(c.pagina);
      const texto = c.tipo === 'carimbo';
      const w = c.rect[2] - c.rect[0];
      const hh = c.rect[3] - c.rect[1];
      const vazio = ctx.register(ctx.stream('', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, w, hh], Resources: {} }));
      const widget = ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: texto ? 'Tx' : 'Sig', F: 4, Rect: c.rect });
      widget.set(PDFName.of('T'), PDFString.of(c.campo || `Assinatura${i + 1}`));
      widget.set(PDFName.of('TU'), PDFHexString.fromText(c.cargo ? `${c.nome} – ${c.cargo}` : c.nome));
      if (texto) {
        widget.set(PDFName.of('Ff'), PDFNumber.of(1)); // somente leitura
        widget.set(PDFName.of('DA'), PDFString.of('/Helv 0 Tf 0 g'));
      }
      widget.set(PDFName.of('P'), page.ref);
      widget.set(PDFName.of('AP'), ctx.obj({ N: vazio }));
      const ref = ctx.register(widget);
      page.node.addAnnot(ref);
      form.addField(ref);
    });
    form.dict.delete(PDFName.of('NeedAppearances'));
    if (!form.dict.get(PDFName.of('SigFlags'))) form.dict.set(PDFName.of('SigFlags'), PDFNumber.of(0));
    if (campos.some((c) => c.tipo === 'carimbo') && !(form.dict.lookup(PDFName.of('DR')) instanceof PDFDict)) {
      const helv = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' }));
      form.dict.set(PDFName.of('DR'), ctx.obj({ Font: { Helv: helv } }));
      form.dict.set(PDFName.of('DA'), PDFString.of('/Helv 0 Tf 0 g'));
    }
  }

  /**
   * Campos de assinatura de um PDFDocument: [{ nome, rotulo, pessoa, cargo, ref, dict, widgets, pagina, rect, assinado,
   * byteRange }]. Com tipo '/Tx', os campos de texto (os carimbos reservados), com assinado = já preenchido.
   */
  function acharCampos(doc, tipo) {
    const ftAlvo = tipo || '/Sig';
    const { PDFName, PDFDict, PDFArray, PDFRef } = window.PDFLib;
    const ctx = doc.context;
    const acro = doc.catalog.lookup(PDFName.of('AcroForm'));
    if (!(acro instanceof PDFDict)) return [];
    const paginas = doc.getPages();
    const paginaDe = (wref, wd) => {
      const p = wd.get(PDFName.of('P'));
      if (p instanceof PDFRef) { const i = paginas.findIndex((x) => x.ref.objectNumber === p.objectNumber); if (i >= 0) return i; }
      return paginas.findIndex((x) => { const a = x.node.Annots(); return !!a && a.asArray().some((r) => r instanceof PDFRef && r.objectNumber === wref.objectNumber); });
    };
    const texto = (d, k) => { const v = d.lookup(PDFName.of(k)); return v && v.decodeText ? v.decodeText() : ''; };
    const out = [];
    const vistos = new Set();
    const visitar = (ref, pai, ftPai) => {
      if (!(ref instanceof PDFRef) || vistos.has(ref.objectNumber)) return;
      vistos.add(ref.objectNumber);
      const d = ctx.lookup(ref);
      if (!(d instanceof PDFDict)) return;
      const parte = texto(d, 'T');
      const nome = [pai, parte].filter(Boolean).join('.');
      const ftv = d.lookup(PDFName.of('FT'));
      const ft = ftv ? ftv.asString() : ftPai;
      const kids = d.lookup(PDFName.of('Kids'));
      const filhos = kids instanceof PDFArray ? kids.asArray().filter((k) => k instanceof PDFRef) : [];
      const sub = filhos.filter((k) => { const kd = ctx.lookup(k); return kd instanceof PDFDict && kd.get(PDFName.of('T')); });
      if (sub.length) { sub.forEach((k) => visitar(k, nome, ft)); return; }
      if (ft !== ftAlvo) return;
      const widgets = (filhos.length ? filhos : [ref]).map((wr) => ({ ref: wr, dict: ctx.lookup(wr) })).filter((w) => w.dict instanceof PDFDict);
      const w0 = widgets[0];
      const rect = w0 && w0.dict.lookup(PDFName.of('Rect'));
      const v = d.lookup(PDFName.of('V'));
      const br = v instanceof PDFDict ? v.lookup(PDFName.of('ByteRange')) : null;
      const preenchido = ftAlvo === '/Sig' ? v instanceof PDFDict : !!(v && v.decodeText && v.decodeText());
      const rotulo = texto(d, 'TU');
      const [pessoa, ...resto] = rotulo.split(' – ');
      out.push({
        nome, rotulo, pessoa: rotulo ? pessoa : '', cargo: resto.join(' – '), ref, dict: d, widgets,
        pagina: w0 ? paginaDe(w0.ref, w0.dict) : -1,
        rect: rect instanceof PDFArray ? rect.asArray().map((n) => (n.asNumber ? n.asNumber() : 0)) : null,
        assinado: preenchido,
        byteRange: br instanceof PDFArray ? br.asArray().map((n) => (n.asNumber ? n.asNumber() : -1)) : null,
      });
    };
    const fields = acro.lookup(PDFName.of('Fields'));
    if (fields instanceof PDFArray) fields.asArray().forEach((r) => visitar(r, '', null));
    return out;
  }

  /** Lê os campos de assinatura de um PDF (bytes), sem os objetos internos. */
  async function camposDeAssinatura(bytes) {
    const doc = await window.PDFLib.PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    return acharCampos(doc).map(({ nome, rotulo, pessoa, cargo, pagina, rect, assinado, byteRange }) => ({ nome, rotulo, pessoa, cargo, pagina, rect, assinado, byteRange }));
  }

  /**
   * Prepara a assinatura de um campo já reservado, por atualização incremental: o arquivo original fica intacto, e
   * no fim dele são acrescentados o dicionário da assinatura, a aparência (o carimbo), o campo e o formulário
   * alterados, uma nova tabela de referências (xref) e o trailer com /Prev. Assim as assinaturas anteriores continuam
   * cobrindo exatamente o que assinaram.
   * o = { campo (nome), aparencia, motivo, local, espaco, instante, preencher }. aparencia: bytes de um PDF de uma
   * página (o carimbo) ou função async (w, h) => bytes, chamada com o tamanho do campo como é exibido.
   * preencher = { campos: [nomes dos campos de texto reservados], valor (texto), aparencia (como a de cima) }: os
   * carimbos da mesma pessoa nas outras folhas, gravados na mesma revisão da assinatura.
   * Devolve { bytes, intervalo, espaco } (como prepararPdf).
   */
  async function prepararCampo(original, o) {
    const { PDFDocument, PDFName, PDFNumber, PDFDict, PDFRef, PDFHexString } = window.PDFLib;
    const cauda = latin1(original.subarray(Math.max(0, original.length - 2048)));
    const mx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(cauda);
    if (!mx) throw new Error('O PDF não termina como esperado (falta o "startxref" no fim do arquivo).');
    const anterior = +mx[1];
    if (latin1(original.subarray(anterior, anterior + 4)) !== 'xref') {
      throw new Error('Este PDF usa uma tabela de referências compactada, que a plataforma ainda não sabe continuar. Assine a versão gerada pela plataforma (e as assinaturas feitas nela).');
    }
    const iTr = latin1(original.subarray(anterior, Math.min(original.length, anterior + 400000))).indexOf('trailer');
    const mSize = iTr >= 0 ? /\/Size\s+(\d+)/.exec(latin1(original.subarray(anterior + iTr, Math.min(original.length, anterior + iTr + 2048)))) : null;
    const doc = await PDFDocument.load(original, { updateMetadata: false });
    const ctx = doc.context;
    if (ctx.trailerInfo.Encrypt) throw new Error('O PDF está protegido (criptografado) e não pode ser assinado aqui.');
    const maior = ctx.largestObjectNumber;
    const alvo = acharCampos(doc).find((c) => c.nome === o.campo);
    if (!alvo) throw new Error(`O campo de assinatura "${o.campo}" não existe neste PDF.`);
    if (alvo.assinado) throw new Error('Este campo já foi assinado.');
    const espaco = o.espaco || ESPACO_RELATORIO;
    const alterados = new Map();
    const marcar = (ref) => { if (ref instanceof PDFRef) alterados.set(ref.objectNumber, ref); };

    const sigRef = ctx.register(dicionarioAssinatura(ctx, o, espaco));
    alvo.dict.set(PDFName.of('V'), sigRef);
    marcar(alvo.ref);

    // Aparências: uma por tamanho e rotação (os carimbos do mesmo tamanho dividem o mesmo desenho).
    const paginas = doc.getPages();
    const aparencias = new Map();
    const aparenciaDe = async (fonte, w) => {
      if (!fonte) return null;
      const rect = (w.dict.lookup(PDFName.of('Rect')) || { asArray: () => [] }).asArray().map((n) => (n.asNumber ? n.asNumber() : 0));
      if (rect.length !== 4) return null;
      const pRef = w.dict.get(PDFName.of('P'));
      const pg = paginas.find((x) => pRef instanceof PDFRef && x.ref.objectNumber === pRef.objectNumber)
        || paginas.find((x) => { const a = x.node.Annots(); return !!a && a.asArray().some((r) => r instanceof PDFRef && r.objectNumber === w.ref.objectNumber); });
      const ang = pg ? anguloDe(pg) : 0;
      const rw = Math.abs(rect[2] - rect[0]), rh = Math.abs(rect[3] - rect[1]);
      const ew = Math.round((ang % 180 ? rh : rw) * 100) / 100, eh = Math.round((ang % 180 ? rw : rh) * 100) / 100;
      const chave = `${typeof fonte === 'function' ? 'f' : 'b'}:${ew}x${eh}@${ang}`;
      if (!aparencias.has(chave)) {
        const bytesAp = typeof fonte === 'function' ? await fonte(ew, eh) : fonte;
        const [emb] = await doc.embedPdf(bytesAp);
        await doc.flush();
        const xo = ctx.lookup(emb.ref);
        if (MATRIZ_ROTACAO[ang] && xo && xo.dict) xo.dict.set(PDFName.of('Matrix'), ctx.obj(MATRIZ_ROTACAO[ang]));
        aparencias.set(chave, emb.ref);
      }
      return aparencias.get(chave);
    };
    for (const w of alvo.widgets) {
      const ap = await aparenciaDe(o.aparencia, w);
      if (ap) { w.dict.set(PDFName.of('AP'), ctx.obj({ N: ap })); marcar(w.ref); }
    }
    const pre = o.preencher && o.preencher.campos && o.preencher.campos.length ? o.preencher : null;
    if (pre) {
      const textos = acharCampos(doc, '/Tx');
      for (const nome of pre.campos) {
        const c = textos.find((x) => x.nome === nome);
        if (!c) throw new Error(`O lugar reservado do carimbo "${nome}" não existe neste PDF.`);
        if (c.assinado) throw new Error(`O lugar reservado do carimbo "${nome}" já foi preenchido.`);
        c.dict.set(PDFName.of('V'), PDFHexString.fromText(pre.valor || 'Assinado digitalmente'));
        marcar(c.ref);
        for (const w of c.widgets) {
          const ap = await aparenciaDe(pre.aparencia, w);
          if (ap) { w.dict.set(PDFName.of('AP'), ctx.obj({ N: ap })); marcar(w.ref); }
        }
      }
    }
    const acroRef = doc.catalog.get(PDFName.of('AcroForm'));
    const acro = doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict);
    const sf = acro.lookup(PDFName.of('SigFlags'));
    if (!sf || !sf.asNumber || sf.asNumber() !== 3) {
      acro.set(PDFName.of('SigFlags'), PDFNumber.of(3));
      marcar(acroRef instanceof PDFRef ? acroRef : ctx.trailerInfo.Root);
    }
    ctx.enumerateIndirectObjects().forEach(([ref]) => { if (ref.objectNumber > maior) marcar(ref); });

    // Atualização incremental: objetos novos e alterados, xref clássica e trailer com /Prev.
    const partes = [];
    let pos = original.length;
    const add = (b) => { partes.push(b); pos += b.length; };
    const asc = (t) => { const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i) & 0xff; return b; };
    if (original[original.length - 1] !== 0x0a && original[original.length - 1] !== 0x0d) add(asc('\n'));
    const entradas = [];
    [...alterados.values()].sort((x, y) => x.objectNumber - y.objectNumber).forEach((ref) => {
      const obj = ctx.lookup(ref);
      entradas.push({ n: ref.objectNumber, g: ref.generationNumber, pos });
      add(asc(`${ref.objectNumber} ${ref.generationNumber} obj\n`));
      const b = new Uint8Array(obj.sizeInBytes());
      obj.copyBytesInto(b, 0);
      add(b);
      add(asc('\nendobj\n'));
    });
    const posXref = pos;
    let t = 'xref\n';
    for (let i = 0; i < entradas.length;) {
      let j = i;
      while (j + 1 < entradas.length && entradas[j + 1].n === entradas[j].n + 1) j++;
      t += `${entradas[i].n} ${j - i + 1}\n`;
      for (let k = i; k <= j; k++) t += `${String(entradas[k].pos).padStart(10, '0')} ${String(entradas[k].g).padStart(5, '0')} n\r\n`;
      i = j + 1;
    }
    const trailer = ctx.obj({});
    trailer.set(PDFName.of('Size'), PDFNumber.of(Math.max(mSize ? +mSize[1] : 0, ctx.largestObjectNumber + 1)));
    trailer.set(PDFName.of('Root'), ctx.trailerInfo.Root);
    if (ctx.trailerInfo.Info) trailer.set(PDFName.of('Info'), ctx.trailerInfo.Info);
    if (ctx.trailerInfo.ID) trailer.set(PDFName.of('ID'), ctx.trailerInfo.ID);
    trailer.set(PDFName.of('Prev'), PDFNumber.of(anterior));
    t += `trailer\n${trailer.toString()}\nstartxref\n${posXref}\n%%EOF\n`;
    add(asc(t));

    const bytes = new Uint8Array(pos);
    bytes.set(original, 0);
    let p = original.length;
    partes.forEach((b) => { bytes.set(b, p); p += b.length; });
    return marcarIntervalo(bytes, original.length, espaco);
  }

  /** Data e hora como no carimbo das assinaturas do gov.br: 21/12/2026 14:35:20-0400. */
  function dataCarimbo(d) {
    const z = (n, k) => String(n).padStart(k || 2, '0');
    const off = -d.getTimezoneOffset();
    return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`
      + `${off < 0 ? '-' : '+'}${z(Math.floor(Math.abs(off) / 60))}${z(Math.abs(off) % 60)}`;
  }

  /**
   * Aparência da assinatura no relatório (PDF de uma página do tamanho do campo, feito pelo pdfmake, que embute a
   * fonte, como o PDF/A exige). O nome de quem assina já está impresso abaixo da linha; o carimbo diz que a
   * assinatura é digital, quando foi feita e onde conferir.
   */
  function carimboRelatorio(o) {
    const w = o.w || CARIMBO_RELATORIO.w;
    const hh = o.h || CARIMBO_RELATORIO.h;
    const cor = '#1F3864';
    const def = {
      pageSize: { width: w, height: hh }, pageMargins: [0, 0, 0, 0],
      info: { title: 'Assinatura digital', creator: 'Relatório de Gestão – Anexo II' },
      defaultStyle: { font: 'Roboto', fontSize: 6.8, lineHeight: 1.05, color: '#222222' },
      content: [
        { canvas: [{ type: 'rect', x: 0.6, y: 0.6, w: w - 1.2, h: hh - 1.2, r: 4, lineWidth: 0.9, lineColor: cor }] },
        {
          absolutePosition: { x: 0, y: Math.max(2, (hh - 38) / 2) },
          stack: [
            { text: 'DOCUMENTO ASSINADO DIGITALMENTE', bold: true, fontSize: 7.6, color: cor },
            { text: 'com certificado digital ICP-Brasil', margin: [0, 1, 0, 0] },
            { text: `Data: ${dataCarimbo(o.instante || new Date())}` },
            { text: 'Verifique em https://validar.iti.gov.br', fontSize: 6.2, color: '#444444', margin: [0, 1, 0, 0] },
          ],
          alignment: 'center', width: w,
        },
      ],
    };
    return new Promise((ok, falha) => {
      try { window.pdfMake.createPdf(def).getBuffer((b) => ok(new Uint8Array(b))); } catch (e) { falha(e); }
    });
  }

  /**
   * Assina um campo reservado do PDF com o certificado escolhido no Assinador SERPRO e devolve o PDF assinado (bytes).
   * o = { alg, motivo, local, espaco }.
   */
  async function assinarCampo(bytes, campo, o) {
    o = o || {};
    const alg = o.alg || algoritmoResumo();
    const instante = new Date();
    const r = campo.rect || [0, 0, 0, 0];
    const w = r[2] - r[0];
    const hh = r[3] - r[1];
    const aparencia = w > 0 && hh > 0 ? await carimboRelatorio({ instante, w, h: hh }) : null;
    const prep = await prepararCampo(bytes, { campo: campo.nome, aparencia, motivo: o.motivo, local: o.local, espaco: o.espaco, instante });
    const resumo = await resumoDoPdf(prep, alg);
    if (o.antesDeAssinar) o.antesDeAssinar();
    const { cms } = await assinarResumo(resumo);
    return embutir(prep, cms);
  }

  /**
   * Assina com o certificado (Assinador SERPRO) um campo reservado e preenche, na mesma revisão, os lugares dos carimbos
   * da mesma pessoa nas outras folhas, todos com o carimbo pessoal (com "Assinado digitalmente (ICP-Brasil)").
   * o = { campo, carimbos [nomes], carimbo (carimbo pessoal), codigo, valor, alg, motivo, local, espaco, antesDeAssinar }.
   * Devolve { bytes, instante }.
   */
  async function assinarComCarimbos(bytes, o) {
    const alg = o.alg || algoritmoResumo();
    const instante = new Date();
    const info = { instante, codigo: o.codigo || '' };
    const ap = async (w, h) => (await carimboPdf(o.carimbo, info, { w, h })).bytes;
    const prep = await prepararCampo(bytes, {
      campo: o.campo, aparencia: ap, motivo: o.motivo, local: o.local, espaco: o.espaco, instante,
      preencher: { campos: o.carimbos || [], valor: o.valor, aparencia: ap },
    });
    const resumo = await resumoDoPdf(prep, alg);
    if (o.antesDeAssinar) o.antesDeAssinar();
    const { cms } = await assinarResumo(resumo);
    return { bytes: embutir(prep, cms), instante };
  }

  /** Lugares de carimbo (campos de texto) de um PDF: [{ nome, pessoa, cargo, pagina, rect, preenchido }]. */
  async function camposDeCarimbo(bytes) {
    const doc = await window.PDFLib.PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    return acharCampos(doc, '/Tx').map(({ nome, pessoa, cargo, pagina, rect, assinado }) => ({ nome, pessoa, cargo, pagina, rect, preenchido: assinado }));
  }

  /** Bytes cobertos pela assinatura (o arquivo todo, menos o espaço reservado). */
  function dadosAssinados(prep) {
    const [, a, b, c] = prep.intervalo;
    const d = new Uint8Array(a + c);
    d.set(prep.bytes.subarray(0, a), 0);
    d.set(prep.bytes.subarray(b, b + c), a);
    return d;
  }

  async function resumoDoPdf(prep, alg) {
    return new Uint8Array(await crypto.subtle.digest(alg || algoritmoResumo(), dadosAssinados(prep)));
  }

  /** Encaixa a assinatura CMS no espaço reservado e devolve o PDF assinado. */
  function embutir(prep, cms) {
    if (cms.length > prep.espaco) throw new Error(`A assinatura (${cms.length} bytes) é maior que o espaço reservado no PDF (${prep.espaco} bytes).`);
    const out = new Uint8Array(prep.bytes);
    const hex = Array.from(cms, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    const ini = prep.intervalo[1] + 1;
    for (let i = 0; i < hex.length; i++) out[ini + i] = hex.charCodeAt(i);
    return out;
  }

  // ---------- PDF de teste ----------

  /** Carimbo usado no PDF de teste (sem login não há o carimbo da pessoa). */
  const CARIMBO_TESTE = { linhas: [{ t: 'Assinatura de teste', negrito: true }, { t: 'Documento sem valor jurídico' }], borda: 'simples', codigo: false, qr: false };

  /** Folha do PDF de teste (texto fictício, sem valor jurídico). */
  async function folhaDeTeste(o) {
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
    const doc = await PDFDocument.create();
    doc.setTitle('Teste de assinatura digital (ICP-Brasil)');
    doc.setProducer('Relatório de Gestão – Fluxos');
    const page = doc.addPage([595.28, 841.89]);
    const f = await doc.embedFont(StandardFonts.Helvetica);
    const fb = await doc.embedFont(StandardFonts.HelveticaBold);
    const agora = new Date();
    page.drawText('TESTE DE ASSINATURA DIGITAL (ICP-BRASIL)', { x: 56, y: 770, size: 15, font: fb, color: rgb(0.12, 0.16, 0.27) });
    const linhas = [
      'Este documento foi criado no navegador só para testar a assinatura com certificado digital',
      'pelo Assinador SERPRO. Ele não tem valor jurídico e não foi enviado a nenhum servidor.',
      '',
      `Criado em: ${agora.toLocaleString('pt-BR')}`,
      o.alg ? `Resumo do documento: ${o.alg}` : 'Assinado pelo Assinador SERPRO como PDF inteiro.',
      '',
      'Para ver os dados do certificado, abra este PDF num leitor de PDF ou envie-o ao validar.iti.gov.br.',
      o.alg ? 'O carimbo abaixo é a aparência da assinatura digital.' : '',
    ];
    linhas.forEach((t, i) => { if (t) page.drawText(t, { x: 56, y: 735 - i * 16, size: 10.5, font: f, color: rgb(0.15, 0.15, 0.15) }); });
    return { doc, agora };
  }

  /** Monta o PDF de teste (uma folha) com o espaço da assinatura e o carimbo de teste. */
  async function pdfDeTeste(o) {
    o = Object.assign({ alg: algoritmoResumo() }, o);
    const { doc, agora } = await folhaDeTeste(o);
    const ap = await carimboPdf(o.carimbo || CARIMBO_TESTE, { instante: agora });
    const x1 = 56;
    const y1 = 520;
    return prepararPdf(doc, {
      pagina: 0, rect: [x1, y1, x1 + ap.w, y1 + ap.h], aparencia: ap.bytes, campo: 'AssinaturaTeste',
      motivo: 'Teste de assinatura digital (sem valor jurídico)', local: o.local || '',
    });
  }

  /** O mesmo PDF de teste, sem o campo de assinatura (para o Assinador assinar o arquivo inteiro). */
  async function pdfDeTesteSimples() {
    const { doc } = await folhaDeTeste({});
    return doc.save();
  }

  RG.icp = {
    URL_VERIFICA, URL_AUTORIZA, DOWNLOAD, ESPACO, ESPACO_RELATORIO, CARIMBO_TESTE, CARIMBO_RELATORIO, Cancelado,
    chaveNome, reservarCampos, camposDeAssinatura, camposDeCarimbo, prepararCampo, carimboRelatorio, assinarCampo, assinarComCarimbos,
    retanguloPdf, imprimirCarimbo, dataCarimbo,
    assinadorAberto, conectar, desconectar, conectado, comando, listar, assinarResumo, assinarPdfInteiro, algoritmoResumo,
    carimboPdf, prepararPdf, dadosAssinados, resumoDoPdf, embutir, pdfDeTeste, pdfDeTesteSimples, b64, deB64,
  };
})(window.RG = window.RG || {});
