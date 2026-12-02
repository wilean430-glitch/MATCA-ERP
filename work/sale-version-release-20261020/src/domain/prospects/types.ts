import { z } from 'zod';

const requiredText = (message: string) =>
  z.preprocess((value) => (value === null || value === undefined ? '' : String(value).trim()), z.string().min(1, message));

const optionalText = z.preprocess((value) => {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim();
  return normalized.length > 0 ? normalized : null;
}, z.string().nullable().optional());

const optionalNumber = z.preprocess((value) => {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}, z.number().optional());

export const prospectStatuses = [
  'DETECTADO',
  'PRIMERA_VISITA',
  'PRIMERA_VENTA',
  'EN_PRUEBA',
  'ESPERA_RUTA',
  'EN_SEGUIMIENTO',
  'SEGUNDA_VISITA_PENDIENTE',
  'SEGUNDA_VISITA_REALIZADA',
  'PERDIDO',
  'CONSOLIDADO',
  'REQUIERE_REVISION',
] as const;

export type ProspectStatus = (typeof prospectStatuses)[number];

export const followupStatuses = ['PENDIENTE', 'REALIZADO', 'REPROGRAMADO', 'CANCELADO'] as const;

export type ProspectFollowupStatus = (typeof followupStatuses)[number];

export const visitOutcomes = ['VENTA', 'NO_INTERESADO', 'ENCARGADO_NO_DISPONIBLE', 'TIENDA_CERRADA', 'REPROGRAMAR', 'OTRO'] as const;

export type ProspectVisitOutcome = (typeof visitOutcomes)[number];

export const ProspectSchema = z.object({
  id: z.string().uuid().optional(),
  prospectist_user_id: requiredText('El prospectista es obligatorio'),
  store_id: z.string().uuid().nullable().optional(),
  status: z.enum(prospectStatuses).default('DETECTADO'),
  detected_at: z.string().optional(),
  first_visit_at: z.string().nullable().optional(),
  first_sale_id: z.string().uuid().nullable().optional(),
  first_sale_at: z.string().nullable().optional(),
  follow_up_due_at: z.string().nullable().optional(),
  second_visit_at: z.string().nullable().optional(),
  lost_reason: optionalText,
  suggested_route_id: z.string().uuid().nullable().optional(),
  visit_day: z.enum(['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo']).nullable().optional(),
  trial_started_at: z.string().nullable().optional(),
  trial_ends_at: z.string().nullable().optional(),
  route_waiting_since: z.string().nullable().optional(),
  route_waiting_reason: optionalText,
  commercial_name: requiredText('El nombre comercial es obligatorio'),
  responsible: optionalText,
  phone: optionalText,
  address: optionalText,
  reference: optionalText,
  latitude: optionalNumber.nullable().optional(),
  longitude: optionalNumber.nullable().optional(),
  notes: optionalText,
  duplicate_flag: z.boolean().optional(),
  duplicate_reason: optionalText,
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export type Prospect = z.infer<typeof ProspectSchema>;

export const ProspectCreateSchema = ProspectSchema.omit({ id: true, created_at: true, updated_at: true }).extend({
  prospectist_user_id: requiredText('El prospectista es obligatorio'),
  commercial_name: requiredText('El nombre comercial es obligatorio'),
});

export type ProspectCreate = z.infer<typeof ProspectCreateSchema>;

export const ProspectFollowupSchema = z.object({
  id: z.string().uuid().optional(),
  prospect_id: requiredText('El prospecto es obligatorio'),
  assigned_user_id: requiredText('El prospectista asignado es obligatorio'),
  due_at: requiredText('La fecha de seguimiento es obligatoria'),
  status: z.enum(followupStatuses).default('PENDIENTE'),
  result: optionalText,
  visit_id: z.string().uuid().nullable().optional(),
  rescheduled_for: z.string().nullable().optional(),
  observations: optionalText,
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export type ProspectFollowup = z.infer<typeof ProspectFollowupSchema>;

export const ProspectFollowupCreateSchema = ProspectFollowupSchema.omit({ id: true, created_at: true, updated_at: true }).extend({
  prospect_id: requiredText('El prospecto es obligatorio'),
  assigned_user_id: requiredText('El prospectista asignado es obligatorio'),
  due_at: requiredText('La fecha de seguimiento es obligatoria'),
});

export type ProspectFollowupCreate = z.infer<typeof ProspectFollowupCreateSchema>;
