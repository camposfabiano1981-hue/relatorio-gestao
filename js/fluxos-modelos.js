/*
 * Modelos de processo do módulo Fluxos.
 *
 * Um ASSUNTO (cadastrado pelo contador em "Assuntos") define o nome, o roteiro sugerido (etapas com destino e
 * prazo), os campos e as exigências de um tipo de processo. O LAYOUT define como o conteúdo do processo é
 * preenchido e conferido:
 *   - "geral": texto livre e campos definidos pelo assunto;
 *   - "retencoes_reinf": relatório mensal de retenções de uma UG (CI + relatório do SCPI em anexo),
 *     para a apuração e o envio da EFD-Reinf. Cada CNPJ transmite a sua EFD-Reinf; por isso o processo é por UG e
 *     por competência (AAAA-MM);
 *   - "comunicacao": comunicação oficial (CI, ofício ou despacho) redigida em papel timbrado (js/timbrado.js),
 *     com PDF e Word gerados por js/comunicacao.js;
 *   - "balancete": balancete mensal de uma UG (PDF do SCPI em anexo), assinado pelo contador e pelo ordenador de
 *     despesa (js/fluxos-assinaturas.js); como as retenções, é por UG e por competência.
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
    ug_ordenador: 'Ordenador de despesa da UG do processo',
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

  // ---------- Assunto padrão: comunicações ----------

  const ID_ASSUNTO_COMUNICACOES = 'comunicacoes';

  /** Assunto instalado sozinho para o contador: CI, ofício e despacho em papel timbrado, sem roteiro. */
  function assuntoComunicacoes() {
    return {
      nome: 'Comunicações (CI e ofício)',
      tipo: 'Comunicação',
      descricao: 'Comunicação interna ou ofício em papel timbrado, criado pelo botão “Nova comunicação” e numerado na sequência do setor no envio. O despacho é feito dentro do processo.',
      layout: 'comunicacao',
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

  // ---------- Assunto padrão: balancete mensal assinado pelo ordenador ----------

  const ID_ASSUNTO_BALANCETE = 'balancete-mensal';

  /**
   * Assunto instalável em "Assuntos": o contador anexa o balancete da UG (PDF do SCPI), assina e envia ao ordenador de
   * despesa com o pedido de assinatura; o ordenador assina (com a senha e, se quiser, no gov.br) e devolve ao contador,
   * que arquiva. Só os contadores abrem.
   */
  function assuntoBalancete() {
    return {
      nome: 'Balancete mensal – assinatura do ordenador',
      tipo: 'Contabilidade',
      descricao: 'Balancete contábil mensal da UG (PDF extraído do SCPI), assinado pelo contador responsável e pelo ordenador de despesa e arquivado pela Contabilidade.',
      layout: 'balancete',
      ativo: true,
      exigeAnexo: true,
      permitePular: true,
      prazoAbertura: { tipo: 'sem', valor: 0 },
      aberturaSetores: [],
      aberturaGerentes: false,
      aberturaContadores: true,
      campos: [],
      // modelo da montagem do balancete (js/balancete-montagem.js): o de Corumbá, editável na página Assuntos
      montagem: RG.balancete ? JSON.parse(JSON.stringify(RG.balancete.MODELO_PADRAO)) : null,
      roteiro: [
        {
          descricao: 'Conferir e assinar o balancete (ordenador de despesa) e devolvê-lo à Contabilidade',
          destino: { tipo: 'ug_ordenador', id: '', nome: '' },
          prazo: { tipo: 'uteis', valor: 5 },
          arquivar: false, assinar: true, papel: 'Ordenador de despesa',
        },
        {
          descricao: 'Arquivar o balancete assinado',
          destino: { tipo: 'ug_contador', id: '', nome: '' },
          prazo: { tipo: 'sem', valor: 0 },
          arquivar: true, assinar: false, papel: '',
        },
      ],
    };
  }

  const ROTEIRO_VAZIO = () => ({ descricao: '', destino: { tipo: 'livre', id: '', nome: '' }, prazo: { tipo: 'sem', valor: 0 }, arquivar: false, assinar: false, papel: '' });

  /** Completa um assunto lido do servidor (campos ausentes viram valores-padrão). */
  function normalizarAssunto(a) {
    a = a || {};
    return Object.assign({
      nome: '', tipo: '', descricao: '', layout: 'geral', ativo: true, exigeAnexo: false, permitePular: false,
      prazoAbertura: { tipo: 'sem', valor: 0 }, aberturaSetores: [], aberturaGerentes: false, aberturaContadores: false, campos: [], roteiro: [],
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
  const tituloBalancete = (ug, competencia) => `Balancete ${rotuloCompetencia(competencia)} – ${ug.sigla || ug.nome}`;
  /** Layouts de processo por UG e competência (um por UG e mês). */
  const POR_COMPETENCIA = ['retencoes_reinf', 'balancete'];
  const porCompetencia = (layout) => POR_COMPETENCIA.includes(layout);
  const tituloPorCompetencia = (layout, ug, competencia) => (layout === 'balancete' ? tituloBalancete(ug, competencia) : tituloReinf(ug, competencia));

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

  // ---------- Layout: comunicação (CI, ofício e despacho) ----------

  const TIPOS_COM = {
    ci: { id: 'ci', rotulo: 'CI', nome: 'Comunicação Interna (CI)', titulo: 'COMUNICAÇÃO INTERNA' },
    oficio: { id: 'oficio', rotulo: 'Ofício', nome: 'Ofício', titulo: 'OFÍCIO' },
    despacho: { id: 'despacho', rotulo: 'Despacho', nome: 'Despacho', titulo: 'DESPACHO' },
  };

  const SUGESTOES_COM = {
    fecho: ['Atenciosamente,', 'Respeitosamente,'],
    vocativo: ['Senhor Prefeito,', 'Excelentíssimo Senhor Prefeito,', 'Senhor Secretário,', 'Senhora Secretária,', 'Senhor Diretor,', 'Senhora Diretora,',
      'Senhor Vereador,', 'Excelentíssimo Senhor Conselheiro-Presidente,', 'Senhor Conselheiro,', 'Prezado Senhor,', 'Prezada Senhora,'],
    // cargos e órgãos frequentes nos ofícios; as pessoas, os setores e as UGs cadastradas aparecem antes deles
    cargo: ['Prefeito Municipal', 'Prefeita Municipal', 'Secretário Municipal', 'Secretária Municipal', 'Presidente da Câmara Municipal', 'Conselheiro-Presidente',
      'Procurador-Geral do Município', 'Controlador-Geral do Município', 'Gerente de Administração e Finanças', 'Contador', 'Diretor', 'Diretora'],
    orgao: ['Câmara Municipal de Corumbá', 'Tribunal de Contas do Estado de Mato Grosso do Sul', 'Ministério Público do Estado de Mato Grosso do Sul',
      'Governo do Estado de Mato Grosso do Sul', 'Receita Federal do Brasil', 'Secretaria do Tesouro Nacional', 'Banco do Brasil S.A.', 'Caixa Econômica Federal'],
    local: ['Corumbá/MS'],
    tratamento: ['A Sua Excelência o Senhor', 'A Sua Excelência a Senhora', 'Ao Ilustríssimo Senhor', 'À Ilustríssima Senhora', 'Ao Senhor', 'À Senhora'],
  };

  /** CI e ofício são criados à parte (comunicação avulsa, numerada por setor no envio); o despacho é feito no processo. */
  const TIPOS_AVULSA = ['ci', 'oficio'];

  /**
   * Título do processo. Comunicação avulsa (o = { avulsa: true }): só o assunto, pois o tipo e o número aparecem na
   * coluna Nº. Comunicação antiga (com número de processo): tipo, número digitado e assunto.
   */
  function tituloComunicacao(d, o) {
    const assunto = String(d.assunto || '').trim() || 'sem assunto';
    if (o && o.avulsa) return assunto.slice(0, 200);
    const t = TIPOS_COM[d.tipo] || TIPOS_COM.ci;
    return `${t.rotulo}${String(d.numero || '').trim() ? ' nº ' + String(d.numero).trim() : ''} – ${assunto}`.slice(0, 200);
  }

  /**
   * Número da comunicação avulsa como aparece no documento. Desde 17/12/2026 é escrito por quem envia, do jeito que o
   * setor numera (docTexto, ex.: "045/2026/LIQ"); antes era montado no padrão 001/2026/SIGLA. Vazio enquanto não enviada.
   */
  function numeroDoc(f) {
    if (!f || !f.docNumero) return '';
    if (f.docTexto) return String(f.docTexto);
    return `${String(f.docNumero).padStart(3, '0')}/${f.docAno}${f.docSigla ? '/' + f.docSigla : ''}`;
  }

  /** Limpa o número digitado: sem espaços nas pontas nem repetidos, até 40 caracteres. */
  const limparNumeroDoc = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 40);

  /**
   * Número de ordem dentro do texto do número (o que não pode repetir no setor e no ano): o primeiro grupo de
   * algarismos que não é o ano ("045/2026/LIQ" → 45; "2026/045" → 45; "CI 12" → 12). null se não houver.
   */
  function numeroDaSequencia(texto, ano) {
    const grupos = String(texto || '').match(/\d+/g) || [];
    const g = grupos.find((x) => !(x.length === 4 && Number(x) === Number(ano))) || grupos[0];
    const n = g == null ? NaN : Number(g);
    return Number.isInteger(n) && n >= 1 && n <= 999999 ? n : null;
  }

  /**
   * Sugestão do próximo número no formato que o setor usou por último: troca, no último texto, o número de ordem
   * pelo seguinte, com os mesmos zeros à esquerda ("045/2026/LIQ" → "046/2026/LIQ"). Sem texto anterior: 001/AAAA/SIGLA.
   */
  function sugerirNumeroDoc(ultimo, ultimoTexto, ano, sigla) {
    const proximo = (Number(ultimo) || 0) + 1;
    const t = limparNumeroDoc(ultimoTexto);
    if (t && numeroDaSequencia(t, ano) === Number(ultimo)) {
      let feito = false;
      const novo = t.replace(/\d+/g, (g) => {
        if (feito || (g.length === 4 && Number(g) === Number(ano)) || Number(g) !== Number(ultimo)) return g;
        feito = true;
        return String(proximo).padStart(g.length, '0');
      });
      if (feito && numeroDaSequencia(novo, ano) === proximo) return novo.slice(0, 40);
    }
    return `${String(proximo).padStart(3, '0')}/${ano}${sigla ? '/' + sigla : ''}`;
  }

  /** ctx = { extra: { tipo, assunto, autor: { nome, cargo, setor }, timbradoId, local } }. */
  function dadosComunicacao(ctx) {
    const x = (ctx && ctx.extra) || {};
    const tipo = TIPOS_COM[x.tipo] ? x.tipo : 'ci';
    const autor = x.autor || {};
    return {
      versao: 1, tipo,
      numero: '', data: U.todayISO(), local: x.local || 'Corumbá/MS', assunto: String(x.assunto || '').trim(),
      de: tipo === 'ci' ? [autor.setor, autor.nome].filter(Boolean).join(' – ') : '', para: '',
      tratamento: '', destNome: '', destCargo: '', destOrgao: '', destEndereco: '', vocativo: '', referencia: '',
      processo: '', interessado: '',
      texto: '', fecho: tipo === 'despacho' ? '' : 'Atenciosamente,',
      assNome: String(autor.nome || ''), assCargo: String(autor.cargo || ''), assComplemento: String(autor.complemento || ''),
      timbradoId: x.timbradoId == null ? '' : String(x.timbradoId),
      // escolhidos nas listas: o login de quem assina e o destinatário na plataforma (vazios quando o texto é digitado)
      assUid: String(autor.uid || ''), paraTipo: '', paraId: '',
    };
  }

  const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(deISO(v).getTime());

  /** ctx.avulsa: comunicação criada à parte, cujo número é gerado no envio (não se digita). */
  function validarComunicacao(dados, ctx) {
    const erros = [], avisos = [];
    const v = (k) => String(dados[k] == null ? '' : dados[k]).trim();
    const t = TIPOS_COM[dados.tipo];
    const avulsa = !!(ctx && ctx.avulsa);
    if (!t) { erros.push('Escolha o tipo da comunicação (CI, ofício ou despacho).'); return { erros, avisos }; }
    if (avulsa && !TIPOS_AVULSA.includes(t.id)) erros.push('Escolha CI ou ofício. O despacho é feito dentro de um processo (botão Despacho).');
    if (!avulsa && t.id !== 'despacho' && !v('numero')) erros.push(`Informe o número ${t.id === 'ci' ? 'da CI' : 'do ofício'} (ex.: 045/2026).`);
    if (!dataValida(dados.data)) erros.push('Informe a data do documento.');
    if (v('assunto').length < 3) erros.push('Informe o assunto.');
    if (t.id === 'ci') {
      if (!v('de')) erros.push('Informe quem emite a CI (campo “De”).');
      if (!v('para')) erros.push('Informe o destinatário da CI (campo “Para”).');
    }
    if (t.id === 'oficio') {
      if (!v('destNome') && !v('destCargo') && !v('destOrgao')) erros.push('Informe o destinatário do ofício (nome, cargo ou órgão).');
      if (!v('vocativo')) erros.push('Informe o vocativo (ex.: Senhor Secretário,).');
      if (!v('local')) erros.push('Informe o local do ofício (ex.: Corumbá/MS).');
    }
    if (t.id === 'despacho' && !v('processo')) avisos.push('Despacho sem o número do processo a que se refere.');
    if (v('texto').length < 20) erros.push('O texto está muito curto.');
    if (!v('assNome')) erros.push('Informe o nome de quem assina.');
    if (!v('assCargo')) erros.push('Informe o cargo de quem assina.');
    if (!v('timbradoId')) avisos.push('Sem papel timbrado: o documento sairá só com o texto. Escolha um timbrado, se houver.');
    return { erros, avisos };
  }

  function progressoComunicacao(dados, ctx) {
    const { erros } = validarComunicacao(dados, ctx);
    const total = 8;
    return Math.max(0, Math.min(100, Math.round(((total - Math.min(erros.length, total)) / total) * 100)));
  }

  // ---------- Layout: balancete mensal ----------

  function dadosBalancete(ctx) {
    const un = (ctx.ug && ctx.ug.nome) || 'a unidade gestora';
    return {
      versao: 1,
      texto: `Encaminho a Vossa Senhoria o balancete contábil de ${un} referente à competência ${rotuloCompetencia(ctx.competencia)}, extraído do SCPI-Fiorilli, para conferência e assinatura.`,
      obs: '',
    };
  }

  function validarBalancete(dados, nAnexos) {
    const erros = [], avisos = [];
    if (String(dados.texto || '').trim().length < 10) erros.push('Escreva a mensagem que acompanha o balancete (mínimo de 10 caracteres).');
    if (!nAnexos) erros.push('Anexe o balancete em PDF extraído do SCPI.');
    return { erros, avisos };
  }

  const LAYOUTS = {
    geral: {
      id: 'geral', nome: 'Formulário livre (texto e campos)',
      dadosIniciais: dadosGeral, validar: validarGeral, progresso: progressoGeral,
    },
    comunicacao: {
      id: 'comunicacao', nome: 'Comunicação (CI, ofício ou despacho em papel timbrado)',
      dadosIniciais: dadosComunicacao, validar: (d, n, ctx) => validarComunicacao(d, ctx), progresso: (d, n, ctx) => progressoComunicacao(d, ctx),
    },
    retencoes_reinf: {
      id: 'retencoes_reinf', nome: 'Retenções do mês – EFD-Reinf (por UG e competência)',
      dadosIniciais: dadosReinf, validar: (d, n) => validarReinf(d, n), progresso: (d, n) => progressoReinf(d, n),
      declaracoes: DECLARACOES, textoPadraoCI,
    },
    balancete: {
      id: 'balancete', nome: 'Balancete mensal – assinatura do ordenador (por UG e competência)',
      dadosIniciais: dadosBalancete, validar: (d, n) => validarBalancete(d, n),
      progresso: (d, n) => { const t = 2; return Math.round(((t - validarBalancete(d, n).erros.length) / t) * 100); },
    },
  };

  RG.fluxosModelos = {
    LAYOUTS, DECLARACOES, EVENTOS_REINF, TIPOS_PRAZO, TIPOS_DESTINO, TIPOS_CAMPO, COMP_RE,
    rotuloCompetencia, diaDoMesSeguinte, somarDias, somarUteis, calcularPrazo, rotuloPrazo, tituloReinf,
    assuntoReinf, assuntoGeral, ID_ASSUNTO_GERAL, assuntoComunicacoes, ID_ASSUNTO_COMUNICACOES, normalizarAssunto, ROTEIRO_VAZIO, numero,
    assuntoBalancete, ID_ASSUNTO_BALANCETE, tituloBalancete, POR_COMPETENCIA, porCompetencia, tituloPorCompetencia,
    TIPOS_COM, TIPOS_AVULSA, SUGESTOES_COM, tituloComunicacao, numeroDoc, limparNumeroDoc, numeroDaSequencia, sugerirNumeroDoc, dataValida,
  };
})(window.RG = window.RG || {});
