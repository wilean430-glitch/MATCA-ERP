import { FormEvent, useEffect, useState } from 'react';
import { ManagedUser, RoleOption, UserFormValues } from '@/domain/users/types';
import { UserAvatar } from '@/features/admin/users/UserAvatar';

type UserFormProps = {
  mode: 'create' | 'edit';
  roles: RoleOption[];
  user?: ManagedUser | null;
  onSubmit: (values: UserFormValues, avatarFile: File | null) => Promise<void>;
  onCancel: () => void;
};

const emptyValues: UserFormValues = {
  full_name: '',
  display_name: '',
  email: '',
  role_id: '',
  password: '',
  is_active: true,
  partner_operator: {
    code: '',
    name: '',
    responsible: '',
    phone: '',
    active: true,
  },
};

export function UserForm({ mode, roles, user, onSubmit, onCancel }: UserFormProps) {
  const [values, setValues] = useState<UserFormValues>(emptyValues);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);

  useEffect(() => {
    if (mode === 'edit' && user) {
      setValues({
        full_name: user.full_name,
        display_name: user.display_name,
        email: user.email ?? '',
        role_id: user.role_id ?? '',
        password: '',
        is_active: user.is_active,
        partner_operator: emptyValues.partner_operator,
      });
    } else {
      setValues(emptyValues);
    }
    setAvatarFile(null);
    setValidationMessage(null);
  }, [mode, user]);

  const selectedRole = roles.find((role) => role.id === values.role_id) ?? null;
  const isPartnerRole = selectedRole?.name === 'Socio';

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setValidationMessage(null);

    if (!values.full_name.trim() || !values.role_id) {
      setValidationMessage('Completa el nombre completo y selecciona un rol para continuar.');
      return;
    }

    if (mode === 'create' && (!values.email.trim() || !values.password.trim())) {
      setValidationMessage('Ingresa un correo y una contraseña temporal para crear el usuario.');
      return;
    }

    if (mode === 'create' && isPartnerRole && !values.partner_operator?.name.trim()) {
      setValidationMessage('Captura el nombre comercial del operador Socio.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(values, avatarFile);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} style={{ background: '#fff', padding: '18px', border: '1px solid #ddd', borderRadius: '12px' }}>
      <h3>{mode === 'create' ? 'Crear usuario' : 'Editar usuario'}</h3>

      <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '14px' }}>
        <UserAvatar name={values.display_name || values.full_name || 'Usuario'} avatarPath={user?.avatar_path} size={58} />
        <input type="file" accept="image/*" onChange={(event) => setAvatarFile(event.target.files?.[0] ?? null)} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: '12px' }}>
        <input
          placeholder="Nombre completo"
          value={values.full_name}
          onChange={(event) => setValues((current) => ({ ...current, full_name: event.target.value }))}
          style={inputStyle}
        />
        <input
          placeholder="Nombre para mostrar"
          value={values.display_name}
          onChange={(event) => setValues((current) => ({ ...current, display_name: event.target.value }))}
          style={inputStyle}
        />
        <input
          placeholder="Correo electronico"
          value={values.email}
          disabled={mode === 'edit'}
          onChange={(event) => setValues((current) => ({ ...current, email: event.target.value }))}
          style={inputStyle}
          type="email"
        />
        <select value={values.role_id} onChange={(event) => setValues((current) => ({ ...current, role_id: event.target.value }))} style={inputStyle}>
          <option value="">Selecciona rol</option>
          {roles.map((role) => (
            <option key={role.id} value={role.id}>
              {role.name}
            </option>
          ))}
        </select>
        {mode === 'create' && (
          <input
            placeholder="Contraseña temporal"
            value={values.password}
            onChange={(event) => setValues((current) => ({ ...current, password: event.target.value }))}
            style={inputStyle}
            type="text"
          />
        )}
        {mode === 'edit' && (
          <select
            value={values.is_active ? 'active' : 'inactive'}
            onChange={(event) => setValues((current) => ({ ...current, is_active: event.target.value === 'active' }))}
            style={inputStyle}
          >
            <option value="active">Activo</option>
            <option value="inactive">Inactivo</option>
          </select>
        )}
      </div>

      {mode === 'create' && isPartnerRole ? (
        <section style={partnerPanelStyle}>
          <h4 style={{ margin: 0 }}>Operador comercial</h4>
          <p style={{ margin: 0, color: '#64748b' }}>
            El rol define permisos; el operador define para que negocio opera el usuario.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: '12px' }}>
            <input
              placeholder="Codigo del operador (opcional)"
              value={values.partner_operator?.code ?? ''}
              onChange={(event) => setValues((current) => ({
                ...current,
                partner_operator: { ...(current.partner_operator ?? emptyValues.partner_operator), code: event.target.value },
              }))}
              style={inputStyle}
            />
            <input
              placeholder="Nombre comercial"
              value={values.partner_operator?.name ?? ''}
              onChange={(event) => setValues((current) => ({
                ...current,
                partner_operator: { ...(current.partner_operator ?? emptyValues.partner_operator), name: event.target.value },
              }))}
              style={inputStyle}
            />
            <input
              placeholder="Responsable"
              value={values.partner_operator?.responsible ?? ''}
              onChange={(event) => setValues((current) => ({
                ...current,
                partner_operator: { ...(current.partner_operator ?? emptyValues.partner_operator), responsible: event.target.value },
              }))}
              style={inputStyle}
            />
            <input
              placeholder="Telefono"
              value={values.partner_operator?.phone ?? ''}
              onChange={(event) => setValues((current) => ({
                ...current,
                partner_operator: { ...(current.partner_operator ?? emptyValues.partner_operator), phone: event.target.value },
              }))}
              style={inputStyle}
            />
          </div>
        </section>
      ) : null}

      {validationMessage && (
        <p role="alert" style={{ marginTop: '12px', color: '#b91c1c', fontWeight: 700 }}>
          {validationMessage}
        </p>
      )}

      <div style={{ marginTop: '14px' }}>
        <button type="submit" disabled={submitting} style={primaryButtonStyle}>
          {submitting ? 'Guardando...' : 'Guardar'}
        </button>
        <button type="button" onClick={onCancel} style={secondaryButtonStyle}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

const inputStyle = {
  width: '100%',
  padding: '11px',
  borderRadius: '8px',
  border: '1px solid #cbd5e1',
} satisfies React.CSSProperties;

const primaryButtonStyle = {
  padding: '10px 14px',
  borderRadius: '8px',
  border: 'none',
  background: '#2563eb',
  color: '#fff',
  fontWeight: 800,
  marginRight: '8px',
} satisfies React.CSSProperties;

const secondaryButtonStyle = {
  padding: '10px 14px',
  borderRadius: '8px',
  border: '1px solid #cbd5e1',
  background: '#fff',
} satisfies React.CSSProperties;

const partnerPanelStyle = {
  display: 'grid',
  gap: '12px',
  marginTop: '14px',
  padding: '14px',
  borderRadius: '10px',
  border: '1px solid #bfdbfe',
  background: '#eff6ff',
} satisfies React.CSSProperties;
