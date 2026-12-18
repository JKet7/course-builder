import { Router } from 'express';
import {
  createTerm,
  deleteTerm,
  duplicateTerm,
  importTerms,
  listTerms,
  reorderTerms,
  updateTerm,
} from '../controllers/glossaryController.js';
import { editorOnly, requireAuth } from '../middleware/auth.js';
import { audit } from '../middleware/audit.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const auditTerm = audit('Term');

// `term` не обязателен: заголовок можно прислать форматированным (titleDoc),
// а пустой термин ловит контроллер — сообщение об ошибке одно и то же.
const createRules = {
  blockId: { required: true, type: 'string', label: 'Блок' },
  sectionId: { type: 'string', label: 'Раздел' },
  term: { type: 'string', min: 1, max: 200, label: 'Термин' },
  related: { type: 'array', label: 'Связанные термины' },
};

const importRules = {
  blockId: { required: true, type: 'string', label: 'Блок' },
  sectionId: { type: 'string', label: 'Раздел' },
  terms: { required: true, type: 'array', minLength: 1, label: 'Список терминов' },
};

const updateRules = {
  term: { type: 'string', min: 1, max: 200, label: 'Термин' },
  sectionId: { type: 'string', label: 'Раздел' },
  related: { type: 'array', label: 'Связанные термины' },
};

const reorderRules = {
  blockId: { required: true, type: 'string', label: 'Блок' },
  sectionId: { type: 'string', label: 'Раздел' },
  orderedIds: { required: true, type: 'array', minLength: 1, label: 'Список id' },
};

router.use(requireAuth);

router.get('/', listTerms);
router.put('/reorder', editorOnly, validate(reorderRules), auditTerm, reorderTerms);
router.post('/bulk', editorOnly, validate(importRules), auditTerm, importTerms);
router.post('/', editorOnly, validate(createRules), auditTerm, createTerm);
router.post('/:id/duplicate', editorOnly, auditTerm, duplicateTerm);
router.put('/:id', editorOnly, validate(updateRules), auditTerm, updateTerm);
router.delete('/:id', editorOnly, auditTerm, deleteTerm);

export default router;
