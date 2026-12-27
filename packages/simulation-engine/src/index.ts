/**
 * Simulation engine: a declarative simulation spec (variables, controls, actors, steps), a
 * sandboxed expression language, a pure deterministic step engine and the dry run that gates
 * persistence. Simulations are data interpreted here; generated code is never executed.
 * Runs identically in Node (validation) and the browser (player).
 */
export * from './spec';
export * from './expr';
export * from './engine';
export { cacheSpec as exampleSimulation } from './fixtures';
