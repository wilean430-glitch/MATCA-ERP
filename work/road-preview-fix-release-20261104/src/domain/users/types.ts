import { AppRole } from '@/config/roles';

export type RoleOption = {
  id: string;
  name: AppRole;
  description: string | null;
};

export type ManagedUser = {
  id: string;
  user_id: string;
  full_name: string;
  display_name: string;
  email: string | null;
  avatar_path: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  role_id: string | null;
  role_name: AppRole | null;
  assigned_routes: AssignedRoute[];
};

export type AssignedRoute = {
  route_id: string;
  route_code: string;
  route_name: string;
  assigned_date: string;
};

export type UserFormValues = {
  full_name: string;
  display_name: string;
  email: string;
  role_id: string;
  password: string;
  is_active: boolean;
  partner_operator: PartnerOperatorFormValues;
};

export type PartnerOperatorFormValues = {
  code: string;
  name: string;
  responsible: string;
  phone: string;
  active: boolean;
};
