import { describe, expect, it } from 'vitest';
import { selectTransfers } from './transfer-list';
import type { Transfer } from '@/hooks/use-transfers';

const rows: Transfer[] = [
  { id: '1', name: 'foto.jpg', sent: 8, total: 10, state: 'uploading' },
  { id: '2', name: 'video.mp4', sent: 0, total: 20, state: 'queued' },
  { id: '3', name: 'copia.jpg', sent: 10, total: 10, state: 'duplicate', duplicateName: 'foto.jpg' },
  { id: '4', name: 'lista.txt', sent: 4, total: 4, state: 'interrupted', error: 'Sin conexión' },
  { id: '5', name: 'hecho.txt', sent: 4, total: 4, state: 'completed' },
  { id: '6', name: 'omitido.txt', sent: 0, total: 4, state: 'skipped' },
];

describe('transfer list helpers', () => {
  it('filters by state and searches the duplicate name and error text', () => {
    expect(selectTransfers(rows, 'active', '').map(row => row.id)).toEqual(['1']);
    expect(selectTransfers(rows, 'stopped', '').map(row => row.id)).toEqual(['6']);
    expect(selectTransfers(rows, 'all', 'FOTO.JPG').map(row => row.id)).toEqual(['1', '3']);
    expect(selectTransfers(rows, 'all', 'sin CONEXIÓN').map(row => row.id)).toEqual(['4']);
  });

  it('combines search with the chosen status', () => {
    expect(selectTransfers(rows, 'duplicate', 'foto.jpg')).toEqual([rows[2]]);
    expect(selectTransfers(rows, 'completed', 'foto.jpg')).toEqual([]);
  });
});
