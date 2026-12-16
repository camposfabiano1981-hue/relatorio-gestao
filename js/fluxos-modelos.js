/*
 * Modelos de processo do módulo Fluxos.
 *
 * Um ASSUNTO (cadastrado pelo contador em "Assuntos") define o nome, o roteiro sugerido (etapas com destino e
 * prazo), os campos e as exigências de um tipo de processo. O LAYOUT define como o conteúdo do processo é
 * preenchido e conferido:
 *   - "geral": texto livre e campos definidos pelo assunto;
 *   - "retencoes_reinf": relatório mensal de retenções de uma UG (CI + relatório do SCPI em anexo),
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

  // ---------- Assunto padrão: processo geral ----------

  const ID_ASSUNTO_GERAL = 'processo-geral';

  /** Assunto instalado sozinho para o contador: processo livre, sem roteiro, para qualquer documento ou despacho. */
  function assuntoGeral() {
    return {
      nome: 'Processo geral (documentos e despachos)',
      tipo: 'Geral',
      descricao: 'Processo livre, sem roteiro: descreva o assunto, anexe os documentos e encaminhe a qualquer pessoa ou setor.',
      layout: 'geral',
      ativo: true,
      exigeAnexo: false,
      permitePular: true,
      prazoAbertura: { tipo: 'sem', valor: 0 },
      aberturaSetores: [],
      campos: [],
      roteiro: [],
    };
  }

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

  const DECLARACOES = [
    { id: 'relatorioScpi', texto: 'Anexei o relatório de retenções da competência extraído do SCPI-Fiorilli.' },
    { id: 'notasLiquidadas', texto: 'As notas fiscais com retenção emitidas na competência já foram liquidadas no SCPI (a liquidação deve ocorrer até o dia 15 do mês seguinte, para constarem da apuração).' },
  ];

  const EVENTOS_REINF = ['R-1000', 'R-2010', 'R-2055', 'R-2099', 'R-4010', 'R-4020', 'R-4099'];

  const tituloReinf = (ug, competencia) => `Retenções ${rotuloCompetencia(competencia)} – ${ug.sigla || ug.nome} (EFD-Reinf)`;

  const vazio = (v) => v == null || v === '' || (typeof v === 'number' && !isFinite(v));
  const numero = (v) => { const n = U.parseNum(v); return isFinite(n) ? n : null; };

  function textoPadraoCI(ug, competencia) {
    const un = (ug && (ug.nome || ug.ugNome)) || 'esta unidade gestora';
    return `Encaminho a Vossa Senhoria o relatório das retenções efetuadas por ${un} na competência ${rotuloCompetencia(competencia)}, extraído do SCPI-Fiorilli e anexo a esta comunicação, para a apuração e o envio da EFD-Reinf.`;
  }

  function dadosReinf(ctx) {
    return {
      versao: 2,
      ci: {
        numero: '',
        assunto: `Envio do relatório mensal de retenções – competência ${rotuloCompetencia(ctx.competencia)} (EFD-Reinf)`,
        texto: textoPadraoCI(ctx.ug, ctx.competencia),
      },
      resumo: { obs: '' },
      declaracoes: { relatorioScpi: false, notasLiquidadas: false },
    };
  }

  /** Erros impedem o envio; avisos são exibidos, mas não impedem. nAnexos = quantidade de anexos do processo. */
  function validarReinf(dados, nAnexos) {
    const erros = [], avisos = [];
    const ci = dados.ci || {};
    if (vazio(String(ci.numero || '').trim())) erros.push('Informe o número da comunicação interna (CI).');
    if (String(ci.assunto || '').trim().length < 5) erros.push('Informe o assunto da CI.');
    if (String(ci.texto || '').trim().length < 20) erros.push('O texto da CI está muito curto.');
    if (!nAnexos) erros.push('Anexe o relatório de retenções extraído do SCPI.');
    DECLARACOES.forEach((d) => { if (!(dados.declaracoes || {})[d.id]) erros.push(`Marque a declaração: “${d.texto.replace(/\s*\(.*$/, '')}”.`); });
    return { erros, avisos };
  }

  function progressoReinf(dados, nAnexos) {
    const { erros } = validarReinf(dados, nAnexos);
    const total = 1 + 1 + 1 + 1 + DECLARACOES.length; // número da CI, assunto, texto, anexo e declarações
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
      declaracoes: DECLARACOES, textoPadraoCI,
    },
  };

  RG.fluxosModelos = {
    LAYOUTS, DECLARACOES, EVENTOS_REINF, TIPOS_PRAZO, TIPOS_DESTINO, TIPOS_CAMPO, COMP_RE,
    rotuloCompetencia, diaDoMesSeguinte, somarDias, somarUteis, calcularPrazo, rotuloPrazo, tituloReinf,
    assuntoReinf, assuntoGeral, ID_ASSUNTO_GERAL, normalizarAssunto, ROTEIRO_VAZIO, numero,
  };
})(window.RG = window.RG || {});
