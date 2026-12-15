// O que existe de verdade na pasta de arquivos do projeto. Confere ao abrir, quando a lista muda e quando a janela volta
// ao foco. Falha de leitura deixa `files` em null: sem saber, o editor nao acusa arquivo nenhum.

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { assetUses } from '../core/assets';
import type { Project, ValidationIssue } from '../core/types';
import { brokenImages, recheckMissing } from '../preview/imageGate';
import type { ProjectStore } from './projectStore';

export const useAssetDisk = create<{ ref: string | null; files: ReadonlySet<string> | null }>(() => ({ ref: null, files: null }));

export function useWatchAssets(project: Project | null, ref: string | null, store: ProjectStore): ReadonlySet<string> | null {
  const names = project?.assets.map((a) => a.file).sort().join('\n') ?? '';
  useEffect(() => {
    if (!ref) return useAssetDisk.setState({ ref: null, files: null });
    if (useAssetDisk.getState().ref !== ref) useAssetDisk.setState({ ref, files: null });
    let last = 0; // so a conferencia mais nova vale: uma resposta atrasada nao desfaz a atual
    const check = () => {
      const turn = ++last;
      void store.listAssets(ref).then(
        (list) => {
          if (turn !== last) return;
          recheckMissing();
          const old = useAssetDisk.getState().files;
          if (old && old.size === list.length && list.every((f) => old.has(f))) return;
          useAssetDisk.setState({ files: new Set(list) });
        },
        () => { if (turn === last) useAssetDisk.setState({ files: null }); },
      );
    };
    check();
    window.addEventListener('focus', check);
    return () => {
      last++;
      window.removeEventListener('focus', check);
    };
  }, [ref, store, names]);
  return useAssetDisk((s) => (s.ref === ref ? s.files : null));
}

/** arquivo que esta na pasta mas nao abriu como imagem (so se sabe depois de tentar mostrar) */
export function useBrokenIssues(project: Project | null, ref: string | null, store: ProjectStore): ValidationIssue[] {
  const broken = useSyncExternalStore(brokenImages.subscribe, brokenImages.get);
  const files = useAssetDisk((s) => (s.ref === ref ? s.files : null)); // sumido ja tem o aviso dele
  return useMemo(() => {
    if (!project || !ref || !broken.size) return [];
    const bad = project.assets.filter((a) => a.kind === 'image' && (!files || files.has(a.file)) && broken.has(store.assetUrl(ref, a)));
    if (!bad.length) return [];
    const uses = assetUses(project);
    return bad.map((a) => {
      const use = uses.find((u) => u.assetId === a.id);
      return {
        severity: 'warning', message: `"${a.name}" não abriu como imagem. O arquivo pode estar corrompido.`,
        assetId: a.id, ref: use?.ref, characterId: use?.characterId,
      };
    });
  }, [project, ref, store, broken, files]);
}

/** url de imagem para miniaturas: arquivo sumido ou que nao abre vira null e o palco desenha o substituto */
export function useThumbUrl(project: Project | null, ref: string | null, store: ProjectStore) {
  const broken = useSyncExternalStore(brokenImages.subscribe, brokenImages.get);
  const files = useAssetDisk((s) => (s.ref === ref ? s.files : null));
  return useCallback((id: string | null | undefined) => {
    const a = id && ref ? project?.assets.find((x) => x.id === id) : undefined;
    if (!a || a.kind !== 'image' || (files && !files.has(a.file))) return null;
    const url = store.assetUrl(ref!, a);
    return broken.has(url) ? null : url;
  }, [project, ref, store, files, broken]);
}
