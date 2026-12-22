/*
 * Página pública de conferência (sem login): #/c/<código> e #/conferir. O QR code e o código desenhados nas
 * assinaturas e nos carimbos dos Fluxos levam a ela. Mostra quem assinou ou carimbou, quando, o documento, o processo
 * e o SHA-256 do arquivo original; permite conferir um arquivo do computador (o hash é calculado no navegador).
 * No balancete montado, mostra também a situação de cada signatário do documento (assinou com o certificado digital ou
 * com a senha, ainda não assinou, ou assina à mão, no documento impresso).
 * Os dados vêm de conferencias/{código}, que qualquer pessoa lê pelo código, mas ninguém lista.
 */
(function (RG) {
  'use strict';
  const h = RG.h;
  const UI = RG.ui;

  const dh = (v) => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' }) : '—'; };

  const COD = /^[A-HJ-NP-Z2-9]{12}$/;

  /** Situação dos signatários do balancete montado (ou null): lê a conferência de cada um pelo código reservado. */
  function quadroSignatarios(c) {
    const A = RG.assinaturas;
    const l = (Array.isArray(c.assinantes) ? c.assinantes : []).filter((x) => x && typeof x.nome === 'string').slice(0, 8);
    if (l.length < 2) return null;
    const linha = (x) => {
      const $sit = h('div', { class: 'conf-sit' });
      const por = (...f) => { $sit.innerHTML = ''; $sit.append(...f); };
      if (x.modo === 'mao') por('🖊 Assina à mão, no documento impresso, sobre o carimbo (esta página não confere a assinatura à mão).');
      else if (x.codigo === c.codigo) por(h('span', { class: 'n-ok' }, `✔ Assinou ${c.icp ? 'com certificado digital (ICP-Brasil)' : 'com a senha do sistema'} em ${dh(c.em)}`), ' (a assinatura desta consulta)');
      else if (!COD.test(x.codigo || '')) por('Situação não informada.');
      else {
        por('Consultando…');
        RG.fluxos.lerConferencia(x.codigo).then((o) => {
          // só vale a assinatura desta pessoa, no mesmo documento e no mesmo processo
          if (!o || o.tipo !== 'assinatura' || o.uid !== x.uid || o.sha256 !== c.sha256 || o.fluxoId !== c.fluxoId) { por(h('span', { class: 'aviso-inline' }, '⏳ Ainda não assinou na plataforma.')); return; }
          por(h('span', { class: 'n-ok' }, `✔ Assinou ${o.icp ? 'com certificado digital (ICP-Brasil)' : 'com a senha do sistema'} em ${dh(o.em)}`), ' · ',
            h('a', { href: '#/c/' + x.codigo }, `código ${A.formatarCodigo(x.codigo)}`));
        }).catch(() => por('Não foi possível consultar agora.'));
      }
      return h('li', {}, h('strong', {}, x.nome), x.papel ? ` – ${x.papel}` : '', $sit);
    };
    return h('div', { class: 'conf-signatarios' }, h('h2', {}, 'Quem assina este documento'), h('ul', { class: 'lista-simples' }, l.map(linha)));
  }

  function render($app, codigoInicial) {
    document.title = 'Conferência de documento – Fluxos';
    const A = RG.assinaturas;
    const N = RG.nuvem;
    const entrada = h('input', { type: 'text', name: 'codigo', maxlength: 20, autocomplete: 'off', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX', 'aria-label': 'Código de conferência', class: 'cod-conf' });
    const $res = h('div', { class: 'conf-res', 'aria-live': 'polite' });
    const form = h('form', {
      class: 'conf-form',
      onsubmit: (e) => { e.preventDefault(); const c = A.limparCodigo(entrada.value); if (location.hash !== '#/c/' + c) location.hash = '#/c/' + c; else consultar(c); },
    }, h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Código de conferência'), entrada), h('button', { type: 'submit', class: 'btn primary' }, 'Conferir'));

    $app.innerHTML = '';
    $app.append(h('div', { class: 'acesso conf' }, h('div', { class: 'acesso-card conf-card' },
      h('h1', {}, 'Conferência de documento'),
      h('p', { class: 'help' }, 'Informe o código impresso na assinatura ou no carimbo do documento (ou leia o QR code) para ver quem assinou, quando, e conferir o arquivo.'),
      form, $res,
      h('p', { class: 'help conf-rodape' }, N.usuario() ? h('a', { href: '#/fluxos' }, '← Voltar aos Fluxos') : h('a', { href: '#/' }, 'Entrar no sistema')))));

    async function consultar(cod) {
      $res.innerHTML = '';
      if (!cod) return;
      entrada.value = A.formatarCodigo(cod);
      if (!A.codigoValido(cod)) { $res.append(h('div', { class: 'notice warn' }, 'Código inválido. O código tem 12 letras e algarismos (por exemplo, ABCD-EFGH-JK23).')); return; }
      $res.append(UI.carregando('Consultando…'));
      let c = null;
      try { c = await RG.fluxos.lerConferencia(cod); } catch (e) { $res.innerHTML = ''; $res.append(h('div', { class: 'notice warn' }, 'Não foi possível consultar agora: ' + e.message)); return; }
      $res.innerHTML = '';
      if (!c) { $res.append(h('div', { class: 'notice warn' }, `Nenhum documento foi encontrado com o código ${A.formatarCodigo(cod)}. Confira o código digitado.`)); return; }
      const ass = c.tipo === 'assinatura';
      const icp = ass && c.icp && typeof c.icp === 'object' ? c.icp : null;
      const $conf = h('div', {});
      const arq = h('input', { type: 'file', hidden: true });
      arq.addEventListener('change', async () => {
        const file = arq.files[0];
        arq.value = '';
        if (!file) return;
        $conf.innerHTML = '';
        $conf.append(h('p', { class: 'help' }, 'Calculando o SHA-256 no seu navegador…'));
        const hash = await RG.selo.sha256(file);
        // assinatura com certificado digital: o PDF assinado (ou um com assinaturas acrescentadas depois) começa
        // exatamente pela versão que esta pessoa assinou
        let versaoIcp = false;
        if (hash !== c.sha256 && icp && icp.tamanho > 0 && file.size >= icp.tamanho && /^[0-9a-f]{64}$/.test(icp.sha256 || '')) {
          versaoIcp = (await RG.selo.sha256(new Uint8Array(await file.slice(0, icp.tamanho).arrayBuffer()))) === icp.sha256;
        }
        $conf.innerHTML = '';
        $conf.append(hash === c.sha256
          ? h('div', { class: 'notice info' }, h('strong', {}, '✔ Arquivo idêntico. '), `“${file.name}” é exatamente o documento ${ass ? 'assinado' : 'carimbado'}${icp ? ' (o original, antes da assinatura com certificado digital)' : ''}.`)
          : versaoIcp
            ? h('div', { class: 'notice info' }, h('strong', {}, '✔ Documento assinado com certificado digital. '),
              file.size === icp.tamanho ? `“${file.name}” é exatamente o PDF assinado por esta pessoa.` : `“${file.name}” contém, sem alteração, o PDF assinado por esta pessoa; as assinaturas seguintes foram acrescentadas ao fim do arquivo.`,
              ' Confira as assinaturas no ', h('a', { href: 'https://validar.iti.gov.br/', target: '_blank', rel: 'noopener' }, 'validar.iti.gov.br'), '.')
            : h('div', { class: 'notice warn' }, h('strong', {}, '✖ O arquivo não é o original. '), `“${file.name}” é diferente do documento registrado. Se ele for o PDF baixado “com as marcações” (com os selos desenhados), o resultado é esse mesmo: a conferência é feita com o arquivo original, sem as marcações, ou com a versão assinada com certificado digital, que podem ser baixados no processo.`),
        h('p', { class: 'help' }, 'SHA-256 calculado: ', h('code', { class: 'hash' }, hash), '. O arquivo não foi enviado a nenhum servidor.'));
      });
      $res.append(h('div', { class: 'conf-ok' },
        h('div', { class: 'notice info' }, h('strong', {}, icp ? '✔ Assinatura com certificado digital ICP-Brasil registrada' : ass ? '✔ Assinatura eletrônica registrada' : '✔ Carimbo registrado'), ` no sistema de Fluxos, código ${A.formatarCodigo(c.codigo)}.`),
        h('dl', { class: 'campos-doc' },
          h('dt', {}, ass ? 'Assinado por' : 'Carimbado por'), h('dd', {}, c.nome),
          ass && c.papel ? [h('dt', {}, 'Na qualidade de'), h('dd', {}, c.papel)] : null,
          !ass && c.papel ? [h('dt', {}, 'Carimbo'), h('dd', {}, c.papel)] : null,
          c.cargo ? [h('dt', {}, 'Cargo'), h('dd', {}, c.cargo)] : null,
          h('dt', {}, 'Data e hora'), h('dd', {}, dh(c.em)),
          h('dt', {}, 'Documento'), h('dd', {}, c.documento || '—'),
          h('dt', {}, 'Processo'), h('dd', {}, c.processo || '—'),
          c.entidade ? [h('dt', {}, 'Unidade gestora'), h('dd', {}, c.entidade)] : null,
          icp ? [h('dt', {}, 'Certificado digital'), h('dd', {}, `${icp.titular || '—'}${icp.emissor ? ` (emitido por ${icp.emissor})` : ''}`)] : null,
          h('dt', {}, 'SHA-256 do arquivo original'), h('dd', {}, h('code', { class: 'hash' }, c.sha256)),
          icp && icp.sha256 ? [h('dt', {}, 'SHA-256 do PDF assinado'), h('dd', {}, h('code', { class: 'hash' }, icp.sha256))] : null,
          h('dt', {}, 'Selo do trâmite'), h('dd', {}, h('code', { class: 'hash' }, c.selo || '—'))),
        quadroSignatarios(c),
        h('div', { class: 'pag-acoes' }, h('button', { type: 'button', class: 'btn', onclick: () => arq.click() }, 'Conferir um arquivo do meu computador'), arq),
        $conf,
        icp
          ? h('p', { class: 'help conf-juridico' }, 'A assinatura foi feita com certificado digital ICP-Brasil, dentro do PDF (assinatura qualificada, Lei 14.063/2020, art. 4º, III), e registrada também num trâmite selado por SHA-256. Esta página confere o registro e o arquivo; a validação oficial do certificado (cadeia e revogação) é feita no ', h('a', { href: 'https://validar.iti.gov.br/', target: '_blank', rel: 'noopener' }, 'validar.iti.gov.br'), '.')
          : h('p', { class: 'help conf-juridico' }, `A ${ass ? 'assinatura' : 'marcação'} foi feita com o login e a senha do sistema e registrada num trâmite selado por SHA-256, encadeado aos demais trâmites do processo. Não é assinatura digital ICP-Brasil; o seu valor depende de ato do Município que a admita (Lei 14.063/2020, art. 5º).`)));
    }

    const inicial = A.limparCodigo(codigoInicial || '');
    if (inicial) consultar(inicial); else entrada.focus();
  }

  RG.conferencia = { render };
})(window.RG = window.RG || {});
