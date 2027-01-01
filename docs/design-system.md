# codeborito design system

The panel follows a calm **reading layout**: a course-style sidebar, a centred reading column and a
right rail, teal as the one primary colour, pill-shaped controls and blue-grey neutrals. Tokens live
in `apps/web/src/app/globals.css`; shared pieces in `apps/web/src/components`.

## Tokens (Tailwind classes)

| Role                | Use                                                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page / card surface | `bg-white`; quiet panels `bg-zinc-50` or `bg-zinc-100`                                                                                                          |
| Borders             | `border-zinc-200` (default), `border-zinc-300` (inputs, strong)                                                                                                 |
| Text                | `text-zinc-900` headings · `text-zinc-700` reading text · `text-zinc-500` meta · `-400` hint                                                                    |
| Primary (teal)      | `brand-600` filled buttons and white-text fills (AA contrast), `brand-500` icons/bars/borders, `brand-600` links, `brand-50` soft fills, `brand-700` text on it |
| Accent (orange)     | `accent-500`: "you are here", the current stage, highlights. Sparingly.                                                                                         |
| Status              | `emerald` success · `amber` warning · `red` danger · `info` (slate teal) neutral info                                                                           |
| Radius              | cards `rounded-xl` · controls `rounded-full` · list rows / code `rounded-lg`                                                                                    |
| Shadow              | cards `shadow-card` · floating toolbar, drawer `shadow-float`                                                                                                   |
| Fonts               | `font-sans` Open Sans · `font-mono` JetBrains Mono                                                                                                              |

The `zinc` scale is remapped to blue-grey, so `zinc-*` classes are correct neutrals. Never use raw
hex in components, and don't introduce other palettes (no `sky`, `indigo`, `violet`…).

## Type

| Style        | Classes                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Page title   | `PageHeader` (28 → 32 px semibold). Lesson title: `text-[32px] sm:text-[40px] leading-tight font-semibold tracking-tight` |
| Section (H2) | `text-2xl font-semibold tracking-tight text-zinc-900` with `scroll-mt-24` and an `id`                                     |
| Card title   | `CardTitle` (17 px semibold)                                                                                              |
| Lecture text | `text-article text-zinc-700` (17/28)                                                                                      |
| UI text      | `text-[15px]` / `text-sm`                                                                                                 |
| Overline     | `text-xs font-bold uppercase tracking-wide text-zinc-500` (or `text-brand-600`)                                           |
| Code         | `font-mono text-[13px]`; inline code `rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em] text-zinc-800`              |

## Components

- `Button` / `buttonClasses()` variants: `primary` (teal pill, one per view), `secondary` (neutral
  outline), `outline` (teal outline: tutor entry points), `subtle` (soft teal), `ghost`; sizes `sm`,
  `md`, `icon`. Use `buttonClasses()` for `<Link>`s that look like buttons. Lucide icons inside are
  sized automatically.
- `Badge` variants: `neutral`, `primary`, `success`, `warning`, `danger`, `info`, `accent`.
- `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`; `PageHeader` with `eyebrow`,
  `title`, `description`, `actions`; `LoadingState`, `ErrorState`, `EmptyState`.
- Icons: `lucide-react`, 16–18 px, `text-zinc-500` by default, `text-brand-500` when active.

## Layout

- **App frame** (`AppShell`): 272 px sidebar on `md+` (main navigation, or the learning path on
  lesson pages), sticky top bar (project chip, "Ask the tutor"), content `max-w-6xl`. Below `md` the
  sidebar becomes a drawer opened from the menu button.
- **Lesson page**: reading column (`max-w-[720px]`) + right rail (`w-64`, `xl:` only, sticky) with
  the tutor card, reading progress and "On this page". A floating pill toolbar (Tutor, Diagram,
  Simulate, Quiz) sits at the bottom of the reading column on desktop and becomes a full-width
  bottom bar on mobile.
- **Dashboards** (repository, home): cards in a `lg:grid-cols-[1fr_340px]` grid that stacks on
  mobile.

## Responsive rules

- `≥ xl` (1280): three columns on lesson pages.
- `lg` (1024–1279): the right rail hides; "On this page" moves to a collapsible block above the
  lecture.
- `md` (768–1023): sidebar + single column.
- `< md`: drawer navigation, 20 px page padding, stacked cards, full-width primary buttons where a
  view has one main action, steppers scroll sideways (`overflow-x-auto`), tables become lists. Touch
  targets are at least 40 px.
