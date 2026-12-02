import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { db } from '../../app';
import { App } from '../App';

export async function resetDb() {
  await db.objects.clear();
  await db.meta.clear();
}

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location">{loc.pathname + loc.search}</output>;
}

/** Render the whole app (or `ui`) at a route. `screen.getByTestId('location')` shows where we are. */
export function renderAt(path: string, ui: ReactNode = <App />) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      {ui}
      <LocationProbe />
    </MemoryRouter>,
  );
}

/** A DataTransfer stand-in for drag-and-drop events: jsdom has none. */
export function dataTransfer() {
  const data = new Map<string, string>();
  return {
    setData: (k: string, v: string) => void data.set(k, v),
    getData: (k: string) => data.get(k) ?? '',
    get types() {
      return [...data.keys()];
    },
    dropEffect: 'none',
    effectAllowed: 'all',
  };
}
