import type { CSSProperties } from 'react';
import type { PrintCenterStatusMessage } from '../types/print-center.types';

const statusStyle = {
  padding: '10px 12px',
  borderRadius: '8px',
  fontWeight: 800,
} satisfies CSSProperties;

export function PrintStatusMessage({ message }: { message: PrintCenterStatusMessage | null }) {
  if (!message) return null;

  return (
    <div
      style={{
        ...statusStyle,
        border: message.kind === 'success' ? '1px solid #86efac' : '1px solid #facc15',
        background: message.kind === 'success' ? '#f0fdf4' : '#fefce8',
        color: message.kind === 'success' ? '#166534' : '#854d0e',
      }}
    >
      {message.text}
    </div>
  );
}
