'use client';

import { useQuery } from '@tanstack/react-query';
import { listItems } from '../lib/api';

export const ItemList = () => {
  const items = useQuery({ queryKey: ['items'], queryFn: listItems });
  if (items.isPending) return <p>Loading…</p>;
  return (
    <ul>
      {items.data?.map((item) => (
        <li key={item.id}>{item.name}</li>
      ))}
    </ul>
  );
};
