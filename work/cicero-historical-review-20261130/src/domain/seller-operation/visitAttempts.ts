import { auditToContext, createRejectedAudit, createSuccessAudit } from '@/domain/seller-operation/audit';
import type {
  ActorContext,
  EntityId,
  IntentoVisita,
  RegistroAuditoria,
  TenderoAusenteReason,
  VisitaTienda,
} from '@/domain/seller-operation/entities';
import { createDomainEvent, type EventoDominio } from '@/domain/seller-operation/events';
import { allow, reject, type DomainValidationResult } from '@/domain/seller-operation/validation';

export type VisitAttemptResult = {
  visit: VisitaTienda;
  validation: DomainValidationResult;
  events: EventoDominio[];
  auditRecords: RegistroAuditoria[];
};

type VisitAttemptInput = {
  visit: VisitaTienda;
  actor: ActorContext;
  createId: () => EntityId;
};

type ClosedStoreInput = VisitAttemptInput & {
  photoId: EntityId;
};

type TenderoAusenteInput = VisitAttemptInput & {
  reason: TenderoAusenteReason | string;
};

export function startOfficialVisitAttempt(input: VisitAttemptInput): VisitAttemptResult {
  const nextAttemptNumber = input.visit.state === 'REENVIADA_AL_FINAL' ? 2 : 1;
  const nextState = nextAttemptNumber === 2 ? 'EN_SEGUNDO_INTENTO' : 'EN_PRIMER_INTENTO';

  if (input.visit.state !== 'PENDIENTE' && input.visit.state !== 'REENVIADA_AL_FINAL') {
    return rejectedAttempt(input, 'INICIAR_VISITA', reject('VISITA_NO_INICIABLE', 'La visita no puede iniciar otro intento en su estado actual.'));
  }

  const attempt: IntentoVisita = {
    id: input.createId(),
    visitId: input.visit.id,
    attemptNumber: nextAttemptNumber,
    startedAt: input.actor.occurredAt,
    arrivalLocation: input.actor.location ?? null,
  };
  const visit: VisitaTienda = {
    ...input.visit,
    state: nextState,
    startedAt: input.visit.startedAt ?? input.actor.occurredAt,
    attempts: [...input.visit.attempts, attempt],
  };
  const audit = createSuccessAudit(
    {
      ...input.actor,
      action: 'INICIAR_VISITA',
      entityType: 'VisitaTienda',
      entityId: input.visit.id,
      previousState: input.visit.state,
      nextState,
    },
    input.createId,
  );

  return {
    visit,
    validation: allow('VISITA_INICIADA', 'El intento de visita fue iniciado.'),
    auditRecords: [audit],
    events: [
      createDomainEvent(
        {
          eventType: nextAttemptNumber === 2 ? 'VisitaReintentada' : 'VisitaIniciada',
          aggregateType: 'VisitaTienda',
          aggregateId: visit.id,
          sellerId: visit.sellerId,
          routeId: visit.routeId,
          visitId: visit.id,
          occurredAt: input.actor.occurredAt,
          payload: { attemptNumber: nextAttemptNumber },
          audit: auditToContext(audit),
        },
        input.createId,
      ),
    ],
  };
}

export function registerClosedStoreAttempt(input: ClosedStoreInput): VisitAttemptResult {
  if (!input.photoId) {
    return rejectedAttempt(input, 'REGISTRAR_TIENDA_CERRADA', reject('TIENDA_CERRADA_REQUIERE_FOTO', 'La tienda cerrada requiere fotografia.'));
  }

  if (input.visit.state === 'EN_PRIMER_INTENTO') {
    return closeAttemptAndRequeue(input, 'REGISTRAR_TIENDA_CERRADA', 'TIENDA_CERRADA', input.photoId);
  }

  if (input.visit.state === 'EN_SEGUNDO_INTENTO') {
    return closeAttemptDefinitively(input, 'REGISTRAR_TIENDA_CERRADA', 'TIENDA_CERRADA', input.photoId, null);
  }

  return rejectedAttempt(input, 'REGISTRAR_TIENDA_CERRADA', reject('INTENTO_INVALIDO', 'Solo puede registrarse tienda cerrada durante un intento activo.'));
}

export function registerTenderoAusenteAttempt(input: TenderoAusenteInput): VisitAttemptResult {
  if (!input.reason?.trim()) {
    return rejectedAttempt(input, 'REGISTRAR_TENDERO_AUSENTE', reject('TENDERO_AUSENTE_REQUIERE_MOTIVO', 'La ausencia del tendero requiere motivo.'));
  }

  if (input.visit.state === 'EN_PRIMER_INTENTO') {
    return closeAttemptAndRequeue(input, 'REGISTRAR_TENDERO_AUSENTE', 'NO_ESTABA_TENDERO', null, input.reason);
  }

  if (input.visit.state === 'EN_SEGUNDO_INTENTO') {
    return closeAttemptDefinitively(input, 'REGISTRAR_TENDERO_AUSENTE', 'NO_ESTABA_TENDERO', null, input.reason);
  }

  return rejectedAttempt(input, 'REGISTRAR_TENDERO_AUSENTE', reject('INTENTO_INVALIDO', 'Solo puede registrarse tendero ausente durante un intento activo.'));
}

function closeAttemptAndRequeue(
  input: VisitAttemptInput,
  action: string,
  reason: 'TIENDA_CERRADA' | 'NO_ESTABA_TENDERO',
  photoId?: EntityId | null,
  detailReason?: string | null,
): VisitAttemptResult {
  const visit = updateLastAttempt(
    {
      ...input.visit,
      state: 'REENVIADA_AL_FINAL',
      closedStorePhotoId: photoId ?? input.visit.closedStorePhotoId ?? null,
      tenderoAusenteReason: reason === 'NO_ESTABA_TENDERO' ? detailReason ?? null : input.visit.tenderoAusenteReason,
    },
    input.actor,
    photoId,
    detailReason ?? reason,
  );
  const audit = createSuccessAudit(
    {
      ...input.actor,
      action,
      entityType: 'VisitaTienda',
      entityId: input.visit.id,
      previousState: input.visit.state,
      nextState: visit.state,
      reason: detailReason ?? reason,
    },
    input.createId,
  );

  return {
    visit,
    validation: allow('VISITA_REENVIADA', 'La tienda fue reenviada al final de la ruta para segundo intento.'),
    auditRecords: [audit],
    events: [
      createDomainEvent(
        {
          eventType: 'TiendaReenviadaAlFinal',
          aggregateType: 'VisitaTienda',
          aggregateId: visit.id,
          sellerId: visit.sellerId,
          routeId: visit.routeId,
          visitId: visit.id,
          occurredAt: input.actor.occurredAt,
          payload: { reason, photoId: photoId ?? null, detailReason: detailReason ?? null },
          audit: auditToContext(audit),
        },
        input.createId,
      ),
    ],
  };
}

function closeAttemptDefinitively(
  input: VisitAttemptInput,
  action: string,
  outcome: 'TIENDA_CERRADA' | 'NO_ESTABA_TENDERO',
  photoId?: EntityId | null,
  detailReason?: string | null,
): VisitAttemptResult {
  const visit = updateLastAttempt(
    {
      ...input.visit,
      state: 'FINALIZADA',
      finalOutcome: outcome,
      finishedAt: input.actor.occurredAt,
      closedStorePhotoId: photoId ?? input.visit.closedStorePhotoId ?? null,
      tenderoAusenteReason: outcome === 'NO_ESTABA_TENDERO' ? detailReason ?? null : input.visit.tenderoAusenteReason,
    },
    input.actor,
    photoId,
    detailReason ?? outcome,
  );
  const audit = createSuccessAudit(
    {
      ...input.actor,
      action,
      entityType: 'VisitaTienda',
      entityId: input.visit.id,
      previousState: input.visit.state,
      nextState: visit.finalOutcome,
      reason: detailReason ?? outcome,
    },
    input.createId,
  );

  return {
    visit,
    validation: allow('VISITA_CERRADA_DEFINITIVAMENTE', 'La visita fue cerrada definitivamente.'),
    auditRecords: [audit],
    events: [
      createDomainEvent(
        {
          eventType: 'VisitaFinalizada',
          aggregateType: 'VisitaTienda',
          aggregateId: visit.id,
          sellerId: visit.sellerId,
          routeId: visit.routeId,
          visitId: visit.id,
          occurredAt: input.actor.occurredAt,
          payload: { outcome, photoId: photoId ?? null, detailReason: detailReason ?? null },
          audit: auditToContext(audit),
        },
        input.createId,
      ),
    ],
  };
}

function updateLastAttempt(
  visit: VisitaTienda,
  actor: ActorContext,
  photoId?: EntityId | null,
  reason?: string | null,
): VisitaTienda {
  const attempts = [...visit.attempts];
  const lastAttempt = attempts[attempts.length - 1];
  if (!lastAttempt) return visit;

  attempts[attempts.length - 1] = {
    ...lastAttempt,
    finishedAt: actor.occurredAt,
    departureLocation: actor.location ?? null,
    closedStorePhotoId: photoId ?? lastAttempt.closedStorePhotoId ?? null,
    reason: reason ?? lastAttempt.reason ?? null,
  };

  return { ...visit, attempts };
}

function rejectedAttempt(input: VisitAttemptInput, action: string, validation: DomainValidationResult): VisitAttemptResult {
  const audit = createRejectedAudit(
    {
      ...input.actor,
      action,
      entityType: 'VisitaTienda',
      entityId: input.visit.id,
      previousState: input.visit.state,
      nextState: input.visit.state,
      validation,
    },
    input.createId,
  );

  return {
    visit: input.visit,
    validation,
    auditRecords: [audit],
    events: [
      createDomainEvent(
        {
          eventType: 'OperacionRechazada',
          aggregateType: 'Operacion',
          aggregateId: input.visit.id,
          sellerId: input.visit.sellerId,
          routeId: input.visit.routeId,
          visitId: input.visit.id,
          occurredAt: input.actor.occurredAt,
          payload: { command: action, code: validation.code, message: validation.message },
          audit: auditToContext(audit),
        },
        input.createId,
      ),
    ],
  };
}
