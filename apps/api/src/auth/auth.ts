import type { Request, RequestHandler, Router as ExpressRouter } from "express";
import { Router } from "express";
import type { Pool } from "pg";

import {
  AuthError,
  createAuthService,
  type AuthCredentials,
  type AuthenticatedUser,
} from "./service.js";

export { AuthError, createAuthService, type AuthCredentials, type AuthenticatedUser };

export function createAuthRouter(pool: Pool, secret: string): ExpressRouter {
  const authService = createAuthService(pool, secret);
  const router = Router();
  router.use("/auth", (_request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });

  router.post("/auth/register", async (request, response) => {
    const result = await authService.register(request.body);
    response.status(201).json(result);
  });

  router.post("/auth/login", async (request, response) => {
    const result = await authService.login(request.body);
    response.status(200).json(result);
  });
  return router;
}

export function createRequireAuth(pool: Pool, secret: string): RequestHandler {
  const authService = createAuthService(pool, secret);
  return async (request, response, next) => {
    try {
      const trusted = await authService.authenticateBearerHeaders(request.headersDistinct.authorization ?? []);
      response.locals.auth = trusted; // Yousef's booking router reads this.
      (request as Request & { auth?: AuthenticatedUser }).auth = trusted; // Mehjabin's controller adapter reads this.
      next();
    } catch (error) {
      if (error instanceof AuthError && error.status === 401) response.setHeader("WWW-Authenticate", "Bearer");
      next(error);
    }
  };
}

export function authenticatedFromRequest(request: Request): AuthenticatedUser {
  const user = (request as Request & { auth?: AuthenticatedUser }).auth;
  if (!user) throw new AuthError(401, "UNAUTHENTICATED", "Authentication required.");
  return user;
}
