import { FormEvent, useState } from 'react';
import { ManagedUser } from '@/domain/users/types';

type PasswordPanelProps = {
  user: ManagedUser | null;
  onSubmit: (password: string) => Promise<void>;
  onCancel: () => void;
};

export function PasswordPanel({ user, onSubmit, onCancel }: PasswordPanelProps) {
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!user) return null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!password.trim()) {
      alert('Captura la nueva contraseña');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(password);
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} style={{ background: '#fff', border: '1px solid #ddd', borderRadius: '12px', padding: '18px', marginTop: '16px' }}>
      <h3>Cambiar contraseña</h3>
      <p>{user.display_name || user.full_name}</p>
      <input
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="Nueva contraseña temporal"
        style={{ width: '100%', padding: '11px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
      />
      <div style={{ marginTop: '12px' }}>
        <button type="submit" disabled={submitting} style={{ padding: '10px 14px', marginRight: '8px' }}>
          {submitting ? 'Actualizando...' : 'Actualizar contraseña'}
        </button>
        <button type="button" onClick={onCancel} style={{ padding: '10px 14px' }}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
