import Fastify from 'fastify';
import { z } from 'zod';
import { db } from './db/client';
import { todos } from './db/schema';
import { requireUser } from './auth';
import { emailQueue } from './jobs/queue';

const app = Fastify({ logger: true });
const createTodo = z.object({ title: z.string().min(1) });

app.get('/health', async () => ({ ok: true }));

app.get('/todos', async (request) => {
  const user = requireUser(request.headers.authorization);
  return db.select().from(todos).where(todos.ownerId.eq(user.id));
});

app.post('/todos', async (request, reply) => {
  const user = requireUser(request.headers.authorization);
  const body = createTodo.parse(request.body);
  const created = await db.transaction(async (tx) => {
    const [row] = await tx.insert(todos).values({ title: body.title, ownerId: user.id }).returning();
    await emailQueue.add('todo-created', { todoId: row.id });
    return row;
  });
  return reply.status(201).send(created);
});

await app.listen({ port: Number(process.env.PORT ?? 3000) });
