/**
 * AI engine boundary.
 *
 * - intelligence/: deterministic repository analysis (Phase 3): inventory, manifests,
 *   technologies and code signals (Phase 3).
 * - llm/: provider-independent chat completion (OpenRouter adapter, scripted fake for tests).
 * - phases/: phase and concept catalogs, rule scoring, LLM adjudication (Phase 4).
 * - rag/: chunking, rank fusion and retrieval metrics (Phase 5).
 * - lectures/: grounded LectureSpec generation and validation (Phase 5).
 * - ai-config / ai-check: bring-your-own-AI settings (`CODEBORITO_AI_*`) and `doctor` checks.
 */
export * from './intelligence';
export * from './llm';
export * from './phases';
export * from './rag';
export * from './lectures';
export * from './diagrams';
export * from './simulations';
export * from './tutor';
export * from './narration';
export * from './ai-config';
export * from './ai-check';
