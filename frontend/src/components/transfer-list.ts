import type { Transfer } from '@/hooks/use-transfers';

export type TransferFilter = 'all' | 'active' | 'queued' | 'completed' | 'interrupted' | 'duplicate' | 'stopped';
const activeStates = new Set<Transfer['state']>(['verifying', 'uploading', 'finishing']);

export function matchesTransferFilter(transfer: Transfer, filter: TransferFilter) {
  if (filter === 'all') return true;
  if (filter === 'active') return activeStates.has(transfer.state);
  if (filter === 'stopped') return transfer.state === 'cancelled' || transfer.state === 'skipped';
  return transfer.state === filter;
}

export function selectTransfers(transfers: Transfer[], filter: TransferFilter, search: string) {
  const query = search.trim().toLocaleLowerCase();
  return transfers.filter((transfer) => matchesTransferFilter(transfer, filter)
    && (!query || [transfer.name, transfer.duplicateName, transfer.error]
      .some((value) => value?.toLocaleLowerCase().includes(query))));
}
