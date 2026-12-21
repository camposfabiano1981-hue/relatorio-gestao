# Relatório de Gestão – Anexo II

Plataforma web para elaborar o **Relatório de Gestão (Anexo II)** da Prestação de Contas Anual, nos moldes da Resolução TCE-MS nº 273/2025. Atende a administração direta e a indireta: Prefeitura, Câmara, autarquias, fundações, fundos, RPPS, estatais dependentes e consórcios. Gera o documento final em **DOCX** e em **PDF/A** e permite assiná-lo com **certificado digital ICP-Brasil** (Assinador SERPRO), com vários signatários.

Funciona de dois modos:

- **Modo local** (padrão): sem login, com os dados salvos só no navegador. É o funcionamento original.
- **Modo online (multiusuário):** cada gerente de GAF entra com e-mail e senha e preenche os relatórios das UGs a que foi vinculado. Os contadores (perfil master) cadastram UGs e usuários, acompanham o andamento num painel, devolvem ou aprovam os relatórios e consultam o histórico completo e o log de auditoria. Os dados ficam no Firebase (Google), no plano gratuito. Para ativar, siga o guia **[docs/CONFIGURAR-FIREBASE.md](docs/CONFIGURAR-FIREBASE.md)**.

## Como usar

1. Abra `index.html` no Microsoft Edge ou no Google Chrome (duplo clique). Não é preciso instalar nada. Sem internet, só funciona o modo local.
2. Clique em **Novo relatório** e escolha o tipo de entidade e o exercício. No modo online, o contador cria o relatório de cada UG, um a um ou em lote.
3. Preencha as seções pelo menu lateral. Os textos-padrão já vêm adaptados ao tipo de entidade e podem ser editados.
4. Antes de gerar o documento, confira a aba **Verificações**.
5. Clique em **Gerar DOCX** ou **Gerar PDF** (o PDF sai em PDF/A-2u, com o texto pesquisável).
6. Para assinar com certificado digital, clique em **Assinar (ICP-Brasil)** (veja "Assinatura digital do relatório", abaixo).

### Recursos

- **Cálculos automáticos:** totais, percentual de execução das metas, despesa líquida com pessoal, conferência dos Restos a Pagar e competências mensais.
- **Colar do Excel:** copie um intervalo de células e cole (Ctrl+V) em qualquer campo de uma tabela. As linhas são criadas automaticamente e valores como `R$ 1.234,56` são reconhecidos.
- **Marcadores** nos textos, como `{denominacao}`, `{exercicio}`, `{gestor}` e `{loa}`, são substituídos automaticamente.
- **Orientações `[[...]]`:** trechos que precisam ser preenchidos pela unidade. Ficam destacados em amarelo no documento até serem substituídos.
- **Verificações de consistência:** CNPJ inválido, programas executados abaixo de 100% sem justificativa, saldo de Restos a Pagar que não fecha, contradição entre os Termos de Fomento, Colaboração e Parceria (Seção IV) e a Seção VII, itens exigidos pelo Anexo II que faltam nos contratos de gestão (Seção VI) e nos termos de parceria (Seção VII), período dos responsáveis fora do exercício, entre outras. Lembra também que o relatório deve ser assinado digitalmente pelo dirigente máximo (art. 10, § 1º).
- **PDF/A:** o **Gerar PDF** produz PDF/A-2u (ISO 19005-2, nível U), o formato de arquivamento de longo prazo: fontes embutidas, texto pesquisável e copiável (cada letra ligada ao seu caractere Unicode), perfil de cor sRGB e metadados XMP. A conformidade foi conferida no validador veraPDF.
- **Assinatura digital do relatório (ICP-Brasil):** o botão **Assinar (ICP-Brasil)** gera a versão do PDF/A para assinatura, com um campo reservado para cada signatário (o gestor da declaração e as assinaturas das considerações finais; quem aparece duas vezes assina uma só) e assina pelo **Assinador SERPRO**, programa gratuito do Governo Federal que funciona com certificado A1, A3 (token ou cartão) ou em nuvem de qualquer autoridade certificadora da ICP-Brasil. Cada pessoa assina o seu campo no próprio computador: quem assinou baixa o PDF e o envia ao próximo, que abre a página **`#/assinar`** do site (sem login), escolhe o arquivo e assina o dele. Cada assinatura é acrescentada no fim do arquivo (atualização incremental), sem alterar o que já foi assinado, e o carimbo "Documento assinado digitalmente" aparece acima da linha de assinatura. A plataforma avisa quando o certificado é de outra pessoa e descarta a assinatura que não confere. Nada é gravado nem enviado a servidor. Antes de enviar ao TCE-MS, confira o arquivo no [validar.iti.gov.br](https://validar.iti.gov.br/).
- **Textos de não ocorrência:** onde não houve nada a relatar (contingenciamento, Restos a Pagar, quadro próprio de pessoal, terceirização, benefícios previdenciários, diretoria e conselhos, cada quadro vazio da Seção IV, recomendações do controle interno, contrato de gestão e termos de parceria), basta marcar "não houve": entra um texto-padrão pronto, que pode ser editado ou restaurado. As Verificações listam essas declarações para conferência antes da aprovação.
- **Organograma (Seção I › Estrutura Organizacional):** ligue "Incluir organograma" e escreva as unidades, uma por linha: autoridade do topo, quem fica ao lado (vice, conselho), assessoramento e controle, colunas de órgãos subordinados (com ou sem título) e administração indireta (fundações, autarquias, em linha tracejada). O desenho é montado sozinho, aparece numa prévia ao vivo e sai igual na pré-visualização, no PDF (vetorial) e no Word (SVG, com imagem PNG de reserva para versões antigas). Substitui a lista de unidades no documento e passa para o exercício seguinte. Em todos os relatórios de Corumbá/MS, o organograma já vem preenchido com a estrutura do Poder Executivo (Lei Complementar nº 287/2021, alterada pela Lei Complementar nº 349/2024), e o gerente de GAF ajusta o que for preciso. Vem ligado na administração direta e nas unidades do Executivo (fundos, fundações, autarquias, RPPS e empresas, que recebem um texto situando a unidade no organograma); na Câmara e em consórcio, que não integram o Executivo, vem desligado. Em outros municípios, vem só a moldura, que cada UG preenche.
- **Criar o exercício seguinte:** copia cadastros e textos, zera os valores e leva o saldo final de Restos a Pagar para o saldo inicial do novo exercício.
- **Brasão na capa**, seções complementares opcionais com numeração romana automática e várias assinaturas.

### Recursos do modo online

- **Perfis:** contador (master), gerente de GAF, servidor de setor e ordenador de despesa. O gerente só vê e edita os relatórios das UGs a que foi vinculado; a regra é aplicada no servidor. O servidor de setor (Liquidação, Compras, Almoxarifado…) usa só os Fluxos, com a caixa pessoal e a dos setores de que é membro (o cargo de cada um fica no cadastro do setor). O ordenador de despesa também usa só os Fluxos, para assinar os documentos que lhe são pedidos (como o balancete mensal); o login dele é vinculado à UG na página UGs.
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
- **Pastas com triagem (como no FlowDocs):** cada caixa pode ter pastas e subpastas (até três níveis). Com triagem automática por assunto, unidade gestora ou remetente inicial, o processo da Caixa de Entrada vai direto para a pasta, por exemplo "EFD-Reinf" ou "Relatório do almoxarifado". Também se move o processo à mão ("Mover para", em lote, ou arrastando a linha até a aba). Se alguém de fora da caixa acrescentar informação a um processo guardado numa pasta, ele volta para a Caixa de Entrada com o aviso "Informação nova". O botão **"?"** de cada linha explica por que o processo está onde está e o que impede cada pasta de recebê-lo (só as retenções da EFD-Reinf têm UG; para os demais processos, a triagem é pelo assunto). A caixa pessoal é organizada por cada pessoa (botão "⚙ Pastas"); a do setor, pelo contador (botão "Pastas" na página Setores). O contador também vê **Todos os processos** e o **Acompanhamento mensal** das retenções e do balancete por competência, exportável em planilha (CSV).
- **Ações:** Enviar, Encaminhar (com cópia só para ciência), Responder e Responder todos, Adicionar informação, Pausar e Retomar, Arquivar e finalizar, arquivar só para mim ou no setor, Desarquivar, Cancelar o último trâmite, Adicionar interessado (acompanha e pode acrescentar informação, mas não tramita) e Alterar prazo. O botão **?** explica por que uma ação não aparece. Cada processo recebe um número sequencial por ano (ex.: 1/2026).
- **Recebimento:** quando o destinatário abre o processo (ou um membro do setor destinatário, em nome do setor), o sistema registra o trâmite **Recebido**, com nome, cargo, data e hora, selado na sequência da tramitação, sem pedir a senha. O remetente vê em Participantes quem recebeu e quando, e quem ainda não recebeu; depois do recebimento, o envio não pode mais ser cancelado.
- **Selo por hash:** cada ato é assinado com a senha do usuário e recebe um selo SHA-256 que inclui o conteúdo selado, os hashes dos anexos, o autor, o setor e o cargo em que agiu, os destinatários, a hora e o selo anterior. O botão **Conferir selos** refaz a cadeia no navegador e aponta qualquer alteração. O selo garante integridade e rastreabilidade, mas **não é assinatura digital ICP-Brasil**. Para ter valor como assinatura eletrônica, o município deve admiti-la por decreto ou portaria (Lei nº 14.063/2020, art. 5º).
- **Anexos** de até 3 MB por arquivo (até 10 MB no processo do balancete, para o PDF montado) ficam no próprio Firestore (sem custo adicional), com o hash calculado no navegador. É possível conferir se um arquivo do computador é idêntico ao anexado.
- **PDF do processo (⋮ Mais › Baixar PDF do processo, com os anexos):** resumo do processo, índice de anexos com o hash e registro de tramitação com os selos, **seguidos dos próprios documentos anexos**. Cada página anexada leva um carimbo com o nome do documento, o SHA-256 do arquivo e o trâmite e o selo que o selaram, e todas as folhas são numeradas (Fls. n/N). PDFs e imagens (PNG e JPEG) são incorporados; planilhas, XML, texto e outros tipos entram como folha de identificação com o hash. No cartão Anexos, PDFs e imagens também podem ser abertos na tela (**Abrir**).
- **Processo geral:** assunto que o sistema instala sozinho para o contador, sem roteiro, para qualquer documento ou despacho: o autor descreve o assunto, anexa os documentos e encaminha a quem quiser.
- **Comunicações (CI, ofício e despacho) em papel timbrado:** a CI e o ofício são criados pelo botão **Nova comunicação**, sem abrir processo, e recebem o número no envio. Quem envia escreve o número do jeito que o seu setor numera (ex.: Ofício nº 045/2026/LIQ); o sistema sugere o seguinte ao último do setor, no mesmo formato, aceita um número maior ou menor e só não deixa repetir o mesmo número no setor e no ano. O **despacho** é feito dentro de qualquer processo (menu **Despacho**: encaminhar, devolver, juntar ou arquivar), em papel timbrado e selado com o trâmite. Quem redige preenche destinatário, texto e assinatura e vê a **pré-visualização no papel timbrado**; o documento sai em **PDF e em Word (.docx)** e, no PDF do processo, abre o arquivo antes dos anexos. Há um **timbrado padrão da Prefeitura** e cada UG pode ter o seu (aba **Timbrados**): o contador importa o arquivo .docx do papel timbrado (o navegador extrai o brasão, a faixa do rodapé, os textos e o endereço), marca o padrão, e cada UG duplica e ajusta o seu; ao redigir, cada pessoa escolhe qual timbrado usar. As imagens ficam no Firestore, não no repositório público.
- **Visualizador de documentos (como no FlowDocs):** o botão **Visualizar** do cartão Anexos abre o PDF ou a imagem na própria tela, com as folhas numeradas, zoom e o painel com as abas **Assinaturas** (quem assinou ou carimbou, pedidos de assinatura e versões assinadas fora), **Assinar**, **Carimbos** e **Arquivos**. O arquivo original nunca é alterado: as marcas ficam registradas nos trâmites e são desenhadas por cima das folhas. **Baixar › PDF com as marcações** gera o PDF com as assinaturas, os carimbos e as folhas numeradas.
- **Assinatura com a senha:** na aba Assinar, a pessoa informa o papel (ordenador de despesa, contador responsável…) e a senha; o selo de assinatura (nome, papel, cargo, data e hora, código e QR code de conferência) vai para a última folha, sem cobrir as marcas que já estão lá, e pode ser arrastado para outro lugar. Cada assinatura é um trâmite selado por hash.
- **Seção Assinar na página do processo:** quem tem assinatura pendente vê, logo abaixo dos botões do processo, a seção **✍ Assinar**, com cada documento, quem assina e a situação de cada um, e o formulário com papel, cargo e senha. No balancete montado, o carimbo vai a todas as folhas reservadas na montagem, com a senha do sistema ou com o certificado digital (ICP-Brasil); nos demais documentos, **Abrir e assinar** leva ao visualizador, para escolher onde pôr o carimbo.
- **Pedido de assinatura:** ao enviar, encaminhar ou responder (ou em ⋮ Mais › Pedir assinatura…), marca-se quem deve assinar quais PDFs, com o papel de cada um, ao mesmo tempo ou na ordem da lista. Quem deve assinar ganha acesso ao processo e o encontra na aba **✍ Para assinar** da caixa e no aviso "Assinatura pendente" da página do processo. A **assinatura em lote** (seleção na caixa › Assinar os selecionados) pede a senha uma vez e pode devolver cada processo a quem pediu.
- **Assinatura no gov.br ou com certificado ICP-Brasil (opcional):** na aba Assinar, baixa-se o PDF, assina-se no assinador do gov.br ou no programa do certificado e junta-se a versão assinada; o navegador lê as assinaturas do PDF (PAdES) e confere se o conteúdo continua íntegro. A validação oficial continua sendo a do validar.iti.gov.br.
- **Testar meu certificado digital (ICP-Brasil):** a página `#/certificado` (link na página Carimbos e na aba Assinar do visualizador; abre sem login) confere, passo a passo, se o **Assinador SERPRO** está aberto no computador, se o navegador autorizou a conexão com ele e se o certificado (A1, A3 em token ou cartão, ou em nuvem, de qualquer autoridade certificadora da ICP-Brasil) assina um PDF de teste montado no navegador, com o carimbo "Assinado digitalmente (ICP-Brasil)". A plataforma lê a assinatura (titular, emissor, validade, integridade) e o PDF pode ser baixado para conferir no validar.iti.gov.br. Nada é gravado nem enviado a servidor. O balancete montado já é assinado com o certificado dentro da plataforma (veja "Assinatura do balancete com certificado digital").
- **Meu carimbo de assinatura (como o carimbo de almofada):** cada pessoa monta o próprio carimbo na página **Carimbos** ou no visualizador (aba Assinar › Montar meu carimbo): as linhas (por exemplo, nome, cargo e registro no conselho), negrito e tamanho de cada linha, letra, alinhamento, borda (nenhuma, simples, dupla ou arredondada), cor da tinta, linha de assinatura, data e hora, código e QR code de conferência e fundo branco, com a prévia em tamanho real. O contador pode montar o carimbo de qualquer pessoa. Sem carimbo montado, vale o padrão (nome e cargo). Ao assinar, o carimbo vai para o registro selado da assinatura: mudá-lo depois não altera as assinaturas já feitas.
- **Carimbos:** o contador cadastra os modelos na página **Carimbos** (há os modelos RECEBIDO, CONFERIDO, CONFERE COM O ORIGINAL e VISTO, com nome, cargo e data preenchidos sozinhos). O carimbo é aplicado no visualizador, fica registrado num trâmite selado e pode ser retirado por quem o pôs (a retirada também fica registrada).
- **Conferência pública:** cada assinatura e cada carimbo têm um código (ex.: ABCD-EFGH-JK23) e um QR code que levam à página pública de conferência (`#/c/<código>`), sem login: ela mostra quem assinou, em que papel, quando, o documento, o processo, o SHA-256 do original e o selo do trâmite, e confere um arquivo do computador. Ninguém lista os códigos; só quem tem o código consulta.
- **Balancete mensal (assunto instalável):** o contador abre o processo da UG e da competência, monta o balancete (ou anexa um PDF pronto), assina como contador responsável e envia ao ordenador de despesa da UG, com o pedido de assinatura já marcado pelo roteiro; o ordenador assina (um a um ou em lote) e o processo volta ao contador, que o arquiva. O **Acompanhamento mensal** tem a rotina "Balancete mensal", com o ordenador de cada UG e quem ainda não assinou.
- **Montagem do balancete:** no processo do balancete, o botão **Montar o balancete…** recebe de uma vez os PDFs extraídos do SCPI e do banco, **com qualquer nome de arquivo**: a plataforma lê o texto de cada um e reconhece o documento (disponibilidade financeira, conciliação bancária, extratos, comparativos, balancetes financeiro, sintético e isolado, ordens de pagamento), lê o número da conta e põe tudo na ordem do modelo, agrupando por tipo (com várias contas bancárias, as conciliações de todas as contas, depois os extratos do SCPI de todas as contas, e assim por diante; os extratos do banco de cada conta ficam juntos). Arquivo idêntico ou documento repetido (mesmo texto em outro arquivo) fica de fora, com o motivo; o que não é reconhecido entra no fim, como "Outros documentos". A conferência avisa o que falta para cada conta e o documento de outro mês. Na tela dá para corrigir o tipo, a conta, a ordem e o que entra. A plataforma gera a **capa** ("Balancete mensal", com a UG, a competência e o índice dos documentos e das folhas; nome de arquivo longo e sem espaço quebra na linha, sem empurrar a tabela para fora da folha), junta tudo num PDF só (até 10 MB) e **reserva os lugares dos carimbos** do ordenador (à esquerda) e do contador (à direita) **na última folha de cada relatório**, no espaço em branco logo abaixo do conteúdo; a capa, os extratos do banco e os outros documentos não recebem carimbo. "Ver prévia" mostra o PDF com os lugares tracejados. Ao assinar (no visualizador ou em lote), o carimbo de cada um vai a todos os lugares reservados para ele, com uma só senha. O modelo (documentos, textos que os reconhecem, ordem, carimbo e conta) é editado em Assuntos › Balancete mensal.
- **Assinatura do balancete com certificado digital (ICP-Brasil):** no visualizador do balancete montado, o ordenador e o contador também podem clicar em **Assinar com certificado digital (ICP-Brasil)**. Com o **Assinador SERPRO** aberto no computador (certificado A1, A3 em token ou cartão, ou em nuvem, de qualquer autoridade certificadora da ICP-Brasil), a plataforma pede a senha do sistema e o Assinador pede o PIN uma vez: o carimbo "Assinado digitalmente (ICP-Brasil)" aparece em todas as folhas reservadas para a pessoa e a assinatura vale para o PDF inteiro. A segunda assinatura é acrescentada ao fim do arquivo, sem invalidar a primeira. A versão assinada fica no processo ("Abrir a versão assinada", "Baixar a versão assinada") e a página pública de conferência reconhece o PDF assinado. A assinatura com certificado ICP-Brasil é qualificada (Lei nº 14.063/2020, art. 4º, III); a validação oficial continua sendo a do [validar.iti.gov.br](https://validar.iti.gov.br/). Balancete montado antes desta versão precisa ser montado de novo para receber os campos do certificado.
- **Exclusão e modo homologação (só o contador):** o rascunho que nunca foi enviado pode ser excluído a qualquer momento (botão **Excluir** na linha, em **Todos os processos**). Durante os testes, o contador liga o **Modo homologação** (no alto da página Fluxos) e passa a poder excluir também os processos e as comunicações já enviados, com os trâmites selados e os anexos: pela linha, pela seleção em lote, por **Esvaziar esta pasta** (em qualquer caixa ou pasta) ou pela página do processo (⋮ Mais › Excluir o processo). **Limpar toda a homologação** exclui todos os processos e comunicações e, se marcado, zera a numeração (o próximo processo volta a ser o nº 1 do ano). Setores de teste sem processos podem ser excluídos na página Setores. Toda exclusão pede a senha e fica no log de auditoria. Ao entrar em produção, o contador desliga o modo homologação: a partir daí, processo enviado não pode mais ser excluído, e o registro selado fica preservado (a regra vale no servidor).

**Para começar:** o contador cadastra os setores (Setores), instala os assuntos das retenções e do balancete (Assuntos › Instalar modelo), os modelos de carimbo (Carimbos › Instalar modelos padrão), cadastra o timbrado padrão da Prefeitura (Timbrados) e define o contador de cada UG (UGs). Para o balancete, cadastra também o login de cada ordenador de despesa (Usuários, perfil "Ordenador de despesa") e o vincula à UG (UGs › Editar › Login do ordenador). Depois disso o gerente de GAF (ou o servidor do setor) abre o processo em Fluxos › Novo processo. Servidores que não preenchem relatórios são cadastrados com o perfil "Servidor de setor" e incluídos no setor, com o cargo.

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
js/render-pdf.js        geração do PDF (e da versão com os campos de assinatura)
js/pdfa.js              conversão do PDF em PDF/A-2u (metadados XMP, perfil de cor sRGB)
js/assinar-relatorio.js assinatura do relatório com certificado ICP-Brasil (diálogo do editor e página #/assinar)
js/editor.js            formulários e tabelas editáveis de cada seção
js/diff.js              diferenças campo a campo (histórico), mesclagem e rótulos dos campos
js/ui.js                componentes do modo online: diálogos, situação, progresso, planilha
js/nuvem.js             modo online: login, usuários, UGs, relatórios, histórico, versões e log (Firebase)
js/acesso.js            tela de entrada, configuração inicial, troca de senha e menu do usuário
js/painel.js            páginas Relatórios e Acompanhamento
js/admin.js             cadastro de UGs, usuários e configurações (master)
js/historico.js         histórico do relatório e log de auditoria
js/selo.js              selo por hash (SHA-256 encadeado) e preparo dos anexos
js/fluxos-modelos.js    layouts de conteúdo (retenções da EFD-Reinf, balancete, comunicação e geral), prazos e assuntos-padrão
js/balancete-montagem.js montagem do balancete: leitura e reconhecimento dos PDFs, ordem do modelo, capa, junção e lugares dos carimbos
js/fluxos-balancete.js  tela da montagem do balancete e editor do modelo da montagem (Assuntos)
js/fluxos-icp.js        assinatura do balancete montado com certificado ICP-Brasil (Assinador SERPRO)
js/fluxos-assinar.js    seção Assinar da página do processo (quem assina, situação e formulário)
js/fluxos-assinaturas.js assinaturas, carimbos e pedidos: marcas por documento, posição padrão, modelos, QR code
js/fluxos.js            regras de negócio: ações permitidas, pastas, tramitação, setores, assuntos, anexos e selos
js/fluxos-ui.js         componentes comuns das telas (menus, seletor de destinatários)
js/pades.js             leitura das assinaturas digitais (PAdES) de PDFs assinados no gov.br ou com certificado
js/fluxos-visualizador.js visualizador de documentos com as abas Assinaturas, Assinar, Carimbos e Arquivos
js/fluxos-pastas.js     pastas das caixas: triagem automática, mover e gerenciar
js/fluxos-caixas.js     caixas pessoal e dos setores, novo processo e acompanhamento
js/fluxos-processo.js   página do processo: conteúdo, roteiro, ações assinadas, anexos e tramitação
js/fluxos-admin.js      telas Setores e Assuntos (contador), Carimbos e Timbrados
js/fluxos-carimbo.js    editor do carimbo de assinatura pessoal (Meu carimbo)
js/timbrado.js          papel timbrado: cadastro, importação de .docx, imagens
js/comunicacao.js       CI, ofício e despacho: pré-visualização, PDF e Word em papel timbrado
js/fluxos-pdf.js        PDF do processo com o registro de tramitação, os selos e as marcas nos documentos
js/conferencia.js       página pública de conferência de assinaturas e carimbos (#/c/<código>)
js/icp.js               Assinador SERPRO (conexão local), PDF com assinatura digital PAdES e assinaturas acrescentadas por atualização incremental
js/certificado.js       página pública "Testar meu certificado digital" (#/certificado)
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
- `npm run test:e2e-fluxos` executa o roteiro do módulo Fluxos (292 verificações): cadastro de setor e assuntos, abertura e preenchimento do processo, anexo, envio assinado com senha, cancelamento e reenvio, acesso negado a outra UG, caixa do setor e novo membro, recebimento automático ao abrir, resposta, correção e reencaminhamento, pausa, interessado, transmissão, arquivamento, conferência de selos, PDF, acompanhamento, processo geral com roteiro, comunicações numeradas por setor (número escrito no formato do setor, sem repetir), despachos em papel timbrado, detecção de adulteração, servidor de setor abrindo as retenções e pastas com triagem automática (inclusive o aviso quando o roteiro do assunto manda os processos para outra caixa), a exclusão de processos e o modo homologação (rascunho, processo enviado, lote, esvaziar pasta, setor de teste e limpeza com a numeração zerada) e o balancete mensal (ordenador vinculado à UG, assinatura no visualizador, versão assinada no gov.br lida no navegador, pedido de assinatura pelo roteiro, aba Para assinar e assinatura em lote, carimbo aplicado e retirado, pedido avulso, PDF com as marcações, conferência pública sem login e acompanhamento) e a montagem do balancete (PDFs fictícios com nomes que não dizem o que são, duas contas, arquivo idêntico, documento repetido e documento desconhecido com nome longo; ordem por tipo, capa dentro das margens, lugares reservados abaixo do conteúdo e assinatura em todas as folhas reservadas, no visualizador e em lote) e a assinatura do balancete com certificado ICP-Brasil (Assinador SERPRO simulado com titulares fictícios: duas assinaturas sobre os campos reservados, conferidas pelo openssl, pdfsig e pyHanko).
- `npm run test:certificado` executa o roteiro da página "Testar meu certificado digital" com o Assinador SERPRO simulado (`assinador-simulado.js`, com certificado fictício gerado na hora pelo openssl; não precisa dos emuladores): orientação sem o Assinador e sem a autorização, cancelamento, erro do token, assinatura com resumo SHA-512 e SHA-256, resumo trocado acusado, o PDF assinado conferido pelo `openssl` e pelo `pdfsig`, o teste do PDF inteiro e o relatório técnico sem o CPF.
- `npm run test:assinatura` executa o roteiro do PDF/A e da assinatura do relatório com vários signatários (49 verificações), também com o Assinador simulado (dois titulares fictícios): PDF/A do "Gerar PDF", versão com os campos, assinatura no editor, cancelamento, certificado de outra pessoa, assinatura que não confere, aviso ao fechar sem baixar, segunda assinatura na página `#/assinar` e o arquivo final conferido pelo `openssl`, pelo `pdfsig` e, se configurados, pelo veraPDF (variável `VERAPDF`) e pelo pyHanko (variável `PYHANKO`).

## Bibliotecas incluídas

- [docx](https://github.com/dolanmiu/docx) 9.5.1 (licença MIT)
- [pdfmake](https://github.com/bpampuch/pdfmake) 0.2.12 (licença MIT), com a fonte Roboto (licença Apache 2.0)
- [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1 (licença MIT), usada para converter o relatório em PDF/A e acrescentar as assinaturas digitais e, nos Fluxos, para incorporar os anexos ao PDF do processo e desenhar as assinaturas e os carimbos
- [PDF.js](https://github.com/mozilla/pdf.js) 3.11.174, versão *legacy* (licença Apache 2.0, em `vendor/pdfjs/LICENSE`), usada no visualizador de documentos e carregada só quando ele é aberto
- [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4 (licença MIT), para o QR code de conferência
- [Firebase JS SDK](https://github.com/firebase/firebase-js-sdk) 13.1.0, versões *compat* de app, auth e firestore (licença Apache 2.0); carregado só no modo online
