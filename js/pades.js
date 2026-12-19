/*
 * Leitura das assinaturas digitais de um PDF (PAdES / PKCS#7), feita no navegador, para a versão assinada
 * no gov.br ou com certificado ICP-Brasil que é juntada a um processo dos Fluxos.
 *
 * Para cada assinatura encontrada (/ByteRange + /Contents): quem assinou (nome do certificado, sem o CPF), a
 * autoridade emissora, a data, se o resumo (messageDigest) confere com o conteúdo coberto, se a assinatura
 * matemática confere com a chave do certificado (RSA e ECDSA, pelo crypto.subtle) e se cobre o arquivo inteiro.
 * NÃO confere a cadeia até a raiz nem a revogação: a validação oficial é a do validar.iti.gov.br.
 *
 * RG.pades.ler(bytes) → Promise<{ assinaturas: [...], tamanho }>; RG.pades.resumo(info) → elemento HTML.
 */
(function (RG) {
  'use strict';
  const h = RG.h;

  // ---------- DER / BER ----------

  /** Lê um elemento TLV a partir de `pos`. Aceita comprimento indefinido (BER) nos construídos. */
  function tlv(b, pos, fim) {
    if (pos + 2 > fim) throw new Error('fim inesperado');
    const ini = pos;
    const t = b[pos++];
    let tag = t & 0x1f;
    if (tag === 0x1f) { tag = 0; let c; do { c = b[pos++]; tag = tag * 128 + (c & 0x7f); } while (c & 0x80); }
    const cons = !!(t & 0x20);
    const cls = t >> 6;
    let len = b[pos++];
    let indef = false;
    if (len === 0x80) indef = true;
    else if (len & 0x80) {
      const n = len & 0x7f;
      if (n > 4) throw new Error('comprimento grande demais');
      len = 0;
      for (let i = 0; i < n; i++) len = len * 256 + b[pos++];
    }
    const no = { t, tag, cls, cons, ini, cIni: pos, indef };
    if (indef) {
      if (!cons) throw new Error('comprimento indefinido em primitivo');
      no.kids = [];
      let p = pos;
      while (p < fim && !(b[p] === 0 && b[p + 1] === 0)) { const k = tlv(b, p, fim); no.kids.push(k); p = k.fim; }
      no.cFim = p; no.fim = p + 2;
    } else {
      no.cFim = pos + len; no.fim = pos + len;
      if (no.fim > fim) throw new Error('elemento além do fim');
      if (cons) {
        no.kids = [];
        let p = pos;
        while (p < no.cFim) { const k = tlv(b, p, no.cFim); no.kids.push(k); p = k.fim; }
      }
    }
    return no;
  }
  const conteudo = (b, n) => b.subarray(n.cIni, n.cFim);
  const bruto = (b, n) => b.subarray(n.ini, n.fim);

  function oid(b, n) {
    const c = conteudo(b, n);
    if (!c.length) return '';
    const r = [Math.floor(c[0] / 40), c[0] % 40];
    let v = 0;
    for (let i = 1; i < c.length; i++) { v = v * 128 + (c[i] & 0x7f); if (!(c[i] & 0x80)) { r.push(v); v = 0; } }
    return r.join('.');
  }

  function texto(b, n) {
    const c = conteudo(b, n);
    if (n.tag === 0x1e) { let s = ''; for (let i = 0; i + 1 < c.length; i += 2) s += String.fromCharCode(c[i] * 256 + c[i + 1]); return s; }
    if (n.tag === 0x0c) { try { return new TextDecoder('utf-8').decode(c); } catch (e) { /* segue */ } }
    let s = ''; for (let i = 0; i < c.length; i++) s += String.fromCharCode(c[i]); return s;
  }

  /** UTCTime / GeneralizedTime → Date. */
  function tempo(b, n) {
    const s = texto(b, n);
    const ano2 = n.tag === 0x17; // UTCTime: ano com 2 dígitos; GeneralizedTime: 4
    const m = new RegExp('^(\\d{' + (ano2 ? 2 : 4) + '})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(\\d{2})?(?:[.,]\\d+)?(Z|[+-]\\d{4})?$').exec(s);
    if (!m) return null;
    let ano = +m[1];
    if (m[1].length === 2) ano += ano < 50 ? 2000 : 1900;
    let ms = Date.UTC(ano, +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    if (m[7] && m[7] !== 'Z') { const sg = m[7][0] === '-' ? -1 : 1; ms -= sg * (+m[7].slice(1, 3) * 60 + +m[7].slice(3, 5)) * 60000; }
    return new Date(ms);
  }

  /** Name (RDNSequence) → { CN, O, OU: [] }. */
  function nome(b, n) {
    const r = { CN: '', O: '', OU: [] };
    (n.kids || []).forEach((set) => (set.kids || []).forEach((atv) => {
      if (!atv.kids || atv.kids.length < 2) return;
      const id = oid(b, atv.kids[0]);
      const v = texto(b, atv.kids[1]);
      if (id === '2.5.4.3' && !r.CN) r.CN = v;
      else if (id === '2.5.4.10' && !r.O) r.O = v;
      else if (id === '2.5.4.11') r.OU.push(v);
    }));
    return r;
  }

  const igual = (a, c) => a.length === c.length && a.every((x, i) => x === c[i]);

  // ---------- certificados ----------

  function certificado(b, n) {
    const tbs = n.kids[0];
    let i = 0;
    if (tbs.kids[0].cls === 2 && tbs.kids[0].tag === 0) i = 1; // [0] versão
    const serial = conteudo(b, tbs.kids[i]);
    const emissorNo = tbs.kids[i + 2];
    const validade = tbs.kids[i + 3];
    const titularNo = tbs.kids[i + 4];
    const spki = tbs.kids[i + 5];
    let ski = null;
    const ext = tbs.kids.find((k) => k.cls === 2 && k.tag === 3);
    if (ext && ext.kids && ext.kids[0]) {
      (ext.kids[0].kids || []).forEach((e) => {
        if (e.kids && oid(b, e.kids[0]) === '2.5.29.14') {
          try { const oct = e.kids[e.kids.length - 1]; const in1 = tlv(b, oct.cIni, oct.cFim); ski = conteudo(b, in1); } catch (er) { /* ignora */ }
        }
      });
    }
    const algChave = oid(b, spki.kids[0].kids[0]);
    const curva = spki.kids[0].kids[1] && spki.kids[0].kids[1].tag === 6 ? oid(b, spki.kids[0].kids[1]) : '';
    return {
      serial, emissorBruto: bruto(b, emissorNo), emissor: nome(b, emissorNo), titular: nome(b, titularNo),
      validoDe: tempo(b, validade.kids[0]), validoAte: tempo(b, validade.kids[1]),
      spki: bruto(b, spki), algChave, curva, ski,
    };
  }

  // ---------- algoritmos ----------

  const RESUMOS = {
    '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512',
  };
  const RSA_COM = {
    '1.2.840.113549.1.1.5': 'SHA-1', '1.2.840.113549.1.1.11': 'SHA-256', '1.2.840.113549.1.1.12': 'SHA-384', '1.2.840.113549.1.1.13': 'SHA-512',
  };
  const ECDSA_COM = {
    '1.2.840.10045.4.1': 'SHA-1', '1.2.840.10045.4.3.2': 'SHA-256', '1.2.840.10045.4.3.3': 'SHA-384', '1.2.840.10045.4.3.4': 'SHA-512',
  };
  const CURVAS = { '1.2.840.10045.3.1.7': ['P-256', 32], '1.3.132.0.34': ['P-384', 48], '1.3.132.0.35': ['P-521', 66] };

  /** ECDSA-Sig-Value (DER) → r||s de tamanho fixo, como o WebCrypto espera. */
  function ecdsaBruta(sig, tam) {
    const n = tlv(sig, 0, sig.length);
    const r = new Uint8Array(tam * 2);
    [0, 1].forEach((i) => {
      let v = conteudo(sig, n.kids[i]);
      while (v.length > tam && v[0] === 0) v = v.subarray(1);
      r.set(v, tam * (i + 1) - v.length);
    });
    return r;
  }

  async function conferirAssinatura(cert, algAss, resumoAlg, dadosAssinados, sig) {
    const sub = window.crypto && window.crypto.subtle;
    if (!sub) return null;
    try {
      if (cert.algChave === '1.2.840.113549.1.1.1') { // RSA
        const hashRsa = RSA_COM[algAss] || (algAss === '1.2.840.113549.1.1.1' ? resumoAlg : null);
        if (!hashRsa) return null; // RSA-PSS e outros: não conferidos aqui
        const k = await sub.importKey('spki', cert.spki, { name: 'RSASSA-PKCS1-v1_5', hash: hashRsa }, false, ['verify']);
        return await sub.verify('RSASSA-PKCS1-v1_5', k, sig, dadosAssinados);
      }
      if (cert.algChave === '1.2.840.10045.2.1') { // EC
        const c = CURVAS[cert.curva];
        const hashEc = ECDSA_COM[algAss] || resumoAlg;
        if (!c || !hashEc) return null;
        const k = await sub.importKey('spki', cert.spki, { name: 'ECDSA', namedCurve: c[0] }, false, ['verify']);
        return await sub.verify({ name: 'ECDSA', hash: hashEc }, k, ecdsaBruta(sig, c[1]), dadosAssinados);
      }
    } catch (e) { return null; }
    return null;
  }

  // ---------- PDF ----------

  function latin1(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return s;
  }

  function hexBytes(s) {
    const l = s.replace(/[^0-9A-Fa-f]/g, '');
    const r = new Uint8Array(l.length >> 1);
    for (let i = 0; i < r.length; i++) r[i] = parseInt(l.substr(i * 2, 2), 16);
    return r;
  }

  /** Data do PDF (D:AAAAMMDDHHmmSS+hh'mm') → Date. */
  function dataPdf(s) {
    const m = /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?/.exec(s || '');
    if (!m) return null;
    let ms = Date.UTC(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0, +m[6] || 0);
    if (m[7] === '+' || m[7] === '-') ms -= (m[7] === '-' ? -1 : 1) * ((+m[8] || 0) * 60 + (+m[9] || 0)) * 60000;
    return new Date(ms);
  }

  /** Texto de uma string literal do PDF logo após a chave (simplificado: sem escapes octais). */
  function valorDic(dic, chave) {
    const m = new RegExp('/' + chave + '\\s*\\(((?:\\\\.|[^\\\\)])*)\\)').exec(dic);
    return m ? m[1].replace(/\\(.)/g, '$1') : '';
  }

  /** Lê as assinaturas de um PDF. */
  async function ler(entrada) {
    const b = entrada instanceof Uint8Array ? entrada : new Uint8Array(entrada);
    const s = latin1(b);
    const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
    const vistos = new Set();
    const assinaturas = [];
    let m;
    while ((m = re.exec(s))) {
      const br = [+m[1], +m[2], +m[3], +m[4]];
      const chave = br.join(',');
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      const a = { byteRange: br, cobreTudo: br[0] === 0 && br[2] + br[3] === b.length, integra: null, verificada: null, nome: '', emissor: '', orgEmissor: '', tipo: 'outro', quando: null, carimboTempo: false, erro: '' };
      try {
        if (br[0] + br[1] > br[2] || br[2] + br[3] > b.length) throw new Error('intervalo assinado inválido');
        const hex = s.slice(br[0] + br[1], br[2]);
        if (!/^\s*</.test(hex)) throw new Error('assinatura fora do lugar esperado');
        // dicionário da assinatura: do "obj" anterior ao "endobj" seguinte (para SubFilter, M, Name)
        const iniDic = Math.max(s.lastIndexOf(' obj', m.index), 0);
        const fimDic = s.indexOf('endobj', m.index);
        const dic = s.slice(iniDic, fimDic > 0 ? fimDic : m.index + 4000).replace(/<[0-9A-Fa-f\s]{200,}>/, '<…>');
        const sf = /\/SubFilter\s*\/([A-Za-z0-9.#_-]+)/.exec(dic);
        a.subFilter = sf ? sf[1] : '';
        a.quando = dataPdf(valorDic(dic, 'M'));
        a.nomePdf = valorDic(dic, 'Name');
        const cms = hexBytes(hex);
        const ci = tlv(cms, 0, cms.length);
        if (!ci.kids || oid(cms, ci.kids[0]) !== '1.2.840.113549.1.7.2') throw new Error('o conteúdo não é uma assinatura CMS');
        const sd = ci.kids[1].kids[0];
        const certsNo = sd.kids.find((k) => k.cls === 2 && k.tag === 0);
        const certs = [];
        (certsNo ? certsNo.kids : []).forEach((c) => { if (c.t === 0x30) { try { certs.push(certificado(cms, c)); } catch (e) { /* ignora */ } } });
        const si = sd.kids[sd.kids.length - 1].kids[0];
        let k = 1;
        const sid = si.kids[k++];
        let cert = null;
        if (sid.t === 0x30) {
          const ser = conteudo(cms, sid.kids[1]);
          const em = bruto(cms, sid.kids[0]);
          cert = certs.find((c) => igual(c.serial, ser) && igual(c.emissorBruto, em)) || null;
        } else if (sid.cls === 2) {
          const id = conteudo(cms, sid);
          cert = certs.find((c) => c.ski && igual(c.ski, id)) || null;
        }
        if (!cert) cert = certs[0] || null;
        const resumoAlg = RESUMOS[oid(cms, si.kids[k++].kids[0])] || null;
        a.resumoAlg = resumoAlg || '';
        let attrs = null;
        if (si.kids[k].cls === 2 && si.kids[k].tag === 0) attrs = si.kids[k++];
        const algAss = oid(cms, si.kids[k++].kids[0]);
        const sig = conteudo(cms, si.kids[k++]);
        const naoAss = si.kids[k] && si.kids[k].cls === 2 && si.kids[k].tag === 1 ? si.kids[k] : null;
        if (naoAss) a.carimboTempo = naoAss.kids.some((x) => x.kids && oid(cms, x.kids[0]) === '1.2.840.113549.1.9.16.2.14');
        let digestAss = null;
        if (attrs) {
          attrs.kids.forEach((at) => {
            const id = oid(cms, at.kids[0]);
            const v = at.kids[1] && at.kids[1].kids && at.kids[1].kids[0];
            if (!v) return;
            if (id === '1.2.840.113549.1.9.4') digestAss = conteudo(cms, v);
            if (id === '1.2.840.113549.1.9.5') a.quando = tempo(cms, v) || a.quando;
          });
        }
        if (cert) {
          a.nome = String(cert.titular.CN || '').split(':')[0].trim(); // ICP-Brasil: "NOME:CPF" — o CPF não é exibido
          a.emissor = String(cert.emissor.CN || '').split(':')[0].trim();
          a.orgEmissor = cert.emissor.O || '';
          a.validoAte = cert.validoAte;
          const orgs = certs.map((c) => [c.emissor.O, c.titular.O].join(' ')).join(' ');
          if (/ICP-Brasil/i.test(orgs + ' ' + cert.titular.O)) a.tipo = 'icp';
          else if (/gov-?br|governo federal/i.test(orgs + ' ' + a.emissor)) a.tipo = 'govbr';
        }
        const sub = window.crypto && window.crypto.subtle;
        if (sub && resumoAlg) {
          const dados = new Uint8Array(br[1] + br[3]);
          dados.set(b.subarray(br[0], br[0] + br[1]), 0);
          dados.set(b.subarray(br[2], br[2] + br[3]), br[1]);
          const d = new Uint8Array(await sub.digest(resumoAlg, dados));
          if (attrs && digestAss) {
            a.integra = igual(d, digestAss);
            if (cert && !attrs.indef) {
              const der = new Uint8Array(bruto(cms, attrs));
              der[0] = 0x31; // [0] IMPLICIT → SET OF, como foi assinado
              a.verificada = await conferirAssinatura(cert, algAss, resumoAlg, der, sig);
            }
          } else if (!attrs && cert) {
            // sem atributos assinados (adbe.pkcs7.detached antigo): a assinatura cobre direto o conteúdo
            a.verificada = await conferirAssinatura(cert, algAss, resumoAlg, dados, sig);
            a.integra = a.verificada;
          }
        }
      } catch (e) { a.erro = e.message || String(e); }
      assinaturas.push(a);
    }
    return { assinaturas, tamanho: b.length };
  }

  // ---------- exibição ----------

  const TIPOS = { icp: 'ICP-Brasil', govbr: 'gov.br', outro: 'outro certificado' };
  const dh = (d) => (d ? d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');

  /** Quadro com as assinaturas lidas (para o visualizador e o cartão de anexos). */
  function resumo(info) {
    const l = (info && info.assinaturas) || [];
    if (!l.length) return h('div', { class: 'notice warn' }, 'Nenhuma assinatura digital foi encontrada neste PDF.');
    return h('div', { class: 'pades' },
      h('ul', { class: 'vis-lista' }, l.map((a, i) => h('li', {},
        h('strong', {}, `${i + 1}. ${a.nome || a.nomePdf || '(assinante não identificado)'}`), ' ',
        h('span', { class: 'selo' + (a.tipo === 'outro' ? '' : ' sit-ok') }, TIPOS[a.tipo]),
        a.emissor ? h('div', { class: 'help' }, `Emitido por ${a.emissor}${a.orgEmissor ? ` (${a.orgEmissor})` : ''}`) : null,
        a.quando ? h('div', { class: 'help' }, `Assinado em ${dh(a.quando)}${a.carimboTempo ? ' · com carimbo do tempo' : ''}`) : null,
        a.erro ? h('div', { class: 'aviso-inline' }, `Não foi possível ler esta assinatura: ${a.erro}.`)
          : h('div', {},
            a.integra === true ? h('div', { class: 'ok-inline' }, '✔ O conteúdo assinado está íntegro (o resumo confere).')
              : a.integra === false ? h('div', { class: 'aviso-inline' }, '✖ O conteúdo foi alterado depois desta assinatura.')
                : h('div', { class: 'help' }, '? A integridade não pôde ser conferida neste navegador.'),
            a.verificada === true ? h('div', { class: 'ok-inline' }, '✔ A assinatura confere com a chave do certificado.')
              : a.verificada === false ? h('div', { class: 'aviso-inline' }, '✖ A assinatura não confere com a chave do certificado.')
                : null,
            a.cobreTudo ? h('div', { class: 'help' }, 'Cobre o arquivo inteiro.')
              : h('div', { class: 'help' }, 'O arquivo recebeu acréscimos depois desta assinatura (normal quando há outras assinaturas depois dela).'))))),
      h('p', { class: 'help' }, 'A cadeia do certificado e a revogação não são conferidas aqui. A validação oficial é a do ',
        h('a', { href: 'https://validar.iti.gov.br/', target: '_blank', rel: 'noopener' }, 'validar.iti.gov.br'), '.'));
  }

  /** Resumo curto para gravar no anexo: nomes e se todas as assinaturas estão íntegras. */
  function sintese(info) {
    const l = (info && info.assinaturas) || [];
    return {
      assinantes: l.map((a) => (a.nome || a.nomePdf || '?') + (a.tipo !== 'outro' ? ` (${TIPOS[a.tipo]})` : '')).join('; ').slice(0, 400),
      integra: l.length > 0 && l.every((a) => a.integra === true && a.verificada !== false),
    };
  }

  RG.pades = { ler, resumo, sintese };
})(window.RG = window.RG || {});
