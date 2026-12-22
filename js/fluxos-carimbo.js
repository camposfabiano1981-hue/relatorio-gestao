/*
 * Carimbo de assinatura de cada pessoa (modo online), montado como o carimbo de almofada que ela usa para assinar no
 * papel: uma informação por linha (nome, cargo, registro profissional, matrícula…), com letra, alinhamento, borda e
 * cor da tinta. Na assinatura, o carimbo vai para o documento com a data e a hora e o código de conferência.
 *
 * RG.carimboPessoal.editar({ uid, nome, cargo, atual }) → abre o editor com a prévia; devolve o carimbo salvo ou null.
 *   Com mao: true, a prévia é a do carimbo impresso para assinar à mão (balancete), sem as opções da assinatura
 *   eletrônica; com salvar(c), quem grava é a função dada (o ordenador sem login tem o carimbo na UG).
 * RG.carimboPessoal.previa(c, escala) → elemento com o carimbo desenhado (dados de exemplo para a data e o código).
 * Os dados ficam em carimbosPessoais/{uid} (veja js/fluxos.js e firestore.rules); o desenho, em js/fluxos-assinaturas.js.
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const UI = RG.ui;
  const F = RG.fluxos;
  const A = RG.assinaturas;
  const X = RG.fluxosUI;
  const { por } = X;

  const TAMANHOS = [['menor', 'Menor'], ['normal', 'Normal'], ['maior', 'Maior']];
  const LETRAS = [['p', 'Pequena'], ['m', 'Média'], ['g', 'Grande']];
  const ALINHAR = [['centro', 'Centralizado'], ['esquerda', 'À esquerda']];
  const cm = (pt) => (pt / 72 * 2.54).toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });

  /** O carimbo desenhado (SVG) na escala dada. */
  function previa(c, escala, info) {
    const t = A.tamCarimboPessoal(c, info);
    const s = escala || 1.5;
    return h('div', { class: 'previa-carimbo pessoal' }, A.carimboSVG(c, info || {}, t.w * s, t.h * s));
  }

  function selecao(opcoes, valor, rotulo, aoMudar) {
    const s = h('select', { 'aria-label': rotulo }, opcoes.map(([v, r]) => h('option', { value: v }, r)));
    s.value = valor;
    s.addEventListener('change', () => aoMudar(s.value));
    return s;
  }

  const botao = (rotulo, fn, o) => h('button', Object.assign({ type: 'button', class: 'btn small', onclick: fn }, o || {}), rotulo);

  /**
   * Editor do carimbo de assinatura. o = { uid, nome (da pessoa), cargo (para o carimbo padrão), atual (carimbo
   * gravado ou null), mao, salvar (opcionais, veja acima) }.
   */
  async function editar(o) {
    const padrao = () => A.carimboPadrao(o.nome, o.cargo);
    let est = JSON.parse(JSON.stringify(o.atual || padrao()));
    const eu = !!o.uid && RG.nuvem.usuario().uid === o.uid;
    const info = o.mao ? { mao: true } : {};

    const $linhas = h('div', { class: 'carimbo-linhas' });
    const $previa = h('div', { class: 'previa-carimbo-caixa' });
    const $tam = h('p', { class: 'help carimbo-tam' });
    const controles = {};

    function atualizar() {
      $previa.innerHTML = '';
      const valido = A.normalizarCarimbo(est);
      if (!valido.linhas.length) { por($previa, h('p', { class: 'help' }, 'Escreva ao menos uma linha.')); $tam.textContent = ''; return; }
      por($previa, previa(est, 2, info));
      const t = A.tamCarimboPessoal(est, info);
      $tam.textContent = `Tamanho na folha: ${cm(t.w)} × ${cm(t.h)} cm (a prévia está ampliada). ${o.mao ? 'O espaço em branco sobre a linha é o da assinatura à mão.' : 'Data, hora e código são de exemplo.'}`;
      controles.qr.disabled = !est.codigo;
      if (!est.codigo) controles.qr.checked = false;
      controles.corLivre.hidden = A.CORES_TINTA.some(([c]) => c.toLowerCase() === String(est.cor).toLowerCase()) && controles.cor.value !== 'outra';
    }

    function desenharLinhas() {
      $linhas.innerHTML = '';
      est.linhas.forEach((l, i) => {
        const txt = h('input', {
          type: 'text', maxlength: 80, value: l.t, 'aria-label': `Linha ${i + 1} do carimbo`,
          placeholder: i === 0 ? 'Ex.: o seu nome completo' : i === 1 ? 'Ex.: o cargo' : 'Ex.: registro (CRC, OAB…), matrícula, decreto',
        });
        txt.addEventListener('input', () => { l.t = txt.value; atualizar(); });
        const neg = h('input', { type: 'checkbox', checked: l.negrito || null, 'aria-label': `Linha ${i + 1} em negrito` });
        neg.addEventListener('change', () => { l.negrito = neg.checked; atualizar(); });
        const tam = selecao(TAMANHOS, l.tam || 'normal', `Tamanho da linha ${i + 1}`, (v) => { l.tam = v; atualizar(); });
        const mover = (d) => {
          const j = i + d;
          if (j < 0 || j >= est.linhas.length) return;
          [est.linhas[i], est.linhas[j]] = [est.linhas[j], est.linhas[i]];
          desenharLinhas(); atualizar();
        };
        por($linhas, h('div', { class: 'carimbo-linha' },
          h('span', { class: 'carimbo-n', 'aria-hidden': 'true' }, String(i + 1)), txt,
          h('label', { class: 'check' }, neg, h('span', {}, 'Negrito')), tam,
          botao('↑', () => mover(-1), { title: 'Subir a linha', 'aria-label': `Subir a linha ${i + 1}`, disabled: i === 0 || null }),
          botao('↓', () => mover(1), { title: 'Descer a linha', 'aria-label': `Descer a linha ${i + 1}`, disabled: i === est.linhas.length - 1 || null }),
          botao('✕', () => { est.linhas.splice(i, 1); desenharLinhas(); atualizar(); }, { title: 'Retirar a linha', 'aria-label': `Retirar a linha ${i + 1}`, disabled: est.linhas.length <= 1 || null })));
      });
      por($linhas, botao('+ Linha', () => {
        est.linhas.push({ t: '', negrito: false, tam: 'normal' });
        desenharLinhas(); atualizar();
        const ult = $linhas.querySelectorAll('input[type=text]');
        if (ult.length) ult[ult.length - 1].focus();
      }, { disabled: est.linhas.length >= A.MAX_LINHAS_CARIMBO || null }));
    }

    const marcar = (chave, rotulo, ajuda) => {
      const c = h('input', { type: 'checkbox', checked: est[chave] || null });
      c.addEventListener('change', () => { est[chave] = c.checked; atualizar(); });
      controles[chave] = c;
      return h('label', { class: 'check' }, c, h('span', {}, rotulo, ajuda ? h('small', { class: 'help' }, ' ' + ajuda) : null));
    };

    controles.letra = selecao(LETRAS, est.letra, 'Tamanho da letra', (v) => { est.letra = v; atualizar(); });
    controles.alinhar = selecao(ALINHAR, est.alinhar, 'Alinhamento', (v) => { est.alinhar = v; atualizar(); });
    controles.borda = selecao(Object.entries(A.BORDAS), est.borda, 'Borda', (v) => { est.borda = v; atualizar(); });
    const naLista = (cor) => A.CORES_TINTA.some(([c]) => c.toLowerCase() === String(cor).toLowerCase());
    controles.corLivre = h('input', { type: 'color', value: est.cor, 'aria-label': 'Outra cor da tinta' });
    controles.corLivre.addEventListener('input', () => { est.cor = controles.corLivre.value; atualizar(); });
    controles.cor = selecao(A.CORES_TINTA.concat([['outra', 'Outra cor…']]), naLista(est.cor) ? A.CORES_TINTA.find(([c]) => c.toLowerCase() === est.cor.toLowerCase())[0] : 'outra', 'Cor da tinta', (v) => {
      if (v !== 'outra') { est.cor = v; controles.corLivre.value = v; } else est.cor = controles.corLivre.value;
      atualizar();
    });

    /** Põe nos controles os valores do carimbo (usado ao voltar ao padrão). */
    function sincronizar() {
      controles.letra.value = est.letra; controles.alinhar.value = est.alinhar; controles.borda.value = est.borda;
      controles.cor.value = naLista(est.cor) ? A.CORES_TINTA.find(([c]) => c.toLowerCase() === est.cor.toLowerCase())[0] : 'outra';
      controles.corLivre.value = est.cor;
      ['fundo', 'linhaAssinatura', 'data', 'codigo', 'qr'].forEach((k) => { controles[k].checked = !!est[k]; });
      desenharLinhas(); atualizar();
    }

    const corpo = [
      h('p', { class: 'help' }, o.mao
        ? `Carimbo de ${o.nome} para assinar à mão: uma informação por linha (nome, cargo, matrícula, decreto…). A montagem do balancete o imprime nas folhas, com o espaço para a assinatura.`
        : eu
        ? 'Monte o carimbo como o de almofada que você usa para assinar no papel: uma informação por linha (nome, cargo, registro profissional, matrícula…). Ele vai para o documento junto com a data e a hora e o código de conferência da assinatura eletrônica.'
        : `Carimbo que ${o.nome} usa para assinar: uma informação por linha (nome, cargo, registro profissional, matrícula…). A pessoa também pode alterá-lo, na página Carimbos.`),
      h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Linhas do carimbo (até 6)'), $linhas),
      h('div', { class: 'grid' },
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Tamanho da letra'), controles.letra),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Alinhamento'), controles.alinhar),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Borda'), controles.borda),
        h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Cor da tinta'), h('div', { class: 'carimbo-cor' }, controles.cor, controles.corLivre))),
      h('fieldset', { class: 'carimbo-assinatura', hidden: !!o.mao },
        h('legend', {}, 'Assinatura eletrônica no carimbo'),
        marcar('linhaAssinatura', 'Linha de assinatura', '(com “Assinado eletronicamente” sobre ela, onde iria a assinatura à mão)'),
        marcar('data', 'Data e hora da assinatura'),
        marcar('codigo', 'Código de conferência', '(quem recebe o documento confere a assinatura pelo código)'),
        marcar('qr', 'QR code de conferência', '(ao lado do carimbo)'),
        marcar('fundo', 'Fundo branco', '(o carimbo fica legível quando cai sobre o texto)')),
      h('div', { class: 'field full' }, h('span', { class: 'lbl' }, 'Prévia'), $previa, $tam),
      h('p', { class: 'help' }, o.mao ? 'Os balancetes já montados não mudam: para trocar o carimbo, monte o balancete de novo.' : 'As assinaturas já feitas não mudam: cada uma guarda o carimbo do momento em que foi feita, no selo do trâmite.'),
    ];

    let salvo = null;
    const r = await UI.dialogo({
      titulo: eu && !o.mao ? 'Meu carimbo de assinatura' : `Carimbo de assinatura – ${o.nome}`, largo: true, classe: 'dlg-carimbo',
      corpo,
      aoAbrir: () => { desenharLinhas(); atualizar(); },
      botoes: [
        { rotulo: 'Cancelar', valor: null },
        { rotulo: 'Voltar ao padrão (nome e cargo)', valor: 'padrao', acao: () => { est = JSON.parse(JSON.stringify(padrao())); sincronizar(); } },
        { rotulo: 'Salvar o carimbo', valor: 'ok', primario: true, enviar: true },
      ],
      validar: async () => {
        if (!A.normalizarCarimbo(est).linhas.length) return 'Escreva ao menos uma linha no carimbo (por exemplo, o nome).';
        try { salvo = o.salvar ? await o.salvar(est) : await F.salvarCarimboPessoal(o.uid, est, o.nome); } catch (e) { return e.message; }
        return null;
      },
    });
    return r ? salvo : null;
  }

  RG.carimboPessoal = { editar, previa };
})(window.RG = window.RG || {});
