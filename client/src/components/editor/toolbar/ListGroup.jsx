import { useState } from 'react';
import { ensureRootListId } from '../extensions/multiLevelList.js';
import MultiLevelListDialog from './MultiLevelListDialog.jsx';
import ToolbarButton from './ToolbarButton.jsx';
import { useCellCommands } from './useCellCommands.js';
import { CELL_COMMAND } from '../../../utils/cellCommands.js';

/**
 * Группа «Списки» (Правка 4).
 * Маркированный/нумерованный список, понижение и повышение уровня (Tab / Shift+Tab)
 * и настройка многоуровневого списка — до 9 уровней, как в Word.
 *
 * При выделении нескольких ячеек таблицы списки и отступы применяются к
 * содержимому каждой ячейки (ТЗ «Общее редактирование нескольких ячеек
 * таблицы», п. 3, 6), а настройки уровней — к каждому списку ячейки.
 */
export default function ListGroup({ editor }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const { cells, editorReady, ready, run } = useCellCommands(editor);

  // Состояние списка показывает только активный редактор: при выделении
  // ячеек выделения текста в нём нет
  const isBullet = !cells && editorReady && editor.isActive('bulletList');
  const isOrdered = !cells && editorReady && editor.isActive('orderedList');
  // В ячейках команда сама поднимает/опускает пункт, если есть что — кнопки
  // доступны, пока выделены ячейки
  const canIndent = cells || (editorReady && editor.can().sinkListItem('listItem'));
  const canOutdent = cells || (editorReady && editor.can().liftListItem('listItem'));

  // После создания списка сразу выдаём listId: так нумерация списков независима
  const toggleList = (command, kind) => {
    run(CELL_COMMAND.LIST, { list: kind }, () => {
      command();
      ensureRootListId(editor);
      return true;
    });
  };

  return (
    <>
      <ToolbarButton
        icon="list"
        label="Маркированный список"
        hint="Ctrl+Shift+8"
        active={isBullet}
        disabled={!ready}
        onClick={() => toggleList(() => editor.chain().focus().toggleBulletList().run(), 'bullet')}
      />
      <ToolbarButton
        icon="listOrdered"
        label="Нумерованный список"
        hint="Ctrl+Shift+7"
        active={isOrdered}
        disabled={!ready}
        onClick={() => toggleList(() => editor.chain().focus().toggleOrderedList().run(), 'ordered')}
      />
      <ToolbarButton
        icon="indentDecrease"
        label="Повысить уровень"
        hint="Shift+Tab"
        disabled={!canOutdent}
        onClick={() => run(CELL_COMMAND.OUTDENT, undefined, () => editor.chain().focus().liftListItem('listItem').run())}
      />
      <ToolbarButton
        icon="indentIncrease"
        label="Понизить уровень"
        hint="Tab"
        disabled={!canIndent}
        onClick={() => run(CELL_COMMAND.INDENT, undefined, () => editor.chain().focus().sinkListItem('listItem').run())}
      />
      <ToolbarButton
        icon="listTree"
        label="Многоуровневый список"
        hint="Настройка уровней"
        disabled={!ready}
        onClick={() => setDialogOpen(true)}
      />

      {dialogOpen && (
        <MultiLevelListDialog
          editor={editor}
          cells={cells}
          onApplyCells={(levels) => run(CELL_COMMAND.LIST_LEVELS, { levels }, () => false)}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </>
  );
}
