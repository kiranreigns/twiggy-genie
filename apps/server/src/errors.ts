import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { DomainError, type ErrorCode } from "@twiggy/contracts";

const STATUS: Record<ErrorCode, number> = {
  DIET_VIOLATION: 422, ALLERGEN_CONFLICT: 422, RESTAURANT_CLOSED: 409, CART_RESTAURANT_MISMATCH: 409, CART_EMPTY: 409,
  NOT_FOUND: 404, INVALID_CONFIRMATION: 403, CONFIRMATION_EXPIRED: 410, CONFIRMATION_USED: 409, CART_CHANGED: 409,
  HIGH_VALUE_ACK_REQUIRED: 428, CANNOT_CANCEL: 409, NO_ADDRESS: 409, VALIDATION: 400, UNAUTHORIZED: 401, CONFLICT: 409, LIMIT_REACHED: 429,
};

export function errorHandler(err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof DomainError) {
    return reply.status(STATUS[err.code]).send({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } });
  }
  if (err instanceof ZodError) {
    return reply.status(400).send({ error: { code: "VALIDATION", message: "Invalid input", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) } });
  }
  const fe = err as FastifyError;
  if (fe.statusCode && fe.statusCode < 500) {
    return reply.status(fe.statusCode).send({ error: { code: fe.code ?? "BAD_REQUEST", message: fe.message } });
  }
  req.log.error({ err }, "unhandled error");
  return reply.status(500).send({ error: { code: "INTERNAL", message: "Something went wrong" } });
}
