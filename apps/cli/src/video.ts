import { kokoroTts } from '@app/video/tts';
import type { TtsProvider } from '@app/video/tts';

/** Packages that lesson videos need; installed by the learner only if they want videos. */
export const VIDEO_PACKAGES = ['kokoro-js', '@resvg/resvg-js', 'ffmpeg-static'] as const;

const installed = (name: string) => {
  try {
    import.meta.resolve(name);
    return true;
  } catch {
    return false;
  }
};

/**
 * Lesson videos are an optional add-on (about 100 MB with the voice model): enabled when all
 * video packages can be loaded and CODEBORITO_VIDEO isn't "off".
 */
export function videoAddon(settings: Record<string, string | undefined>): {
  tts: TtsProvider | null;
  missing: string[];
} {
  const missing = VIDEO_PACKAGES.filter((p) => !installed(p));
  if (settings.CODEBORITO_VIDEO === 'off' || missing.length) return { tts: null, missing };
  return { tts: kokoroTts({ voice: settings.CODEBORITO_VIDEO_VOICE || undefined }), missing };
}
