import { Router } from 'express';
import { verificarFirma } from '../controllers/firma.controller.js';
import { authMiddleware } from '../middlewares/auth.middleware.js';

export const firmaRouter = Router();

firmaRouter.post('/verificar', authMiddleware, verificarFirma);
