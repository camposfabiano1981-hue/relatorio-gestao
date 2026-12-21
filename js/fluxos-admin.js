/*
 * Modo online: cadastro dos setores (com membros e cargos) e dos assuntos (modelos de processo, com roteiro
 * sugerido e campos) usados pelo módulo Fluxos (perfil master), e dos timbrados das comunicações (o contador cadastra
 * todos; o gerente de GAF, os da sua UG).
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const N = RG.nuvem;
  const F = RG.fluxos;
  const M = RG.fluxosModelos;
  const UI = RG.ui;
  const { por, cat } = RG.fluxosUI;

  const campo = (rotulo, input, opts) => h('label', { class: 'field' + (opts && opts.full ? ' full' : '') + (opts && opts.wide ? ' wide' : '') },
    h('span', { class: 'lbl' }, rotulo, opts && opts.obrigatorio ? h('span', { class: 'req' }, ' *') : null), input,
    opts && opts.ajuda ? h('span', { class: 'help' }, opts.ajuda) : null);

  function pagina($app, ativa, titulo, descricao, acoes, ...conteudo) {
    $app.innerHTML = '';
    por($app, RG.acesso.topo(ativa), h('main', { class: 'pagina larga' },
      h('div', { class: 'pag-cab' }, h('div', {}, h('h1', {}, titulo), h('p', { class: 'help' }, descricao)), h('div', { class: 'pag-acoes' }, acoes)),
      conteudo));
  }

  // ---------- Setores ----------

  async function dialogoSetor(est, setor) {
    const novo = !setor;
    setor = setor || { ativo: true, membros: [], superior: '' };
    const membros = (setor.membros || []).map((m) => Object.assign({}, m));
    const nome = h('input', { name: 'nome', required: true, maxlength: 120, value: setor.nome || '', placeholder: 'Ex.: Setor de Contabilidade' });
    const abrev = h('input', { name: 'abrev', maxlength: 30, value: setor.abrev || '', placeholder: 'Ex.: CONT' });
    const superior = h('select', { name: 'superior' }, h('option', { value: '' }, '(nenhum – topo da estrutura)'),
      est.setores.filter((s) => s.id !== setor.id).map((s) => h('option', { value: s.id, selected: s.id === setor.superior || null }, s.nome)));
    const ativo = h('input', { type: 'checkbox', name: 'ativo', checked: setor.ativo !== false });
    const $membros = h('div', { class: 'membros-ed' });
    const selPessoa = h('select', { 'aria-label': 'Pessoa a adicionar' });

    function pessoasLivres() {
      return est.usuarios.filter((u) => (u.ativo || u.uid === (membros.find((m) => m.uid === u.uid) || {}).uid) && !membros.some((m) => m.uid === u.uid));
    }

    function desenharMembros() {
      $membros.innerHTML = '';
      if (!membros.length) por($membros, h('p', { class: 'help' }, 'Nenhum membro. Todo participante dos fluxos precisa pertencer a pelo menos um setor.'));
      membros.forEach((m, i) => por($membros, h('div', { class: 'membro-ed' },
        h('span', { class: 'membro-nome' }, m.nome),
        h('input', { 'aria-label': `Cargo de ${m.nome}`, value: m.cargo || '', maxlength: 120, placeholder: 'Cargo (obrigatório)', oninput: (e) => { m.cargo = e.target.value; } }),
        h('button', { type: 'button', class: 'btn small danger', onclick: () => { membros.splice(i, 1); desenharMembros(); } }, 'Remover'))));
      selPessoa.innerHTML = '';
      por(selPessoa, h('option', { value: '' }, '(escolha uma pessoa)'), pessoasLivres().map((u) => h('option', { value: u.uid }, `${u.nome} (${String(N.PERFIS_CURTOS[u.perfil] || u.perfil).toLowerCase().replace('gaf', 'GAF')}) – ${u.email}`)));
    }

    const r = await UI.dialogo({
      titulo: novo ? 'Novo setor' : `Editar setor – ${setor.nome}`, largo: true,
      corpo: [
        h('div', { class: 'grid' }, campo('Nome do setor', nome, { wide: true, obrigatorio: true }), campo('Abreviatura', abrev), campo('Subordinado a', superior, { wide: true })),
        h('label', { class: 'check' }, ativo, h('span', {}, 'Setor ativo (recebe processos)')),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Membros e cargos'), $membros,
          h('div', { class: 'membro-add' }, selPessoa, h('button', { type: 'button', class: 'btn', onclick: () => {
            const u = est.usuarios.find((x) => x.uid === selPessoa.value);
            if (!u) return;
            membros.push({ uid: u.uid, nome: u.nome, cargo: '' });
            desenharMembros();
          } }, 'Adicionar ao setor')),
          h('span', { class: 'help' }, 'Quem entra no setor passa a ver os processos que estão na caixa do setor. Quem sai mantém o acesso ao que já viu. Só aparecem aqui usuários já cadastrados em “Usuários”.')),
      ],
      aoAbrir: desenharMembros,
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: novo ? 'Cadastrar setor' : 'Salvar alterações', valor: true, primario: true, enviar: true }],
      validar: async (d) => {
        try {
          const res = await F.salvarSetor({ id: setor.id, nome: d.nome, abrev: d.abrev, superior: d.superior, ativo: ativo.checked, membros }, novo ? null : setor);
          if (res.ajustados) RG.toast(`${res.ajustados} processo(s) em tramitação tiveram a caixa do setor ajustada.`);
        } catch (e) { return e.message; }
        return null;
      },
    });
    if (r) RG.toast(novo ? 'Setor cadastrado.' : 'Setor atualizado.');
  }

  function renderSetores($app) {
    const est = { setores: null, usuarios: null, assuntos: null, ugs: null, erro: null };
    document.title = 'Setores – Fluxos';
    /** Pastas da caixa do setor, com triagem automática (js/fluxos-pastas.js): só o contador as organiza. */
    async function pastasDoSetor(s) {
      if (!est.assuntos || !est.ugs) { RG.toast('Carregando os assuntos e as UGs… tente de novo em instantes.'); return; }
      await RG.fluxosPastas.gerenciarSetor(s, { assuntos: est.assuntos, ugs: est.ugs, setores: est.setores });
    }
    /** Exclui um setor de teste: só se nenhum processo o mencionar (conferido em F.excluirSetor), com a senha. */
    async function excluirSetor(s) {
      const assuntos = (est.assuntos || []).filter((a) => (a.aberturaSetores || []).includes(s.id)
        || (a.roteiro || []).some((e) => e.destino && e.destino.tipo === 'setor' && e.destino.id === s.id));
      const filhos = (est.setores || []).filter((x) => x.superior === s.id);
      const r = await UI.dialogo({
        titulo: `Excluir o setor “${s.nome}”`,
        corpo: [
          h('p', {}, 'O setor, a caixa dele e as pastas da caixa são apagados. Os membros continuam cadastrados (só deixam de pertencer a este setor). Só é possível se nenhum processo mencionar o setor; se houver, exclua os processos antes (modo homologação, nos Fluxos) ou apenas desative o setor em Editar.'),
          assuntos.length ? h('div', { class: 'notice warn' }, `Atenção: ${assuntos.map((a) => `“${a.nome}”`).join(', ')} ${assuntos.length > 1 ? 'mencionam' : 'menciona'} este setor (em “Quem pode abrir” ou no roteiro). Depois da exclusão, edite ${assuntos.length > 1 ? 'esses assuntos' : 'esse assunto'} em Assuntos.`) : null,
          filhos.length ? h('div', { class: 'notice warn' }, filhos.length > 1 ? `Os setores ${filhos.map((x) => x.nome).join(', ')} estão subordinados a este e passam ao topo da estrutura.` : `O setor ${filhos[0].nome} está subordinado a este e passa ao topo da estrutura.`) : null,
          h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Sua senha (confirmação)'), h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' })),
        ],
        botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Excluir o setor', valor: 'ok', perigo: true, enviar: true }],
        validar: async (d) => { try { await N.confirmarSenha(d.senha); await F.excluirSetor(s); return null; } catch (e) { return e.message; } },
      });
      if (r) RG.toast(`Setor ${s.nome} excluído.`);
    }
    function desenhar() {
      if (est.erro) { pagina($app, 'setores', 'Setores', '', null, h('div', { class: 'notice warn' }, est.erro)); return; }
      if (!est.setores || !est.usuarios) { pagina($app, 'setores', 'Setores', 'Estrutura administrativa usada nas caixas de entrada dos Fluxos.', null, UI.carregando()); return; }
      const porId = Object.fromEntries(est.setores.map((s) => [s.id, s]));
      const profundidade = (s) => { let n = 0, x = s; while (x && x.superior && porId[x.superior] && n < 10) { x = porId[x.superior]; n++; } return n; };
      const ordem = est.setores.slice().sort((a, b) => a.nome.localeCompare(b.nome));
      const semSetor = est.usuarios.filter((u) => u.ativo && !est.setores.some((s) => s.ativo !== false && (s.membrosUids || []).includes(u.uid)));
      pagina($app, 'setores', 'Setores', 'Estrutura administrativa usada nas caixas de entrada dos Fluxos. Todo participante dos fluxos precisa pertencer a pelo menos um setor.',
        h('button', { type: 'button', class: 'btn primary', onclick: () => dialogoSetor(est, null) }, '+ Novo setor'),
        semSetor.length ? h('div', { class: 'notice warn' }, `Usuários ativos sem setor (não aparecem como destinatários): ${semSetor.map((u) => u.nome).join(', ')}.`) : null,
        ordem.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
          h('thead', {}, h('tr', {}, ['Setor', 'Abreviatura', 'Membros', 'Situação', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, ordem.map((s) => h('tr', {},
            h('td', { style: `padding-left:${12 + profundidade(s) * 18}px` }, h('strong', {}, s.nome), s.superior && porId[s.superior] ? h('div', { class: 'help' }, `subordinado a ${porId[s.superior].nome}`) : null),
            h('td', {}, s.abrev || '—'),
            h('td', {}, (s.membros || []).length ? (s.membros || []).map((m) => `${m.nome} (${m.cargo})`).join('; ') : h('span', { class: 'n-erro' }, 'sem membros')),
            h('td', {}, s.ativo !== false ? h('span', { class: 'selo sit-ok' }, 'Ativo') : h('span', { class: 'selo' }, 'Inativo')),
            h('td', { class: 'act' }, h('button', { type: 'button', class: 'btn small', onclick: () => dialogoSetor(est, s) }, 'Editar'),
              h('button', { type: 'button', class: 'btn small', title: `Pastas da caixa do setor ${s.nome}, com triagem automática`, onclick: () => pastasDoSetor(s) }, 'Pastas'),
              h('button', { type: 'button', class: 'btn small danger', title: `Excluir o setor ${s.nome} (setor de teste, sem processos)`, onclick: () => excluirSetor(s) }, 'Excluir')))))))
          : h('div', { class: 'empty-state' }, 'Nenhum setor cadastrado. Comece pelo Setor de Contabilidade e pelo GAF de cada unidade.'));
    }
    desenhar();
    const falha = (m) => { est.erro = m; desenhar(); };
    const paradas = [
      F.assinarSetores((l) => { est.setores = l; desenhar(); }, falha),
      N.assinarUsuarios((l) => { est.usuarios = l; desenhar(); }, falha),
      // só para as pastas dos setores (critérios da triagem)
      F.assinarAssuntos((l) => { est.assuntos = l; }, () => { est.assuntos = []; }),
      N.assinarUGs((l) => { est.ugs = l; }, () => { est.ugs = []; }),
    ];
    return () => paradas.forEach((p) => p());
  }

  // ---------- Assuntos ----------

  async function dialogoAssunto(est, assunto) {
    const novo = !assunto;
    const a = M.normalizarAssunto(JSON.parse(JSON.stringify(assunto || { ativo: true }))); // cópia: cancelar não altera a lista em memória
    const pessoas = est.usuarios.filter((u) => u.ativo);
    const nome = h('input', { name: 'nome', required: true, maxlength: 160, value: a.nome, placeholder: 'Ex.: Solicitação de diárias' });
    const tipo = h('input', { name: 'tipo', maxlength: 80, value: a.tipo, placeholder: 'Ex.: Administrativo' });
    const descricao = h('textarea', { name: 'descricao', rows: 2, maxlength: 600 }, a.descricao);
    descricao.value = a.descricao;
    const layout = h('select', { name: 'layout' }, Object.values(M.LAYOUTS).map((l) => h('option', { value: l.id, selected: l.id === a.layout || null }, l.nome)));
    const ativo = h('input', { type: 'checkbox', checked: a.ativo !== false });
    const exige = h('input', { type: 'checkbox', checked: !!a.exigeAnexo });
    const pula = h('input', { type: 'checkbox', checked: !!a.permitePular });
    // os setores ativos e, se o assunto estiver restrito a um setor inativo ou excluído, também ele (para poder desmarcá-lo)
    const opcoesAb = est.setores.filter((s) => s.ativo !== false || a.aberturaSetores.includes(s.id)).map((s) => [s.id, s.nome + (s.ativo === false ? ' (setor inativo)' : '')])
      .concat(a.aberturaSetores.filter((id) => !est.setores.some((s) => s.id === id)).map((id) => [id, 'Setor excluído (desmarque)']));
    const gerentesAb = h('input', { type: 'checkbox', name: 'aberturaGerentes', checked: !!a.aberturaGerentes || null, onchange: (e) => { a.aberturaGerentes = e.target.checked; } });
    const contadoresAb = h('input', { type: 'checkbox', name: 'aberturaContadores', checked: !!a.aberturaContadores || null, onchange: (e) => { a.aberturaContadores = e.target.checked; } });
    const $setoresAb = h('div', { class: 'lista-checks' }, opcoesAb.map(([id, rotulo]) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: id, checked: a.aberturaSetores.includes(id) || null, onchange: (e) => { a.aberturaSetores = e.target.checked ? a.aberturaSetores.concat(id) : a.aberturaSetores.filter((x) => x !== id); } }), rotulo)));

    // Prazo para a elaboração e envio (etapa do autor)
    const selPrazoAb = h('select', { 'aria-label': 'Prazo de elaboração' }, Object.entries(M.TIPOS_PRAZO).map(([k, v]) => h('option', { value: k, selected: k === a.prazoAbertura.tipo || null }, v)));
    const numPrazoAb = h('input', { type: 'number', min: 0, max: 31, value: a.prazoAbertura.valor || 0, 'aria-label': 'Valor do prazo' });
    selPrazoAb.addEventListener('change', () => { a.prazoAbertura.tipo = selPrazoAb.value; });
    numPrazoAb.addEventListener('input', () => { a.prazoAbertura.valor = +numPrazoAb.value || 0; });

    const $roteiro = h('div', { class: 'roteiro-ed' });
    const $campos = h('div', { class: 'campos-ed' });
    // balancete mensal: o modelo da montagem (aparece só com o formato "Balancete mensal")
    const $montagem = RG.fluxosBalancete.editorModelo(a);
    const mostrarMontagem = () => { $montagem.hidden = layout.value !== 'balancete'; };
    layout.addEventListener('change', mostrarMontagem);

    function opcoesDestino(passo) {
      const t = passo.destino.tipo;
      if (t === 'setor') return h('select', { 'aria-label': 'Setor', onchange: (e) => { const s = est.setores.find((x) => x.id === e.target.value); passo.destino.id = e.target.value; passo.destino.nome = s ? s.nome : ''; } },
        h('option', { value: '' }, '(escolha o setor)'), est.setores.filter((s) => s.ativo !== false).map((s) => h('option', { value: s.id, selected: s.id === passo.destino.id || null }, s.nome)));
      if (t === 'usuario') return h('select', { 'aria-label': 'Pessoa', onchange: (e) => { const u = pessoas.find((x) => x.uid === e.target.value); passo.destino.id = e.target.value; passo.destino.nome = u ? u.nome : ''; } },
        h('option', { value: '' }, '(escolha a pessoa)'), pessoas.map((u) => h('option', { value: u.uid, selected: u.uid === passo.destino.id || null }, u.nome)));
      return null;
    }

    function desenharRoteiro() {
      $roteiro.innerHTML = '';
      if (!a.roteiro.length) por($roteiro, h('p', { class: 'help' }, 'Sem etapas: o processo é encaminhado livremente. Acrescente etapas para sugerir destinatários e prazos.'));
      a.roteiro.forEach((p, i) => {
        const selDest = h('select', { 'aria-label': 'Destino da etapa', onchange: (e) => { p.destino = { tipo: e.target.value, id: '', nome: '' }; desenharRoteiro(); } },
          Object.entries(M.TIPOS_DESTINO).map(([k, v]) => h('option', { value: k, selected: k === p.destino.tipo || null }, v)));
        const selPrazo = h('select', { 'aria-label': 'Prazo da etapa', onchange: (e) => { p.prazo.tipo = e.target.value; } },
          Object.entries(M.TIPOS_PRAZO).map(([k, v]) => h('option', { value: k, selected: k === p.prazo.tipo || null }, v)));
        por($roteiro, h('div', { class: 'passo-ed' },
          h('div', { class: 'passo-n' }, `Etapa ${i + 1}`),
          h('input', { 'aria-label': `Descrição da etapa ${i + 1}`, value: p.descricao, maxlength: 300, placeholder: 'O que deve ser feito nesta etapa', oninput: (e) => { p.descricao = e.target.value; } }),
          h('div', { class: 'passo-linha' }, h('span', { class: 'help' }, 'Sugerir para:'), selDest, opcoesDestino(p)),
          h('div', { class: 'passo-linha' }, h('span', { class: 'help' }, 'Prazo:'), selPrazo,
            h('input', { type: 'number', min: 0, max: 60, value: p.prazo.valor || 0, 'aria-label': 'Valor do prazo', class: 'curto', oninput: (e) => { p.prazo.valor = +e.target.value || 0; } })),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!p.assinar, onchange: (e) => { p.assinar = e.target.checked; desenharRoteiro(); } }),
            'Pedir a assinatura do destinatário nos documentos em PDF', h('small', {}, ' (quem envia escolhe os documentos; o pedido já vem marcado)')),
          p.assinar ? h('div', { class: 'passo-linha' }, h('span', { class: 'help' }, 'Assina como:'),
            h('input', { 'aria-label': `Papel de quem assina na etapa ${i + 1}`, value: p.papel || '', maxlength: 60, list: 'papeis-assinatura', placeholder: 'Ex.: Ordenador de despesa', oninput: (e) => { p.papel = e.target.value; } })) : null,
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!p.arquivar, onchange: (e) => { p.arquivar = e.target.checked; } }), 'Etapa final: quem a recebe arquiva e finaliza o processo'),
          h('div', { class: 'passo-acoes' },
            h('button', { type: 'button', class: 'btn small', disabled: i === 0 || null, onclick: () => { a.roteiro.splice(i - 1, 0, a.roteiro.splice(i, 1)[0]); desenharRoteiro(); } }, '↑'),
            h('button', { type: 'button', class: 'btn small', disabled: i === a.roteiro.length - 1 || null, onclick: () => { a.roteiro.splice(i + 1, 0, a.roteiro.splice(i, 1)[0]); desenharRoteiro(); } }, '↓'),
            h('button', { type: 'button', class: 'btn small danger', onclick: () => { a.roteiro.splice(i, 1); desenharRoteiro(); } }, 'Remover'))));
      });
    }

    function desenharCampos() {
      $campos.innerHTML = '';
      if (!a.campos.length) por($campos, h('p', { class: 'help' }, 'Sem campos adicionais: o processo terá apenas o texto livre.'));
      a.campos.forEach((c, i) => {
        const selTipo = h('select', { 'aria-label': 'Tipo do campo', onchange: (e) => { c.tipo = e.target.value; desenharCampos(); } },
          Object.entries(M.TIPOS_CAMPO).map(([k, v]) => h('option', { value: k, selected: k === c.tipo || null }, v)));
        por($campos, h('div', { class: 'campo-ed' },
          h('input', { 'aria-label': `Rótulo do campo ${i + 1}`, value: c.rotulo, maxlength: 120, placeholder: 'Rótulo do campo', oninput: (e) => { c.rotulo = e.target.value; } }),
          selTipo,
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!c.obrigatorio, onchange: (e) => { c.obrigatorio = e.target.checked; } }), 'Obrigatório'),
          c.tipo === 'lista' ? h('input', { 'aria-label': 'Opções da lista', value: (c.opcoes || []).join('; '), placeholder: 'Opções separadas por ponto e vírgula', oninput: (e) => { c.opcoes = e.target.value.split(';').map((x) => x.trim()).filter(Boolean); } }) : null,
          h('button', { type: 'button', class: 'btn small danger', onclick: () => { a.campos.splice(i, 1); desenharCampos(); } }, 'Remover')));
      });
    }

    const r = await UI.dialogo({
      titulo: novo ? 'Novo assunto' : `Editar assunto – ${a.nome}`, largo: true,
      corpo: [
        h('div', { class: 'grid' }, campo('Nome do assunto', nome, { wide: true, obrigatorio: true }), campo('Tipo (agrupamento)', tipo, { wide: true })),
        campo('Descrição (aparece ao abrir o processo)', descricao, { full: true }),
        campo('Como o conteúdo é preenchido', layout, { full: true, ajuda: 'É só o formato do conteúdo. “Formulário livre” traz texto e os campos abaixo e serve para a maioria dos processos (por exemplo, o relatório mensal do almoxarifado); “Retenções do mês – EFD-Reinf” traz a CI e exige o relatório do SCPI em anexo; “Comunicação” é a CI e o ofício em papel timbrado; “Balancete mensal” é por UG e competência, com o balancete em PDF para o ordenador assinar. Quem separa os processos nas pastas das caixas é o próprio assunto (o nome acima), não o formato.' }),
        h('div', { class: 'grid' },
          h('label', { class: 'check' }, ativo, h('span', {}, 'Assunto ativo (pode ser aberto)')),
          h('label', { class: 'check' }, exige, h('span', {}, 'Exigir pelo menos um anexo para enviar')),
          h('label', { class: 'check' }, pula, h('span', {}, 'Permitir pular etapas do roteiro'))),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Prazo para elaborar e enviar (primeira etapa, do autor)'), h('div', { class: 'passo-linha' }, selPrazoAb, numPrazoAb)),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Quem pode abrir este assunto'),
          h('label', { class: 'check' }, contadoresAb, h('span', {}, 'Contadores', h('small', {}, ' (perfil contador; por exemplo, o balancete mensal)'))),
          h('label', { class: 'check' }, gerentesAb, h('span', {}, 'Gerentes de GAF das UGs', h('small', {}, ' (cada um abre para as UGs que gerencia)'))),
          $setoresAb,
          h('span', { class: 'help' }, 'Deixe tudo desmarcado para que qualquer usuário possa abrir. Marcando “Contadores”, “Gerentes de GAF” ou setores, o assunto só é oferecido a eles (o contador sempre pode abrir); as demais pessoas não o veem no “Novo processo”. Nas retenções da EFD-Reinf, deixe tudo desmarcado ou marque “Gerentes de GAF das UGs” junto com os setores que também abrem o processo (por exemplo, a Liquidação).')),
        h('datalist', { id: 'papeis-assinatura' }, RG.assinaturas.PAPEIS.map((x) => h('option', { value: x }))),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Roteiro (apenas sugere destinatário e prazo; quem encaminha escolhe livremente)'), $roteiro,
          h('button', { type: 'button', class: 'btn', onclick: () => { if (a.roteiro.length >= 20) return; a.roteiro.push(M.ROTEIRO_VAZIO()); desenharRoteiro(); } }, '+ Adicionar etapa')),
        $montagem,
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Campos adicionais (processo geral)'), $campos,
          h('button', { type: 'button', class: 'btn', onclick: () => { if (a.campos.length >= 30) return; a.campos.push({ id: 'c' + (Date.now().toString(36) + a.campos.length), rotulo: '', tipo: 'texto', obrigatorio: false, opcoes: [] }); desenharCampos(); } }, '+ Adicionar campo')),
      ],
      aoAbrir: () => { desenharRoteiro(); desenharCampos(); mostrarMontagem(); },
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: novo ? 'Cadastrar assunto' : 'Salvar alterações', valor: true, primario: true, enviar: true }],
      validar: async (d) => {
        for (let i = 0; i < a.roteiro.length; i++) {
          const p = a.roteiro[i];
          if (!String(p.descricao).trim()) return `Descreva a etapa ${i + 1} do roteiro.`;
          if (['usuario', 'setor'].includes(p.destino.tipo) && !p.destino.id) return `Escolha ${p.destino.tipo === 'setor' ? 'o setor' : 'a pessoa'} da etapa ${i + 1}.`;
          if (p.arquivar && i < a.roteiro.length - 1) return `A etapa ${i + 1} finaliza o processo, mas há etapas depois dela.`;
          if (p.assinar && !['usuario', 'ug_contador', 'ug_ordenador'].includes(p.destino.tipo)) return `Na etapa ${i + 1}, a assinatura só pode ser pedida a uma pessoa (o contador ou o ordenador da UG, ou uma pessoa escolhida), não a um setor.`;
        }
        if (d.layout === 'balancete') { const em = RG.fluxosBalancete.validarModelo(a.montagem); if (em) return em; }
        for (let i = 0; i < a.campos.length; i++) {
          const c = a.campos[i];
          if (!String(c.rotulo).trim()) return `Dê um rótulo ao campo ${i + 1}.`;
          if (c.tipo === 'lista' && !(c.opcoes || []).length) return `Informe as opções do campo “${c.rotulo}”.`;
        }
        try {
          await F.salvarAssunto(Object.assign({}, a, {
            id: assunto && assunto.id, nome: d.nome, tipo: d.tipo, descricao: d.descricao, layout: d.layout,
            ativo: ativo.checked, exigeAnexo: exige.checked, permitePular: pula.checked,
          }));
        } catch (e) { return e.message; }
        return null;
      },
    });
    if (r) RG.toast(novo ? 'Assunto cadastrado.' : 'Assunto atualizado.');
  }

  function renderAssuntos($app) {
    const est = { assuntos: null, setores: null, usuarios: null, erro: null };
    document.title = 'Assuntos – Fluxos';
    async function instalar() {
      try {
        const r = await F.instalarAssuntoReinf();
        RG.toast(r.jaExistia ? 'O modelo das retenções da EFD-Reinf já está instalado.' : 'Modelo instalado: “Retenções do mês – EFD-Reinf”.');
      } catch (e) { RG.toast(e.message, 'erro'); }
    }
    async function instalarBalancete() {
      try {
        const r = await F.instalarAssuntoBalancete();
        RG.toast(r.jaExistia ? 'O modelo do balancete mensal já está instalado.' : 'Modelo instalado: “Balancete mensal – assinatura do ordenador”. Vincule o login do ordenador em cada UG (página Usuários e UGs).');
      } catch (e) { RG.toast(e.message, 'erro'); }
    }
    /** Quem pode abrir o assunto: todos, ou os setores marcados (setor inativo ou excluído fica em destaque). */
    function quemAbre(a) {
      const l = a.aberturaSetores || [];
      if (!l.length && !a.aberturaGerentes && !a.aberturaContadores) return 'Todos';
      return l.map((id) => {
        const s = est.setores.find((x) => x.id === id);
        if (!s) return h('span', { class: 'aviso-inline', title: 'Edite o assunto e desmarque este setor' }, 'setor excluído');
        return s.ativo === false ? h('span', { class: 'aviso-inline' }, (s.abrev || s.nome) + ' (inativo)') : (s.abrev || s.nome);
      }).concat(a.aberturaContadores ? ['contadores'] : [], a.aberturaGerentes ? ['gerentes de GAF'] : []).reduce((acc, x, i) => acc.concat(i ? [', ', x] : [x]), [h('span', { class: 'help' }, 'Só: ')]);
    }
    function desenhar() {
      if (est.erro) { pagina($app, 'assuntos', 'Assuntos', '', null, h('div', { class: 'notice warn' }, est.erro)); return; }
      if (!est.assuntos || !est.setores || !est.usuarios) { pagina($app, 'assuntos', 'Assuntos', 'Modelos de processo dos Fluxos.', null, UI.carregando()); return; }
      const temReinf = est.assuntos.some((a) => a.layout === 'retencoes_reinf');
      const temBalancete = est.assuntos.some((a) => a.layout === 'balancete');
      const ordem = est.assuntos.slice().sort((a, b) => cat(a.tipo, a.nome).localeCompare(cat(b.tipo, b.nome)));
      pagina($app, 'assuntos', 'Assuntos', 'Cada assunto é um modelo de processo: define o conteúdo, os campos e um roteiro que apenas sugere destinatários e prazos.',
        [!temReinf ? h('button', { type: 'button', class: 'btn', onclick: instalar }, 'Instalar modelo: Retenções EFD-Reinf') : null,
          !temBalancete ? h('button', { type: 'button', class: 'btn', onclick: instalarBalancete }, 'Instalar modelo: Balancete mensal') : null,
          h('button', { type: 'button', class: 'btn primary', onclick: () => dialogoAssunto(est, null) }, '+ Novo assunto')],
        ordem.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
          h('thead', {}, h('tr', {}, ['Assunto', 'Tipo', 'Conteúdo', 'Quem abre', 'Etapas', 'Situação', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, ordem.map((a) => h('tr', {},
            h('td', {}, h('strong', {}, a.nome), a.descricao ? h('div', { class: 'help' }, a.descricao) : null),
            h('td', {}, a.tipo || '—'),
            h('td', {}, (M.LAYOUTS[a.layout] || {}).nome || a.layout),
            h('td', { class: 'quem-abre' }, quemAbre(a)),
            h('td', {}, String((a.roteiro || []).length)),
            h('td', {}, a.ativo !== false ? h('span', { class: 'selo sit-ok' }, 'Ativo') : h('span', { class: 'selo' }, 'Inativo')),
            h('td', { class: 'act' }, h('button', { type: 'button', class: 'btn small', onclick: () => dialogoAssunto(est, a) }, 'Editar')))))))
          : h('div', { class: 'empty-state' }, 'Nenhum assunto cadastrado.', h('div', { class: 'help' }, 'Use “Instalar modelo: Retenções EFD-Reinf” ou crie um assunto novo.')));
    }
    desenhar();
    const falha = (m) => { est.erro = m; desenhar(); };
    const paradas = [
      F.assinarAssuntos((l) => { est.assuntos = l; F.garantirAssuntoGeral(l); desenhar(); }, falha),
      F.assinarSetores((l) => { est.setores = l; desenhar(); }, falha),
      N.assinarUsuarios((l) => { est.usuarios = l; desenhar(); }, falha),
    ];
    return () => paradas.forEach((p) => p());
  }

  // ---------- Timbrados ----------

  const TT = RG.timbrado;
  const hoje = () => U.todayISO();
  const exemploDoc = () => ({
    tipo: 'oficio', numero: '000/0000', data: hoje(), local: 'Corumbá/MS', assunto: 'Exemplo de papel timbrado',
    tratamento: 'Ao Senhor', destNome: 'Nome do destinatário', destCargo: 'Cargo', destOrgao: 'Órgão', vocativo: 'Senhor Diretor,',
    texto: 'Este é um texto de exemplo para conferir o cabeçalho, o rodapé e as margens do papel timbrado.\n\nOs documentos reais usam o texto, o destinatário e a assinatura de cada comunicação.',
    fecho: 'Atenciosamente,', assNome: 'Nome de quem assina', assCargo: 'Cargo', assComplemento: '',
  });

  const U = RG.util;
  /** O contador edita todos; o gerente de GAF, só os vinculados às suas UGs. */
  const podeEditarTimbrado = (est, t) => N.ehMaster() || !!(t && t.ugId && (est.ugs || []).some((g) => g.id === t.ugId));

  async function dialogoTimbrado(est, original, somenteVer) {
    const novo = !original || !original.id;
    const master = N.ehMaster();
    const t = TT.normalizar(JSON.parse(JSON.stringify(original || {})));
    t.id = original && original.id;
    const ugsLivres = (est.ugs || []).filter((g) => g.ativo !== false);
    if (!master && !t.ugId && ugsLivres[0]) { t.ugId = ugsLivres[0].id; t.ugNome = ugsLivres[0].nome; }
    const ro = !!somenteVer;

    const inpNome = h('input', { name: 'nome', required: true, maxlength: 120, value: t.nome || '', disabled: ro || null, placeholder: 'Ex.: Padrão da Prefeitura, ou Secretaria de Saúde' });
    const selUG = h('select', { name: 'ugId', disabled: ro || null }, master ? h('option', { value: '' }, '(geral – oferecido a todos)') : null,
      ugsLivres.map((g) => h('option', { value: g.id, selected: g.id === t.ugId || null }, g.sigla ? `${g.sigla} – ${g.nome}` : g.nome)));
    const chkPadrao = h('input', { type: 'checkbox', checked: t.padrao || null, disabled: (ro || !master) || null });
    const chkAtivo = h('input', { type: 'checkbox', checked: t.ativo !== false || null, disabled: ro || null });
    const taCab = h('textarea', { rows: 3, value: t.cabLinhas.join('\n'), disabled: ro || null, placeholder: 'SECRETARIA MUNICIPAL DE …\nSuperintendência de …' });
    const rngAlt = h('input', { type: 'range', min: 30, max: 100, step: 1, value: t.cabAlt, disabled: ro || null, 'aria-label': 'Altura da imagem do cabeçalho' });
    const inpRodNome = h('input', { maxlength: 200, value: t.rodNome || '', disabled: ro || null, placeholder: 'Ex.: Setor de Contabilidade' });
    const taRod = h('textarea', { rows: 2, value: t.rodLinhas.join('\n'), disabled: ro || null, placeholder: 'Rua …, nº — Bairro — Cidade/UF — CEP' });
    const rngOpac = h('input', { type: 'range', min: 5, max: 100, step: 5, value: Math.round(t.rodOpac * 100), disabled: ro || null, 'aria-label': 'Opacidade da imagem do rodapé' });
    const chkPag = h('input', { type: 'checkbox', checked: t.paginar || null, disabled: ro || null });
    const corA = h('input', { type: 'color', value: t.corA, disabled: ro || null, 'aria-label': 'Cor principal' });
    const corB = h('input', { type: 'color', value: t.corB, disabled: ro || null, 'aria-label': 'Cor secundária' });
    const miniCab = h('div', { class: 'timb-mini' }), miniRod = h('div', { class: 'timb-mini' });
    const $previa = h('div', { class: 'previa-doc' });
    let timer = null;

    function miniaturas() {
      miniCab.innerHTML = ''; miniRod.innerHTML = '';
      por(miniCab, t.cabImg ? h('img', { src: t.cabImg, alt: 'Imagem do cabeçalho' }) : h('span', { class: 'help' }, 'sem imagem'));
      por(miniRod, t.rodImg ? h('img', { src: t.rodImg, alt: 'Imagem do rodapé' }) : h('span', { class: 'help' }, 'sem imagem'));
    }
    function previa() {
      clearTimeout(timer);
      timer = setTimeout(() => { $previa.innerHTML = ''; por($previa, RG.comunicacao.prever(exemploDoc(), t, null)); }, 150);
    }
    function refletir() {
      taCab.value = t.cabLinhas.join('\n'); taRod.value = t.rodLinhas.join('\n'); inpRodNome.value = t.rodNome || '';
      rngAlt.value = t.cabAlt; rngOpac.value = Math.round(t.rodOpac * 100); chkPag.checked = !!t.paginar; corA.value = t.corA; corB.value = t.corB;
      if (!inpNome.value && t.nome) inpNome.value = t.nome;
      miniaturas(); previa();
    }
    const linhas = (v) => String(v).split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8);
    taCab.addEventListener('input', () => { t.cabLinhas = linhas(taCab.value); previa(); });
    taRod.addEventListener('input', () => { t.rodLinhas = linhas(taRod.value); previa(); });
    inpRodNome.addEventListener('input', () => { t.rodNome = inpRodNome.value; previa(); });
    rngAlt.addEventListener('input', () => { t.cabAlt = +rngAlt.value; previa(); });
    rngOpac.addEventListener('input', () => { t.rodOpac = +rngOpac.value / 100; previa(); });
    chkPag.addEventListener('change', () => { t.paginar = chkPag.checked; previa(); });
    corA.addEventListener('input', () => { t.corA = corA.value; previa(); });
    corB.addEventListener('input', () => { t.corB = corB.value; previa(); });
    selUG.addEventListener('change', () => { t.ugId = selUG.value; const g = ugsLivres.find((x) => x.id === t.ugId); t.ugNome = g ? g.nome : ''; if (t.ugId) { t.padrao = false; chkPadrao.checked = false; } });

    const arquivoImagem = (rotulo, aoEscolher, maxW) => {
      const inp = h('input', { type: 'file', accept: 'image/png,image/jpeg', disabled: ro || null, 'aria-label': rotulo });
      inp.addEventListener('change', async () => {
        const f = inp.files[0];
        if (!f) return;
        try { aoEscolher(await TT.prepararImagem(f, maxW)); miniaturas(); previa(); } catch (e) { RG.toast(e.message, 'erro'); }
        inp.value = '';
      });
      return inp;
    };

    const inpDocx = h('input', { type: 'file', accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', disabled: ro || null, 'aria-label': 'Importar de um arquivo do Word' });
    inpDocx.addEventListener('change', async () => {
      const f = inpDocx.files[0];
      if (!f) return;
      try {
        const { dados, avisos } = await TT.importarDocx(f);
        Object.assign(t, dados);
        if (!String(inpNome.value || '').trim()) { inpNome.value = f.name.replace(/\.docx$/i, '').slice(0, 120); }
        refletir();
        RG.toast(avisos.length ? `Importado, com avisos: ${avisos.join(' ')}` : 'Timbrado importado do arquivo. Confira a pré-visualização e ajuste o que precisar.');
      } catch (e) { RG.toast(e.message, 'erro'); }
      inpDocx.value = '';
    });

    const corpo = ro
      ? [h('p', { class: 'help' }, `${t.nome}${t.ugNome ? ' – ' + t.ugNome : ' (geral)'}. Você não pode editar este timbrado; use “Duplicar” para criar um a partir dele.`), $previa]
      : [
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Importar de um modelo do Word (.docx)'), inpDocx,
          h('span', { class: 'help' }, 'O arquivo é lido no seu navegador: o cabeçalho (imagem e linhas) e o rodapé (imagem, setor, página e endereço) preenchem o formulário abaixo. O texto do corpo do arquivo é ignorado. Você pode ajustar tudo depois.')),
        h('div', { class: 'grid' },
          campo('Nome do timbrado', inpNome, { wide: true, obrigatorio: true }),
          campo(master ? 'Vinculado à UG' : 'UG', selUG, { wide: true })),
        master ? h('label', { class: 'check' }, chkPadrao, h('span', {}, 'Padrão da Prefeitura (oferecido a quem não tem timbrado próprio; só vale para timbrados gerais)')) : null,
        h('label', { class: 'check' }, chkAtivo, h('span', {}, 'Ativo (aparece na escolha do timbrado)')),
        h('h3', { class: 'sub-titulo' }, 'Cabeçalho'),
        h('div', { class: 'grid' },
          campo('Imagem (brasão ou logotipo, PNG ou JPEG)', h('div', {}, arquivoImagem('Imagem do cabeçalho', (u) => { t.cabImg = u; }, 800), miniCab,
            h('button', { type: 'button', class: 'btn small', onclick: () => { t.cabImg = ''; miniaturas(); previa(); } }, 'Remover imagem')), { wide: true }),
          campo('Altura da imagem', rngAlt)),
        campo('Linhas de texto (a primeira em destaque e maiúsculas; uma por linha)', taCab, { full: true }),
        h('h3', { class: 'sub-titulo' }, 'Rodapé'),
        h('div', { class: 'grid' },
          campo('Imagem do rodapé (ocupa a largura da página; PNG ou JPEG)', h('div', {}, arquivoImagem('Imagem do rodapé', (u) => { t.rodImg = u; }, 1600), miniRod,
            h('button', { type: 'button', class: 'btn small', onclick: () => { t.rodImg = ''; miniaturas(); previa(); } }, 'Remover imagem')), { wide: true }),
          campo('Opacidade da imagem (%)', rngOpac)),
        h('div', { class: 'grid' }, campo('Setor (em destaque, antes da numeração)', inpRodNome, { wide: true }), h('label', { class: 'check' }, chkPag, h('span', {}, 'Mostrar “Página X de Y”'))),
        campo('Endereço e outras linhas (uma por linha)', taRod, { full: true }),
        h('div', { class: 'grid' }, campo('Cor principal', corA), campo('Cor secundária', corB)),
        h('h3', { class: 'sub-titulo' }, 'Pré-visualização'), $previa,
      ];

    const r = await UI.dialogo({
      titulo: ro ? `Timbrado – ${t.nome}` : novo ? 'Novo timbrado' : `Editar timbrado – ${t.nome}`, largo: true, classe: 'dialog-timbrado',
      corpo,
      aoAbrir: () => { miniaturas(); previa(); },
      botoes: ro ? [{ rotulo: 'Fechar', valor: null }] : [{ rotulo: 'Cancelar', valor: null }, { rotulo: novo ? 'Cadastrar timbrado' : 'Salvar alterações', valor: true, primario: true, enviar: true }],
      validar: async () => {
        const g = ugsLivres.find((x) => x.id === selUG.value);
        if (!master && !g) return 'Você precisa ser gerente de uma UG para cadastrar um timbrado.';
        Object.assign(t, { nome: inpNome.value, ugId: selUG.value, ugNome: g ? g.nome : '', padrao: !!chkPadrao.checked && !selUG.value, ativo: chkAtivo.checked });
        try { await TT.salvar(t, est.timbrados || []); } catch (e) { return e.message; }
        return null;
      },
    });
    if (r && !ro) RG.toast(novo ? 'Timbrado cadastrado.' : 'Timbrado atualizado.');
  }

  function renderTimbrados($app) {
    const est = { timbrados: null, ugs: null, erro: null };
    document.title = 'Timbrados – Fluxos';
    const master = N.ehMaster();
    async function alternar(t) {
      try { await TT.salvar(Object.assign({}, t, { ativo: t.ativo === false }), est.timbrados); RG.toast(t.ativo === false ? 'Timbrado ativado.' : 'Timbrado desativado: as comunicações antigas continuam exibindo-o.'); } catch (e) { RG.toast(e.message, 'erro'); }
    }
    function duplicar(t) {
      const meus = (est.ugs || []).filter((g) => g.ativo !== false);
      const ug = master ? { id: t.ugId, nome: t.ugNome } : meus[0];
      dialogoTimbrado(est, Object.assign({}, t, { id: undefined, nome: `${t.nome} (cópia)`, padrao: false, ugId: ug ? ug.id : '', ugNome: ug ? ug.nome || '' : '' }));
    }
    function desenhar() {
      const descricao = 'Papel timbrado das comunicações (CI, ofício e despacho). Há um padrão da Prefeitura e cada UG ou setor pode ter o seu; ao redigir, cada pessoa escolhe qual usar.';
      if (est.erro) { pagina($app, 'timbrados', 'Timbrados', descricao, null, h('div', { class: 'notice warn' }, est.erro, ' Se as regras do Firestore foram atualizadas, republique-as no console do Firebase.')); return; }
      if (!est.timbrados || !est.ugs) { pagina($app, 'timbrados', 'Timbrados', descricao, null, UI.carregando()); return; }
      const podeCriar = master || est.ugs.some((g) => g.ativo !== false);
      pagina($app, 'timbrados', 'Timbrados', descricao,
        podeCriar ? h('button', { type: 'button', class: 'btn primary', onclick: () => dialogoTimbrado(est, null) }, '+ Novo timbrado') : null,
        !podeCriar ? h('div', { class: 'notice info' }, 'Você pode usar os timbrados abaixo nas suas comunicações. Para cadastrar o timbrado da sua UG, é preciso ser gerente de uma UG.') : null,
        est.timbrados.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
          h('thead', {}, h('tr', {}, ['Timbrado', 'Vinculado a', 'Situação', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, est.timbrados.map((t) => h('tr', {},
            h('td', {}, h('strong', {}, t.nome), t.padrao ? h('span', { class: 'selo sit-ok', style: 'margin-left:8px' }, '★ Padrão') : null,
              h('div', { class: 'help' }, cat(t.cabLinhas[0] || '', t.rodNome || ''))),
            h('td', {}, t.ugNome || 'Geral (todos)'),
            h('td', {}, t.ativo !== false ? h('span', { class: 'selo sit-ok' }, 'Ativo') : h('span', { class: 'selo' }, 'Inativo')),
            h('td', { class: 'act' },
              podeEditarTimbrado(est, t) ? h('button', { type: 'button', class: 'btn small', onclick: () => dialogoTimbrado(est, t) }, 'Editar') : h('button', { type: 'button', class: 'btn small', onclick: () => dialogoTimbrado(est, t, true) }, 'Ver'),
              podeCriar ? h('button', { type: 'button', class: 'btn small', onclick: () => duplicar(t) }, 'Duplicar') : null,
              podeEditarTimbrado(est, t) ? h('button', { type: 'button', class: 'btn small', onclick: () => alternar(t) }, t.ativo !== false ? 'Desativar' : 'Ativar') : null))))))
          : h('div', { class: 'empty-state' }, 'Nenhum timbrado cadastrado.',
            h('div', { class: 'help' }, master ? 'Clique em “+ Novo timbrado” e importe o arquivo do Word com o papel timbrado da Prefeitura; marque-o como padrão.' : 'Peça ao contador que cadastre o timbrado padrão da Prefeitura, ou cadastre o da sua UG.')));
    }
    desenhar();
    const falha = (m) => { est.erro = m; desenhar(); };
    const paradas = [
      TT.assinar((l) => { est.timbrados = l; desenhar(); }, falha),
      N.assinarUGs((l) => { est.ugs = l; desenhar(); }, falha),
    ];
    return () => paradas.forEach((p) => p());
  }

  // ---------- Modelos de carimbo (só o contador cadastra; todos usam no visualizador) ----------

  const A = RG.assinaturas;
  const EXEMPLO_CARIMBO = { data: '17/12/2026', hora: '10:30', nome: 'Nome de quem carimba', cargo: 'Cargo', setor: 'Setor', processo: 'Processo 15/2026', entidade: 'UG', documento: 'balancete.pdf' };

  function previaCarimbo(m, escala) {
    const t = A.tamCarimbo(m);
    const s = escala || 1.4;
    const marca = {
      tipo: 'carimbo', pos: { p: 0, x: 0, y: 0, w: t.w, h: t.h }, titulo: A.resolver(m.titulo, EXEMPLO_CARIMBO),
      linhas: (m.linhas || []).map((l) => A.resolver(l, EXEMPLO_CARIMBO)).filter(Boolean), cor: m.cor, borda: m.borda !== false, qr: !!m.qr, nome: '',
    };
    return h('div', { class: 'previa-carimbo', style: `width:${t.w * s}px;height:${t.h * s}px` }, RG.visualizador.elMarca(marca, s));
  }

  async function dialogoCarimbo(original) {
    const novo = !original;
    const m = Object.assign({ nome: '', titulo: '', linhas: [], cor: '#1F3864', borda: true, qr: false, largura: 160, altura: 56, ativo: true }, original || {});
    const nome = h('input', { name: 'nome', required: true, maxlength: 80, value: m.nome, placeholder: 'Ex.: Recebido' });
    const titulo = h('input', { name: 'titulo', required: true, maxlength: 60, value: m.titulo, placeholder: 'Ex.: RECEBIDO' });
    const linhas = h('textarea', { name: 'linhas', rows: 4, maxlength: 1000, placeholder: 'Uma linha por linha do carimbo. Ex.:\nEm {data} às {hora}\n{nome}\n{cargo}' });
    linhas.value = (m.linhas || []).join('\n');
    const cor = h('input', { type: 'color', name: 'cor', value: /^#[0-9a-fA-F]{6}$/.test(m.cor) ? m.cor : '#1F3864' });
    const largura = h('input', { type: 'number', name: 'largura', min: 60, max: 400, value: m.largura });
    const altura = h('input', { type: 'number', name: 'altura', min: 30, max: 200, value: m.altura });
    const borda = h('input', { type: 'checkbox', checked: m.borda !== false || null });
    const qr = h('input', { type: 'checkbox', checked: !!m.qr || null });
    const ativo = h('input', { type: 'checkbox', checked: m.ativo !== false || null });
    const $previa = h('div', { class: 'previa-carimbo-caixa' });
    const atual = () => ({
      titulo: titulo.value, linhas: linhas.value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8), cor: cor.value,
      borda: borda.checked, qr: qr.checked, largura: +largura.value || 160, altura: +altura.value || 56,
    });
    const redesenhar = () => { $previa.innerHTML = ''; por($previa, previaCarimbo(atual())); };
    [titulo, linhas, cor, largura, altura, borda, qr].forEach((el) => { el.addEventListener('input', redesenhar); el.addEventListener('change', redesenhar); });
    const r = await UI.dialogo({
      titulo: novo ? 'Novo modelo de carimbo' : `Editar carimbo – ${m.nome}`, largo: true,
      corpo: [
        h('div', { class: 'grid' }, campo('Nome do modelo', nome, { wide: true, obrigatorio: true }), campo('Título (em destaque)', titulo, { wide: true, obrigatorio: true })),
        campo('Linhas (até 8)', linhas, { full: true, ajuda: 'Variáveis: ' + A.VARIAVEIS.map(([k, v]) => `${k} (${v})`).join(', ') + '. São preenchidas na hora de carimbar.' }),
        h('div', { class: 'grid' }, campo('Cor', cor), campo('Largura (pt)', largura), campo('Altura (pt)', altura)),
        h('div', { class: 'grid' },
          h('label', { class: 'check' }, borda, h('span', {}, 'Borda dupla')),
          h('label', { class: 'check' }, qr, h('span', {}, 'QR code de conferência')),
          h('label', { class: 'check' }, ativo, h('span', {}, 'Modelo ativo (aparece no visualizador)'))),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Prévia (com dados de exemplo)'), $previa),
      ],
      aoAbrir: redesenhar,
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: novo ? 'Cadastrar modelo' : 'Salvar alterações', valor: true, primario: true, enviar: true }],
      validar: async () => {
        try { await F.salvarModeloCarimbo(Object.assign({ id: original && original.id, nome: nome.value, ativo: ativo.checked }, atual())); } catch (e) { return e.message; }
        return null;
      },
    });
    if (r) RG.toast(novo ? 'Modelo de carimbo cadastrado.' : 'Modelo de carimbo atualizado.');
  }

  /** Cargo de uma pessoa para o carimbo padrão: o de ordenador da UG ou o do setor. */
  function cargoDaPessoa(uid, setores, ugs) {
    const g = (ugs || []).find((x) => x.ordenadorUid === uid && x.ordenadorCargo);
    if (g) return g.ordenadorCargo;
    const p = F.montarDiretorio(setores || [], ugs || []).get(uid);
    return (p && p.cargo) || '';
  }

  /**
   * Página Carimbos: o carimbo de assinatura da pessoa (todos os perfis, como o carimbo de almofada que ela usa no
   * papel) e, para o contador, os carimbos de assinatura de todas as pessoas e os modelos de carimbo (RECEBIDO,
   * CONFERIDO, VISTO…).
   */
  function renderCarimbos($app) {
    const u = N.usuario();
    const master = N.ehMaster();
    const est = { modelos: master ? null : [], erro: null, meu: undefined, meuErro: null, todos: master ? null : {}, usuarios: master ? null : [], setores: null, ugs: null };
    document.title = 'Carimbos – Fluxos';
    const descricao = master
      ? 'O carimbo de assinatura de cada pessoa (como o de almofada usado no papel) e os modelos de carimbo aplicados nos documentos pelo visualizador dos Fluxos (RECEBIDO, CONFERIDO, VISTO…).'
      : 'Monte aqui o seu carimbo de assinatura, como o de almofada que você usa no papel. Ele aparece nos documentos que você assinar nos Fluxos.';
    async function instalar() {
      try {
        const n = await F.instalarModelosCarimbo();
        RG.toast(n ? `${n} modelo(s) instalado(s).` : 'Os modelos padrão já estavam instalados.');
      } catch (e) { RG.toast(e.message, 'erro'); }
    }
    async function alternar(m) {
      try { await F.salvarModeloCarimbo(Object.assign({}, m, { ativo: m.ativo === false })); RG.toast(m.ativo === false ? 'Modelo ativado.' : 'Modelo desativado: os carimbos já aplicados continuam nos documentos.'); } catch (e) { RG.toast(e.message, 'erro'); }
    }
    async function editarDe(pessoa, atual) {
      const c = await RG.carimboPessoal.editar({ uid: pessoa.uid, nome: pessoa.nome, cargo: cargoDaPessoa(pessoa.uid, est.setores, est.ugs), atual });
      if (c) RG.toast(pessoa.uid === u.uid ? 'Carimbo salvo. Ele aparece nas próximas assinaturas; as já feitas não mudam.' : `Carimbo de ${pessoa.nome} salvo.`);
    }

    function secaoMeu() {
      if (est.meu === undefined && !est.meuErro) return h('section', { class: 'card' }, h('h2', { class: 'card-title' }, 'Meu carimbo de assinatura'), UI.carregando());
      const meu = est.meu || null;
      const c = meu || A.carimboPadrao(u.nome, cargoDaPessoa(u.uid, est.setores, est.ugs));
      return h('section', { class: 'card carimbo-meu' },
        h('h2', { class: 'card-title' }, 'Meu carimbo de assinatura'),
        h('p', { class: 'card-desc' }, meu
          ? 'É este o carimbo que aparece nos documentos que você assina nos Fluxos, com a data e a hora e o código de conferência.'
          : 'Você ainda não montou o seu carimbo. Enquanto isso, as suas assinaturas levam o carimbo abaixo (nome e cargo). Monte-o como o de almofada que você usa no papel: nome, cargo, registro profissional, matrícula…'),
        est.meuErro ? h('div', { class: 'notice warn' }, est.meuErro, ' Se as regras do Firestore foram atualizadas, peça ao contador que as republique no console do Firebase.') : null,
        h('div', { class: 'previa-carimbo-caixa' }, RG.carimboPessoal.previa(c, 2)),
        h('div', { class: 'pag-acoes' }, h('button', { type: 'button', class: 'btn primary', onclick: () => editarDe(u, meu) }, meu ? 'Editar meu carimbo' : 'Montar meu carimbo')),
        h('p', { class: 'help' }, 'Tem certificado digital (A1, A3 ou em nuvem)? ', h('a', { href: '#/certificado', class: 'link-certificado' }, 'Testar meu certificado digital (ICP-Brasil)'),
          ': confere, com o Assinador SERPRO, se ele assina documentos neste computador.'));
    }

    const ORDEM_PERFIL = { ordenador: 0, master: 1, gerente: 2, servidor: 3 };
    function secaoPessoas() {
      if (!master) return null;
      const cab = [h('h2', { class: 'card-title' }, 'Carimbos de assinatura das pessoas'),
        h('p', { class: 'card-desc' }, 'Monte o carimbo de quem ainda não montou o seu (por exemplo, os ordenadores de despesa). Cada pessoa também pode alterar o próprio carimbo nesta página.')];
      if (!est.usuarios || !est.todos) return h('section', { class: 'card' }, cab, UI.carregando());
      const lista = est.usuarios.filter((p) => p.ativo !== false)
        .sort((a, b) => (ORDEM_PERFIL[a.perfil] ?? 9) - (ORDEM_PERFIL[b.perfil] ?? 9) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
      return h('section', { class: 'card' }, cab,
        h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel tab-carimbos' },
          h('thead', {}, h('tr', {}, ['Pessoa', 'Carimbo de assinatura', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, lista.map((p) => {
            const c = est.todos[p.uid] || null;
            return h('tr', { 'data-uid': p.uid },
              h('td', {}, h('strong', {}, p.nome), h('div', { class: 'help' }, N.PERFIS[p.perfil] || p.perfil)),
              h('td', {}, c ? RG.carimboPessoal.previa(c, 1) : h('span', { class: 'help' }, 'Não montado: assina com o nome e o cargo.'),
                c && c.atualizadoPorNome && c.atualizadoPorNome !== p.nome ? h('div', { class: 'help' }, `Montado por ${c.atualizadoPorNome}`) : null),
              h('td', { class: 'act' }, h('button', { type: 'button', class: 'btn small', onclick: () => editarDe(p, c) }, c ? 'Editar' : 'Montar')));
          })))));
    }

    function secaoModelos() {
      if (!master) return null;
      const cab = h('div', { class: 'pag-cab' },
        h('div', {}, h('h2', { class: 'card-title' }, 'Modelos de carimbo'),
          h('p', { class: 'card-desc' }, 'Carimbos aplicados nos documentos em PDF pelo visualizador (RECEBIDO, CONFERIDO, VISTO…). Cada carimbo fica registrado num trâmite selado e pode ser conferido pelo código.')),
        h('div', { class: 'pag-acoes' },
          est.modelos && A.MODELOS_PADRAO.some((x) => !est.modelos.some((m) => m.id === x.id)) ? h('button', { type: 'button', class: 'btn', onclick: instalar }, 'Instalar modelos padrão') : null,
          h('button', { type: 'button', class: 'btn primary', onclick: () => dialogoCarimbo(null) }, '+ Novo modelo')));
      if (!est.modelos) return h('section', { class: 'card' }, cab, UI.carregando());
      return h('section', { class: 'card' }, cab,
        est.modelos.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
          h('thead', {}, h('tr', {}, ['Modelo', 'Prévia', 'Situação', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, est.modelos.map((m) => h('tr', {},
            h('td', {}, h('strong', {}, m.nome), h('div', { class: 'help' }, (m.linhas || []).join(' · '))),
            h('td', {}, previaCarimbo(m, 1)),
            h('td', {}, m.ativo !== false ? h('span', { class: 'selo sit-ok' }, 'Ativo') : h('span', { class: 'selo' }, 'Inativo')),
            h('td', { class: 'act' },
              h('button', { type: 'button', class: 'btn small', onclick: () => dialogoCarimbo(m) }, 'Editar'),
              h('button', { type: 'button', class: 'btn small', onclick: () => alternar(m) }, m.ativo !== false ? 'Desativar' : 'Ativar')))))))
          : h('div', { class: 'empty-state' }, 'Nenhum modelo de carimbo cadastrado.', h('div', { class: 'help' }, 'Use “Instalar modelos padrão” (RECEBIDO, CONFERIDO, CONFERE COM O ORIGINAL e VISTO) ou crie um modelo novo.')));
    }

    function desenhar() {
      if (est.erro) { pagina($app, 'carimbos', 'Carimbos', descricao, null, h('div', { class: 'notice warn' }, est.erro, ' Se as regras do Firestore foram atualizadas, republique-as no console do Firebase.')); return; }
      pagina($app, 'carimbos', 'Carimbos', descricao, null, secaoMeu(), secaoPessoas(), secaoModelos());
    }
    desenhar();
    const falha = (m) => { est.erro = m; desenhar(); };
    const paradas = [
      F.assinarCarimboPessoal(u.uid, (c) => { est.meu = c; est.meuErro = null; desenhar(); }, (m) => { est.meu = null; est.meuErro = m; desenhar(); }),
      F.assinarSetores((l) => { est.setores = l; desenhar(); }, () => { est.setores = []; desenhar(); }),
      N.assinarTodasUGs((l) => { est.ugs = l; desenhar(); }, () => { est.ugs = []; desenhar(); }),
    ];
    if (master) {
      paradas.push(
        F.assinarModelosCarimbo((l) => { est.modelos = l; desenhar(); }, falha),
        F.assinarCarimbosPessoais((m) => { est.todos = m; desenhar(); }, (m) => { est.todos = {}; est.meuErro = m; desenhar(); }),
        N.assinarUsuarios((l) => { est.usuarios = l; desenhar(); }, falha));
    }
    return () => paradas.forEach((p) => p());
  }

  RG.fluxosAdmin = { renderSetores, renderAssuntos, renderTimbrados, renderCarimbos };
})(window.RG = window.RG || {});
