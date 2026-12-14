'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

function option(value: string | null, choices: string[]) {
  return value && choices.includes(value) ? value : '';
}

function updateOptions(values: Partial<Record<'q' | 'type' | 'date' | 'size' | 'sort', string>>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value && !(key === 'sort' && value === 'name')) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(null, '', url);
}

export function useListingOptions() {
  const pathname = usePathname();
  const params = useSearchParams();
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
    sort: option(params.get('sort'), ['recent', 'size']) || 'name',
    typeFilter: option(params.get('type'), ['folder', 'file', 'image', 'video', 'audio']),
    dateFilter: option(params.get('date'), ['week', 'month', 'year']),
    sizeFilter: option(params.get('size'), ['small', 'medium', 'large']),
  };
}
