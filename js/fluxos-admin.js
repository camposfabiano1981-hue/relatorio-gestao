/*
 * Modo online (perfil master): cadastro dos setores (com membros e cargos) e dos assuntos (modelos de processo,
 * com roteiro sugerido e campos) usados pelo módulo Fluxos.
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
      por(selPessoa, h('option', { value: '' }, '(escolha uma pessoa)'), pessoasLivres().map((u) => h('option', { value: u.uid }, `${u.nome} (${u.perfil === 'master' ? 'contador' : 'gerente'}) – ${u.email}`)));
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
    const est = { setores: null, usuarios: null, erro: null };
    document.title = 'Setores – Fluxos';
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
            h('td', { class: 'act' }, h('button', { type: 'button', class: 'btn small', onclick: () => dialogoSetor(est, s) }, 'Editar')))))))
          : h('div', { class: 'empty-state' }, 'Nenhum setor cadastrado. Comece pelo Setor de Contabilidade e pelo GAF de cada unidade.'));
    }
    desenhar();
    const falha = (m) => { est.erro = m; desenhar(); };
    const paradas = [
      F.assinarSetores((l) => { est.setores = l; desenhar(); }, falha),
      N.assinarUsuarios((l) => { est.usuarios = l; desenhar(); }, falha),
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
    const $setoresAb = h('div', { class: 'lista-checks' }, est.setores.filter((s) => s.ativo !== false).map((s) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: s.id, checked: a.aberturaSetores.includes(s.id) || null, onchange: (e) => { a.aberturaSetores = e.target.checked ? a.aberturaSetores.concat(s.id) : a.aberturaSetores.filter((x) => x !== s.id); } }), s.nome)));

    // Prazo para a elaboração e envio (etapa do autor)
    const selPrazoAb = h('select', { 'aria-label': 'Prazo de elaboração' }, Object.entries(M.TIPOS_PRAZO).map(([k, v]) => h('option', { value: k, selected: k === a.prazoAbertura.tipo || null }, v)));
    const numPrazoAb = h('input', { type: 'number', min: 0, max: 31, value: a.prazoAbertura.valor || 0, 'aria-label': 'Valor do prazo' });
    selPrazoAb.addEventListener('change', () => { a.prazoAbertura.tipo = selPrazoAb.value; });
    numPrazoAb.addEventListener('input', () => { a.prazoAbertura.valor = +numPrazoAb.value || 0; });

    const $roteiro = h('div', { class: 'roteiro-ed' });
    const $campos = h('div', { class: 'campos-ed' });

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
        campo('Como o conteúdo é preenchido', layout, { full: true, ajuda: '“Retenções do mês – EFD-Reinf” traz a CI e exige o relatório do SCPI em anexo; “Processo geral” traz texto livre e os campos abaixo.' }),
        h('div', { class: 'grid' },
          h('label', { class: 'check' }, ativo, h('span', {}, 'Assunto ativo (pode ser aberto)')),
          h('label', { class: 'check' }, exige, h('span', {}, 'Exigir pelo menos um anexo para enviar')),
          h('label', { class: 'check' }, pula, h('span', {}, 'Permitir pular etapas do roteiro'))),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Prazo para elaborar e enviar (primeira etapa, do autor)'), h('div', { class: 'passo-linha' }, selPrazoAb, numPrazoAb)),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Quem pode abrir este assunto'), $setoresAb,
          h('span', { class: 'help' }, 'Deixe todos desmarcados para que qualquer usuário possa abrir. Marcando setores, o assunto só é oferecido a quem pertence a eles.')),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Roteiro (apenas sugere destinatário e prazo; quem encaminha escolhe livremente)'), $roteiro,
          h('button', { type: 'button', class: 'btn', onclick: () => { if (a.roteiro.length >= 20) return; a.roteiro.push(M.ROTEIRO_VAZIO()); desenharRoteiro(); } }, '+ Adicionar etapa')),
        h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Campos adicionais (processo geral)'), $campos,
          h('button', { type: 'button', class: 'btn', onclick: () => { if (a.campos.length >= 30) return; a.campos.push({ id: 'c' + (Date.now().toString(36) + a.campos.length), rotulo: '', tipo: 'texto', obrigatorio: false, opcoes: [] }); desenharCampos(); } }, '+ Adicionar campo')),
      ],
      aoAbrir: () => { desenharRoteiro(); desenharCampos(); },
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: novo ? 'Cadastrar assunto' : 'Salvar alterações', valor: true, primario: true, enviar: true }],
      validar: async (d) => {
        for (let i = 0; i < a.roteiro.length; i++) {
          const p = a.roteiro[i];
          if (!String(p.descricao).trim()) return `Descreva a etapa ${i + 1} do roteiro.`;
          if (['usuario', 'setor'].includes(p.destino.tipo) && !p.destino.id) return `Escolha ${p.destino.tipo === 'setor' ? 'o setor' : 'a pessoa'} da etapa ${i + 1}.`;
          if (p.arquivar && i < a.roteiro.length - 1) return `A etapa ${i + 1} finaliza o processo, mas há etapas depois dela.`;
        }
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
    function desenhar() {
      if (est.erro) { pagina($app, 'assuntos', 'Assuntos', '', null, h('div', { class: 'notice warn' }, est.erro)); return; }
      if (!est.assuntos || !est.setores || !est.usuarios) { pagina($app, 'assuntos', 'Assuntos', 'Modelos de processo dos Fluxos.', null, UI.carregando()); return; }
      const temReinf = est.assuntos.some((a) => a.layout === 'retencoes_reinf');
      const ordem = est.assuntos.slice().sort((a, b) => cat(a.tipo, a.nome).localeCompare(cat(b.tipo, b.nome)));
      pagina($app, 'assuntos', 'Assuntos', 'Cada assunto é um modelo de processo: define o conteúdo, os campos e um roteiro que apenas sugere destinatários e prazos.',
        [!temReinf ? h('button', { type: 'button', class: 'btn', onclick: instalar }, 'Instalar modelo: Retenções EFD-Reinf') : null,
          h('button', { type: 'button', class: 'btn primary', onclick: () => dialogoAssunto(est, null) }, '+ Novo assunto')],
        ordem.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'tab-painel' },
          h('thead', {}, h('tr', {}, ['Assunto', 'Tipo', 'Conteúdo', 'Etapas', 'Situação', ''].map((t) => h('th', {}, t)))),
          h('tbody', {}, ordem.map((a) => h('tr', {},
            h('td', {}, h('strong', {}, a.nome), a.descricao ? h('div', { class: 'help' }, a.descricao) : null),
            h('td', {}, a.tipo || '—'),
            h('td', {}, (M.LAYOUTS[a.layout] || {}).nome || a.layout),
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

  RG.fluxosAdmin = { renderSetores, renderAssuntos };
})(window.RG = window.RG || {});
