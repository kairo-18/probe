import type { MapNode } from '@probe/contract';
import { Icon } from '../../components/icons.tsx';
import { STATUS_COLOR, STATUS_ICON } from '../../lib/mapview.ts';

export const STATUS_LABELS: Record<MapNode['status'], string> = {
  tested: 'Tested',
  unexplored: 'Unexplored',
  failed: 'Failed path',
};

export const NodeStatusIcon = ({ status }: { status: MapNode['status'] }) => (
  <Icon style={{ width: 13, height: 13, color: STATUS_COLOR[status] }}>
    <path d={STATUS_ICON[status]} />
  </Icon>
);
