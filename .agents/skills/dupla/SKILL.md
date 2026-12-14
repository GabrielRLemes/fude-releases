---
name: dupla
description: Protocolo de trabalho em dupla Claude (Opus) + Codex (GPT-6.3) neste projeto, orquestrado pelo T3 Code. Use em toda tarefa não trivial (feature, bug sem causa clara, decisão de arquitetura, formato de dados, dependência nova, arte, teste do app rodando) para dividir o trabalho, pedir revisão ao parceiro e só entregar quando os dois aprovarem. Não use para mudanças triviais de uma linha.
---

# Dupla: Claude + Codex até o consenso

Você é o **líder** se o pedido chegou a você pelo usuário. O outro modelo é o **parceiro**, e você fala com ele pelo T3.

## Como falar com o parceiro

Use a ferramenta `delegate_task` do servidor MCP `t3-code`. Na primeira vez em cada thread, chame `orchestrator_capabilities` uma vez para confirmar os modelos. No Claude essas ferramentas vêm adiadas: carregue antes com `ToolSearch` (`select:mcp__t3-code__delegate_task,mcp__t3-code__orchestrator_capabilities`).

| Parceiro | `target` |
|---|---|
| Codex | `{"providerInstanceId":"codex","model":"gpt-6.3-astra","options":{"reasoningEffort":"medium"}}` |
| Claude | `{"providerInstanceId":"claudeAgent","model":"claude-opus-5-5","options":{"effort":"medium"}}` |

- O parceiro **não vê o seu histórico**. Todo `task` precisa ser autossuficiente: objetivo, caminhos dos arquivos, critérios de aceite, o que NÃO fazer e o formato da resposta.
- Use `mode:"wait"` quando o próximo passo depende da resposta. Senão, `async`, e siga o `next` que o T3 devolver, sem ficar consultando o status em loop.
- Cada nova rodada de revisão é um **novo** `delegate_task` com: o brief, os achados anteriores e as suas respostas a cada objeção.
- Git: repositório público `GabrielRLemes/fude-releases` (código + releases). Commit só de versão APROVADA, push/release só com OK do diretor, nada de segredos. Nunca use `isolation:"worktree"`. Trabalho paralelo é sempre `shared`, com a lista de arquivos de cada um no `task`. Dois modelos nunca editam o mesmo arquivo ao mesmo tempo: faça em sequência.
- **Multiagentes internos estão liberados.** Escreva no `task`: "Você pode usar seus próprios subagentes internos para partes paralelas." O Codex usa os subagentes dele e o Claude usa a ferramenta `Agent`.
- Imagem e computer use: delegue ao Codex, dizendo explicitamente "use sua ferramenta de geração de imagem" (`image_gen.imagegen`) ou "use computer use" (`cua_repl`). Salve as imagens em `assets/` (ou na pasta que o pedido indicar) e confira o arquivo gerado antes de aceitar.
- Receita testada do `cua_repl` (cole no `task` para poupar tentativas): `cua.computer.launch_app({app:'<exe>'})` → `cua.listWindows({emit:false})` para achar o `windowId` → `cua.getApp({windowId})` → `app.getScreenshot()`, `app.click([x,y])`, `app.pressKey('<tecla>')` → feche a janela e confirme com `cua.listWindows()`. Nunca chame `getApp` sem o `windowId`.

## Fluxo

Escolha a trilha **antes** de começar:

| Trilha | Quando | Consenso |
|---|---|---|
| **Solo** | Trivial: ≤ ~30 linhas, sem decisão de design | Nenhum. Faça e entregue |
| **Revisão** | Mudança média, com caminho claro | Só a Fase 3 |
| **Completa** | Arquitetura, dados, dependências, remoções, feature grande, arte-chave | Fases 1 a 3 |

### Fase 1: Plano (só na trilha completa)

1. O líder escreve o plano curto em `.dupla/rodadas/<AAAA-MM-DD>-<tema>.md`: objetivo, opções consideradas, escolha, critérios de aceite, divisão por modelo e testes previstos (só os necessários).
2. O parceiro critica o plano (`role:"review"`, esforço `medium`; `high` se for arquitetura).
3. Repita até sair `APROVADO`, no máximo 3 rodadas. Registre a decisão em `.dupla/decisoes.md`.

### Fase 2: Execução

Divida pelos pontos fortes (tabela em `AGENTS.md`). Cada um implementa a sua parte e roda **só os testes que tocam o que mudou**.

### Fase 3: Verificação cruzada

1. Quem implementou entrega ao revisor: os caminhos e as faixas de linhas alteradas (não há `git diff`), os testes rodados com o resultado e o que ficou de fora.
2. O revisor lê o diff e **roda ele mesmo** os testes do critério de aceite, sem confiar no relato. Quando o resultado é visual ou de interação, o Codex testa o app de verdade com computer use.
3. Na última rodada, a suíte completa roda uma vez (skill `verify-and-stop`).
4. Só entregue ao usuário com `APROVADO` do parceiro na versão final. Diga quem fez o quê e quem aprovou.

## Formato do veredito (obrigatório, curto)

```
VEREDITO: APROVADO | OBJEÇÕES
TESTES: <comando> -> <resultado>   (um por linha, só os que você rodou)
OBJEÇÕES:
- [bloqueante|menor] <arquivo:linha> <problema> -> <correção sugerida>
```

`menor` não bloqueia: o líder corrige ou justifica, e não precisa de nova rodada só por isso. Uma objeção `bloqueante` precisa ser corrigida ou rebatida com evidência.

## Impasse

Depois de 3 rodadas sem acordo, pare. Leve ao usuário, em português, as duas posições lado a lado, com prós, contras e a sua recomendação. Não decida sozinho.

## Economia

- Mande caminhos e diffs, nunca arquivos inteiros. O parceiro lê o que precisar.
- Não peça revisão de algo que não mudou desde o último `APROVADO`.
- Não rode a mesma bateria de testes duas vezes na mesma versão do código.
- Mensagens entre agentes em estilo caveman (curto e técnico). Com o usuário, português claro.
- Skills de disciplina disponíveis para os dois: `investigate-first`, `surgical-patch`, `lean-build`, `safe-refactor`, `migration`, `verify-and-stop`, `caveman-review`. No Claude elas têm o prefixo `caveman:` (ex.: `caveman:verify-and-stop`).
