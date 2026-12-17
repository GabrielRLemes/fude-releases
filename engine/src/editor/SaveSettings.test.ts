import { expect, it } from 'vitest';
import { createEmptyProject } from '../core/demo';
import { nodesOfType } from '../core/graph';
import { DEFAULT_SAVE_CONFIG } from '../core/systems/api';
import { setSaveOption } from './SaveSettings';
import { useEditor } from './store';

it('cria e altera a mesma configuração, com um Desfazer por edição', () => {
  const editor = useEditor.getState;
  const read = () => nodesOfType(editor().project!, 'saveConfig').map(n => n.node.data);
  editor().openProject('teste', createEmptyProject());
  expect(read()).toEqual([]);
  editor().mutate(p => setSaveOption(p, 'slots', 5));
  expect(read()).toEqual([{ ...DEFAULT_SAVE_CONFIG, slots: 5 }]);
  editor().mutate(p => setSaveOption(p, 'quicksave', false));
  expect(read()).toEqual([{ ...DEFAULT_SAVE_CONFIG, slots: 5, quicksave: false }]);
  editor().undo();
  expect(read()).toEqual([{ ...DEFAULT_SAVE_CONFIG, slots: 5 }]);
  editor().undo();
  expect(read()).toEqual([]);
  editor().redo();
  expect(read()).toEqual([{ ...DEFAULT_SAVE_CONFIG, slots: 5 }]);
});
