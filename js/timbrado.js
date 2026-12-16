/*
 * Papel timbrado das comunicações (CI, ofício e despacho), modo online.
 *
 * Um timbrado (timbrados/{id}) reúne: a imagem do cabeçalho (brasão ou logotipo) e as linhas de texto abaixo dela;
 * a imagem do rodapé (por exemplo a faixa de prédios, normalmente esmaecida), o nome do setor, a numeração de
 * páginas e as linhas de endereço. Há um timbrado padrão da Prefeitura e cada UG (ou setor) pode ter o seu:
 * quem redige escolhe qual usar em cada documento.
 *
 * O timbrado é cadastrado pela tela, ou importado de um arquivo .docx (modelo em Word): o navegador lê o arquivo
 * localmente, extrai as imagens e os textos do cabeçalho e do rodapé e preenche o formulário, que pode ser ajustado.
 * As imagens ficam no Firestore (data URL), e não no repositório do site, que é público.
 */
(function (RG) {
  'use strict';
  const N = RG.nuvem;

  const COR_A = '#1A3A5C', COR_B = '#1F5C9E';
  const MAX_IMG = 450000; // caracteres da data URL (as regras aceitam até 600.000)
  const HEX = /^#[0-9a-fA-F]{6}$/;

  /** Só PNG e JPEG em data URL são aceitos como imagem (conteúdo vindo de outros usuários nunca é confiável). */
  const imagemSegura = (u) => (typeof u === 'string' && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : '');
  const tipoImagem = (u) => (/^data:image\/png/.test(u) ? 'png' : 'jpg');

  function vazio() {
    return {
      nome: '', ugId: '', ugNome: '', padrao: false, ativo: true,
      cabImg: '', cabAlt: 56, cabLinhas: [],
      rodImg: '', rodOpac: 0.2, rodNome: '', rodLinhas: [], paginar: true,
      corA: COR_A, corB: COR_B,
    };
  }

  /** Completa um timbrado lido do servidor (campos ausentes ou inválidos viram o padrão). */
  function normalizar(t) {
    const v = vazio();
    t = t || {};
    const lista = (l) => (Array.isArray(l) ? l : []).map((x) => String(x == null ? '' : x)).filter((x) => x.trim()).slice(0, 8);
    return Object.assign(v, t, {
      cabImg: imagemSegura(t.cabImg), rodImg: imagemSegura(t.rodImg),
      cabLinhas: lista(t.cabLinhas), rodLinhas: lista(t.rodLinhas),
      cabAlt: Math.max(20, Math.min(120, Number(t.cabAlt) || v.cabAlt)),
      rodOpac: Math.max(0.05, Math.min(1, Number(t.rodOpac) || v.rodOpac)),
      corA: HEX.test(t.corA || '') ? t.corA : COR_A, corB: HEX.test(t.corB || '') ? t.corB : COR_B,
      paginar: t.paginar !== false, padrao: !!t.padrao, ativo: t.ativo !== false,
    });
  }

  // ---------- Imagens ----------

  const lerComoDataURL = (blob) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error('Não foi possível ler a imagem.'));
    r.readAsDataURL(blob);
  });

  const carregarImagem = (url) => new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('Imagem inválida ou em formato não suportado (use PNG ou JPEG).'));
    im.src = url;
  });

  /** Largura e altura (px) de uma imagem em data URL. */
  async function dimensoes(url) {
    const im = await carregarImagem(url);
    return { w: im.naturalWidth, h: im.naturalHeight };
  }

  /**
   * Lê uma imagem (arquivo ou Blob) e devolve uma data URL PNG/JPEG de tamanho moderado: reduz a largura máxima e,
   * se ainda ficar grande, reencoda (PNG com transparência primeiro; depois JPEG).
   */
  async function prepararImagem(blob, maxW) {
    maxW = maxW || 1600;
    let url = await lerComoDataURL(blob);
    if (/^data:image\/(png|jpeg);base64,/.test(url) && url.length <= MAX_IMG) {
      const d = await dimensoes(url);
      if (d.w <= maxW) return url;
    }
    const im = await carregarImagem(url);
    const esc = Math.min(1, maxW / im.naturalWidth);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.naturalWidth * esc));
    c.height = Math.max(1, Math.round(im.naturalHeight * esc));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    url = c.toDataURL('image/png');
    for (let q = 0.9; url.length > MAX_IMG && q > 0.4; q -= 0.15) {
      const f = document.createElement('canvas');
      f.width = c.width; f.height = c.height;
      const g = f.getContext('2d');
      g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, f.width, f.height); g.drawImage(c, 0, 0);
      url = f.toDataURL('image/jpeg', q);
    }
    if (url.length > MAX_IMG) throw new Error('A imagem é grande demais, mesmo reduzida. Use uma imagem menor.');
    return url;
  }

  /** Aplica a opacidade (0 a 1) a uma imagem, devolvendo um PNG: usado no PDF e no Word, que não esmaecem sozinhos. */
  async function comOpacidade(url, alfa) {
    url = imagemSegura(url);
    if (!url) return '';
    if (!(alfa < 1)) return url;
    const im = await carregarImagem(url);
    const c = document.createElement('canvas');
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d');
    g.globalAlpha = Math.max(0.02, Math.min(1, alfa));
    g.drawImage(im, 0, 0);
    return c.toDataURL('image/png');
  }

  // ---------- Importação de um arquivo .docx ----------

  /** Lê um arquivo ZIP (docx) na memória: devolve a lista de nomes e uma função que extrai um arquivo. */
  async function abrirZip(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    let i = u8.length - 22;
    const limite = Math.max(0, u8.length - 65557);
    while (i >= limite && dv.getUint32(i, true) !== 0x06054b50) i--;
    if (i < limite || dv.getUint32(i, true) !== 0x06054b50) throw new Error('O arquivo não é um documento do Word (.docx) válido.');
    const total = dv.getUint16(i + 10, true);
    let p = dv.getUint32(i + 16, true);
    const itens = {};
    for (let k = 0; k < total; k++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
      const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      itens[new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl))] = {
        metodo: dv.getUint16(p + 10, true), tamanhoZip: dv.getUint32(p + 20, true), tamanho: dv.getUint32(p + 24, true), local: dv.getUint32(p + 42, true),
      };
      p += 46 + nl + el + cl;
    }
    async function ler(nome) {
      const e = itens[nome];
      if (!e) return null;
      if (e.tamanho > 20 * 1024 * 1024) throw new Error('O arquivo contém uma parte grande demais.');
      const ini = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
      const bruto = u8.subarray(ini, ini + e.tamanhoZip);
      if (e.metodo === 0) return bruto;
      if (e.metodo !== 8) throw new Error('Compactação do .docx não suportada.');
      if (typeof DecompressionStream !== 'function') throw new Error('Este navegador não consegue abrir o .docx. Atualize o navegador ou cadastre o timbrado manualmente.');
      const r = new Response(new Blob([bruto]).stream().pipeThrough(new DecompressionStream('deflate-raw')));
      return new Uint8Array(await r.arrayBuffer());
    }
    return { nomes: Object.keys(itens), ler };
  }

  const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const NS_WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';

  function xml(bytes) {
    const d = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
    if (d.getElementsByTagName('parsererror').length) throw new Error('Parte do .docx com formato inválido.');
    return d;
  }

  const relacoes = async (zip, caminho) => {
    const bytes = await zip.ler(caminho);
    const mapa = {};
    if (bytes) Array.from(xml(bytes).getElementsByTagName('Relationship')).forEach((r) => { mapa[r.getAttribute('Id')] = r.getAttribute('Target'); });
    return mapa;
  };

  /** Parágrafos de uma parte (cabeçalho ou rodapé): texto, cor, campos de página e imagens. */
  function paragrafos(doc) {
    return Array.from(doc.getElementsByTagNameNS(NS_W, 'p')).map((p) => {
      let texto = '', antesCampo = null;
      let cor = '';
      Array.from(p.getElementsByTagNameNS(NS_W, '*')).forEach((n) => {
        if (n.localName === 't') texto += n.textContent;
        else if (n.localName === 'instrText' && /\bPAGE\b|NUMPAGES/.test(n.textContent) && antesCampo == null) antesCampo = texto;
        else if (n.localName === 'color' && !cor && /^[0-9a-fA-F]{6}$/.test(n.getAttributeNS(NS_W, 'val') || '')) cor = '#' + n.getAttributeNS(NS_W, 'val').toUpperCase();
        else if (n.localName === 'fldSimple' && /PAGE/.test(n.getAttributeNS(NS_W, 'instr') || '') && antesCampo == null) antesCampo = texto;
      });
      const blip = p.getElementsByTagNameNS(NS_A, 'blip')[0];
      const ext = p.getElementsByTagNameNS(NS_WP, 'extent')[0];
      const alfaEl = p.getElementsByTagNameNS(NS_A, 'alphaModFix')[0];
      return {
        texto: texto.replace(/\s+/g, ' ').trim(), antesCampo: antesCampo == null ? null : antesCampo.replace(/[\s|]+$/g, '').replace(/^[\s|]+/g, '').trim(), cor,
        rid: blip ? blip.getAttributeNS(NS_R, 'embed') : '', alt: ext ? Number(ext.getAttribute('cy')) / 12700 : 0,
        alfa: alfaEl ? Number(alfaEl.getAttribute('amt')) / 100000 : 1,
      };
    });
  }

  async function imagemDaParte(zip, parte, rels, ps) {
    const com = ps.find((p) => p.rid && rels[p.rid]);
    if (!com) return { url: '', aviso: '', paragrafo: null };
    const alvo = 'word/' + String(rels[com.rid]).replace(/^\.?\/?/, '').replace(/^word\//, '');
    if (!/\.(png|jpe?g)$/i.test(alvo)) return { url: '', aviso: `A imagem do ${parte} está em formato não suportado (use PNG ou JPEG); cadastre-a manualmente.`, paragrafo: com };
    const bytes = await zip.ler(alvo);
    if (!bytes) return { url: '', aviso: '', paragrafo: com };
    const blob = new Blob([bytes], { type: /\.png$/i.test(alvo) ? 'image/png' : 'image/jpeg' });
    return { url: await prepararImagem(blob, parte === 'rodapé' ? 1600 : 800), aviso: '', paragrafo: com };
  }

  /**
   * Extrai de um arquivo .docx (modelo de papel timbrado) as imagens e os textos do cabeçalho e do rodapé.
   * Devolve { dados, avisos }: dados segue o formato do timbrado (nome e vínculo não são preenchidos).
   */
  async function importarDocx(arquivo) {
    const zip = await abrirZip(await arquivo.arrayBuffer());
    const t = vazio(), avisos = [];
    const docBytes = await zip.ler('word/document.xml');
    if (!docBytes) throw new Error('O arquivo não é um documento do Word (.docx) válido.');
    const doc = xml(docBytes);
    const drels = await relacoes(zip, 'word/_rels/document.xml.rels');
    const referencia = (tag) => {
      const els = Array.from(doc.getElementsByTagNameNS(NS_W, tag));
      const el = els.find((e) => (e.getAttributeNS(NS_W, 'type') || 'default') === 'default') || els[0];
      const alvo = el && drels[el.getAttributeNS(NS_R, 'id')];
      if (alvo) return 'word/' + String(alvo).replace(/^\.?\/?/, '').replace(/^word\//, '');
      return zip.nomes.find((n) => new RegExp(`^word/${tag === 'headerReference' ? 'header' : 'footer'}\\d*\\.xml$`).test(n)) || null;
    };

    const cabCaminho = referencia('headerReference');
    if (cabCaminho && await zip.ler(cabCaminho)) {
      const ps = paragrafos(xml(await zip.ler(cabCaminho)));
      const rels = await relacoes(zip, cabCaminho.replace('word/', 'word/_rels/') + '.rels');
      const img = await imagemDaParte(zip, 'cabeçalho', rels, ps);
      t.cabImg = img.url; if (img.aviso) avisos.push(img.aviso);
      if (img.paragrafo && img.paragrafo.alt) t.cabAlt = Math.max(30, Math.min(100, Math.round(img.paragrafo.alt)));
      const linhas = ps.filter((p) => p.texto);
      t.cabLinhas = linhas.map((p) => p.texto).slice(0, 8);
      if (linhas[0] && linhas[0].cor) t.corA = linhas[0].cor;
      if (linhas[1] && linhas[1].cor) t.corB = linhas[1].cor;
    } else avisos.push('O arquivo não tem cabeçalho.');

    const rodCaminho = referencia('footerReference');
    if (rodCaminho && await zip.ler(rodCaminho)) {
      const ps = paragrafos(xml(await zip.ler(rodCaminho)));
      const rels = await relacoes(zip, rodCaminho.replace('word/', 'word/_rels/') + '.rels');
      const img = await imagemDaParte(zip, 'rodapé', rels, ps);
      t.rodImg = img.url; if (img.aviso) avisos.push(img.aviso);
      if (img.paragrafo && img.paragrafo.alfa < 1) t.rodOpac = Math.max(0.05, img.paragrafo.alfa);
      const comPagina = ps.find((p) => p.antesCampo != null);
      t.paginar = !!comPagina;
      if (comPagina) t.rodNome = comPagina.antesCampo.replace(/\s*página.*$/i, '').replace(/[\s|]+$/g, '').trim();
      t.rodLinhas = ps.filter((p) => p.texto && p !== comPagina).map((p) => p.texto).slice(0, 8);
      if (!comPagina && t.rodLinhas.length > 1) { t.rodNome = t.rodLinhas.shift(); }
    } else avisos.push('O arquivo não tem rodapé.');

    if (!t.cabImg && !t.cabLinhas.length && !t.rodImg && !t.rodLinhas.length) throw new Error('O arquivo não tem cabeçalho nem rodapé para importar.');
    return { dados: t, avisos };
  }

  // ---------- Armazenamento ----------

  function assinar(cb, falha) {
    const { db, docDados } = N.interno();
    return db.collection('timbrados').onSnapshot(
      (s) => cb(s.docs.map(docDados).map((d) => Object.assign(normalizar(d), { id: d.id })).sort((a, b) => Number(b.padrao) - Number(a.padrao) || a.nome.localeCompare(b.nome, 'pt-BR'))),
      (e) => falha && falha(N.mensagem(e)));
  }

  /** Grava o timbrado (e, se for o padrão, retira a marca dos demais). Devolve o id. */
  async function salvar(t, todos) {
    const { db, usuario, ST, erro, novoLog, logDoc } = N.interno();
    const nome = String(t.nome || '').trim();
    if (!nome) throw new Error('Informe o nome do timbrado.');
    const n = normalizar(t);
    if (!n.cabImg && !n.cabLinhas.length && !n.rodImg && !n.rodLinhas.length && !n.rodNome) throw new Error('Preencha ao menos o cabeçalho ou o rodapé do timbrado.');
    const ref = t.id ? db.doc('timbrados/' + t.id) : db.collection('timbrados').doc();
    const dados = {
      nome: nome.slice(0, 120), ugId: t.ugId || '', ugNome: t.ugId ? String(t.ugNome || '').slice(0, 200) : '',
      padrao: !!t.padrao && !t.ugId, ativo: t.ativo !== false,
      cabImg: n.cabImg, cabAlt: n.cabAlt, cabLinhas: n.cabLinhas.map((x) => x.slice(0, 200)),
      rodImg: n.rodImg, rodOpac: n.rodOpac, rodNome: String(t.rodNome || '').trim().slice(0, 200), rodLinhas: n.rodLinhas.map((x) => x.slice(0, 200)), paginar: n.paginar,
      corA: n.corA, corB: n.corB,
      atualizadoEm: ST(), atualizadoPor: usuario.uid,
    };
    const b = db.batch();
    b.set(ref, dados);
    if (dados.padrao) (todos || []).filter((x) => x.padrao && x.id !== ref.id).forEach((x) => b.update(db.doc('timbrados/' + x.id), { padrao: false, atualizadoEm: ST(), atualizadoPor: usuario.uid }));
    b.set(novoLog(), logDoc('timbrado_salvo', `${t.id ? 'Alterou' : 'Cadastrou'} o timbrado ${nome}`, { timbradoId: ref.id }));
    try { await b.commit(); } catch (e) { throw erro(e); }
    return ref.id;
  }

  /**
   * Timbrado sugerido para um documento novo: o último que o usuário escolheu (se ainda estiver ativo), senão o da sua UG,
   * senão o padrão da Prefeitura. Devolve o id ('' = nenhum timbrado disponível).
   */
  function sugerido(lista, ugsDoUsuario) {
    const ativos = (lista || []).filter((t) => t.ativo !== false);
    const guardado = RG.storage && RG.storage.getPref('timbrado-escolhido', null);
    if (guardado && ativos.some((t) => t.id === guardado)) return guardado;
    const ids = (ugsDoUsuario || []).map((g) => g.id);
    const daUG = ativos.find((t) => t.ugId && ids.includes(t.ugId));
    if (daUG) return daUG.id;
    const padrao = ativos.find((t) => t.padrao);
    return padrao ? padrao.id : '';
  }

  RG.timbrado = {
    COR_A, COR_B, vazio, normalizar, imagemSegura, tipoImagem, dimensoes, prepararImagem, comOpacidade,
    importarDocx, assinar, salvar, sugerido,
  };
})(window.RG = window.RG || {});
