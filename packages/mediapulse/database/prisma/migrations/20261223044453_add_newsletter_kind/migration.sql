-- CreateEnum
CREATE TYPE "NewsletterKind" AS ENUM ('daily', 'weekly');

-- AlterTable
ALTER TABLE "newsletter" ADD COLUMN     "kind" "NewsletterKind" NOT NULL DEFAULT 'daily';
