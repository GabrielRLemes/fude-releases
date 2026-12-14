// Edicao do app: 'full' (com o gerador de imagens/ComfyUI) ou 'lite' (sem gerador, para os amigos).
// Definida no build (FUDE_EDITION -> import.meta.env.VITE_FUDE_EDITION). O valor vira literal, entao o
// Rollup corta os ramos do gerador na lite (inclusive o import dinamico do GeneratorWindow).

export type Edition = 'full' | 'lite';
export const EDITION: Edition = import.meta.env.VITE_FUDE_EDITION === 'lite' ? 'lite' : 'full';
export const HAS_GENERATOR = EDITION === 'full';
