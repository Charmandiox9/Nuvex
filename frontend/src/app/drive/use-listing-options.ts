'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

function option(value: string | null, choices: string[]) {
  return value && choices.includes(value) ? value : '';
}

function updateOptions(values: Partial<Record<'q' | 'type' | 'date' | 'size' | 'sort', string>>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value && !(key === 'sort' && value === (url.pathname.endsWith('/gallery') ? 'recent' : 'name'))) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(null, '', url);
}

export function useListingOptions() {
  const pathname = usePathname();
  const params = useSearchParams();
  const gallery = pathname.endsWith('/gallery');
  const filter = (params.get('q') ?? '').slice(0, 200);
  const [search, setSearch] = useState(filter);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    setSearch(filter);
    return () => window.clearTimeout(timer.current);
  }, [filter, pathname]);

  function changeSearch(value: string) {
    setSearch(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => updateOptions({ q: value }), 220);
  }

  return {
    filter, search, changeSearch, updateOptions,
    applyFilters(values: Record<'q' | 'type' | 'date' | 'size' | 'sort', string>) {
      window.clearTimeout(timer.current);
      setSearch(values.q);
      updateOptions(values);
    },
    sort: option(params.get('sort'), ['name', 'recent', 'size']) || (gallery ? 'recent' : 'name'),
    typeFilter: option(params.get('type'), gallery ? ['image', 'video'] : ['folder', 'file', 'image', 'video', 'audio']),
    dateFilter: option(params.get('date'), ['week', 'month', 'year']),
    sizeFilter: option(params.get('size'), ['small', 'medium', 'large']),
  };
}
