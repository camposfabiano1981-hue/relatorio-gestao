# Relatório de Gestão – Anexo II

Plataforma web para elaborar o **Relatório de Gestão (Anexo II)** da Prestação de Contas Anual, nos moldes da Resolução TCE-MS nº 273/2025. Atende a administração direta e a indireta: Prefeitura, Câmara, autarquias, fundações, fundos, RPPS, estatais dependentes e consórcios. Gera o documento final em **DOCX** e em **PDF**.

Funciona de dois modos:

- **Modo local** (padrão): sem login, com os dados salvos só no navegador. É o funcionamento original.
- **Modo online (multiusuário):** cada gerente de GAF entra com e-mail e senha e preenche os relatórios das UGs a que foi vinculado. Os contadores (perfil master) cadastram UGs e usuários, acompanham o andamento num painel, devolvem ou aprovam os relatórios e consultam o histórico completo e o log de auditoria. Os dados ficam no Firebase (Google), no plano gratuito. Para ativar, siga o guia **[docs/CONFIGURAR-FIREBASE.md](docs/CONFIGURAR-FIREBASE.md)**.

## Como usar

1. Abra `index.html` no Microsoft Edge ou no Google Chrome (duplo clique). Não é preciso instalar nada. Sem internet, só funciona o modo local.
2. Clique em **Novo relatório** e escolha o tipo de entidade e o exercício. No modo online, o contador cria o relatório de cada UG, um a um ou em lote.
3. Preencha as seções pelo menu lateral. Os textos-padrão já vêm adaptados ao tipo de entidade e podem ser editados.
4. Antes de gerar o documento, confira a aba **Verificações**.
5. Clique em **Gerar DOCX** ou **Gerar PDF**.

### Recursos

- **Cálculos automáticos:** totais, percentual de execução das metas, despesa líquida com pessoal, conferência dos Restos a Pagar e competências mensais.
- **Colar do Excel:** copie um intervalo de células e cole (Ctrl+V) em qualquer campo de uma tabela. As linhas são criadas automaticamente e valores como `R$ 1.234,56` são reconhecidos.
- **Marcadores** nos textos, como `{denominacao}`, `{exercicio}`, `{gestor}` e `{loa}`, são substituídos automaticamente.
- **Orientações `[[...]]`:** trechos que precisam ser preenchidos pela unidade. Ficam destacados em amarelo no documento até serem substituídos.
- **Verificações de consistência:** CNPJ inválido, programas executados abaixo de 100% sem justificativa, saldo de Restos a Pagar que não fecha, contradição entre os Termos de Fomento, Colaboração e Parceria (Seção IV) e a Seção VII, itens exigidos pelo Anexo II que faltam nos contratos de gestão (Seção VI) e nos termos de parceria (Seção VII), período dos responsáveis fora do exercício, entre outras. Lembra também que o relatório deve ser assinado digitalmente pelo dirigente máximo (art. 10, § 1º).
- **Textos de não ocorrência:** onde não houve nada a relatar (contingenciamento, Restos a Pagar, quadro próprio de pessoal, terceirização, benefícios previdenciários, diretoria e conselhos, cada quadro vazio da Seção IV, recomendações do controle interno, contrato de gestão e termos de parceria), basta marcar "não houve": entra um texto-padrão pronto, que pode ser editado ou restaurado. As Verificações listam essas declarações para conferência antes da aprovação.
- **Organograma (Seção I › Estrutura Organizacional):** ligue "Incluir organograma" e escreva as unidades, uma por linha: autoridade do topo, quem fica ao lado (vice, conselho), assessoramento e controle, colunas de órgãos subordinados (com ou sem título) e administração indireta (fundações, autarquias, em linha tracejada). O desenho é montado sozinho, aparece numa prévia ao vivo e sai igual na pré-visualização, no PDF (vetorial) e no Word (SVG, com imagem PNG de reserva para versões antigas). Substitui a lista de unidades no documento e passa para o exercício seguinte. Em todos os relatórios de Corumbá/MS, o organograma já vem preenchido com a estrutura do Poder Executivo (Lei Complementar nº 287/2021, alterada pela Lei Complementar nº 349/2024), e o gerente de GAF ajusta o que for preciso. Vem ligado na administração direta e nas unidades do Executivo (fundos, fundações, autarquias, RPPS e empresas, que recebem um texto situando a unidade no organograma); na Câmara e em consórcio, que não integram o Executivo, vem desligado. Em outros municípios, vem só a moldura, que cada UG preenche.
- **Criar o exercício seguinte:** copia cadastros e textos, zera os valores e leva o saldo final de Restos a Pagar para o saldo inicial do novo exercício.
- **Brasão na capa**, seções complementares opcionais com numeração romana automática e várias assinaturas.

### Recursos do modo online

- **Perfis:** contador (master), gerente de GAF e servidor de setor. O gerente só vê e edita os relatórios das UGs a que foi vinculado; a regra é aplicada no servidor. O servidor de setor (Liquidação, Compras, Almoxarifado…) usa só os Fluxos, com a caixa pessoal e a dos setores de que é membro (o cargo de cada um fica no cadastro do setor).
- **Cadastros (master):** UGs com ordenador de despesas, contador responsável e gerentes de GAF; usuários com senha provisória e troca obrigatória no primeiro acesso; configurações gerais (entidade, município, prazo e brasão padrão).
- **Fluxo:** Não iniciado → Em preenchimento → Enviado ao contador → Devolvido para ajustes (com motivo) → Aprovado. Depois do envio, o gerente só lê o relatório. O contador pode reabrir um relatório aprovado.
- **Conclusão por seção:** o gerente marca cada seção revisada como concluída. O painel mostra o progresso seção a seção.
- **Acompanhamento:** totais por situação, atrasos em relação ao prazo, seções concluídas, erros e alertas, última edição e quadro da equipe (quem nunca acessou, quem não começou). Tudo é atualizado em tempo real e pode ser exportado em planilha (CSV). O gerente vê só os relatórios dele.
- **Histórico completo:** cada salvamento é uma revisão numerada, com autor, hora do servidor e o que mudou em cada campo (de → para). Versões completas são gravadas automaticamente (criação, primeira gravação do dia, envio, aprovação, antes de restaurações) e podem ser visualizadas, comparadas, baixadas e restauradas. Ninguém altera nem apaga esses registros; a única exceção é a exclusão definitiva de um relatório inteiro pelo contador.
- **Arquivar e excluir (master):** relatórios arquivados ficam numa seção própria, de onde podem ser abertos, desarquivados ou excluídos. A exclusão definitiva pede a senha do contador, baixa antes uma cópia (.json) com o conteúdo e o histórico e fica registrada no log de auditoria, que nunca é apagado.
- **Log de auditoria:** entradas e saídas, cadastros, criação, envio, devolução, aprovação, restaurações e arquivos gerados.
- **Trabalho simultâneo:** mostra quem mais está com o relatório aberto. Alterações simultâneas em campos diferentes são combinadas, sem perda.
- **Proteção contra perda de dados:** salvamento automático no servidor, com uma cópia no navegador enquanto não houver conexão.

### Fluxos: processos entre pessoas e setores, no estilo do FlowDocs (modo online)

Módulo para processos que passam de uma pessoa ou setor a outro, com caixas de entrada, anexos e selo por hash em cada trâmite. O primeiro assunto pronto é o **relatório mensal de retenções para a EFD-Reinf**: o gerente de GAF (ou qualquer setor, como a Liquidação, para qualquer UG ativa) elabora a comunicação interna (CI), anexa o relatório de retenções extraído do SCPI (que comprova os valores, junto com as notas fiscais) e o encaminha ao contador da UG. Não há tabela de resumo por tributo. O contador também pode criar outros assuntos (por exemplo, "Solicitação de material") sem programar.

- **Setores e pessoas (menu Setores, só contador):** cada setor (GAF, Contabilidade, Licitação…) tem nome, sigla e membros com cargo. O cadastro serve de diretório: quem encaminha escolhe uma pessoa ou um setor. Quem é membro de um setor vê a caixa do setor e pode agir em nome dele.
- **Assuntos (menu Assuntos, só contador):** cada assunto define o tipo de conteúdo (retenções da EFD-Reinf ou processo geral com campos próprios), se exige anexo, o prazo inicial e um **roteiro de etapas**. O roteiro é só uma **sugestão**: quem está com o processo encaminha a qualquer pessoa ou setor e pode pular etapas. O botão **Instalar modelo** cria o assunto das retenções.
- **Caixas:** minha caixa e uma caixa por setor, cada uma com Caixa de Entrada, Itens Enviados, Rascunhos (só a pessoal) e Arquivados; filtros (lidos, não lidos, favoritos, vencidos, pausados), ordenação, marcador de não lido, estrela de favorito e ações em lote.
- **Pastas com triagem (como no FlowDocs):** cada caixa pode ter pastas e subpastas (até três níveis). Com triagem automática por assunto, unidade gestora ou remetente inicial, o processo da Caixa de Entrada vai direto para a pasta, por exemplo "EFD-Reinf" ou "Relatório do almoxarifado". Também se move o processo à mão ("Mover para", em lote, ou arrastando a linha até a aba). Se alguém de fora da caixa acrescentar informação a um processo guardado numa pasta, ele volta para a Caixa de Entrada com o aviso "Informação nova". O botão **"?"** de cada linha explica por que o processo está onde está e o que impede cada pasta de recebê-lo (só as retenções da EFD-Reinf têm UG; para os demais processos, a triagem é pelo assunto). A caixa pessoal é organizada por cada pessoa (botão "⚙ Pastas"); a do setor, pelo contador (botão "Pastas" na página Setores). O contador também vê **Todos os processos** e o **Acompanhamento das retenções** por competência, exportável em planilha (CSV).
- **Ações:** Enviar, Encaminhar (com cópia só para ciência), Responder e Responder todos, Adicionar informação, Pausar e Retomar, Arquivar e finalizar, arquivar só para mim ou no setor, Desarquivar, Cancelar o último trâmite, Adicionar interessado (acompanha e pode acrescentar informação, mas não tramita) e Alterar prazo. O botão **?** explica por que uma ação não aparece. Cada processo recebe um número sequencial por ano (ex.: 1/2026).
- **Recebimento:** quando o destinatário abre o processo (ou um membro do setor destinatário, em nome do setor), o sistema registra o trâmite **Recebido**, com nome, cargo, data e hora, selado na sequência da tramitação, sem pedir a senha. O remetente vê em Participantes quem recebeu e quando, e quem ainda não recebeu; depois do recebimento, o envio não pode mais ser cancelado.
- **Selo por hash:** cada ato é assinado com a senha do usuário e recebe um selo SHA-256 que inclui o conteúdo selado, os hashes dos anexos, o autor, o setor e o cargo em que agiu, os destinatários, a hora e o selo anterior. O botão **Conferir selos** refaz a cadeia no navegador e aponta qualquer alteração. O selo garante integridade e rastreabilidade, mas **não é assinatura digital ICP-Brasil**. Para ter valor como assinatura eletrônica, o município deve admiti-la por decreto ou portaria (Lei nº 14.063/2020, art. 5º).
- **Anexos** de até 3 MB por arquivo ficam no próprio Firestore (sem custo adicional), com o hash calculado no navegador. É possível conferir se um arquivo do computador é idêntico ao anexado.
- **PDF do processo (⋮ Mais › Baixar PDF do processo, com os anexos):** resumo do processo, índice de anexos com o hash e registro de tramitação com os selos, **seguidos dos próprios documentos anexos**. Cada página anexada leva um carimbo com o nome do documento, o SHA-256 do arquivo e o trâmite e o selo que o selaram, e todas as folhas são numeradas (Fls. n/N). PDFs e imagens (PNG e JPEG) são incorporados; planilhas, XML, texto e outros tipos entram como folha de identificação com o hash. No cartão Anexos, PDFs e imagens também podem ser abertos na tela (**Abrir**).
- **Processo geral:** assunto que o sistema instala sozinho para o contador, sem roteiro, para qualquer documento ou despacho: o autor descreve o assunto, anexa os documentos e encaminha a quem quiser.
- **Comunicações (CI, ofício e despacho) em papel timbrado:** a CI e o ofício são criados pelo botão **Nova comunicação**, sem abrir processo, e recebem o número no envio. Quem envia escreve o número do jeito que o seu setor numera (ex.: Ofício nº 045/2026/LIQ); o sistema sugere o seguinte ao último do setor, no mesmo formato, aceita um número maior ou menor e só não deixa repetir o mesmo número no setor e no ano. O **despacho** é feito dentro de qualquer processo (menu **Despacho**: encaminhar, devolver, juntar ou arquivar), em papel timbrado e selado com o trâmite. Quem redige preenche destinatário, texto e assinatura e vê a **pré-visualização no papel timbrado**; o documento sai em **PDF e em Word (.docx)** e, no PDF do processo, abre o arquivo antes dos anexos. Há um **timbrado padrão da Prefeitura** e cada UG pode ter o seu (aba **Timbrados**): o contador importa o arquivo .docx do papel timbrado (o navegador extrai o brasão, a faixa do rodapé, os textos e o endereço), marca o padrão, e cada UG duplica e ajusta o seu; ao redigir, cada pessoa escolhe qual timbrado usar. As imagens ficam no Firestore, não no repositório público.
- **Exclusão e modo homologação (só o contador):** o rascunho que nunca foi enviado pode ser excluído a qualquer momento (botão **Excluir** na linha, em **Todos os processos**). Durante os testes, o contador liga o **Modo homologação** (no alto da página Fluxos) e passa a poder excluir também os processos e as comunicações já enviados, com os trâmites selados e os anexos: pela linha, pela seleção em lote, por **Esvaziar esta pasta** (em qualquer caixa ou pasta) ou pela página do processo (⋮ Mais › Excluir o processo). **Limpar toda a homologação** exclui todos os processos e comunicações e, se marcado, zera a numeração (o próximo processo volta a ser o nº 1 do ano). Setores de teste sem processos podem ser excluídos na página Setores. Toda exclusão pede a senha e fica no log de auditoria. Ao entrar em produção, o contador desliga o modo homologação: a partir daí, processo enviado não pode mais ser excluído, e o registro selado fica preservado (a regra vale no servidor).

**Para começar:** o contador cadastra os setores (Setores), instala o assunto das retenções (Assuntos › Instalar modelo), cadastra o timbrado padrão da Prefeitura (Timbrados) e define o contador de cada UG (UGs). Depois disso o gerente de GAF (ou o servidor do setor) abre o processo em Fluxos › Novo processo. Servidores que não preenchem relatórios são cadastrados com o perfil "Servidor de setor" e incluídos no setor, com o cargo.

## Onde ficam os dados

**Modo local:** no navegador do computador (localStorage). Nada é enviado a servidores. Por isso:

- Use **Exportar dados** (arquivo `.json`) para fazer cópia de segurança, levar o relatório para outro computador ou enviá-lo a outra pessoa da equipe, que o abre com **Importar arquivo .json**.
- Limpar os dados de navegação apaga os relatórios salvos. Exporte antes.
- O mesmo arquivo aberto em navegadores diferentes (ou por endereços diferentes) mostra listas de relatórios independentes.

**Modo online:** no Cloud Firestore do projeto Firebase configurado em `js/config.js`, na região escolhida (recomenda-se São Paulo). O acesso é controlado pelas regras de `firestore.rules`, publicadas no console do Firebase. O botão **Exportar dados** continua disponível para guardar cópias em arquivo.

## Publicação como site

A plataforma é composta só de arquivos estáticos, sem servidor próprio nem etapa de compilação, e pode ser hospedada em qualquer servidor web. Ela está preparada para o **GitHub Pages**, que é gratuito:

1. No repositório do GitHub, envie esta pasta para o ramo `main`.
2. Em **Settings › Pages**, em *Build and deployment*, escolha **Deploy from a branch**, ramo `main`, pasta `/ (root)`.
3. Em cerca de um minuto, o site estará em `https://<usuario>.github.io/<repositorio>/`.

Para atualizar o site depois de alterar os arquivos, faça um novo `git push`.

## Estrutura

```
index.html              página única da aplicação
firestore.rules         regras de segurança do banco (modo online), publicadas no console do Firebase
css/app.css             estilos
js/config.js            configuração: vazio = modo local; dados do Firebase = modo online
js/util.js              formatação pt-BR, datas, CNPJ, marcadores
js/schema.js            modelo de dados, tipos de entidade e textos-padrão
js/storage.js           salvamento local, importação e exportação
js/organograma.js       desenho do organograma (SVG) e imagem PNG para o Word
js/builder.js           montagem do documento e verificações de consistência
js/render-html.js       pré-visualização
js/render-docx.js       geração do DOCX
js/render-pdf.js        geração do PDF
js/editor.js            formulários e tabelas editáveis de cada seção
js/diff.js              diferenças campo a campo (histórico), mesclagem e rótulos dos campos
js/ui.js                componentes do modo online: diálogos, situação, progresso, planilha
js/nuvem.js             modo online: login, usuários, UGs, relatórios, histórico, versões e log (Firebase)
js/acesso.js            tela de entrada, configuração inicial, troca de senha e menu do usuário
js/painel.js            páginas Relatórios e Acompanhamento
js/admin.js             cadastro de UGs, usuários e configurações (master)
js/historico.js         histórico do relatório e log de auditoria
js/selo.js              selo por hash (SHA-256 encadeado) e preparo dos anexos
js/fluxos-modelos.js    layouts de conteúdo (retenções da EFD-Reinf, comunicação e geral), prazos e assuntos-padrão
js/fluxos.js            regras de negócio: ações permitidas, pastas, tramitação, setores, assuntos, anexos e selos
js/fluxos-ui.js         componentes comuns das telas (menus, seletor de destinatários)
js/fluxos-pastas.js     pastas das caixas: triagem automática, mover e gerenciar
js/fluxos-caixas.js     caixas pessoal e dos setores, novo processo e acompanhamento
js/fluxos-processo.js   página do processo: conteúdo, roteiro, ações assinadas, anexos e tramitação
js/fluxos-admin.js      telas Setores e Assuntos (contador) e Timbrados
js/timbrado.js          papel timbrado: cadastro, importação de .docx, imagens
js/comunicacao.js       CI, ofício e despacho: pré-visualização, PDF e Word em papel timbrado
js/fluxos-pdf.js        PDF do processo com o registro de tramitação e os selos
js/app.js               telas, rotas, ações e fluxo de envio/aprovação
vendor/                 bibliotecas de terceiros, incluídas para funcionar sem CDN
docs/                   guia de configuração do modo online
dev/                    ferramentas de teste (não usadas pelo site)
CLAUDE.md               notas do projeto para o assistente Claude
```

Para mudar os textos-padrão ou incluir um novo tipo de entidade, edite `js/schema.js`. Para incluir uma seção ou um quadro, altere `js/builder.js` (documento) e `js/editor.js` (formulário). Campos novos ganham rótulo no histórico em `js/diff.js`.

## Testes (para manutenção)

Em `dev/firebase/`, com Node.js, Java 11 ou superior e o Playwright com o Chromium instalados:

- `npm install` instala as ferramentas (emuladores do Firebase);
- `npm run test:regras` executa os testes das regras de segurança no emulador;
- `npm run test:e2e` executa o roteiro completo no navegador: configuração inicial, cadastros, preenchimento, envio, devolução, edição simultânea, restauração, aprovação, painel e log;
- `npm run test:e2e-fluxos` executa o roteiro do módulo Fluxos (187 verificações): cadastro de setor e assuntos, abertura e preenchimento do processo, anexo, envio assinado com senha, cancelamento e reenvio, acesso negado a outra UG, caixa do setor e novo membro, recebimento automático ao abrir, resposta, correção e reencaminhamento, pausa, interessado, transmissão, arquivamento, conferência de selos, PDF, acompanhamento, processo geral com roteiro, comunicações numeradas por setor (número escrito no formato do setor, sem repetir), despachos em papel timbrado, detecção de adulteração, servidor de setor abrindo as retenções e pastas com triagem automática (inclusive o aviso quando o roteiro do assunto manda os processos para outra caixa), além da exclusão de processos e do modo homologação (rascunho, processo enviado, lote, esvaziar pasta, setor de teste e limpeza com a numeração zerada).

## Bibliotecas incluídas

- [docx](https://github.com/dolanmiu/docx) 9.5.1 (licença MIT)
- [pdfmake](https://github.com/bpampuch/pdfmake) 0.2.12 (licença MIT), com a fonte Roboto (licença Apache 2.0)
- [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1 (licença MIT), usada nos Fluxos para incorporar os anexos ao PDF do processo e carimbá-los
- [Firebase JS SDK](https://github.com/firebase/firebase-js-sdk) 13.1.0, versões *compat* de app, auth e firestore (licença Apache 2.0); carregado só no modo online
