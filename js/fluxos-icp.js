/*
 * Fluxos – assinatura do balancete montado com certificado digital ICP-Brasil (Assinador SERPRO), dentro da plataforma.
 *
 * Na montagem (js/balancete-montagem.js) cada pessoa que assina ganha, no PDF, um campo de assinatura na última folha
 * reservada para ela e campos de texto vazios (somente leitura) nas demais folhas reservadas. Ao assinar com o
 * certificado, a mesma revisão do PDF preenche esses campos com o carimbo pessoal ("Assinado digitalmente (ICP-Brasil)")
 * e assina o campo de assinatura (RG.icp.assinarComCarimbos): um PIN do token para todas as folhas. Cada assinatura é
 * acrescentada ao fim do arquivo (atualização incremental), então as anteriores continuam válidas.
 *
 * No servidor, cada versão assinada é um anexo (versaoDe = o balancete, base = a versão anterior, delta = true) que
 * guarda só o que a assinatura acrescentou; RG.fluxos.lerAnexo junta as partes e confere o SHA-256 do arquivo inteiro.
 * O trâmite "assinatura" (com a senha do sistema) registra o código de conferência impresso no carimbo e sela a versão.
 *
 * RG.fluxosIcp = { disponivel, assinar, versaoAtual }
 */
(function (RG) {
  'use strict';

  const F = () => RG.fluxos;
  const A = () => RG.assinaturas;
  const I = () => RG.icp;

  class ErroAssinador extends Error {
    constructor(tipo, msg) { super(msg); this.tipo = tipo; }
  }

  /**
   * A pessoa pode assinar este documento com certificado? Devolve { campos, reservas } ou { motivo } (texto) quando não
   * há lugar reservado para ela com certificado.
   */
  function disponivel(a, uid) {
    if (!a || !RG.balancete || !RG.icp) return { motivo: 'indisponível' };
    if (a.delta) return { motivo: 'Esta é uma versão já assinada com certificado. Assine no balancete (o original), que a plataforma continua a partir da última versão.' };
    const reservas = RG.balancete.reservasDe(a, uid);
    if (!reservas.length) return { motivo: '' };
    const campos = RG.balancete.camposIcpDe(a, uid);
    if (!campos) return { motivo: 'Este balancete foi montado antes de a plataforma reservar os campos do certificado digital. Para assinar com o certificado, monte o balancete de novo (Anexos › “Montar o balancete…”).' };
    return { campos, reservas };
  }

  /** Última versão assinada com certificado do documento (ou null). */
  function versaoAtual(arquivos, raizId) {
    const l = F().cadeiaIcp(arquivos, raizId);
    return l.length ? l[l.length - 1] : null;
  }

  /** Confere se o Assinador SERPRO está aberto e conectado (lança ErroAssinador com o motivo). */
  async function conectarAssinador() {
    if (I().conectado()) return;
    if (!(await I().assinadorAberto())) throw new ErroAssinador('fechado', 'O Assinador SERPRO não respondeu neste computador.');
    try { await I().conectar(); } catch (e) { throw new ErroAssinador('autorizar', 'O Assinador está aberto, mas o navegador ainda não autorizou a conexão segura com ele.'); }
  }

  /**
   * Assina o balancete com o certificado digital.
   * o = { fluxo () => processo atual, raiz (anexo do balancete), arquivos () => anexos atuais, usuario, papel, cargo,
   *   carimbo (carimbo pessoal), senha, setores, competencia, progresso (texto), confirmar ([conteúdo], opções) => bool }.
   * Devolve { codigo, hash, versao, assinatura } ou null se a pessoa descartou a assinatura.
   */
  async function assinar(o) {
    const u = o.usuario;
    const raiz = o.raiz;
    const disp = disponivel(raiz, u.uid);
    if (!disp.campos) throw new Error(disp.motivo || 'Não há lugar reservado para o seu carimbo neste balancete.');
    const prog = o.progresso || (() => {});

    prog('Conferindo a sua senha…');
    if (!o.senha) throw new Error('Informe a sua senha do sistema (ela assina o trâmite).');
    await RG.nuvem.confirmarSenha(o.senha);

    prog('Procurando o Assinador SERPRO neste computador…');
    await conectarAssinador();

    prog('Lendo a última versão do balancete…');
    const base = versaoAtual(o.arquivos(), raiz.id) || raiz;
    const lido = await F().lerAnexo(o.fluxo().id, base);
    if (!lido.confere) throw new Error('O arquivo guardado não confere com o hash registrado; avise o contador antes de assinar.');
    const bytesBase = new Uint8Array(await lido.blob.arrayBuffer());
    const campo = (await I().camposDeAssinatura(bytesBase)).find((c) => c.nome === disp.campos.assinatura);
    if (!campo) throw new Error('O campo da sua assinatura não foi encontrado no PDF. Monte o balancete de novo.');
    if (campo.assinado) throw new Error('O seu campo de assinatura já tem uma assinatura com certificado digital neste balancete.');

    // o carimbo, encaixado em cada lugar reservado, como na assinatura com a senha (marcas do processo)
    const doc = await window.PDFLib.PDFDocument.load(bytesBase, { updateMetadata: false });
    const n = doc.getPageCount();
    const tam = A().tamCarimboPessoal(o.carimbo, { icp: true });
    const pos = disp.reservas.filter((q) => q.p < n).map((q) => RG.balancete.encaixar(q, tam));
    if (!pos.length) throw new Error('Os lugares reservados não estão nas folhas deste PDF.');
    const codigo = A().novoCodigo();

    prog('Preparando o PDF para a assinatura…');
    const comp = o.competencia ? `${o.competencia.slice(5)}/${o.competencia.slice(0, 4)}` : '';
    const res = await I().assinarComCarimbos(bytesBase, {
      campo: disp.campos.assinatura, carimbos: disp.campos.carimbos, carimbo: o.carimbo, codigo,
      valor: `Assinado digitalmente (ICP-Brasil) por ${u.nome}${o.papel ? ` – ${o.papel}` : ''}`,
      motivo: `Balancete${comp ? ' ' + comp : ''}${o.papel ? ` – ${o.papel}` : ''}`.slice(0, 120),
      antesDeAssinar: () => prog('Aguardando a assinatura na janela do Assinador SERPRO: escolha o certificado e digite o PIN ou a senha…'),
    });

    prog('Conferindo a assinatura…');
    const info = await RG.pades.ler(res.bytes);
    const ass = info.assinaturas[info.assinaturas.length - 1];
    if (!ass || ass.erro || ass.integra !== true || ass.verificada === false) {
      throw new Error('A assinatura voltou do Assinador, mas não confere com o PDF, e foi descartada. Tente de novo; se continuar, use a página “Testar meu certificado digital” e envie o relatório técnico ao suporte.');
    }
    const problemas = [];
    if (I().chaveNome(ass.nome) && I().chaveNome(ass.nome) !== I().chaveNome(u.nome)) problemas.push(['O certificado usado é de ', RG.h('strong', {}, ass.nome), `, e quem está assinando na plataforma é ${u.nome}.`]);
    if (ass.tipo !== 'icp') problemas.push('O certificado não parece ser da ICP-Brasil.');
    if (problemas.length && o.confirmar) {
      const manter = await o.confirmar(problemas.map((p) => RG.h('p', {}, p)).concat(['Se foi engano, descarte e assine com o certificado certo. Mantenha só se for a mesma pessoa (por exemplo, com o nome completo no certificado).']),
        { titulo: 'Conferir o certificado', ok: 'Manter a assinatura', cancelar: 'Descartar' });
      if (!manter) return null;
    }

    // ninguém pode ter assinado com certificado no meio tempo (a versão nova continua a que foi lida)
    prog('Enviando a versão assinada ao servidor…');
    const atuais = await F().lerArquivos(o.fluxo().id);
    const ultima = versaoAtual(atuais, raiz.id) || raiz;
    if (ultima.id !== base.id) throw new Error('Outra pessoa assinou o balancete com certificado enquanto você assinava. A sua assinatura foi descartada: abra o documento de novo e assine a versão atual.');
    const num = F().cadeiaIcp(atuais, raiz.id).length + 1;
    const versao = await F().anexarVersaoIcp(o.fluxo().id, o.fluxo(), {
      raiz, base, bytesBase, bytes: res.bytes,
      arquivo: `${String(raiz.arquivo || 'balancete.pdf').replace(/\.pdf$/i, '')}-assinado-icp-${num}.pdf`,
      icp: RG.pades.sintese(info),
    });

    prog('Registrando a assinatura no processo…');
    const dados = {
      arquivo: raiz, papel: o.papel, cargo: o.cargo, carimbo: o.carimbo, pos: pos[0], mais: pos.slice(1),
      senhaConfirmada: true, setores: o.setores || [], codigo, versao,
      icp: { versao: versao.id, campo: disp.campos.assinatura, titular: ass.nome || '', emissor: ass.emissor || '', alg: ass.resumoAlg || '', sha256: versao.sha256, tamanho: versao.tamanho },
    };
    let r;
    try {
      try { r = await F().assinarDocumento(o.fluxo(), dados); } catch (e) {
        // o processo mudou enquanto a pessoa digitava o PIN (alguém o abriu, por exemplo): tenta de novo com a versão atual
        if (!/alterado por outra pessoa/.test(e.message || '')) throw e;
        const f2 = await F().lerFluxo(o.fluxo().id);
        r = await F().assinarDocumento(f2, dados);
      }
    } catch (e) {
      try { await F().removerAnexo(o.fluxo().id, versao); } catch (e2) { /* fica sem selo; o autor pode removê-la */ }
      throw e;
    }
    return { codigo, hash: r.hash, versao, assinatura: ass };
  }

  RG.fluxosIcp = { disponivel, assinar, versaoAtual, conectarAssinador, ErroAssinador };
})(window.RG = window.RG || {});
