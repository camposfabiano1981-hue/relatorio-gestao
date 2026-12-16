/*
 * Modelos de processo do módulo Fluxos.
 *
 * Um ASSUNTO (cadastrado pelo contador em "Assuntos") define o nome, o roteiro sugerido (etapas com destino e
 * prazo), os campos e as exigências de um tipo de processo. O LAYOUT define como o conteúdo do processo é
 * preenchido e conferido:
 *   - "geral": texto livre e campos definidos pelo assunto;
 *   - "retencoes_reinf": relatório mensal de retenções de uma UG (CI + resumo por tributo + relatório do SCPI),
 *     para a apuração e o envio da EFD-Reinf. Cada CNPJ transmite a sua EFD-Reinf; por isso o processo é por UG e
 *     por competência (AAAA-MM).
 * A tramitação (caixas, encaminhar, responder, selos) é igual para todos e fica em fluxos.js.
 */
(function (RG) {
  'use strict';
  const U = RG.util;

  const COMP_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
  const rotuloCompetencia = (c) => { const m = COMP_RE.exec(c || ''); return m ? `${m[2]}/${m[1]}` : String(c || ''); };

  // ---------- Datas e prazos ----------

  const pad = (n) => String(n).padStart(2, '0');
  const paraISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const deISO = (iso) => { const [a, m, d] = String(iso).split('-').map(Number); return new Date(a, m - 1, d); };

  const somarDias = (iso, n) => { const d = deISO(iso); d.setDate(d.getDate() + n); return paraISO(d); };

  /** Soma dias úteis (segunda a sexta). Feriados não são considerados: o prazo pode ser ajustado ao encaminhar. */
  function somarUteis(iso, n) {
    const d = deISO(iso);
    let falta = Math.abs(n);
    const passo = n < 0 ? -1 : 1;
    while (falta > 0) {
      d.setDate(d.getDate() + passo);
      if (d.getDay() !== 0 && d.getDay() !== 6) falta--;
    }
    return paraISO(d);
  }

  /** Dia do mês seguinte à competência, em ISO (AAAA-MM-DD). */
  function diaDoMesSeguinte(competencia, dia) {
    const m = COMP_RE.exec(competencia || '');
    if (!m) return null;
    let ano = +m[1], mes = +m[2] + 1;
    if (mes > 12) { mes = 1; ano++; }
    return `${ano}-${pad(mes)}-${pad(Math.min(28, Math.max(1, +dia || 1)))}`;
  }

  const TIPOS_PRAZO = {
    sem: 'Sem prazo',
    dias: 'Dias corridos após o encaminhamento',
    uteis: 'Dias úteis (segunda a sexta) após o encaminhamento',
    dia_mes_seguinte: 'Dia fixo do mês seguinte à competência (processos com competência)',
  };

  /** Prazo (ISO) de uma etapa: spec = { tipo, valor }; ctx = { competencia, hoje }. */
  function calcularPrazo(spec, ctx) {
    if (!spec || !spec.tipo || spec.tipo === 'sem') return null;
    const hoje = (ctx && ctx.hoje) || U.todayISO();
    const v = Math.max(0, Math.floor(Number(spec.valor) || 0));
    if (spec.tipo === 'dias') return somarDias(hoje, v);
    if (spec.tipo === 'uteis') return somarUteis(hoje, v);
    if (spec.tipo === 'dia_mes_seguinte') return diaDoMesSeguinte(ctx && ctx.competencia, v);
    return null;
  }

  function rotuloPrazo(spec) {
    if (!spec || !spec.tipo || spec.tipo === 'sem') return 'sem prazo';
    const v = Number(spec.valor) || 0;
    if (spec.tipo === 'dias') return `${v} dia(s) corrido(s)`;
    if (spec.tipo === 'uteis') return `${v} dia(s) útil(eis)`;
    if (spec.tipo === 'dia_mes_seguinte') return `dia ${v} do mês seguinte à competência`;
    return 'sem prazo';
  }

  // ---------- Destinos sugeridos pelo roteiro ----------

  const TIPOS_DESTINO = {
    usuario: 'Pessoa específica',
    setor: 'Setor específico',
    ug_contador: 'Contador responsável pela UG do processo',
    ug_gerentes: 'Gerente(s) de GAF da UG do processo',
    solicitante: 'Quem abriu o processo',
    anterior: 'Quem encaminhou por último',
    livre: 'A critério de quem encaminha',
  };

  // ---------- Assunto padrão: retenções da EFD-Reinf ----------

  /** Assunto instalável em "Assuntos": o GAF elabora a CI e envia ao contador da UG, que confere e transmite. */
  function assuntoReinf() {
    return {
      nome: 'Retenções do mês – EFD-Reinf',
      tipo: 'Contabilidade',
      descricao: 'Relatório mensal de retenções da UG, com a CI e o relatório do SCPI, enviado ao contador responsável para apuração e envio da EFD-Reinf.',
      layout: 'retencoes_reinf',
      ativo: true,
      exigeAnexo: true,
      permitePular: false,
      prazoAbertura: { tipo: 'dia_mes_seguinte', valor: 10 },
      aberturaSetores: [],
      campos: [],
      roteiro: [
        {
          descricao: 'Conferir a CI e o relatório do SCPI, apurar e transmitir a EFD-Reinf e arquivar o processo',
          destino: { tipo: 'ug_contador', id: '', nome: '' },
          prazo: { tipo: 'dia_mes_seguinte', valor: 15 },
          arquivar: true,
        },
      ],
    };
  }

  const ROTEIRO_VAZIO = () => ({ descricao: '', destino: { tipo: 'livre', id: '', nome: '' }, prazo: { tipo: 'sem', valor: 0 }, arquivar: false });

  /** Completa um assunto lido do servidor (campos ausentes viram valores-padrão). */
  function normalizarAssunto(a) {
    a = a || {};
    return Object.assign({
      nome: '', tipo: '', descricao: '', layout: 'geral', ativo: true, exigeAnexo: false, permitePular: false,
      prazoAbertura: { tipo: 'sem', valor: 0 }, aberturaSetores: [], campos: [], roteiro: [],
    }, a, {
      roteiro: (a.roteiro || []).map((e) => Object.assign(ROTEIRO_VAZIO(), e)),
      campos: (a.campos || []).slice(),
      aberturaSetores: (a.aberturaSetores || []).slice(),
    });
  }

  // ---------- Layout: retenções da EFD-Reinf ----------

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

  const EVENTOS_REINF = ['R-1000', 'R-2010', 'R-2055', 'R-2099', 'R-4010', 'R-4020', 'R-4099'];

  const tituloReinf = (ug, competencia) => `Retenções ${rotuloCompetencia(competencia)} – ${ug.sigla || ug.nome} (EFD-Reinf)`;

  const vazio = (v) => v == null || v === '' || (typeof v === 'number' && !isFinite(v));
  const numero = (v) => { const n = U.parseNum(v); return isFinite(n) ? n : null; };

  function textoPadraoCI(ug, competencia) {
    const un = (ug && (ug.nome || ug.ugNome)) || 'esta unidade gestora';
    return `Encaminho a Vossa Senhoria o relatório das retenções efetuadas por ${un} na competência ${rotuloCompetencia(competencia)}, extraído do SCPI-Fiorilli e anexo a esta comunicação, para a apuração e o envio da EFD-Reinf. O resumo por tributo consta do quadro abaixo.`;
  }

  function dadosReinf(ctx) {
    const linhas = {};
    TRIBUTOS.forEach((t) => { linhas[t.id] = { mov: '', qtd: null, bruto: null, base: null, retido: null }; });
    return {
      versao: 1,
      ci: {
        numero: '',
        assunto: `Envio do relatório mensal de retenções – competência ${rotuloCompetencia(ctx.competencia)} (EFD-Reinf)`,
        texto: textoPadraoCI(ctx.ug, ctx.competencia),
      },
      resumo: { linhas, obs: '' },
      declaracoes: { relatorioScpi: false, notasLiquidadas: false, totaisConferem: false },
    };
  }

  /** Totais do resumo (apenas das linhas com movimento). */
  function totaisReinf(dados) {
    const t = { qtd: 0, bruto: 0, base: 0, retido: 0 };
    TRIBUTOS.forEach((x) => {
      const l = dados.resumo.linhas[x.id];
      if (!l || l.mov !== 'sim') return;
      ['qtd', 'bruto', 'base', 'retido'].forEach((k) => { t[k] += numero(l[k]) || 0; });
    });
    return t;
  }

  /** Erros impedem o envio; avisos são exibidos, mas não impedem. nAnexos = quantidade de anexos do processo. */
  function validarReinf(dados, nAnexos) {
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
    if (!nAnexos) erros.push('Anexe o relatório de retenções extraído do SCPI.');
    DECLARACOES.forEach((d) => { if (!(dados.declaracoes || {})[d.id]) erros.push(`Marque a declaração: “${d.texto.replace(/\s*\(.*$/, '')}”.`); });
    if (!TRIBUTOS.some((t) => dados.resumo.linhas[t.id] && dados.resumo.linhas[t.id].mov === 'sim')) {
      avisos.push('Nenhum tributo com movimento: a UG não terá evento a transmitir nesta competência (sem movimento, a EFD-Reinf não é enviada).');
    }
    return { erros, avisos };
  }

  function progressoReinf(dados, nAnexos) {
    const { erros } = validarReinf(dados, nAnexos);
    const total = 1 + 1 + 1 + TRIBUTOS.length + 1 + DECLARACOES.length;
    return Math.max(0, Math.min(100, Math.round(((total - erros.length) / total) * 100)));
  }

  // ---------- Layout: processo geral ----------

  const TIPOS_CAMPO = { texto: 'Texto curto', multilinha: 'Texto longo', numero: 'Número', moeda: 'Valor em reais', data: 'Data', lista: 'Lista de opções' };

  function dadosGeral(ctx) {
    const campos = {};
    ((ctx.assunto && ctx.assunto.campos) || []).forEach((c) => { campos[c.id] = ''; });
    return { versao: 1, texto: '', campos };
  }

  function validarGeral(dados, nAnexos, ctx) {
    const erros = [], avisos = [];
    const a = (ctx && ctx.assunto) || {};
    if (String(dados.texto || '').trim().length < 10) erros.push('Descreva o assunto do processo (mínimo de 10 caracteres).');
    (a.campos || []).forEach((c) => {
      if (c.obrigatorio && vazio(String((dados.campos || {})[c.id] == null ? '' : dados.campos[c.id]).trim())) erros.push(`Preencha o campo “${c.rotulo}”.`);
    });
    if (a.exigeAnexo && !nAnexos) erros.push('Este assunto exige pelo menos um anexo.');
    return { erros, avisos };
  }

  function progressoGeral(dados, nAnexos, ctx) {
    const a = (ctx && ctx.assunto) || {};
    const total = 1 + (a.campos || []).filter((c) => c.obrigatorio).length + (a.exigeAnexo ? 1 : 0);
    const { erros } = validarGeral(dados, nAnexos, ctx);
    return Math.max(0, Math.min(100, Math.round(((total - erros.length) / total) * 100)));
  }

  const LAYOUTS = {
    geral: {
      id: 'geral', nome: 'Processo geral (texto e campos)',
      dadosIniciais: dadosGeral, validar: validarGeral, progresso: progressoGeral,
    },
    retencoes_reinf: {
      id: 'retencoes_reinf', nome: 'Retenções do mês – EFD-Reinf (por UG e competência)',
      dadosIniciais: dadosReinf, validar: (d, n) => validarReinf(d, n), progresso: (d, n) => progressoReinf(d, n),
      tributos: TRIBUTOS, declaracoes: DECLARACOES, totais: totaisReinf, textoPadraoCI,
    },
  };

  RG.fluxosModelos = {
    LAYOUTS, TRIBUTOS, DECLARACOES, EVENTOS_REINF, TIPOS_PRAZO, TIPOS_DESTINO, TIPOS_CAMPO, COMP_RE,
    rotuloCompetencia, diaDoMesSeguinte, somarDias, somarUteis, calcularPrazo, rotuloPrazo, tituloReinf,
    assuntoReinf, normalizarAssunto, ROTEIRO_VAZIO, numero,
  };
})(window.RG = window.RG || {});
