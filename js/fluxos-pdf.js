/*
 * PDF do processo: o conteúdo (comunicação interna das retenções, ou texto e campos do assunto), os
 * anexos e o registro de tramitação com os selos SHA-256 completos. Usa o pdfmake de vendor/ (mesmo do
 * Relatório de Gestão).
 */
(function (RG) {
  'use strict';
  const U = RG.util;
  const M = RG.fluxosModelos;
  const NAVY = '#1F3864';

  const dh = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
  const dia = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '');
  const moeda = (v) => (v == null || v === '' ? '' : U.money(v));
  const celula = (text, o) => Object.assign({ text: String(text == null ? '' : text), fontSize: 8.5 }, o || {});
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

    const anexosSelados = arquivos.filter((a) => a.tramite != null);
    const conteudo = [
      { text: `PROCESSO ${RG.fluxos.rotuloNumero(f)}`, style: 'titulo' },
      quadro([['Título', f.titulo], ['Assunto', f.assuntoNome || ''], ['Aberto por', `${f.criadoPorNome}${f.criadoEm ? ' em ' + dh(f.criadoEm) : ''}`], ['Situação', sit]]),
    ];
    if (f.layout === 'retencoes_reinf') conteudo.push(...conteudoReinf(f, dados, selado, destino));
    else conteudo.push(...conteudoGeral(f, dados, ctx.assunto));

    conteudo.push({ text: 'Anexos', style: 'sub' });
    conteudo.push(anexosSelados.length
      ? tabela(['*', 54, 270], [cab('Arquivo'), cab('Tamanho', 'right'), cab('SHA-256 do arquivo')],
        anexosSelados.map((a) => [celula(a.arquivo), celula(`${(a.tamanho / 1024).toFixed(0)} KB`, { alignment: 'right' }), celula(a.sha256, { fontSize: 6.5 })]))
      : { text: 'Nenhum anexo selado.', fontSize: 9, margin: [0, 2, 0, 8] });

    conteudo.push({ text: 'Registro de tramitação e selos', style: 'sub', pageBreak: 'before' });
    conteudo.push({
      text: 'Cada trâmite recebe um selo: o SHA-256 de seus dados (processo, número, ação, responsável, instante, destinatários, texto, conteúdo e anexos) somado ao selo do trâmite anterior. Qualquer alteração posterior muda o selo e rompe a cadeia, o que o sistema confere em “Conferir selos”. O selo comprova integridade e ordem, e a identidade de quem confirmou a senha na conta do sistema; não é assinatura digital ICP-Brasil.',
      fontSize: 8.5, color: '#5d6677', margin: [0, 0, 0, 4],
    });
    conteudo.push(tabela([22, 84, '*', 82],
      [cab('Nº', 'center'), cab('Ação'), cab('Responsável, destinatários e selo (SHA-256)'), cab('Data e hora')],
      tramites.map((t) => [
        celula(t.seq, { alignment: 'center' }),
        celula(RG.fluxos.TIPOS[t.tipo] || t.tipo),
        { stack: [
          celula(`${t.nome}${t.cargo ? ' – ' + t.cargo : ''}`),
          (t.para || []).length ? celula(`Para: ${nomes(t.para)}`, { fontSize: 8 }) : '',
          (t.copia || []).length ? celula(`Cópia: ${nomes(t.copia)}`, { fontSize: 8 }) : '',
          celula(t.hash, { fontSize: 6.5, color: '#444444' }),
          t.texto && t.tipo !== 'abertura' ? celula('“' + t.texto + '”', { italics: true, fontSize: 8 }) : '',
        ].filter((x) => x !== '') },
        celula(dh(t.instante)),
      ])));
    conteudo.push({ text: `Processo ${f.id} · Situação: ${sit} · Último selo: ${f.ultimoHash}`, fontSize: 6.5, color: '#5d6677' });

    return {
      pageSize: 'A4', pageMargins: [56.7, 56.7, 56.7, 56.7],
      defaultStyle: { fontSize: 10.5, lineHeight: 1.1 },
      styles: {
        titulo: { fontSize: 14, bold: true, color: NAVY, alignment: 'center', margin: [0, 0, 0, 4] },
        sub: { fontSize: 11.5, bold: true, color: NAVY, margin: [0, 8, 0, 2] },
      },
      footer: (pagina, total) => ({ text: `Processo ${RG.fluxos.rotuloNumero(f)} · ${f.titulo} · página ${pagina} de ${total}`, alignment: 'center', fontSize: 8, color: '#5d6677', margin: [0, 12, 0, 0] }),
      content: conteudo,
    };
  }

  function gerar(f, tramites, arquivos, ctx) {
    if (!window.pdfMake) return Promise.reject(new Error('Biblioteca PDF não carregada.'));
    return new Promise((resolve, reject) => {
      try { window.pdfMake.createPdf(definicao(f, tramites, arquivos, ctx)).getBlob(resolve); } catch (e) { reject(e); }
    });
  }

  RG.fluxosPDF = { gerar };
})(window.RG = window.RG || {});
