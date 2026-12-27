import { Counter } from '../components/Counter';
import { ItemList } from '../components/ItemList';

export default function HomePage() {
  return (
    <main>
      <h1>Items</h1>
      <Counter />
      <ItemList />
    </main>
  );
}
