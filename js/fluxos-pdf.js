/*
 * PDF do processo: a comunicação interna (CI) com o resumo por tributo, os anexos e o registro de
 * tramitação com os selos SHA-256 completos. Usa o pdfmake de vendor/ (mesmo do Relatório de Gestão).
 */
(function (RG) {
  'use strict';
  const U = RG.util;
  const M = RG.fluxosModelos;
  const NAVY = '#1F3864';

  const dh = (d) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '');
  const dia = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '');
  const moeda = (v) => (v == null || v === '' ? '' : U.money(v));
  // O hífen comum permite quebra de linha no meio de nomes de arquivo; mantém como está, mas sem quebra em hashes.
  const celula = (text, o) => Object.assign({ text: String(text == null ? '' : text), fontSize: 8.5 }, o || {});
  const cab = (t, al) => ({ text: t, bold: true, color: '#FFFFFF', fillColor: NAVY, fontSize: 8.5, alignment: al || 'left' });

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

  function definicao(f, tramites, arquivos) {
    const envios = tramites.filter((t) => t.tipo === 'envio' && t.dadosJSON);
    const selado = envios.length ? envios[envios.length - 1] : null;
    const dados = JSON.parse((selado && selado.dadosJSON) || f.dadosJSON);
    const modelo = M.MODELOS[f.modelo];
    const c = dados.ci || {};
    const ultimoEnvio = selado || null;

    const linhas = modelo.tributos.map((t) => {
      const l = dados.resumo.linhas[t.id] || {};
      const mov = l.mov === 'sim';
      return [
        celula(t.rotulo), celula(t.evento, { alignment: 'center' }),
        celula(l.mov === 'sim' ? 'Houve' : l.mov === 'nao' ? 'Sem movimento' : '—', { alignment: 'center' }),
        celula(mov ? U.int(l.qtd) : '', { alignment: 'right' }),
        celula(mov ? moeda(l.bruto) : '', { alignment: 'right' }),
        celula(mov ? moeda(l.base) : '', { alignment: 'right' }),
        celula(mov ? moeda(l.retido) : '', { alignment: 'right' }),
      ];
    });
    const tot = modelo.totais(dados);
    linhas.push([
      celula('Total', { bold: true, fillColor: '#D9E2F3' }), celula('', { fillColor: '#D9E2F3' }), celula('', { fillColor: '#D9E2F3' }),
      celula(U.int(tot.qtd), { bold: true, alignment: 'right', fillColor: '#D9E2F3' }),
      celula(moeda(tot.bruto), { bold: true, alignment: 'right', fillColor: '#D9E2F3' }),
      celula(moeda(tot.base), { bold: true, alignment: 'right', fillColor: '#D9E2F3' }),
      celula(moeda(tot.retido), { bold: true, alignment: 'right', fillColor: '#D9E2F3' }),
    ]);

    const anexosSelados = arquivos.filter((a) => a.tramite != null);
    const conteudo = [
      { text: 'COMUNICAÇÃO INTERNA' + (c.numero ? ` Nº ${c.numero}` : ''), style: 'titulo' },
      {
        table: { widths: [70, '*'], body: [
          [celula('Origem', { bold: true }), celula(`${f.ugNome}${f.ugSigla ? ' (' + f.ugSigla + ')' : ''} – Gerência de Administração e Finanças${ultimoEnvio ? ' · ' + ultimoEnvio.nome : ''}`)],
          [celula('Destino', { bold: true }), celula(`${f.contadorNome || 'Contador responsável'} – Setor de Contabilidade`)],
          [celula('Data', { bold: true }), celula(ultimoEnvio ? dia(ultimoEnvio.instante) : '(rascunho – ainda não enviado)')],
          [celula('Assunto', { bold: true }), celula(c.assunto || '')],
        ] },
        layout: { hLineWidth: () => 0.5, vLineWidth: () => 0, hLineColor: () => '#BFBFBF', paddingTop: () => 3, paddingBottom: () => 3 },
        margin: [0, 6, 0, 10],
      },
      { text: c.texto || '', alignment: 'justify', margin: [0, 0, 0, 8] },
      { text: `Competência ${M.rotuloCompetencia(f.competencia)} · Prazo da EFD-Reinf: ${dia(f.prazoReinf)}`, bold: true, color: NAVY, fontSize: 9.5, margin: [0, 4, 0, 0] },
      tabela(['*', 38, 52, 32, 62, 62, 58],
        [cab('Tributo retido'), cab('Evento', 'center'), cab('Movimento', 'center'), cab('Qtde', 'right'), cab('Valor bruto', 'right'), cab('Base de cálculo', 'right'), cab('Valor retido', 'right')], linhas),
    ];
    if (String(dados.resumo.obs || '').trim()) conteudo.push({ text: [{ text: 'Observações: ', bold: true }, dados.resumo.obs], fontSize: 9.5, margin: [0, 0, 0, 8] });
    conteudo.push({ text: 'Atenciosamente,', margin: [0, 6, 0, 2] });
    if (ultimoEnvio) conteudo.push({ text: `${ultimoEnvio.nome}${ultimoEnvio.cargo ? ' – ' + ultimoEnvio.cargo : ''}`, bold: true });
    if (ultimoEnvio) conteudo.push({ text: `Assinado eletronicamente por selo SHA-256 em ${dh(ultimoEnvio.instante)}. Selo: ${RG.selo.codigo(ultimoEnvio.hash)}`, fontSize: 8, color: '#5d6677' });

    conteudo.push({ text: 'Anexos', style: 'sub' });
    conteudo.push(anexosSelados.length
      ? tabela(['*', 54, 270], [cab('Arquivo'), cab('Tamanho', 'right'), cab('SHA-256 do arquivo')],
        anexosSelados.map((a) => [celula(a.arquivo), celula(`${(a.tamanho / 1024).toFixed(0)} KB`, { alignment: 'right' }), celula(a.sha256, { fontSize: 6.5 })]))
      : { text: 'Nenhum anexo selado.', fontSize: 9, margin: [0, 2, 0, 8] });

    conteudo.push({ text: 'Registro de tramitação e selos', style: 'sub', pageBreak: 'before' });
    conteudo.push({
      text: 'Cada trâmite recebe um selo: o SHA-256 de seus dados (processo, número, ação, responsável, instante, destinatário, texto, conteúdo e anexos) somado ao selo do trâmite anterior. Qualquer alteração posterior muda o selo e rompe a cadeia, o que o sistema confere em “Conferir selos”. O selo comprova integridade e ordem, e a identidade de quem confirmou a senha na conta do sistema; não é assinatura digital ICP-Brasil.',
      fontSize: 8.5, color: '#5d6677', margin: [0, 0, 0, 4],
    });
    conteudo.push(tabela([22, 84, '*', 82],
      [cab('Nº', 'center'), cab('Ação'), cab('Responsável e selo (SHA-256)'), cab('Data e hora')],
      tramites.map((t) => [
        celula(t.seq, { alignment: 'center' }),
        celula(RG.fluxos.TIPOS[t.tipo] || t.tipo),
        { stack: [celula(`${t.nome}${t.cargo ? ' – ' + t.cargo : ''}`), celula(t.hash, { fontSize: 6.5, color: '#444444' }),
          t.texto && t.tipo !== 'abertura' ? celula('“' + t.texto + '”', { italics: true, fontSize: 8 }) : '', ] },
        celula(dh(t.instante)),
      ])));
    conteudo.push({ text: `Processo ${f.id} · Situação: ${RG.fluxos.STATUS[f.status] || f.status} · Último selo: ${f.ultimoHash}`, fontSize: 6.5, color: '#5d6677' });

    return {
      pageSize: 'A4', pageMargins: [56.7, 56.7, 56.7, 56.7],
      defaultStyle: { fontSize: 10.5, lineHeight: 1.1 },
      styles: {
        titulo: { fontSize: 14, bold: true, color: NAVY, alignment: 'center', margin: [0, 0, 0, 4] },
        sub: { fontSize: 11.5, bold: true, color: NAVY, margin: [0, 8, 0, 2] },
      },
      footer: (pagina, total) => ({ text: `${f.titulo} · página ${pagina} de ${total}`, alignment: 'center', fontSize: 8, color: '#5d6677', margin: [0, 12, 0, 0] }),
      content: conteudo,
    };
  }

  function gerar(f, tramites, arquivos) {
    if (!window.pdfMake) return Promise.reject(new Error('Biblioteca PDF não carregada.'));
    return new Promise((resolve, reject) => {
      try { window.pdfMake.createPdf(definicao(f, tramites, arquivos)).getBlob(resolve); } catch (e) { reject(e); }
    });
  }

  RG.fluxosPDF = { gerar };
})(window.RG = window.RG || {});
