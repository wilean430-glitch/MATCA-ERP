import { getAvatarPublicUrl } from '@/domain/users/userAvatars';

type UserAvatarProps = {
  name: string;
  avatarPath?: string | null;
  size?: number;
};

export function UserAvatar({ name, avatarPath, size = 42 }: UserAvatarProps) {
  const avatarUrl = getAvatarPublicUrl(avatarPath ?? null);
  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        style={{
          width: size,
          height: size,
          borderRadius: '999px',
          objectFit: 'cover',
          border: '1px solid #d8dee6',
        }}
      />
    );
  }

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '999px',
        display: 'grid',
        placeItems: 'center',
        background: '#dbeafe',
        color: '#1e3a8a',
        fontWeight: 800,
        border: '1px solid #bfdbfe',
      }}
    >
      {initials || 'U'}
    </div>
  );
}
