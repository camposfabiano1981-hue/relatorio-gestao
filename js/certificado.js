/*
 * Página "Testar meu certificado digital" (#/certificado), aberta sem login, nos dois modos.
 * Confere, passo a passo, se o Assinador SERPRO está aberto neste computador, se o navegador autorizou a conexão
 * segura com ele e se o certificado (A1, A3 ou em nuvem, de qualquer autoridade certificadora da ICP-Brasil) assina
 * um PDF de teste montado no navegador. O resultado é lido pela própria plataforma (RG.pades.ler). Nada é gravado
 * nem enviado a servidor: é só um teste, sem valor jurídico.
 */
(function (RG) {
  'use strict';
  const h = RG.h;

  const TIPOS = { icp: 'ICP-Brasil', govbr: 'gov.br', outro: 'outro certificado (fora da ICP-Brasil)' };
  const dh = (d) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const dia = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '—');
  // o relatório técnico não leva números de CPF ou CNPJ
  const semDocs = (t) => String(t == null ? '' : t).replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, '***.***.***-**').replace(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g, '**.***.***/****-**');

  function render($app) {
    document.title = 'Testar meu certificado digital';
    const I = RG.icp;
    const N = RG.nuvem;
    const logado = !!(N && N.ativo && N.usuario && N.usuario());
    const relatorio = [];
    const anotar = (t) => { relatorio.push(`[${new Date().toLocaleTimeString('pt-BR')}] ${semDocs(t)}`); $rel.textContent = relatorio.join('\n'); };
    let urlPdf = null;
    let algEscolhido = '';

    // ---------- estrutura dos passos ----------
    function passo(n, titulo) {
      const st = h('span', { class: 'cert-st espera', 'aria-hidden': 'true' }, String(n));
      const det = h('div', { class: 'cert-det' });
      const li = h('li', { class: 'cert-passo', 'data-passo': n }, st, h('div', { class: 'cert-corpo' }, h('h2', {}, titulo), det));
      return {
        li, det,
        estado(e, texto) {
          st.className = 'cert-st ' + e;
          st.textContent = e === 'ok' ? '✔' : e === 'erro' ? '✖' : e === 'andamento' ? '…' : String(n);
          li.dataset.estado = e;
          if (texto !== undefined) { det.innerHTML = ''; [].concat(texto).forEach((t) => { if (t != null) det.append(t instanceof Node ? t : h('p', {}, t)); }); }
        },
      };
    }
    const p1 = passo(1, 'O Assinador SERPRO está aberto neste computador');
    const p2 = passo(2, 'O navegador autorizou a conexão com o Assinador');
    const p3 = passo(3, 'Assinar o PDF de teste com o meu certificado');
    const link = (href, texto) => h('a', { href, target: '_blank', rel: 'noopener' }, texto);
    const tentar = () => h('button', { type: 'button', class: 'btn', onclick: () => verificar() }, 'Tentar de novo');

    // ---------- passos 1 e 2 ----------
    let verificando = false;
    async function verificar() {
      if (verificando) return;
      verificando = true;
      btnAssinar.disabled = true;
      btnInteiro.disabled = true;
      p2.estado('espera', 'Aguardando o passo 1.');
      p1.estado('andamento', 'Procurando o Assinador SERPRO neste computador…');
      const aberto = await I.assinadorAberto();
      anotar(`Assinador aberto: ${aberto ? 'sim' : 'não'}`);
      if (!aberto) {
        p1.estado('erro', [
          h('p', {}, 'O Assinador SERPRO não respondeu neste computador.'),
          h('ul', {},
            h('li', {}, 'Se ainda não o tem: baixe e instale o Assinador SERPRO, que é gratuito, em ', link(I.DOWNLOAD, 'artefatos-assinador.serpro.gov.br'), '. A instalação pede permissão de administrador; se for o caso, peça à equipe de informática.'),
            h('li', {}, 'Se já tem: abra o Assinador SERPRO (o ícone fica perto do relógio do Windows) e espere alguns segundos.'),
            h('li', {}, 'Se o navegador perguntar sobre o acesso a dispositivos ou aplicativos da rede local, clique em Permitir.'),
            h('li', {}, 'Use o Chrome, o Edge ou o Firefox. O certificado A3 (token ou cartão) precisa do programa do fabricante do token instalado; o certificado em nuvem, do aplicativo do fornecedor.')),
          h('div', { class: 'pag-acoes' }, tentar())]);
        p2.estado('espera', 'Aguardando o passo 1.');
        verificando = false;
        return;
      }
      p1.estado('ok', 'O Assinador SERPRO respondeu.');
      p2.estado('andamento', 'Abrindo a conexão segura com o Assinador…');
      try {
        await I.conectar();
        anotar('Conexão segura com o Assinador: aberta');
        p2.estado('ok', 'Conexão segura aberta. O certificado é escolhido na janela do próprio Assinador.');
        btnAssinar.disabled = false;
        btnInteiro.disabled = false;
      } catch (e) {
        anotar('Conexão segura com o Assinador: falhou (' + e.message + ')');
        p2.estado('erro', [
          h('p', {}, 'O Assinador está aberto, mas o navegador ainda não autorizou a conexão segura com ele.'),
          h('ol', {},
            h('li', {}, 'Clique em ', link(I.URL_VERIFICA, 'Autorizar o Assinador'), ' (abre uma nova aba). Se não resolver, abra ', link(I.URL_AUTORIZA, I.URL_AUTORIZA),
              ': se aparecer o aviso de que a conexão não é particular, clique em “Avançado” e em “Continuar para 127.0.0.1”.'),
            h('li', {}, 'Volte a esta aba e clique em “Tentar de novo”.')),
          h('div', { class: 'pag-acoes' }, tentar())]);
      }
      verificando = false;
    }

    // ---------- passo 3 ----------
    const $res = h('div', { class: 'cert-res', 'aria-live': 'polite' });
    const selAlg = h('select', { name: 'alg' },
      h('option', { value: '' }, `Automático (${I.algoritmoResumo()} neste computador)`),
      h('option', { value: 'SHA-256' }, 'SHA-256'), h('option', { value: 'SHA-512' }, 'SHA-512'));
    selAlg.addEventListener('change', () => { algEscolhido = selAlg.value; });
    const btnAssinar = h('button', { type: 'button', class: 'btn primary', disabled: true, onclick: () => assinar() }, 'Assinar o PDF de teste');
    p3.estado('espera', [
      h('p', {}, 'Ao clicar, o Assinador abre uma janela para você escolher o certificado e digitar o PIN (no token ou cartão) ou a senha. O PDF de teste é montado no seu navegador e não tem valor jurídico.'),
      h('div', { class: 'pag-acoes' }, btnAssinar), $res]);

    function botaoPdf(bytes, nome) {
      if (urlPdf) URL.revokeObjectURL(urlPdf);
      const blob = new Blob([bytes], { type: 'application/pdf' });
      urlPdf = URL.createObjectURL(blob);
      return [
        h('a', { class: 'btn', href: urlPdf, target: '_blank', rel: 'noopener' }, 'Ver o PDF assinado'),
        h('button', { type: 'button', class: 'btn', onclick: () => RG.download(blob, nome) }, 'Baixar o PDF assinado')];
    }

    function falha(e, $alvo, oque) {
      $alvo.innerHTML = '';
      if (e && e.cancelado) {
        anotar(`${oque}: cancelado na janela do Assinador`);
        $alvo.append(h('div', { class: 'notice warn' }, 'Você cancelou na janela do Assinador. Clique de novo para tentar.'));
        return;
      }
      const msg = (e && e.message) || String(e);
      anotar(`${oque}: erro: ${msg}`);
      $alvo.append(h('div', { class: 'notice warn' }, h('strong', {}, 'Não foi possível assinar. '),
        e && e.resposta ? `O Assinador SERPRO informou: ${msg}` : msg,
        h('div', { class: 'help' }, 'Confira se o token ou o cartão está conectado e se o PIN está correto. Se o erro continuar, copie o relatório técnico abaixo e envie-o ao suporte.')));
    }

    function quadroResultado(info, extra) {
      const a = info.assinaturas[0];
      const ok = a && !a.erro && a.integra === true && a.verificada !== false;
      const lista = info.assinaturas.map((x, i) => `assinatura ${i + 1}: ${[
        `nome ${x.nome || '?'}`, `tipo ${x.tipo}`, `emissor ${x.emissor || '?'}${x.orgEmissor ? ' (' + x.orgEmissor + ')' : ''}`,
        `válido até ${dia(x.validoAte)}`, `resumo ${x.resumoAlg || '?'}`, `íntegra ${x.integra}`, `verificada ${x.verificada}`,
        `cobre tudo ${x.cobreTudo}`, `subFilter ${x.subFilter || '?'}`, `carimbo do tempo ${x.carimboTempo}`, x.erro ? `erro ${x.erro}` : ''].filter(Boolean).join('; ')}`);
      anotar(`Leitura do PDF assinado (${info.tamanho} bytes): ${info.assinaturas.length} assinatura(s)` + (lista.length ? '\n  ' + lista.join('\n  ') : ''));
      if (!a) return h('div', { class: 'notice warn' }, 'O PDF voltou sem assinatura legível. Copie o relatório técnico e envie-o ao suporte.');
      const venceu = a.validoAte && new Date(a.validoAte) < new Date();
      return h('div', { class: 'cert-ok' },
        ok ? h('div', { class: 'notice info' }, h('strong', {}, '✔ Seu certificado assinou o PDF de teste.'), ' A plataforma leu a assinatura e o conteúdo assinado confere.')
          : h('div', { class: 'notice warn' }, h('strong', {}, '✖ A assinatura voltou, mas não confere com o PDF. '),
            a.integra === false ? 'O resumo assinado é diferente do resumo do documento. Em “Opções técnicas”, escolha o outro algoritmo do resumo e assine de novo; se continuar, copie o relatório técnico e envie-o ao suporte.' : 'Copie o relatório técnico e envie-o ao suporte.'),
        h('dl', { class: 'campos-doc' },
          h('dt', {}, 'Assinado por'), h('dd', {}, a.nome || a.nomePdf || '—'),
          h('dt', {}, 'Tipo de certificado'), h('dd', {}, TIPOS[a.tipo] || a.tipo),
          h('dt', {}, 'Emitido por'), h('dd', {}, (a.emissor || '—') + (a.orgEmissor ? ` (${a.orgEmissor})` : '')),
          h('dt', {}, 'Certificado válido até'), h('dd', { class: venceu ? 'aviso-inline' : '' }, dia(a.validoAte) + (venceu ? ' (vencido)' : '')),
          h('dt', {}, 'Assinado em'), h('dd', {}, dh(a.quando) + (a.carimboTempo ? ' · com carimbo do tempo' : '')),
          h('dt', {}, 'Resumo do documento'), h('dd', {}, a.resumoAlg || '—'),
          extra || null),
        RG.pades.resumo(info));
    }

    async function assinar() {
      btnAssinar.disabled = true;
      $res.innerHTML = '';
      const alg = algEscolhido || I.algoritmoResumo();
      try {
        p3.estado('andamento');
        $res.append(RG.ui.carregando('Montando o PDF de teste…'));
        const prep = await I.pdfDeTeste({ alg });
        const resumo = await I.resumoDoPdf(prep, alg);
        anotar(`PDF de teste montado (${prep.bytes.length} bytes; espaço da assinatura ${prep.espaco} bytes); resumo ${alg}`);
        $res.innerHTML = '';
        $res.append(RG.ui.carregando('Aguardando a assinatura na janela do Assinador SERPRO: escolha o certificado e digite o PIN ou a senha…'));
        const { cms } = await I.assinarResumo(resumo);
        anotar(`Assinatura recebida do Assinador: ${cms.length} bytes`);
        const assinado = I.embutir(prep, cms);
        const info = await RG.pades.ler(assinado);
        $res.innerHTML = '';
        const ok = info.assinaturas[0] && info.assinaturas[0].integra === true && info.assinaturas[0].verificada !== false;
        p3.estado(ok ? 'ok' : 'erro');
        $res.append(quadroResultado(info, [h('dt', {}, 'Tamanho da assinatura'), h('dd', {}, `${cms.length} bytes (espaço reservado: ${prep.espaco})`)]),
          h('div', { class: 'pag-acoes' }, botaoPdf(assinado, 'teste-assinatura-icp.pdf')),
          h('div', { class: 'notice info cert-proximo' },
            h('strong', {}, 'Próximo passo: '), 'baixe o PDF assinado e envie-o ao ', link('https://validar.iti.gov.br/', 'validar.iti.gov.br'),
            ' (o validador oficial do ITI). Anote o resultado: “aprovado” ou a mensagem que aparecer. Abra também o PDF no Adobe Acrobat Reader e veja o painel de assinaturas. A plataforma confere a integridade e a assinatura, mas não a cadeia do certificado nem a revogação.'));
        btnAssinar.textContent = 'Assinar de novo';
      } catch (e) {
        p3.estado('erro');
        falha(e, $res, 'Assinatura do PDF de teste');
      }
      btnAssinar.disabled = false;
    }

    // ---------- teste extra: o Assinador assina o PDF inteiro ----------
    const $resInteiro = h('div', { class: 'cert-res', 'aria-live': 'polite' });
    const btnInteiro = h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => assinarInteiro() }, 'Enviar o PDF inteiro ao Assinador');
    async function assinarInteiro() {
      btnInteiro.disabled = true;
      $resInteiro.innerHTML = '';
      try {
        const pdf = await I.pdfDeTesteSimples();
        $resInteiro.append(RG.ui.carregando('Aguardando a assinatura na janela do Assinador SERPRO…'));
        const r = await I.assinarPdfInteiro(pdf);
        const b = r.bytes;
        $resInteiro.innerHTML = '';
        const ehPdf = b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
        anotar(`PDF inteiro: o Assinador devolveu ${b.length} bytes (${ehPdf ? 'PDF' : 'não é PDF'})`);
        if (ehPdf) {
          const info = await RG.pades.ler(b);
          $resInteiro.append(quadroResultado(info), h('div', { class: 'pag-acoes' }, botaoPdf(b, 'teste-assinatura-pdf-inteiro.pdf')));
        } else {
          const blob = new Blob([b], { type: 'application/pkcs7-signature' });
          $resInteiro.append(h('div', { class: 'notice info' }, `O Assinador devolveu uma assinatura separada do PDF (CMS, ${b.length} bytes), e não um PDF assinado. Para assinar dentro do PDF, a plataforma usa o caminho do passo 3.`),
            h('div', { class: 'pag-acoes' }, h('button', { type: 'button', class: 'btn', onclick: () => RG.download(blob, 'teste-assinatura.p7s') }, 'Baixar a assinatura (.p7s)')));
        }
      } catch (e) { falha(e, $resInteiro, 'PDF inteiro'); }
      btnInteiro.disabled = false;
    }

    // ---------- relatório técnico ----------
    const $rel = h('pre', { class: 'cert-rel' });
    const copiar = h('button', {
      type: 'button', class: 'btn btn-sm',
      onclick: async () => {
        const texto = cabecalho() + '\n' + relatorio.join('\n');
        try { await navigator.clipboard.writeText(texto); RG.toast('Relatório copiado.'); } catch (e) { RG.toast('Não foi possível copiar: selecione o texto e copie com Ctrl+C.', 'erro'); }
      },
    }, 'Copiar o relatório');
    const cabecalho = () => [
      'Teste de certificado digital (Assinador SERPRO)', `Data: ${new Date().toLocaleString('pt-BR')}`, `Endereço: ${location.origin}${location.pathname}`,
      `Navegador: ${navigator.userAgent}`, `Plataforma: ${navigator.platform || '?'}`, `Contexto seguro: ${window.isSecureContext ? 'sim' : 'não'}`,
      `Algoritmo do resumo: ${algEscolhido || I.algoritmoResumo() + ' (automático)'}`].join('\n');

    $app.innerHTML = '';
    $app.append(h('div', { class: 'acesso conf cert' }, h('div', { class: 'acesso-card conf-card cert-card' },
      h('h1', {}, 'Testar meu certificado digital'),
      h('p', { class: 'help' }, 'Esta página confere se o seu certificado digital (A1, A3 em token ou cartão, ou em nuvem, de qualquer autoridade certificadora da ICP-Brasil) assina documentos neste computador pelo ',
        h('strong', {}, 'Assinador SERPRO'), ', programa gratuito do Governo Federal. Nada é gravado nem enviado a servidor: o PDF de teste é montado no seu navegador e assinado pelo Assinador instalado no computador.'),
      h('ol', { class: 'cert-passos' }, p1.li, p2.li, p3.li),
      h('details', { class: 'cert-extra' },
        h('summary', {}, 'Teste extra: o Assinador assina o PDF inteiro'),
        h('p', { class: 'help' }, 'Em vez do resumo, o PDF de teste é enviado ao Assinador, que devolve o arquivo assinado do jeito dele (sem o carimbo da plataforma). Serve para comparar com o passo 3.'),
        h('div', { class: 'pag-acoes' }, btnInteiro), $resInteiro),
      h('details', { class: 'cert-extra' },
        h('summary', {}, 'Opções técnicas e relatório para o suporte'),
        h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Algoritmo do resumo'), selAlg),
        h('p', { class: 'help' }, 'Segundo o SERPRO, no Windows o resumo é SHA-256 (por causa do driver do token) e nos demais sistemas, SHA-512. Troque só se a assinatura voltar sem conferir.'),
        h('div', { class: 'pag-acoes' }, copiar), $rel,
        h('p', { class: 'help' }, 'O relatório não traz o CPF; traz o nome e a autoridade emissora do certificado, o navegador e o resultado de cada passo.')),
      h('p', { class: 'help conf-juridico' }, 'A assinatura com certificado ICP-Brasil é a assinatura eletrônica qualificada (Lei 14.063/2020, art. 4º, III) e vale em qualquer ato. Este teste só confere se o seu certificado funciona com a plataforma; o PDF de teste não tem valor jurídico.'),
      h('p', { class: 'help conf-rodape' }, logado ? h('a', { href: '#/fluxos' }, '← Voltar aos Fluxos') : h('a', { href: '#/' }, N && N.ativo ? 'Entrar no sistema' : '← Voltar ao início')))));
    anotar('Página aberta');
    verificar();
  }

  RG.certificado = { render };
})(window.RG = window.RG || {});
