/*
 * Fluxos – seção "Assinar" da página do processo.
 *
 * Fica no alto da página, logo abaixo da barra de ações, e mostra os documentos em PDF que pedem assinatura: os que
 * têm lugares reservados para os carimbos (balancete montado na plataforma; comunicação e despacho em papel timbrado,
 * js/comunicacao-icp.js) e os que têm pedido de assinatura. Para cada
 * documento: quem assina e a situação de cada um (aguardando, assinou com a senha, assinou com certificado digital) e,
 * para quem ainda deve assinar, o carimbo, o papel, o cargo, a senha e os botões "Assinar com certificado digital
 * (ICP-Brasil)" e "Assinar com a senha", à vista, sem abrir o visualizador. Com lugares reservados, a assinatura vai
 * direto a eles; sem lugares reservados (pedido avulso), o local do carimbo é escolhido no visualizador. O ordenador que
 * assina o balancete à mão aparece como tal, com o botão para baixar o PDF já assinado pelo contador e imprimi-lo.
 *
 * A seção não é redesenhada enquanto a pessoa preenche: só a situação das assinaturas muda a cada atualização.
 *
 * RG.fluxosAssinar = { criar }
 */
(function (RG) {
  'use strict';
  const h = RG.h;

  function criar(o) {
    // o = { est: () => estado da página, motivo: (k) => texto ou null, abrirVisualizador: (aid, aba) }
    const F = RG.fluxos, A = RG.assinaturas, UI = RG.ui, N = RG.nuvem, Sel = RG.selo, X = RG.fluxosUI;
    const { por, kb } = X;
    const u = N.usuario();
    const $lista = h('div', { class: 'secao-assinar-docs' });
    const el = h('section', { class: 'card secao-assinar', id: 'secao-assinar', hidden: true },
      h('h2', { class: 'secao-assinar-tit' }, '✍ Assinar'), $lista);
    const blocos = new Map(); // id do documento → { el, $sit, $form, chave, ocupado }

    const ehPdf = (a) => RG.fluxosPDF.tipoDe(a) === 'pdf';
    const reservas = (a) => (RG.balancete ? RG.balancete.reservasDoAnexo(a) : []);
    const botao = (rotulo, fn, cls) => h('button', { type: 'button', class: 'btn small' + (cls ? ' ' + cls : ''), onclick: fn }, rotulo);

    /** Quem assina à mão, sobre o carimbo impresso na montagem do balancete. */
    const aMao = (a) => (RG.balancete ? RG.balancete.aMaoDe(a) : []);

    /** Documentos que entram na seção: PDF original (não as versões assinadas) com lugares reservados ou pedido de assinatura. */
    function documentos(est) {
      const peds = A.pedidos(est.tramites);
      const D = RG.comunicacaoIcp;
      return est.arquivos.filter((a) => {
        if (!ehPdf(a) || a.delta || a.versaoDe) return false;
        // comunicação ou despacho gerado para a assinatura: só o que vale agora ou o que alguém ainda deve assinar
        if (D && D.documentoDe(a) && !(a.tramite != null && D.situacao(est, a) !== 'antigo') && !peds.some((p) => p.arquivo === a.id && !p.concluido)) return false;
        return reservas(a).length || aMao(a).length || peds.some((p) => p.arquivo === a.id);
      });
    }
    /** Comunicação ou despacho em papel timbrado (o carimbo compacto vai sobre a linha de assinatura). */
    const emPapelTimbrado = (a) => !!(RG.comunicacaoIcp && RG.comunicacaoIcp.documentoDe(a));

    /** Quem assina o documento: os lugares reservados, os pedidos e quem já assinou, com a situação de cada um. */
    function assinantes(est, a) {
      const ms = A.marcasDoArquivo(est.tramites, a.id).filter((m) => m.tipo === 'assinatura' && !m.repeticao);
      const peds = A.pedidos(est.tramites).filter((p) => p.arquivo === a.id);
      const l = [];
      const pessoa = (uid, nome, papel) => {
        let x = l.find((y) => y.uid === uid);
        if (!x) { x = { uid, nome, papel: papel || '', marca: ms.find((m) => m.uid === uid) || null, agora: false, pedido: false }; l.push(x); }
        if (!x.papel && papel) x.papel = papel;
        return x;
      };
      // o ordenador que assina à mão vem primeiro, como nas folhas (à esquerda do contador)
      aMao(a).forEach((r) => { l.push({ uid: r.uid, nome: r.nome, papel: r.papel, marca: ms.find((m) => r.uid && m.uid === r.uid) || null, agora: false, pedido: false, mao: r }); });
      reservas(a).forEach((r) => pessoa(r.uid, r.nome, r.papel));
      peds.forEach((p) => p.itens.forEach((i) => { const x = pessoa(i.uid, i.nome, i.papel); x.pedido = true; if (p.agora.includes(i.uid)) x.agora = true; }));
      ms.forEach((m) => pessoa(m.uid, m.nome, m.papel));
      return l;
    }

    function situacao(x) {
      if (x.marca) {
        const m = x.marca;
        return h('span', { class: 'n-ok' }, `✔ Assinou ${m.icp ? 'com certificado digital (ICP-Brasil)' : 'com a senha do sistema'} em ${A.dh(m.instante)}`,
          (m.folhas || []).length > 1 ? `, em ${m.folhas.length} folhas` : '', m.codigo ? h('span', { class: 'help' }, ` · código ${A.formatarCodigo(m.codigo)}`) : null);
      }
      if (x.mao && !x.pedido) return h('span', { class: 'help' }, `🖊 Assina à mão, no documento impresso (o carimbo já está em ${x.mao.folhas} folha${x.mao.folhas === 1 ? '' : 's'})`);
      if (x.pedido && !x.agora) return h('span', { class: 'help' }, '⏳ Aguardando a vez (o pedido segue uma ordem)');
      return h('span', { class: 'aviso-inline' }, '⏳ Aguardando a assinatura');
    }

    function papelPadrao(est, a, x) {
      if (x && x.papel) return x.papel;
      const ug = (est.ugs || []).find((g) => g.id === est.f.ugId);
      if (ug && ug.ordenadorUid === u.uid) return 'Ordenador de despesa';
      if (ug && ug.contadorUid === u.uid) return 'Contador responsável';
      if (ug && (ug.gerentes || []).includes(u.uid)) return 'Gerente de Administração e Finanças';
      return '';
    }
    function cargoPadrao(est) {
      const ug = (est.ugs || []).find((g) => g.id === est.f.ugId);
      if (ug && ug.ordenadorUid === u.uid && ug.ordenadorCargo) return ug.ordenadorCargo;
      const p = F.montarDiretorio(est.setores, est.ugs).get(u.uid);
      return (p && p.cargo) || (u.cargo || '');
    }

    /** Formulário de assinatura do documento para a pessoa (com lugares reservados) ou o atalho para o visualizador. */
    function formulario(est, a, eu, bl) {
      const minhas = RG.balancete ? RG.balancete.reservasDe(a, u.uid) : [];
      if (!minhas.length) {
        return h('div', { class: 'secao-assinar-form' },
          h('p', {}, 'Este documento não tem lugar reservado para o seu carimbo: abra-o, escolha a folha e o local e assine.'),
          h('div', { class: 'vis-li-acoes' }, botao('Abrir e assinar', () => o.abrirVisualizador(a.id, 'assinar'), 'primary')));
      }
      const icp = RG.fluxosIcp ? RG.fluxosIcp.disponivel(a, u.uid) : { motivo: '' };
      const papel = h('input', { name: 'papel', list: 'sa-papeis', maxlength: 60, value: papelPadrao(est, a, eu), placeholder: 'Ex.: Ordenador de despesa' });
      const cargo = h('input', { name: 'cargo', maxlength: 120, value: cargoPadrao(est), placeholder: 'Ex.: Secretário(a) Municipal de …' });
      const senha = h('input', { name: 'senha', type: 'password', autocomplete: 'current-password' });
      const $erro = h('p', { class: 'n-erro', role: 'alert' });
      const $msg = h('div', { class: 'secao-assinar-msg', 'aria-live': 'polite' });
      const $previa = h('div', { class: 'vis-meu-carimbo' });
      // no balancete montado, o carimbo leva o código e o QR code de conferência
      const carimbo = () => RG.balancete.carimboNoDocumento(a, u.uid, o.est().meuCarimbo || A.carimboPadrao(u.nome, cargo.value.trim()));
      const desenharPrevia = () => { $previa.innerHTML = ''; const t = A.tamCarimboPessoal(carimbo()); por($previa, A.carimboSVG(carimbo(), {}, t.w * 1.3, t.h * 1.3)); };
      cargo.addEventListener('input', () => { if (!o.est().meuCarimbo) desenharPrevia(); });
      const btnIcp = icp.campos ? h('button', { type: 'button', class: 'btn primary sa-btn-icp' }, 'Assinar com certificado digital (ICP-Brasil)') : null;
      const btnSenha = h('button', { type: 'button', class: 'btn' + (btnIcp ? '' : ' primary') + ' sa-btn-senha' }, 'Assinar com a senha');
      const folhas = minhas.map((q) => q.p + 1);

      const conferir = () => {
        $erro.textContent = '';
        if (!senha.value) { $erro.textContent = 'Informe a sua senha do sistema.'; senha.focus(); return false; }
        if (!papel.value.trim()) { $erro.textContent = 'Informe o papel em que você assina (ex.: Ordenador de despesa).'; papel.focus(); return false; }
        return true;
      };
      const travar = (sim) => { bl.ocupado = sim; [btnSenha, btnIcp, papel, cargo, senha].forEach((x) => { if (x) x.disabled = sim; }); };

      btnSenha.addEventListener('click', async () => {
        if (!conferir()) return;
        travar(true); $msg.innerHTML = ''; por($msg, UI.carregando('Assinando…'));
        try {
          const e = o.est();
          const c = carimbo();
          const tam = A.tamCarimboPessoal(c);
          const n = a.montagem && a.montagem.folhas ? a.montagem.folhas : Infinity;
          const lugares = minhas.filter((q) => q.p < n).map((q) => RG.balancete.encaixar(q, tam));
          const r = await F.assinarDocumento(e.f, { arquivo: a, papel: papel.value.trim(), cargo: cargo.value.trim(), carimbo: c, pos: lugares[0], mais: lugares.slice(1), senha: senha.value, setores: e.setores });
          travar(false); bl.chave = null;
          RG.toast(`Documento assinado com a senha. Código de conferência ${A.formatarCodigo(r.codigo)}; selo ${Sel.codigo(r.hash)}.`);
        } catch (err) { travar(false); $msg.innerHTML = ''; $erro.textContent = err.message; }
      });

      if (btnIcp) btnIcp.addEventListener('click', async () => {
        if (!conferir()) return;
        travar(true); $msg.innerHTML = '';
        const prog = (t) => { $msg.innerHTML = ''; por($msg, UI.carregando(t)); };
        try {
          const e = o.est();
          const r = await RG.fluxosIcp.assinar({
            fluxo: () => o.est().f, raiz: a, arquivos: () => o.est().arquivos, usuario: u, papel: papel.value.trim(), cargo: cargo.value.trim(),
            carimbo: carimbo(), senha: senha.value, setores: e.setores, competencia: e.f.competencia || '', progresso: prog,
            confirmar: (corpo, op) => UI.confirmar(corpo, op),
          });
          travar(false); $msg.innerHTML = '';
          if (!r) { por($msg, h('div', { class: 'notice info' }, 'A assinatura foi descartada. O documento continua como antes.')); return; }
          bl.chave = null;
          RG.toast(`Assinado com certificado digital (${r.assinatura.nome || u.nome}). Código de conferência ${A.formatarCodigo(r.codigo)}; selo ${Sel.codigo(r.hash)}.`);
          atualizar();
        } catch (err) { travar(false); $msg.innerHTML = ''; por($msg, RG.fluxosIcp.avisoErro(err)); }
      });

      const form = h('div', { class: 'secao-assinar-form' },
        h('p', { class: 'secao-assinar-onde' }, h('strong', {}, 'Sua assinatura: '),
          emPapelTimbrado(a) ? `o carimbo, com o QR code de conferência, vai sobre a linha de assinatura (folha ${folhas[0]}). O nome e o cargo já estão impressos embaixo dela.`
            : `o seu carimbo vai ${folhas.length > 1 ? `às ${folhas.length} folhas reservadas na montagem (folhas ${folhas.join(', ')})` : `à folha ${folhas[0]}, reservada na montagem`}. Uma só assinatura vale para o documento inteiro.`),
        h('div', { class: 'secao-assinar-grade' },
          h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Seu carimbo de assinatura'), $previa,
            emPapelTimbrado(a) ? null : h('div', { class: 'vis-li-acoes' }, botao(o.est().meuCarimbo ? 'Editar meu carimbo' : 'Montar meu carimbo', async () => {
              const c = await RG.carimboPessoal.editar({ uid: u.uid, nome: u.nome, cargo: cargo.value.trim(), atual: o.est().meuCarimbo || null });
              if (c) { RG.toast('Carimbo salvo.'); setTimeout(desenharPrevia, 300); }
            }))),
          h('div', {},
            h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Assina como (papel)'), papel, h('datalist', { id: 'sa-papeis' }, A.PAPEIS.map((p) => h('option', { value: p })))),
            h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Cargo'), cargo),
            h('label', { class: 'field full' }, h('span', { class: 'lbl' }, 'Sua senha do sistema'), senha))),
        $erro,
        h('div', { class: 'vis-li-acoes secao-assinar-botoes' }, btnIcp, btnSenha, botao('Ver o documento', () => o.abrirVisualizador(a.id, 'assinar'))),
        $msg,
        btnIcp ? h('p', { class: 'help' }, 'Com certificado digital: abra o ', h('a', { href: (RG.icp && RG.icp.DOWNLOAD) || '#', target: '_blank', rel: 'noopener' }, 'Assinador SERPRO'),
          ` neste computador; ele pede o PIN do token (A3), do cartão ou do certificado em nuvem uma vez, e o carimbo “Assinado digitalmente (ICP-Brasil)”, com o QR code de conferência, vai ${emPapelTimbrado(a) ? 'sobre a linha de assinatura' : 'a todas as folhas reservadas'}. A senha do sistema registra a assinatura no processo. `,
          h('a', { href: '#/certificado', target: '_blank', rel: 'noopener' }, 'Testar meu certificado'), '.') : null,
        icp.motivo ? h('div', { class: 'notice warn' }, icp.motivo) : null,
        h('p', { class: 'help' }, 'Com a senha: o carimbo, com a data, a hora e o código de conferência, é desenhado sobre o PDF e a assinatura entra no selo do trâmite (assinatura eletrônica; vale como assinatura do Município se admitida por decreto ou portaria, Lei 14.063/2020, art. 5º).'));
      desenharPrevia();
      bl.previa = desenharPrevia;
      return form;
    }

    /** Balancete com o ordenador que assina à mão: baixar o PDF assinado pelo contador, imprimir e colher a assinatura. */
    function blocoImprimir(est, a, l, cadeia) {
      const mao = l.filter((x) => x.mao && !x.marca && !x.pedido);
      if (!mao.length) return null;
      const nomes = mao.map((x) => x.nome).join(' e ');
      const faltam = l.filter((x) => !x.mao && !x.marca && reservas(a).some((r) => r.uid === x.uid));
      if (faltam.length) return h('p', { class: 'help secao-assinar-imprimir' }, `Depois da assinatura de ${faltam.map((x) => x.nome).join(' e ')}, aparece aqui o botão para baixar o PDF, imprimir e colher a assinatura à mão de ${nomes}.`);
      const btn = botao('Baixar para imprimir', async () => {
        btn.disabled = true;
        try {
          if (cadeia.length) await baixar(cadeia[cadeia.length - 1]);
          else RG.download(await RG.fluxosPDF.documentoComMarcas(est.f, a, o.est().tramites, o.est().arquivos), a.arquivo.replace(/\.pdf$/i, '') + '-com-marcacoes.pdf');
        } catch (e) { RG.toast(e.message, 'erro'); } finally { btn.disabled = false; }
      }, 'primary');
      return h('div', { class: 'notice info secao-assinar-imprimir' },
        h('p', {}, h('strong', {}, `Falta a assinatura à mão de ${nomes}. `), `Baixe o PDF, imprima e colha a assinatura sobre o carimbo, em ${mao[0].mao.folhas} folha(s). O QR code ao lado, no carimbo do contador, permite conferir a assinatura dele na via impressa. Se quiser guardar a via assinada no processo, digitalize-a e junte-a em Anexos.`),
        h('div', { class: 'vis-li-acoes' }, btn));
    }

    function blocoDoc(est, a) {
      let bl = blocos.get(a.id);
      if (!bl) {
        bl = { $sit: h('div', {}), $form: h('div', {}), $cab: h('div', { class: 'secao-assinar-cab' }), chave: null, ocupado: false };
        bl.el = h('div', { class: 'secao-assinar-doc', 'data-arquivo': a.id }, bl.$cab, bl.$sit, bl.$form);
        blocos.set(a.id, bl);
      }
      const l = assinantes(est, a);
      const eu = l.find((x) => x.uid === u.uid && !(x.mao && !x.pedido));
      const cadeia = F.cadeiaIcp(est.arquivos, a.id);
      bl.$cab.innerHTML = '';
      por(bl.$cab, h('div', {}, h('strong', { class: 'secao-assinar-nome' }, a.arquivo),
        h('span', { class: 'help' }, ` · ${kb(a.tamanho)}${a.montagem && a.montagem.folhas ? ` · ${a.montagem.folhas} folhas` : a.documento && a.documento.titulo ? ` · ${a.documento.titulo}` : ''}`)),
      h('div', { class: 'vis-li-acoes' },
        botao('Ver o documento', () => o.abrirVisualizador(a.id, 'assinaturas')),
        cadeia.length ? botao('Baixar a versão assinada (ICP-Brasil)', () => baixar(cadeia[cadeia.length - 1])) : null));
      bl.$sit.innerHTML = '';
      por(bl.$sit, h('ul', { class: 'secao-assinar-quem' }, l.map((x) => h('li', {},
        h('span', { class: 'secao-assinar-pessoa' }, h('strong', {}, x.nome), x.papel ? ` – ${x.papel}` : '', x.uid === u.uid ? h('span', { class: 'help' }, ' (você)') : null),
        situacao(x)))),
      cadeia.length ? h('p', { class: 'help' }, `Versão assinada com certificado digital: ${cadeia.length} assinatura(s), acrescentadas ao fim do arquivo sem alterar as anteriores. É o arquivo a enviar e a conferir no `,
        h('a', { href: 'https://validar.iti.gov.br/', target: '_blank', rel: 'noopener' }, 'validar.iti.gov.br'), '.') : null,
      blocoImprimir(est, a, l, cadeia));

      // formulário: só para quem ainda deve assinar este documento
      const deve = eu && !eu.marca && (RG.balancete.reservasDe(a, u.uid).length || eu.agora);
      const motivo = deve ? o.motivo('assinatura') : null;
      const chave = !deve ? 'nada' : motivo ? 'motivo:' + motivo : 'form:' + (RG.fluxosIcp && RG.fluxosIcp.disponivel(a, u.uid).campos ? 'icp' : 'senha');
      if (bl.ocupado || chave === bl.chave) { if (bl.previa && !bl.ocupado) bl.previa(); return bl; }
      bl.chave = chave; bl.previa = null;
      bl.$form.innerHTML = '';
      if (chave.startsWith('motivo:')) por(bl.$form, h('div', { class: 'notice warn' }, motivo));
      else if (chave.startsWith('form:')) por(bl.$form, formulario(est, a, eu, bl));
      return bl;
    }

    async function baixar(v) {
      try {
        const r = await F.lerAnexo(o.est().f.id, v);
        if (!r.confere) { RG.toast('ATENÇÃO: o arquivo não confere com o hash registrado; avise o contador.', 'erro'); return; }
        RG.download(r.blob, v.arquivo);
      } catch (e) { RG.toast(e.message, 'erro'); }
    }

    function atualizar() {
      const est = o.est();
      if (!est || !est.f || est.f.excluindo) { el.hidden = true; return; }
      const docs = documentos(est);
      const vistos = new Set(docs.map((a) => a.id));
      [...blocos.keys()].forEach((k) => { if (!vistos.has(k) && !blocos.get(k).ocupado) blocos.delete(k); });
      el.hidden = !docs.length;
      const els = docs.map((a) => blocoDoc(est, a).el);
      // mantém os mesmos elementos (e o que foi digitado), só reordena
      els.forEach((x, i) => { if ($lista.children[i] !== x) $lista.insertBefore(x, $lista.children[i] || null); });
      while ($lista.children.length > els.length) $lista.lastChild.remove();
      const falta = docs.some((a) => { const eu = assinantes(est, a).find((x) => x.uid === u.uid); return eu && !eu.marca && !(eu.mao && !eu.pedido); });
      el.classList.toggle('pendente', falta);
    }

    return { el, atualizar };
  }

  RG.fluxosAssinar = { criar };
})(window.RG = window.RG || {});
