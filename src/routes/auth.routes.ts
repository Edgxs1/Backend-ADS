import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { login, resetPassword, updatePassword } from '../controllers/auth.controller.js';
import { authMiddleware } from '../middlewares/auth.middleware.js';
import { roleMiddleware } from '../middlewares/role.middleware.js';
import { validateBody } from '../middlewares/validate.middleware.js';
import {
  loginSchema,
  recuperarSchema,
  restablecerSchema,
} from '../schemas/auth.schemas.js';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      statusCode: 429,
      message: 'Demasiados intentos. Intenta de nuevo en unos minutos.',
    },
  },
});

authRouter.post('/login', authLimiter, validateBody(loginSchema), login);
authRouter.post('/reset-password', authLimiter, validateBody(recuperarSchema), resetPassword);
authRouter.post(
  '/update-password',
  authMiddleware,
  roleMiddleware('Administrador', 'Superintendente', 'Supervisor', 'Residente', {
    scope: 'global',
  }),
  validateBody(restablecerSchema),
  updatePassword,
);
