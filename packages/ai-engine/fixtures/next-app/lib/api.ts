export async function listItems(): Promise<{ id: number; name: string }[]> {
  const response = await fetch('/api/items');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
