import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
    next();
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/id-token-expired') {
      res.status(401).json({
        error: 'Unauthorized: Session expired. Please sign in again.',
        code: 'TOKEN_EXPIRED',
      });
      return;
    }
    if (code === 'auth/id-token-revoked') {
      res.status(401).json({
        error: 'Unauthorized: Session revoked. Please sign in again.',
        code: 'TOKEN_REVOKED',
      });
      return;
    }
    console.error('Error verifying Firebase ID token:', code || error);
    res.status(401).json({ error: 'Unauthorized: Invalid token', code: 'TOKEN_INVALID' });
  }
};
