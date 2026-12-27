/** Turns a React useId() value into an id Mermaid accepts as a DOM id / CSS selector. */
export function mermaidRenderId(reactId: string): string {
  return `mermaid-${reactId.replace(/[^A-Za-z0-9_-]/g, '')}`;
}
