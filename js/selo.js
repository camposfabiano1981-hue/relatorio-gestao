/*
 * Selo por hash (SHA-256) dos trâmites e dos anexos.
 *
 * Cada trâmite de um processo recebe um selo: o SHA-256 de uma sequência fixa de campos (processo, número do
 * trâmite, ação, autor, instante, destinatários, texto, hash do conteúdo e dos anexos) mais o selo do trâmite
 * anterior. Alterar qualquer campo de um trâmite antigo muda o seu selo e rompe a cadeia dos seguintes, o que
 * qualquer pessoa com acesso ao processo comprova com verificarCadeia().
 *
 * Importante: o selo prova integridade, ordem e vínculo com a conta autenticada de quem assinou (que confirma a
 * senha na hora). Não é assinatura digital ICP-Brasil. Seu valor jurídico depende de ato do município que admita
 * a assinatura eletrônica nas interações internas (Lei nº 14.063/2020, art. 5º).
 */
(function (RG) {
  'use strict';

  const VERSAO = 2;
  const PARTE_BYTES = 700000; // cada parte de um anexo cabe com folga num documento do Firestore (1 MiB)
  const MAX_BYTES = 3000000; // até 5 partes
  const MAX_BYTES_BALANCETE = 10500000; // o balancete montado (js/balancete-montagem.js): até 15 partes
  const enc = new TextEncoder();

  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

  function disponivel() {
    return !!(window.crypto && crypto.subtle && crypto.subtle.digest);
  }

  /** SHA-256 (hexadecimal) de um texto, Uint8Array, ArrayBuffer ou Blob/File. */
  async function sha256(dados) {
    if (!disponivel()) throw new Error('Este navegador não oferece a função de hash (use uma conexão segura, https).');
    let bytes;
    if (typeof dados === 'string') bytes = enc.encode(dados);
    else if (typeof Blob !== 'undefined' && dados instanceof Blob) bytes = new Uint8Array(await dados.arrayBuffer());
    else bytes = dados instanceof Uint8Array ? dados : new Uint8Array(dados);
    return hex(await crypto.subtle.digest('SHA-256', bytes));
  }

  const comoData = (v) => (v instanceof Date ? v : v && typeof v.toDate === 'function' ? v.toDate() : new Date(v));
  const instanteISO = (v) => comoData(v).toISOString();

  /** Identificador estável de um destinatário (usuário ou setor) para o hash: "usuario:<uid>" ou "setor:<id>". */
  const chaveDestino = (p) => `${p.tipo || 'usuario'}:${p.id || p.uid || ''}`;

  /**
   * Texto exato que entra no hash. A ordem e o formato não podem mudar sem trocar VERSAO.
   * t = trâmite com os campos gravados: fluxoId, seq, tipo, uid, nome, cargo, deSetor, instante, para[], copia[],
   * texto, extraJSON, dadosHash, anexos[{sha256}], hashAnterior.
   */
  function conteudoDoSelo(t) {
    return JSON.stringify([
      'RG-SELO', VERSAO,
      t.fluxoId, t.seq, t.tipo,
      t.uid, t.nome, t.cargo || '', t.deSetor || '',
      instanteISO(t.instante),
      (t.para || []).map(chaveDestino),
      (t.copia || []).map(chaveDestino),
      t.texto || '',
      t.extraJSON || '',
      t.dadosHash || '',
      (t.anexos || []).map((a) => a.sha256),
      t.hashAnterior || '',
    ]);
  }

  /** Calcula o selo (hash completo) de um trâmite. */
  const selar = (t) => sha256(conteudoDoSelo(t));

  /** Código curto para leitura humana: 16 primeiros caracteres em quatro grupos (ex.: 3F9A-12BC-77D0-A1E4). */
  function codigo(hash) {
    return String(hash || '').slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, '$1-');
  }

  /**
   * Confere a cadeia de trâmites (ordenados por seq): numeração contínua, hash do conteúdo, selo de cada trâmite
   * recalculado e ligação ao selo anterior. Devolve { ok, itens: [{ seq, ok, problemas[] }] }.
   */
  async function verificarCadeia(tramites) {
    const lista = tramites.slice().sort((a, b) => a.seq - b.seq);
    const itens = [];
    let anterior = '';
    for (let i = 0; i < lista.length; i++) {
      const t = lista[i];
      const problemas = [];
      if (t.seq !== i) problemas.push(`Numeração fora de ordem (esperado ${i}, encontrado ${t.seq}).`);
      if ((t.hashAnterior || '') !== anterior) problemas.push('Não está ligado ao selo do trâmite anterior.');
      if (t.dadosJSON != null && (await sha256(t.dadosJSON)) !== t.dadosHash) problemas.push('O conteúdo guardado não confere com o hash registrado.');
      if (t.dadosJSON == null && t.dadosHash) problemas.push('Falta o conteúdo a que o hash se refere.');
      const recalculado = await selar(t);
      if (recalculado !== t.hash) problemas.push('O selo recalculado é diferente do registrado: o trâmite foi alterado.');
      itens.push({ seq: t.seq, ok: !problemas.length, problemas });
      anterior = t.hash;
    }
    return { ok: itens.every((x) => x.ok), itens };
  }

  /** Lê um arquivo: devolve { bytes, sha256, partes[] } já fatiado para gravação no Firestore. */
  async function prepararArquivo(file, limite) {
    const max = limite || MAX_BYTES;
    if (file.size === 0) throw new Error('O arquivo está vazio.');
    if (file.size > max) throw new Error(`O arquivo tem ${(file.size / 1e6).toFixed(1).replace('.', ',')} MB; o limite é ${String(Math.floor(max / 1e5) / 10).replace('.', ',')} MB. Reduza ou divida o arquivo.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const partes = [];
    for (let i = 0; i < bytes.length; i += PARTE_BYTES) partes.push(bytes.subarray(i, Math.min(i + PARTE_BYTES, bytes.length)));
    return { bytes, sha256: await sha256(bytes), partes };
  }

  /** Junta as partes lidas do servidor e confere o hash registrado. */
  async function montarArquivo(partes, esperado, tipo) {
    const total = partes.reduce((s, p) => s + p.length, 0);
    const bytes = new Uint8Array(total);
    let pos = 0;
    partes.forEach((p) => { bytes.set(p, pos); pos += p.length; });
    const calculado = await sha256(bytes);
    return { blob: new Blob([bytes], { type: tipo || 'application/octet-stream' }), sha256: calculado, confere: !esperado || calculado === esperado };
  }

  RG.selo = { VERSAO, PARTE_BYTES, MAX_BYTES, MAX_BYTES_BALANCETE, disponivel, sha256, selar, codigo, chaveDestino, conteudoDoSelo, instanteISO, verificarCadeia, prepararArquivo, montarArquivo };
})(window.RG = window.RG || {});
