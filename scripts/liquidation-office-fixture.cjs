// Isolated office response for legacy local-persistence tests only.
// Real envelope/manifest rejection is covered by test-journey-liquidation-connection.
exports.officeFixture = (f, service) => ({
  assertLiquidationReadiness: f.load('@/domain/routes/liquidationPreflight').assertLiquidationReadiness,
  async readLiquidationReadiness(closure) {
    const candidate = (await service().getDailyClosureCandidatesForSupervisor(String(closure.id), true))[0];
    if (!candidate) throw Error('Missing fixture closure');
    closure.sync_manifest ??= {contract:'journey-v1',sellerId:closure.seller_id,operatorId:closure.operator_id,startedAt:closure.started_at,finishedAt:closure.closed_at,visits:[],sales:[],saleItems:[],payments:[],changes:[],changeItems:[],movements:[]};
    return {version:new Date().toISOString(),ready:true,alreadyConfirmed:false,issues:[],manifest:structuredClone(closure.sync_manifest),expectedStock:candidate.merchandise.expectedFinalStock,cashExpected:candidate.money.expectedCash};
  },
});
