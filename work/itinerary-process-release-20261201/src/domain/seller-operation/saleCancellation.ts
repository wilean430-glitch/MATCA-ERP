import { createRejectedAudit, createSuccessAudit, auditToContext } from '@/domain/seller-operation/audit';
import type { ActorContext, Cobro, EntityId, NoSaleReason, RegistroAuditoria, Venta, VisitaTienda } from '@/domain/seller-operation/entities';
import { createDomainEvent, type EventoDominio } from '@/domain/seller-operation/events';
import { evaluateSaleCancellation } from '@/domain/seller-operation/policies';
import { getFirstBlockingValidation, type SellerOperationDecision } from '@/domain/seller-operation/policies';

export type SaleCancellationInput = {
  sale: Venta;
  visit: VisitaTienda;
  reason: NoSaleReason | string;
  payment?: Cobro | null;
  actor: ActorContext;
  createId: () => EntityId;
};

export type SaleCancellationResult = {
  sale: Venta;
  visit: VisitaTienda;
  decision: SellerOperationDecision;
  events: EventoDominio[];
  auditRecords: RegistroAuditoria[];
};

export function cancelSaleAndConvertVisitToNoSale(input: SaleCancellationInput): SaleCancellationResult {
  const decision = evaluateSaleCancellation(input.actor.role, input.sale, input.reason, input.payment);
  const blocking = getFirstBlockingValidation(decision.validations);

  if (!decision.allowed) {
    const audit = createRejectedAudit(
      {
        ...input.actor,
        action: 'CANCELAR_VENTA',
        entityType: 'Venta',
        entityId: input.sale.id,
        previousState: input.sale.state,
        nextState: input.sale.state,
        reason: input.reason,
        validation: blocking,
      },
      input.createId,
    );

    return {
      sale: input.sale,
      visit: input.visit,
      decision,
      auditRecords: [audit],
      events: [
        createDomainEvent(
          {
            eventType: 'OperacionRechazada',
            aggregateType: 'Operacion',
            aggregateId: input.sale.id,
            sellerId: input.sale.sellerId,
            routeId: input.visit.routeId,
            visitId: input.visit.id,
            occurredAt: input.actor.occurredAt,
            payload: { command: 'CANCELAR_VENTA', code: blocking.code, message: blocking.message },
            audit: auditToContext(audit),
          },
          input.createId,
        ),
      ],
    };
  }

  const sale: Venta = {
    ...input.sale,
    state: 'CANCELADA',
    updatedAt: input.actor.occurredAt,
  };
  const visit: VisitaTienda = {
    ...input.visit,
    state: 'FINALIZADA',
    finalOutcome: 'SIN_VENTA',
    noSaleReason: input.reason,
    finishedAt: input.actor.occurredAt,
  };
  const saleAudit = createSuccessAudit(
    {
      ...input.actor,
      action: 'CANCELAR_VENTA',
      entityType: 'Venta',
      entityId: input.sale.id,
      previousState: input.sale.state,
      nextState: sale.state,
      reason: input.reason,
    },
    input.createId,
  );
  const visitAudit = createSuccessAudit(
    {
      ...input.actor,
      action: 'REGISTRAR_SIN_VENTA',
      entityType: 'VisitaTienda',
      entityId: input.visit.id,
      previousState: input.visit.finalOutcome ?? input.visit.state,
      nextState: visit.finalOutcome,
      reason: input.reason,
    },
    input.createId,
  );

  return {
    sale,
    visit,
    decision,
    auditRecords: [saleAudit, visitAudit],
    events: [
      createDomainEvent(
        {
          eventType: 'VentaCancelada',
          aggregateType: 'Venta',
          aggregateId: sale.id,
          sellerId: sale.sellerId,
          routeId: visit.routeId,
          visitId: visit.id,
          occurredAt: input.actor.occurredAt,
          payload: { reason: input.reason },
          audit: auditToContext(saleAudit),
        },
        input.createId,
      ),
      createDomainEvent(
        {
          eventType: 'VisitaSinVenta',
          aggregateType: 'VisitaTienda',
          aggregateId: visit.id,
          sellerId: visit.sellerId,
          routeId: visit.routeId,
          visitId: visit.id,
          occurredAt: input.actor.occurredAt,
          payload: { reason: input.reason, source: 'VENTA_CANCELADA' },
          audit: auditToContext(visitAudit),
        },
        input.createId,
      ),
    ],
  };
}
