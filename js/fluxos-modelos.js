/*
 * Modelos de processo do módulo Fluxos. Cada modelo diz o que o gerente de GAF preenche e como o conteúdo é
 * conferido; a tramitação (caixas, trâmites, selos) é igual para todos e fica em fluxos.js.
 *
 * Modelo "retencoes_reinf": relatório mensal de retenções de uma UG, para a apuração e o envio da EFD-Reinf.
 * Cada CNPJ transmite a sua EFD-Reinf; por isso o processo é por UG e por competência (AAAA-MM).
 */
(function (RG) {
  'use strict';
  const U = RG.util;

  /** Tributos retidos, agrupados pelo evento da EFD-Reinf em que entram. */
  const TRIBUTOS = [
    { id: 'inss_mo', evento: 'R-2010', rotulo: 'INSS retido – cessão de mão de obra e empreitada', ajuda: 'Notas de serviço com retenção de contribuição previdenciária (inclui o prestador da CPRB).' },
    { id: 'inss_rural', evento: 'R-2055', rotulo: 'Contribuição retida – aquisição de produção rural de pessoa física', ajuda: 'Contribuição previdenciária, RAT e SENAR descontados do produtor rural.' },
    { id: 'irrf_pf', evento: 'R-4010', rotulo: 'IRRF – pagamentos a pessoa física', ajuda: 'Autônomos e demais beneficiários pessoa física (rendimentos de trabalho com vínculo vão ao eSocial).' },
    { id: 'irrf_pj', evento: 'R-4020', rotulo: 'IRRF – pagamentos a pessoa jurídica', ajuda: 'Imposto de renda retido na fonte sobre serviços e locações pagos a empresas.' },
    { id: 'pcc_pj', evento: 'R-4020', rotulo: 'PIS, COFINS e CSLL – pagamentos a pessoa jurídica', ajuda: 'Contribuições retidas em conjunto sobre pagamentos a empresas.' },
  ];

  const DECLARACOES = [
    { id: 'relatorioScpi', texto: 'Anexei o relatório de retenções da competência extraído do SCPI-Fiorilli.' },
    { id: 'notasLiquidadas', texto: 'As notas fiscais com retenção emitidas na competência já foram liquidadas no SCPI (a liquidação deve ocorrer até o dia 15 do mês seguinte, para constarem da apuração).' },
    { id: 'totaisConferem', texto: 'Os totais informados no resumo conferem com o relatório anexo.' },
  ];

  const COMP_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

  const rotuloCompetencia = (c) => { const m = COMP_RE.exec(c || ''); return m ? `${m[2]}/${m[1]}` : String(c || ''); };

  /** Dia do mês seguinte à competência, em ISO (AAAA-MM-DD). */
  function diaDoMesSeguinte(competencia, dia) {
    const m = COMP_RE.exec(competencia || '');
    if (!m) return null;
    let ano = +m[1], mes = +m[2] + 1;
    if (mes > 12) { mes = 1; ano++; }
    return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  }

  /** Prazos iniciais; o contador pode ajustá-los no processo (por exemplo, para o dia útil). */
  const prazosPadrao = (competencia) => ({ gaf: diaDoMesSeguinte(competencia, 10), reinf: diaDoMesSeguinte(competencia, 15) });

  const tituloProcesso = (ug, competencia) => `Retenções ${rotuloCompetencia(competencia)} – ${ug.sigla || ug.nome} (EFD-Reinf)`;

  const vazio = (v) => v == null || v === '' || (typeof v === 'number' && !isFinite(v));
  const numero = (v) => { const n = U.parseNum(v); return isFinite(n) ? n : null; };

  function dadosIniciais(ug, competencia) {
    const linhas = {};
    TRIBUTOS.forEach((t) => { linhas[t.id] = { mov: '', qtd: null, bruto: null, base: null, retido: null }; });
    return {
      versao: 1,
      ci: {
        numero: '',
        assunto: `Envio do relatório mensal de retenções – competência ${rotuloCompetencia(competencia)} (EFD-Reinf)`,
        texto: textoPadraoCI(ug, competencia),
      },
      resumo: { linhas, obs: '' },
      declaracoes: { relatorioScpi: false, notasLiquidadas: false, totaisConferem: false },
    };
  }

  function textoPadraoCI(ug, competencia) {
    const un = (ug && (ug.nome || ug.ugNome)) || 'esta unidade gestora';
    return `Encaminho a Vossa Senhoria o relatório das retenções efetuadas por ${un} na competência ${rotuloCompetencia(competencia)}, extraído do SCPI-Fiorilli e anexo a esta comunicação, para a apuração e o envio da EFD-Reinf. O resumo por tributo consta do quadro abaixo.`;
  }

  /** Totais do resumo (apenas das linhas com movimento). */
  function totais(dados) {
    const t = { qtd: 0, bruto: 0, base: 0, retido: 0 };
    TRIBUTOS.forEach((x) => {
      const l = dados.resumo.linhas[x.id];
      if (!l || l.mov !== 'sim') return;
      ['qtd', 'bruto', 'base', 'retido'].forEach((k) => { t[k] += numero(l[k]) || 0; });
    });
    return t;
  }

  /**
   * Confere o conteúdo. Erros impedem o envio; avisos são exibidos, mas não impedem.
   * anexos = quantidade de anexos do processo.
   */
  function validar(dados, anexos) {
    const erros = [], avisos = [];
    const ci = dados.ci || {};
    if (vazio(String(ci.numero || '').trim())) erros.push('Informe o número da comunicação interna (CI).');
    if (String(ci.assunto || '').trim().length < 5) erros.push('Informe o assunto da CI.');
    if (String(ci.texto || '').trim().length < 20) erros.push('O texto da CI está muito curto.');
    TRIBUTOS.forEach((t) => {
      const l = dados.resumo.linhas[t.id] || {};
      if (l.mov !== 'sim' && l.mov !== 'nao') { erros.push(`${t.rotulo}: informe se houve movimento na competência.`); return; }
      if (l.mov === 'nao') return;
      const qtd = numero(l.qtd), bruto = numero(l.bruto), base = numero(l.base), retido = numero(l.retido);
      if (vazio(qtd) || qtd < 1) erros.push(`${t.rotulo}: informe a quantidade de notas ou pagamentos.`);
      if (vazio(bruto) || bruto <= 0) erros.push(`${t.rotulo}: informe o valor bruto.`);
      if (vazio(base) || base <= 0) erros.push(`${t.rotulo}: informe a base de cálculo.`);
      if (vazio(retido) || retido < 0) erros.push(`${t.rotulo}: informe o valor retido (use 0,00 se não houve retenção).`);
      if (!vazio(bruto) && !vazio(base) && base > bruto + 0.005) erros.push(`${t.rotulo}: a base de cálculo não pode ser maior que o valor bruto.`);
      if (!vazio(base) && !vazio(retido) && retido > base + 0.005) erros.push(`${t.rotulo}: o valor retido não pode ser maior que a base de cálculo.`);
      if (!vazio(retido) && retido === 0) avisos.push(`${t.rotulo}: há movimento, mas sem retenção. Confirme se está correto.`);
    });
    if (!anexos) erros.push('Anexe o relatório de retenções extraído do SCPI.');
    DECLARACOES.forEach((d) => { if (!(dados.declaracoes || {})[d.id]) erros.push(`Marque a declaração: “${d.texto.replace(/\s*\(.*$/, '')}”.`); });
    if (!TRIBUTOS.some((t) => dados.resumo.linhas[t.id] && dados.resumo.linhas[t.id].mov === 'sim')) {
      avisos.push('Nenhum tributo com movimento: a UG não terá evento a transmitir nesta competência (sem movimento, a EFD-Reinf não é enviada).');
    }
    return { erros, avisos };
  }

  /** Percentual preenchido (0–100), para a barra do rascunho. */
  function progresso(dados, anexos) {
    const { erros } = validar(dados, anexos);
    const total = 1 + 1 + 1 + TRIBUTOS.length + 1 + DECLARACOES.length;
    return Math.max(0, Math.min(100, Math.round(((total - erros.length) / total) * 100)));
  }

  const MODELOS = {
    retencoes_reinf: {
      id: 'retencoes_reinf',
      nome: 'Retenções do mês – EFD-Reinf',
      descricao: 'Relatório mensal de retenções da UG, com a CI e o relatório do SCPI, enviado ao contador responsável para apuração e envio da EFD-Reinf.',
      tributos: TRIBUTOS, declaracoes: DECLARACOES,
      prazosPadrao, tituloProcesso, dadosIniciais, textoPadraoCI, totais, validar, progresso,
    },
  };

  RG.fluxosModelos = { MODELOS, COMP_RE, rotuloCompetencia, diaDoMesSeguinte, numero };
})(window.RG = window.RG || {});
