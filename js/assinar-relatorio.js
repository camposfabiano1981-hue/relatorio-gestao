/*
 * Assinatura do relatório de gestão com certificado digital ICP-Brasil, pelo Assinador SERPRO, dentro da plataforma.
 *
 * O PDF do relatório sai em PDF/A-2u (RG.pdfa) com um campo de assinatura reservado para cada signatário (o gestor
 * da declaração e as assinaturas das considerações finais; RG.renderPDFAssinatura). Cada pessoa assina o seu campo no
 * próprio computador, com o próprio certificado (token A3, cartão, A1 ou em nuvem); a assinatura é acrescentada no fim
 * do arquivo (atualização incremental, RG.icp.prepararCampo), de modo que as anteriores continuam válidas. Quem assina
 * baixa o PDF e o envia ao próximo signatário, que abre a página pública #/assinar, escolhe o arquivo e assina o seu.
 * Nada é gravado nem enviado a servidor.
 *
 * RG.assinarRelatorio.dialogo({ gerar, local }) abre o diálogo no editor (gerar() → { bytes, nome, campos });
 * RG.assinarRelatorio.pagina($app) monta a página #/assinar.
 */
(function (RG) {
  'use strict';
  const h = RG.h;

  const TIPOS = { icp: 'ICP-Brasil', govbr: 'gov.br', outro: 'fora da ICP-Brasil' };
  const dh = (d) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const link = (href, texto) => h('a', { href, target: '_blank', rel: 'noopener' }, texto);
  const urlPagina = () => `${location.origin}${location.pathname}#/assinar`;
  const base = (nome) => String(nome || 'Relatorio_Gestao').replace(/\.pdf$/i, '').replace(/_(assinado|para_assinatura)$/i, '');

  /**
   * Painel de assinatura. o = { gerar (opcional, async → { bytes, nome, campos }), local (cidade/UF da assinatura) }.
   * Devolve { el, podeFechar() }.
   */
  function painel(o) {
    o = o || {};
    const I = RG.icp;
    const est = { bytes: null, nome: '', campos: [], info: null, baixado: true, ocupado: false, conectado: false };
    let urlVer = null;

    const $doc = h('div', { class: 'assin-doc' });
    const $assinador = h('div', { class: 'assin-assinador', 'aria-live': 'polite' });
    const $lista = h('div', { class: 'assin-lista' });
    const $msg = h('div', { class: 'assin-msg', 'aria-live': 'polite' });
    const $saida = h('div', { class: 'assin-saida' });

    const secao = (n, titulo, ...filhos) => h('section', { class: 'assin-secao' }, h('h3', {}, h('span', { class: 'assin-n' }, String(n)), titulo), ...filhos);

    // ---------- 1. o documento ----------
    const arquivo = h('input', { type: 'file', accept: 'application/pdf,.pdf', class: 'assin-arquivo', name: 'pdfAssinar' });
    arquivo.addEventListener('change', async () => {
      const f = arquivo.files && arquivo.files[0];
      arquivo.value = '';
      if (!f) return;
      if (est.bytes && !est.baixado && !(await RG.ui.confirmar('O PDF assinado aberto agora ainda não foi baixado. Abrir outro arquivo assim mesmo?', { titulo: 'PDF não baixado', ok: 'Abrir o outro arquivo' }))) return;
      try {
        await carregar(new Uint8Array(await f.arrayBuffer()), f.name, 'arquivo');
        aviso('');
      } catch (e) { aviso(h('div', { class: 'notice warn' }, 'Não foi possível abrir o PDF: ', e.message || String(e))); }
    });
    const btnGerar = o.gerar ? h('button', { type: 'button', class: 'btn', onclick: () => gerar(true) }, 'Gerar de novo') : null;

    async function gerar(denovo) {
      if (denovo && est.info && est.info.assinaturas.length
        && !(await RG.ui.confirmar(['A versão aberta já tem assinaturas. A nova versão começa sem nenhuma, e as assinaturas feitas ficam só no arquivo anterior.',
          'Gere de novo só se o relatório mudou depois das assinaturas.'], { titulo: 'Gerar de novo a versão para assinatura', ok: 'Gerar de novo', perigo: true }))) return;
      $doc.innerHTML = '';
      $doc.append(RG.ui.carregando('Gerando o PDF/A do relatório com os campos de assinatura…'));
      try {
        const r = await o.gerar();
        await carregar(r.bytes, `${r.nome}.pdf`, 'gerado');
        aviso(r.campos && r.campos.length ? '' : h('div', { class: 'notice warn' }, 'O relatório não tem nenhum signatário com nome. Preencha o gestor signatário (Declaração) e as assinaturas (Considerações finais) e gere de novo.'));
      } catch (e) {
        console.error(e);
        $doc.innerHTML = '';
        $doc.append(h('div', { class: 'notice warn' }, 'Não foi possível gerar o PDF: ', e.message || String(e)), h('div', { class: 'pag-acoes' }, btnGerar));
      }
    }

    async function carregar(bytes, nome, origem) {
      if (!(bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new Error('o arquivo não é um PDF.');
      const campos = await I.camposDeAssinatura(bytes);
      const info = await RG.pades.ler(bytes);
      Object.assign(est, { bytes, nome, campos, info, origem: origem || est.origem, baixado: origem ? true : est.baixado });
      desenharDoc();
      desenharLista();
      desenharSaida();
    }

    function desenharDoc() {
      $doc.innerHTML = '';
      if (!est.bytes) {
        $doc.append(h('p', {}, o.gerar ? 'Gerando…' : 'Escolha o PDF do relatório que recebeu para assinar (a versão para assinatura gerada pela plataforma, já assinada ou não por outras pessoas).'));
      } else {
        const n = est.campos.filter((c) => c.assinado).length;
        $doc.append(h('dl', { class: 'campos-doc' },
          h('dt', {}, 'Arquivo'), h('dd', {}, est.origem === 'gerado' ? `${est.nome} (versão para assinatura gerada agora)` : est.nome),
          h('dt', {}, 'Tamanho'), h('dd', {}, kb(est.bytes.length)),
          h('dt', {}, 'Assinaturas'), h('dd', {}, est.campos.length ? `${n} de ${est.campos.length}` : String(est.info ? est.info.assinaturas.length : 0))));
      }
      $doc.append(h('div', { class: 'pag-acoes assin-acoes-doc' },
        est.bytes ? btnGerar : null,
        h('label', { class: 'btn assin-escolher' }, o.gerar ? 'Continuar um PDF já assinado…' : 'Escolher o PDF…', arquivo)));
    }

    // ---------- 2. o Assinador SERPRO ----------
    const tentar = () => h('button', { type: 'button', class: 'btn small', onclick: () => verificar() }, 'Tentar de novo');
    async function verificar() {
      est.conectado = false;
      desenharLista();
      $assinador.innerHTML = '';
      $assinador.append(RG.ui.carregando('Procurando o Assinador SERPRO neste computador…'));
      if (!I.conectado()) {
        const aberto = await I.assinadorAberto();
        if (!aberto) {
          $assinador.innerHTML = '';
          $assinador.append(h('div', { class: 'notice warn' },
            h('strong', {}, 'O Assinador SERPRO não respondeu neste computador. '),
            'Abra o Assinador (o ícone fica perto do relógio do Windows) e clique em “Tentar de novo”. Se ainda não o tem, baixe-o em ', link(I.DOWNLOAD, 'artefatos-assinador.serpro.gov.br'),
            ' (gratuito; a instalação pede permissão de administrador). Se o navegador perguntar sobre o acesso à rede local, clique em Permitir.',
            h('div', { class: 'pag-acoes' }, tentar(), link('#/certificado', 'Testar meu certificado'))));
          return;
        }
        try {
          await I.conectar();
        } catch (e) {
          $assinador.innerHTML = '';
          $assinador.append(h('div', { class: 'notice warn' },
            h('strong', {}, 'O Assinador está aberto, mas o navegador ainda não autorizou a conexão segura com ele. '),
            'Clique em ', link(I.URL_VERIFICA, 'Autorizar o Assinador'), ' (abre uma nova aba); se não resolver, abra ', link(I.URL_AUTORIZA, I.URL_AUTORIZA),
            ' e, no aviso de conexão não particular, clique em “Avançado” e “Continuar para 127.0.0.1”. Depois volte aqui e clique em “Tentar de novo”.',
            h('div', { class: 'pag-acoes' }, tentar())));
          return;
        }
      }
      est.conectado = true;
      $assinador.innerHTML = '';
      $assinador.append(h('p', { class: 'assin-ok' }, '✔ Assinador SERPRO conectado. O certificado (token, cartão, A1 ou em nuvem) é escolhido na janela do próprio Assinador.'));
      desenharLista();
    }

    // ---------- 3. os signatários ----------
    const assinaturaDo = (c) => (c.byteRange && est.info ? est.info.assinaturas.find((a) => a.byteRange.join() === c.byteRange.join()) : null);

    function situacao(c) {
      if (!c.assinado) return h('span', { class: 'assin-pend' }, 'Aguardando a assinatura');
      const a = assinaturaDo(c);
      if (!a || a.erro) return h('span', { class: 'aviso-inline' }, 'Assinado, mas a plataforma não conseguiu ler a assinatura', a && a.erro ? ` (${a.erro})` : '', '.');
      const problemas = [];
      if (a.integra === false) problemas.push('o conteúdo assinado não confere');
      if (a.verificada === false) problemas.push('a assinatura não confere com o certificado');
      if (c.pessoa && I.chaveNome(a.nome) && I.chaveNome(a.nome) !== I.chaveNome(c.pessoa)) problemas.push(`o certificado é de ${a.nome}`);
      if (a.tipo !== 'icp') problemas.push(`certificado ${TIPOS[a.tipo] || a.tipo}`);
      return h('span', { class: 'assin-feita' },
        h('span', { class: problemas.length ? 'aviso-inline' : 'assin-ok' }, problemas.length ? '⚠ ' : '✔ '),
        `Assinado por ${a.nome || a.nomePdf || '—'}${a.tipo === 'icp' ? ' (ICP-Brasil)' : ''} em ${dh(a.quando)}`,
        problemas.length ? h('span', { class: 'aviso-inline' }, ` · ${problemas.join('; ')}`) : null);
    }

    function desenharLista() {
      $lista.innerHTML = '';
      if (!est.bytes) { $lista.append(h('p', { class: 'help' }, 'Os signatários aparecem depois que o PDF for gerado ou escolhido.')); return; }
      if (!est.campos.length) {
        $lista.append(h('div', { class: 'notice warn' }, 'Este PDF não tem campos de assinatura reservados pela plataforma. Use a versão para assinatura gerada no relatório (botão “Assinar (ICP-Brasil)” no editor) e as assinaturas feitas nela.'));
      } else {
        $lista.append(h('table', { class: 'assin-tab' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Signatário'), h('th', {}, 'Situação'), h('th', {}, ''))),
          h('tbody', {}, est.campos.map((c) => h('tr', { 'data-campo': c.nome },
            h('td', {}, h('strong', {}, c.pessoa || c.nome), c.cargo ? h('div', { class: 'help' }, c.cargo) : null),
            h('td', {}, situacao(c)),
            h('td', { class: 'assin-acao' }, c.assinado ? null : h('button', {
              type: 'button', class: 'btn primary small', disabled: !est.conectado || est.ocupado || null,
              title: est.conectado ? '' : 'Conecte o Assinador SERPRO (passo 2) para assinar.',
              onclick: () => assinar(c),
            }, 'Assinar')))))));
        $lista.append(h('p', { class: 'help' }, 'Cada pessoa assina só o seu campo, uma vez: a assinatura digital vale para o relatório inteiro, inclusive a declaração de veracidade. O carimbo da assinatura aparece acima da última linha de assinatura com o nome da pessoa.'));
      }
      const usadas = new Set(est.campos.filter((c) => c.byteRange).map((c) => c.byteRange.join()));
      const outras = est.info ? est.info.assinaturas.filter((a) => !usadas.has(a.byteRange.join())) : [];
      if (outras.length) {
        $lista.append(h('div', { class: 'notice info' }, h('strong', {}, 'Outras assinaturas no arquivo: '),
          outras.map((a) => `${a.nome || a.nomePdf || 'não identificada'} (${dh(a.quando)})`).join('; '), '.'));
      }
    }

    function aviso(conteudo) {
      $msg.innerHTML = '';
      if (conteudo) $msg.append(conteudo);
    }

    async function assinar(c) {
      est.ocupado = true;
      desenharLista();
      aviso(RG.ui.carregando('Preparando o PDF para a assinatura…'));
      try {
        const novo = await I.assinarCampo(est.bytes, c, {
          motivo: 'Relatório de Gestão – Anexo II (Prestação de Contas Anual)',
          local: o.local || '',
          antesDeAssinar: () => aviso(RG.ui.carregando('Aguardando a assinatura na janela do Assinador SERPRO: escolha o certificado e digite o PIN ou a senha…')),
        });
        const info = await RG.pades.ler(novo);
        const a = info.assinaturas[info.assinaturas.length - 1];
        if (!a || a.erro || a.integra !== true || a.verificada === false) {
          throw new Error('A assinatura voltou do Assinador, mas não confere com o PDF, e foi descartada. Tente de novo; se continuar, use a página “Testar meu certificado digital” e envie o relatório técnico ao suporte.');
        }
        if (c.pessoa && I.chaveNome(a.nome) !== I.chaveNome(c.pessoa)) {
          const manter = await RG.ui.confirmar([
            h('p', {}, 'O certificado usado é de ', h('strong', {}, a.nome || 'outra pessoa'), ', e este campo é de ', h('strong', {}, c.pessoa), '.'),
            'Se foi engano, descarte e assine com o certificado certo. Mantenha só se for a mesma pessoa (por exemplo, com o nome completo no certificado).'],
          { titulo: 'Certificado de outra pessoa?', ok: 'Manter a assinatura', cancelar: 'Descartar' });
          if (!manter) { aviso(h('div', { class: 'notice info' }, 'A assinatura foi descartada. O PDF continua como antes.')); return; }
        }
        est.baixado = false;
        await carregar(novo, est.nome);
        const faltam = est.campos.filter((x) => !x.assinado).length;
        aviso(h('div', { class: 'notice info' }, h('strong', {}, `✔ Assinado por ${a.nome || c.pessoa}. `),
          faltam ? `Baixe o PDF assinado e envie-o ao próximo signatário (faltam ${faltam}).` : 'Todas as assinaturas foram feitas. Baixe o PDF assinado.'));
      } catch (e) {
        if (e && e.cancelado) aviso(h('div', { class: 'notice warn' }, 'Você cancelou na janela do Assinador. Clique em “Assinar” para tentar de novo.'));
        else {
          console.error(e);
          aviso(h('div', { class: 'notice warn' }, h('strong', {}, 'Não foi possível assinar. '),
            e && e.resposta ? `O Assinador SERPRO informou: ${e.message}` : (e && e.message) || String(e),
            h('div', { class: 'help' }, 'Confira se o token ou o cartão está conectado e se o PIN está correto.')));
        }
      } finally {
        est.ocupado = false;
        desenharLista();
      }
    }

    // ---------- 4. baixar e enviar ----------
    function desenharSaida() {
      $saida.innerHTML = '';
      if (!est.bytes) return;
      const total = est.campos.length;
      const feitas = est.campos.filter((c) => c.assinado).length;
      const nome = `${base(est.nome)}_${feitas ? 'assinado' : 'para_assinatura'}.pdf`;
      const blob = new Blob([est.bytes], { type: 'application/pdf' });
      if (urlVer) URL.revokeObjectURL(urlVer);
      urlVer = URL.createObjectURL(blob);
      $saida.append(h('div', { class: 'pag-acoes' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => { RG.download(blob, nome); est.baixado = true; } },
          feitas ? `Baixar o PDF assinado (${feitas} de ${total})` : 'Baixar a versão para assinatura'),
        h('a', { class: 'btn', href: urlVer, target: '_blank', rel: 'noopener' }, 'Ver o PDF')));
      if (total && feitas === total) {
        $saida.append(h('div', { class: 'notice info' }, h('strong', {}, '✔ Todas as assinaturas foram feitas. '),
          'Antes de enviar ao TCE-MS, confira o arquivo no ', link('https://validar.iti.gov.br/', 'validar.iti.gov.br'),
          ' (validador oficial do ITI), que confere também a cadeia e a revogação dos certificados. Não abra e salve o PDF em outro programa: isso pode invalidar as assinaturas.'));
      } else if (total) {
        $saida.append(h('div', { class: 'notice info assin-proximo' }, h('strong', {}, 'Para os outros signatários: '),
          'envie o PDF baixado (por e-mail, por exemplo). Cada um abre a página ', link(urlPagina(), urlPagina()),
          ' no computador com o Assinador SERPRO e o próprio certificado, escolhe o arquivo, assina o seu campo e baixa o PDF de novo.',
          h('div', { class: 'pag-acoes' }, h('button', {
            type: 'button', class: 'btn small',
            onclick: async () => { try { await navigator.clipboard.writeText(urlPagina()); RG.toast('Endereço copiado.'); } catch (e) { RG.toast('Não foi possível copiar: selecione o endereço e copie com Ctrl+C.', 'erro'); } },
          }, 'Copiar o endereço da página'))));
      }
    }

    const el = h('div', { class: 'assin-painel' },
      secao(1, 'O documento', $doc),
      secao(2, 'O Assinador SERPRO', $assinador),
      secao(3, 'Os signatários', $lista, $msg),
      secao(4, 'Baixar e enviar', $saida),
      h('p', { class: 'help conf-juridico' }, 'O PDF é PDF/A-2u (o texto pode ser pesquisado e copiado), o formato de arquivamento exigido para a prestação de contas. A assinatura com certificado ICP-Brasil é a assinatura eletrônica qualificada (Lei 14.063/2020, art. 4º, III) e atende ao art. 10, § 1º, da Resolução TCE-MS nº 273/2025 (redação da Res. 283/2026). A plataforma confere a integridade e a assinatura de cada certificado, mas não a cadeia nem a revogação: a validação oficial é a do validar.iti.gov.br. Nada é gravado nem enviado a servidor.'));

    desenharDoc();
    desenharLista();
    verificar();
    if (o.gerar) gerar(false);
    return {
      el,
      podeFechar: () => !est.bytes || est.baixado,
      estado: () => est,
    };
  }

  /** Diálogo do editor do relatório. o = { gerar, local }. */
  async function dialogo(o) {
    const p = painel(o);
    const perguntaFechar = () => RG.ui.confirmar('O PDF assinado ainda não foi baixado. Fechar e perder as assinaturas feitas agora?', { titulo: 'PDF assinado não baixado', ok: 'Fechar sem baixar', perigo: true });
    await RG.ui.dialogo({
      titulo: 'Assinar o relatório com certificado digital (ICP-Brasil)',
      largo: true,
      classe: 'dlg-assinar',
      corpo: [p.el],
      botoes: [{ rotulo: 'Fechar', acao: async (btn, form, dlg) => { if (p.podeFechar() || await perguntaFechar()) dlg.close(); } }],
      aoAbrir: (form, dlg) => {
        dlg.addEventListener('cancel', (e) => {
          if (p.podeFechar()) return;
          e.preventDefault();
          perguntaFechar().then((ok) => { if (ok) dlg.close(); });
        });
      },
    });
  }

  /** Página pública #/assinar (sem login, nos dois modos): para os signatários que recebem o PDF. */
  function pagina($app) {
    document.title = 'Assinar o relatório de gestão (ICP-Brasil)';
    const N = RG.nuvem;
    const p = painel({});
    const sair = (e) => { if (!p.podeFechar()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', sair);
    window.addEventListener('hashchange', function fora() { window.removeEventListener('beforeunload', sair); window.removeEventListener('hashchange', fora); });
    $app.innerHTML = '';
    $app.append(h('div', { class: 'acesso conf cert' }, h('div', { class: 'acesso-card conf-card cert-card assin-card' },
      h('h1', {}, 'Assinar o relatório de gestão com certificado digital'),
      h('p', { class: 'help' }, 'Para quem recebeu o PDF do relatório de gestão para assinar. Escolha o arquivo, confira o seu nome na lista e clique em “Assinar”: o ',
        h('strong', {}, 'Assinador SERPRO'), ' (programa gratuito do Governo Federal, instalado no seu computador) pede o certificado digital e o PIN. Depois, baixe o PDF assinado e envie-o de volta ou ao próximo signatário.'),
      p.el,
      h('p', { class: 'help conf-rodape' }, h('a', { href: '#/certificado' }, 'Testar meu certificado digital'), ' · ', h('a', { href: '#/' }, N && N.ativo ? 'Entrar no sistema' : '← Voltar ao início')))));
  }

  RG.assinarRelatorio = { painel, dialogo, pagina };
})(window.RG = window.RG || {});
