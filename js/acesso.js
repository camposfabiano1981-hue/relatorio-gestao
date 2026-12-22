/* Modo online: tela de entrada, configuração inicial, troca de senha e barra superior com o menu do usuário. */
(function (RG) {
  'use strict';
  const h = RG.h;
  const N = RG.nuvem;
  const UI = RG.ui;

  const SENHA_MIN = 8;

  function marca(subtitulo) {
    return h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, 'RG'),
      h('div', {}, h('strong', {}, 'Relatório de Gestão – Anexo II'), h('small', {}, subtitulo || 'Prestação de Contas Anual · Administração Direta e Indireta')));
  }

  function campo(rotulo, input, ajuda) {
    return h('label', { class: 'field full' }, h('span', { class: 'lbl' }, rotulo), input, ajuda ? h('span', { class: 'help' }, ajuda) : null);
  }

  function linkModoLocal() {
    const url = location.pathname + '?modo=local' + location.hash.replace(/^#\/r\/.*/, '');
    return h('a', { href: url, class: 'link-local' }, 'Usar sem login (modo local: os dados ficam somente neste navegador)');
  }

  // ---------- Entrada ----------

  async function renderLogin($app) {
    document.title = 'Entrar – Relatório de Gestão';
    $app.innerHTML = '';
    $app.append(h('div', { class: 'acesso' }, UI.carregando('Conectando…')));
    const publico = await N.lerPublico();
    const motivo = N.motivoSaida();

    const erroEl = h('p', { class: 'dlg-erro', role: 'alert', hidden: !motivo }, motivo || '');
    const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'username', placeholder: 'nome@exemplo.gov.br' });
    const senha = h('input', { type: 'password', name: 'senha', required: true, autocomplete: 'current-password' });
    const manter = h('input', { type: 'checkbox', name: 'manter', checked: true });
    const botao = h('button', { type: 'submit', class: 'btn primary bloco' }, 'Entrar');

    const form = h('form', {
      class: 'acesso-form',
      onsubmit: async (e) => {
        e.preventDefault();
        botao.disabled = true;
        botao.textContent = 'Entrando…';
        erroEl.hidden = true;
        try {
          await N.entrar(email.value, senha.value, manter.checked);
        } catch (err) {
          erroEl.textContent = err.message;
          erroEl.hidden = false;
          botao.disabled = false;
          botao.textContent = 'Entrar';
        }
      },
    },
    h('h1', {}, 'Acesso restrito'),
    h('p', { class: 'help' }, 'Entre com o e-mail e a senha cadastrados pelo contador responsável pelas UGs.'),
    campo('E-mail', email),
    campo('Senha', senha),
    h('label', { class: 'check' }, manter, h('span', {}, 'Manter conectado neste computador')),
    erroEl,
    botao,
    h('button', {
      type: 'button', class: 'link',
      onclick: async () => {
        await pedirLink(email.value);
        email.focus();
      },
    }, 'Esqueci minha senha ou é o meu primeiro acesso'));

    const extras = [];
    if (!publico.instalado) {
      extras.push(h('div', { class: 'acesso-instalar' },
        h('p', { class: 'help' }, 'Sistema ainda não configurado.'),
        h('button', { type: 'button', class: 'btn small', onclick: () => renderInstalacao($app) }, 'Configuração inicial (primeiro acesso do contador)')));
    }

    $app.innerHTML = '';
    $app.append(h('div', { class: 'acesso' },
      h('div', { class: 'acesso-card' },
        h('div', { class: 'acesso-topo' }, marca(publico.entidade || '')),
        form, extras),
      h('p', { class: 'acesso-rodape' }, linkModoLocal())));
    email.focus();
  }

  // ---------- Configuração inicial ----------

  function renderInstalacao($app) {
    document.title = 'Configuração inicial – Relatório de Gestão';
    const nome = h('input', { name: 'nome', required: true, maxlength: 120, autocomplete: 'name' });
    const email = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'username' });
    const senha = h('input', { type: 'password', name: 'senha', required: true, minlength: SENHA_MIN, autocomplete: 'new-password' });
    const senha2 = h('input', { type: 'password', name: 'senha2', required: true, minlength: SENHA_MIN, autocomplete: 'new-password' });
    const erroEl = h('p', { class: 'dlg-erro', role: 'alert', hidden: true });
    const botao = h('button', { type: 'submit', class: 'btn primary bloco' }, 'Criar acesso de contador (master)');
    const form = h('form', {
      class: 'acesso-form',
      onsubmit: async (e) => {
        e.preventDefault();
        erroEl.hidden = true;
        if (senha.value !== senha2.value) { erroEl.textContent = 'As senhas não conferem.'; erroEl.hidden = false; return; }
        botao.disabled = true;
        try {
          await N.instalar(nome.value.trim(), email.value, senha.value);
          RG.toast('Configuração inicial concluída. Cadastre agora as UGs e os usuários.');
          location.hash = '#/ugs';
        } catch (err) {
          erroEl.textContent = err.message;
          erroEl.hidden = false;
          botao.disabled = false;
        }
      },
    },
    h('h1', {}, 'Configuração inicial'),
    h('p', { class: 'help' }, 'Crie o primeiro acesso de contador (perfil master). Use o mesmo e-mail gravado no documento ',
      h('code', {}, 'sistema/instalacao'), ' do Firestore, conforme o guia de configuração. Os demais contadores e os gerentes de GAF serão cadastrados depois, dentro do sistema.'),
    campo('Nome completo', nome),
    campo('E-mail', email),
    campo('Senha', senha, `Mínimo de ${SENHA_MIN} caracteres.`),
    campo('Confirme a senha', senha2),
    erroEl, botao,
    h('button', { type: 'button', class: 'link', onclick: () => renderLogin($app) }, '← Voltar para a entrada'));
    $app.innerHTML = '';
    $app.append(h('div', { class: 'acesso' }, h('div', { class: 'acesso-card' }, h('div', { class: 'acesso-topo' }, marca()), form)));
    nome.focus();
  }

  // ---------- Senha ----------

  /**
   * O que é preciso saber depois que o link sai. o = { incerto: não se sabe se o e-mail tem conta;
   * nome: o link é de outra pessoa (o contador enviou) }.
   */
  function avisoLink(email, o) {
    o = o || {};
    const dominio = ((window.RG_CONFIG || {}).firebase || {}).authDomain;
    const remetente = dominio ? [' O remetente é ', h('strong', {}, 'noreply@' + dominio), '.'] : null;
    return [
      h('p', {}, o.incerto ? 'Se ' : 'Enviamos para ', h('strong', {}, email),
        o.incerto ? ' estiver cadastrado, o link para criar a senha chega em poucos minutos.' : o.nome ? ` o link para ${o.nome} criar a senha.` : ' o link para criar a nova senha.'),
      h('ul', { class: 'dicas-link' },
        h('li', {}, o.nome ? 'Peça à pessoa que procure também na caixa de spam ou lixo eletrônico.' : 'Procure também na caixa de spam ou lixo eletrônico.', remetente),
        h('li', {}, `O link vale por pouco tempo e só pode ser usado uma vez. Se ${o.nome ? 'enviar' : 'pedir'} outro, vale sempre o mais recente.`),
        o.nome ? null : h('li', {}, `Crie uma senha com pelo menos ${SENHA_MIN} caracteres, diferente das que usa em outros sistemas, e entre com ela.`)),
    ];
  }

  /** Tela de entrada (e link vencido): pede o e-mail do cadastro e envia o link. */
  async function pedirLink(valor) {
    const entrada = h('input', { type: 'email', name: 'email', required: true, autocomplete: 'username', value: valor || '', placeholder: 'nome@exemplo.gov.br' });
    let para = '';
    const r = await UI.dialogo({
      titulo: 'Criar uma nova senha',
      corpo: [h('p', {}, 'Informe o e-mail do seu cadastro. Enviaremos a ele um link para você criar a senha.'), campo('E-mail do cadastro', entrada)],
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Enviar link', valor: true, primario: true, enviar: true }],
      aoAbrir: () => entrada.focus(),
      validar: async () => {
        para = entrada.value.trim();
        try { await N.redefinirSenha(para); } catch (e) { return e.message; }
        return null;
      },
    });
    if (r) await UI.dialogo({ titulo: 'Confira o seu e-mail', corpo: avisoLink(para, { incerto: true }), botoes: [{ rotulo: 'Entendi', valor: true, primario: true }] });
  }

  // Parâmetros que o Firebase acrescenta ao endereço quando os links dos e-mails apontam para o site
  // (Authentication › Modelos › Personalizar URL de ação; veja docs/CONFIGURAR-FIREBASE.md).
  const PARAM_LINK = ['mode', 'oobCode', 'apiKey', 'lang', 'continueUrl', 'tenantId'];

  function linkDoEmail() {
    const p = new URLSearchParams(location.search);
    return p.get('mode') && p.get('oobCode') ? { modo: p.get('mode'), codigo: p.get('oobCode') } : null;
  }

  /** Tira do endereço o código já usado, para recarregar a página não voltar a ele. */
  function limparLink() {
    const p = new URLSearchParams(location.search);
    PARAM_LINK.forEach((k) => p.delete(k));
    const resto = p.toString();
    history.replaceState(null, '', location.pathname + (resto ? '?' + resto : '') + '#/');
  }

  /** Página aberta pelo link do e-mail: a pessoa cria a senha e já entra. */
  async function renderNovaSenha($app, link, aoSair) {
    document.title = 'Criar a senha – Relatório de Gestão';
    const cartao = (...filhos) => {
      $app.innerHTML = '';
      $app.append(h('div', { class: 'acesso' }, h('div', { class: 'acesso-card' }, h('div', { class: 'acesso-topo' }, marca()), filhos)));
    };
    const voltar = () => { limparLink(); aoSair(); };
    if (link.modo !== 'resetPassword') {
      // outros links do Firebase (confirmação de e-mail, por exemplo) seguem na página padrão dele
      location.replace(`https://${window.RG_CONFIG.firebase.authDomain}/__/auth/action${location.search}`);
      return;
    }
    cartao(UI.carregando('Conferindo o link…'));
    let email;
    try {
      email = await N.emailDoLink(link.codigo);
    } catch (e) {
      cartao(h('div', { class: 'acesso-form' },
        h('h1', {}, 'Link sem validade'),
        h('p', { class: 'dlg-erro', role: 'alert' }, e.message),
        h('p', { class: 'help' }, 'Peça outro link com o e-mail do seu cadastro. Se você já criou a senha, basta entrar.'),
        h('button', { type: 'button', class: 'btn primary bloco', onclick: () => pedirLink('') }, 'Receber outro link'),
        h('button', { type: 'button', class: 'link', onclick: voltar }, '← Ir para a entrada')));
      return;
    }
    const nova = h('input', { type: 'password', name: 'nova', required: true, minlength: SENHA_MIN, autocomplete: 'new-password' });
    const nova2 = h('input', { type: 'password', name: 'nova2', required: true, minlength: SENHA_MIN, autocomplete: 'new-password' });
    const manter = h('input', { type: 'checkbox', name: 'manter', checked: true });
    const erroEl = h('p', { class: 'dlg-erro', role: 'alert', hidden: true });
    const botao = h('button', { type: 'submit', class: 'btn primary bloco' }, 'Salvar a senha e entrar');
    const falha = (msg) => { erroEl.textContent = msg; erroEl.hidden = false; botao.disabled = false; };
    cartao(h('form', {
      class: 'acesso-form',
      onsubmit: async (e) => {
        e.preventDefault();
        erroEl.hidden = true;
        if (nova.value !== nova2.value) { falha('As senhas não conferem.'); return; }
        botao.disabled = true;
        try { await N.criarSenhaPeloLink(link.codigo, nova.value); } catch (err) { falha(err.message); return; }
        limparLink(); // antes de entrar: a entrada redesenha a página
        try {
          await N.entrar(email, nova.value, manter.checked);
          RG.toast('Senha criada. Bem-vindo(a)!');
        } catch (err) {
          RG.toast('Senha criada, mas não foi possível entrar: ' + err.message, 'erro');
          aoSair();
        }
      },
    },
    h('h1', {}, 'Crie a sua senha'),
    h('p', { class: 'help' }, 'Conta: ', h('strong', {}, email)),
    // para o gerenciador de senhas do navegador guardar a senha na conta certa
    h('input', { type: 'email', name: 'email', value: email, autocomplete: 'username', hidden: true, readonly: true }),
    campo('Nova senha', nova, `Mínimo de ${SENHA_MIN} caracteres. Não use a mesma senha de outros sistemas.`),
    campo('Confirme a nova senha', nova2),
    h('label', { class: 'check' }, manter, h('span', {}, 'Manter conectado neste computador')),
    erroEl, botao,
    h('button', { type: 'button', class: 'link', onclick: voltar }, '← Ir para a entrada')));
    nova.focus();
  }

  function camposSenha(exigirAtual) {
    const atual = h('input', { type: 'password', name: 'atual', required: true, autocomplete: 'current-password' });
    const nova = h('input', { type: 'password', name: 'nova', required: true, minlength: SENHA_MIN, autocomplete: 'new-password' });
    const nova2 = h('input', { type: 'password', name: 'nova2', required: true, minlength: SENHA_MIN, autocomplete: 'new-password' });
    return {
      elementos: [campo(exigirAtual === 'provisoria' ? 'Senha provisória (a que você usou agora para entrar)' : 'Senha atual', atual),
        campo('Nova senha', nova, `Mínimo de ${SENHA_MIN} caracteres. Não use a mesma senha de outros sistemas.`), campo('Confirme a nova senha', nova2)],
      validar: async () => {
        if (nova.value !== nova2.value) return 'As novas senhas não conferem.';
        if (nova.value === atual.value) return 'A nova senha deve ser diferente da atual.';
        try { await N.alterarSenha(atual.value, nova.value); } catch (e) { return e.message; }
        return null;
      },
    };
  }

  /** Menu do usuário: pelo link enviado ao e-mail do cadastro ou, na hora, com a senha atual. */
  async function dialogoSenha() {
    const email = N.usuario().email;
    const c = camposSenha('atual');
    const opcao = (valor, titulo, texto, marcada) => h('label', { class: 'check opcao-senha' },
      h('input', { type: 'radio', name: 'modo', value: valor, checked: marcada || null, onchange: () => ajustar() }),
      h('span', {}, h('strong', {}, titulo), h('span', { class: 'help' }, texto)));
    const bloco = h('div', { class: 'bloco-senha' }, c.elementos);
    let form = null;
    const modo = () => form.querySelector('input[name=modo]:checked').value;
    function ajustar() {
      const link = modo() === 'link';
      bloco.hidden = link;
      bloco.querySelectorAll('input').forEach((i) => { i.disabled = link; }); // fora do uso, os campos obrigatórios não travam o envio
      form.querySelector('.dialog-actions .primary').textContent = link ? 'Enviar link' : 'Alterar senha';
    }
    const r = await UI.dialogo({
      titulo: 'Alterar minha senha',
      corpo: [
        opcao('link', 'Receber um link no meu e-mail', `O link vai para ${email}, o e-mail do seu cadastro. Não precisa da senha atual.`, true),
        opcao('atual', 'Alterar agora', 'Você informa a senha atual e a nova.'),
        bloco,
      ],
      aoAbrir: (f) => { form = f; ajustar(); },
      validar: async () => {
        if (modo() !== 'link') return c.validar();
        try { await N.pedirLinkSenha(); } catch (e) { return e.message; }
        return null;
      },
      botoes: [{ rotulo: 'Cancelar', valor: null }, { rotulo: 'Enviar link', valor: true, primario: true, enviar: true }],
    });
    if (!r) return;
    if (r.dados.modo !== 'link') { RG.toast('Senha alterada.'); return; }
    await UI.dialogo({
      titulo: 'Confira o seu e-mail',
      corpo: [avisoLink(email), h('p', { class: 'help' }, 'Enquanto você não criar a nova senha, a atual continua valendo. Depois de criá-la, será preciso entrar de novo.')],
      botoes: [{ rotulo: 'Entendi', valor: true, primario: true }],
    });
  }

  /** Primeiro acesso com senha provisória: a troca é obrigatória antes de usar o sistema. */
  function renderTrocaObrigatoria($app, aoConcluir) {
    document.title = 'Defina sua senha – Relatório de Gestão';
    const c = camposSenha('provisoria');
    const erroEl = h('p', { class: 'dlg-erro', role: 'alert', hidden: true });
    const botao = h('button', { type: 'submit', class: 'btn primary bloco' }, 'Salvar nova senha e continuar');
    const u = N.usuario();
    const form = h('form', {
      class: 'acesso-form',
      onsubmit: async (e) => {
        e.preventDefault();
        botao.disabled = true;
        erroEl.hidden = true;
        const msg = await c.validar();
        if (msg) { erroEl.textContent = msg; erroEl.hidden = false; botao.disabled = false; return; }
        RG.toast('Senha definida. Bem-vindo(a)!');
        aoConcluir();
      },
    },
    h('h1', {}, `Olá, ${u.nome.split(' ')[0]}!`),
    h('p', { class: 'help' }, 'Por segurança, defina uma senha pessoal para substituir a senha provisória recebida do contador.'),
    c.elementos, erroEl, botao,
    h('button', { type: 'button', class: 'link', onclick: () => N.sair() }, 'Sair'));
    $app.innerHTML = '';
    $app.append(h('div', { class: 'acesso' }, h('div', { class: 'acesso-card' }, h('div', { class: 'acesso-topo' }, marca()), form)));
  }

  // ---------- Barra superior ----------

  function menuUsuario() {
    const u = N.usuario();
    const lista = h('div', { class: 'menu-lista', hidden: true, role: 'menu' },
      h('div', { class: 'menu-cab' }, h('strong', {}, u.nome), h('small', {}, u.email), h('small', {}, N.PERFIS[u.perfil])),
      h('button', { type: 'button', role: 'menuitem', onclick: () => { fechar(); dialogoSenha(); } }, 'Alterar minha senha'),
      h('button', { type: 'button', role: 'menuitem', onclick: () => { fechar(); N.sair(); } }, 'Sair'));
    const botao = h('button', {
      type: 'button', class: 'menu-botao', 'aria-haspopup': 'true', 'aria-expanded': 'false',
      onclick: (e) => { e.stopPropagation(); if (lista.hidden) abrir(); else fechar(); },
    }, h('span', { class: 'avatar', 'aria-hidden': 'true' }, iniciais(u.nome)),
    h('span', { class: 'menu-nome' }, h('strong', {}, u.nome.split(' ')[0]), h('small', {}, N.PERFIS_CURTOS[u.perfil] || u.perfil)));
    const fora = () => fechar();
    function abrir() { lista.hidden = false; botao.setAttribute('aria-expanded', 'true'); setTimeout(() => document.addEventListener('click', fora, { once: true })); }
    function fechar() { lista.hidden = true; botao.setAttribute('aria-expanded', 'false'); }
    return h('div', { class: 'menu-usuario' }, botao, lista);
  }

  const iniciais = (nome) => String(nome || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');

  /** Barra superior das páginas do modo online (fora do editor). */
  function topo(ativa) {
    const master = N.ehMaster();
    const perfil = (N.usuario() || {}).perfil;
    // o servidor de setor e o ordenador de despesa usam só os Fluxos: não veem as páginas dos relatórios de gestão
    const soFluxos = perfil === 'servidor' || perfil === 'ordenador';
    const itens = (soFluxos ? [] : [
      ['relatorios', '#/', 'Relatórios'],
      ['acompanhamento', '#/acompanhamento', 'Acompanhamento'],
    ]).concat([
      ['fluxos', '#/fluxos', 'Fluxos'],
    ]).concat(perfil === 'ordenador' ? [] : [['timbrados', '#/timbrados', 'Timbrados']])
      // Carimbos: todos montam o seu carimbo de assinatura; o contador também cadastra os modelos (RECEBIDO, CONFERIDO…)
      .concat([['carimbos', '#/carimbos', 'Carimbos']])
      .concat(master ? [['ugs', '#/ugs', 'UGs'], ['usuarios', '#/usuarios', 'Usuários'], ['setores', '#/setores', 'Setores'], ['assuntos', '#/assuntos', 'Assuntos'], ['logs', '#/logs', 'Log de auditoria']] : []);
    return h('header', { class: 'topbar' },
      marca(`Perfil: ${({ master: 'contador (master)', gerente: 'gerente de GAF', servidor: 'servidor de setor', ordenador: 'ordenador de despesa' })[perfil] || perfil || ''}`),
      h('nav', { class: 'topnav', 'aria-label': 'Páginas' },
        itens.map(([id, href, rotulo]) => h('a', { href, class: id === ativa ? 'ativa' : null, 'aria-current': id === ativa ? 'page' : null }, rotulo))),
      menuUsuario());
  }

  RG.acesso = { renderLogin, renderInstalacao, renderTrocaObrigatoria, renderNovaSenha, linkDoEmail, avisoLink, dialogoSenha, topo, menuUsuario, iniciais, SENHA_MIN };
})(window.RG = window.RG || {});
