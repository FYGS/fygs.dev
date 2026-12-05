-- AlterEnum
ALTER TYPE "public"."CourseAccessTier" ADD VALUE 'OPEN';

-- AlterTable
ALTER TABLE "public"."Lesson" ADD COLUMN     "paidOnly" BOOLEAN NOT NULL DEFAULT false;
