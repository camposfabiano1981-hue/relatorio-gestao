# Plano – Plataforma de fluxos de processos da administração pública

Proposta discutida em 27/11/2026. **Em 15/12/2026 a Etapa 1 foi iniciada** pelo primeiro fluxo, o envio mensal das retenções para a apuração da EFD-Reinf, e **em 16/12/2026 o motor foi refeito no estilo do FlowDocs** (veja "Situação atual" logo abaixo). As decisões em aberto e o que falta estão no fim do documento.

## Situação atual (16/12/2026)

Implementado no modo online, dentro da plataforma do Relatório de Gestão (mesmo login, usuários e UGs), com testes de regras (64) e de ponta a ponta (114 verificações) no emulador. **Em 16/12/2026 o módulo foi refeito "igual ao FlowDocs"**, a pedido do usuário; a primeira versão (fluxo fixo gerente de GAF → contador) foi substituída.

- **Setores e pessoas:** cadastro de setores com membros e cargo (só o contador); funciona como diretório de destinatários. Quem é membro vê a caixa do setor e age em nome dele.
- **Assuntos com roteiro sugerido:** cada assunto define layout de conteúdo, campos, prazo e etapas; o roteiro só sugere destinatários e prazos, e quem está com o processo encaminha livremente. O assunto das retenções da EFD-Reinf é instalado com um botão; outros são criados na tela.
- **Tramitação livre:** enviar, encaminhar, responder (e responder todos), cópia, adicionar informação, pausar/retomar, arquivar (finalizar, para mim, no setor), desarquivar, cancelar o último trâmite, interessados e alteração de prazo; processos numerados por ano (1/2026); **recebimento** registrado como trâmite selado quando o destinatário (ou um membro do setor destinatário) abre o processo. As ações são aplicadas pelas regras do banco.
- **Em 17/12/2026:** perfil **servidor de setor** (só Fluxos); retenções da EFD-Reinf abertas por qualquer setor para qualquer UG ativa; número da CI e do ofício **escrito por quem envia**, no formato do setor, sem repetir o número de ordem no setor e no ano. No mesmo dia, a divisão da caixa de entrada: **pastas e subpastas com triagem automática** (assunto, unidade gestora e remetente inicial), Mover para e arrastar, e volta à Caixa de Entrada quando alguém de fora da caixa acrescenta informação, como no FlowDocs (escolha do usuário entre abas por assunto, pastas com triagem e marcadores).
- **Caixas:** pessoal e uma por setor, com Caixa de Entrada, Itens Enviados, Rascunhos e Arquivados, filtros, ordenação, favoritos, não lido, lote, "Todos os processos" e acompanhamento por competência (CSV) para o contador.
- **Selo por hash (versão 2):** SHA-256 encadeado em cada trâmite, agora com setor, cargo e destinatários no selo; ato assinado com a senha; conferência da cadeia e do arquivo no navegador; PDF com o registro de tramitação.
- **Anexos no Firestore:** até 3 MB por arquivo, em partes, sem custo.
- **PDF completo do processo:** resumo, tramitação e os próprios anexos incorporados (PDF e imagem), cada página com o carimbo do selo e numeração de folhas; assunto "Processo geral" instalado sozinho para processos livres.
- **Comunicações em papel timbrado:** CI e ofício pelo botão "Nova comunicação", sem abrir processo, com o número gerado no envio na sequência do setor (ex.: Ofício nº 001/2026/GAF-S), que pode ser trocado por um maior; formulário por tipo, pré-visualização, PDF e Word, e **timbrados** cadastrados pelo contador (padrão da Prefeitura, importado de um .docx) ou pela UG; cada pessoa escolhe o timbrado de cada documento. O **despacho** é feito dentro de qualquer processo (menu Despacho), em papel timbrado e selado com o trâmite. O PDF do processo abre com o documento timbrado e traz os despachos na ordem dos trâmites.
- **Visualizador, assinaturas e carimbos (2026-12-17):** visualizador de documentos (PDF e imagem) com as abas Assinaturas, Assinar, Carimbos e Arquivos; assinatura com a senha (selo com nome, papel, data, código e QR code), pedido de assinatura (simultâneo ou em ordem), aba "Para assinar" e assinatura em lote; versão assinada no gov.br ou com certificado ICP-Brasil juntada e lida no navegador (PAdES); modelos de carimbo (RECEBIDO, CONFERIDO, CONFERE COM O ORIGINAL, VISTO); PDF com as marcações e folhas numeradas; página pública de conferência por código ou QR code.
- **Balancete mensal (2026-12-17):** perfil "Ordenador de despesa" (só Fluxos), vinculado à UG; o contador anexa e assina o balancete e o envia ao ordenador, que assina e devolve; o contador arquiva; acompanhamento por UG e competência.
- **Layouts de conteúdo:** `comunicacao`, `retencoes_reinf` (CI do gerente de GAF com o relatório do SCPI em anexo, sem tabela de resumo por tributo, e registro do recibo da transmissão pelo contador) e `geral` (texto e campos definidos no assunto).

Limitações conhecidas (não implementadas): novo membro de setor só vê os processos que estão na caixa do setor naquele momento; marcadores, menções, notificação por e-mail, apensar, transferir e permissões por grupo; propagação de troca de contador para processos em andamento; assinatura ICP-Brasil feita dentro da plataforma (ela só lê a do gov.br ou do certificado) e validação da cadeia do certificado; feriados não cadastrados no cálculo de dias úteis; a restrição de quem pode abrir um assunto vale só na tela. Ainda não existem os modelos de licitação, contratação direta e despesa. Detalhes técnicos em `CLAUDE.md` (seção "Módulo Fluxos").

## Objetivo

Criar, a partir da plataforma do Relatório de Gestão, um sistema de **fluxos de trabalho** na filosofia do FlowDocs (Fiorilli): processos que tramitam por etapas e setores, com prazos, documentos, despachos e histórico. Ele deve abranger **todos os processos da administração pública** (licitações, despesa, parcerias, contabilidade, pessoal, administrativo) e permitir anexar **PDFs de saída do SCPI** e de outros sistemas, sem depender de integração com eles.

## Ponto de partida: o que já existe (Relatório de Gestão, modo online)

- Login com perfis (contador = master; gerente de GAF), cadastro de UGs e usuários, senha provisória com troca obrigatória.
- Fluxo enviar → devolver com motivo → aprovar → reabrir; conclusão por seção; prazos e atrasos.
- Histórico imutável (revisões numeradas com diferenças campo a campo), versões restauráveis, log de auditoria.
- Painel de acompanhamento em tempo real, exportação CSV, presença e edição simultânea.
- Firebase (Auth + Firestore, plano gratuito Spark), regras de segurança testadas no emulador, site estático no GitHub Pages.
- Detalhes técnicos em `CLAUDE.md`; regras em `firestore.rules`; testes em `dev/firebase/`.

## Referência: o que o FlowDocs faz (pesquisado em 26/11/2026)

- Roteiros (fluxos) pré-definidos por assunto ou tipo de documento; tramitação pela estrutura administrativa; caixas de entrada; controle de prazos.
- Tipos de documento: memorando, circular, ofício, protocolo, ouvidoria, e-SIC; modelos visuais da própria entidade.
- Assinatura com certificado A1/A3 (ICP-Brasil); rastreio por número ou QR Code; registro de todos os acessos.
- Integrações com outros sistemas da Fiorilli e externos (SIOPE, SIOPS, SPED); a integração com o SCPI não é detalhada publicamente.
- Fontes: <https://fiorilli.com.br/sistemas/flowdocs> e <https://docs.fiorilli.com.br/flowdocs/sobre.html>.

## Desenho proposto

### 1. Motor de fluxos (vale para qualquer processo)

- **Estrutura administrativa:** setores (Compras, Licitação, Jurídico, Controle Interno, Contabilidade, Tesouraria, GAFs…) ligados às UGs; caixa de entrada por setor e por pessoa.
- **Editor de modelos de fluxo, sem programação:**
  - etapas, setor responsável e prazo de cada etapa;
  - lista de **documentos obrigatórios** com a base legal; o processo não avança sem eles;
  - campos próprios do processo (objeto, valor, modalidade, fornecedor…);
  - **ramificações**, por exemplo: "valor no limite de dispensa → rota de dispensa; senão → licitação".
- **Processos:** número/ano automático, tramitação, despachos, devolução com motivo, prazos e atrasos, anexos em PDF (inclusive do SCPI), histórico imutável e log, busca e painel por setor, etapa e responsável.
- **Documentos:** modelos de despacho, termo e parecer gerados em DOCX/PDF com o timbre, aproveitando os geradores existentes (`render-docx.js` e `render-pdf.js`).
- **Autenticidade:** consulta pública por código ou QR Code, com a "impressão digital" (hash SHA-256) do arquivo.

### 2. Biblioteca de modelos prontos (baseados na legislação; cada um adaptável)

| Área | Modelos |
|---|---|
| **Contratações (Lei 14.133/2021)** | Licitação, com as 7 fases do art. 17: a fase preparatória (art. 18: DFD, ETP, mapa de riscos, TR, pesquisa de preços, parecer jurídico) e depois edital, propostas, julgamento, habilitação, recursos e homologação. Contratação direta: dispensa e inexigibilidade (art. 72, 74, 75). Registro de preços e adesão à ata (art. 82–86). Credenciamento (art. 79). Contrato, com publicação no PNCP e designação de gestor e fiscal (art. 94 e 117). Aditivos e apostilamentos (art. 124–136). Sanção a fornecedor (art. 155–163). |
| **Execução da despesa (Lei 4.320/1964)** | Empenho → liquidação (atesto, nota fiscal, certidões; art. 63) → pagamento em ordem cronológica (art. 141 da Lei 14.133). Suprimento de fundos (art. 68–69). Diárias. Cancelamento de restos a pagar. |
| **Transferências e parcerias** | Convênios. Parcerias com OSC (Lei 13.019/2014): chamamento, celebração, monitoramento e prestação de contas. Subvenções. |
| **Contabilidade e controle** | Conciliação bancária mensal, fechamento mensal e remessas ao e-Sfinge, Prestação de Contas Anual (o Relatório de Gestão entra aqui), notas explicativas, inventário patrimonial, recomendações do controle interno. |
| **Pessoal** | Admissão, férias e licenças, conferência da folha, exoneração e rescisão. |
| **Administrativo** | Memorando, ofício, solicitação entre setores. |

### 3. Entregas em etapas (cada uma testada com emulador e Playwright, como no Relatório de Gestão)

1. **Etapa 1:** motor, setores, processos, anexos em PDF, caixas de entrada, painel e três modelos completos: licitação (pregão), contratação direta e despesa (empenho → liquidação → pagamento).
2. **Etapa 2:** o restante da biblioteca e os modelos de documentos.
3. **Etapa 3:** autenticidade por QR Code e assinatura com token integrada.

## Restrições já pesquisadas

- **Armazenamento de arquivos:** o Cloud Storage for Firebase **exige o plano pago (Blaze) desde 03/02/2026**, mesmo com uso pequeno. No Blaze, a cota gratuita dos buckets novos vale só para regiões dos EUA (us-central1, us-east1, us-west1), e não para São Paulo. Fonte: <https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024>.

  | Opção | Custo | Limite |
  |---|---|---|
  | PDFs no próprio Firestore, em partes (tipo Bytes, até ~1 MB por documento) | Zero | 1 GB no total no plano Spark, da ordem de 2 a 3 mil PDFs de 300 KB |
  | Blaze, bucket em São Paulo | Centavos por GB/mês | Exige cartão ou conta de faturamento da prefeitura |
  | Blaze, bucket nos EUA | Zero até 5 GB | Dados fora do Brasil (atenção à LGPD) |

  Recomendação: começar sem custo, com os PDFs no Firestore e um limite por arquivo (por exemplo, 2 MB); migrar para o Blaze em São Paulo se o volume crescer.
- **Repositório público:** nunca guardar documentos no GitHub, só no banco, protegidos pelas regras.
- **Assinatura com token A3, sem custo:** assinar fora (Assinador SERPRO), anexar o PDF assinado e registrar o hash no histórico. O Web PKI (Lacuna) não cobra por assinatura, mas exige licença por domínio para uso fora de localhost (preço sob consulta); montar o PDF assinado (PAdES) costuma exigir componente de servidor (Rest PKI ou PKI SDK).
- **Posicionamento:** usar como ferramenta **interna** (contabilidade, GAFs e setores), e não como protocolo oficial ao cidadão. O FlowDocs é o sistema contratado pela prefeitura para isso, e um processo eletrônico oficial costuma exigir regulamentação municipal (Lei 14.129/2021 e Lei 14.063/2020).

## Decisões

**Tomadas em 15/12/2026 (não reabrir):**

1. **Onde fica:** ampliar a plataforma atual, com o mesmo login, usuários e UGs, como o módulo "Fluxos".
2. **PDFs:** no Firestore, sem custo (limite de 3 MB por arquivo e 1 GB no total do plano Spark). Migrar para o Blaze em São Paulo só se o volume crescer.
3. **Primeiro fluxo:** o gerente de GAF elabora a CI e a envia, com o relatório extraído do SCPI, ao contador responsável pela UG. Conteúdo: CI mais o relatório do SCPI em anexo (a tabela de resumo por tributo foi retirada em 16/12/2026, a pedido do usuário: o relatório e as notas fiscais já comprovam). Assinatura por hash.

**Tomada em 16/12/2026 (não reabrir):**

3a. **Modelo "igual ao FlowDocs":** setores cadastrados, destinatário livre (pessoa ou setor), cópia, interessados, responder, pausar, arquivar em três modos e roteiro do assunto apenas sugerido (pergunta do usuário: "Está na filosofia do FlowDocs?"; resposta: "Sim e quero igual FlowDocs"). A retenção da EFD-Reinf virou um assunto instalável dentro desse motor.

**Em aberto:**

4. **Regulamentação da assinatura por hash:** o selo só tem valor de assinatura eletrônica se o município o admitir por decreto ou portaria (Lei 14.063/2020, art. 5º). Corumbá tem ato assim? Se não, vale propor a minuta.
5. **Regulamentação da Lei 14.133:** Corumbá tem decreto municipal (agente de contratação, comissões, alçadas de autorização)? Pedir o texto para os modelos de licitação seguirem o rito do município.
6. **Prazos da EFD-Reinf:** confirmar com a equipe a regra do dia útil (anterior ou posterior ao dia 15) e a versão vigente do leiaute; hoje os prazos padrão são dia 10 (GAF) e dia 15 (EFD-Reinf) do mês seguinte, ajustáveis por processo.

## Como retomar numa nova sessão

Peça ao Claude: "Leia `docs/PLANO-PLATAFORMA-FLUXOS.md` e o `CLAUDE.md` e vamos continuar os Fluxos", dizendo qual será o próximo modelo (por exemplo, despesa ou licitação). Antes de usar, republique `firestore.rules` no console do Firebase.
