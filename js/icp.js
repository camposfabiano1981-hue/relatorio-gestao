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
 * Esta versão monta a primeira assinatura de um PDF ainda não assinado (o acréscimo de outras assinaturas sem
 * regravar o arquivo vem depois). Nada sai do computador: o PDF é montado no navegador e assinado pelo Assinador local.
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
  const MARCA = '**********';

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

  /** PDF de uma página do tamanho do carimbo, com o carimbo desenhado (vira a aparência da assinatura). */
  async function carimboPdf(carimbo, info) {
    const A = RG.assinaturas;
    const { PDFDocument, StandardFonts } = window.PDFLib;
    const tam = A.tamCarimboPessoal(carimbo, { icp: true });
    const doc = await PDFDocument.create();
    const page = doc.addPage([tam.w, tam.h]);
    const fonte = await doc.embedFont(StandardFonts.Helvetica);
    const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
    const m = { tipo: 'assinatura', icp: true, pos: { p: 0, x: 0, y: 0, w: tam.w, h: tam.h }, carimbo: A.normalizarCarimbo(carimbo),
      instante: (info && info.instante) || new Date(), codigo: (info && info.codigo) || '', cor: carimbo.cor };
    A.desenharMarcas(page, [m], { fonte, negrito, base: 0, altura: tam.h });
    return { bytes: await doc.save(), w: tam.w, h: tam.h };
  }

  /**
   * Acrescenta a um PDFDocument (ainda sem assinatura) o campo de assinatura e o espaço reservado, e salva.
   * o = { pagina (índice), rect [x1, y1, x2, y2] em pt com origem embaixo (vazio = assinatura invisível),
   *       aparencia (bytes de um PDF de uma página: o carimbo), campo, nome, motivo, local, espaco }
   * Devolve { bytes, intervalo [0, a, b, c], espaco }.
   */
  async function prepararPdf(doc, o) {
    const { PDFName, PDFNumber, PDFHexString, PDFString, PDFArray } = window.PDFLib;
    const ctx = doc.context;
    const espaco = o.espaco || ESPACO;
    const br = PDFArray.withContext(ctx);
    br.push(PDFNumber.of(0));
    br.push(PDFName.of(MARCA)); br.push(PDFName.of(MARCA)); br.push(PDFName.of(MARCA));
    const sig = ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'ETSI.CAdES.detached' });
    sig.set(PDFName.of('ByteRange'), br);
    sig.set(PDFName.of('Contents'), PDFHexString.of('0'.repeat(espaco * 2)));
    sig.set(PDFName.of('M'), PDFString.fromDate(new Date()));
    if (o.motivo) sig.set(PDFName.of('Reason'), PDFHexString.fromText(o.motivo));
    if (o.local) sig.set(PDFName.of('Location'), PDFHexString.fromText(o.local));
    const sigRef = ctx.register(sig);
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
    const s = latin1(bytes);
    const zeros = '<' + '0'.repeat(espaco * 2) + '>';
    const a = s.indexOf(zeros);
    if (a < 0 || s.indexOf(zeros, a + 1) >= 0) throw new Error('Não foi possível reservar o espaço da assinatura no PDF.');
    const b = a + zeros.length;
    const intervalo = [0, a, b, bytes.length - b];
    const iBr = s.indexOf('/ByteRange');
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
    URL_VERIFICA, URL_AUTORIZA, DOWNLOAD, ESPACO, CARIMBO_TESTE, Cancelado,
    assinadorAberto, conectar, desconectar, conectado, comando, listar, assinarResumo, assinarPdfInteiro, algoritmoResumo,
    carimboPdf, prepararPdf, dadosAssinados, resumoDoPdf, embutir, pdfDeTeste, pdfDeTesteSimples, b64, deB64,
  };
})(window.RG = window.RG || {});
