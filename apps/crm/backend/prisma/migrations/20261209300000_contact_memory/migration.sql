-- Lô 7b: trí nhớ theo khách
ALTER TABLE "agent_settings" ADD COLUMN "customer_memory" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "contact_memories" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "contact_id" TEXT NOT NULL,
    "fact" TEXT NOT NULL,
    "fact_key" TEXT NOT NULL,
    "conversation_id" TEXT,
    "run_id" TEXT,
    "channel_type" TEXT,
    "times_seen" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contact_memories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "contact_memories_contact_id_fact_key_key" ON "contact_memories"("contact_id", "fact_key");
CREATE INDEX "contact_memories_org_id_contact_id_last_seen_at_idx" ON "contact_memories"("org_id", "contact_id", "last_seen_at");
