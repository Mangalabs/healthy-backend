-- CreateEnum
CREATE TYPE "FastingPlan" AS ENUM ('F12_12', 'F14_10', 'F15_9', 'F16_8', 'F17_7', 'F18_6', 'F19_5', 'F20_4', 'F21_3', 'F22_2', 'OMAD', 'CUSTOM', 'F72', 'FREE');

-- AlterEnum
ALTER TYPE "TrackedModule" ADD VALUE 'FASTING';

-- AlterTable
ALTER TABLE "profiles" ADD COLUMN     "fasting_plan" "FastingPlan" NOT NULL DEFAULT 'F16_8',
ADD COLUMN     "fasting_start_time" VARCHAR(5) NOT NULL DEFAULT '20:00',
ADD COLUMN     "fasting_custom_hours" INTEGER NOT NULL DEFAULT 16,
ADD COLUMN     "fasting_week_plan" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "fasting_logs" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "plan" "FastingPlan" NOT NULL,
    "target_hours" INTEGER NOT NULL,
    "started_at" TIMESTAMPTZ NOT NULL,
    "ended_at" TIMESTAMPTZ,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fasting_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fasting_logs_profile_id_started_at_idx" ON "fasting_logs"("profile_id", "started_at");

-- CreateTable
CREATE TABLE "journal_notes" (
    "id" UUID NOT NULL,
    "profile_id" UUID NOT NULL,
    "day_key" VARCHAR(10) NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "mood" VARCHAR(10),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "journal_notes_profile_id_day_key_idx" ON "journal_notes"("profile_id", "day_key");

-- AddForeignKey
ALTER TABLE "journal_notes" ADD CONSTRAINT "journal_notes_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fasting_logs" ADD CONSTRAINT "fasting_logs_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
