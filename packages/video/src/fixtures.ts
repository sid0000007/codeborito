import type { VideoScript } from './script';

export const exampleScript: VideoScript = {
  title: 'HTTP routing in fixture/todo-api',
  subtitle: 'fixture/todo-api',
  scenes: [
    {
      kind: 'title',
      heading: 'How a request finds its handler',
      narration:
        'In this lesson we follow a request from the moment it reaches the server to the handler that answers it.',
      bullets: [],
      code: null,
    },
    {
      kind: 'code',
      heading: 'The router <declares> routes & "handlers"',
      narration:
        'The todos router declares one route per action. Look at the highlighted lines: a GET lists todos and a POST validates the body before creating one.',
      bullets: [],
      code: {
        path: 'src/routes/todos.ts',
        startLine: 3,
        endLine: 6,
        language: 'TypeScript',
        content:
          'export const todosRouter = Router();\ntodosRouter.get("/todos", listTodos);\ntodosRouter.post("/todos", validate(todoSchema), createTodo);\nexport default todosRouter;',
        highlight: [4, 5],
      },
    },
    {
      kind: 'summary',
      heading: 'Key takeaways',
      narration:
        'Routers group related routes, and middleware such as validation runs before your handler.',
      bullets: ['Routers group related routes', 'Middleware runs before the handler'],
      code: null,
    },
  ],
};
