import type {
  AuditContext,
  EntityId,
  GpsLocation,
  RegistroAuditoria,
  SellerOperationRole,
} from '@/domain/seller-operation/entities';
import type { DomainValidationResult } from '@/domain/seller-operation/validation';

export type AuditRecordInput = {
  auditId?: EntityId;
  userId: EntityId;
  role: SellerOperationRole;
  occurredAt: string;
  location?: GpsLocation | null;
  device?: AuditContext['device'];
  action: string;
  result: AuditContext['result'];
  entityType: string;
  entityId: EntityId;
  previousState?: string | null;
  nextState?: string | null;
  reason?: string | null;
  error?: string | null;
};

export function createAuditRecord(input: AuditRecordInput, createId: () => EntityId): RegistroAuditoria {
  return {
    auditId: input.auditId ?? createId(),
    userId: input.userId,
    role: input.role,
    occurredAt: input.occurredAt,
    location: input.location ?? null,
    device: input.device ?? null,
    action: input.action,
    result: input.result,
    entityType: input.entityType,
    entityId: input.entityId,
    previousState: input.previousState ?? null,
    nextState: input.nextState ?? null,
    reason: input.reason ?? null,
    error: input.error ?? null,
  };
}

export function createSuccessAudit(
  input: Omit<AuditRecordInput, 'result' | 'error'>,
  createId: () => EntityId,
) {
  return createAuditRecord({ ...input, result: 'SUCCESS', error: null }, createId);
}

export function createRejectedAudit(
  input: Omit<AuditRecordInput, 'result' | 'error'> & { validation: DomainValidationResult },
  createId: () => EntityId,
) {
  return createAuditRecord(
    {
      ...input,
      result: 'REJECTED',
      error: `${input.validation.code}: ${input.validation.message}`,
    },
    createId,
  );
}

export function auditToContext(audit: RegistroAuditoria): AuditContext {
  return {
    userId: audit.userId,
    role: audit.role,
    occurredAt: audit.occurredAt,
    location: audit.location ?? null,
    device: audit.device ?? null,
    action: audit.action,
    result: audit.result,
    entityType: audit.entityType,
    entityId: audit.entityId,
    previousState: audit.previousState ?? null,
    nextState: audit.nextState ?? null,
    reason: audit.reason ?? null,
    error: audit.error ?? null,
  };
}
