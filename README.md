# Fude VN Engine

Editor de visual novels por nodes, com prévia ao vivo e modo jogador. Feito para Windows.

## Como instalar

1. Abra a página de [Releases](https://github.com/GabrielRLemes/fude-releases/releases/latest).
2. Baixe o **`Fude-Launcher-Setup-x.y.z.exe`** e execute.
3. O launcher instala o Fude VN Engine. Depois disso, é só abrir o launcher para buscar atualizações. Não precisa voltar ao GitHub.

O launcher já traz uma cópia do editor, então instala mesmo sem internet na primeira vez.

O Windows pode mostrar o aviso do SmartScreen ("O Windows protegeu o computador"), porque os instaladores não têm certificado pago. Clique em **Mais informações › Executar assim mesmo**.

### Versões do editor

| Arquivo | Para quem |
|---|---|
| `Fude-VN-Engine-Lite-Setup-x.y.z.exe` | A versão normal, **sem o gerador de imagens**. É a que o launcher instala. |
| `Fude-VN-Engine-Setup-x.y.z.exe` | A versão completa, com o gerador de imagens por IA (exige um ComfyUI rodando no seu PC). |

Seus projetos ficam em `Documentos\T3 VN Studio\projetos`, ou em qualquer pasta que você escolher (arquivos `.feng`). Atualizar não apaga projetos nem preferências.

## Segurança das atualizações

Cada release tem um `manifest.json` assinado (Ed25519). O launcher só instala um arquivo se o nome, o tamanho e o SHA-512 batem com o manifesto assinado. Só baixa do GitHub e nunca volta para uma versão mais antiga.

## Código

- `engine/`: o editor (React + React Flow + Electron).
- `launcher/`: o Fude Launcher (Electron).
- `scripts/publicar.ps1`: gera, assina e publica um release.

```powershell
cd engine
npm install
npm run dev        # editor no navegador
npm test           # testes
npm run dist       # instalador (FUDE_EDITION=lite para a versão sem gerador)
```

Licenças de terceiros: [`engine/LICENCAS-TERCEIROS.md`](engine/LICENCAS-TERCEIROS.md).
