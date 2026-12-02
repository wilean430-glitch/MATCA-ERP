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
    <form onSubmit={handleSubmit}>
      <p className="users-subtitle" style={{margin:'0 0 20px'}}>{user.display_name || user.full_name}</p>
      <label>Nueva contraseña temporal
      <input
        type="password"
        autoComplete="new-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        placeholder="Nueva contraseña temporal"
        style={{ width: '100%', padding: '11px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
      /></label>
      <div className="users-dialog-actions">
        <button type="button" disabled={submitting} onClick={onCancel} className="users-secondary">Cancelar</button>
        <button type="submit" disabled={submitting} className="users-primary">
          {submitting ? 'Actualizando...' : 'Actualizar contraseña'}
        </button>
      </div>
    </form>
  );
}
