import Lozenge from '@atlaskit/lozenge';

/** Headroom = next session start minus predicted ready time, in minutes.
 *  Green when positive and > 10 min, amber within 10 min, red when negative. */
export function headroomAppearance(minutes: number): 'success' | 'moved' | 'removed' {
  if (minutes < 0) return 'removed';
  if (minutes <= 10) return 'moved';
  return 'success';
}

export function formatHeadroom(minutes: number): string {
  return minutes < 0 ? `−${Math.abs(minutes)} min` : `+${minutes} min`;
}

export function HeadroomChip({ minutes }: { minutes: number }) {
  return (
    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
      <Lozenge appearance={headroomAppearance(minutes)} isBold>
        {formatHeadroom(minutes)}
      </Lozenge>
    </span>
  );
}
