@AGENTS.md

## Notas só para o Claude

- O parceiro é o Codex. Chame-o pelo T3: `mcp__t3-code__delegate_task` com `target: {providerInstanceId: "codex", model: "gpt-6.3-astra", options: {reasoningEffort: "<low|medium|high>"}}`. Detalhes na skill `dupla`.
- No T3 você não tem computer use nem gerador de imagens. Delegue os dois ao Codex. A skill pessoal `codex-imagem` (via `codex exec`) é só um plano B, para quando o T3 não estiver disponível.
