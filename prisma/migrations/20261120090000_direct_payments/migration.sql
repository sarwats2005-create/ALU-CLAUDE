-- Direct payments between a customer and a supplier (no vault movement). Additive only.
ALTER TYPE "TxnKind" ADD VALUE 'DIRECT_PAYMENT';
ALTER TABLE "Txn" ADD COLUMN "direction" VARCHAR(24);
ALTER TABLE "Txn" ADD COLUMN "custBalBeforeUsd" DECIMAL(18,2);
ALTER TABLE "Txn" ADD COLUMN "benBalBeforeUsd" DECIMAL(18,2);
