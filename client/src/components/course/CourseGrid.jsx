import { useMemo } from 'react';
import LiveStatus from '../ui/LiveStatus.jsx';
import useListReorder from '../ui/useListReorder.js';
import AddCourseCard from './AddCourseCard.jsx';
import CourseCard from './CourseCard.jsx';

/**
 * Сетка курсов. В режиме редактора карточки переставляются перетаскиванием
 * целиком — ручки «≡» нет, строку тянут за свободное место карточки (на тач —
 * долгое нажатие), onReorder(orderedIds) сохраняет порядок; в просмотре
 * перетаскивания нет.
 */
export default function CourseGrid({ courses, onEdit, onDelete, onAdd, onExport, onPrint, onDuplicate, onReorder }) {
  const courseIds = useMemo(() => courses.map((course) => course.id), [courses]);
  const reorder = useListReorder(courseIds, onReorder);
  const canDrag = Boolean(onReorder) && courses.length > 1;

  return (
    <div className="course-grid">
      {courses.map((course) => (
        <CourseCard
          key={course.id}
          course={course}
          onEdit={onEdit ? () => onEdit(course) : undefined}
          onDelete={onDelete ? () => onDelete(course) : undefined}
          onExport={onExport ? () => onExport(course) : undefined}
          onPrint={onPrint ? () => onPrint(course) : undefined}
          onDuplicate={onDuplicate ? () => onDuplicate(course) : undefined}
          dragProps={
            canDrag
              ? {
                  ...reorder.rowProps(course.id),
                  ...reorder.handleProps(course.id),
                  className: [
                    reorder.dragId === course.id ? 'is-dragging' : '',
                    reorder.overId === course.id && reorder.dragId !== course.id ? 'is-drop-target' : '',
                  ]
                    .filter(Boolean)
                    .join(' '),
                }
              : null
          }
        />
      ))}
      <LiveStatus text={reorder.notice} />

      {onAdd && <AddCourseCard onClick={onAdd} />}
    </div>
  );
}
