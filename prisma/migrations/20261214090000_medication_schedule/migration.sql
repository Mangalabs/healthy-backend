-- Remédio semanal ou mensal, com vários horários, e registro por dose.
ALTER TABLE "medications"
  ADD COLUMN "times" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "month_day" INTEGER,
  ADD COLUMN "scheduled_since" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Cadastros antigos continuam diários, no horário que tinham.
UPDATE "medications"
  SET "times" = ARRAY["time_of_day"],
      "scheduled_since" = "created_at" AT TIME ZONE 'UTC';

ALTER TABLE "medication_logs" ADD COLUMN "scheduled_for" VARCHAR(16);

CREATE UNIQUE INDEX "medication_logs_medication_id_scheduled_for_key"
  ON "medication_logs"("medication_id", "scheduled_for");
