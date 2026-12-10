ALTER TABLE "SyncRun" ADD COLUMN "groupBy" TEXT NOT NULL DEFAULT 'SERVICE';
ALTER TABLE "CostRecord" ADD COLUMN "dimensionType" TEXT NOT NULL DEFAULT 'SERVICE';
ALTER TABLE "CostRecord" ADD COLUMN "dimensionValue" TEXT NOT NULL DEFAULT 'Unknown';
UPDATE "CostRecord" SET "dimensionValue" = "service" WHERE "dimensionValue" = 'Unknown';
CREATE INDEX "CostRecord_awsAccountId_dimensionType_periodStart_idx" ON "CostRecord"("awsAccountId", "dimensionType", "periodStart");

DROP INDEX "CostRecord_billing_dimensions_key";
CREATE UNIQUE INDEX "CostRecord_dimension_key" ON "CostRecord"("awsAccountId", "periodStart", "periodEnd", "dimensionType", "dimensionValue", "metric");
CREATE INDEX "SyncRun_dimension_coverage_idx" ON "SyncRun"("awsAccountId", "groupBy", "metric", "status", "periodStart", "periodEnd");
