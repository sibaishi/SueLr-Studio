import { existsSync } from 'node:fs';
import path, { resolve } from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import agentRoutes from '../modules/agent/agent.routes.ts';
import assistantRoutes from '../modules/assistant/assistant.routes.ts';
import capabilitiesRoutes from '../modules/capabilities/capabilities.routes.ts';
import executeRoutes from '../modules/execution/execution.routes.ts';
import storageRoutes from '../modules/files/files.routes.ts';
import { filesService } from '../modules/files/files.service.ts';
import imageRoutes from '../modules/images/images.routes.ts';
import settingsRoutes from '../modules/settings/settings.routes.ts';
import workflowRoutes from '../modules/workflows/workflows.routes.ts';
import { getRequestContext } from '../platform/logging/request-context.ts';
import { getProcessInstanceId } from '../platform/logging/runtime-observability.ts';
import { ensureLogDirectories } from '../platform/logging/workflow-run-logger.ts';
import {
  ensureGeneratedThumbnailFromFile,
  ensureUploadThumbnail,
  resolveGeneratedOriginalFromThumbnailRelativePath,
  resolveUploadOriginalFromThumbnailName,
} from '../platform/media/image-thumbnails.ts';
import { getMimeType } from '../platform/media/media-resolver.ts';
import { getRuntimeCapabilities, summarizeScopeFoundation } from '../platform/runtime/index.ts';
import type { RequestScope } from '../platform/runtime/request-scope.ts';
import { APP_VERSION } from '../platform/runtime/version.ts';
import {
  ensureStorageDirectories,
  getEffectiveStorageRootInfo,
  getScopedStoragePaths,
  migrateLegacyStorageIfNeeded,
  safeResolveWithin,
} from '../platform/storage/index.ts';
import {
  initializeWorkflowRuntimeStorage,
  resolveWorkflowRuntimeAsset,
} from '../platform/storage/workflow-runtime-assets.ts';
import { errorEnvelope, successEnvelope } from './http/envelope.ts';
import { errorHandler } from './middleware/error-handler.ts';
import { requestContextMiddleware } from './middleware/request-context.ts';
import { requestLoggerMiddleware } from './middleware/request-logger.ts';
import { isSessionAuthEnabled, sessionAuthMiddleware } from './middleware/session-auth.ts';
import { zodValidator } from './middleware/zod-validator.ts';

function buildAllowedOrigins(): string[] {
  const configured = String(process.env.APP_ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (configured.length > 0) return configured;
  return [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5174',
    'http://localhost:5175',
    'http://127.0.0.1:5175',
    'http://localhost:4173',
    'http://127.0.0.1:4173',
  ];
}

type ScopedRequest = Request & { scope?: RequestScope };

function getWildcardParam(req: ScopedRequest, name: string): string {
  const params = req.params as Record<string, string | string[] | undefined>;
  const value = params?.[name] ?? params?.[0];
  return Array.isArray(value) ? value.join('/') : String(value || '');
}

const validateRuntimeAssetRunId = zodValidator(
  z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-zA-Z0-9._:-]+$/),
);
const validateRuntimeAssetFilename = zodValidator(
  z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[a-f0-9-]+\.[a-z0-9.+-]+$/i),
);

const ACTIVE_MEDIA_EXTENSIONS = new Set(['.svg', '.svgz', '.html', '.htm', '.xhtml', '.xml']);

function applyStaticFileSecurityHeaders(res: Response, filePath: string): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (ACTIVE_MEDIA_EXTENSIONS.has(path.extname(filePath).toLowerCase())) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Content-Disposition', 'attachment');
  }
}

export function createApp() {
  ensureStorageDirectories();
  initializeWorkflowRuntimeStorage();
  migrateLegacyStorageIfNeeded();
  ensureLogDirectories();
  filesService.resumePendingUploadProcessingIfNeeded();

  const app = express();
  const allowedOrigins = buildAllowedOrigins();
  const runtimeCapabilities = getRuntimeCapabilities();

  app.use(
    cors({
      origin(origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) {
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error('CORS origin not allowed'));
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Studio-Session-Token'],
    }),
  );
  app.use((_req: ScopedRequest, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.locals.runtimeCapabilities = runtimeCapabilities;
  app.use(requestContextMiddleware);
  app.use(requestLoggerMiddleware);
  app.use('/api', sessionAuthMiddleware);

  app.get('/api/files/.thumbnails/:filename', async (req: ScopedRequest, res: Response, next: NextFunction) => {
    try {
      const filename = String(req.params?.filename || '');
      const storagePaths = getScopedStoragePaths(req.scope);
      const targetPath = safeResolveWithin(path.join(storagePaths.uploadsDir, '.thumbnails'), filename);
      if (!targetPath) return next();
      if (!existsSync(targetPath)) {
        const original = resolveUploadOriginalFromThumbnailName(filename, { scope: req.scope });
        if (!original) return next();
        await ensureUploadThumbnail({
          filename: original.filename,
          sourcePath: original.absolutePath,
          mimeType: getMimeType(original.absolutePath),
          scope: req.scope,
        });
      }
      res.sendFile(targetPath, { dotfiles: 'allow' });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/outputs/*relativePath', async (req: ScopedRequest, res: Response, next: NextFunction) => {
    try {
      const relativePath = getWildcardParam(req, 'relativePath');
      const storagePaths = getScopedStoragePaths(req.scope);
      const absolutePath = safeResolveWithin(storagePaths.generatedDir, relativePath);
      if (!absolutePath) return next();
      const isThumbnail = relativePath.startsWith('.thumbnails/') || relativePath.includes('/.thumbnails/');
      if (!isThumbnail) return next();
      if (existsSync(absolutePath)) return res.sendFile(absolutePath, { dotfiles: 'allow' });

      const original = resolveGeneratedOriginalFromThumbnailRelativePath(relativePath, { scope: req.scope });
      if (!original) return next();
      await ensureGeneratedThumbnailFromFile({
        relativePath: original.relativePath,
        absolutePath: original.absolutePath,
        mimeType: getMimeType(original.absolutePath),
        scope: req.scope,
      });

      if (!existsSync(absolutePath)) return next();
      res.sendFile(absolutePath, { dotfiles: 'allow' });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/outputs/*relativePath', (req: ScopedRequest, res: Response, next: NextFunction) => {
    const relativePath = getWildcardParam(req, 'relativePath');
    const filePath = safeResolveWithin(getScopedStoragePaths(req.scope).generatedDir, relativePath);
    if (!filePath || !existsSync(filePath)) return next();
    applyStaticFileSecurityHeaders(res, filePath);
    res.sendFile(relativePath, { root: getScopedStoragePaths(req.scope).generatedDir });
  });
  app.get('/api/files/*relativePath', (req: ScopedRequest, res: Response, next: NextFunction) => {
    const relativePath = getWildcardParam(req, 'relativePath');
    const filePath = safeResolveWithin(getScopedStoragePaths(req.scope).uploadsDir, relativePath);
    if (!filePath || !existsSync(filePath)) return next();
    applyStaticFileSecurityHeaders(res, filePath);
    res.sendFile(relativePath, { root: getScopedStoragePaths(req.scope).uploadsDir });
  });
  app.get('/api/runtime/workflows/:runId/*filename', (req: ScopedRequest, res: Response, next: NextFunction) => {
    const runId = validateRuntimeAssetRunId(String(req.params?.runId || ''));
    const filename = validateRuntimeAssetFilename(getWildcardParam(req, 'filename'));
    const filePath = resolveWorkflowRuntimeAsset(runId, filename, req.scope);
    if (!filePath) return next();
    res.setHeader('Cache-Control', 'no-store');
    applyStaticFileSecurityHeaders(res, filePath);
    res.sendFile(filePath);
  });

  app.use('/api/workflows', workflowRoutes);
  app.use('/api/execute', executeRoutes);
  app.use('/api/assistant', assistantRoutes);
  app.use('/api/agent', agentRoutes);
  app.use('/api/images', imageRoutes);
  app.use('/api/capabilities', capabilitiesRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api', storageRoutes);

  app.get('/api/health', (_req: ScopedRequest, res: Response) => {
    res.json(successEnvelope({ status: 'ok', version: APP_VERSION, timestamp: Date.now() }));
  });

  app.get('/api/status', (_req: ScopedRequest, res: Response) => {
    res.json(
      successEnvelope({
        ok: true,
        version: APP_VERSION,
        processInstanceId: getProcessInstanceId(),
        sessionAuthEnabled: isSessionAuthEnabled(),
        storageRootSource: getEffectiveStorageRootInfo().source,
        runtime: runtimeCapabilities,
        scope: summarizeScopeFoundation(getRequestContext()?.scope),
      }),
    );
  });

  app.use('/api', (req: ScopedRequest, res: Response) => {
    const requestPath = String(req.originalUrl || req.path || '').split('?', 1)[0];
    res.status(404).json(
      errorEnvelope({
        code: 'API_ROUTE_NOT_FOUND',
        message: `API 路由不存在：${String(req.method || 'GET')} ${requestPath}`,
      }),
    );
  });

  const frontendDist = process.env.APP_FRONTEND_DIST ? resolve(process.env.APP_FRONTEND_DIST) : '';
  if (frontendDist && existsSync(resolve(frontendDist, 'index.html'))) {
    app.use(express.static(frontendDist));
    app.get('/{*splat}', (req: ScopedRequest, res: Response, next: NextFunction) => {
      if (String(req.path || '').startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(resolve(frontendDist, 'index.html'));
    });
  }

  app.use((error: Error, _req: ScopedRequest, res: Response, next: NextFunction) => {
    if (error?.message === 'CORS origin not allowed') {
      res.status(403).json(errorEnvelope({ code: 'CORS_FORBIDDEN', message: '当前来源未被允许访问 API' }));
      return;
    }
    next(error);
  });

  app.use(errorHandler);

  return app;
}
