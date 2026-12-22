/*
 * Fluxos – assinatura das comunicações (CI e ofício) e do despacho em papel timbrado dentro da plataforma, com o
 * certificado digital ICP-Brasil (Assinador SERPRO) ou, por quem recebeu o pedido, também com a senha do sistema.
 *
 * O PDF do documento é gerado com o lugar do carimbo reservado sobre a linha de assinatura
 * (RG.comunicacao.pdfParaAssinar) e com o campo da assinatura digital, e vai para os anexos do processo com:
 *  - reservas: o lugar de quem assina, como no balancete montado (compacto: o carimbo diz só como e quando foi assinado,
 *    com o código e o QR code de conferência, porque o nome e o cargo já estão impressos sob a linha);
 *  - documento: { versao, origem ('comunicacao' | 'despacho'), tipo, titulo, numero, chave, folhas }. A chave resume o que
 *    está impresso: se o texto mudar depois, o PDF assinado deixa de ser o do documento atual.
 * A assinatura em si é a de RG.fluxosIcp.assinar (trâmite "assinatura", versão assinada como acréscimo, conferência).
 *
 * RG.comunicacaoIcp = { PAPEL, chave, documentoDe, achar, daComunicacao, doDespacho, marcaDe, situacao, assinar,
 *   prepararPedido, limparSoltos, baixar }
 */
(function (RG) {
  'use strict';

  const F = () => RG.fluxos;
  const A = () => RG.assinaturas;
  const M = () => RG.fluxosModelos;
  const PAPEL = 'Signatário(a)';
  const CAMPO = 'Assinatura1';

  /** Resumo curto de um texto (53 bits), só para saber se o conteúdo mudou; a integridade é a do SHA-256 do anexo. */
  function resumoRapido(t) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  /** Chave do documento: tudo o que é impresso (blocos, com o número) e o papel timbrado. */
  const chave = (dados, ctx) => resumoRapido(JSON.stringify([RG.comunicacao.blocos(dados, { numero: ctx && ctx.numero, processo: '' }), dados.timbradoId || '']));

  /** Dados do documento gerado para a assinatura (ou null, se o anexo não é um). */
  const documentoDe = (a) => (a && !a.delta && a.documento && typeof a.documento === 'object' && typeof a.documento.chave === 'string' ? a.documento : null);

  /** Assinatura (marca) feita no documento, ou null. */
  const marcaDe = (tramites, a) => (a ? A().marcasDoArquivo(tramites, a.id).find((m) => m.tipo === 'assinatura' && !m.repeticao) || null : null);

  /** Anexo com o documento de chave ch: o assinado, se houver; senão, o último gerado. */
  function achar(arquivos, tramites, ch, origem) {
    const l = (arquivos || []).filter((a) => { const d = documentoDe(a); return d && d.chave === ch && (!origem || d.origem === origem); });
    return l.find((a) => marcaDe(tramites, a)) || l[l.length - 1] || null;
  }

  /**
   * Anexo com o documento da comunicação como está agora (dados = conteúdo; padrão: o do processo), ou null. Antes do
   * envio o processo ainda não tem o número: vale o que foi usado na assinatura.
   */
  function daComunicacao(est, dados) {
    const f = est.f;
    if (!f || f.layout !== 'comunicacao') return null;
    const d = dados || JSON.parse(f.dadosJSON);
    const l = (est.arquivos || []).filter((a) => {
      const x = documentoDe(a);
      if (!x || x.origem !== 'comunicacao') return false;
      return x.chave === chave(d, F().avulsa(f) ? { numero: M().numeroDoc(f) || x.numero } : {});
    });
    return l.find((a) => marcaDe(est.tramites, a)) || l[l.length - 1] || null;
  }

  /** Anexo com o despacho assinado (ou enviado para a assinatura) do trâmite t, ou null. */
  function doDespacho(est, t) {
    const d = RG.comunicacao.dadosDespacho(t);
    return d && d.assinado ? (est.arquivos || []).find((a) => a.id === d.assinado) || null : null;
  }

  /** Situação do anexo como documento: 'atual', 'antigo' (o texto mudou depois), 'despacho' ou null (outro anexo). */
  function situacao(est, a) {
    const d = documentoDe(a);
    if (!d) return null;
    if (d.origem === 'despacho') return (est.tramites || []).some((t) => (RG.comunicacao.dadosDespacho(t) || {}).assinado === a.id) ? 'despacho' : 'antigo';
    const atual = daComunicacao(est);
    return atual && atual.id === a.id ? 'atual' : 'antigo';
  }

  /** PDF do documento com o lugar e o campo da assinatura: { file, reservas, documento }. */
  async function gerar(o) {
    const carimbo = A().carimboCompacto(o.carimbo);
    const t1 = A().tamCarimboPessoal(carimbo, { icp: true }), t2 = A().tamCarimboPessoal(carimbo);
    const r = await RG.comunicacao.pdfParaAssinar(o.dados, o.timbrado, o.ctx, { w: Math.max(t1.w, t2.w), h: Math.max(t1.h, t2.h) });
    const doc = await window.PDFLib.PDFDocument.load(r.bytes, { updateMetadata: false });
    RG.icp.reservarCampos(doc, [{ nome: o.assinante.nome, cargo: o.assinante.cargo || '', pagina: r.pos.p, rect: RG.icp.retanguloPdf(doc.getPage(r.pos.p), r.pos), campo: CAMPO }]);
    const bytes = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
    return {
      file: new File([bytes], `${o.nome || 'documento'}.pdf`, { type: 'application/pdf' }),
      reservas: [{ uid: o.assinante.uid, nome: String(o.assinante.nome || '').slice(0, 120), papel: PAPEL, codigo: A().novoCodigo(), qr: true, compacto: true, pos: [r.pos], icp: { assinatura: CAMPO, carimbos: [] } }],
      documento: {
        versao: 1, origem: o.origem, tipo: o.dados.tipo, titulo: String(o.titulo || '').slice(0, 120), numero: String((o.ctx && o.ctx.numero) || ''),
        chave: chave(o.dados, o.ctx), folhas: doc.getPageCount(),
      },
    };
  }

  /** Retira os documentos gerados por esta pessoa que não chegaram a ser assinados nem enviados (tentativas anteriores). */
  async function limparSoltos(f, arquivos, uid, menos) {
    const l = (arquivos || []).filter((a) => documentoDe(a) && a.tramite == null && a.uid === uid && a.id !== menos);
    for (const a of l) { try { await F().removerAnexo(f.id, a); } catch (e) { /* continua na lista; a pessoa pode removê-lo */ } }
    return l.map((a) => a.id);
  }

  const juntar = async (f, g) => F().anexar(f.id, g.file, { reservas: g.reservas, documento: g.documento });

  /**
   * Assina o documento com o certificado digital de quem está usando a plataforma (é quem assina o documento).
   * o = { fluxo: () => processo, arquivos: () => anexos, tramites: () => trâmites, usuario, origem, dados, timbrado,
   *   ctx: { numero }, nome (do arquivo, sem .pdf), titulo, cargo, carimbo (o pessoal), senha | senhaConfirmada, setores,
   *   identificacao, progresso, confirmar }.
   * Se o mesmo documento já está assinado (o envio falhou depois da assinatura, por exemplo), aproveita-o.
   * Devolve { anexo, codigo, nome (do certificado), aproveitado } ou null, se a pessoa descartou a assinatura.
   */
  async function assinar(o) {
    const u = o.usuario;
    const prog = o.progresso || (() => {});
    if (!o.senhaConfirmada) {
      prog('Conferindo a sua senha…');
      if (!o.senha) throw new Error('Informe a sua senha do sistema (ela registra a assinatura no processo).');
      await RG.nuvem.confirmarSenha(o.senha);
    }
    let anexo = achar(o.arquivos(), o.tramites(), chave(o.dados, o.ctx), o.origem);
    const feita = marcaDe(o.tramites(), anexo);
    if (feita && feita.icp && feita.uid === u.uid) return { anexo, codigo: feita.codigo, nome: feita.icp.titular || u.nome, aproveitado: true };
    if (feita) anexo = null; // assinado com a senha: o certificado vai num PDF novo

    // o Assinador é procurado antes de gravar qualquer coisa
    prog('Procurando o Assinador SERPRO neste computador…');
    await RG.fluxosIcp.conectarAssinador();
    const meu = anexo && RG.balancete.reservasDe(anexo, u.uid).length ? anexo : null;
    await limparSoltos(o.fluxo(), o.arquivos(), u.uid, meu ? meu.id : '');
    let novo = null;
    if (!meu) {
      prog('Gerando o PDF do documento…');
      novo = await juntar(o.fluxo(), await gerar(Object.assign({ assinante: { uid: u.uid, nome: o.dados.assNome || u.nome, cargo: o.dados.assCargo || o.cargo } }, o)));
    }
    const raiz = meu || novo;
    const desfazer = async () => { if (novo) { try { await F().removerAnexo(o.fluxo().id, novo); } catch (e) { /* fica sem selo; o autor pode removê-lo */ } } };
    let r;
    try {
      r = await RG.fluxosIcp.assinar({
        fluxo: o.fluxo, raiz, arquivos: o.arquivos, usuario: u, papel: PAPEL, cargo: o.dados.assCargo || o.cargo || '', carimbo: o.carimbo,
        senhaConfirmada: true, setores: o.setores, motivo: o.titulo, identificacao: o.identificacao, progresso: prog, confirmar: o.confirmar,
      });
    } catch (e) { await desfazer(); throw e; }
    if (!r) { await desfazer(); return null; }
    return { anexo: raiz, codigo: r.codigo, nome: r.assinatura.nome || u.nome, versao: r.versao, aproveitado: false };
  }

  /**
   * Documento para outra pessoa assinar: gera o PDF com o lugar dela e o junta ao processo, para ir no mesmo trâmite.
   * o = como em assinar(), com assinante { uid, nome, cargo } e o carimbo dela, se for conhecido. Devolve { anexo, pedido }.
   */
  async function prepararPedido(o) {
    await limparSoltos(o.fluxo(), o.arquivos(), o.usuario.uid, '');
    if (o.progresso) o.progresso('Gerando o PDF do documento…');
    const anexo = await juntar(o.fluxo(), await gerar(o));
    return { anexo, pedido: { arquivo: anexo.id, nome: anexo.arquivo, ordem: 'livre', assinantes: [{ uid: o.assinante.uid, nome: o.assinante.nome, papel: PAPEL }] } };
  }

  /** O PDF a entregar: a última versão com certificado digital; só com a senha, o documento com o carimbo desenhado. */
  async function baixar(est, a) {
    const cadeia = F().cadeiaIcp(est.arquivos, a.id);
    const v = cadeia[cadeia.length - 1];
    if (v) {
      const r = await F().lerAnexo(est.f.id, v);
      if (!r.confere) throw new Error('o arquivo guardado não confere com o hash registrado; avise o contador.');
      RG.download(r.blob, v.arquivo);
      return 'icp';
    }
    RG.download(await RG.fluxosPDF.documentoAssinado(est.f, a, est.tramites), a.arquivo.replace(/\.pdf$/i, '') + (marcaDe(est.tramites, a) ? '-assinado.pdf' : '.pdf'));
    return 'senha';
  }

  RG.comunicacaoIcp = { PAPEL, chave, documentoDe, achar, daComunicacao, doDespacho, marcaDe, situacao, assinar, prepararPedido, limparSoltos, baixar };
})(window.RG = window.RG || {});
