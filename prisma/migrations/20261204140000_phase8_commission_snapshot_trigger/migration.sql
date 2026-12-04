-- Phase 8: Enforce append-only immutability on bet_commission_snapshots (matching bet_pl_snapshots)
DROP TRIGGER IF EXISTS "trg_bet_commission_snapshots_immutable" ON "bet_commission_snapshots";
CREATE TRIGGER "trg_bet_commission_snapshots_immutable"
  BEFORE UPDATE OR DELETE ON "bet_commission_snapshots"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
