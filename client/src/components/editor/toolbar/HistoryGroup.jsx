import ToolbarButton from './ToolbarButton.jsx';
import { TABLE_HISTORY_COMMAND, useTableSelectionStore } from '../../../store/tableSelectionStore.js';
import { useCellCommands } from './useCellCommands.js';

/**
 * Отмена/повтор действий (история Tiptap, Ctrl+Z / Ctrl+Y).
 * При выделении нескольких ячеек таблицы кнопки отменяют/повторяют шаг
 * истории таблицы: одна команда панели — одна отмена на всех ячейках
 * (ТЗ «Общее редактирование нескольких ячеек таблицы», п. 7).
 */
export default function HistoryGroup({ editor }) {
  const { cells, editorReady, run } = useCellCommands(editor);
  const canUndoTable = useTableSelectionStore((state) => Boolean(state.selection?.canUndo));
  const canRedoTable = useTableSelectionStore((state) => Boolean(state.selection?.canRedo));

  const canUndo = cells ? canUndoTable : editorReady && editor.can().undo();
  const canRedo = cells ? canRedoTable : editorReady && editor.can().redo();

  return (
    <>
      <ToolbarButton
        icon="undo"
        label="Отменить"
        hint="Ctrl+Z"
        disabled={!canUndo}
        onClick={() => run(TABLE_HISTORY_COMMAND.UNDO, undefined, () => editor.chain().focus().undo().run())}
      />
      <ToolbarButton
        icon="redo"
        label="Повторить"
        hint="Ctrl+Y"
        disabled={!canRedo}
        onClick={() => run(TABLE_HISTORY_COMMAND.REDO, undefined, () => editor.chain().focus().redo().run())}
      />
    </>
  );
}
