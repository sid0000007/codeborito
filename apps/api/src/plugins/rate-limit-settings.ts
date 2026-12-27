// Kept dependency-free: config/env.ts imports it.
/** Tunables (see RATE_LIMIT_* in .env.example). */
export interface RateLimitSettings {
  defaultPerMinute: number;
  ipPerMinute: number;
  tutorPerMinute: number;
  tutorPerDay: number;
  lecturePerHour: number;
  videoPerHour: number;
  syncPerHour: number;
  authPerMinute: number;
  webhookPerMinute: number;
}

export const defaultRateLimitSettings: RateLimitSettings = {
  defaultPerMinute: 300,
  ipPerMinute: 1200,
  tutorPerMinute: 20,
  tutorPerDay: 200,
  lecturePerHour: 30,
  videoPerHour: 10,
  syncPerHour: 30,
  authPerMinute: 20,
  webhookPerMinute: 1000,
};
