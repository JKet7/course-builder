import {
  AlertCircle, AlignCenter, AlignLeft, AlignRight, Archive, ArrowLeft, ArrowRight, BookOpen, Bold, ChartColumn, Check, CheckSquare,
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Circle, CircleHelp, ClipboardList, ClipboardPaste, Code, Combine, Copy, Crop, Download, Eraser, Eye,
  ExternalLink, FileText, Flag, GraduationCap, GripVertical, Headphones, Heading1, Highlighter, Image, Italic, Layers, Link2, List,
  ListIndentDecrease, ListIndentIncrease, ListOrdered, ListTree, Loader2, LogOut, Menu, MessageSquare,
  MessageSquarePlus, Minus,
  MoreVertical, PaintBucket, Palette, Pause, Pencil, Pipette, Play, Plus,
  Printer, RefreshCw, Redo2, Save, Scale, ScrollText, Search, Settings, Square, Strikethrough, Table, Trash2, Triangle, Type, Underline,
  Ungroup, Undo2, Upload, User, Video, X,
} from 'lucide-react';

/**
 * Значок «Цвет текста»: линейная буква A без засечек (line-art).
 * Полоску текущего цвета под буквой рисует сама кнопка тулбара
 * (`.toolbar-color-text__bar`), поэтому у иконки только контур в `currentColor`.
 */
function TextColorIcon({ size = 18, className = '', ...props }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      <path d="M7.5 16.5 12 6.5l4.5 10" />
      <path d="M9.3 13.2h5.4" />
    </svg>
  );
}

/**
 * Значок «Рамка»: квадрат с рамкой (как в Word/Google Docs) — внешний контур
 * рисует рамку, внутренний квадрат показывает, что рамка обводит содержимое.
 * Полоску текущего цвета под значком рисует сама кнопка тулбара
 * (`.toolbar-border__bar`), поэтому у иконки только контур в `currentColor`.
 */
function BorderIcon({ size = 18, className = '', ...props }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      {...props}
    >
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <rect x="8" y="8" width="8" height="8" rx="1" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Значок сторон рамки для пресетов панели «Рамка» — как «Границы» в Word:
 * тонкий контур контейнера и толстая полоса на каждой включённой стороне
 * (.icon__side с data-side). Выключенные стороны не рисуются, поэтому по
 * значку сразу видно, какие стороны будут закрашены. Цвет — currentColor:
 * у отмеченного пресета он цвет темы, как у активных кнопок панели.
 */
export function BorderSidesIcon({ sides = [], size = 18, className = '', ...props }) {
  const on = (side) => sides.includes(side);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={['icon', className].filter(Boolean).join(' ')}
      aria-hidden="true"
      {...props}
    >
      <rect x="4" y="4" width="16" height="16" rx="2.5" strokeWidth="1" opacity="0.35" />
      {on('top') && <path className="icon__side" data-side="top" d="M5.5 4h13" strokeWidth="3" />}
      {on('right') && <path className="icon__side" data-side="right" d="M20 5.5v13" strokeWidth="3" />}
      {on('bottom') && <path className="icon__side" data-side="bottom" d="M5.5 20h13" strokeWidth="3" />}
      {on('left') && <path className="icon__side" data-side="left" d="M4 5.5v13" strokeWidth="3" />}
    </svg>
  );
}

/** Реестр используемых иконок (Lucide). */
const ICONS = {
  alert: AlertCircle,
  alignCenter: AlignCenter,
  alignLeft: AlignLeft,
  alignRight: AlignRight,
  archive: Archive,
  arrowLeft: ArrowLeft,
  arrowRight: ArrowRight,
  bold: Bold,
  book: BookOpen,
  // Квадрат с рамкой (line-art) — кнопка «Рамка»
  border: BorderIcon,
  // Иконки шапки карточки-контейнера (ТЗ «Карточка», п. 2): book, scale, doc,
  // graduation, chart, archive — белый список сервера (CARD_ICONS)
  chart: ChartColumn,
  check: Check,
  checklist: CheckSquare,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  chevronUp: ChevronUp,
  circle: Circle,
  clipboard: ClipboardList,
  code: Code,
  copy: Copy,
  crop: Crop,
  doc: ScrollText,
  download: Download,
  eraser: Eraser,
  external: ExternalLink,
  eye: Eye,
  // Пипетка (ТЗ «Последние цвета и пипетка», п. 2, 6) — кнопка рядом с HEX
  eyedropper: Pipette,
  file: FileText,
  // Ведро с капающей каплей (line-art) — кнопка «Заливка»
  fill: PaintBucket,
  flag: Flag,
  graduation: GraduationCap,
  grip: GripVertical,
  headphones: Headphones,
  heading: Heading1,
  help: CircleHelp,
  highlight: Highlighter,
  image: Image,
  indentDecrease: ListIndentDecrease,
  indentIncrease: ListIndentIncrease,
  italic: Italic,
  layers: Layers,
  link: Link2,
  list: List,
  listOrdered: ListOrdered,
  listTree: ListTree,
  loader: Loader2,
  logout: LogOut,
  menu: Menu,
  merge: Combine,
  minus: Minus,
  more: MoreVertical,
  note: MessageSquarePlus,
  palette: Palette,
  paste: ClipboardPaste,
  pause: Pause,
  pencil: Pencil,
  play: Play,
  plus: Plus,
  printer: Printer,
  redo: Redo2,
  refresh: RefreshCw,
  replica: MessageSquare,
  save: Save,
  scale: Scale,
  search: Search,
  settings: Settings,
  square: Square,
  strike: Strikethrough,
  table: Table,
  textColor: TextColorIcon,
  trash: Trash2,
  triangle: Triangle,
  type: Type,
  underline: Underline,
  undo: Undo2,
  unmerge: Ungroup,
  upload: Upload,
  user: User,
  video: Video,
  x: X,
};

/** <Icon name="plus" size={16} /> */
export default function Icon({ name, size = 18, className = '', ...props }) {
  const Component = ICONS[name];

  if (!Component) {
    console.warn(`[Icon] неизвестная иконка: ${name}`);
    return null;
  }

  return <Component size={size} className={['icon', className].filter(Boolean).join(' ')} aria-hidden="true" {...props} />;
}
