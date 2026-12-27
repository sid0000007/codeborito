import { Queue, Worker } from 'bullmq';

const connection = { url: process.env.REDIS_URL };

export const emailQueue = new Queue('email', { connection });

export const emailWorker = new Worker(
  'email',
  async (job) => {
    console.log('sending email for', job.data.todoId);
  },
  { connection },
);
