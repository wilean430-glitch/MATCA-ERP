begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"d098f850-9555-4012-8c57-be46a7ee9f6e","role":"authenticated"}',true);
select public.reconcile_prospectist_compensation(
  'b414788b-c1a5-456a-8e85-ed1cff616d9c',
  '2026-10-19',311.50,
  'El administrador confirma que todo lo anterior al lunes 19 de octubre de 2026 ya fue pagado. Conservar todos los pagos y aplicar los del periodo actual.',
  '50c8f36a-686e-4762-9b90-cb02ab9dfe9a'
);
commit;
