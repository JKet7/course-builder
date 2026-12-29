import { Router } from 'express';
import {
  createSection,
  deleteSection,
  duplicateSection,
  listSections,
  reorderSections,
  updateSection,
} from '../controllers/sectionController.js';
import { editorOnly, requireAuth } from '../middleware/auth.js';
import { audit } from '../middleware/audit.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const auditSection = audit('Section');

const createRules = {
  courseId: { required: true, type: 'string', label: 'Курс' },
  title: { required: true, type: 'string', min: 1, max: 200, label: 'Название' },
  description: { type: 'string', max: 4000, label: 'Описание' },
  coverImage: { type: 'string', max: 500, label: 'Обложка' },
};

const updateRules = {
  title: { type: 'string', min: 1, max: 200, label: 'Название' },
  description: { type: 'string', max: 4000, label: 'Описание' },
  coverImage: { type: 'string', max: 500, label: 'Обложка' },
};

const reorderRules = {
  courseId: { required: true, type: 'string', label: 'Курс' },
  orderedIds: { required: true, type: 'array', minLength: 1, label: 'Список id' },
};

router.use(requireAuth);

router.get('/', listSections);
router.put('/reorder', editorOnly, validate(reorderRules), auditSection, reorderSections);
router.post('/:id/duplicate', editorOnly, auditSection, duplicateSection);
router.post('/', editorOnly, validate(createRules), auditSection, createSection);
router.put('/:id', editorOnly, validate(updateRules), auditSection, updateSection);
router.delete('/:id', editorOnly, auditSection, deleteSection);

export default router;
