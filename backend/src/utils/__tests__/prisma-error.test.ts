import { Prisma } from '@prisma/client';
import { toPrismaHttpError } from '../prisma-error';

const known = (code: string) => new Prisma.PrismaClientKnownRequestError('SELECT secret', { code, clientVersion: 'x' });

describe('toPrismaHttpError', () => {
  it.each([
    ['P2002', 409, 'UNIQUE_CONSTRAINT_VIOLATION'],
    ['P2003', 409, 'FOREIGN_KEY_VIOLATION'],
    ['P2011', 400, 'NULL_CONSTRAINT_VIOLATION'],
    ['P2025', 404, 'RECORD_NOT_FOUND'],
    ['P9999', 500, 'INTERNAL_DB_ERROR'],
  ])('maps %s to %i without exposing the database message', (code, status, errorCode) => {
    const result = toPrismaHttpError(known(code));
    expect(result).toMatchObject({ status, errors: { code: errorCode } });
    expect(result!.message).not.toContain('secret');
  });

  it('maps invalid queries and connection failures', () => {
    expect(toPrismaHttpError(new Prisma.PrismaClientValidationError('x', { clientVersion: 'x' }))?.status).toBe(400);
    expect(toPrismaHttpError(new Prisma.PrismaClientInitializationError('x', 'x'))?.status).toBe(500);
  });

  it('leaves other errors to the caller', () => {
    expect(toPrismaHttpError(new Error('x'))).toBeNull();
  });
});
