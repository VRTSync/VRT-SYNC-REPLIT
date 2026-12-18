import { useCommunity } from '@/client/contexts/CommunityContext';
import { useOffline } from '@/client/contexts/OfflineContext';

export function useNavyHeaderProps() {
  const { activeCommunity, communities, setActiveCommunity } = useCommunity();
  const { isOnline, pendingCompletions } = useOffline();

  const queuedCount = pendingCompletions.filter(c => c.state === 'queued').length;
  const failedCount = pendingCompletions.filter(c => c.state === 'failed').length;
  const syncingCount = pendingCompletions.filter(c => c.state === 'syncing').length;

  let syncLabel = 'Synced';
  if (failedCount > 0) syncLabel = `Error (${failedCount})`;
  else if (syncingCount > 0) syncLabel = 'Syncing';
  else if (queuedCount > 0) syncLabel = `Queued (${queuedCount})`;
  else if (!isOnline) syncLabel = 'Offline';

  let syncColor = '#25C1AC';
  if (failedCount > 0) syncColor = '#f44336';
  else if (!isOnline) syncColor = '#f39c12';
  else if (syncingCount > 0 || queuedCount > 0) syncColor = '#f39c12';

  return {
    communityName: activeCommunity?.name || 'Select Community',
    communities,
    activeCommunityId: activeCommunity?.id,
    onSwitchCommunity: setActiveCommunity,
    syncLabel,
    syncColor,
  };
}
