import {
  githubAccounts,
  githubInstallations,
  projects,
  repositories,
  repositoryConfiguration,
  sessions,
  users,
  webhookEvents,
  type Database,
} from '@app/db';
import { validSignature, type Settings } from '@app/github';
import { AppError, ErrorCode } from '@app/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';

const id = z.number().int().positive();
const subject = z.object({ id });
const envelope = z.object({
  installation: z.object({ id, app_id: id.optional(), account: subject.optional() }).optional(),
  repository: z.object({ id, owner: subject }).optional(),
  sender: subject.optional(),
  action: z.string().optional(),
  ref: z.string().nullable().optional(),
  ref_type: z.string().optional(),
  pull_request: subject.optional(),
  repositories_removed: z.array(subject).optional(),
});
const bad = () => new AppError(ErrorCode.BAD_REQUEST, 'Invalid GitHub webhook payload.');
const monitored = new Set(['push', 'pull_request', 'create', 'delete']);

export const webhookRoutes: FastifyPluginAsyncZod<{ db: Database; settings: Settings }> = async (
  app,
  { db, settings },
) => {
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, buf, done) =>
    done(null, buf),
  );
  app.post('/webhooks/github', { bodyLimit: 25 * 1024 * 1024 }, async (req, reply) => {
    const raw = req.body;
    if (
      !Buffer.isBuffer(raw) ||
      !validSignature(raw, req.headers['x-hub-signature-256'], settings.GITHUB_WEBHOOK_SECRET)
    )
      throw new AppError(ErrorCode.UNAUTHORIZED, 'Invalid webhook signature.');
    const delivery = z.uuid().safeParse(req.headers['x-github-delivery']);
    const event = req.headers['x-github-event'];
    if (!delivery.success || typeof event !== 'string') throw bad();
    if (event === 'ping') return { data: { status: 'pong' } };
    let payload: unknown;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      throw bad();
    }
    const parsed = envelope.safeParse(payload);
    if (!parsed.success) throw bad();
    const p = parsed.data;
    if (event === 'github_app_authorization' && p.action === 'revoked' && p.sender) {
      const owner = db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.githubUserId, p.sender.id));
      const status = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(webhookEvents)
          .values({ deliveryId: delivery.data, event, payload, state: 'handled' })
          .onConflictDoNothing()
          .returning({ id: webhookEvents.deliveryId });
        if (!inserted.length) return 'duplicate';
        await tx.delete(sessions).where(inArray(sessions.userId, owner));
        await tx.delete(githubAccounts).where(inArray(githubAccounts.userId, owner));
        await tx
          .update(repositoryConfiguration)
          .set({ monitoringEnabled: false })
          .where(
            inArray(
              repositoryConfiguration.repositoryId,
              tx
                .select({ id: repositories.id })
                .from(repositories)
                .innerJoin(projects, eq(projects.id, repositories.projectId))
                .where(inArray(projects.ownerId, owner)),
            ),
          );
        return 'revoked';
      });
      return { data: { status } };
    }
    const lifecycle = event === 'installation' || event === 'installation_repositories';
    if (!lifecycle && !monitored.has(event)) return { data: { status: 'ignored' } };
    const installationId = p.installation?.id;
    if (!installationId) throw bad();
    if (lifecycle && p.installation?.app_id !== settings.GITHUB_APP_ID) throw bad();
    if ((event === 'create' || event === 'delete') && p.ref_type !== 'branch')
      return { data: { status: 'ignored' } };
    if (
      !lifecycle &&
      (!p.repository || (event === 'pull_request' ? !p.pull_request || !p.action : !p.ref))
    )
      throw bad();

    const status = await db.transaction(async (tx) => {
      const [inst] = await tx
        .select()
        .from(githubInstallations)
        .where(eq(githubInstallations.id, installationId))
        .for(lifecycle ? 'update' : 'share');
      if (!inst) return 'unmonitored';
      if (
        lifecycle
          ? p.installation?.account?.id !== inst.accountId
          : inst.accountId !== p.repository?.owner.id
      )
        throw new AppError(ErrorCode.FORBIDDEN, 'Repository owner does not match installation.');
      if (!lifecycle) {
        const [selected] = await tx
          .select({ id: repositories.id })
          .from(repositories)
          .innerJoin(
            repositoryConfiguration,
            eq(repositoryConfiguration.repositoryId, repositories.id),
          )
          .where(
            and(
              eq(repositories.installationId, inst.id),
              eq(repositories.githubId, p.repository!.id),
              eq(repositoryConfiguration.monitoringEnabled, true),
            ),
          )
          .limit(1);
        if (inst.status !== 'active' || !selected) return 'unmonitored';
      }
      const inserted = await tx
        .insert(webhookEvents)
        .values({
          deliveryId: delivery.data,
          event,
          installationId,
          githubRepoId: p.repository?.id,
          payload,
          state: lifecycle ? 'handled' : 'pending',
        })
        .onConflictDoNothing()
        .returning({ id: webhookEvents.deliveryId });
      if (!inserted.length) return 'duplicate';
      if (event === 'installation' && inst.status !== 'deleted') {
        const state =
          p.action === 'deleted'
            ? 'deleted'
            : p.action === 'suspend'
              ? 'suspended'
              : p.action === 'unsuspend'
                ? 'active'
                : null;
        if (state)
          await tx
            .update(githubInstallations)
            .set({ status: state })
            .where(eq(githubInstallations.id, inst.id));
      }
      if (
        event === 'installation_repositories' &&
        p.action === 'removed' &&
        p.repositories_removed?.length
      ) {
        await tx
          .update(repositoryConfiguration)
          .set({ monitoringEnabled: false })
          .where(
            inArray(
              repositoryConfiguration.repositoryId,
              tx
                .select({ id: repositories.id })
                .from(repositories)
                .where(
                  and(
                    eq(repositories.installationId, inst.id),
                    inArray(
                      repositories.githubId,
                      p.repositories_removed.map((r) => r.id),
                    ),
                  ),
                ),
            ),
          );
      }
      return lifecycle ? 'handled' : 'accepted';
    });
    return reply.status(status === 'accepted' ? 202 : 200).send({ data: { status } });
  });
};
