/**
 * Lesson video (Phase 9). The main entry is pure: the scene script format, SVG scenes, WAV
 * helpers and captions. Heavy parts are subpaths: `@app/video/render` (resvg + ffmpeg),
 * `@app/video/tts` (Kokoro) and `@app/video/storage` (S3 / filesystem).
 */
export * from './script';
export * from './scenes';
export * from './wav';
