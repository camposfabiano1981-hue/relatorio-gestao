/*
 * Leitura de folha digitalizada (OCR) no próprio navegador, com o Tesseract (vendor/tesseract, licença Apache 2.0). Usada
 * na montagem do balancete para reconhecer o PDF que é só imagem, como o extrato do banco impresso e passado no scanner.
 * A biblioteca (cerca de 5 MB, com o português) só é carregada quando aparece uma folha sem texto; nada é enviado a servidor.
 *
 * RG.ocr = {
 *   lerFolha(pagina),  // página do pdf.js → { texto, confianca (0 a 100), giro } na orientação em que se lê melhor
 *   encerrar(),        // libera a memória do leitor
 * }
 */
(function (RG) {
  'use strict';

  const PASTA = 'vendor/tesseract/';
  const LADO = 2300; // pixels do lado maior da folha (A4 a cerca de 200 pontos por polegada)
  const BOA = 70; // confiança a partir da qual a leitura vale, sem tentar a folha noutra posição
  const url = (x) => new URL(PASTA + x, document.baseURI).href; // o leitor roda num worker: precisa do endereço completo

  let biblioteca = null, leitor = null;

  function carregar() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!biblioteca) {
      biblioteca = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = PASTA + 'tesseract.min.js';
        s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('O leitor de imagens não carregou.')));
        s.onerror = () => { biblioteca = null; reject(new Error('Não foi possível carregar o leitor de imagens. Confira a conexão.')); };
        document.head.appendChild(s);
      });
    }
    return biblioteca;
  }

  function abrir() {
    if (!leitor) {
      leitor = carregar().then(async (T) => {
        const w = await T.createWorker('por', T.OEM.LSTM_ONLY, {
          workerPath: url('worker.min.js'), corePath: url('tesseract-core-simd-lstm.wasm.js'), langPath: url('').replace(/\/$/, ''), gzip: true,
          errorHandler: (e) => console.warn('OCR:', e),
        });
        await w.setParameters({ tessedit_pageseg_mode: T.PSM.AUTO, user_defined_dpi: '200' }); // sem a resolução, o leitor a estima e avisa no console
        return w;
      });
      leitor.catch(() => { leitor = null; });
    }
    return leitor;
  }

  async function imagem(pagina, giro) {
    const base = pagina.getViewport({ scale: 1 });
    const vp = pagina.getViewport({ scale: LADO / Math.max(base.width, base.height), rotation: (pagina.rotate + giro) % 360 });
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await pagina.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;
    return cv;
  }

  /** Lê a folha; se a leitura não ficar boa, tenta deitada para um lado, para o outro e de cabeça para baixo. */
  async function lerFolha(pagina) {
    const w = await abrir();
    let melhor = { texto: '', confianca: 0, giro: 0 };
    for (const giro of [0, 90, 270, 180]) {
      const cv = await imagem(pagina, giro);
      const { data } = await w.recognize(cv);
      cv.width = 1; cv.height = 1;
      const texto = String(data.text || '').replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim();
      if (texto && data.confidence > melhor.confianca) melhor = { texto, confianca: Math.round(data.confidence), giro };
      if (melhor.confianca >= BOA) break;
    }
    return melhor;
  }

  async function encerrar() {
    const l = leitor;
    leitor = null;
    if (l) { try { await (await l).terminate(); } catch (e) { /* já encerrado */ } }
  }

  RG.ocr = { BOA, lerFolha, encerrar };
})(window.RG = window.RG || {});
