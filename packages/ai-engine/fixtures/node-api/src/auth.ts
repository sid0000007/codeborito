import jwt from 'jsonwebtoken';

export class UnauthorizedError extends Error {}

export function requireUser(header: string | undefined): { id: string } {
  if (!header?.startsWith('Bearer ')) throw new UnauthorizedError('missing token');
  const payload = jwt.verify(header.slice(7), process.env.JWT_SECRET!);
  if (typeof payload === 'string' || !payload.sub) throw new UnauthorizedError('bad token');
  return { id: payload.sub };
}
