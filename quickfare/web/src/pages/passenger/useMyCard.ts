import { useEffect, useState } from 'react';
import { api } from '../../api';
import { useData } from '../../lib/hooks';

/** The passenger's cards, with the selected one remembered in this browser. */
export function useMyCard() {
  const cards = useData(() => api.myCards(), [], { live: true, intervalMs: 5000 });
  const [selected, setSelected] = useState<string | null>(() => {
    try {
      return localStorage.getItem('qf-selected-card');
    } catch {
      return null;
    }
  });
  const list = cards.data ?? [];
  const card = list.find((c) => c.id === selected) ?? list[0] ?? null;
  useEffect(() => {
    if (card && card.id !== selected) setSelected(card.id);
  }, [card, selected]);
  const select = (id: string) => {
    setSelected(id);
    try {
      localStorage.setItem('qf-selected-card', id);
    } catch {
      /* ignore */
    }
  };
  return { cards: list, card, select, loading: cards.loading, error: cards.error, reload: cards.reload };
}
