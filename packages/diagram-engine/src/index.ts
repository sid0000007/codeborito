/**
 * Diagram engine: a typed diagram spec (flowchart, sequence, ER), deterministic Mermaid
 * generation, semantic validation, Mermaid parse validation (in Node via jsdom) and a
 * deterministic code-map fallback. The LLM side lives in @app/ai-engine.
 */
export * from './spec';
export * from './mermaid';
export * from './validate';
export * from './parse';
export * from './fallback';
