/**
 * «Цвета системы» — фиксированный набор с названиями. Общий для рамок
 * выделения картинки (utils/image.js → IMAGE_SHAPE_SYSTEM_COLORS), маркеров
 * картинки (utils/image.js → IMAGE_MARKER_SYSTEM_COLORS) и палитры
 * заливки (utils/fill.js → FILL_SYSTEM_COLORS, п. 3.1 ТЗ «Заливка»): списки
 * не должны разойтись. «Бирюзовый» — ещё и цвет маркера по умолчанию
 * (utils/notes.js → IMAGE_MARKER_DEFAULT_COLOR).
 *
 * Модуль без зависимостей: его импортируют и заливка, и таблица (через
 * fill.js), поэтому циклов импортов не возникает.
 */
export const SYSTEM_COLORS = [
  { value: '#E03131', name: 'красный' },
  { value: '#2F71C8', name: 'синий' },
  { value: '#2F9E44', name: 'зелёный' },
  { value: '#E0A458', name: 'оранжевый' },
  { value: '#8B5CF6', name: 'фиолетовый' },
  { value: '#0D9488', name: 'бирюзовый' },
  { value: '#1F1B16', name: 'чёрный' },
  { value: '#FFFFFF', name: 'белый' },
];