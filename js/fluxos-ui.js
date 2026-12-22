/*
 * Componentes comuns às telas do módulo Fluxos: seletor de destinatários (pessoas e setores), menu suspenso,
 * selos de situação, prazos e mensagens.
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const U = RG.util;
  const UI = RG.ui;
  const F = RG.fluxos;
  const Sel = RG.selo;

  const EXTENSOES = '.pdf,.xlsx,.xls,.csv,.txt,.xml,.png,.jpg,.jpeg,.docx';

  /** Acrescenta filhos ao elemento: achata listas e ignora null/false (o append() nativo escreveria “null” e “[object …]”). */
  const por = (el, ...filhos) => { el.append(...filhos.flat(Infinity).filter((x) => x != null && x !== false)); return el; };
  const cat = (...a) => a.filter(Boolean).join(' · ');
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const mono = (hash, completo) => h('code', { class: 'selo-hash', title: hash }, completo ? hash : Sel.codigo(hash));
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  const seloSituacao = (f) => { const s = F.situacao(f); return h('span', { class: 'selo fx-' + s.id }, s.rotulo); };

  /** Texto do prazo, com destaque quando está vencido ou a vencer. */
  function textoPrazo(f) {
    const p = F.prazoVigente(f);
    if (!p) return h('span', { class: 'help' }, '—');
    const dias = UI.diasAte(p);
    const txt = U.dateBR(p);
    if (f.status !== 'rascunho' && f.status !== 'arquivado' && dias != null && dias < 0) return h('span', { class: 'n-erro', title: 'Prazo vencido' }, txt, ' · vencido');
    if (f.status !== 'arquivado' && dias != null && dias >= 0 && dias <= 2) return h('span', { class: 'n-alerta' }, txt, dias === 0 ? ' · hoje' : ` · ${dias} d`);
    return h('span', {}, txt);
  }

  const vencido = (f) => { const p = F.prazoVigente(f); return !!p && f.status === 'tramitando' && UI.diasAte(p) < 0; };

  function erroPagina($app, msg) {
    $app.innerHTML = '';
    por($app, RG.acesso.topo('fluxos'), h('main', { class: 'pagina' }, h('div', { class: 'notice warn' }, msg), h('a', { class: 'btn', href: '#/fluxos' }, 'Voltar às caixas')));
  }

  // ---------- Menu suspenso ----------

  /** Botão que abre uma lista de ações. itens = [{ rotulo, acao, desabilitado, perigo }] ou null (separador). */
  function menuSuspenso(rotulo, itens, o) {
    o = o || {};
    const lista = h('ul', { class: 'menu-susp-lista', role: 'menu', hidden: true });
    const botao = h('button', { type: 'button', class: 'btn' + (o.primario ? ' primary' : ''), 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: o.titulo || null }, rotulo, ' ▾');
    const fechar = () => { lista.hidden = true; botao.setAttribute('aria-expanded', 'false'); document.removeEventListener('click', fora, true); };
    function fora(e) { if (!caixa.contains(e.target)) fechar(); }
    botao.addEventListener('click', () => {
      if (!lista.hidden) { fechar(); return; }
      lista.hidden = false; botao.setAttribute('aria-expanded', 'true');
      setTimeout(() => document.addEventListener('click', fora, true), 0);
    });
    itens.forEach((it) => {
      if (!it) { por(lista, h('li', { class: 'sep', role: 'separator' })); return; }
      por(lista, h('li', { role: 'none' }, h('button', {
        type: 'button', role: 'menuitem', class: it.perigo ? 'perigo' : null, disabled: it.desabilitado || null, title: it.dica || null,
        onclick: () => { fechar(); it.acao(); },
      }, it.rotulo)));
    });
    const caixa = h('div', { class: 'menu-susp' }, botao, lista);
    return caixa;
  }

  // ---------- Seletor de destinatários ----------

  /**
   * Campo para escolher pessoas e setores: digite para buscar, clique no resultado para adicionar.
   * opcoes = [{ tipo, id, nome, detalhe }]; inicial = destinos já escolhidos. Devolve { el, valor(), definir(l) }.
   */
  function seletorDestinos(opcoes, inicial, o) {
    o = o || {};
    let sel = [];
    const chave = (d) => `${d.tipo}:${d.id}`;
    const $chips = h('div', { class: 'chips-dest' });
    const $busca = h('input', { type: 'search', class: 'sel-busca', placeholder: o.dica || 'Digite o nome de uma pessoa ou de um setor…', autocomplete: 'off', 'aria-label': o.rotulo || 'Destinatários' });
    const $lista = h('ul', { class: 'sug-lista', role: 'listbox', hidden: true });
    const $raiz = h('div', { class: 'sel-destinos' }, $chips, h('div', { class: 'sel-campo' }, $busca, $lista));
    const aoMudar = [];

    function nomeDe(d) { const x = opcoes.find((p) => chave(p) === chave(d)); return x ? x.nome : d.nome; }

    function desenharChips() {
      $chips.innerHTML = '';
      sel.forEach((d) => por($chips, h('span', { class: 'chip-dest ' + (d.tipo === 'setor' ? 'setor' : 'pessoa'), title: d.tipo === 'setor' ? 'Setor' : 'Pessoa' },
        h('span', { class: 'chip-ico', 'aria-hidden': 'true' }, d.tipo === 'setor' ? '▦' : '●'), nomeDe(d),
        h('button', { type: 'button', class: 'chip-x', 'aria-label': `Remover ${nomeDe(d)}`, onclick: () => { sel = sel.filter((x) => chave(x) !== chave(d)); desenharChips(); avisar(); } }, '×'))));
      if (!sel.length) por($chips, h('span', { class: 'help' }, o.vazio || 'Nenhum escolhido.'));
    }

    const avisar = () => aoMudar.forEach((fn) => fn(sel.slice()));

    function adicionar(d) {
      if (o.max && sel.length >= o.max) { RG.toast(`Escolha no máximo ${o.max}.`, 'erro'); return; }
      if (!sel.some((x) => chave(x) === chave(d))) sel.push({ tipo: d.tipo, id: d.id, nome: d.nome });
      $busca.value = ''; fecharLista(); desenharChips(); avisar();
    }

    let achados = [], ativo = -1;
    function fecharLista() { $lista.hidden = true; ativo = -1; }
    function abrirLista() {
      const q = semAcento($busca.value.trim());
      achados = opcoes.filter((p) => !sel.some((x) => chave(x) === chave(p)) && (!q || semAcento(`${p.nome} ${p.detalhe || ''}`).includes(q))).slice(0, 12);
      $lista.innerHTML = '';
      achados.forEach((p, i) => por($lista, h('li', { role: 'option', class: 'sug-item' + (i === ativo ? ' ativo' : ''), onmousedown: (e) => { e.preventDefault(); adicionar(p); } },
        h('span', { class: 'chip-ico', 'aria-hidden': 'true' }, p.tipo === 'setor' ? '▦' : '●'), h('strong', {}, p.nome),
        p.detalhe ? h('span', { class: 'help' }, ' ' + p.detalhe) : null)));
      if (!achados.length) por($lista, h('li', { class: 'sug-vazio' }, 'Nenhuma pessoa ou setor encontrado.'));
      $lista.hidden = false;
    }

    $busca.addEventListener('input', abrirLista);
    $busca.addEventListener('focus', abrirLista);
    $busca.addEventListener('blur', () => setTimeout(fecharLista, 120));
    $busca.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (achados.length) adicionar(achados[Math.max(0, ativo)]); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); ativo = Math.min(achados.length - 1, ativo + 1); abrirLista(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); ativo = Math.max(0, ativo - 1); abrirLista(); }
      else if (e.key === 'Escape') { fecharLista(); }
    });

    function definir(l) { sel = (l || []).map((d) => ({ tipo: d.tipo, id: d.id, nome: d.nome })); desenharChips(); avisar(); }
    sel = (inicial || []).map((d) => ({ tipo: d.tipo, id: d.id, nome: d.nome }));
    desenharChips();
    return { el: $raiz, valor: () => sel.slice(), definir, aoMudar: (fn) => aoMudar.push(fn) };
  }

  // ---------- Lista suspensa com a opção de escrever ----------

  /**
   * Lista suspensa de sugestões que também aceita outro texto: a última opção, "Outro (escrever)…", mostra o campo de
   * texto (com o que estava escolhido, para ajustar). O valor é sempre um texto e fica no campo, que leva o name do
   * formulário mesmo quando está escondido. Um valor que não está na lista abre como "Outro", com o texto à vista.
   * o = { rotulo, valor, opcoes: [{ valor, rotulo, grupo, dados }], name, max, dica, vazio (1ª opção), classe,
   *   aoMudar(texto, opcao | null) }. Devolve { el, valor(), definir(texto) }.
   */
  function listaOuTexto(o) {
    const OUTRO = 'outro';
    const opcoes = o.opcoes.filter((x) => String(x.valor || '').trim());
    const inp = h('input', { type: 'text', name: o.name || null, value: o.valor || '', maxlength: o.max || 200, placeholder: o.dica || null, 'aria-label': `${o.rotulo} (escrever)` });
    const sel = h('select', { 'aria-label': o.rotulo }, h('option', { value: '' }, o.vazio || 'Escolha…'));
    const grupos = new Map();
    opcoes.forEach((x, i) => {
      const op = h('option', { value: String(i) }, x.rotulo || x.valor);
      if (!x.grupo) { sel.append(op); return; }
      if (!grupos.has(x.grupo)) { const g = h('optgroup', { label: x.grupo }); grupos.set(x.grupo, g); sel.append(g); }
      grupos.get(x.grupo).append(op);
    });
    sel.append(h('option', { value: OUTRO }, 'Outro (escrever)…'));
    const mostrar = (escrever) => { inp.hidden = !escrever; };
    function definir(texto) {
      inp.value = texto || '';
      const t = inp.value.trim();
      const i = opcoes.findIndex((x) => x.valor === t);
      sel.value = !t ? '' : i >= 0 ? String(i) : OUTRO;
      mostrar(sel.value === OUTRO);
    }
    definir(o.valor);
    sel.addEventListener('change', () => {
      const escrever = sel.value === OUTRO;
      const op = escrever || sel.value === '' ? null : opcoes[Number(sel.value)];
      if (!escrever) inp.value = op ? op.valor : '';
      mostrar(escrever);
      if (escrever) { inp.focus(); inp.select(); }
      if (o.aoMudar) o.aoMudar(inp.value, op);
    });
    inp.addEventListener('input', () => { if (o.aoMudar) o.aoMudar(inp.value, null); });
    const el = h('div', { class: 'field lista-texto ' + (o.classe || 'cel'), role: 'group', 'aria-label': o.rotulo }, h('span', { class: 'lbl' }, o.rotulo), sel, inp);
    return { el, valor: () => inp.value, definir };
  }

  /**
   * Exclusão definitiva pelo contador: lista os processos, pede a senha e exclui um de cada vez, com o progresso no
   * próprio diálogo (que só fecha quando termina). o = { titulo, aviso, ok }. Devolve o número de excluídos (0 se
   * cancelado). Repetir depois de uma falha continua de onde parou.
   */
  async function dialogoExcluir(lista, o) {
    o = o || {};
    const MAX = 12;
    const $prog = h('p', { class: 'help excl-progresso', role: 'status' });
    let excluidos = 0;
    const r = await UI.dialogo({
      titulo: o.titulo || (lista.length === 1 ? 'Excluir o processo' : `Excluir ${lista.length} processos`),
      largo: true,
      corpo: [
        h('div', { class: 'notice warn' }, h('strong', {}, 'Exclusão definitiva. '),
          'O processo, os trâmites selados, os anexos e os registros de recebimento são apagados para todos os participantes, e não há como desfazer. Fica apenas o registro no log de auditoria.'),
        o.aviso ? h('p', {}, o.aviso) : null,
        h('ul', { class: 'excl-lista' }, lista.slice(0, MAX).map((f) => h('li', {},
          h('strong', {}, F.rotuloNumero(f) || 'Rascunho'), ' – ', f.titulo || '', h('span', { class: 'help' }, ' · ', F.situacao(f).rotulo)))),
        lista.length > MAX ? h('p', { class: 'help' }, `… e mais ${lista.length - MAX}.`) : null,
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Sua senha (confirmação)'),
          h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' })),
        $prog,
      ],
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: o.ok || 'Excluir definitivamente', valor: 'ok', perigo: true, enviar: true }],
      validar: async (d) => {
        try { await RG.nuvem.confirmarSenha(d.senha); } catch (e) { return e.message; }
        const res = await F.excluirProcessos(lista, (i, n) => { $prog.textContent = i < n ? `Excluindo ${i + 1} de ${n}…` : 'Exclusão concluída.'; });
        excluidos = res.excluidos;
        if (res.falhas.length) return `${res.falhas.length} de ${lista.length} processo(s) não foram excluídos: ${res.falhas[0].msg}`;
        return null;
      },
    });
    return r ? lista.length : excluidos;
  }

  RG.fluxosUI = { EXTENSOES, por, cat, kb, mono, semAcento, seloSituacao, textoPrazo, vencido, erroPagina, menuSuspenso, seletorDestinos, listaOuTexto, dialogoExcluir };
})(window.RG = window.RG || {});
