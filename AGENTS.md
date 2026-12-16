# T3 Visual Novel Studio: regras da dupla Claude + Codex

Este projeto é feito por **dois modelos em dupla**, orquestrados pelo T3 Code:

- **Claude** (Opus 5.5, provider `claudeAgent`, modelo `claude-opus-5-5`)
- **Codex** (GPT-6.3, provider `codex`, modelo `gpt-6.3-astra`)

Quem recebe o pedido do usuário é o **líder** da tarefa. O outro é o **parceiro**. O protocolo completo está na skill `dupla` (`.claude/skills/dupla` e `.agents/skills/dupla`). Carregue-a antes de qualquer tarefa que não seja trivial.

## Quem faz o quê (padrão, não dogma)

| Claude (Opus) | Codex (GPT-6.3) |
|---|---|
| Arquitetura, planejamento e decisões de design | Implementação rápida e refatorações mecânicas |
| Roteiro, diálogos e textos do visual novel | Rodar e depurar testes, build e terminal |
| UI/UX e frontend | Geração e edição de imagens (sprites, fundos, CGs, ícones) |
| Revisão de código, segurança e documentação | Computer use (mouse e teclado) para testar o app rodando de verdade |
| | Browser, desempenho e scripts de automação |

Os dois revisam o trabalho um do outro. O dono de uma tarefa nunca aprova o próprio trabalho sozinho.

## Git (desde 14/12/2026)

O código e os instaladores ficam no repositório **público** `GabrielRLemes/fude-releases`. O launcher lê os releases desse repositório. Foi decisão do diretor.
- Um commit por versão entregue, só com `APROVADO`. Push e release só com o OK do diretor.
- Nunca use `isolation:"worktree"` no T3. Nunca crie outros repositórios ou remotos.
- O repositório é público: nunca commite segredos, chaves, tokens nem dados pessoais. A chave de release fica em `%USERPROFILE%\.fude`. Confira o `.gitignore` antes de cada commit.
- Ao passar trabalho ao parceiro, liste os arquivos e as faixas de linhas. `git diff` também serve, mas só depois que o repositório existir.

## Regra de entrega

Nada é entregue ao usuário como "pronto" sem o **veredito `APROVADO` do parceiro** na mesma versão do trabalho. Se depois de 3 rodadas ainda houver objeção, pare e leve ao usuário as duas posições, resumidas lado a lado.

## Economia (sempre)

- **Trivial não vai para consenso.** Mudanças pequenas sem decisão de design (≤ ~30 linhas, sem API, formato de dados, dependência ou remoção) são feitas por um modelo só.
- **Mande caminhos, não conteúdo.** Planos, decisões e achados ficam em `.dupla/`, e a mensagem ao parceiro cita o caminho e o diff, nunca arquivos inteiros.
- **Testes com alvo.** Durante o trabalho, rode só os testes do que mudou. A suíte completa roda uma vez, no portão final. Não repita um teste que já passou na mesma versão.
- **Esforço proporcional.** Revisão de diff pequeno: esforço `low`/`medium`. Arquitetura e bug difícil: `high`. `xhigh`/`max` só quando o usuário pedir.
- Use as skills de disciplina instaladas: `investigate-first` (bug sem causa clara), `surgical-patch` (correção pequena), `lean-build` (feature nova), `safe-refactor`, `migration` e `verify-and-stop` (portão final).
- Saída de comandos passa pelo **RTK** automaticamente. Respostas entre agentes usam o estilo **caveman** (curto e técnico). Com o usuário, fale em **português claro**.

## Skills de mattpocock/skills (locais, fora do git)

`diagnosing-bugs`, `tdd`, `prototype` e `codebase-design` entram sozinhas quando o caso pede. `grill-me`, `handoff` e `wait-what` só quando o diretor chama. Onde elas divergem deste arquivo, vale este arquivo:
- Bug: `investigate-first` para achar a causa; `diagnosing-bugs` quando for difícil, intermitente ou de desempenho.
- `tdd`: os pontos de teste são decididos pela dupla no plano, sem perguntar ao diretor. A revisão é do parceiro, não da skill `code-review`.
- `prototype`: o protótipo fica em `.dupla/prototipos/`. Nada de branch descartável nem de código de protótipo no `engine/`.
- Nenhuma delas autoriza subagentes, commit, push ou issue. `grilling` só roda se o diretor pedir para ser questionado.

## Registro

- Decisões importantes: uma linha em `.dupla/decisoes.md` (data, decisão, quem propôs, quem aprovou).
- Rodadas de consenso em andamento: `.dupla/rodadas/<AAAA-MM-DD>-<tema>.md`.
- Para conferir se o ambiente da dupla está saudável: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verificar-dupla.ps1`.
